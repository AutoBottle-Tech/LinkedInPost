import { runPipeline } from './pipeline';
import { buildRequirementReportFromSuggest } from './players/requirementReport';
import { loadBundledRepository } from './players/patternRepository';
import { findPattern } from './players/patternFinder';
import { saveFeedback } from './players/feedback';
import {
  GenerateRequestSchema,
  FeedbackRequestSchema,
  SuggestPatternRequestSchema,
} from './types';
import type { Env } from './types';
import { getLlmProviderCatalog, resolveGenerationWorkerLlmRef } from './llmFromWorker';

function corsHeaders(): HeadersInit {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders() },
  });
}

function unauthorized(): Response {
  return json({ error: 'Unauthorized' }, 401);
}

function badRequest(message: string, requestId?: string): Response {
  return json({ error: message, ...(requestId ? { requestId } : {}) }, 400);
}

/** Error message safe to return to clients: message only (no stack), secrets and URLs with keys redacted, truncated. */
export function sanitizeError(e: unknown, max = 300): string {
  const raw = e instanceof Error ? e.message : String(e);
  return raw
    .replace(/(api[_-]?key|key|token|secret|authorization)(["']?\s*[:=]\s*["']?)[^\s"'&,}]+/gi, '$1$2***')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***')
    .replace(/\b(AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9_-]{16,}|xai-[A-Za-z0-9_-]{16,})\b/g, '***')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function serverError(message: string, requestId: string, status = 500): Response {
  return json({ error: message, requestId }, status);
}

function checkAuth(request: Request, env: Env): boolean {
  const secret = String(env.WORKER_SHARED_SECRET ?? '').trim();
  if (!secret) return true;
  const auth = request.headers.get('Authorization') ?? '';
  return auth === `Bearer ${secret}` || auth === secret;
}

type ParseResult<T> = { ok: true; data: T } | { ok: false; error: string };

async function parseBody<T>(
  request: Request,
  schema: { parse: (v: unknown) => T },
): Promise<ParseResult<T>> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return { ok: false, error: 'Request body must be valid JSON' };
  }
  try {
    return { ok: true, data: schema.parse(raw) };
  } catch (e) {
    const issues = (e as { issues?: Array<{ path: Array<string | number>; message: string }> })?.issues;
    if (Array.isArray(issues) && issues.length > 0) {
      return {
        ok: false,
        error: `Invalid request: ${issues
          .slice(0, 5)
          .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
          .join('; ')}`,
      };
    }
    return { ok: false, error: `Invalid request: ${sanitizeError(e)}` };
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const startTime = Date.now();
    const requestId = crypto.randomUUID().slice(0, 8);
    const { method, url } = request;
    const { pathname } = new URL(url);

    console.log(`[${new Date().toISOString()}] REQUEST: ${method} ${pathname}`);

    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    if (!checkAuth(request, env)) {
      console.log(`[${new Date().toISOString()}] AUTH FAILED after ${Date.now() - startTime}ms`);
      return unauthorized();
    }
    console.log(`[${new Date().toISOString()}] AUTH OK after ${Date.now() - startTime}ms`);

    // GET /v1/patterns — list available patterns
    if (pathname === '/v1/patterns' && method === 'GET') {
      const repo = loadBundledRepository();
      console.log(`[${new Date().toISOString()}] PATTERNS endpoint responded in ${Date.now() - startTime}ms`);
      return json({ patterns: repo.compactSummaries() });
    }

    // GET /v1/patterns/full — return full pattern objects including outline, fewShotLines, imageHints
    if (pathname === '/v1/patterns/full' && method === 'GET') {
      const repo = loadBundledRepository();
      console.log(`[${new Date().toISOString()}] PATTERNS/FULL endpoint responded in ${Date.now() - startTime}ms`);
      return json({ patterns: repo.getAll() });
    }

    // GET /v1/llm/catalog — providers + model lists (same discovery as main Worker listLlmModels)
    if (pathname === '/v1/llm/catalog' && method === 'GET') {
      try {
        const catalog = await getLlmProviderCatalog(env);
        console.log(`[${new Date().toISOString()}] LLM/CATALOG responded in ${Date.now() - startTime}ms`);
        return json({ providers: catalog });
      } catch (e) {
        console.error(`[${requestId}] LLM/CATALOG ERROR after ${Date.now() - startTime}ms: ${sanitizeError(e, 500)}`);
        return serverError(`Could not load the model catalog: ${sanitizeError(e)}`, requestId);
      }
    }

    if (method !== 'POST') {
      return json({ error: 'Method not allowed' }, 405);
    }

    // POST /v1/generate
    if (pathname === '/v1/generate') {
      console.log(`[${new Date().toISOString()}] GENERATE: Parsing request body...`);
      const parsed = await parseBody(request, GenerateRequestSchema);
      console.log(`[${new Date().toISOString()}] GENERATE: Parse ${parsed.ok ? 'OK' : 'FAILED'} after ${Date.now() - startTime}ms`);

      if (!parsed.ok) {
        console.log(`[${new Date().toISOString()}] GENERATE: Bad request - ${parsed.error}`);
        return badRequest(parsed.error, requestId);
      }
      try {
        console.log(`[${requestId}] GENERATE: Starting pipeline (topic length ${parsed.data.topic.length}, channel ${parsed.data.channel})`);
        const result = await runPipeline(parsed.data, env, env.GEN_DB);
        console.log(`[${new Date().toISOString()}] GENERATE: Pipeline complete after ${Date.now() - startTime}ms`);
        return json(result);
      } catch (e) {
        console.error(`[${requestId}] GENERATE: PIPELINE ERROR after ${Date.now() - startTime}ms: ${sanitizeError(e, 500)}`);
        return serverError(`Generation failed: ${sanitizeError(e)}`, requestId);
      }
    }

    // POST /v1/feedback
    if (pathname === '/v1/feedback') {
      const parsed = await parseBody(request, FeedbackRequestSchema);
      if (!parsed.ok) return badRequest(parsed.error, requestId);

      let patternId = '';
      try {
        const row = await env.GEN_DB
          .prepare('SELECT pattern_id FROM generation_runs WHERE run_id = ?')
          .bind(parsed.data.runId)
          .first<{ pattern_id: string }>();
        if (!row) {
          return json(
            { error: 'Unknown runId: that generation run was not found (it may not have been saved).', requestId },
            404,
          );
        }
        patternId = row.pattern_id ?? '';
      } catch (e) {
        console.error(`[${requestId}] FEEDBACK lookup failed: ${sanitizeError(e, 500)}`);
        return serverError('Could not look up the generation run. Please retry.', requestId);
      }

      try {
        const id = await saveFeedback(env.GEN_DB, parsed.data, patternId);
        return json({ id, ok: true });
      } catch (e) {
        const msg = sanitizeError(e, 500);
        console.error(`[${requestId}] FEEDBACK save failed: ${msg}`);
        if (/foreign key|constraint/i.test(msg)) {
          return json({ error: 'Feedback conflicts with stored data (unknown or removed run).', requestId }, 409);
        }
        return serverError('Could not save feedback. Please retry.', requestId);
      }
    }

    // POST /v1/suggest-pattern
    if (pathname === '/v1/suggest-pattern') {
      const parsed = await parseBody(request, SuggestPatternRequestSchema);
      if (!parsed.ok) return badRequest(parsed.error, requestId);

      try {
        const report = buildRequirementReportFromSuggest(parsed.data);
        const repo = loadBundledRepository();
        const llmRef = await resolveGenerationWorkerLlmRef(env);
        const finder = await findPattern(repo, report, env, llmRef);
        return json({ requirementReport: report, ...finder });
      } catch (e) {
        console.error(`[${requestId}] SUGGEST-PATTERN error: ${sanitizeError(e, 500)}`);
        return serverError(`Pattern suggestion failed: ${sanitizeError(e)}`, requestId);
      }
    }

    return json({ error: 'Not found' }, 404);
  },
} satisfies ExportedHandler<Env>;

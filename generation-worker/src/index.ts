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
import {
  MAX_BODY_BYTES,
  authorize,
  corsHeaders,
  resolveAllowedOrigin,
  resolveRequestId,
  sanitizeError,
} from './security';

export { sanitizeError };

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Coarse, client-safe error code for a pipeline failure (the main worker maps these to friendly messages). */
function classifyGenerationError(e: unknown): 'LLM_RATE_LIMITED' | 'LLM_KEY_INVALID' | 'GENERATION_FAILED' {
  const raw = e instanceof Error ? e.message : String(e);
  if (/\b429\b|rate.?limit|quota|resource_exhausted/i.test(raw)) return 'LLM_RATE_LIMITED';
  if (/\b400\b.*(api.?key|key not valid|invalid)|api.?key.*(invalid|not valid|expired)|api_key_invalid|\b401\b|\b403\b/i.test(raw)) return 'LLM_KEY_INVALID';
  return 'GENERATION_FAILED';
}

function badRequest(message: string, requestId: string, status = 400): Response {
  return json({ error: message, requestId }, status);
}

function serverError(message: string, requestId: string, status = 500): Response {
  return json({ error: message, requestId }, status);
}

type ParseResult<T> = { ok: true; data: T } | { ok: false; error: string; status: 400 | 413 };

async function parseBody<T>(
  request: Request,
  schema: { parse: (v: unknown) => T },
): Promise<ParseResult<T>> {
  const declared = Number(request.headers.get('Content-Length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return { ok: false, status: 413, error: `Request body too large (limit ${MAX_BODY_BYTES} bytes)` };
  }
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { ok: false, status: 400, error: 'Request body could not be read' };
  }
  if (text.length > MAX_BODY_BYTES) {
    return { ok: false, status: 413, error: `Request body too large (limit ${MAX_BODY_BYTES} bytes)` };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, status: 400, error: 'Request body must be valid JSON' };
  }
  try {
    return { ok: true, data: schema.parse(raw) };
  } catch (e) {
    const issues = (e as { issues?: Array<{ path: Array<string | number>; message: string }> })?.issues;
    if (Array.isArray(issues) && issues.length > 0) {
      return {
        ok: false,
        status: 400,
        error: `Invalid request: ${issues
          .slice(0, 5)
          .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
          .join('; ')}`,
      };
    }
    return { ok: false, status: 400, error: `Invalid request: ${sanitizeError(e)}` };
  }
}

/** Route handler. Returns a bare response; `fetch` below adds CORS headers, X-Request-Id and the catch-all. */
async function route(request: Request, env: Env, requestId: string): Promise<Response> {
  const startTime = Date.now();
  const { method, url } = request;
  const { pathname } = new URL(url);

  console.log(`[${requestId}] REQUEST: ${method} ${pathname}`);

  if (method === 'OPTIONS') {
    const origin = request.headers.get('Origin');
    if (origin && !resolveAllowedOrigin(origin, env)) return json({ error: 'Origin not allowed', requestId }, 403);
    return new Response(null, { status: 204 });
  }

  const auth = await authorize(request, env);
  if (!auth.ok) {
    console.log(`[${requestId}] AUTH FAILED (${auth.code}) after ${Date.now() - startTime}ms`);
    return json({ error: auth.message, code: auth.code, requestId }, auth.status);
  }
  if (auth.devOpen) console.warn(`[${requestId}] WARNING: ALLOW_UNAUTHENTICATED_DEV=true, serving without WORKER_SHARED_SECRET (local dev only)`);

  // GET /v1/patterns: list available patterns
  if (pathname === '/v1/patterns' && method === 'GET') {
    const repo = loadBundledRepository();
    return json({ patterns: repo.compactSummaries() });
  }

  // GET /v1/patterns/full: full pattern objects including outline, fewShotLines, imageHints
  if (pathname === '/v1/patterns/full' && method === 'GET') {
    const repo = loadBundledRepository();
    return json({ patterns: repo.getAll() });
  }

  // GET /v1/llm/catalog: providers + model lists (same discovery as main Worker listLlmModels)
  if (pathname === '/v1/llm/catalog' && method === 'GET') {
    try {
      const catalog = await getLlmProviderCatalog(env);
      console.log(`[${requestId}] LLM/CATALOG responded in ${Date.now() - startTime}ms`);
      return json({ providers: catalog });
    } catch (e) {
      console.error(`[${requestId}] LLM/CATALOG ERROR after ${Date.now() - startTime}ms: ${sanitizeError(e, 500)}`);
      return serverError(`Could not load the model catalog: ${sanitizeError(e)}`, requestId);
    }
  }

  if (method !== 'POST') {
    const known = pathname === '/v1/generate' || pathname === '/v1/feedback' || pathname === '/v1/suggest-pattern' || pathname.startsWith('/v1/patterns') || pathname === '/v1/llm/catalog';
    return known ? json({ error: 'Method not allowed', requestId }, 405) : json({ error: 'Not found', requestId }, 404);
  }

  // POST /v1/generate
  if (pathname === '/v1/generate') {
    const parsed = await parseBody(request, GenerateRequestSchema);
    if (!parsed.ok) {
      console.log(`[${requestId}] GENERATE: bad request - ${parsed.error}`);
      return badRequest(parsed.error, requestId, parsed.status);
    }
    try {
      console.log(`[${requestId}] GENERATE: starting pipeline (topic length ${parsed.data.topic.length}, channel ${parsed.data.channel})`);
      const result = await runPipeline(parsed.data, env, env.GEN_DB);
      console.log(`[${requestId}] GENERATE: pipeline complete after ${Date.now() - startTime}ms`);
      return json(result);
    } catch (e) {
      console.error(`[${requestId}] GENERATE: PIPELINE ERROR after ${Date.now() - startTime}ms: ${sanitizeError(e, 500)}`);
      return json({ error: `Generation failed: ${sanitizeError(e)}`, code: classifyGenerationError(e), requestId }, 500);
    }
  }

  // POST /v1/feedback
  if (pathname === '/v1/feedback') {
    const parsed = await parseBody(request, FeedbackRequestSchema);
    if (!parsed.ok) return badRequest(parsed.error, requestId, parsed.status);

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
    if (!parsed.ok) return badRequest(parsed.error, requestId, parsed.status);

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

  return json({ error: 'Not found', requestId }, 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const requestId = resolveRequestId(request);
    let response: Response;
    try {
      response = await route(request, env, requestId);
    } catch (e) {
      // Last resort: never leak a stack or an upstream URL, always hand back the request id.
      console.error(`[${requestId}] UNHANDLED: ${sanitizeError(e, 500)}`);
      response = serverError('Internal error. Quote the requestId when reporting this.', requestId);
    }
    const headers = new Headers(response.headers);
    headers.set('X-Request-Id', requestId);
    for (const [k, v] of Object.entries(corsHeaders(request, env))) headers.set(k, v);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  },
} satisfies ExportedHandler<Env>;

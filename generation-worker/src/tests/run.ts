/**
 * Dependency-free test runner for the generation pipeline (no vitest in this repo).
 *
 *   npx esbuild generation-worker/src/tests/run.ts --bundle --platform=node --format=esm \
 *     --loader:.md=text --outfile=/tmp/gen-tests.mjs && node /tmp/gen-tests.mjs
 *
 * All LLM / news / image HTTP calls are served by a mocked global fetch; no network or secrets are needed.
 */
import { formatForChannel } from '../modules/channel-adapter/index';
import { CHANNEL_LIMITS, getChannelLimit, resolveTargetChars } from '../modules/_shared/channelLimits';
import { ruleFilter, selectTopVariants } from '../modules/_shared/selector';
import { reviewContent, reviewVariant, reviewVariants } from './../players/review';
import { PatternPackSchema, GenerateRequestSchema } from '../types';
import type { Env, RequirementReport, TextVariant } from '../types';
import defaultPack from '../../patterns/default.json';
import { loadBundledRepository } from '../players/patternRepository';
import { findPattern, scorePatterns } from '../players/patternFinder';
import { runPipeline, resolveResearchWindow } from '../pipeline';
import { buildCandidatesFromRelator } from '../players/imagePicker';
import worker from '../index';
import { windowEndMs, windowStartMs, isInWindow, sortTimeMs } from '../../../packages/researcher/src/window';
import type { EnrichedTextVariant, EnrichmentBundle } from '../modules/_shared/types';

declare const process: { exit(code: number): never };

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(name: string, cond: unknown, detail?: unknown): void {
  if (cond) {
    passed += 1;
  } else {
    failed += 1;
    failures.push(`${name}${detail !== undefined ? ` -> ${JSON.stringify(detail).slice(0, 300)}` : ''}`);
  }
}

async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    failed += 1;
    failures.push(`${name} THREW ${e instanceof Error ? e.stack?.split('\n').slice(0, 3).join(' | ') : String(e)}`);
  }
}

const TYPO = {
  lineBreakStrategy: 'moderate',
  whitespaceRatio: 'airy',
  emojiUsage: 'minimal',
  maxLineLength: 0,
} as never;

const report = (over: Partial<RequirementReport> = {}): RequirementReport => ({
  channel: 'linkedin', audience: '', tone: '', jtbd: '', factual: false, mustInclude: [], mustAvoid: [],
  cta: '', topic: 'Remote work', contentSummary: '', constraints: '', ...over,
});

const ev = (text: string, i = 0): EnrichedTextVariant => ({
  index: i, label: `V${i}`, text, emphasisGroup: 'g', signalWeights: {}, hookType: 'q', persuasionFramework: 'f', emotionalArc: 'a',
});

// ---------------------------------------------------------------------------
// Mock fetch
// ---------------------------------------------------------------------------
let llmCalls = 0;
let failCreator = false;
function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
function geminiText(obj: unknown) {
  return jsonResponse({ candidates: [{ content: { parts: [{ text: typeof obj === 'string' ? obj : JSON.stringify(obj) }] } }] });
}
const makeVariants = (n: number, prefix: string) => ({
  variants: Array.from({ length: n }, (_, i) => ({
    label: `${prefix} ${i}`,
    text: `${prefix} hook number ${i} about remote work today.\n\nSecond paragraph with C# and #AI inside it.\n\nWhat do you think?  #remote #work`,
    hookType: 'question',
  })),
});

(globalThis as { fetch: typeof fetch }).fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url);
  if (url.includes('/v1beta/models?')) return jsonResponse({ models: [{ name: 'models/gemini-test', supportedGenerationMethods: ['generateContent'] }] });
  if (url.includes(':generateContent')) {
    llmCalls += 1;
    const body = JSON.parse(String(init?.body ?? '{}')) as { contents?: Array<{ parts?: Array<{ text?: string }> }> };
    const prompt = body.contents?.[0]?.parts?.[0]?.text ?? '';
    if (prompt.includes('post variants using the enrichment signals')) {
      if (failCreator) return geminiText({ variants: [] });
      const group = /GROUP EMPHASIS: (\w[^.]{0,20})/.exec(prompt)?.[1] ?? 'x';
      return geminiText(makeVariants(3, group.replace(/\W/g, '')));
    }
    if (prompt.includes('content evaluation expert')) return geminiText({ scores: [] });
    if (prompt.includes('select the BEST matching post pattern')) return geminiText({ primaryId: 'week-in-review', runnerUpId: 'listicle', rationale: 'mock', confidence: 0.9 });
    return geminiText({});
  }
  throw new Error(`Unexpected fetch in tests: ${url}`);
}) as typeof fetch;

function fakeDb(opts: { failInsert?: boolean; runs?: Set<string> } = {}): D1Database {
  const runs = opts.runs ?? new Set<string>();
  return {
    prepare(sql: string) {
      let args: unknown[] = [];
      const stmt = {
        bind(...a: unknown[]) { args = a; return stmt; },
        async run() {
          if (opts.failInsert) throw new Error('D1_ERROR: no such table: generation_runs');
          if (/INSERT INTO generation_runs/.test(sql)) runs.add(String(args[0]));
          if (/INSERT INTO generation_feedback/.test(sql) && !runs.has(String(args[1]))) throw new Error('FOREIGN KEY constraint failed');
          return { success: true };
        },
        async first() {
          if (/FROM generation_runs/.test(sql)) return runs.has(String(args[0])) ? { pattern_id: 'listicle' } : null;
          return null;
        },
      };
      return stmt;
    },
  } as unknown as D1Database;
}

const env = (extra: Partial<Env> = {}): Env => ({ GEMINI_API_KEY: 'fake-key', GEN_DB: fakeDb(), ...extra }) as Env;

// ---------------------------------------------------------------------------
async function main(): Promise<void> {
  await test('channel limits', () => {
    check('linkedin hard 3000', CHANNEL_LIMITS.linkedin.hard === 3000);
    check('instagram 2200', CHANNEL_LIMITS.instagram.hard === 2200);
    check('whatsapp 1000', CHANNEL_LIMITS.whatsapp.hard === 1000);
    check('unknown channel default', getChannelLimit('mastodon').hard === 3000);
    check('target clamps to hard', resolveTargetChars('whatsapp', 5000) === 1000);
    check('pattern budget used', resolveTargetChars('linkedin', 900) === 900);
  });

  await test('formatForChannel keeps paragraphs and C#', () => {
    const input = 'Hook...\n\nSecond para about C# and #AI\n\nCTA #growth';
    const out = formatForChannel({ index: 0, label: 'x', text: input }, TYPO, 'linkedin');
    check('blank lines kept', out.formattedText.includes('Hook...\n\nSecond para'), out.formattedText);
    check('C# kept', out.formattedText.includes('C#'), out.formattedText);
    check('mid-sentence #AI stays in body', out.formattedText.includes('about C# and #AI'), out.formattedText);
    check('trailing tag moved to end', out.hashtags.join() === '#growth' && out.formattedText.endsWith('#growth'), out);
    check('CTA line intact', /\n\nCTA\n\n#growth$/.test(out.formattedText), out.formattedText);

    const multi = formatForChannel({ index: 0, label: 'x', text: 'Line one  has   spaces \tand tab.\n\n\n\nNext para\n\n#a #b #A' }, TYPO, 'linkedin');
    check('spaces collapsed, newlines kept', multi.formattedText.startsWith('Line one has spaces and tab.\n\nNext para'), multi.formattedText);
    check('hashtags deduped', multi.hashtags.length === 2, multi.hashtags);

    const wa = formatForChannel({ index: 0, label: 'x', text: 'Hello team\n\nWe love #teamwork today\n\n#a #b' }, TYPO, 'whatsapp');
    check('whatsapp strips tag block and un-hashes words', wa.formattedText === 'Hello team\n\nWe love teamwork today' && wa.hashtags.length === 0, wa.formattedText);

    const aggressive = formatForChannel(
      { index: 0, label: 'x', text: 'First point. Second point! See e.g. this one. Third?\n\nKeep para.' },
      { ...(TYPO as object), lineBreakStrategy: 'aggressive' } as never,
      'linkedin',
    );
    check('aggressive splits sentences', aggressive.formattedText.startsWith('First point.\n\nSecond point!'), aggressive.formattedText);
    check('aggressive keeps abbreviation', aggressive.formattedText.includes('See e.g. this one.'), aggressive.formattedText);
    check('aggressive keeps existing paragraphs', aggressive.formattedText.endsWith('Third?\n\nKeep para.'), aggressive.formattedText);

    const long = formatForChannel({ index: 0, label: 'x', text: `${'word '.repeat(900)}\n\n#tag` }, TYPO, 'linkedin');
    check('truncated to hard limit incl. hashtags', long.formattedText.length <= 3000 && long.truncationApplied && long.formattedText.endsWith('#tag'), long.formattedText.length);

    const noEmoji = formatForChannel({ index: 0, label: 'x', text: 'Hi \u{1F680} there\n\nNew para' }, { ...(TYPO as object), emojiUsage: 'none' } as never, 'linkedin');
    check('emoji strip keeps newlines', noEmoji.formattedText === 'Hi there\n\nNew para', noEmoji.formattedText);
  });

  await test('ruleFilter / selector', async () => {
    const r = report({ mustAvoid: ['synergy'], mustInclude: ['remote'] });
    const good = ev('Remote work changed everything for us', 0);
    const banned = ev('Remote synergy is the new thing here', 1);
    const noInclude = ev('Office life is great for everyone ok', 2);
    const long = ev(`Remote ${'x'.repeat(3100)}`, 3);
    const strict = ruleFilter([good, banned, noInclude, long], r);
    check('only good survives strict', strict.length === 1 && strict[0] === good, strict.map((v) => v.label));

    const bundle = {} as EnrichmentBundle;
    const sel = await selectTopVariants([good, banned, noInclude, long], bundle, r, { GEN_DB: fakeDb() } as Env, { provider: 'gemini', model: 'm' });
    check('topped up with safe candidate, never banned/too long', sel.variants.map((v) => v.label).join() === 'V0,V2', sel.variants.map((v) => v.label));
    check('reindexed 0..n-1', sel.variants.every((v, i) => v.index === i));
    check('warns about fewer than 4', sel.warnings.some((w) => /Only 2 of 4/.test(w)), sel.warnings);

    const none = await selectTopVariants([banned, long], bundle, r, { GEN_DB: fakeDb() } as Env, { provider: 'gemini', model: 'm' });
    check('all-violating returns []', none.variants.length === 0, none);
  });

  await test('review per variant', () => {
    const r = report({ mustInclude: ['remote'], mustAvoid: ['synergy'], optionalUrl: 'https://mine.dev/x' });
    const empty = reviewVariant('  ', r);
    check('empty is block', empty.status === 'block' && empty.issues[0].code === 'empty_text');
    const banned = reviewVariant('Remote synergy rocks for us all', r);
    check('banned is block', banned.status === 'block' && banned.issues.some((i) => i.code === 'banned_term'));
    const over = reviewVariant(`Remote ${'x'.repeat(3100)}`, r);
    check('over length block', over.issues.some((i) => i.code === 'over_length' && i.severity === 'block'));
    const missing = reviewVariant('Office work is great for everyone', r);
    check('missing mustInclude flag', missing.status === 'flag' && missing.issues.some((i) => i.code === 'missing_must_include'));
    const hook = reviewVariant('This is a hook that is quite a lot longer than fifty characters in total.\n\nremote body', r);
    check('long hook is info only', hook.status === 'pass' && hook.issues.some((i) => i.code === 'hook_too_long' && i.severity === 'info'), hook);
    const tags = reviewVariant('Remote hook line is here\n\n#a #b #c #d #e #f', r);
    check('>5 hashtags flag', tags.issues.some((i) => i.code === 'too_many_hashtags'));
    const url = reviewVariant('Remote hook line is here\n\nRead https://other.com/post now https://mine.dev/x', r);
    check('external url flagged, own url allowed', url.issues.filter((i) => i.code === 'external_url').length === 1 && !url.issues[0].message.includes('mine.dev'), url);
    const variants: TextVariant[] = [
      { index: 0, label: 'A', text: 'Remote hook line is here for you' },
      { index: 1, label: 'B', text: 'Remote synergy fails here' },
    ];
    const all = reviewVariants(variants, r);
    check('overall flag when one variant blocked', all.result.verdict === 'flag' && all.result.counts.block === 1 && all.result.counts.pass === 1, all.result);
    check('overall block only if all blocked', reviewContent([variants[1]], r).verdict === 'block');
  });

  await test('patterns', () => {
    const pack = PatternPackSchema.parse(defaultPack);
    check('>= 11 patterns', pack.patterns.length >= 11, pack.patterns.length);
    const ids = new Set(pack.patterns.map((p) => p.id));
    check('unique ids', ids.size === pack.patterns.length);
    for (const id of ['week-in-review', 'event-insight', 'satirical', 'appreciation']) check(`has ${id}`, ids.has(id));
    const repo = loadBundledRepository();
    const factual = repo.filter({ factual: true });
    check('filter factual', factual.length > 0 && factual.every((p) => p.tags.factual));
    check('filter non factual', repo.filter({ factual: false }).every((p) => !p.tags.factual));
    const funny = scorePatterns(repo.getAll(), report({ tone: 'funny, humorous', jtbd: 'entertain' }));
    funny.sort((a, b) => b.score - a.score);
    check('humor request ranks satirical first', funny[0].id === 'satirical', funny.slice(0, 3));
    const news = scorePatterns(repo.getAll(), report({ factual: true, jtbd: 'stay relevant' }));
    news.sort((a, b) => b.score - a.score);
    check('factual request ranks a factual pattern first', repo.getById(news[0].id)!.tags.factual, news[0]);
  });

  await test('pattern finder fallback is score based without LLM', async () => {
    const repo = loadBundledRepository();
    const f = await findPattern(repo, report({ tone: 'warm grateful', jtbd: 'thank' }), { GEN_DB: fakeDb() } as Env, { provider: 'gemini', model: 'm' });
    check('appreciation chosen', f.primaryId === 'appreciation', f);
    const f2 = await findPattern(repo, report({ tone: 'funny humorous' }), { GEN_DB: fakeDb() } as Env, { provider: 'gemini', model: 'm' });
    check('not always first', f2.primaryId !== repo.getAll()[0].id, f2);
  });

  await test('request schema limits', () => {
    check('long topic rejected', !GenerateRequestSchema.safeParse({ topic: 'x'.repeat(501) }).success);
    check('too many mustInclude rejected', !GenerateRequestSchema.safeParse({ topic: 'x', mustInclude: Array(21).fill('a') }).success);
    check('llmByModule accepted', GenerateRequestSchema.safeParse({ topic: 'x', llmByModule: { creator: { provider: 'gemini', model: 'm' } } }).success);
  });

  await test('researcher window', () => {
    const end = windowEndMs('2026-05-10');
    check('end of day', end === Date.parse('2026-05-10T23:59:59.999Z'));
    check('explicit time untouched', windowEndMs('2026-05-10T12:00:00Z') === Date.parse('2026-05-10T12:00:00Z'));
    check('last-day article inside', isInWindow('2026-05-10T18:00:00Z', windowStartMs('2026-05-01'), end));
    check('next day outside', !isInWindow('2026-05-11T00:00:00Z', windowStartMs('2026-05-01'), end));
    check('NaN date kept', isInWindow('garbage', windowStartMs('2026-05-01'), end));
    check('NaN sorts last, no NaN', sortTimeMs('garbage') === 0);
    const w = resolveResearchWindow('nonsense', '2026-05-10', new Date('2026-05-12T00:00:00Z'));
    check('invalid start falls back + flagged', w.adjusted && w.windowEnd === '2026-05-10' && w.windowStart === '2026-05-05', w);
  });

  await test('image candidates: no stubs, honest warnings', async () => {
    const rel = { visualBrief: 'brief', searchKeywords: ['a', 'b'], genPrompts: ['p1'] };
    const none = await buildCandidatesFromRelator(rel, 0, { GEN_DB: fakeDb() } as Env);
    check('no candidates and provider warning', none.candidates.length === 0 && none.warnings.some((w) => /No image provider configured/.test(w)), none);

    const origFetch = globalThis.fetch;
    (globalThis as { fetch: typeof fetch }).fetch = (async () => jsonResponse({ error: 'Your account has run out of searches.' }, 200)) as typeof fetch;
    const quota = await buildCandidatesFromRelator(rel, 1, { GEN_DB: fakeDb(), SERPAPI_API_KEY: 'k' } as Env);
    check('quota surfaced, no throw', quota.candidates.length === 0 && quota.warnings.some((w) => /quota/i.test(w)), quota);

    (globalThis as { fetch: typeof fetch }).fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes('serpapi')) return jsonResponse({ images_results: [{ original: 'https://img/a.jpg' }, { thumbnail: 'not-a-url' }, {}] });
      return jsonResponse({}, 429);
    }) as typeof fetch;
    const ok = await buildCandidatesFromRelator(rel, 2, { GEN_DB: fakeDb(), SERPAPI_API_KEY: 'k', PIXAZO_API_KEY: 'p' } as Env);
    check('only real urls kept', ok.candidates.length >= 1 && ok.candidates.every((c) => /^https?:\/\//.test(c.url ?? '') && !c.id.includes('stub')), ok);
    check('gen quota warning', ok.warnings.some((w) => /quota or rate limit/.test(w)), ok.warnings);
    (globalThis as { fetch: typeof fetch }).fetch = origFetch;
  });

  await test('runPipeline end to end (mocked LLM)', async () => {
    const e = env();
    const res = await runPipeline(GenerateRequestSchema.parse({ topic: 'Remote work', mustInclude: ['remote'], mustAvoid: ['synergy'] }), e, e.GEN_DB);
    check('exactly 4 variants', res.variants.length === 4, res.variants.length);
    check('indexed 0..3', res.variants.every((v, i) => v.index === i), res.variants.map((v) => v.index));
    check('each has review', res.variants.every((v) => v.review && ['pass', 'flag', 'block'].includes(v.review.status)));
    check('top-level review summary', typeof res.review.summary === 'string' && res.review.counts.pass + res.review.counts.flag + res.review.counts.block === 4, res.review);
    check('no stub candidates', res.imageCandidates.length === 0 && res.perVariantImageCandidates.every((p) => p.candidates.every((c) => !/stub/.test(c.id))));
    check('image provider warning present once', res.warnings.filter((w) => /No image provider configured/.test(w)).length === 1, res.warnings);
    check('paragraphs preserved', res.variants.every((v) => v.text.includes('\n\n') && v.text.includes('C#')), res.variants[0].text);
    check('persisted', !res.trace.persistError);
    check('limits respected', res.variants.every((v) => v.text.length <= 3000));
  });

  await test('runPipeline survives DB failure and bad skipImages', async () => {
    const e = env({ GEN_DB: fakeDb({ failInsert: true }) });
    const res = await runPipeline(GenerateRequestSchema.parse({ topic: 'Remote work', skipImages: true }), e, e.GEN_DB);
    check('still returns 4 variants', res.variants.length === 4);
    check('persistError traced', typeof res.trace.persistError === 'string', res.trace);
    check('warning about history', res.warnings.some((w) => /could not be saved/.test(w)));
  });

  await test('runPipeline clear error when model returns nothing', async () => {
    failCreator = true;
    const e = env();
    let msg = '';
    try {
      await runPipeline(GenerateRequestSchema.parse({ topic: 'Remote work', skipImages: true }), e, e.GEN_DB);
    } catch (err) {
      msg = err instanceof Error ? err.message : String(err);
    }
    failCreator = false;
    check('clear creator error', /no usable variants/.test(msg), msg);
  });

  await test('llmByModule falls back gracefully', async () => {
    const e = env();
    const res = await runPipeline(
      GenerateRequestSchema.parse({ topic: 'Remote work', skipImages: true, llmByModule: { creator: { provider: 'grok', model: 'x' }, emotion: { provider: 'gemini', model: 'gemini-test' } } }),
      e, e.GEN_DB,
    );
    check('pipeline ok', res.variants.length === 4);
    check('override map traced', Boolean(res.trace.llmByModule));
  });

  await test('HTTP layer', async () => {
    const runs = new Set<string>();
    const SECRET = 'suite-secret';
    const auth = { Authorization: `Bearer ${SECRET}` };
    const e = env({ GEN_DB: fakeDb({ runs }), WORKER_SHARED_SECRET: SECRET });
    const post = (path: string, body: unknown) =>
      worker.fetch(new Request(`https://x.test${path}`, { method: 'POST', headers: auth, body: JSON.stringify(body) }), e);

    // Fail closed: no secret configured -> 503; wrong/missing secret -> 401.
    const closed = await worker.fetch(new Request('https://x.test/v1/patterns'), { GEN_DB: fakeDb() } as Env);
    check('no secret configured -> 503 (fail closed)', closed.status === 503);
    const denied = await worker.fetch(new Request('https://x.test/v1/patterns'), e);
    check('missing bearer -> 401', denied.status === 401);

    const unknown = await post('/v1/feedback', { runId: 'nope' });
    const ub = (await unknown.json()) as { error: string; requestId: string };
    check('unknown runId 404 with request id', unknown.status === 404 && Boolean(ub.requestId), ub);

    const gen = await post('/v1/generate', { topic: 'Remote work', skipImages: true });
    const gb = (await gen.json()) as { runId: string; variants: unknown[]; warnings: string[] };
    check('generate 200', gen.status === 200 && gb.variants.length === 4, gb.warnings);
    check('run persisted', runs.has(gb.runId));

    const fb = await post('/v1/feedback', { runId: gb.runId, selectedVariantIndex: 1, finalText: 'hi' });
    check('feedback ok', fb.status === 200);

    const bad = await post('/v1/generate', { topic: 'x'.repeat(600) });
    const bb = (await bad.json()) as { error: string };
    check('validation 400 readable', bad.status === 400 && /topic/.test(bb.error) && !bb.error.includes('ZodError'), bb);

    const invalidJson = await worker.fetch(new Request('https://x.test/v1/generate', { method: 'POST', headers: auth, body: '{nope' }), e);
    check('invalid json 400', invalidJson.status === 400);

    const noKey = await worker.fetch(
      new Request('https://x.test/v1/generate', { method: 'POST', headers: auth, body: JSON.stringify({ topic: 'hello' }) }),
      { GEN_DB: fakeDb(), WORKER_SHARED_SECRET: SECRET } as Env,
    );
    const nb = (await noKey.json()) as { error: string; requestId: string };
    check('server error sanitized with request id', noKey.status === 500 && Boolean(nb.requestId) && !/\n\s+at /.test(nb.error), nb);
  });

  console.log(`\n${passed} passed, ${failed} failed (LLM calls mocked: ${llmCalls})`);
  for (const f of failures) console.log(`  FAIL: ${f}`);
  process.exit(failed > 0 ? 1 : 0);
}

void main();

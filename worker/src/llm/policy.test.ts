import { describe, expect, it } from 'vitest';
import {
  resolveAllowedGrokModelIds,
  resolveAllowedOpenrouterModelIds,
  resolveFallbackForGeneration,
  resolveGenerationRef,
  resolveGithubAutomationGeminiModel,
  resolveStoredFallback,
  resolveStoredPrimary,
  workspaceConfigFromStored,
} from './policy';
import { STATIC_GROK_MODELS } from './providers/grok';
import { GOOGLE_MODEL_DEFAULT } from '../google-model-policy';
import type { LlmWorkspaceConfig } from './types';

const base: LlmWorkspaceConfig = {
  googleModel: 'gemini-2.5-flash',
  allowedGoogleModels: ['gemini-2.5-flash', 'gemini-2.5-pro'],
  llm: {
    allowedGrokModels: ['grok-3'],
    allowedOpenrouterModels: ['openai/gpt-4o'],
  },
};

describe('allowed model id resolution', () => {
  it('dedupes and trims configured grok ids, else falls back to the static list', () => {
    expect(resolveAllowedGrokModelIds({ googleModel: 'x', llm: { allowedGrokModels: [' grok-3 ', 'grok-3', ''] } })).toEqual(['grok-3']);
    expect(resolveAllowedGrokModelIds({ googleModel: 'x' })).toEqual(STATIC_GROK_MODELS.map((m) => m.value));
  });

  it('falls back to static openrouter models when none are configured', () => {
    expect(resolveAllowedOpenrouterModelIds({ googleModel: 'x', llm: { allowedOpenrouterModels: [] } }).length).toBeGreaterThan(0);
  });
});

describe('resolveStoredPrimary', () => {
  it('always returns gemini when multiProvider is off', () => {
    const cfg = { ...base, llm: { ...base.llm, primary: { provider: 'grok' as const, model: 'grok-3' } } };
    expect(resolveStoredPrimary(cfg, false)).toEqual({ provider: 'gemini', model: 'gemini-2.5-flash' });
  });

  it('honours an allowed grok/openrouter primary', () => {
    const grok = { ...base, llm: { ...base.llm, primary: { provider: 'grok' as const, model: 'grok-3' } } };
    expect(resolveStoredPrimary(grok, true)).toEqual({ provider: 'grok', model: 'grok-3' });
    const or = { ...base, llm: { ...base.llm, primary: { provider: 'openrouter' as const, model: 'openai/gpt-4o' } } };
    expect(resolveStoredPrimary(or, true)).toEqual({ provider: 'openrouter', model: 'openai/gpt-4o' });
  });

  it('ignores a disallowed primary and uses the gemini default', () => {
    const cfg = { ...base, llm: { ...base.llm, primary: { provider: 'grok' as const, model: 'grok-9' } } };
    expect(resolveStoredPrimary(cfg, true)).toEqual({ provider: 'gemini', model: 'gemini-2.5-flash' });
  });

  it('coerces a disallowed gemini primary to an allowed model', () => {
    const cfg = { ...base, llm: { ...base.llm, primary: { provider: 'gemini' as const, model: 'gemini-nope' } } };
    expect(resolveStoredPrimary(cfg, true)).toEqual({ provider: 'gemini', model: 'gemini-2.5-flash' });
  });
});

describe('resolveStoredFallback / resolveFallbackForGeneration', () => {
  it('is undefined when multiProvider is off or no fallback', () => {
    expect(resolveStoredFallback(base, true)).toBeUndefined();
    const cfg = { ...base, llm: { ...base.llm, fallback: { provider: 'grok' as const, model: 'grok-3' } } };
    expect(resolveStoredFallback(cfg, false)).toBeUndefined();
  });

  it('only accepts allowlisted fallbacks', () => {
    const ok = { ...base, llm: { ...base.llm, fallback: { provider: 'grok' as const, model: 'grok-3' } } };
    expect(resolveStoredFallback(ok, true)).toEqual({ provider: 'grok', model: 'grok-3' });
    const bad = { ...base, llm: { ...base.llm, fallback: { provider: 'openrouter' as const, model: 'nope/x' } } };
    expect(resolveStoredFallback(bad, true)).toBeUndefined();
  });

  it('drops a fallback identical to the primary', () => {
    const cfg = { ...base, llm: { ...base.llm, fallback: { provider: 'grok' as const, model: 'grok-3' } } };
    expect(resolveFallbackForGeneration(cfg, { provider: 'grok', model: 'grok-3' }, true)).toBeUndefined();
    expect(resolveFallbackForGeneration(cfg, { provider: 'gemini', model: 'gemini-2.5-flash' }, true)).toEqual({
      provider: 'grok',
      model: 'grok-3',
    });
  });
});

describe('resolveGenerationRef', () => {
  it('uses an allowed per-request llm override', () => {
    expect(resolveGenerationRef(base, { llm: { provider: 'grok', model: 'grok-3' } }, true)).toEqual({ provider: 'grok', model: 'grok-3' });
  });

  it('ignores per-request llm when multiProvider is off or the model is not allowed', () => {
    expect(resolveGenerationRef(base, { llm: { provider: 'grok', model: 'grok-3' } }, false).provider).toBe('gemini');
    expect(resolveGenerationRef(base, { llm: { provider: 'grok', model: 'grok-9' } }, true).provider).toBe('gemini');
  });

  it('uses the legacy googleModel, clamped to the allowlist', () => {
    expect(resolveGenerationRef(base, { googleModel: 'gemini-2.5-pro' }, true)).toEqual({ provider: 'gemini', model: 'gemini-2.5-pro' });
    expect(resolveGenerationRef(base, { googleModel: 'gemini-evil' }, true)).toEqual({ provider: 'gemini', model: 'gemini-2.5-flash' });
  });

  it('defaults to the stored primary', () => {
    expect(resolveGenerationRef(base, {}, true)).toEqual({ provider: 'gemini', model: 'gemini-2.5-flash' });
  });
});

describe('github automation + workspaceConfigFromStored', () => {
  it('uses the gemini primary directly', () => {
    expect(resolveGithubAutomationGeminiModel(base, true)).toBe('gemini-2.5-flash');
  });

  it('uses a stored allowed gemini model when primary is non-gemini', () => {
    const cfg = { ...base, llm: { ...base.llm, primary: { provider: 'grok' as const, model: 'grok-3' } } };
    expect(resolveGithubAutomationGeminiModel(cfg, true)).toBe('gemini-2.5-flash');
  });

  it('falls back to the default model when nothing is configured', () => {
    expect(resolveGithubAutomationGeminiModel({ googleModel: '' }, false)).toBe(GOOGLE_MODEL_DEFAULT);
  });

  it('builds a config from stored parts', () => {
    expect(workspaceConfigFromStored('m', ['m'], undefined)).toEqual({ googleModel: 'm', allowedGoogleModels: ['m'], llm: undefined });
  });
});

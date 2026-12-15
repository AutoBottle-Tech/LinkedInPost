import { describe, expect, it } from 'vitest';
import { findPersonaById, personaModule } from './index';
import { buildRequirementReport } from '../../players/requirementReport';
import { GenerateRequestSchema } from '../../types';
import type { ModuleContext } from '../_shared/types';

const ctxFor = (over: Record<string, unknown>): ModuleContext => {
  const report = buildRequirementReport(GenerateRequestSchema.parse({ topic: 't', ...over }));
  return { report, persona: null, pattern: {} as never, channel: 'linkedin', topic: 't', env: {} as never, llmRef: { provider: 'gemini', model: 'm' } };
};

describe('personaId wiring', () => {
  it('flows from the request into the requirement report', () => {
    expect(buildRequirementReport(GenerateRequestSchema.parse({ topic: 't', personaId: 'startup-founder' })).personaId).toBe('startup-founder');
  });

  it('finds library personas by exact id (case-insensitive) only', () => {
    expect(findPersonaById('Startup-Founder')?.id).toBe('startup-founder');
    expect(findPersonaById('unknown')).toBeNull();
  });

  it('personaId wins over a different audience; unknown ids fall back to audience matching', async () => {
    const byId = await personaModule.enrich(ctxFor({ personaId: 'product-manager', audience: 'senior developers' }));
    expect(byId.id).toBe('product-manager');
    const fallback = await personaModule.enrich(ctxFor({ personaId: 'nope', audience: 'senior developer' }));
    expect(fallback.id).toBe('senior-developer');
  });
});

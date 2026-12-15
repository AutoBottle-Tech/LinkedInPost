import type { LlmRef } from '../../llmFromWorker';

/** Resolved per-module LLM overrides (module name -> model). Missing entries fall back to the run's default LlmRef. */
export type LlmByModule = Record<string, LlmRef>;

export function pickLlm(map: LlmByModule | undefined, moduleName: string, fallback: LlmRef): LlmRef {
  return map?.[moduleName] ?? fallback;
}

export const LLM_PROVIDER_IDS = ['gemini', 'grok', 'openrouter'] as const;

export const LLM_PROVIDER_LABELS: Record<(typeof LLM_PROVIDER_IDS)[number], string> = {
  gemini: 'Gemini',
  grok: 'Grok (xAI)',
  openrouter: 'OpenRouter',
};

export function getProviderLabel(id: string): string {
  const key = String(id ?? '').trim();
  if (!key) return 'Unknown';
  return Object.prototype.hasOwnProperty.call(LLM_PROVIDER_LABELS, key)
    ? LLM_PROVIDER_LABELS[key as (typeof LLM_PROVIDER_IDS)[number]]
    : key;
}

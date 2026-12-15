import { normalizeWorkerApiUrl } from '@/services/backendApi';
import type { ChannelId } from '@/integrations/channels';
import type { WeekPlanItem } from './weekPlan';

interface Envelope<T> {
  ok?: boolean;
  data?: T;
  error?: string;
}

/** Calls the worker `generateWeekPlan` action. */
export async function generateWeekPlan(
  idToken: string,
  req: { theme: string; days: number; channels: ChannelId[] },
  endpoint: string = import.meta.env.VITE_WORKER_URL || '',
): Promise<WeekPlanItem[]> {
  const url = normalizeWorkerApiUrl(endpoint);
  if (!url) throw new Error('Missing VITE_WORKER_URL. Add your deployed Cloudflare Worker URL to the frontend environment.');
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'generateWeekPlan', idToken, payload: req }),
    });
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  let parsed: Envelope<{ items: WeekPlanItem[] }>;
  try {
    parsed = (await res.json()) as Envelope<{ items: WeekPlanItem[] }>;
  } catch {
    if (res.status === 401) throw new Error('Unauthorized: your session expired. Please sign in again.');
    throw new Error(`The backend is temporarily unavailable (status ${res.status}). Please try again.`);
  }
  if (!res.ok || !parsed.ok || !parsed.data) {
    if (res.status === 401 && !parsed.error) throw new Error('Unauthorized: your session expired. Please sign in again.');
    throw new Error(parsed.error || `Request failed with status ${res.status}.`);
  }
  return Array.isArray(parsed.data.items) ? parsed.data.items : [];
}

/** HMAC-SHA256 signing for the render callback (GitHub Actions -> Worker). */
const enc = new TextEncoder();

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}

/** Header value `t=<unix seconds>,v1=<hex>`; signature covers `${t}.${body}`. */
export async function signRenderCallback(secret: string, body: string, nowSeconds: number): Promise<string> {
  return `t=${nowSeconds},v1=${await hmacHex(secret, `${nowSeconds}.${body}`)}`;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const RENDER_CALLBACK_TOLERANCE_SECONDS = 300;

export async function verifyRenderCallback(
  secret: string,
  header: string | null,
  body: string,
  nowSeconds: number,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!secret) return { ok: false, reason: 'callback secret is not configured' };
  const parts = Object.fromEntries(
    String(header || '')
      .split(',')
      .map((p) => p.trim().split('='))
      .filter((kv) => kv.length === 2) as Array<[string, string]>,
  );
  const t = Number(parts.t);
  if (!Number.isFinite(t) || !parts.v1) return { ok: false, reason: 'malformed signature header' };
  if (Math.abs(nowSeconds - t) > RENDER_CALLBACK_TOLERANCE_SECONDS) return { ok: false, reason: 'signature timestamp outside tolerance' };
  const expected = await hmacHex(secret, `${t}.${body}`);
  return timingSafeEqual(expected, parts.v1) ? { ok: true } : { ok: false, reason: 'signature mismatch' };
}

/**
 * Pure helpers that mirror how the worker formats text for Telegram and WhatsApp,
 * so the previews show what recipients will actually see.
 *
 * Keep in sync with worker/src/integrations/telegram (markdownToTelegramHtml)
 * and worker/src/integrations/whatsapp (markdownToWhatsApp).
 */

export type InlineKind = 'text' | 'bold' | 'italic' | 'strike' | 'mono' | 'link';
export interface InlineToken {
  kind: InlineKind;
  text: string;
}

const BOLD_MD = /\*\*([^*\n](?:[^*\n]|\*(?!\*))*?)\*\*/g;

/** Same conversion the worker applies before sending to WhatsApp: **bold** -> *bold*. */
export function markdownToWhatsApp(text: string): string {
  return String(text ?? '').replace(BOLD_MD, '*$1*');
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Same HTML the worker sends to Telegram (parse_mode HTML): escaped text with **bold** as <b>. */
export function markdownToTelegramHtml(text: string): string {
  return escapeHtml(String(text ?? '')).replace(BOLD_MD, '<b>$1</b>');
}

const URL_RE = /(https?:\/\/[^\s<>]+[^\s<>.,;:!?)\]'"])/g;

function linkify(text: string): InlineToken[] {
  const out: InlineToken[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push({ kind: 'text', text: text.slice(last, idx) });
    out.push({ kind: 'link', text: m[0] });
    last = idx + m[0].length;
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) });
  return out;
}

/** Telegram: only **bold** is converted by the worker; URLs are auto-linked by the client. */
export function tokenizeTelegram(line: string): InlineToken[] {
  const out: InlineToken[] = [];
  let last = 0;
  for (const m of line.matchAll(BOLD_MD)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push(...linkify(line.slice(last, idx)));
    out.push({ kind: 'bold', text: m[1]! });
    last = idx + m[0].length;
  }
  if (last < line.length) out.push(...linkify(line.slice(last)));
  return out;
}

// WhatsApp markers must hug non-space content and sit on a word boundary.
const WA_INLINE =
  /(?<![\p{L}\p{N}])(?:```([^`\n]+)```|\*([^*\s](?:[^*\n]*[^*\s])?)\*|_([^_\s](?:[^_\n]*[^_\s])?)_|~([^~\s](?:[^~\n]*[^~\s])?)~)(?![\p{L}\p{N}])/gu;

/** WhatsApp: converts **bold** like the worker, then renders *bold*, _italic_, ~strike~, ```mono```. */
export function tokenizeWhatsApp(line: string): InlineToken[] {
  const converted = markdownToWhatsApp(line);
  const out: InlineToken[] = [];
  let last = 0;
  for (const m of converted.matchAll(WA_INLINE)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push(...linkify(converted.slice(last, idx)));
    if (m[1] !== undefined) out.push({ kind: 'mono', text: m[1] });
    else if (m[2] !== undefined) out.push({ kind: 'bold', text: m[2] });
    else if (m[3] !== undefined) out.push({ kind: 'italic', text: m[3] });
    else out.push({ kind: 'strike', text: m[4]! });
    last = idx + m[0].length;
  }
  if (last < converted.length) out.push(...linkify(converted.slice(last)));
  return out;
}

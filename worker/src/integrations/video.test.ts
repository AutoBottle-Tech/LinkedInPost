import { describe, expect, it, vi } from 'vitest';
import { publishInstagramReel } from './instagram/video';
import { publishLinkedInVideo } from './linkedin/video';
import { sendTelegramVideo, TELEGRAM_BOT_API_UPLOAD_LIMIT_BYTES } from './telegram/video';
import { sendWhatsAppVideo } from './whatsapp/video';

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' }, ...init });
const noSleep = async () => undefined;

type Call = { url: string; init?: RequestInit };
function scripted(handlers: Array<(c: Call) => Response>) {
  const calls: Call[] = [];
  let i = 0;
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init };
    calls.push(call);
    const h = handlers[Math.min(i, handlers.length - 1)]!;
    i += 1;
    return h(call);
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

describe('sendTelegramVideo', () => {
  it('uploads bytes with sendVideo and supports_streaming', async () => {
    const { fn, calls } = scripted([
      () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
      () => json({ ok: true, result: { message_id: 42 } }),
    ]);
    const r = await sendTelegramVideo({ botToken: 'T', chatId: '1', videoUrl: 'https://x/v.mp4', caption: 'hi' }, fn);
    expect(r.messageId).toBe('42');
    expect(calls[1]!.url).toBe('https://api.telegram.org/botT/sendVideo');
    const form = calls[1]!.init!.body as FormData;
    expect(form.get('supports_streaming')).toBe('true');
    expect(form.get('caption')).toBe('hi');
  });

  it('refuses files over the 50 MB Bot API limit before uploading', async () => {
    const { fn, calls } = scripted([
      () => new Response('x', { status: 200, headers: { 'content-length': String(TELEGRAM_BOT_API_UPLOAD_LIMIT_BYTES + 1) } }),
    ]);
    await expect(sendTelegramVideo({ botToken: 'T', chatId: '1', videoUrl: 'https://x/v.mp4' }, fn)).rejects.toThrow(/50 MB/);
    expect(calls).toHaveLength(1);
  });

  it('sends an over-long caption as a follow-up message instead of truncating', async () => {
    const { fn, calls } = scripted([
      () => new Response(new Uint8Array([1]), { status: 200 }),
      () => json({ ok: true, result: { message_id: 7 } }),
      () => json({ ok: true }),
    ]);
    await sendTelegramVideo({ botToken: 'T', chatId: '1', videoUrl: 'https://x/v.mp4', caption: 'a'.repeat(1500) }, fn);
    expect((calls[1]!.init!.body as FormData).get('caption')).toBeNull();
    expect(calls[2]!.url).toContain('/sendMessage');
  });

  it('surfaces the Telegram error description', async () => {
    const { fn } = scripted([
      () => new Response(new Uint8Array([1]), { status: 200 }),
      () => json({ ok: false, description: 'chat not found' }, { status: 400 }),
    ]);
    await expect(sendTelegramVideo({ botToken: 'T', chatId: '1', videoUrl: 'https://x/v.mp4' }, fn)).rejects.toThrow('chat not found');
  });
});

describe('publishInstagramReel', () => {
  const req = { accessToken: 'tok', instagramUserId: 'u1', caption: 'c', videoUrl: 'https://x/v.mp4' };

  it('creates a REELS container, waits for FINISHED, then publishes', async () => {
    const { fn, calls } = scripted([
      () => json({ id: 'cont1' }),
      () => json({ status_code: 'IN_PROGRESS' }),
      () => json({ status_code: 'IN_PROGRESS' }),
      () => json({ status_code: 'FINISHED' }),
      () => json({ id: 'post9' }),
    ]);
    const r = await publishInstagramReel(req, { fetchImpl: fn, sleep: noSleep, pollIntervalMs: 1 });
    expect(r.postId).toBe('post9');
    const create = JSON.parse(String(calls[0]!.init!.body));
    expect(create.media_type).toBe('REELS');
    expect(create.video_url).toBe('https://x/v.mp4');
    expect(calls[4]!.url).toContain('/media_publish');
  });

  it('does not publish when processing never finishes', async () => {
    const { fn, calls } = scripted([() => json({ id: 'cont1' }), () => json({ status_code: 'IN_PROGRESS' })]);
    await expect(publishInstagramReel(req, { fetchImpl: fn, sleep: noSleep, maxAttempts: 3 })).rejects.toThrow(/still processing/);
    expect(calls.some((c) => c.url.includes('media_publish'))).toBe(false);
  });

  it('fails on ERROR status', async () => {
    const { fn } = scripted([() => json({ id: 'cont1' }), () => json({ status_code: 'ERROR' })]);
    await expect(publishInstagramReel(req, { fetchImpl: fn, sleep: noSleep })).rejects.toThrow(/not publishable: error/);
  });

  it('requests the status field and includes the error detail and EXPIRED state', async () => {
    const { fn, calls } = scripted([
      () => json({ id: 'cont1' }),
      () => json({ status_code: 'ERROR', status: 'Error: Media upload has failed (2207026)' }),
    ]);
    await expect(publishInstagramReel(req, { fetchImpl: fn, sleep: noSleep })).rejects.toThrow(/error \(Error: Media upload has failed/);
    expect(calls[1]!.url).toContain('fields=status_code,status');
    const exp = scripted([() => json({ id: 'c2' }), () => json({ status_code: 'EXPIRED' })]);
    await expect(publishInstagramReel(req, { fetchImpl: exp.fn, sleep: noSleep })).rejects.toThrow(/expired/);
    expect(exp.calls.some((c) => c.url.includes('media_publish'))).toBe(false);
  });
});

describe('sendWhatsAppVideo', () => {
  it('posts a video message by link with caption', async () => {
    const { fn, calls } = scripted([() => json({ messages: [{ id: 'wamid.1' }] })]);
    const r = await sendWhatsAppVideo({ accessToken: 'a', phoneNumberId: 'p', to: '1555', videoUrl: 'https://x/v.mp4', caption: 'hey' }, fn);
    expect(r.messageId).toBe('wamid.1');
    const body = JSON.parse(String(calls[0]!.init!.body));
    expect(body.type).toBe('video');
    expect(body.video).toEqual({ link: 'https://x/v.mp4', caption: 'hey' });
  });
});

describe('publishLinkedInVideo', () => {
  const req = { accessToken: 'a', personUrn: 'urn:li:person:1', text: 'post', videoUrl: 'https://x/v.mp4' };
  const init = () =>
    json({
      value: {
        video: 'urn:li:video:V1',
        uploadToken: 'tok',
        uploadInstructions: [
          { uploadUrl: 'https://up/1', firstByte: 0, lastByte: 3 },
          { uploadUrl: 'https://up/2', firstByte: 4, lastByte: 5 },
        ],
      },
    });

  it('uploads parts in order, finalizes with ETags, waits for AVAILABLE, then posts', async () => {
    const { fn, calls } = scripted([
      () => new Response(new Uint8Array([0, 1, 2, 3, 4, 5]), { status: 200 }),
      init,
      () => new Response(null, { status: 200, headers: { etag: '"e1"' } }),
      () => new Response(null, { status: 200, headers: { etag: '"e2"' } }),
      () => json({}),
      () => json({ status: 'PROCESSING' }),
      () => json({ status: 'AVAILABLE' }),
      () => new Response(null, { status: 201, headers: { 'x-restli-id': 'urn:li:share:S1' } }),
    ]);
    const r = await publishLinkedInVideo(req, { fetchImpl: fn, sleep: noSleep });
    expect(r.postId).toBe('urn:li:share:S1');
    expect(JSON.parse(String(calls[1]!.init!.body)).initializeUploadRequest.fileSizeBytes).toBe(6);
    expect((calls[2]!.init!.body as Uint8Array).byteLength).toBe(4);
    expect((calls[3]!.init!.body as Uint8Array).byteLength).toBe(2);
    expect(JSON.parse(String(calls[4]!.init!.body)).finalizeUploadRequest.uploadedPartIds).toEqual(['e1', 'e2']);
    expect(JSON.parse(String(calls[7]!.init!.body)).content.media.id).toBe('urn:li:video:V1');
  });

  it('does not post when LinkedIn processing fails', async () => {
    const { fn, calls } = scripted([
      () => new Response(new Uint8Array([0, 1, 2, 3, 4, 5]), { status: 200 }),
      init,
      () => new Response(null, { status: 200, headers: { etag: '"e1"' } }),
      () => new Response(null, { status: 200, headers: { etag: '"e2"' } }),
      () => json({}),
      () => json({ status: 'PROCESSING_FAILED', processingFailureReason: 'bad format' }),
    ]);
    await expect(publishLinkedInVideo(req, { fetchImpl: fn, sleep: noSleep })).rejects.toThrow(/bad format/);
    expect(calls.some((c) => c.url.endsWith('/rest/posts'))).toBe(false);
  });

  it('fails if a part upload returns no ETag', async () => {
    const { fn } = scripted([
      () => new Response(new Uint8Array([0, 1, 2, 3, 4, 5]), { status: 200 }),
      init,
      () => new Response(null, { status: 200 }),
    ]);
    await expect(publishLinkedInVideo(req, { fetchImpl: fn, sleep: noSleep })).rejects.toThrow(/no ETag/);
  });
});

import type { BackendApi, PublishContentResult } from '@/services/backendApi';
import type { SheetRow } from '@/services/sheets';
import { buildPdfFromJpegs } from './pdfExport';

export async function blobBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

/** Builds a PDF Blob (one page per slide JPEG). */
export async function slidesToPdfBlob(jpegBlobs: Blob[], title: string): Promise<Blob> {
  const pdf = buildPdfFromJpegs(await Promise.all(jpegBlobs.map(blobBytes)), { title });
  return new Blob([pdf as BlobPart], { type: 'application/pdf' });
}

/** Safe file name stem from a topic/title. */
export function fileStem(text: string, fallback = 'carousel'): string {
  const s = text.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').toLowerCase().slice(0, 50);
  return s || fallback;
}

/** Triggers a browser download of a Blob. */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Sequential downloads with a short gap (browsers drop rapid multi-downloads). */
export async function downloadAll(blobs: Blob[], nameFor: (i: number) => string, gapMs = 250): Promise<void> {
  for (let i = 0; i < blobs.length; i += 1) {
    downloadBlob(blobs[i], nameFor(i));
    if (i < blobs.length - 1) await new Promise((r) => setTimeout(r, gapMs));
  }
}

export interface LinkedInDocumentPublishInput {
  api: Pick<BackendApi, 'uploadDraftDocument' | 'publishContent' | 'saveDocument'>;
  idToken: string;
  row: SheetRow;
  message: string;
  pdf: Blob;
  title: string;
  /** Reused on Retry so a repeat cannot post twice. */
  idempotencyKey?: string;
}

/** Uploads the PDF and persists it on the topic row (`saveDocument`) so scheduled / queued LinkedIn publish use it. */
export async function saveLinkedInDocument(input: {
  api: Pick<BackendApi, 'uploadDraftDocument' | 'saveDocument'>;
  idToken: string;
  topicId: string;
  pdf: Blob;
  title: string;
}): Promise<{ documentUrl: string; documentTitle: string }> {
  const { api, idToken, topicId, pdf, title } = input;
  const { documentUrl } = await api.uploadDraftDocument(idToken, pdf, `${fileStem(title)}.pdf`, topicId);
  if (!documentUrl) throw new Error('The PDF upload did not return a link.');
  return api.saveDocument(idToken, topicId, documentUrl, title.slice(0, 200));
}

/** Uploads the PDF, then publishes it to LinkedIn as a native document post (documentUrl + documentTitle). */
export async function publishLinkedInDocument(input: LinkedInDocumentPublishInput): Promise<PublishContentResult> {
  const { api, idToken, row, message, pdf, title, idempotencyKey } = input;
  const { documentUrl } = await api.uploadDraftDocument(idToken, pdf, `${fileStem(title)}.pdf`, row.topicId);
  if (!documentUrl) throw new Error('The PDF upload did not return a link.');
  // Persist for queue/schedule too (best effort; the immediate publish below passes the URL explicitly).
  await api.saveDocument(idToken, row.topicId, documentUrl, title.slice(0, 200)).catch((e) => console.warn('[carousel] saveDocument failed', e));
  return api.publishContent(idToken, {
    ...(idempotencyKey ? { idempotencyKey } : {}),
    row,
    channel: 'linkedin',
    message,
    documentUrl,
    documentTitle: title.slice(0, 200),
  });
}

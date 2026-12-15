/**
 * Minimal dependency-free PDF writer: one JPEG per page (DCTDecode), page sized to the image.
 * Used for the carousel "Download PDF" and LinkedIn native document carousel.
 */

export interface JpegInfo { width: number; height: number; components: number }

/** Reads size and component count from a baseline/progressive JPEG's SOF marker. Throws when not a JPEG. */
export function readJpegInfo(bytes: Uint8Array): JpegInfo {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('Not a JPEG image.');
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) { i += 1; continue; }
    const marker = bytes[i + 1];
    if (marker === 0xff) { i += 1; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    // SOF0-SOF15 except DHT (c4), JPG (c8) and DAC (cc).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (bytes[i + 5] << 8) | bytes[i + 6], width: (bytes[i + 7] << 8) | bytes[i + 8], components: bytes[i + 9] };
    }
    i += 2 + len;
  }
  throw new Error('Could not read the JPEG dimensions.');
}

/** Pixels to PDF points (px * 0.75 gives a 1080 px slide a 810 pt page). */
const PX_TO_PT = 0.75;

const enc = new TextEncoder();

function pdfString(s: string): string {
  return `(${s.replace(/[\\()]/g, (c) => `\\${c}`).replace(/[^\x20-\x7e]/g, '?')})`;
}

export interface BuildPdfOptions { title?: string }

/** Builds a PDF with one page per JPEG. Throws on an empty list or non-JPEG data. */
export function buildPdfFromJpegs(jpegs: Uint8Array[], options: BuildPdfOptions = {}): Uint8Array {
  if (jpegs.length === 0) throw new Error('At least one slide is needed to build a PDF.');
  const infos = jpegs.map(readJpegInfo);
  const n = jpegs.length;
  // Object ids: 1 catalog, 2 pages, 3 info, then per page i: page, contents, image.
  const pageId = (i: number) => 4 + i * 3;
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (c: Uint8Array | string) => {
    const b = typeof c === 'string' ? enc.encode(c) : c;
    chunks.push(b);
    length += b.length;
  };
  const begin = (id: number) => { offsets[id] = length; push(`${id} 0 obj\n`); };

  push('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n'); // high-bit comment marks the file as binary
  begin(1); push('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  begin(2); push(`<< /Type /Pages /Count ${n} /Kids [${infos.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] >>\nendobj\n`);
  begin(3); push(`<< /Title ${pdfString(options.title || 'Carousel')} /Producer (LinkedInPost) >>\nendobj\n`);
  infos.forEach((info, i) => {
    const w = +(info.width * PX_TO_PT).toFixed(2);
    const h = +(info.height * PX_TO_PT).toFixed(2);
    const id = pageId(i);
    begin(id);
    push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>\nendobj\n`);
    const content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
    begin(id + 1);
    push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`);
    begin(id + 2);
    const cs = info.components === 1 ? '/DeviceGray' : info.components === 4 ? '/DeviceCMYK' : '/DeviceRGB';
    const decode = info.components === 4 ? ' /Decode [1 0 1 0 1 0 1 0]' : '';
    push(`<< /Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode${decode} /Length ${jpegs[i].length} >>\nstream\n`);
    push(jpegs[i]);
    push('\nendstream\nendobj\n');
  });
  const total = 4 + n * 3;
  const xrefAt = length;
  let xref = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let id = 1; id < total; id += 1) xref += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  push(xref);
  push(`trailer\n<< /Size ${total} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let pos = 0;
  for (const c of chunks) { out.set(c, pos); pos += c.length; }
  return out;
}

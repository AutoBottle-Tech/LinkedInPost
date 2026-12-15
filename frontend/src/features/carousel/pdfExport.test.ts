import { describe, expect, it } from 'vitest';
import { buildPdfFromJpegs, readJpegInfo } from './pdfExport';

/** Smallest structurally valid JPEG header: SOI, SOF0 (w x h, 3 components), EOI. */
function fakeJpeg(width: number, height: number, components = 3): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, // APP0 with empty payload
    0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, components,
    1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0,
    0xff, 0xd9,
  ]);
}

const text = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

describe('readJpegInfo', () => {
  it('reads size and components', () => {
    expect(readJpegInfo(fakeJpeg(1080, 1350))).toEqual({ width: 1080, height: 1350, components: 3 });
  });
  it('rejects non-JPEG data', () => {
    expect(() => readJpegInfo(new Uint8Array([1, 2, 3, 4, 5]))).toThrow(/JPEG/);
  });
});

describe('buildPdfFromJpegs', () => {
  it('writes header, one page per slide, and a correct xref/trailer', () => {
    const pdf = buildPdfFromJpegs([fakeJpeg(1080, 1080), fakeJpeg(1080, 1350), fakeJpeg(1080, 1080)], { title: 'My (deck)' });
    const s = text(pdf);
    expect(s.startsWith('%PDF-1.4')).toBe(true);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(s).toContain('/Count 3');
    expect((s.match(/\/Type \/Page /g) ?? []).length).toBe(3);
    expect(s).toContain('/MediaBox [0 0 810 1012.5]');
    expect(s).toContain('/Title (My \\(deck\\))');
    // startxref points at the xref table
    const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(s)![1]);
    expect(s.slice(startxref, startxref + 4)).toBe('xref');
    // every xref entry points at "<id> 0 obj"
    const size = Number(/\/Size (\d+)/.exec(s)![1]);
    expect(size).toBe(4 + 3 * 3);
    const entries = s.slice(startxref).split('\n').slice(3, 3 + size - 1);
    entries.forEach((line, idx) => {
      const off = Number(line.slice(0, 10));
      expect(s.slice(off, off + `${idx + 1} 0 obj`.length)).toBe(`${idx + 1} 0 obj`);
    });
  });

  it('embeds the JPEG bytes unchanged', () => {
    const jpg = fakeJpeg(100, 50);
    const pdf = buildPdfFromJpegs([jpg]);
    const hex = Array.from(pdf).map((b) => b.toString(16).padStart(2, '0')).join('');
    expect(hex).toContain(Array.from(jpg).map((b) => b.toString(16).padStart(2, '0')).join(''));
  });

  it('throws for no slides', () => {
    expect(() => buildPdfFromJpegs([])).toThrow();
  });
});

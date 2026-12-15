import { clampLines, isRtlText, wrapLines, type CarouselAspect, type Slide } from './slideModel';

export interface SlideTheme {
  id: string;
  label: string;
  bg: string;
  bgAccent: string;
  fg: string;
  muted: string;
  accent: string;
}

/** Branded, clean templates. All pass 4.5:1 for text on background. */
export const SLIDE_THEMES: SlideTheme[] = [
  { id: 'violet', label: 'Violet', bg: '#4c1d95', bgAccent: '#6d28d9', fg: '#ffffff', muted: '#ddd6fe', accent: '#fde68a' },
  { id: 'light', label: 'Light', bg: '#f8fafc', bgAccent: '#ede9fe', fg: '#111827', muted: '#4b5563', accent: '#6d28d9' },
  { id: 'ink', label: 'Ink', bg: '#111827', bgAccent: '#1f2937', fg: '#f9fafb', muted: '#d1d5db', accent: '#34d399' },
];

export const FONT = 'Inter, "Helvetica Neue", Arial, system-ui, sans-serif';

export function slideSize(aspect: CarouselAspect, width = 1080): { width: number; height: number } {
  return { width, height: aspect === '4:5' ? Math.round(width * 1.25) : width };
}

/** Draw one slide at the given width (all measurements scale from a 1080px design). */
export function drawSlide(
  canvas: HTMLCanvasElement,
  slide: Slide,
  index: number,
  total: number,
  opts: { aspect: CarouselAspect; theme: SlideTheme; width?: number },
): void {
  const { width, height } = slideSize(opts.aspect, opts.width ?? 1080);
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const u = width / 1080;
  const t = opts.theme;
  const pad = 96 * u;

  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, t.bg);
  grad.addColorStop(1, t.bgAccent);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const isCover = slide.role === 'cover' || index === 0;
  const maxW = width - pad * 2;

  // accent bar
  ctx.fillStyle = t.accent;
  ctx.fillRect(pad, pad, 72 * u, 10 * u);

  const headSize = (isCover ? 104 : 76) * u;
  ctx.font = `800 ${headSize}px ${FONT}`;
  const headLines = clampLines(wrapLines(slide.headline, maxW, (s) => ctx.measureText(s).width), isCover ? 6 : 5);
  const headLH = headSize * 1.14;
  const bodySize = 42 * u;
  ctx.font = `500 ${bodySize}px ${FONT}`;
  const bodyLines = clampLines(wrapLines(slide.body, maxW, (s) => ctx.measureText(s).width), 7);
  const bodyLH = bodySize * 1.45;
  const gap = bodyLines.length && headLines.length ? 48 * u : 0;
  const blockH = headLines.length * headLH + gap + bodyLines.length * bodyLH;
  let y = Math.max(pad + 80 * u, (height - blockH) / 2) + headSize * 0.85;

  ctx.fillStyle = t.fg;
  ctx.font = `800 ${headSize}px ${FONT}`;
  const headRtl = isRtlText(slide.headline);
  ctx.direction = headRtl ? 'rtl' : 'ltr';
  ctx.textAlign = headRtl ? 'right' : 'left';
  for (const line of headLines) { ctx.fillText(line, headRtl ? width - pad : pad, y); y += headLH; }
  y += gap - headSize * 0.85 + bodySize * 0.85;
  ctx.fillStyle = t.muted;
  ctx.font = `500 ${bodySize}px ${FONT}`;
  const bodyRtl = isRtlText(slide.body);
  ctx.direction = bodyRtl ? 'rtl' : 'ltr';
  ctx.textAlign = bodyRtl ? 'right' : 'left';
  for (const line of bodyLines) { ctx.fillText(line, bodyRtl ? width - pad : pad, y); y += bodyLH; }
  ctx.direction = 'ltr';
  ctx.textAlign = 'left';

  // slide counter
  ctx.fillStyle = t.muted;
  ctx.font = `600 ${32 * u}px ${FONT}`;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(`${index + 1} / ${total}`, pad, height - pad * 0.7);
  if (index < total - 1) {
    ctx.textAlign = 'right';
    ctx.fillStyle = t.accent;
    ctx.fillText('Swipe →', width - pad, height - pad * 0.7);
  }
}

export function renderSlideToBlob(
  slide: Slide,
  index: number,
  total: number,
  opts: { aspect: CarouselAspect; theme: SlideTheme },
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  drawSlide(canvas, slide, index, total, opts);
  return new Promise((resolve, reject) => {
    // JPEG: Instagram publishing rejects other formats.
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not render the slide image.'))), 'image/jpeg', 0.92);
  });
}

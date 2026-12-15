import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, Check, Download, FileText, Loader2, Plus, Sparkles, Trash2, Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useReviewFlow } from '../review/context/useReviewFlow';
import { useReviewFlowEditor } from '../review/context/ReviewFlowEditorContext';
import { friendlyError } from '../review/context/friendlyError';
import { cn } from '@/lib/cn';
import { BackendApi } from '@/services/backendApi';
import { readStoredIdToken } from '@/services/authToken';
import { downloadAll, downloadBlob, fileStem, publishLinkedInDocument, slidesToPdfBlob } from './carouselExport';
import { useCarousel } from './useCarousel';
import { carouselSignature } from './carouselContext';
import { SlideCanvas } from './SlideCanvas';
import { renderSlideToBlob, SLIDE_THEMES } from './renderSlide';
import {
  addSlideAfter, checklistBlocks, defaultAltText, getCarouselLimits, isCarouselChannel, moveSlide, planFromText,
  removeSlideAt, slidesFromPlan, updateSlide, validateCarousel, type Slide,
} from './slideModel';

type GenState = { kind: 'idle' } | { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'notice'; message: string };
type ApplyState = { kind: 'idle' } | { kind: 'working'; done: number; total: number } | { kind: 'error'; message: string } | { kind: 'done' };

const api = new BackendApi();

type ExportState = { kind: 'idle' } | { kind: 'working'; label: string } | { kind: 'error'; message: string } | { kind: 'done'; message: string };

const fieldCls = 'w-full rounded-md border border-border bg-white px-2 py-1.5 text-sm text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30';

export function CarouselBuilder() {
  const { sheetRow, deliveryChannel, selectedImageUrls, setSelectedImageUrls, handleUploadImageOption, setImageAltByUrl, onGenerateCarouselPlans } = useReviewFlow();
  const { editorText } = useReviewFlowEditor();
  const { slides, setSlides, aspect, setAspect, themeId, setThemeId, activeIndex, setActiveIndex, syncStatus, appliedSig, setAppliedSig } = useCarousel();
  const [gen, setGen] = useState<GenState>({ kind: 'idle' });
  const [apply, setApply] = useState<ApplyState>({ kind: 'idle' });
  const [announce, setAnnounce] = useState('');
  const [exp, setExp] = useState<ExportState>({ kind: 'idle' });
  const [altSaveWarning, setAltSaveWarning] = useState(false);

  const supported = isCarouselChannel(deliveryChannel);
  const lim = getCarouselLimits(deliveryChannel);
  const checklist = useMemo(() => validateCarousel(slides, editorText, deliveryChannel), [slides, editorText, deliveryChannel]);
  const blocked = checklistBlocks(checklist);
  const sig = carouselSignature(slides, aspect, themeId);
  const stale = appliedSig !== '' && appliedSig !== sig;

  if (!supported) {
    return (
      <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted">
        Carousels are available for Instagram and LinkedIn. Change the delivery channel to build slides.
      </p>
    );
  }

  const buildFromText = (notice?: string) => {
    setSlides(planFromText(editorText, deliveryChannel, sheetRow.topic));
    setActiveIndex(0);
    setGen(notice ? { kind: 'notice', message: notice } : { kind: 'idle' });
    setAnnounce('Slides built from your post text.');
  };

  const generate = async () => {
    if (!editorText.trim()) {
      setGen({ kind: 'error', message: 'Write or generate the post text first. The slides are planned from it.' });
      return;
    }
    setGen({ kind: 'loading' });
    try {
      if (!onGenerateCarouselPlans) throw new Error('AI slide planning is not available here.');
      const plans = await onGenerateCarouselPlans({
        row: sheetRow, editorText, scope: 'whole-post', selection: null, instruction: '',
      });
      const planned = slidesFromPlan(plans[0]?.plan, deliveryChannel);
      if (planned.length >= lim.minSlides) {
        setSlides(planned);
        setActiveIndex(0);
        setGen({ kind: 'idle' });
        setAnnounce(`${planned.length} slides planned.`);
      } else {
        buildFromText('The AI slide planner is not available right now, so the slides were built from your post text. Edit them freely.');
      }
    } catch (error) {
      setGen({ kind: 'error', message: friendlyError(error, 'Could not plan slides.').details || 'Could not plan slides. You can still build them from your post text.' });
    }
  };

  const mutate = (next: Slide[], focusIndex?: number, msg?: string) => {
    setSlides(next);
    if (focusIndex !== undefined) setActiveIndex(focusIndex);
    if (msg) setAnnounce(msg);
  };
  const move = (i: number, to: number) => {
    if (to < 0 || to >= slides.length) return;
    mutate(moveSlide(slides, i, to), to, `Slide moved to position ${to + 1} of ${slides.length}.`);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-move-btn="${to}"]`)?.focus());
  };

  const applyToPost = async () => {
    const theme = SLIDE_THEMES.find((t) => t.id === themeId) ?? SLIDE_THEMES[0];
    const previous = selectedImageUrls;
    setApply({ kind: 'working', done: 0, total: slides.length });
    try {
      const blobs: Blob[] = [];
      for (let i = 0; i < slides.length; i += 1) blobs.push(await renderSlideToBlob(slides[i], i, slides.length, { aspect, theme }));
      setSelectedImageUrls([]);
      const altByUrl: Record<string, string> = {};
      const uploaded: string[] = [];
      for (let i = 0; i < blobs.length; i += 1) {
        const url = await handleUploadImageOption(new File([blobs[i]], `carousel-slide-${String(i + 1).padStart(2, '0')}.jpg`, { type: 'image/jpeg' }));
        // Per-slide alt text travels with the image URL to publish (Instagram child alt_text, LinkedIn image altText).
        altByUrl[url] = slides[i].altText.trim() || defaultAltText(slides[i]);
        uploaded.push(url);
        setApply({ kind: 'working', done: i + 1, total: blobs.length });
      }
      setImageAltByUrl((prev) => ({ ...prev, ...altByUrl }));
      // Persist alt text on the row so queue, approve/schedule and scheduled publish use it too (best effort).
      setAltSaveWarning(false);
      const token = readStoredIdToken();
      if (token && sheetRow.topicId) {
        try {
          await api.saveImageAltTexts(token, sheetRow.topicId, uploaded.map((u) => altByUrl[u] ?? ''));
        } catch (error) {
          console.warn('[carousel] could not save alt text on the topic', error);
          setAltSaveWarning(true);
        }
      }
      setAppliedSig(sig);
      setApply({ kind: 'done' });
      setAnnounce(`${blobs.length} slide images added to the post.`);
    } catch (error) {
      setSelectedImageUrls(previous);
      setApply({ kind: 'error', message: friendlyError(error, 'Could not upload the slides.').details || 'Could not upload the slide images. Your previous images were kept. Try again.' });
    }
  };

  const busy = apply.kind === 'working';
  const exportBusy = exp.kind === 'working';
  const deckTitle = (slides[0]?.headline || sheetRow.topic || 'Carousel').trim();

  const renderAll = async (label: string): Promise<Blob[]> => {
    const theme = SLIDE_THEMES.find((t) => t.id === themeId) ?? SLIDE_THEMES[0];
    const blobs: Blob[] = [];
    for (let i = 0; i < slides.length; i += 1) {
      setExp({ kind: 'working', label: `${label} (${i + 1} of ${slides.length})…` });
      blobs.push(await renderSlideToBlob(slides[i], i, slides.length, { aspect, theme }));
    }
    return blobs;
  };
  const runExport = async (fn: () => Promise<string>) => {
    try {
      setExp({ kind: 'done', message: await fn() });
    } catch (error) {
      setExp({ kind: 'error', message: friendlyError(error, 'Could not export the slides.').details || 'Could not export the slides. Try again.' });
    }
  };
  const downloadPdf = () => void runExport(async () => {
    const pdf = await slidesToPdfBlob(await renderAll('Rendering slide'), deckTitle);
    downloadBlob(pdf, `${fileStem(deckTitle)}.pdf`);
    return 'PDF downloaded.';
  });
  const downloadImages = () => void runExport(async () => {
    const blobs = await renderAll('Rendering slide');
    await downloadAll(blobs, (i) => `${fileStem(deckTitle)}-${String(i + 1).padStart(2, '0')}.jpg`);
    return `${blobs.length} images downloaded.`;
  });
  const publishDocument = () => void runExport(async () => {
    const token = readStoredIdToken();
    if (!token) throw new Error('Sign in again to publish.');
    if (!window.confirm('Publish this carousel to LinkedIn now as a document post, using the post text as the caption?')) return 'Publishing cancelled.';
    const pdf = await slidesToPdfBlob(await renderAll('Rendering slide'), deckTitle);
    setExp({ kind: 'working', label: 'Uploading the PDF and publishing to LinkedIn…' });
    await publishLinkedInDocument({ api, idToken: token, row: sheetRow, message: editorText.trim(), pdf, title: deckTitle });
    return 'Published to LinkedIn as a document carousel.';
  });

  return (
    <div className="space-y-3" data-testid="carousel-builder">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">Carousel slides</h3>
          <p className="text-[11px] text-muted">
            {slides.length} of {lim.maxSlides} slides. Needs {lim.minSlides} to {lim.maxSlides}.
            {syncStatus === 'saving' ? <span data-testid="carousel-sync"> Saving…</span> : null}
            {syncStatus === 'saved' ? <span data-testid="carousel-sync"> Saved to this topic.</span> : null}
            {syncStatus === 'error' ? <span data-testid="carousel-sync" className="text-amber-700"> Could not sync; kept on this device.</span> : null}
          </p>
        </div>
        {slides.length > 0 ? (
          <Button type="button" size="sm" variant="secondary" onClick={() => void generate()} disabled={gen.kind === 'loading' || busy} title="Replace all slides with a new plan">
            <Sparkles className="mr-1 size-3.5" aria-hidden /> Re-plan
          </Button>
        ) : null}
      </div>

      <p role="status" aria-live="polite" className="sr-only">{announce}</p>

      {gen.kind === 'error' ? (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">
          <p>{gen.message}</p>
          <div className="mt-2 flex gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => void generate()}>Try again</Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => buildFromText()}>Build from my post text</Button>
          </div>
        </div>
      ) : null}
      {gen.kind === 'notice' ? <p className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">{gen.message}</p> : null}

      {gen.kind === 'loading' ? (
        <div className="space-y-2" aria-busy="true" aria-label="Planning slides">
          {[0, 1, 2].map((i) => <div key={i} className="h-20 animate-pulse rounded-lg bg-violet-100/60" />)}
          <p className="flex items-center gap-1.5 text-xs text-muted"><Loader2 className="size-3.5 animate-spin" aria-hidden /> Planning your slides…</p>
        </div>
      ) : slides.length === 0 && gen.kind === 'error' ? null : slides.length === 0 ? (
        <div className="rounded-xl border border-dashed border-violet-300 bg-violet-50/40 p-4 text-center" data-testid="carousel-empty">
          <p className="text-sm font-semibold text-ink">Turn this post into a swipeable carousel</p>
          <p className="mx-auto mt-1 max-w-xs text-xs text-muted">We plan a cover, a few content slides and a call to action from your post text. You can edit everything.</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <Button type="button" size="sm" onClick={() => void generate()}><Sparkles className="mr-1 size-3.5" aria-hidden /> Plan slides</Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => buildFromText()}>Start from post text</Button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div role="radiogroup" aria-label="Slide shape" className="inline-flex rounded-md border border-border bg-white p-0.5">
              {(['1:1', '4:5'] as const).map((a) => (
                <button key={a} type="button" role="radio" aria-checked={aspect === a} onClick={() => setAspect(a)}
                  className={cn('min-h-[28px] rounded px-2.5 text-xs font-semibold focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:outline-none', aspect === a ? 'bg-primary text-white' : 'text-ink/75 hover:bg-violet-50')}>
                  {a === '1:1' ? 'Square 1:1' : 'Portrait 4:5'}
                </button>
              ))}
            </div>
            <div role="radiogroup" aria-label="Slide color theme" className="flex items-center gap-1.5">
              {SLIDE_THEMES.map((t) => (
                <button key={t.id} type="button" role="radio" aria-checked={themeId === t.id} aria-label={t.label} title={t.label} onClick={() => setThemeId(t.id)}
                  style={{ background: `linear-gradient(135deg, ${t.bg}, ${t.bgAccent})` }}
                  className={cn('size-7 rounded-full border border-black/10 dark:border-white/40 focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:outline-none', themeId === t.id && 'ring-2 ring-primary ring-offset-2')} />
              ))}
            </div>
          </div>

          <ol className="space-y-2" aria-label="Slides">
            {slides.map((s, i) => {
              const active = i === activeIndex;
              const hid = `slide-${s.id}-headline`;
              return (
                <li key={s.id} data-testid="slide-card" className={cn('rounded-xl border bg-white p-2.5 shadow-sm transition-colors', active ? 'border-primary/60 ring-1 ring-primary/30' : 'border-border')}
                  onFocusCapture={() => { if (!active) setActiveIndex(i); }}>
                  <div className="flex items-center gap-2">
                    <div className="w-14 shrink-0 overflow-hidden rounded-md border border-border"><SlideCanvas slide={s} index={i} total={slides.length} aspect={aspect} themeId={themeId} width={112} /></div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-ink">Slide {i + 1} <span className="font-normal capitalize text-muted">· {s.role}</span></p>
                    </div>
                    <div className="flex shrink-0 gap-0.5" role="group" aria-label={`Slide ${i + 1} actions`}>
                      <IconBtn label={`Move slide ${i + 1} up`} disabled={i === 0} onClick={() => move(i, i - 1)} data-move-btn={i}><ArrowUp className="size-4" aria-hidden /></IconBtn>
                      <IconBtn label={`Move slide ${i + 1} down`} disabled={i === slides.length - 1} onClick={() => move(i, i + 1)}><ArrowDown className="size-4" aria-hidden /></IconBtn>
                      <IconBtn label={`Add a slide after slide ${i + 1}`} disabled={slides.length >= lim.maxSlides} title={slides.length >= lim.maxSlides ? `Maximum is ${lim.maxSlides} slides` : undefined} onClick={() => mutate(addSlideAfter(slides, i, lim.maxSlides), i + 1, 'Slide added.')}><Plus className="size-4" aria-hidden /></IconBtn>
                      <IconBtn label={`Remove slide ${i + 1}`} disabled={slides.length <= 1} onClick={() => mutate(removeSlideAt(slides, i), Math.min(i, slides.length - 2), 'Slide removed.')}><Trash2 className="size-4" aria-hidden /></IconBtn>
                    </div>
                  </div>
                  <div className="mt-2 space-y-1.5"
                    onKeyDown={(e) => {
                      if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); move(i, i - 1); }
                      if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); move(i, i + 1); }
                    }}>
                    <label htmlFor={hid} className="block text-[11px] font-semibold text-ink/80">Headline <span className="font-normal text-muted tabular-nums">{s.headline.length}/{lim.headlineMax}</span></label>
                    <input id={hid} className={fieldCls} value={s.headline} maxLength={lim.headlineMax} onChange={(e) => setSlides((p) => updateSlide(p, s.id, { headline: e.target.value }))} />
                    <label htmlFor={`${hid}-b`} className="block text-[11px] font-semibold text-ink/80">Body <span className="font-normal text-muted tabular-nums">{s.body.length}/{lim.bodyMax}</span></label>
                    <textarea id={`${hid}-b`} rows={2} className={fieldCls} value={s.body} maxLength={lim.bodyMax} onChange={(e) => setSlides((p) => updateSlide(p, s.id, { body: e.target.value }))} />
                    <label htmlFor={`${hid}-a`} className="block text-[11px] font-semibold text-ink/80">Alt text <span className="font-normal text-muted">(describes the slide for screen readers)</span></label>
                    <div className="flex gap-1.5">
                      <input id={`${hid}-a`} className={fieldCls} value={s.altText} maxLength={120} placeholder="e.g. Slide titled “Why small teams ship faster”" onChange={(e) => setSlides((p) => updateSlide(p, s.id, { altText: e.target.value }))} />
                      <Button type="button" size="sm" variant="secondary" disabled={!s.headline && !s.body} onClick={() => setSlides((p) => updateSlide(p, s.id, { altText: defaultAltText(s) }))} title="Fill from the slide text">Fill</Button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
          <p className="text-[11px] text-muted">Tip: press Alt + Up or Down arrow inside a slide to move it.</p>

          <section aria-labelledby="carousel-checklist-h" className="rounded-xl border border-border bg-white p-3" data-testid="carousel-checklist">
            <h4 id="carousel-checklist-h" className="text-xs font-semibold text-ink">Ready to publish?</h4>
            <ul className="mt-1.5 space-y-1">
              {checklist.map((c) => (
                <li key={c.id} className={cn('flex items-start gap-1.5 text-xs', c.status === 'pass' ? 'text-emerald-700' : c.status === 'warn' ? 'text-amber-700' : 'text-red-700')}>
                  {c.status === 'pass' ? <Check className="mt-0.5 size-3.5 shrink-0" aria-hidden /> : c.status === 'warn' ? <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden /> : <X className="mt-0.5 size-3.5 shrink-0" aria-hidden />}
                  <span><span className="sr-only">{c.status === 'pass' ? 'Done: ' : c.status === 'warn' ? 'Recommended: ' : 'Fix: '}</span>{c.label}{c.hint ? <span className="text-muted"> — {c.hint}</span> : null}</span>
                </li>
              ))}
            </ul>
          </section>

          <div className="space-y-1.5">
            <Button type="button" className="w-full" disabled={blocked || busy} onClick={() => void applyToPost()} title={blocked ? 'Fix the items marked above first.' : 'Render the slides as images and attach them to this post'}>
              {busy ? <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden /> : <Upload className="mr-1.5 size-4" aria-hidden />}
              {busy ? `Uploading slide ${Math.min(apply.done + 1, apply.total)} of ${apply.total}…` : stale ? 'Update post images' : 'Use these slides as post images'}
            </Button>
            {apply.kind === 'error' ? <p role="alert" className="text-xs text-red-700">{apply.message}</p> : null}
            {apply.kind === 'done' && !stale ? <p className="text-xs font-semibold text-emerald-700">{selectedImageUrls.length} slide images are attached. You can publish now.</p> : null}
            {altSaveWarning ? <p className="text-xs text-amber-700">Slide descriptions are used for this publish, but could not be saved on the topic for queued or scheduled posts.</p> : null}
            {stale ? <p className="text-xs text-amber-700">You changed the slides after attaching them. Update the post images before publishing.</p> : null}
          </div>

          <div className="space-y-1.5 rounded-xl border border-border bg-white p-3" data-testid="carousel-export">
            <h4 className="text-xs font-semibold text-ink">Export</h4>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="secondary" disabled={blocked || exportBusy || busy} onClick={downloadPdf}>
                <FileText className="mr-1 size-3.5" aria-hidden /> Download PDF
              </Button>
              <Button type="button" size="sm" variant="secondary" disabled={blocked || exportBusy || busy} onClick={downloadImages}>
                <Download className="mr-1 size-3.5" aria-hidden /> Download all slides as images
              </Button>
              {deliveryChannel === 'linkedin' ? (
                <Button type="button" size="sm" disabled={blocked || exportBusy || busy || !editorText.trim()} onClick={publishDocument}
                  title="Publishes the slides as a swipeable PDF document on LinkedIn, with your post text as the caption">
                  Publish as LinkedIn document
                </Button>
              ) : null}
            </div>
            {exp.kind === 'working' ? <p role="status" className="flex items-center gap-1.5 text-xs text-muted"><Loader2 className="size-3.5 animate-spin" aria-hidden /> {exp.label}</p> : null}
            {exp.kind === 'error' ? <p role="alert" className="text-xs text-red-700">{exp.message}</p> : null}
            {exp.kind === 'done' ? <p role="status" className="text-xs font-semibold text-emerald-700">{exp.message}</p> : null}
          </div>
        </>
      )}
    </div>
  );
}

function IconBtn({ label, children, ...rest }: { label: string; children: React.ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement> & { 'data-move-btn'?: number }) {
  return (
    <button type="button" aria-label={label} title={rest.title ?? label} {...rest}
      className="flex size-8 items-center justify-center rounded-md text-ink/75 transition-colors hover:bg-violet-50 focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-35">
      {children}
    </button>
  );
}

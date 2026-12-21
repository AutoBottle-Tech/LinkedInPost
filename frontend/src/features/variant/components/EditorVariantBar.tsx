import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { useReviewFlow } from '../../review/context/useReviewFlow';
import { VariantCarousel } from './VariantCarousel';
import { GenerationNotices, ReviewVerdictDot } from './VariantMeta';
import { useGenerationMeta } from '../../../hooks/useGenerationMeta';
import { variantMetaForSlot } from '../../../lib/generationMeta';

export function EditorVariantBar() {
  const {
    row,
    sheetVariants,
    editorVariantIndex,
    pickCarouselIndex,
    handleLoadSheetVariant,
    setPickCarouselIndex,
  } = useReviewFlow();

  const generationMeta = useGenerationMeta(row?.topicId);
  const [expanded, setExpanded] = useState(false);
  const prevVariantIndexRef = useRef(editorVariantIndex);
  const rootRef = useRef<HTMLDivElement>(null);

  const highlightedVariantIndex = expanded
    ? pickCarouselIndex
    : editorVariantIndex !== null
      ? editorVariantIndex
      : pickCarouselIndex;

  // Auto-collapse when a variant is successfully loaded (editorVariantIndex changes)
  useEffect(() => {
    if (prevVariantIndexRef.current !== editorVariantIndex) {
      prevVariantIndexRef.current = editorVariantIndex;
      setExpanded(false); // eslint-disable-line react-hooks/set-state-in-effect
    }
  }, [editorVariantIndex]);

  // Sync the carousel to the active variant when expanding
  useEffect(() => {
    if (expanded && editorVariantIndex !== null) {
      setPickCarouselIndex(editorVariantIndex);
    }
  }, [expanded, editorVariantIndex, setPickCarouselIndex]);

  useEffect(() => {
    if (!expanded) return;
    const onPointerDown = (event: PointerEvent) => {
      const el = rootRef.current;
      if (!el || el.contains(event.target as Node)) return;
      setExpanded(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [expanded]);

  if (sheetVariants.length === 0) return null;

  return (
    <div ref={rootRef} className="relative shrink-0 border-b border-violet-200/35 bg-canvas/98 backdrop-blur-sm">
      <div className="flex items-center gap-2 px-4 py-2">
        <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-ink/50">
          Variants
        </span>

        <div
          role="tablist"
          aria-label="Post variants"
          className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto scrollbar-none"
        >
          {sheetVariants.map((variant, index) => {
            const variantMeta = variantMetaForSlot(generationMeta, variant.originalIndex, variant.text);
            const isHighlighted = index === highlightedVariantIndex;
            const full = (variant.text || '').replace(/\s+/g, ' ').trim();
            const snippet = full.length > 40 ? `${full.slice(0, 40).trimEnd()}…` : full;
            return (
              <button
                key={index}
                type="button"
                role="tab"
                aria-selected={isHighlighted}
                title={full ? `Variant ${index + 1}: ${snippet} (${full.length} chars)` : `Variant ${index + 1}`}
                onClick={() => handleLoadSheetVariant(index)}
                className={cn(
                  'flex max-w-[15rem] shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-all duration-150 outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
                  isHighlighted
                    ? 'bg-primary text-white shadow-sm ring-2 ring-primary/20'
                    : 'bg-violet-100/70 text-ink/65 hover:bg-violet-200/80 hover:text-ink/85',
                )}
              >
                <span className="shrink-0">V{index + 1}</span>
                {snippet ? <span className="min-w-0 truncate font-normal opacity-80">{snippet}</span> : null}
                <span className="shrink-0 font-normal tabular-nums opacity-70">{full.length}</span>
                <ReviewVerdictDot review={variantMeta?.review} />
              </button>
            );
          })}
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={() => setExpanded((x) => !x)}
          className="ml-auto shrink-0 size-7 min-h-0 min-w-0 rounded-lg text-ink/50 hover:text-ink/80"
          aria-label={expanded ? 'Collapse variant previews' : 'Expand variant previews'}
          title={expanded ? 'Hide previews' : 'Compare variants'}
          aria-expanded={expanded}
        >
          {expanded ? (
            <ChevronUp className="size-3.5" aria-hidden />
          ) : (
            <ChevronDown className="size-3.5" aria-hidden />
          )}
        </Button>
      </div>

      {/* Pattern, generation warnings and the "Generate images" action */}
      <GenerationNotices row={row} meta={generationMeta} firstVariantText={sheetVariants[0]?.text ?? ''} compact />

      {/* Overlay so the editor below is never pushed off screen */}
      {expanded && (
        <div className="absolute inset-x-0 top-full z-30 max-h-[320px] overflow-y-auto overscroll-contain border-b border-violet-200/50 bg-canvas px-4 pb-3 pt-2 shadow-lg">
          <VariantCarousel compact />
        </div>
      )}
    </div>
  );
}

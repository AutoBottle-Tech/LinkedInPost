import { ImageOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

/** Small inline notice shown under a preview (limits, delivery hints). */
export function PreviewNotice({
  children,
  tone = 'info',
  className,
}: {
  children: ReactNode;
  tone?: 'info' | 'warn' | 'error';
  className?: string;
}) {
  return (
    <p
      role={tone === 'info' ? 'note' : 'status'}
      className={cn(
        'mt-1.5 rounded-md border px-2 py-1 text-[0.68rem] leading-snug',
        tone === 'info' && 'border-slate-200 bg-slate-50 text-slate-600',
        tone === 'warn' && 'border-amber-200 bg-amber-50 text-amber-800',
        tone === 'error' && 'border-red-200 bg-red-50 text-red-700',
        className,
      )}
    >
      {children}
    </p>
  );
}

/** Friendly empty state for "no image attached yet" (not an error). */
export function NoImageState({
  onOpenMedia,
  className,
  hint = 'Add an image to make this post stand out.',
}: {
  onOpenMedia?: () => void;
  className?: string;
  hint?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-1.5 border border-dashed border-neutral-300 bg-neutral-50 px-3 py-4 text-center',
        className,
      )}
    >
      <ImageOff className="h-5 w-5 text-neutral-400" aria-hidden />
      <p className="text-xs font-semibold text-neutral-700">No image yet</p>
      <p className="text-[0.68rem] text-neutral-500">{hint}</p>
      {onOpenMedia ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenMedia();
          }}
          className="mt-1 cursor-pointer rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-[0.7rem] font-semibold text-neutral-700 hover:border-neutral-400"
        >
          Add image
        </button>
      ) : null}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const SHORTCUTS: { group: string; items: { keys: string[]; label: string }[] }[] = [
  {
    group: 'Anywhere',
    items: [
      { keys: ['?'], label: 'Show this help' },
      { keys: ['Esc'], label: 'Close dialog, drawer or menu; leave the draft review' },
      { keys: ['Tab'], label: 'Move focus (first Tab offers "Skip to main content")' },
    ],
  },
  {
    group: 'Editor',
    items: [
      { keys: ['Ctrl/Cmd', 'Z'], label: 'Undo' },
      { keys: ['Ctrl/Cmd', 'Shift', 'Z'], label: 'Redo (also Ctrl+Y)' },
    ],
  },
  {
    group: 'Variants and previews',
    items: [{ keys: ['←', '→'], label: 'Previous / next variant, preview or slide when focused' }],
  },
  {
    group: 'Carousel builder',
    items: [{ keys: ['Alt', '↑/↓'], label: 'Move the focused slide up / down' }],
  },
];

function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
}

/** Opens on "?" when not typing in a field. */
export function KeyboardShortcutsDialog() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
      e.preventDefault();
      setOpen((v) => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-md" data-testid="shortcuts-dialog">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>Press ? at any time to open or close this list.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {SHORTCUTS.map((g) => (
            <section key={g.group} aria-label={g.group}>
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted">{g.group}</h3>
              <ul className="space-y-1.5">
                {g.items.map((it) => (
                  <li key={it.label} className="flex items-start justify-between gap-3 text-sm text-ink">
                    <span>{it.label}</span>
                    <span className="flex shrink-0 items-center gap-1">
                      {it.keys.map((k) => (
                        <kbd
                          key={k}
                          className="rounded-md border border-border bg-surface-muted px-1.5 py-0.5 font-mono text-xs text-ink"
                        >
                          {k}
                        </kbd>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

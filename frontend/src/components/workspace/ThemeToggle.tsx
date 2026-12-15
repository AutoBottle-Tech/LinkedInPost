import { useEffect, useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  applyTheme,
  nextThemePreference,
  readThemePreference,
  storeThemePreference,
  type ThemePreference,
} from './theme';

const LABELS: Record<ThemePreference, string> = { system: 'System', light: 'Light', dark: 'Dark' };

/** Cycles system -> light -> dark. Persisted; follows OS changes while on "system". */
export function ThemeToggle() {
  const [pref, setPref] = useState<ThemePreference>(readThemePreference);

  useEffect(() => {
    applyTheme(pref);
    if (pref !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [pref]);

  const next = nextThemePreference(pref);
  const Icon = pref === 'dark' ? Moon : pref === 'light' ? Sun : Monitor;
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      onClick={() => {
        storeThemePreference(next);
        setPref(next);
      }}
      className="h-9 min-h-9 pointer-coarse:min-w-11 cursor-pointer gap-2 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
      aria-label={`Theme: ${LABELS[pref]}. Switch to ${LABELS[next]}`}
      title={`Theme: ${LABELS[pref]} (click for ${LABELS[next]})`}
      data-testid="theme-toggle"
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="hidden xl:inline">{LABELS[pref]}</span>
    </Button>
  );
}

import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

const RELOAD_STAMP_KEY = 'lazy-chunk-reload-at';
/** A second chunk failure inside this window is a real outage (not a stale deploy), so it is surfaced instead of looping. */
const RELOAD_COOLDOWN_MS = 15_000;

/** True for the errors browsers/Vite throw when a code-split chunk cannot be fetched (stale deploy, dev re-optimization, offline). */
export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? '');
  return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Loading chunk [\w-]+ failed|ChunkLoadError|Outdated Optimize Dep/i.test(
    message,
  );
}

/** Reload once for a chunk failure; never twice within the cooldown (prevents a reload loop while offline). */
export function shouldReloadForChunkError(error: unknown, lastReloadAt: number | null, now: number): boolean {
  if (!isChunkLoadError(error)) return false;
  return lastReloadAt === null || now - lastReloadAt > RELOAD_COOLDOWN_MS;
}

function readStamp(): number | null {
  try {
    const raw = window.sessionStorage.getItem(RELOAD_STAMP_KEY);
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

/**
 * `React.lazy` that survives a stale code-split chunk. After a new deploy (GitHub Pages replaces the hashed files) an
 * already-open tab fails to import the next page with "Failed to fetch dynamically imported module"; a single reload
 * picks up the new build. If the retry also fails the error reaches the error boundary as usual.
 */
// `any` props: this wraps arbitrary page components, exactly like React.lazy's own signature.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithReload<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await factory();
    } catch (error) {
      if (typeof window !== 'undefined' && shouldReloadForChunkError(error, readStamp(), Date.now())) {
        try {
          window.sessionStorage.setItem(RELOAD_STAMP_KEY, String(Date.now()));
        } catch {
          /* storage unavailable: still reload once */
        }
        window.location.reload();
        // Keep Suspense on its fallback while the page reloads instead of flashing an error.
        return new Promise<never>(() => {});
      }
      throw error;
    }
  });
}

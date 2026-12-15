/** Suspense fallback for lazily loaded pages/panels. Announced politely so screen readers hear the wait. */
export function PageLoading({ label = 'Loading…', className = 'p-8' }: { label?: string; className?: string }) {
  return (
    <div className={`${className} flex items-center gap-3 text-sm text-muted`} role="status" aria-live="polite" data-testid="page-loading">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-border border-t-primary" aria-hidden />
      {label}
    </div>
  );
}

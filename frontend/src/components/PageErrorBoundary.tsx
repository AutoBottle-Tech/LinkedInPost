import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';

interface Props {
  children: ReactNode;
  /** Changing this value (e.g. the route pathname) clears a caught error so navigation recovers the page. */
  resetKey?: string;
}

interface State {
  error: Error | null;
}

/**
 * Error boundary for routed page content. Unlike the app-level boundary it renders inside the workspace
 * shell, so the sidebar and header stay usable when one page hits a bad response or render bug.
 */
export class PageErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Page error:', error, info.componentStack);
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div
        role="alert"
        data-testid="page-error-boundary"
        className="glass-panel mx-auto mt-10 flex max-w-lg flex-col items-center gap-3 rounded-2xl p-8 text-center shadow-card"
      >
        <AlertTriangle className="h-8 w-8 text-amber-600" aria-hidden />
        <h2 className="font-heading text-xl font-semibold text-ink">This page ran into a problem</h2>
        <p className="text-sm leading-6 text-muted">
          {this.state.error.message || 'An unexpected error occurred.'} The rest of the app is still working — you can
          retry, or pick another page from the sidebar.
        </p>
        <button
          type="button"
          className="rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-fg transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          onClick={() => this.setState({ error: null })}
        >
          Try again
        </button>
      </div>
    );
  }
}

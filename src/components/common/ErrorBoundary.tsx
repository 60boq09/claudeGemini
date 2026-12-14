import { Component, type ErrorInfo, type ReactNode } from 'react';

export interface ErrorBoundaryProps {
  fallbackTitle?: string;
  resetKey?: string | number;
  onReset?: () => void;
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidUpdate(prevProps: Readonly<ErrorBoundaryProps>): void {
    if (this.state.error && this.props.resetKey !== prevProps.resetKey) {
      this.setState({ error: null });
    }
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error UI state is handled via getDerivedStateFromError.
  }

  private handleReset = () => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div
          role="alert"
          className="win-card mx-auto my-6 max-w-xl border border-[var(--win-danger-border)] bg-[var(--win-danger-bg)] p-5 text-sm text-[var(--win-text)]"
        >
          <p className="font-bold text-[var(--win-danger)]">
            {this.props.fallbackTitle ?? '表示中に予期しないエラーが発生しました'}
          </p>
          <p className="mt-1.5 break-words text-xs text-[var(--win-text-secondary)] [overflow-wrap:anywhere]">
            {this.state.error.message || 'Unknown error'}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={this.handleReset}
              className="win-btn-secondary px-3.5 text-xs"
            >
              再試行
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="win-btn-primary px-3.5 text-xs"
            >
              ページを再読み込み
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

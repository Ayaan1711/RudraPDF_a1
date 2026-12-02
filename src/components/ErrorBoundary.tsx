import { Component, type CSSProperties, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import './ErrorBoundary.css';

interface ErrorBoundaryProps {
  /** What failed, used in the fallback heading, e.g. "Page 3". */
  label: string;
  children?: ReactNode;
  /** One line of what the reader should do, or what is still safe. */
  note?: string;
  /** Extra buttons, rendered outside the failed subtree so they still work. */
  actions?: ReactNode;
  /** Centre the fallback in the window; used by the app-level boundary. */
  fullscreen?: boolean;
  /** Dense fallback for a small region, such as a single page. */
  compact?: boolean;
  /** Size the fallback to the region it replaces, so layout does not shift. */
  style?: CSSProperties;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Keeps a render error in one subtree from blanking the editor. The document
 * itself lives in state above these boundaries, so the fallback can still save
 * a copy, and "Try again" re-mounts the failed subtree without losing mark-ups.
 */
export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[RudraPDF] ${this.props.label} failed to render`, error, info.componentStack);
  }

  private retry = () => this.setState({ error: null });

  render() {
    const { label, note, actions, fullscreen, compact, style, children } = this.props;
    const { error } = this.state;
    if (!error) return children;

    const panel = (
      <div className={`crash${compact ? ' compact' : ''}`} style={style} role="alert">
        <div className="crash-icon">
          <AlertTriangle size={compact ? 16 : 19} />
        </div>
        <h3>{label} could not be displayed</h3>
        {note && <p>{note}</p>}
        <p className="crash-msg">{error.message || String(error)}</p>
        <div className="btn-row">
          <button className={`btn primary${compact ? ' sm' : ''}`} onClick={this.retry}>
            <RotateCcw size={14} /> Try again
          </button>
          {actions}
        </div>
      </div>
    );

    return fullscreen ? <div className="crash-page">{panel}</div> : panel;
  }
}

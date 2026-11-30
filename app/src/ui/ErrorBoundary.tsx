// No blank page on unexpected errors (M3): a plain-language message with a Reload button, used by the top-level
// error boundary (main.tsx) and by the start screen when the renderer cannot be created for a reason other than
// missing WebGL2.
import { Component, type ReactNode } from 'react';
import { Button } from '@/ui/components/ui/button';

const reloadPage = () => location.reload();

interface NoticeProps {
  title: string;
  children?: ReactNode;
  /** The error's own text, shown small for bug reports. */
  detail?: string;
  onReload?: () => void;
}

export function ReloadNotice({ title, children, detail, onReload = reloadPage }: NoticeProps) {
  return (
    <div
      role="alert"
      className="flex flex-col gap-3 rounded-lg border border-destructive/60 bg-card p-4 text-sm"
    >
      <p className="font-medium">{title}</p>
      {children && <div className="text-muted-foreground">{children}</div>}
      {detail && <p className="font-mono text-xs break-words text-muted-foreground">{detail}</p>}
      <div>
        <Button onClick={onReload}>Reload</Button>
      </div>
    </div>
  );
}

const errorText = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

interface BoundaryProps {
  children: ReactNode;
  onReload?: () => void;
}

/**
 * Catches errors thrown while rendering (and in effects) anywhere below it; one, at the top (main.tsx). React logs
 * the error itself. Errors in event handlers and promises are not caught here: the screens show those inline.
 */
export class ErrorBoundary extends Component<BoundaryProps, { error: unknown }> {
  override state: { error: unknown } = { error: undefined };

  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error('unknown error') };
  }

  override render() {
    if (this.state.error === undefined) return this.props.children;
    return (
      <main className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-6 sm:py-10">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Portrait Lab</h1>
        <ReloadNotice
          title="Something went wrong and Portrait Lab stopped."
          detail={errorText(this.state.error)}
          onReload={this.props.onReload}
        >
          Reloading the page usually fixes this. You will need to choose your photo again: it was never
          uploaded or stored anywhere.
        </ReloadNotice>
      </main>
    );
  }
}

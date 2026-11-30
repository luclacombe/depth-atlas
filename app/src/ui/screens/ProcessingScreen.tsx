import { Check, LoaderCircle } from 'lucide-react';
import { Button } from '@/ui/components/ui/button';
import { Progress } from '@/ui/components/ui/progress';
import type { DownloadState } from '@/ui/state';

interface Props {
  downloads: Record<string, DownloadState>;
  steps: { depth?: boolean; mask?: boolean };
  backend?: 'webgpu' | 'wasm';
  error?: string;
  onCancel?: () => void;
  onRetry?: () => void;
}

const MB = (b: number) => (b / 1e6).toFixed(1);
const LABEL: Record<string, string> = {
  'onnx-community/depth-anything-v2-small': 'Depth model',
  'Xenova/modnet': 'Mask model',
};

function Step({ label, state }: { label: string; state?: boolean }) {
  return (
    <li className="flex items-center gap-2 text-sm">
      {state === true ? (
        <Check aria-hidden className="size-4 text-gh-green" />
      ) : (
        <LoaderCircle
          aria-hidden
          className={state === false ? 'size-4 animate-spin text-gh-blue' : 'size-4 text-muted-foreground'}
        />
      )}
      <span className={state === undefined ? 'text-muted-foreground' : undefined}>{label}</span>
    </li>
  );
}

export function ProcessingScreen({ downloads, steps, backend, error, onCancel, onRetry }: Props) {
  const entries = Object.entries(downloads).filter(([, d]) => d.total > 0 && d.loaded < d.total);
  return (
    <section className="flex flex-col gap-4" aria-live="polite">
      <h2 className="text-lg font-semibold">Reading depth</h2>
      {entries.length > 0 && (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">Downloading models (first time only)</p>
          {entries.map(([model, d]) => (
            <div key={model} className="flex flex-col gap-1">
              <div className="flex justify-between text-sm tabular-nums">
                <span>{LABEL[model] ?? model}</span>
                <span className="text-muted-foreground">
                  {MB(d.loaded)} / {MB(d.total)} MB
                </span>
              </div>
              <Progress value={(100 * d.loaded) / d.total} aria-label={`${LABEL[model] ?? model} download`} />
            </div>
          ))}
        </div>
      )}
      <ul className="flex flex-col gap-2">
        <Step label="Depth" state={steps.depth} />
        <Step label="Subject mask" state={steps.mask} />
      </ul>
      {backend === 'wasm' && (
        <p className="text-sm text-muted-foreground">
          Using slower mode (no WebGPU): this takes a few seconds.
        </p>
      )}
      {error && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-lg border border-destructive/60 bg-card p-3 text-sm"
        >
          <p>{error}</p>
          {onRetry && (
            <Button size="sm" variant="secondary" onClick={onRetry} className="self-start">
              Try again
            </Button>
          )}
        </div>
      )}
      {onCancel && (
        <Button variant="outline" onClick={onCancel} className="self-start">
          Cancel
        </Button>
      )}
    </section>
  );
}

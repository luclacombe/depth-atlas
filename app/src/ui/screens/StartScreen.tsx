import { useRef, useState } from 'react';
import { ImageUp } from 'lucide-react';
import { Button } from '@/ui/components/ui/button';
import { ReloadNotice } from '@/ui/ErrorBoundary';
import { cn } from '@/ui/lib/utils';
import type { Example } from '@/ui/types';

const REPO = 'https://github.com/luclacombe/portrait-lab';

interface Props {
  examples: Example[];
  /** Licence notices of the build (bundled packages and models). */
  licencesUrl?: string;
  onFile: (file: File) => void;
  busy: boolean;
  error?: string;
  /** Set when WebGL2 is missing: shown instead of the drop zone. */
  noWebGL?: boolean;
  /** Set when the renderer could not be created for another reason (its error text): shown with a Reload button. */
  rendererFailed?: string;
  /** Label of a look from a shared link ("Moiré, Accent"), applied once the photo is ready. */
  sharedLook?: string;
}

export function StartScreen({
  examples,
  licencesUrl,
  onFile,
  busy,
  error,
  noWebGL,
  rendererFailed,
  sharedLook,
}: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Portrait Lab</h1>
        <p className="text-muted-foreground">
          Turn your photo into a depth-made avatar. Runs entirely in your browser.
        </p>
      </div>

      {sharedLook && !noWebGL && rendererFailed === undefined && (
        <p className="rounded-lg border border-gh-blue/50 bg-card px-3 py-2 text-sm">
          This link holds a look: <span className="font-medium">{sharedLook}</span>. It is applied once your
          photo is ready.
        </p>
      )}

      {noWebGL ? (
        <div role="alert" className="rounded-lg border border-destructive/60 bg-card p-4 text-sm">
          <p className="font-medium">This browser cannot run Portrait Lab: WebGL2 is not available.</p>
          <p className="mt-1 text-muted-foreground">
            It works in current Chrome, Edge, Firefox and Safari (desktop and mobile). Check that hardware
            acceleration is turned on.
          </p>
        </div>
      ) : rendererFailed !== undefined ? (
        <ReloadNotice title="Portrait Lab could not start its image renderer." detail={rendererFailed}>
          Reloading the page usually fixes this. If it keeps happening, try another browser or turn on
          hardware acceleration.
        </ReloadNotice>
      ) : (
        <div
          className={cn(
            'flex flex-col items-center gap-3 rounded-lg border border-dashed bg-card px-4 py-10 text-center transition-colors',
            over && 'border-gh-blue bg-secondary',
          )}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            const f = e.dataTransfer.files[0];
            if (f) onFile(f);
          }}
        >
          <ImageUp aria-hidden className="size-8 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">Drop a portrait here, or</p>
          <Button onClick={() => input.current?.click()} disabled={busy}>
            {busy ? 'Opening…' : 'Choose a photo'}
          </Button>
          <input
            ref={input}
            type="file"
            accept="image/*"
            className="sr-only"
            aria-label="Choose a photo"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) onFile(f);
            }}
          />
          <p className="text-xs text-muted-foreground">
            JPEG, PNG or WebP. A head-and-shoulders photo works best.
          </p>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <p className="text-sm text-muted-foreground">
        <span className="font-medium text-foreground">Private by design:</span> your photo never leaves your
        device. The depth and mask models (about 70 to 115 MB, once) download from Hugging Face, which sees
        your IP address like any download.
      </p>

      {examples.length > 0 && (
        <ul className="grid grid-cols-3 gap-3" aria-label="Examples">
          {examples.map((ex) => (
            <li key={ex.src}>
              <img
                src={ex.src}
                alt={ex.alt}
                width={512}
                height={512}
                loading="lazy"
                className="aspect-square w-full rounded-full border object-cover"
              />
            </li>
          ))}
        </ul>
      )}

      <footer className="text-xs text-muted-foreground">
        <a className="underline underline-offset-2 hover:text-foreground" href={REPO}>
          Source code
        </a>{' '}
        (MIT). The models, Depth Anything V2 Small and MODNet, are Apache-2.0.
        {licencesUrl && (
          <>
            {' '}
            <a className="underline underline-offset-2 hover:text-foreground" href={licencesUrl}>
              Licences and notices
            </a>
          </>
        )}
      </footer>
    </section>
  );
}

// Export (docs/spec/ui.md §2.9): size 1024 / 512 / 460, an editable file name (sanitised, .png enforced), Download.
// "As avatar" shows a small round preview, for a GitHub-style circle crop. Errors stay inline with Try again.
import { useEffect, useId, useRef, useState } from 'react';
import type { Engine } from '@/core/engine';
import { REF_SIZE } from '@/core/signals';
import { Segmented } from '@/ui/components/Segmented';
import { Button } from '@/ui/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/ui/components/ui/dialog';
import { Input } from '@/ui/components/ui/input';
import { Switch } from '@/ui/components/ui/switch';
import { cleanFileName, download, EXPORT_SIZES } from '@/ui/lib/export';

const THUMB = 120;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  engine: Engine;
  /** depth-atlas-<look>-<preset|custom>.png */
  suggestedName: string;
  /** "Moiré, Sunset", or the compose "Moiré + Features". */
  lookLabel: string;
}

export function ExportDialog({ open, onOpenChange, engine, suggestedName, lookLabel }: Props) {
  const nameId = useId();
  const avatarId = useId();
  const [size, setSize] = useState<number>(EXPORT_SIZES[0]);
  const [name, setName] = useState(suggestedName);
  const [avatar, setAvatar] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const thumb = useRef<HTMLCanvasElement>(null);

  // A fresh dialog each time: the current look's name, the default size, no old error.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setName(suggestedName);
      setSize(EXPORT_SIZES[0]);
      setError(undefined);
    }
  }

  useEffect(() => {
    if (!open || !avatar) return;
    let alive = true;
    const id = requestAnimationFrame(() => {
      const px = Math.min(REF_SIZE, Math.round(THUMB * Math.max(1, devicePixelRatio || 1)));
      engine
        .toBitmap(px)
        .then((bmp) => {
          const c = thumb.current;
          if (alive && c) {
            c.width = bmp.width;
            c.height = bmp.height;
            c.getContext('2d')?.drawImage(bmp, 0, 0);
          }
          bmp.close();
        })
        .catch(() => {}); // no render yet: the circle stays empty
    });
    return () => {
      alive = false;
      cancelAnimationFrame(id);
    };
  }, [open, avatar, engine]);

  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      download(await engine.exportPNG(size), cleanFileName(name, suggestedName));
      onOpenChange(false);
    } catch (e) {
      setError(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[380px]">
        <DialogHeader>
          <DialogTitle>Export PNG</DialogTitle>
          <DialogDescription>{lookLabel}, as a square PNG.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-muted-foreground">Size</span>
          <Segmented
            label="Size"
            mono
            value={String(size)}
            options={EXPORT_SIZES.map((s) => ({ value: String(s), label: `${s} px` }))}
            onChange={(v) => setSize(Number(v))}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={nameId} className="text-xs text-muted-foreground">
            File name
          </label>
          <Input
            id={nameId}
            value={name}
            onChange={(e) => setName(e.target.value)}
            spellCheck={false}
            autoComplete="off"
            className="font-mono text-xs"
          />
        </div>
        <div className="flex items-center gap-2">
          <Switch id={avatarId} checked={avatar} onCheckedChange={setAvatar} />
          <label htmlFor={avatarId} className="text-[13px]">
            As avatar
          </label>
        </div>
        {avatar && (
          <canvas
            ref={thumb}
            width={1}
            height={1}
            role="img"
            aria-label={`Round preview: ${lookLabel}`}
            className="mx-auto aspect-square rounded-full border"
            style={{ width: THUMB }}
          />
        )}
        {error && (
          <p role="alert" className="text-[13px] text-destructive">
            {error}
          </p>
        )}
        <Button onClick={save} disabled={busy}>
          {busy ? 'Exporting…' : error ? 'Try again' : `Download ${size} px PNG`}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

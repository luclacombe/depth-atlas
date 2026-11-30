// Export dialog (docs/spec/ui.md §3): size 1024 (default) / 512 / 460, file name, download via an object URL.
import { useEffect, useId, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import type { Renderer } from '@/core/renderer';
import { REF_SIZE } from '@/core/signals';
import { Button } from '@/ui/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/ui/components/ui/dialog';
import { Input } from '@/ui/components/ui/input';
import { Label } from '@/ui/components/ui/label';
import { ToggleGroup, ToggleGroupItem } from '@/ui/components/ui/toggle-group';
import { cleanFileName, download, EXPORT_SIZES } from '@/ui/lib/export';

const THUMB = 120;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  getRenderer: () => Renderer | null;
  /** portrait-lab-<effect>-<preset>.png */
  suggestedName: string;
  /** Describes the look, e.g. "Moiré, Sunset". */
  lookLabel: string;
}

export function ExportDialog({ open, onOpenChange, getRenderer, suggestedName, lookLabel }: Props) {
  const nameId = useId();
  const sizeId = useId();
  const [size, setSize] = useState<number>(EXPORT_SIZES[0]);
  const [name, setName] = useState(suggestedName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const thumb = useRef<HTMLCanvasElement>(null);

  // A fresh dialog each time: the current look's name, default size, no old error.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setName(suggestedName);
      setSize(EXPORT_SIZES[0]);
      setError(undefined);
    }
  }

  // "The preview above": a small circle of the look being exported.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const id = requestAnimationFrame(() => {
      const c = thumb.current;
      const r = getRenderer();
      if (!c || !r) return;
      const px = Math.min(REF_SIZE, Math.round(THUMB * Math.max(1, window.devicePixelRatio || 1)));
      r.toBitmap(px)
        .then((bmp) => {
          if (alive) {
            c.width = bmp.width;
            c.height = bmp.height;
            c.getContext('2d')?.drawImage(bmp, 0, 0);
          }
          bmp.close();
        })
        .catch(() => {});
    });
    return () => {
      alive = false;
      cancelAnimationFrame(id);
    };
  }, [open, getRenderer]);

  const save = async () => {
    const r = getRenderer();
    if (!r) return;
    setBusy(true);
    setError(undefined);
    try {
      const blob = await r.exportPNG(size);
      download(blob, cleanFileName(name, suggestedName));
      onOpenChange(false);
    } catch (e) {
      setError(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Export PNG</DialogTitle>
          <DialogDescription>{lookLabel}, as a square PNG.</DialogDescription>
        </DialogHeader>
        <canvas
          ref={thumb}
          width={1}
          height={1}
          role="img"
          aria-label={`Preview of the export: ${lookLabel}`}
          className="mx-auto aspect-square rounded-full border"
          style={{ width: THUMB }}
        />
        <div className="flex flex-col gap-2">
          <span id={sizeId} className="text-sm font-medium">
            Size
          </span>
          <ToggleGroup
            type="single"
            value={String(size)}
            onValueChange={(v) => v && setSize(Number(v))}
            aria-labelledby={sizeId}
          >
            {EXPORT_SIZES.map((s) => (
              <ToggleGroupItem key={s} value={String(s)} className="tabular-nums">
                {s} px
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={nameId}>File name</Label>
          <Input
            id={nameId}
            value={name}
            onChange={(e) => setName(e.target.value)}
            spellCheck={false}
            autoComplete="off"
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-col gap-2">
          <Button onClick={save} disabled={busy}>
            <Download aria-hidden />
            {busy ? 'Exporting…' : error ? 'Try again' : `Download ${size} px PNG`}
          </Button>
          <p className="text-xs text-muted-foreground">
            GitHub crops avatars to a circle; the preview above shows roughly what it will look like.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

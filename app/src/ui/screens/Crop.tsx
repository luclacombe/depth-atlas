// Crop (ui.md §2.2, kept from v0, changed): a square, no round overlay. Pan and zoom by pointer, touch and keyboard.
import { useState } from 'react';
import Cropper, { type Area } from 'react-easy-crop';
import type { CropBox } from '@/core/signals';
import { Button } from '@/ui/components/ui/button';

interface Props {
  imageUrl: string;
  imageSize: { width: number; height: number };
  initial: CropBox;
  onChange: (crop: CropBox) => void;
  onContinue: () => void;
  onBack: () => void;
  /** The photo is being read (Continue was pressed; the first-run screen follows after about a second). */
  busy?: boolean;
}

export function Crop({ imageUrl, imageSize, initial, onChange, onContinue, onBack, busy }: Props) {
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);

  const toBox = (a: Area): CropBox => {
    // react-easy-crop reports pixels of the decoded image; keep the square inside it
    const size = Math.max(
      1,
      Math.min(Math.round(Math.min(a.width, a.height)), imageSize.width, imageSize.height),
    );
    const x = Math.min(Math.max(0, Math.round(a.x)), imageSize.width - size);
    const y = Math.min(Math.max(0, Math.round(a.y)), imageSize.height - size);
    return { x, y, size };
  };

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-5">
      <header className="flex items-center gap-3">
        <h1 className="mr-auto text-[15px] font-semibold">Depth Atlas</h1>
        <span className="font-mono text-xs text-muted-foreground">crop</span>
      </header>
      <div className="relative aspect-square w-full overflow-hidden rounded-[2px] border bg-(--panel)">
        <Cropper
          image={imageUrl}
          crop={crop}
          zoom={zoom}
          aspect={1}
          cropShape="rect"
          showGrid={false}
          objectFit="contain"
          initialCroppedAreaPixels={{ x: initial.x, y: initial.y, width: initial.size, height: initial.size }}
          onCropChange={setCrop}
          onZoomChange={setZoom}
          onCropComplete={(_, px) => onChange(toBox(px))}
        />
      </div>
      <label className="flex items-center gap-3 text-[13px] text-muted-foreground">
        Zoom
        <input
          type="range"
          min={1}
          max={4}
          step={0.01}
          value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))}
          className="w-full accent-(--hi)"
          aria-valuetext={`${zoom.toFixed(2)} times`}
        />
      </label>
      <div className="flex gap-2">
        <Button variant="outline" onClick={onBack}>
          Back
        </Button>
        <Button onClick={onContinue} disabled={busy} className="ml-auto">
          {busy ? 'Reading the photo…' : 'Continue'}
        </Button>
      </div>
    </main>
  );
}

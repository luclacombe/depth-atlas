import { useState } from 'react';
import Cropper, { type Area } from 'react-easy-crop';
import { Button } from '@/ui/components/ui/button';
import type { CropBox } from '@/core/signals';

interface Props {
  imageUrl: string;
  imageSize: { width: number; height: number };
  initial: CropBox;
  onChange: (crop: CropBox) => void;
  onContinue: () => void;
  onBack: () => void;
}

/** Square crop with a round overlay (what an avatar shows). Pan + zoom by pointer, touch and keyboard. */
export function CropScreen({ imageUrl, imageSize, initial, onChange, onContinue, onBack }: Props) {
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
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">Crop</h2>
      <div className="relative aspect-square w-full overflow-hidden rounded-lg border bg-card">
        <Cropper
          image={imageUrl}
          crop={crop}
          zoom={zoom}
          aspect={1}
          cropShape="round"
          showGrid={false}
          objectFit="contain"
          initialCroppedAreaPixels={{ x: initial.x, y: initial.y, width: initial.size, height: initial.size }}
          onCropChange={setCrop}
          onZoomChange={setZoom}
          onCropComplete={(_, px) => onChange(toBox(px))}
        />
      </div>
      <label className="flex items-center gap-3 text-sm text-muted-foreground">
        Zoom
        <input
          type="range"
          min={1}
          max={4}
          step={0.01}
          value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))}
          className="w-full accent-gh-blue"
          aria-valuetext={`${zoom.toFixed(2)} times`}
        />
      </label>
      <div className="flex gap-2">
        <Button variant="outline" onClick={onBack}>
          New photo
        </Button>
        <Button onClick={onContinue} className="ml-auto">
          Continue
        </Button>
      </div>
    </section>
  );
}

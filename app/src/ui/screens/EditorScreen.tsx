import { Download } from 'lucide-react';
import { Button } from '@/ui/components/ui/button';

interface Props {
  label: string;
  exporting: boolean;
  error?: string;
  onExport: () => void;
  onChangeCrop?: () => void;
  onNewPhoto: () => void;
}

/** M1 bare editor: the preview canvas (rendered by PortraitApp above this), export and navigation. */
export function EditorControls({ label, exporting, error, onExport, onChangeCrop, onNewPhoto }: Props) {
  return (
    <section className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{label}</p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={onExport} disabled={exporting}>
          <Download aria-hidden />
          {exporting ? 'Exporting…' : 'Export PNG (1024 px)'}
        </Button>
        {onChangeCrop && (
          <Button variant="outline" onClick={onChangeCrop}>
            Change crop
          </Button>
        )}
        <Button variant="outline" onClick={onNewPhoto}>
          New photo
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        GitHub crops avatars to a circle; the preview above shows roughly what it will look like.
      </p>
    </section>
  );
}

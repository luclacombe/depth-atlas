// A static image (U7's offline renders from fixture b). A missing file shows a plain panel with its name instead of a
// broken image, so a look added before its images were rendered still has a tile.
import { useState } from 'react';
import { cn } from '@/ui/lib/utils';

interface Props {
  src: string;
  alt: string;
  /** Shown on the panel when the image is missing. */
  name: string;
  size?: number;
  className?: string;
  loading?: 'lazy' | 'eager';
  /** The page's largest image (the home hero): fetched first. */
  priority?: boolean;
}

export function Thumb({ src, alt, name, size = 256, className, loading = 'lazy', priority }: Props) {
  const [missing, setMissing] = useState<string>();
  if (missing === src)
    return (
      <span
        role={alt ? 'img' : undefined}
        aria-label={alt || undefined}
        aria-hidden={alt ? undefined : true}
        className={cn(
          'flex aspect-square items-center justify-center overflow-hidden bg-(--panel) p-1 text-center font-mono text-[10px] text-muted-foreground',
          className,
        )}
      >
        {name}
      </span>
    );
  return (
    <img
      src={src}
      alt={alt}
      width={size}
      height={size}
      loading={loading}
      fetchPriority={priority ? 'high' : undefined}
      decoding="async"
      onError={() => setMissing(src)}
      className={cn('aspect-square bg-(--panel) object-cover', className)}
    />
  );
}

// Compose (docs/spec/ui.md §2.5): two looks shown as an equation, A + B = C, so the user sees what each contributes.
// In chroma mode the A tile shows only A's luma and the B tile only B's chroma (BT.601 YCbCr at constant Y); in the
// other modes both show in full. Controls: B gives, where (m), α; the formula under them. Loaded on first use.
import { useEffect, useRef, type Dispatch } from 'react';
import type { Family, LookInfo } from '@/core/effects';
import type { Engine } from '@/core/engine';
import { BLEND_MODES, BLEND_WHERE, type BlendMode } from '@/core/renderer';
import { MathText } from '@/ui/components/Formula';
import { Segmented } from '@/ui/components/Segmented';
import { NativeSelect } from '@/ui/components/ui/native-select';
import { Slider } from '@/ui/components/ui/slider';
import { cn } from '@/ui/lib/utils';
import { splitYCbCr } from '@/ui/lib/ycbcr';
import type { Action, State } from '@/ui/state';

/** Tiles are redrawn this long after the last render, so a slider drag does not read pixels back every frame. */
const TILE_DELAY_MS = 120;
const TILE_PX = 256;

const X_LINE: Record<BlendMode, string> = {
  chroma: 'X = (Y(A), CbCr(B))',
  multiply: 'X = A ⊙ B',
  over: 'X = B',
};
const TAG: Record<BlendMode, [string, string]> = {
  chroma: ['luma', 'chroma'],
  multiply: ['full', 'full'],
  over: ['full', 'full'],
};

type Scene = Pick<State, 'a' | 'b' | 'mode' | 'where' | 'mix' | 'subject' | 'selected'>;

interface RowProps {
  engine: Engine;
  scene: Scene;
  looks: LookInfo[];
  families: Family[];
  dispatch: Dispatch<Action>;
  /** Changes after each successful compose render: the tiles follow it. */
  drawnAt: number;
}

function LookPicker({
  label,
  value,
  looks,
  families,
  onPick,
}: {
  label: string;
  value: string;
  looks: LookInfo[];
  families: Family[];
  onPick: (l: LookInfo) => void;
}) {
  return (
    <NativeSelect
      aria-label={label}
      value={value}
      onChange={(e) => onPick(looks.find((l) => l.id === e.target.value)!)}
      className="h-7 border-transparent bg-transparent pr-6 pl-1 text-xs hover:border-border"
    >
      {families.map((f) => (
        <optgroup key={f.id} label={f.label}>
          {looks
            .filter((l) => l.family === f.id)
            .map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
        </optgroup>
      ))}
    </NativeSelect>
  );
}

/** The A + B = C row. A and B select the layer the inspector edits. */
export function ComposeRow({ engine, scene, looks, families, dispatch, drawnAt }: RowProps) {
  const tiles = useRef<(HTMLCanvasElement | null)[]>([]);
  const { mode } = scene;

  useEffect(() => {
    if (!drawnAt) return;
    let alive = true;
    const t = setTimeout(async () => {
      const layers = ['a', 'b', undefined] as const;
      for (const [i, layer] of layers.entries()) {
        const c = tiles.current[i];
        const ctx = c?.getContext('2d', { willReadFrequently: true });
        if (!c || !ctx) continue;
        try {
          const bmp = await engine.toBitmap(TILE_PX, layer);
          if (!alive) return bmp.close();
          ctx.drawImage(bmp, 0, 0, c.width, c.height);
          bmp.close();
          if (mode === 'chroma' && layer) {
            const img = ctx.getImageData(0, 0, c.width, c.height);
            splitYCbCr(img.data, layer === 'a' ? 'luma' : 'chroma');
            ctx.putImageData(img, 0, 0);
          }
        } catch {
          // no compose render yet (a look still preparing): the tile keeps its last picture
        }
      }
    }, TILE_DELAY_MS);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [engine, drawnAt, mode]);

  const label = (id: string) => looks.find((l) => l.id === id)?.label ?? id;
  const tile = (i: number, layer: 'a' | 'b' | undefined) => {
    const l = layer && (layer === 'a' ? scene.a : scene.b);
    const name = layer
      ? `${layer.toUpperCase()}, ${label(l!.look)}${mode === 'chroma' ? `, ${TAG.chroma[i]} only` : ''}`
      : 'C, the result';
    const canvas = (
      <canvas
        ref={(el) => void (tiles.current[i] = el)}
        width={TILE_PX}
        height={TILE_PX}
        role="img"
        aria-label={name}
        className="block size-full bg-(--panel)"
      />
    );
    return (
      <figure
        className="flex w-[min(110px,26vw)] shrink-0 flex-col gap-1 lg:w-auto lg:flex-1"
        data-tile={layer ?? 'c'}
      >
        {layer ? (
          <button
            type="button"
            aria-pressed={scene.selected === layer}
            aria-label={`Edit ${layer.toUpperCase()}: ${label(l!.look)}`}
            onClick={() => dispatch({ type: 'select', layer })}
            className={cn(
              'aspect-square overflow-hidden rounded-[3px] border-2',
              scene.selected === layer ? 'border-(--hi)' : 'border-transparent hover:border-border',
            )}
          >
            {canvas}
          </button>
        ) : (
          <div className="aspect-square overflow-hidden rounded-[3px] border-2 border-transparent">
            {canvas}
          </div>
        )}
        <figcaption className="flex min-w-0 flex-col gap-0.5">
          {layer ? (
            <LookPicker
              label={`Look ${layer.toUpperCase()}`}
              value={l!.look}
              looks={looks}
              families={families}
              onPick={(info) => dispatch({ type: 'pickLook', info, layer })}
            />
          ) : (
            <span className="h-7 px-1 text-xs leading-7">C</span>
          )}
          <span className="px-1 font-mono text-[10px] text-muted-foreground">
            {layer ? `${layer.toUpperCase()} · ${TAG[mode][i]}` : `C · ${mode}`}
          </span>
        </figcaption>
      </figure>
    );
  };
  const op = (s: string) => (
    <span aria-hidden className="formula shrink-0 self-center pb-10 text-lg text-muted-foreground">
      {s}
    </span>
  );

  return (
    <div
      role="group"
      aria-label="Compose: A + B = C"
      className="flex items-start gap-1.5 lg:gap-3"
      data-testid="compose-row"
    >
      {tile(0, 'a')}
      {op('+')}
      {tile(1, 'b')}
      {op('=')}
      {tile(2, undefined)}
    </div>
  );
}

/** B gives, where (m), α, and the formula. `where` hides in scene mode (m = 1 there). */
export function ComposeControls({ scene, dispatch }: Pick<RowProps, 'scene' | 'dispatch'>) {
  return (
    <section aria-label="Blend" className="flex flex-col gap-3" data-testid="compose-controls">
      <div className="flex flex-col gap-1">
        <span className="font-mono text-[11px] text-muted-foreground">B gives</span>
        <Segmented
          label="B gives"
          mono
          value={scene.mode}
          options={BLEND_MODES.map((m) => ({ value: m, label: m }))}
          onChange={(mode) => dispatch({ type: 'blend', mode })}
        />
      </div>
      {scene.subject !== 'scene' && (
        <div className="flex flex-col gap-1">
          <span className="font-mono text-[11px] text-muted-foreground">
            where (<MathText text="m" />)
          </span>
          <Segmented
            label="Where B applies (m)"
            mono
            value={scene.where}
            options={BLEND_WHERE.map((w) => ({ value: w, label: w }))}
            onChange={(where) => dispatch({ type: 'blend', where })}
          />
        </div>
      )}
      <div className="flex flex-col gap-1">
        <div className="flex items-baseline justify-between">
          <span id="mix-label" className="font-mono text-[11px] text-muted-foreground">
            <MathText text="α" /> mix
          </span>
          <span className="mono font-mono text-xs">{scene.mix.toFixed(2)}</span>
        </div>
        <Slider
          min={0}
          max={1}
          step={0.01}
          value={[scene.mix]}
          onValueChange={([mix]) => dispatch({ type: 'blend', mix })}
          className="h-6"
          thumbProps={{ 'aria-labelledby': 'mix-label', 'aria-valuetext': scene.mix.toFixed(2) }}
        />
      </div>
      <div className="formula flex flex-col text-[15px] leading-relaxed" data-testid="compose-formula">
        <MathText text="C = lerp(A, X, α·m)" />
        <MathText text={X_LINE[scene.mode]} />
      </div>
    </section>
  );
}

// The URL hash holds the look (effect + params, via core/params.ts encodeParams); never the image (ui.md §3).
import type { EffectInfo } from '@/core/effects';
import { decodeParams, encodeParams } from '@/core/params';
import type { EffectId, Params } from '@/core/renderer';
import { CUSTOM, matchPreset } from '@/ui/look';
import type { Look } from '@/ui/state';

export interface SharedLook extends Look {
  effect: EffectId;
}

/** The look a hash describes, with its preset recognised when the params match one exactly; null if none. */
export function lookFromHash(hash: string, effects: EffectInfo[]): SharedLook | null {
  const d = decodeParams(hash, effects);
  if (!d) return null;
  const info = effects.find((e) => e.id === d.effect)!;
  const preset = matchPreset(info, d.params);
  return {
    effect: d.effect,
    params: d.params,
    presetId: preset ?? CUSTOM,
    basePreset: preset ?? info.presets[0].id,
  };
}

/** Put the look in the address bar without a history entry (path and query, e.g. ?fixture=a, are kept).
 * Returns the full link to the look, and whether the address bar now shows it. */
export function writeHash(effect: EffectId, params: Params): { link: string; written: boolean } {
  const hash = encodeParams(effect, params);
  let written = true;
  try {
    if (location.hash.slice(1) !== hash) history.replaceState(history.state, '', `#${hash}`);
  } catch {
    written = false; // Safari rate-limits replaceState; the next change writes it again
  }
  return { link: `${location.origin}${location.pathname}${location.search}#${hash}`, written };
}

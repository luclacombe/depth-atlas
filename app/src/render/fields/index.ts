// The field group index (engine.md §4.2, §11): one entry per FieldGroup, each in its own file, so the units that
// fill them never edit the same file.
import type { FieldGroup, FieldInputs } from '@/core/renderer';
import { dino } from './dino';
import { edges } from './edges';
import { fourier } from './fourier';
import { relief } from './relief';
import { tone } from './tone';
import type { GroupFields, GroupFn, GroupTexture } from './types';

export const GROUPS: { [G in FieldGroup]: GroupFn<G> } = { relief, tone, fourier, edges, dino };

export function computeGroup<G extends FieldGroup>(
  group: G,
  f: GroupFields,
  input: FieldInputs[G],
): GroupTexture[] {
  const fn: GroupFn<G> = GROUPS[group];
  return fn(f, input);
}

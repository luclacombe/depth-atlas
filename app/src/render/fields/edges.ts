// The edges group (engine.md §4.2): TEED's output is already stretched to 0..1 by the signals task, so the group
// only checks its size and uploads it.
import type { GroupFn } from './types';

export const edges: GroupFn<'edges'> = (f, input) => {
  if (input.length !== f.size * f.size)
    throw new Error(`edges: expected ${f.size * f.size} values, got ${input.length}`);
  // In the worker, input is its own structured-clone copy: passing it on (and transferring it) costs nothing.
  return [{ name: 'uEdges', format: 'R32F', size: f.size, data: input }];
};

// Tests only: a made-up look with one param of every kind, `when` on another param and on the subject mode, and five
// `main` ids (more than MAIN_MAX), so the UI's rules are tested on data, not on a real look's choices.
import type { LookInfo } from '@/core/effects';

export const TEST_LOOK: LookInfo = {
  id: 'test',
  label: 'Test',
  family: 'test',
  fields: [],
  main: ['onlyB', 'size', 'outside', 'ink', 'mode'],
  formula: ['F = K_s · d^γ', 'ink where F > 0'],
  params: [
    {
      id: 'mode',
      label: 'Mode',
      kind: 'select',
      options: [
        { value: 'a', label: 'Alpha' },
        { value: 'b', label: 'Beta' },
      ],
      default: 'a',
    },
    {
      id: 'size',
      label: 'Size',
      symbol: 'K_s',
      hint: 'How big the thing is.',
      kind: 'number',
      min: 0,
      max: 1,
      step: 0.01,
      default: 0.5,
    },
    { id: 'ink', label: 'Ink', kind: 'color', default: '#112233' },
    {
      id: 'onlyB',
      label: 'Only in beta',
      kind: 'number',
      min: 0,
      max: 10,
      step: 1,
      default: 3,
      when: [{ param: 'mode', in: ['b'] }],
    },
    {
      id: 'outside',
      label: 'Outside',
      symbol: 'λ',
      kind: 'number',
      min: 2,
      max: 20,
      step: 0.5,
      default: 6,
      unit: { short: ' px', long: ' pixels' },
      when: [{ subject: ['person', 'object'] }],
    },
    { id: 'flip', label: 'Flip', kind: 'boolean', default: false },
  ],
  presets: [
    { id: 'first', label: 'First', params: {} },
    { id: 'second', label: 'Second', params: { mode: 'b', size: 0.8 } },
  ],
};

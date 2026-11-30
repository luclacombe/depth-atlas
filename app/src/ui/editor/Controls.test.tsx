// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EffectInfo, ParamValue } from '@/core/effects';
import { resolveParams } from '@/core/params';
import type { Params } from '@/core/renderer';
import { Controls, PresetChips } from './Controls';

beforeAll(() => {
  // Radix measures thumbs with ResizeObserver; jsdom has none.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

/** One param of every kind, plus `when`-dependent ones. */
const INFO: EffectInfo = {
  id: 'test' as EffectInfo['id'], // no ordering list: the first four params come first
  label: 'Test',
  family: 'test',
  fields: [],
  main: [],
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
      id: 'style',
      label: 'Style',
      kind: 'select',
      options: ['one', 'two', 'three', 'four', 'five'].map((v) => ({ value: v, label: v })),
      default: 'one',
    },
    { id: 'size', label: 'Size', kind: 'number', min: 0, max: 1, step: 0.01, default: 0.5 },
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
    { id: 'flip', label: 'Flip', kind: 'boolean', default: false },
  ],
  presets: [
    { id: 'first', label: 'First', params: {} },
    { id: 'second', label: 'Second', params: { mode: 'b' } },
  ],
};

function Harness({
  initial,
  onChange,
}: {
  initial?: Params;
  onChange?: (id: string, v: ParamValue) => void;
}) {
  const [params, setParams] = useState<Params>(initial ?? resolveParams(INFO));
  const [open, setOpen] = useState(true);
  return (
    <Controls
      info={INFO}
      params={params}
      onChange={(id, v) => {
        onChange?.(id, v);
        setParams((p) => ({ ...p, [id]: v }));
      }}
      advancedOpen={open}
      onAdvancedOpen={setOpen}
    />
  );
}

describe('Controls: one control per Param kind', () => {
  it('number -> slider with readout, aria-valuetext and keyboard steps', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const slider = screen.getByRole('slider', { name: 'Size' });
    expect(slider.getAttribute('aria-valuemin')).toBe('0');
    expect(slider.getAttribute('aria-valuemax')).toBe('1');
    expect(slider.getAttribute('aria-valuenow')).toBe('0.5');
    expect(slider.getAttribute('aria-valuetext')).toBe('0.50');
    act(() => {
      fireEvent.keyDown(slider, { key: 'ArrowRight' });
    });
    expect(onChange).toHaveBeenLastCalledWith('size', 0.51);
    expect(slider.getAttribute('aria-valuetext')).toBe('0.51');
    act(() => {
      fireEvent.keyDown(slider, { key: 'End' });
    });
    expect(onChange).toHaveBeenLastCalledWith('size', 1);
  });

  it('color -> native colour input and a hex field that only accepts colours', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const picker = screen.getByLabelText('Ink: colour picker') as HTMLInputElement;
    expect(picker.type).toBe('color');
    expect(picker.value).toBe('#112233');
    fireEvent.change(picker, { target: { value: '#445566' } });
    expect(onChange).toHaveBeenLastCalledWith('ink', '#445566');

    const hex = screen.getByLabelText('Ink') as HTMLInputElement;
    fireEvent.focus(hex);
    fireEvent.change(hex, { target: { value: '#ABCDEF' } });
    expect(onChange).toHaveBeenLastCalledWith('ink', '#abcdef'); // live once it is a full colour
    fireEvent.change(hex, { target: { value: 'nope' } });
    expect(hex.getAttribute('aria-invalid')).toBe('true');
    fireEvent.blur(hex);
    expect(hex.value).toBe('#abcdef'); // reverted to the current value
    fireEvent.focus(hex);
    fireEvent.change(hex, { target: { value: 'f00' } });
    fireEvent.keyDown(hex, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('ink', '#ff0000');
  });

  it('select -> segmented control for <= 4 options, a select for more', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const mode = screen.getByRole('radiogroup', { name: 'Mode' });
    const items = within(mode).getAllByRole('radio');
    expect(items.map((i) => i.textContent)).toEqual(['Alpha', 'Beta']);
    fireEvent.click(within(mode).getByRole('radio', { name: 'Beta' }));
    expect(onChange).toHaveBeenLastCalledWith('mode', 'b');
    onChange.mockClear();
    fireEvent.click(within(mode).getByRole('radio', { name: 'Beta' })); // the active one: stays selected
    expect(onChange).not.toHaveBeenCalled();

    const style = screen.getByLabelText('Style') as HTMLSelectElement;
    expect(style.tagName).toBe('SELECT');
    expect(style.options).toHaveLength(5);
    fireEvent.change(style, { target: { value: 'three' } });
    expect(onChange).toHaveBeenLastCalledWith('style', 'three');
  });

  it('boolean -> switch', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const sw = screen.getByRole('switch', { name: 'Flip' });
    expect(sw.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(sw);
    expect(onChange).toHaveBeenLastCalledWith('flip', true);
    expect(sw.getAttribute('aria-checked')).toBe('true');
  });

  it('`when` hides a param until its condition holds', () => {
    render(<Harness />);
    expect(screen.queryByRole('slider', { name: 'Only in beta' })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Beta' }));
    expect(screen.getByRole('slider', { name: 'Only in beta' })).toBeTruthy();
  });

  it('puts the first four (no ordering list for this id) first, the rest under Advanced', () => {
    render(<Harness initial={resolveParams(INFO, 'second')} />);
    const advanced = screen.getByText('Advanced').closest('details')!;
    expect(within(advanced).getByRole('switch', { name: 'Flip' })).toBeTruthy();
    expect(within(advanced).queryByRole('slider', { name: 'Size' })).toBeNull();
  });
});

describe('PresetChips', () => {
  it('marks the active preset with aria-pressed and a check, and shows Custom once edited', () => {
    const onPreset = vi.fn();
    const { rerender } = render(
      <PresetChips info={INFO} presetId="first" basePreset="first" onPreset={onPreset} />,
    );
    const first = screen.getByRole('button', { name: 'First' });
    expect(first.getAttribute('aria-pressed')).toBe('true');
    expect(first.querySelector('svg')).toBeTruthy(); // check mark, not colour alone
    expect(screen.getByRole('button', { name: 'Second' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByTestId('custom-chip')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Second' }));
    expect(onPreset).toHaveBeenCalledWith('second');

    rerender(<PresetChips info={INFO} presetId="custom" basePreset="second" onPreset={onPreset} />);
    for (const b of screen.getAllByRole('button')) expect(b.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('custom-chip').textContent).toContain('Custom');
    expect(screen.getByTestId('custom-chip').textContent).toContain('from Second');
  });
});

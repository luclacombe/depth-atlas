// @vitest-environment jsdom
import { useReducer } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { SubjectMode } from '@/core/engine';
import { initialState, reducer } from '@/ui/state';
import { TEST_LOOK } from '@/ui/test-look';
import { Inspector } from './Inspector';

beforeAll(() => {
  // Radix measures thumbs with ResizeObserver; jsdom has none.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

function Harness({ subject = 'person' }: { subject?: SubjectMode }) {
  const [s, dispatch] = useReducer(reducer, undefined, () => initialState(TEST_LOOK));
  return <Inspector info={TEST_LOOK} layer={s.a} subject={subject} seed={s.seed} dispatch={dispatch} />;
}

const mainIds = () =>
  [...screen.getByTestId('main-params').querySelectorAll('[data-param]')].map((e) =>
    e.getAttribute('data-param'),
  );

describe('Inspector', () => {
  it('shows the formula, every preset, and the first MAIN_MAX visible main params', () => {
    render(<Harness />);
    expect(screen.getByTestId('formula').textContent).toContain('F = K');
    const presets = screen.getByRole('group', { name: 'Test presets' });
    expect(
      within(presets)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['First', 'Second']);
    expect(mainIds()).toEqual(['size', 'outside', 'ink']);
  });

  it('a subject condition hides a param in the other modes', () => {
    render(<Harness subject="scene" />);
    expect(mainIds()).toEqual(['size', 'ink', 'mode']);
    fireEvent.click(screen.getByRole('button', { name: /All parameters/ }));
    expect(screen.queryByText('Outside')).toBeNull();
  });

  it('a preset applies (its `when` params appear), an edit marks it edited, Reset returns to the preset', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Second' }));
    expect(screen.getByRole('button', { name: 'Second' })).toHaveProperty('ariaPressed', 'true');
    expect(mainIds()).toEqual(['onlyB', 'size', 'outside']);
    expect(screen.queryByTestId('edited')).toBeNull();
    const reset = screen.getByRole('button', { name: 'Reset' });
    expect(reset).toHaveProperty('disabled', true);

    const field = screen.getByRole('textbox', { name: 'Size, value' });
    fireEvent.change(field, { target: { value: '0.3' } });
    fireEvent.blur(field);
    expect(screen.getByTestId('edited')).toBeTruthy();
    fireEvent.click(reset);
    expect(screen.queryByTestId('edited')).toBeNull();
  });

  it('the slider carries the unit in aria-valuetext and the symbol and hint as its description', () => {
    render(<Harness />);
    const outside = screen.getByRole('slider', { name: 'Outside' });
    expect(outside.getAttribute('aria-valuetext')).toBe('6.0 pixels');
    const size = screen.getByRole('slider', { name: 'Size' });
    const desc = document.getElementById(size.getAttribute('aria-describedby')!)!;
    expect(desc.textContent).toContain('K sub s');
    expect(desc.textContent).toContain('How big the thing is.');
  });

  it('Randomise shows its seed; Enter in the seed field draws that seed again', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Randomise' }));
    const seed = screen.getByRole('textbox', { name: /Seed/ }) as HTMLInputElement;
    const drawnSeed = seed.value;
    expect(drawnSeed).toMatch(/^\d{4}$/);
    const drawn = screen.getByRole('slider', { name: 'Size' }).getAttribute('aria-valuenow');
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    });
    expect(seed.value).toBe(''); // Reset forgets the seed
    fireEvent.change(seed, { target: { value: drawnSeed } });
    fireEvent.keyDown(seed, { key: 'Enter' });
    expect(screen.getByRole('slider', { name: 'Size' }).getAttribute('aria-valuenow')).toBe(drawn);
  });
});

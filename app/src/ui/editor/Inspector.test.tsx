// @vitest-environment jsdom
import { useReducer } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { SubjectMode } from '@/core/engine';
import { initialState, reducer } from '@/ui/state';
import { LOOKS } from '@/effects/meta';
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
  it('the formula folds behind its button (remembered); every preset; MAIN_MAX main params; the colours open', () => {
    localStorage.clear();
    render(<Harness />);
    expect(screen.queryByTestId('formula')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Formula' }));
    expect(screen.getByTestId('formula').textContent).toContain('F = K');
    expect(localStorage.getItem('depth-atlas:formula')).toBe('open');
    cleanup();
    render(<Harness />);
    expect(screen.getByTestId('formula')).toBeTruthy();
    localStorage.clear();
    const presets = screen.getByRole('group', { name: 'Test presets' });
    expect(
      within(presets)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['First', 'Second']);
    expect(mainIds()).toEqual(['size', 'outside', 'mode']);
    expect(within(screen.getByTestId('colours')).getByRole('textbox', { name: 'Ink' })).toBeTruthy();
  });

  it('a subject condition hides a param in the other modes', () => {
    render(<Harness subject="scene" />);
    expect(mainIds()).toEqual(['size', 'mode']);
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

  it('Custom starts from the palette on screen, then keeps its own colours', () => {
    const terrain = LOOKS.find((l) => l.id === 'terrain')!;
    function Terrain() {
      const [s, dispatch] = useReducer(reducer, undefined, () => initialState(terrain));
      return <Inspector info={terrain} layer={s.a} subject="person" dispatch={dispatch} />;
    }
    render(<Terrain />);
    const colours = within(screen.getByTestId('colours'));
    fireEvent.click(colours.getByRole('radio', { name: 'Sunset' }));
    fireEvent.click(colours.getByRole('radio', { name: 'Custom' }));
    const start = () => (colours.getByRole('textbox', { name: 'Palette start' }) as HTMLInputElement).value;
    expect(start()).toBe('#140c28'); // sunset's first stop, not terrain's default
    const field = colours.getByRole('textbox', { name: 'Palette start' });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: '#ff0000' } });
    fireEvent.blur(field);
    fireEvent.click(colours.getByRole('radio', { name: 'Grey' }));
    fireEvent.click(colours.getByRole('radio', { name: 'Custom' }));
    expect(start()).toBe('#ff0000');
    // back on the default palette, the hidden custom colours do not count as an edit
    fireEvent.click(colours.getByRole('radio', { name: 'Terrain' }));
    expect(screen.queryByTestId('edited')).toBeNull();
    // Randomise draws the numbers and keeps the colours the user chose
    fireEvent.click(colours.getByRole('radio', { name: 'Custom' }));
    fireEvent.click(screen.getByRole('button', { name: 'Randomise' }));
    expect(start()).toBe('#ff0000');
  });
});

// @vitest-environment jsdom
// The editor wired to a fake renderer and a fixture (docs/spec/ui.md §6). Pixels are the e2e tests' job; here:
// state, controls, presets / Custom, Shuffle, the URL hash, export and graceful failure.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EffectInfo } from '@/core/effects';
import { encodeParams, resolveParams } from '@/core/params';
import type { EffectId, Params, Renderer } from '@/core/renderer';
import type { RawSignals } from '@/core/signals';
import { EFFECTS } from '@/effects/meta';
import { PortraitApp } from './PortraitApp';
import type { AppDeps } from './types';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  HTMLAnchorElement.prototype.click = () => {};
  URL.createObjectURL = () => 'blob:test';
  URL.revokeObjectURL = () => {};
});
beforeEach(() => history.replaceState(null, '', '/'));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const RAW: RawSignals = {
  size: 2,
  image: new Uint8ClampedArray(16),
  depth: new Float32Array(4),
  mask: new Float32Array(4),
  meta: { depthModel: 'd', maskModel: 'm', backend: 'webgpu', ms: 1 },
};

function fakeRenderer(cannotDraw: (effect: EffectId, params: Params) => boolean = () => false) {
  const renders: { effect: EffectId; params: Params }[] = [];
  const r = {
    renders,
    setSignals: vi.fn(async () => ({ subjectFound: true })),
    addFields: vi.fn(async () => {}),
    hasFields: vi.fn(() => false),
    render: vi.fn((effect: EffectId, params: Params) => {
      if (cannotDraw(effect, params)) {
        const e = new Error(`effect "${effect}" is not implemented yet`);
        e.name = 'EffectNotImplemented';
        throw e;
      }
      renders.push({ effect, params });
    }),
    toBitmap: vi.fn(async (s: number) => ({ width: s, height: s, close() {} }) as unknown as ImageBitmap),
    exportPNG: vi.fn(async () => new Blob(['png'], { type: 'image/png' })),
    dispose: vi.fn(),
  };
  return r satisfies Renderer;
}

function setup(
  opts: {
    renderer?: ReturnType<typeof fakeRenderer>;
    fixture?: boolean;
    noWebGL?: boolean;
    rendererThrows?: Error;
  } = {},
) {
  const renderer = opts.renderer ?? fakeRenderer();
  const deps: AppDeps = {
    signals: {
      decode: vi.fn(async () => {
        throw new Error('not in this test');
      }),
      compute: vi.fn(async () => RAW),
      crop: vi.fn(async () => {
        throw new Error('not in this test');
      }),
      run: vi.fn(async () => {
        throw new Error('not in this test');
      }),
    },
    createRenderer: () => {
      if (opts.noWebGL) {
        const e = new Error('no WebGL2');
        e.name = 'WebGL2Unavailable';
        throw e;
      }
      if (opts.rendererThrows) throw opts.rendererThrows;
      return renderer;
    },
    effects: EFFECTS,
    examples: [],
    fixture: opts.fixture === false ? undefined : { name: 'a', load: async () => RAW },
  };
  render(<PortraitApp deps={deps} />);
  return renderer;
}

const info = (id: string) => EFFECTS.find((e) => e.id === id) as EffectInfo;
const preview = () => screen.getByTestId('preview');
const lastRender = (r: ReturnType<typeof fakeRenderer>) => r.renders[r.renders.length - 1];

async function editor() {
  await waitFor(() =>
    expect(screen.getByRole('tab', { name: 'Moiré' }).getAttribute('aria-selected')).toBe('true'),
  );
  await waitFor(() => expect(preview().closest('section')!.className).not.toContain('hidden'));
  await waitFor(() => expect(preview().dataset.rendered).toBe('true'));
}

describe('PortraitApp editor', () => {
  it('opens the fixture in the editor on moiré sunset and renders it', async () => {
    const r = setup();
    await editor();
    expect(preview().getAttribute('aria-label')).toBe('Preview: Moiré, Sunset');
    await waitFor(() =>
      expect(lastRender(r)).toEqual({ effect: 'moire', params: resolveParams(info('moire')) }),
    );
    expect(screen.getByRole('button', { name: 'Sunset' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Reset' })).toHaveProperty('disabled', true);
  });

  it('presets, a param edit to Custom, and Reset back to the preset', async () => {
    const r = setup();
    await editor();
    fireEvent.click(screen.getByRole('button', { name: 'Accent' }));
    await waitFor(() => expect(lastRender(r).params).toEqual(resolveParams(info('moire'), 'accent')));
    expect(screen.getByRole('button', { name: 'Accent' }).getAttribute('aria-pressed')).toBe('true');

    const slider = screen.getByRole('slider', { name: 'Wavelength' });
    act(() => {
      fireEvent.keyDown(slider, { key: 'ArrowRight' });
    });
    await waitFor(() => expect(lastRender(r).params.lambda).toBe(5.1));
    expect(slider.getAttribute('aria-valuetext')).toBe('5.1 pixels');
    expect(screen.getByTestId('custom-chip')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Accent' }).getAttribute('aria-pressed')).toBe('false');
    expect(preview().getAttribute('aria-label')).toBe('Preview: Moiré, Custom (from Accent)');

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(lastRender(r).params).toEqual(resolveParams(info('moire'), 'accent')));
    expect(screen.queryByTestId('custom-chip')).toBeNull();
  });

  it('effect tabs switch the controls and keep each effect’s edits', async () => {
    const r = setup();
    await editor();
    fireEvent.change(screen.getByLabelText('Ink 1'), { target: { value: '#123456' } });
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Bands' }), { button: 0 });
    await waitFor(() => expect(lastRender(r).effect).toBe('bands'));
    const presets = screen.getByRole('group', { name: 'Bands presets' });
    expect(
      within(presets)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(info('bands').presets.map((p) => p.label));
    expect(screen.getByRole('slider', { name: 'Bands' })).toBeTruthy();
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Moiré' }), { button: 0 });
    await waitFor(() => expect(lastRender(r).effect).toBe('moire'));
    expect(lastRender(r).params.ink0).toBe('#123456');
    expect(screen.getByTestId('custom-chip')).toBeTruthy();
  });

  it('Shuffle picks a preset and keeps every number within ±25% of its range', async () => {
    const r = setup();
    await editor();
    const moire = info('moire');
    for (const x of [0, 0.5, 0.999]) {
      vi.spyOn(Math, 'random').mockReturnValue(x);
      fireEvent.click(screen.getByRole('button', { name: 'Shuffle' }));
      const preset = moire.presets[Math.floor(x * moire.presets.length)];
      await waitFor(() => expect(screen.getByTestId('custom-chip').textContent).toContain(preset.label));
      await waitFor(() => expect(lastRender(r).params.style).toBe(resolveParams(moire, preset.id).style));
      const base = resolveParams(moire, preset.id);
      const params = lastRender(r).params;
      for (const p of moire.params) {
        if (p.kind !== 'number') {
          expect(params[p.id]).toBe(base[p.id]);
          continue;
        }
        const v = params[p.id] as number;
        expect(v).toBeGreaterThanOrEqual(p.min);
        expect(v).toBeLessThanOrEqual(p.max);
        expect(Math.abs(v - (base[p.id] as number))).toBeLessThanOrEqual(0.25 * (p.max - p.min) + p.step);
      }
    }
  });

  it('Copy link puts the look in the hash and on the clipboard', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    setup();
    await editor();
    fireEvent.click(screen.getByRole('button', { name: 'Mono' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const link = writeText.mock.calls[0] as unknown as [string];
    const expected = encodeParams('moire', resolveParams(info('moire'), 'mono'));
    expect(link[0].endsWith('#' + expected)).toBe(true);
    expect(location.hash).toBe('#' + expected);
    expect(await screen.findByText(/Link copied/)).toBeTruthy();
  });

  it('a look in the URL hash is applied once the signals are ready', async () => {
    history.replaceState(null, '', '/#' + encodeParams('bands', resolveParams(info('bands'), 'coral')));
    const r = setup();
    await waitFor(() => expect(r.renders.length).toBeGreaterThan(0));
    expect(r.renders[0]).toEqual({ effect: 'bands', params: resolveParams(info('bands'), 'coral') });
    expect(screen.getByRole('tab', { name: 'Bands' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: 'Coral' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('the start screen says a shared look is waiting for a photo', () => {
    history.replaceState(null, '', '/#' + encodeParams('topo', resolveParams(info('topo'), 'accent')));
    setup({ fixture: false });
    expect(screen.getByText(/This link holds a look/).textContent).toContain('Topo, Accent');
  });

  it('a look the renderer cannot draw shows a message, no stale image, and no export', async () => {
    const r = setup({ renderer: fakeRenderer((effect) => effect === 'depth') });
    await editor();
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Depth' }), { button: 0 });
    expect(await screen.findByTestId('render-problem')).toBeTruthy();
    expect(screen.getByText('This look is not available yet.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Export' })).toHaveProperty('disabled', true);
    expect(screen.getAllByText('No image for this look')).toHaveLength(2);
    // controls still work
    expect(screen.getByRole('switch', { name: 'Invert' })).toBeTruthy();
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Moiré' }), { button: 0 });
    await waitFor(() => expect(screen.queryByTestId('render-problem')).toBeNull());
    expect(screen.getByRole('button', { name: 'Export' })).toHaveProperty('disabled', false);
    expect(lastRender(r).effect).toBe('moire');
  });

  it('the export dialog: 1024 by default, size and file name, downloads via exportPNG', async () => {
    const r = setup();
    await editor();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export PNG' });
    const sizes = within(dialog).getByRole('radiogroup', { name: 'Size' });
    expect(within(sizes).getByRole('radio', { name: '1024 px' }).getAttribute('aria-checked')).toBe('true');
    expect((within(dialog).getByLabelText('File name') as HTMLInputElement).value).toBe(
      'depth-atlas-moire-sunset.png',
    );
    expect(within(dialog).getByText(/GitHub crops avatars to a circle/)).toBeTruthy();
    fireEvent.click(within(sizes).getByRole('radio', { name: '460 px' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Download 460 px PNG' }));
    await waitFor(() => expect(r.exportPNG).toHaveBeenCalledWith(460));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('shows an inline error with retry when export fails', async () => {
    const r = setup();
    r.exportPNG.mockRejectedValueOnce(new Error('context lost'));
    await editor();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /Download/ }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('context lost');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(r.exportPNG).toHaveBeenCalledTimes(2));
  });
});

describe('PortraitApp without WebGL2', () => {
  it('says so on the start screen instead of offering an upload', () => {
    setup({ noWebGL: true, fixture: false });
    expect(screen.getByRole('alert').textContent).toContain('WebGL2 is not available');
    expect(screen.queryByRole('button', { name: 'Choose a photo' })).toBeNull();
  });
  it('does not try to open a fixture', () => {
    setup({ noWebGL: true });
    expect(screen.getByRole('alert').textContent).toContain('WebGL2 is not available');
  });
});

describe('PortraitApp when the renderer cannot be created', () => {
  it('explains it with a Reload button instead of a blank page', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setup({ rendererThrows: new Error('shader compile failed'), fixture: false });
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('could not start its image renderer');
    expect(alert.textContent).toContain('shader compile failed');
    expect(within(alert).getByRole('button', { name: 'Reload' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Choose a photo' })).toBeNull();
  });
  it('does not try to open a fixture', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setup({ rendererThrows: new Error('out of GPU memory') });
    // still the start screen (a fixture load would have moved on to processing)
    expect(screen.getByRole('alert').textContent).toContain('out of GPU memory');
  });
});

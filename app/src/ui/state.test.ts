import { describe, expect, it } from 'vitest';
import { initialState, reducer, sameCrop, type Source } from './state';

const source = { bitmap: {} as ImageBitmap, url: 'blob:x', name: 'p.jpg' } satisfies Source;
const s0 = initialState('moire', { lambda: 5 }, 'sunset');

describe('reducer', () => {
  it('walks start -> crop -> processing -> editor', () => {
    let s = reducer(s0, { type: 'loaded', source, crop: { x: 10, y: 0, size: 100 } });
    expect(s.stage).toBe('crop');
    s = reducer(s, { type: 'process' });
    expect(s.stage).toBe('processing');
    s = reducer(s, { type: 'progress', progress: { stage: 'download', model: 'm', loaded: 5, total: 10 } });
    s = reducer(s, { type: 'progress', progress: { stage: 'backend', backend: 'wasm' } });
    expect(s.backend).toBe('wasm'); // known while processing, so the screen can say "slower mode"
    s = reducer(s, { type: 'progress', progress: { stage: 'depth', done: true } });
    expect(s.downloads.m).toEqual({ loaded: 5, total: 10 });
    expect(s.steps.depth).toBe(true);
    s = reducer(s, { type: 'computed', backend: 'wasm' });
    expect(s.computedCrop).toBeUndefined(); // not until the renderer has the signals
    s = reducer(s, { type: 'ready' });
    expect(s.computedCrop).toEqual({ x: 10, y: 0, size: 100 });
    expect(s.stage).toBe('editor');
    expect(s.signalsReady).toBe(true);
    s = reducer(s, { type: 'changeCrop' });
    expect(s.stage).toBe('crop');
  });
  it('cancel returns to crop, reset to start keeping the look and downloads', () => {
    let s = reducer(s0, { type: 'loaded', source, crop: { x: 0, y: 0, size: 1 } });
    s = reducer(reducer(s, { type: 'process' }), { type: 'cancelled' });
    expect(s.stage).toBe('crop');
    s = reducer(s, { type: 'progress', progress: { stage: 'download', model: 'm', loaded: 1, total: 1 } });
    s = reducer(s, { type: 'reset' });
    expect(s.stage).toBe('start');
    expect(s.source).toBeUndefined();
    expect(s.presetId).toBe('sunset');
    expect(s.downloads.m).toBeDefined();
  });
  it('a failed setSignals after a new crop does not mark that crop as computed', () => {
    let s = reducer(s0, { type: 'loaded', source, crop: { x: 0, y: 0, size: 100 } });
    s = reducer(reducer(s, { type: 'process' }), { type: 'ready' });
    s = reducer(reducer(s, { type: 'changeCrop' }), {
      type: 'cropChanged',
      crop: { x: 50, y: 0, size: 100 },
    });
    s = reducer(reducer(s, { type: 'process' }), { type: 'computed', backend: 'webgpu' });
    s = reducer(s, { type: 'error', message: 'derive failed' });
    expect(sameCrop(s.crop, s.computedCrop)).toBe(false); // "Try again" recomputes
  });
  it('sameCrop compares by value, within 1 px', () => {
    expect(sameCrop({ x: 1, y: 2, size: 3 }, { x: 1, y: 2, size: 3 })).toBe(true);
    expect(sameCrop({ x: 1, y: 2, size: 300 }, { x: 2, y: 1, size: 301 })).toBe(true);
    expect(sameCrop({ x: 1, y: 2, size: 3 }, { x: 1, y: 2, size: 5 })).toBe(false);
    expect(sameCrop(undefined, { x: 1, y: 2, size: 3 })).toBe(false);
  });
});

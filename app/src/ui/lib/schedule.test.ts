import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRenderBus, throttle } from './schedule';

describe('throttle (avatar rail)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('runs at once when idle, then at most once per window, and never drops the last request', () => {
    const fn = vi.fn();
    const t = throttle(fn, 200);
    t.request();
    expect(fn).toHaveBeenCalledTimes(1);
    // a drag: 60 requests per second for one second
    for (let i = 0; i < 60; i++) {
      vi.advanceTimersByTime(1000 / 60);
      t.request();
    }
    vi.advanceTimersByTime(200); // trailing run after the last request
    expect(fn.mock.calls.length).toBeGreaterThanOrEqual(5);
    expect(fn.mock.calls.length).toBeLessThanOrEqual(7); // ~5 per second
    const n = fn.mock.calls.length;
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(n); // nothing pending
  });

  it('flush runs now and restarts the window; cancel drops a pending run', () => {
    const fn = vi.fn();
    const t = throttle(fn, 200);
    t.request();
    t.request(); // pending
    t.flush();
    expect(fn).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(200);
    expect(fn).toHaveBeenCalledTimes(2); // the flush consumed the pending request
    t.request();
    t.request();
    t.cancel();
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(3);
  });
});

describe('render bus', () => {
  it('delivers events to subscribers until they unsubscribe', () => {
    const bus = createRenderBus();
    const l = vi.fn();
    const off = bus.on(l);
    bus.emit('rendered');
    off();
    bus.emit('commit');
    expect(l.mock.calls).toEqual([['rendered']]);
  });
});

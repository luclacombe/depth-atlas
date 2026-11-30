// Small scheduling helpers for the editor: a throttle (avatar rail at ~5 updates/s during drags) and a render
// event bus (PortraitApp renders, the rail listens) that keeps per-frame events out of React state.

export interface Throttled {
  /** Run now if idle, else once at the end of the current window (with whatever is current then). */
  request(): void;
  /** Run now and start a new window (a slider was released). */
  flush(): void;
  cancel(): void;
}

/** Leading + trailing throttle: at most one run per `ms`, and the last request in a window is never lost. */
export function throttle(fn: () => void, ms: number): Throttled {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = false;
  const run = () => {
    pending = false;
    fn();
    timer = setTimeout(() => {
      timer = undefined;
      if (pending) run();
    }, ms);
  };
  return {
    request() {
      if (timer) pending = true;
      else run();
    },
    flush() {
      clearTimeout(timer);
      run();
    },
    cancel() {
      clearTimeout(timer);
      timer = undefined;
      pending = false;
    },
  };
}

/** 'rendered': the renderer holds a new look. 'failed': it could not draw the current look. 'cleared': new
 * signals are coming (nothing to show yet). 'commit': a slider was released (or stepped by keyboard). */
export type RenderEvent = 'rendered' | 'failed' | 'cleared' | 'commit';

export interface RenderBus {
  on(listener: (e: RenderEvent) => void): () => void;
  emit(e: RenderEvent): void;
}

export function createRenderBus(): RenderBus {
  const listeners = new Set<(e: RenderEvent) => void>();
  return {
    on(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    emit(e) {
      for (const l of listeners) l(e);
    },
  };
}

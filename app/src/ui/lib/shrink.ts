// The phone editor's preview shrinks as the page scrolls, down to `min` of its width (and at most 40% of the window's
// height, for landscape phones), then stays stuck under the header while the controls scroll beneath it; scrolling
// back up grows it again (docs/spec/ui.md §2.6). Scroll only writes CSS variables on the sticky block (no React
// render, no canvas resize: the preview scales its full-size canvas with a transform), read by Preview:
//   --pv-full  the preview's full side (px)   --pv-s  its side now (px)   --pv-k  --pv-s / --pv-full
// and the spacer after the block gets the shrink as its height, so the controls move one for one with the finger.
// `mark` is an empty element just above the block: its width is the full side, its top where shrinking starts.
import { useEffect, useRef } from 'react';

const VARS = ['--pv-full', '--pv-s', '--pv-k'];

export function useShrink(on: boolean, top: number, min = 0.55) {
  const mark = useRef<HTMLDivElement>(null);
  const block = useRef<HTMLDivElement>(null);
  const spacer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const m = mark.current;
    const b = block.current;
    const sp = spacer.current;
    const parent = m?.parentElement;
    if (!on || !m || !b || !sp || !parent) return;
    const root = document.documentElement;
    let full = 0;
    let most = 0; // the most it shrinks (px)
    let start = 0;
    let frame = 0;
    let shown = -1;
    const set = () => {
      frame = 0;
      const d = Math.min(Math.max(scrollY - start, 0), most);
      if (d === shown) return; // stuck at the small size: nothing to write
      shown = d;
      const s = full - d;
      b.style.setProperty('--pv-full', `${full}px`);
      b.style.setProperty('--pv-s', `${s}px`);
      b.style.setProperty('--pv-k', String(full ? s / full : 1));
      sp.style.height = `${d}px`;
    };
    const measure = () => {
      full = m.getBoundingClientRect().width;
      most = full - Math.min(full * min, innerHeight * 0.4);
      start = m.getBoundingClientRect().top + scrollY - top;
      shown = -1;
      set();
      // keyboard focus scrolls a control clear of the block at its small size (WCAG 2.4.11)
      const rest = b.offsetHeight - (full - shown);
      root.style.scrollPaddingTop = `${top + full - most + rest}px`;
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(set);
    };
    // the mark's width (rotation), anything above it changing height (the compose row), the window's height
    const ro = new ResizeObserver(measure);
    ro.observe(m);
    ro.observe(parent);
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', measure);
    return () => {
      removeEventListener('scroll', onScroll);
      removeEventListener('resize', measure);
      ro.disconnect();
      cancelAnimationFrame(frame);
      for (const v of VARS) b.style.removeProperty(v);
      sp.style.height = '';
      root.style.scrollPaddingTop = '';
    };
  }, [on, top, min]);
  return { markRef: mark, blockRef: block, spacerRef: spacer };
}

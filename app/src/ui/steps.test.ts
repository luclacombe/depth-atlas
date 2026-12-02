import { describe, expect, it } from 'vitest';
import { applyProgress, fail, fetchStep, finish, planSteps, type Step } from './steps';

const ids = (s: Step[]) => s.map((x) => x.id);
const dl = (label: string) => ({ model: label, variant: 0, label, bytes: 1, optional: false });

describe('planSteps', () => {
  it('a first photo: downloads, depth, mask, derive, upload, its groups, render', () => {
    const s = planSteps({
      downloads: [dl('Depth Anything V2 Small')],
      photo: { subject: 'person' },
      groups: ['edges'],
    });
    expect(ids(s)).toEqual([
      'fetch depth-anything-v2-small',
      'depth',
      'mask',
      'derive',
      'upload fields',
      'derive edges',
      'render',
    ]);
    expect(s.every((x) => x.state === 'pending')).toBe(true);
  });

  it('scene mode has no mask; a look switch lists only its groups', () => {
    expect(ids(planSteps({ downloads: [], photo: { subject: 'scene' } }))).toEqual([
      'depth',
      'derive',
      'upload fields',
      'render',
    ]);
    expect(ids(planSteps({ downloads: [], groups: ['dino'] }))).toEqual(['derive dino', 'render']);
  });
});

describe('applyProgress', () => {
  const plan = () => planSteps({ downloads: [dl('MODNet')], photo: { subject: 'person' } });

  it('a download shows its progress, then done; it never goes back', () => {
    let s = applyProgress(plan(), { stage: 'download', model: 'MODNet', loaded: 5, total: 10 });
    expect(s[0]).toEqual({ id: fetchStep('MODNet'), state: 'current', progress: 0.5 });
    s = applyProgress(s, { stage: 'download', model: 'MODNet', loaded: 10, total: 10 });
    expect(s[0].state).toBe('done');
    s = applyProgress(s, { stage: 'download', model: 'MODNet', loaded: 3, total: 10 });
    expect(s[0].state).toBe('done');
  });

  it('base fields done ticks derive and upload together; an unplanned model run goes before render', () => {
    let s = applyProgress(plan(), { stage: 'fields', group: 'base', done: true });
    expect(s.filter((x) => x.state === 'done').map((x) => x.id)).toEqual(['derive', 'upload fields']);
    s = applyProgress(s, { stage: 'edges', done: false });
    expect(ids(s).slice(-2)).toEqual(['edges', 'render']);
    expect(applyProgress(s, { stage: 'backend', backend: 'wasm' })).toBe(s);
  });

  it('finish and fail', () => {
    const s = applyProgress(plan(), { stage: 'depth', done: false });
    expect(fail(s).find((x) => x.state === 'failed')?.id).toBe('depth');
    expect(fail(plan()).find((x) => x.state === 'failed')?.id).toBe(fetchStep('MODNet'));
    expect(finish(s).every((x) => x.state === 'done')).toBe(true);
  });
});

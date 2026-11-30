import { run } from './spike';
document.getElementById('go')?.addEventListener('click', async () => {
  const r = await run({ kind: 'depth', device: 'webgpu', dtype: 'fp32', sizes: [518], images: ['plain-lindgren.jpg'], warmRuns: 2 });
  document.getElementById('log')!.textContent += JSON.stringify(r, null, 2);
});

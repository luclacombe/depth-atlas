// Writes app/src/models/files.json: the size and sha256 of every file the model catalogue names, read from the
// Hugging Face API at each pinned revision (docs/spec/engine.md §7.1), so neither is ever typed by hand. The store
// checks every download against them.
//
// Usage, from the repo root (Node 22.18+, which runs the TypeScript catalogue directly):
//   node tools/model_files.mjs
// Run it after changing a repo, revision or path in app/src/models/catalogue.ts; commit both files together.
import { writeFileSync } from 'node:fs';
import { CATALOGUE, fileUrl } from '../app/src/models/catalogue.ts';

const OUT = new URL('../app/src/models/files.json', import.meta.url);
const API = 'https://huggingface.co/api/models';

/** One listing per repo, revision and folder (/api/models/{repo}/tree/{revision}/{folder}), shared by its files. */
const listings = new Map();
function listing(repo, revision, folder) {
  const url = `${API}/${repo}/tree/${revision}${folder ? `/${folder}` : ''}`;
  if (!listings.has(url))
    listings.set(
      url,
      fetch(url).then((res) => {
        if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
        return res.json();
      }),
    );
  return listings.get(url);
}

const files = new Map(CATALOGUE.flatMap((m) => m.variants.map((v) => [fileUrl(v.file), v.file])));
const out = {};
for (const [url, { repo, revision, path }] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
  const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  const item = (await listing(repo, revision, folder)).find((f) => f.path === path);
  if (!item) throw new Error(`${url}: not in the repo at this revision`);
  // Model files are Git LFS objects, whose oid is the sha256 of the content (a plain git oid is a sha1).
  if (!item.lfs) throw new Error(`${url}: not an LFS file, so the API gives no sha256`);
  out[url] = { bytes: item.lfs.size, sha256: item.lfs.oid };
  console.log(`${(item.lfs.size / 1e6).toFixed(1).padStart(6)} MB  ${url}`);
}
writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(`wrote ${Object.keys(out).length} files to ${OUT.pathname}`);

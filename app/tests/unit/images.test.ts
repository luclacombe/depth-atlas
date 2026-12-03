// @vitest-environment node
// The static images tools/export_images.py writes (engine.md section 11, U7): every look has its 256 px thumbnail and
// 768 px hero, every catalogue model its 256 px example, and the home page's strip its 512 px fields. Re-run the script when this fails after a new look or model.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LOOKS } from '@/effects/meta';
import { CATALOGUE } from '@/models/catalogue';

const PUBLIC = new URL('../../public/', import.meta.url);

/** Pixel size of a WebP file, from its first chunk (lossy, lossless or extended). */
function webpSize(file: URL): { width: number; height: number } {
  const b = readFileSync(file);
  expect(b.toString('ascii', 0, 4), `${file.pathname}: RIFF`).toBe('RIFF');
  expect(b.toString('ascii', 8, 12), `${file.pathname}: WEBP`).toBe('WEBP');
  switch (b.toString('ascii', 12, 16)) {
    case 'VP8 ':
      return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    case 'VP8L': {
      const bits = b.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    case 'VP8X':
      return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
    default:
      throw new Error(`${file.pathname}: not a WebP image`);
  }
}

function expectSquare(path: string, side: number) {
  expect(webpSize(new URL(path, PUBLIC)), path).toEqual({ width: side, height: side });
}

describe('static images', () => {
  it.each(LOOKS.map((l) => l.id))('look %s: 256 px thumbnail and 768 px hero', (id) => {
    expectSquare(`looks/${id}.webp`, 256);
    expectSquare(`looks/${id}-768.webp`, 768);
  });

  it.each(CATALOGUE.map((m) => m.id))('model %s: 256 px example', (id) => {
    expectSquare(`models/${id}.webp`, 256);
  });

  // The fields Home's strip draws (ui.md §2.1): the photo and every field fieldOf() can pick.
  it.each(['photo', 'depth', 'normals', 'edges', 'features', 'spectrum'])('field %s: 512 px', (field) => {
    expectSquare(`fields/${field}.webp`, 512);
  });
});

// EXIF orientation (docs/spec/signals.md §1, acceptance "EXIF orientation verified with a rotated test photo").
// Phone photos are usually stored sideways with an orientation tag (6: rotate 90 deg clockwise to display, 8: 90
// counter-clockwise). SignalsApi.decode must return upright pixels at the displayed width / height, also when it
// resizes (long side > 2048), where createImageBitmap's resize options and the orientation interact.
// The test photo is synthetic: four coloured quadrants, encoded by the browser as JPEG, with a minimal EXIF APP1
// segment spliced in after the SOI marker. No image file is committed.
import { expect, test } from '@playwright/test';

type Quadrant = 'red' | 'green' | 'blue' | 'white';
interface Decoded {
  width: number;
  height: number;
  /** Colour at the centre of each displayed quadrant: top-left, top-right, bottom-right, bottom-left. */
  corners: Quadrant[];
}

/** Stored pixels: top-left red, top-right green, bottom-right blue, bottom-left white. */
const STORED: Quadrant[] = ['red', 'green', 'blue', 'white'];

/** Decode a stored w x h quadrant JPEG tagged with `orientation` (0: no EXIF) through the app's decode(). */
async function decodeTagged(
  page: import('@playwright/test').Page,
  w: number,
  h: number,
  orientation: number,
): Promise<Decoded> {
  return page.evaluate(
    async ({ w, h, orientation }) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const g = c.getContext('2d')!;
      const fill = (color: string, x: number, y: number) => {
        g.fillStyle = color;
        g.fillRect(x, y, w / 2, h / 2);
      };
      fill('#ff0000', 0, 0);
      fill('#00ff00', w / 2, 0);
      fill('#0000ff', w / 2, h / 2);
      fill('#ffffff', 0, h / 2);
      const jpeg = new Uint8Array(
        await (await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.95))).arrayBuffer(),
      );
      // APP1 "Exif\0\0" + big-endian TIFF header + IFD0 with one entry: 0x0112 Orientation, SHORT, 1 value
      // prettier-ignore
      const app1 = [
        0xff, 0xe1, 0x00, 0x22, // marker, length 34 (counts itself)
        0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // "Exif\0\0"
        0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // "MM", 42, IFD0 at offset 8
        0x00, 0x01, // one entry
        0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, // no next IFD
      ];
      const bytes = orientation
        ? new Uint8Array([...jpeg.subarray(0, 2), ...app1, ...jpeg.subarray(2)]) // right after SOI (FF D8)
        : jpeg;
      const file = new File([bytes], 'rotated.jpg', { type: 'image/jpeg' });

      const path = '/src/signals/index.ts'; // served by the dev server
      const signals = (await import(/* @vite-ignore */ path)) as {
        decode(f: File): Promise<ImageBitmap>;
      };
      const bmp = await signals.decode(file);
      const out = document.createElement('canvas');
      out.width = bmp.width;
      out.height = bmp.height;
      const o = out.getContext('2d')!;
      o.drawImage(bmp, 0, 0);
      const names = ['red', 'green', 'blue', 'white'] as const;
      const refs = [
        [255, 0, 0],
        [0, 255, 0],
        [0, 0, 255],
        [255, 255, 255],
      ];
      const at = (fx: number, fy: number) => {
        const d = o.getImageData(Math.floor(fx * bmp.width), Math.floor(fy * bmp.height), 1, 1).data;
        const dist = refs.map((r) => Math.abs(r[0] - d[0]) + Math.abs(r[1] - d[1]) + Math.abs(r[2] - d[2]));
        return names[dist.indexOf(Math.min(...dist))];
      };
      const result = {
        width: bmp.width,
        height: bmp.height,
        corners: [at(0.25, 0.25), at(0.75, 0.25), at(0.75, 0.75), at(0.25, 0.75)],
      };
      bmp.close();
      return result;
    },
    { w, h, orientation },
  );
}

test.describe('decode: EXIF orientation', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('no tag: stored as is', async ({ page }) => {
    expect(await decodeTagged(page, 64, 32, 0)).toEqual({ width: 64, height: 32, corners: STORED });
  });

  test('orientation 6 (phone held upright): rotated clockwise, width and height swapped', async ({
    page,
  }) => {
    // turning the stored image 90 deg clockwise puts its bottom-left corner at the top-left
    const upright: Quadrant[] = ['white', 'red', 'green', 'blue'];
    expect(await decodeTagged(page, 64, 32, 6)).toEqual({ width: 32, height: 64, corners: upright });
  });

  test('orientation 8: rotated counter-clockwise', async ({ page }) => {
    const upright: Quadrant[] = ['green', 'blue', 'white', 'red'];
    expect(await decodeTagged(page, 64, 32, 8)).toEqual({ width: 32, height: 64, corners: upright });
  });

  test('orientation 6 with a resize: long side 2048 on the displayed (tall) axis', async ({ page }) => {
    // stored 3000 x 1600, displayed 1600 x 3000, decoded at 1600 * 2048 / 3000 = 1092.3 -> 1092 x 2048
    const upright: Quadrant[] = ['white', 'red', 'green', 'blue'];
    expect(await decodeTagged(page, 3000, 1600, 6)).toEqual({ width: 1092, height: 2048, corners: upright });
  });
});

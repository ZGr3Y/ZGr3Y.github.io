import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const root = path.resolve(__dirname, '..');
const portraitDir = path.join(root, 'public', 'portrait');
const readManifest = () => JSON.parse(fs.readFileSync(path.join(portraitDir, 'manifest.json'), 'utf8'));

/** Share of non-transparent pixels in each tile of a sheet, in reading order. */
async function coverageOfTiles(sheet, tiles, tilesPerRow, width, height) {
  const { data, info } = await sharp(path.join(portraitDir, sheet)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return Array.from({ length: tiles }, (_, tile) => {
    const left = (tile % tilesPerRow) * width;
    const top = Math.floor(tile / tilesPerRow) * height;
    let filled = 0;
    for (let y = top; y < top + height; y += 1) {
      for (let x = left; x < left + width; x += 1) if (data[(y * info.width + x) * 4 + 3] > 127) filled += 1;
    }
    return filled / (width * height);
  });
}

describe('ASCII portrait assets (Issue #47)', () => {
  it('ships a 80×48 portrait with a 15×9 gaze grid', () => {
    const manifest = readManifest();

    expect(manifest).toMatchObject({ cols: 80, rows: 48, cellAspect: 0.6 });
    expect(manifest.gaze).toMatchObject({ gridCols: 15, gridRows: 9 });
    expect(manifest.intro.fps).toBe(24);
  });

  it('has sheets of exactly the size the manifest announces, with transparency', async () => {
    const { cols, rows, intro, gaze } = readManifest();
    const gazeSheet = await sharp(path.join(portraitDir, gaze.sheet)).metadata();
    const introSheet = await sharp(path.join(portraitDir, intro.sheet)).metadata();

    expect(gazeSheet).toMatchObject({ format: 'webp', width: 15 * cols, height: 9 * rows, hasAlpha: true });
    expect(introSheet).toMatchObject({
      format: 'webp',
      width: intro.columns * cols,
      height: Math.ceil(intro.frames / intro.columns) * rows,
      hasAlpha: true,
    });
  });

  it('shows a person against a removed background in every frame', async () => {
    const { cols, rows, intro, gaze } = readManifest();
    const coverage = [
      ...(await coverageOfTiles(gaze.sheet, gaze.gridCols * gaze.gridRows, gaze.gridCols, cols, rows)),
      ...(await coverageOfTiles(intro.sheet, intro.frames, intro.columns, cols, rows)),
    ];

    expect(Math.min(...coverage)).toBeGreaterThan(0.08);
    expect(Math.max(...coverage)).toBeLessThan(0.85);
  });

  it('stays within the 2 MB budget', () => {
    const bytes = fs
      .readdirSync(portraitDir)
      .reduce((total, name) => total + fs.statSync(path.join(portraitDir, name)).size, 0);

    expect(bytes).toBeLessThanOrEqual(2 * 1024 * 1024);
  });

  it('records in the licence register that the footage is our own', () => {
    const register = fs.readFileSync(path.join(root, 'docs', 'assets-licenses.md'), 'utf8');

    expect(register).toContain('public/portrait/');
    expect(register).toMatch(/own footage/i);
  });
});

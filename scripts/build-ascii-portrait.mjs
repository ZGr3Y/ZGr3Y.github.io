/**
 * `npm run portrait:build`: turns the private take into the sprite sheets of the ASCII portrait.
 *
 * Needs ffmpeg, ffprobe and uv. Everything runs on this machine: the footage is never uploaded.
 * The take, the intermediate files and the control image stay in scripts/assets/portrait/
 * (git-ignored); only public/portrait/ is published.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { selectGazeFrames } from './lib/gaze-selection.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const privateDir = path.join(rootDir, 'scripts/assets/portrait');
const workDir = path.join(privateDir, 'work');
const publicDir = path.join(rootDir, 'public/portrait');
const visionScript = path.join(rootDir, 'scripts/lib/portrait_vision.py');

const MODEL_HOST = 'https://storage.googleapis.com/mediapipe-models';
const MODELS = {
  face: {
    url: `${MODEL_HOST}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`,
    sha256: '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',
  },
  person: {
    url: `${MODEL_HOST}/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite`,
    sha256: 'c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0',
  },
};

/** Pixels below this opacity are stored as fully transparent: cleaner edges, smaller files. */
const ALPHA_FLOOR = 16;
const CONTROL_TILE = 180;

const run = (command, args) =>
  execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });

function requireTool(command, versionFlag) {
  try {
    run(command, [versionFlag]);
  } catch {
    throw new Error(`"${command}" is not installed or not on the PATH`);
  }
}

async function fetchModel({ url, sha256 }) {
  const file = path.join(privateDir, 'models', path.basename(url));
  if (!fs.existsSync(file)) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`cannot download ${url}: HTTP ${response.status}`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  }
  const actual = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  if (actual !== sha256) throw new Error(`${file} does not match the expected checksum: delete it and retry`);
  return file;
}

/** Every decoded frame of the take with its timestamp (the take has a variable frame rate). */
function extractFrames(take) {
  const dir = path.join(workDir, 'frames');
  fs.mkdirSync(dir, { recursive: true });
  run('ffmpeg', ['-v', 'error', '-i', take, '-fps_mode', 'passthrough', '-q:v', '2', path.join(dir, '%05d.jpg')]);
  const times = run('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'frame=best_effort_timestamp_time', '-of', 'csv=p=0', take,
  ]).trim().split('\n').map(Number.parseFloat);
  const files = fs.readdirSync(dir).sort();
  if (files.length !== times.length || times.some(Number.isNaN)) {
    throw new Error(`the take yields ${files.length} frames but ${times.length} timestamps`);
  }
  return files.map((file, index) => ({ index, t: times[index], path: path.join(dir, file) }));
}

function vision(command, jobs, ...args) {
  const jobsFile = path.join(workDir, `${command}-jobs.json`);
  fs.writeFileSync(jobsFile, JSON.stringify(jobs));
  run('uv', ['run', '--script', visionScript, command, jobsFile, ...args]);
}

/** The intro frames: each segment of the take resampled at a steady `fps`. */
function sampleIntro(frames, segments, fps) {
  const duration = frames.at(-1).t;
  return segments.flatMap(([from, to]) => {
    if (!(from >= 0 && from < to && to <= duration)) {
      throw new Error(`intro segment ${from}–${to} s does not fit a take of ${duration.toFixed(1)} s`);
    }
    return Array.from({ length: Math.round((to - from) * fps) }, (_, i) => {
      const t = from + i / fps;
      return frames.reduce((best, frame) => (Math.abs(frame.t - t) < Math.abs(best.t - t) ? frame : best));
    });
  });
}

/** Cuts the square `box` out of each shot's frame and saves it for the background removal. */
async function cutShots(shots) {
  const dir = path.join(workDir, 'shots');
  fs.mkdirSync(dir, { recursive: true });
  for (const [i, shot] of shots.entries()) {
    const { left, top, size } = shot.box;
    // sharp extends after extracting within one pipeline, so the padding needs its own pass.
    const margin = size;
    const padded = await sharp(shot.frame.path)
      .extend({ top: margin, bottom: margin, left: margin, right: margin, background: '#000' })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const square = sharp(padded.data, { raw: padded.info })
      .extract({ left: left + margin, top: top + margin, width: size, height: size })
      .removeAlpha();
    shot.image = path.join(dir, `${String(i).padStart(4, '0')}.png`);
    shot.alpha = shot.image.replace(/png$/, 'alpha');
    await square.png({ compressionLevel: 1 }).toFile(shot.image);
  }
}

/** The shot as RGBA, with everything that is background or outside the picture made transparent. */
async function cutOut(shot, picture) {
  const { left, top, size } = shot.box;
  const rgb = await sharp(shot.image).raw().toBuffer();
  const alpha = fs.readFileSync(shot.alpha);
  if (alpha.length !== size * size) throw new Error(`unexpected mask size for ${shot.image}`);
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x;
      const inside = left + x >= 0 && left + x < picture.width && top + y >= 0 && top + y < picture.height;
      rgb.copy(rgba, i * 4, i * 3, i * 3 + 3);
      rgba[i * 4 + 3] = inside ? alpha[i] : 0;
    }
  }
  return { data: rgba, raw: { width: size, height: size, channels: 4 } };
}

/**
 * One pixel per character: the area average of the square into cols×rows, colours weighted by
 * opacity. Cells are taller than wide, so the picture is squashed on purpose.
 */
function toCells({ data, raw: { width: side } }, cols, rows) {
  const cells = Buffer.alloc(cols * rows * 4);
  const stepX = side / cols;
  const stepY = side / rows;
  const overlap = (cell, step, pixel) => Math.min(pixel + 1, (cell + 1) * step) - Math.max(pixel, cell * step);
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      let area = 0;
      let opacity = 0;
      const colour = [0, 0, 0];
      for (let y = Math.floor(row * stepY); y < Math.min(side, Math.ceil((row + 1) * stepY)); y += 1) {
        for (let x = Math.floor(col * stepX); x < Math.min(side, Math.ceil((col + 1) * stepX)); x += 1) {
          const weight = overlap(col, stepX, x) * overlap(row, stepY, y);
          const i = (y * side + x) * 4;
          area += weight;
          opacity += weight * data[i + 3];
          for (let c = 0; c < 3; c += 1) colour[c] += weight * data[i + 3] * data[i + c];
        }
      }
      if (opacity / area < ALPHA_FLOOR) continue;
      const o = (row * cols + col) * 4;
      for (let c = 0; c < 3; c += 1) cells[o + c] = Math.round(colour[c] / opacity);
      cells[o + 3] = Math.round(opacity / area);
    }
  }
  return cells;
}

const sheetOf = (width, height, background = { r: 0, g: 0, b: 0, alpha: 0 }) =>
  sharp({ create: { width, height, channels: 4, background } });

async function writeSheet(file, tiles, perRow, cols, rows) {
  await sheetOf(perRow * cols, Math.ceil(tiles.length / perRow) * rows)
    .composite(tiles.map((input, i) => ({
      input,
      raw: { width: cols, height: rows, channels: 4 },
      left: (i % perRow) * cols,
      top: Math.floor(i / perRow) * rows,
    })))
    .webp({ lossless: true, effort: 6 })
    .toFile(file);
}

/** All gaze cells side by side, to check by eye that each one looks the right way. */
async function writeControlImage(file, cutOuts, gridCols) {
  const gap = 4;
  const step = CONTROL_TILE + gap;
  const tiles = await Promise.all(cutOuts.map(async ({ data, raw }, i) => ({
    input: await sharp(data, { raw }).resize(CONTROL_TILE, CONTROL_TILE).png().toBuffer(),
    left: gap + (i % gridCols) * step,
    top: gap + Math.floor(i / gridCols) * step,
  })));
  await sheetOf(gridCols * step + gap, Math.ceil(cutOuts.length / gridCols) * step + gap, '#0b2530')
    .composite(tiles)
    .jpeg({ quality: 90 })
    .toFile(file);
}

async function main() {
  const config = JSON.parse(fs.readFileSync(path.join(rootDir, 'scripts/portrait.config.json'), 'utf8'));
  const { crop, cols, cellAspect, fps } = config;
  const rows = Math.round(cols * cellAspect);

  const take = path.join(rootDir, config.source);
  if (!fs.existsSync(take)) throw new Error(`missing take: ${config.source}`);
  requireTool('ffmpeg', '-version');
  requireTool('ffprobe', '-version');
  requireTool('uv', '--version');
  const faceModel = await fetchModel(MODELS.face);
  const personModel = await fetchModel(MODELS.person);

  fs.rmSync(workDir, { recursive: true, force: true });
  console.log('Reading the take…');
  const frames = extractFrames(take);
  const picture = await sharp(frames[0].path).metadata();

  console.log(`Tracking the head in ${frames.length} frames…`);
  const facesFile = path.join(workDir, 'faces.json');
  vision('track', frames, faceModel, facesFile);
  const faces = JSON.parse(fs.readFileSync(facesFile, 'utf8'));

  const gaze = selectGazeFrames(faces, {
    ...config.gaze, crop, frameWidth: picture.width, frameHeight: picture.height,
  });
  const intro = sampleIntro(frames, config.intro.segments, fps);

  const gazeShots = gaze.map(({ index, box }) => {
    // A character row of missing shoulders would show as a gap under the portrait.
    if (box.top + box.size - picture.height > box.size / rows) {
      throw new Error('the framing leaves the picture at the bottom: raise or shrink "crop" in portrait.config.json');
    }
    return { frame: frames[index], box };
  });
  const introShots = intro.map((frame) => ({ frame, box: { left: crop.x, top: crop.y, size: crop.size } }));
  const shots = [...introShots, ...gazeShots];

  console.log(`Removing the background from ${shots.length} shots…`);
  await cutShots(shots);
  vision('matte', shots.map(({ image, alpha }) => ({ image, alpha })), personModel);

  console.log('Building the sprite sheets…');
  const cutOuts = [];
  for (const shot of shots) cutOuts.push(await cutOut(shot, picture));
  const tiles = cutOuts.map((shot) => toCells(shot, cols, rows));

  const outDir = path.join(workDir, 'out');
  fs.mkdirSync(outDir);
  const { gridCols, gridRows, yawRange, pitchRange } = config.gaze;
  const columns = config.intro.sheetColumns;
  await writeSheet(path.join(outDir, 'intro.webp'), tiles.slice(0, intro.length), columns, cols, rows);
  await writeSheet(path.join(outDir, 'gaze.webp'), tiles.slice(intro.length), gridCols, cols, rows);
  const manifest = {
    cols,
    rows,
    cellAspect,
    intro: { sheet: 'intro.webp', frames: intro.length, fps, columns },
    gaze: { sheet: 'gaze.webp', gridCols, gridRows, yawRange, pitchRange },
  };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  const control = path.join(privateDir, 'control-grid.jpg');
  await writeControlImage(control, cutOuts.slice(intro.length), gridCols);

  // Published only once everything above has succeeded.
  fs.rmSync(publicDir, { recursive: true, force: true });
  fs.cpSync(outDir, publicDir, { recursive: true });
  fs.rmSync(workDir, { recursive: true, force: true });

  const bytes = fs.readdirSync(publicDir).reduce((sum, name) => sum + fs.statSync(path.join(publicDir, name)).size, 0);
  console.log(`public/portrait/: ${intro.length} intro frames, ${gridCols}×${gridRows} gaze cells, ${(bytes / 1024).toFixed(0)} KB`);
  console.log(`Gaze: ${new Set(gaze.map((c) => c.index)).size} distinct frames, worst direction error ${Math.max(...gaze.map((c) => c.error)).toFixed(1)}°`);
  console.log(`Check the directions in ${path.relative(rootDir, control)}`);
}

main().catch((error) => {
  console.error(`portrait:build failed: ${error.message}`);
  if (error.stderr) console.error(String(error.stderr).trim().split('\n').slice(-15).join('\n'));
  process.exit(1);
});

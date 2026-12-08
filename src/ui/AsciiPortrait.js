/** Everything that shapes the look, tuned by eye. */
const LOOK = {
  ramp: ' .:-=+*#%@',
  /** The faintest character a part of the person gets, so black hair does not vanish. */
  faintest: 4,
  /** Luminance between `black` and `white` is spread over the characters. */
  black: 0.1,
  white: 0.85,
  gamma: 1.5,
  /** Local contrast: each cell is pushed away from its surroundings, to keep eyes and mouth. */
  contrast: 2,
  contrastRadius: 3,
  /** Below this opacity (0…255) a cell is background and stays empty. */
  alphaFloor: 170,
  cyan: [165, 233, 247],
  /** Share of cyan in lit areas, and how much more of it shadows get so they stay readable. */
  tint: 0.5,
  shadowTint: 0.35,
  /** Brightness of the darkest and of the lightest character. */
  brightness: [0.55, 1.25],
  fontWeight: 600,
  /** Same easing as the hologram card. */
  damping: 7,
  /** The glitch between the greeting and the gaze: length in seconds and number of steps. */
  glitchSeconds: 0.18,
  glitchSteps: 4,
  /** Rows tear in bands of this height; a torn band turns cyan and slides at most this many columns. */
  glitchBand: 3,
  glitchShift: 7,
  /** Share of the characters swapped for random ones. */
  glitchNoise: 0.12,
  /** Fixed, so every opening glitches the same way. */
  glitchSeed: 47,
};

/** §6: never more device pixels than this per CSS pixel. */
const MAX_PIXEL_RATIO = 1.75;

const clamp = (value) => Math.max(-1, Math.min(value, 1));

/** Grid cell for a gaze of x, y in -1…1 (y positive upwards). Row 0 is the top, like the screen. */
export function gazeCellFor(x, y, gridCols, gridRows) {
  return {
    col: Math.round(((clamp(x) + 1) / 2) * (gridCols - 1)),
    row: Math.round(((1 - clamp(y)) / 2) * (gridRows - 1)),
  };
}

/** What to show `elapsed` seconds after opening: a greeting frame, a step of the glitch, or the gaze. */
export function timelineAt(elapsed, { frames, fps }) {
  const frame = Math.floor(elapsed * fps);
  if (frame < frames) return { phase: 'intro', frame };
  const into = Math.max(0, elapsed - frames / fps);
  if (into >= LOOK.glitchSeconds) return { phase: 'gaze' };
  return { phase: 'transition', step: Math.floor((into / LOOK.glitchSeconds) * LOOK.glitchSteps) };
}

/** The longest short side a phone has; tablets start above it. */
const PHONE_MAX_SIDE = 600;
/** The cursor turns the head fully once it is this share of half the window past the picture… */
const REACH = 0.45;
/** …or this share of the way to the window edge, when the edge is nearer than that. */
const EDGE_REACH = 0.8;

/** A touch screen of phone size, held either way. A narrow desktop window is not one. */
export function isPhone({ width, height, coarse }) {
  return coarse && Math.min(width, height) <= PHONE_MAX_SIDE;
}

/**
 * Gaze, in -1…1, towards a cursor given in the app's window coordinates (-1…1, y upwards).
 * `portrait` is the picture's centre and size in CSS pixels.
 */
export function gazeTargetFor({ pointer, portrait, viewport, phone = false }) {
  // A phone has no cursor to follow: the portrait just looks at the visitor.
  if (phone || !pointer || !portrait) return { x: 0, y: 0 };
  const radius = portrait.size / 2;
  // `before` and `after` are the distances from the picture's centre to the two window edges.
  const axis = (offset, before, after) => {
    // Anywhere on the picture counts as looking straight at the viewer.
    const beyond = Math.abs(offset) - radius;
    if (beyond <= 0) return 0;
    const room = (offset < 0 ? before : after) - radius;
    const full = Math.max(1, Math.min(((before + after) / 2) * REACH, room * EDGE_REACH));
    return clamp((Math.sign(offset) * beyond) / full);
  };
  const px = ((pointer.x + 1) / 2) * viewport.width;
  const py = ((1 - pointer.y) / 2) * viewport.height;
  return {
    x: axis(px - portrait.x, portrait.x, viewport.width - portrait.x),
    // Upwards is positive, so the edge "before" is the bottom one.
    y: axis(portrait.y - py, viewport.height - portrait.y, portrait.y),
  };
}

const stretched = (luminance) => Math.max(0, Math.min((luminance - LOOK.black) / (LOOK.white - LOOK.black), 1));

/** The character of one cell, from its luminance (0…1) and opacity (0…255). */
export function glyphFor(luminance, alpha) {
  if (alpha < LOOK.alphaFloor) return ' ';
  const steps = LOOK.ramp.length - 1 - LOOK.faintest;
  return LOOK.ramp[LOOK.faintest + Math.round(stretched(luminance) ** LOOK.gamma * steps)];
}

/** Blends an RGB colour towards the panel's cyan: 0 keeps it, 1 is pure cyan. */
export function tint(rgb, amount) {
  return rgb.map((channel, i) => Math.round(channel + (LOOK.cyan[i] - channel) * amount));
}

/** The colour of a cell: the filmed colour, tinted towards cyan and brightened with the light. */
function colourFor(rgb, luminance) {
  const light = stretched(luminance);
  const [low, high] = LOOK.brightness;
  const gain = low + (high - low) * light;
  return tint(rgb, LOOK.tint + LOOK.shadowTint * (1 - light)).map((channel) => channel * gain);
}

/** Luminance of every cell, with the contrast against its opaque neighbours amplified. */
function localContrast(luminance, alpha, cols, rows) {
  const reach = LOOK.contrastRadius;
  return luminance.map((value, i) => {
    const x = i % cols;
    const y = (i - x) / cols;
    let sum = 0;
    let count = 0;
    for (let v = Math.max(0, y - reach); v <= Math.min(rows - 1, y + reach); v += 1) {
      for (let u = Math.max(0, x - reach); u <= Math.min(cols - 1, x + reach); u += 1) {
        if (alpha[v * cols + u] < LOOK.alphaFloor) continue;
        sum += luminance[v * cols + u];
        count += 1;
      }
    }
    return count ? value + LOOK.contrast * (value - sum / count) : value;
  });
}

/**
 * Turns one picture of a sprite sheet into text: two lines per row and one colour per character.
 * Even and odd columns are kept apart, so no two characters can merge into a font ligature.
 */
function compose(sheet, left, top, cols, rows) {
  const offset = (i) => ((top + Math.floor(i / cols)) * sheet.width + left + (i % cols)) * 4;
  const alpha = new Uint8Array(cols * rows);
  const luminance = new Float32Array(cols * rows);
  for (let i = 0; i < luminance.length; i += 1) {
    const at = offset(i);
    alpha[i] = sheet.data[at + 3];
    luminance[i] = (0.2126 * sheet.data[at] + 0.7152 * sheet.data[at + 1] + 0.0722 * sheet.data[at + 2]) / 255;
  }
  const contrasted = localContrast(luminance, alpha, cols, rows);

  const lines = Array.from({ length: rows }, () => ['', '']);
  const colours = new ImageData(cols, rows);
  for (let i = 0; i < contrasted.length; i += 1) {
    const x = i % cols;
    const line = lines[(i - x) / cols];
    line[x % 2] += glyphFor(contrasted[i], alpha[i]);
    line[1 - (x % 2)] += ' ';
    const at = offset(i);
    const rgb = [sheet.data[at], sheet.data[at + 1], sheet.data[at + 2]];
    colours.data.set([...colourFor(rgb, contrasted[i]), 255], i * 4);
  }
  return { lines, colours };
}

/** A small seeded generator: the same seed always gives the same numbers. */
function seeded(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One step of the holographic glitch between two pictures: bands of rows switch to the new one as
 * the steps go by, some slide sideways in cyan, and a few characters are scrambled.
 */
function glitch(from, to, step, cols, rows) {
  // The first generator ignores the step, so a band that has switched stays switched.
  const switching = seeded(LOOK.glitchSeed);
  const random = seeded(LOOK.glitchSeed + 1 + step);
  const noise = LOOK.ramp.slice(LOOK.faintest);
  const scramble = (character) =>
    random() < LOOK.glitchNoise ? noise[Math.floor(random() * noise.length)] : character;

  const lines = [];
  const colours = new ImageData(cols, rows);
  let source = from;
  let shift = 0;
  for (let y = 0; y < rows; y += 1) {
    if (y % LOOK.glitchBand === 0) {
      source = switching() < (step + 1) / (LOOK.glitchSteps + 1) ? to : from;
      shift = random() < 0.5 ? Math.round((random() * 2 - 1) * LOOK.glitchShift) : 0;
    }
    lines.push(source.lines[y].map((line) => {
      const slid = shift >= 0 ? (' '.repeat(shift) + line).slice(0, cols) : line.slice(-shift).padEnd(cols);
      return slid.replace(/\S/g, scramble);
    }));
    for (let x = Math.max(0, shift); x < Math.min(cols, cols + shift); x += 1) {
      const at = (y * cols + x - shift) * 4;
      colours.data.set(shift ? [...LOOK.cyan, 255] : source.colours.data.subarray(at, at + 4), (y * cols + x) * 4);
    }
  }
  return { lines, colours };
}

/** Only the pixels of a sprite sheet are kept; the decoded image and its canvas are dropped. */
async function readPixels(url) {
  const image = new Image();
  image.src = url.href;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

/**
 * The portrait of the Bio Hologram: one character per sprite pixel. It greets, then turns towards
 * the cursor.
 * Driven by the existing scene loop; it owns no animation frame and no pointer listener.
 */
export class AsciiPortrait {
  /** `onReady` is called when the sprites arrive on an open card, to wake a sleeping scene loop. */
  constructor({ canvas = null, manifestUrl = './portrait/manifest.json', onReady = null } = {}) {
    this.canvas = canvas;
    this.manifestUrl = manifestUrl;
    this.onReady = onReady;
    this.isOpen = false;
    this.motion = { x: 0, y: 0 };
    this._context = canvas?.getContext?.('2d') ?? null;
    this._settled = true;
    /** Seconds of animation since the card was opened. */
    this._elapsed = 0;
    this._drawnPicture = null;
    this._box = null;
    this._sprites = null;
    this._phone = false;
    this._loading = null;
    this._disposed = false;
    this._observer = canvas && typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.resize()) : null;
    this._observer?.observe(canvas);
  }

  /** Fetches the sprites once. Safe to call again; a failure leaves the panel empty and allows a retry. */
  load() {
    if (this._disposed || !this._context) return Promise.resolve();
    this._loading ??= this._load().catch((error) => {
      this._loading = null;
      console.warn('ASCII portrait unavailable:', error);
    });
    return this._loading;
  }

  async _load() {
    const manifestUrl = new URL(this.manifestUrl, document.baseURI);
    const response = await fetch(manifestUrl);
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${manifestUrl.pathname}`);
    const manifest = await response.json();
    // Without the web font the monospace fallback still draws the portrait.
    const font = document.fonts?.load(`${LOOK.fontWeight} 10px "JetBrains Mono"`).catch(() => {});
    const [intro, gaze] = await Promise.all([
      readPixels(new URL(manifest.intro.sheet, manifestUrl)),
      readPixels(new URL(manifest.gaze.sheet, manifestUrl)),
      font,
    ]);
    if (this._disposed) return;
    // One pixel per character: the colours of the picture on show.
    const colourLayer = document.createElement('canvas');
    colourLayer.width = manifest.cols;
    colourLayer.height = manifest.rows;
    // `pictures` fills up as they are first shown.
    this._sprites = {
      manifest,
      intro: { pixels: intro, pictures: [] },
      gaze: { pixels: gaze, pictures: [] },
      glitches: [],
      colourLayer,
    };
    this._draw();
    if (this.isOpen) this.onReady?.();
  }

  open() {
    if (this._disposed || !this.canvas) return;
    this.isOpen = true;
    // Every opening starts over: the greeting first, then a face looking straight ahead.
    this._elapsed = 0;
    this.motion = { x: 0, y: 0 };
    this._settled = false;
    this._drawnPicture = null;
    this.load();
    this.resize();
  }

  close() {
    // The last picture stays on the card while it fades out.
    this.isOpen = false;
  }

  /** Measures the picture. Called on opening and on size changes, never per frame. */
  resize() {
    if (!this.isOpen || !this.canvas) return;
    this._phone = isPhone({
      width: window.innerWidth,
      height: window.innerHeight,
      coarse: window.matchMedia?.('(pointer: coarse)').matches ?? false,
    });
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width) return;
    this._box = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, size: rect.width };
    const side = Math.round(this.canvas.clientWidth * Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
    if (side && (this.canvas.width !== side || this.canvas.height !== side)) {
      this.canvas.width = side;
      this.canvas.height = side;
      this._drawnPicture = null;
    }
    this._settled = false;
    this._draw();
  }

  /** `pointer` is the app's cursor (-1…1 over the window), or null when there is none. */
  update({ delta = 0.016, pointer = null } = {}) {
    // The greeting waits for the sprites, so none of it is lost on a slow connection.
    if (this._disposed || !this.isOpen || !this._sprites) return;
    const seconds = Math.max(0, Math.min(delta, 0.1));
    this._elapsed += seconds;
    if (this._isGazing()) this._follow(pointer, seconds);
    this._draw();
  }

  isResting() {
    // While the sprites download there is nothing to animate; `onReady` wakes the loop afterwards.
    if (this._disposed || !this.isOpen || !this._sprites) return true;
    // The greeting and the glitch run on their own: the loop must not sleep through them.
    return this._isGazing() && this._settled;
  }

  _isGazing() {
    return timelineAt(this._elapsed, this._sprites.manifest.intro).phase === 'gaze';
  }

  /** Eases the face towards the cursor. */
  _follow(pointer, seconds) {
    const target = gazeTargetFor({
      pointer,
      portrait: this._box,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      phone: this._phone,
    });
    const ease = 1 - Math.exp(-LOOK.damping * seconds);
    this.motion.x += (target.x - this.motion.x) * ease;
    this.motion.y += (target.y - this.motion.y) * ease;
    this._settled = Math.abs(target.x - this.motion.x) + Math.abs(target.y - this.motion.y) < 0.001;
    if (this._settled) this.motion = { ...target };
  }

  /** The picture for this moment. Each one is composed once and kept. */
  _picture() {
    const { manifest, intro, gaze, glitches } = this._sprites;
    const { cols, rows } = manifest;
    const pictureAt = (cached, index, perRow) => (cached.pictures[index] ??= compose(
      cached.pixels, (index % perRow) * cols, Math.floor(index / perRow) * rows, cols, rows,
    ));
    const greeting = (frame) => pictureAt(intro, frame, manifest.intro.columns);
    const looking = ({ x, y }) => {
      const { gridCols, gridRows } = manifest.gaze;
      const { col, row } = gazeCellFor(x, y, gridCols, gridRows);
      return pictureAt(gaze, row * gridCols + col, gridCols);
    };

    const moment = timelineAt(this._elapsed, manifest.intro);
    if (moment.phase === 'intro') return greeting(moment.frame);
    if (moment.phase === 'gaze') return looking(this.motion);
    // From the last greeting frame to the face looking straight ahead.
    glitches[moment.step] ??= glitch(
      greeting(manifest.intro.frames - 1), looking({ x: 0, y: 0 }), moment.step, cols, rows,
    );
    return glitches[moment.step];
  }

  /**
   * Redraws only when there is another picture to show. The characters are written in white and
   * then coloured in a single pass: a fill colour per character is far too slow.
   */
  _draw() {
    if (!this._sprites || !this.isOpen || !this.canvas?.width) return;
    const picture = this._picture();
    if (picture === this._drawnPicture) return;
    this._drawnPicture = picture;
    const { manifest, colourLayer } = this._sprites;
    const { cols, rows } = manifest;

    const context = this._context;
    const side = this.canvas.width;
    const height = side / rows;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalCompositeOperation = 'source-over';
    context.clearRect(0, 0, side, side);
    // A monospace glyph is `cellAspect` ems wide.
    context.font = `${LOOK.fontWeight} ${side / cols / manifest.cellAspect}px "JetBrains Mono", monospace`;
    context.textBaseline = 'middle';
    context.fillStyle = '#fff';
    // Stretch the text so that a line of `cols` characters fills the picture exactly.
    context.setTransform(side / context.measureText('0'.repeat(cols)).width, 0, 0, 1, 0, 0);
    picture.lines.forEach((pair, y) => {
      pair.forEach((line) => context.fillText(line, 0, (y + 0.5) * height));
    });
    colourLayer.getContext('2d').putImageData(picture.colours, 0, 0);
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalCompositeOperation = 'source-in';
    context.imageSmoothingEnabled = false;
    context.drawImage(colourLayer, 0, 0, side, side);
  }

  dispose() {
    this._disposed = true;
    this.isOpen = false;
    this._observer?.disconnect();
    if (this.canvas) {
      this.canvas.width = 0;
      this.canvas.height = 0;
    }
    this.canvas = null;
    this._context = null;
    if (this._sprites) this._sprites.colourLayer.width = 0;
    this._sprites = null;
    this._drawnPicture = null;
  }
}

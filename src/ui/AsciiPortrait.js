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
  contrastRadius: 4,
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

/** The longest short side a phone has; tablets start above it. */
const PHONE_MAX_SIDE = 600;
/** On a phone there is no cursor to follow: the portrait looks down, towards the bio. */
const PHONE_GAZE = { x: 0, y: -1 / 3 };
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
  if (phone) return { ...PHONE_GAZE };
  if (!pointer || !portrait) return { x: 0, y: 0 };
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

/**
 * The portrait of the Bio Hologram: one character per sprite pixel, turning towards the cursor.
 * Driven by the existing scene loop; it owns no animation frame and no pointer listener.
 */
export class AsciiPortrait {
  constructor({ canvas = null, manifestUrl = './portrait/manifest.json' } = {}) {
    this.canvas = canvas;
    this.manifestUrl = manifestUrl;
    this.isOpen = false;
    this.motion = { x: 0, y: 0 };
    this._context = canvas?.getContext?.('2d') ?? null;
    this._settled = true;
    this._drawnCell = -1;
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
    const image = new Image();
    image.src = new URL(manifest.gaze.sheet, manifestUrl).href;
    // Without the web font the monospace fallback still draws the portrait.
    const font = document.fonts?.load(`${LOOK.fontWeight} 10px "JetBrains Mono"`).catch(() => {});
    await Promise.all([image.decode(), font]);

    // Only the pixels are kept; the decoded image and this canvas are dropped.
    const reader = document.createElement('canvas');
    reader.width = image.naturalWidth;
    reader.height = image.naturalHeight;
    const context = reader.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    if (this._disposed) return;
    // One pixel per character: the colours of the picture on show.
    const colourLayer = document.createElement('canvas');
    colourLayer.width = manifest.cols;
    colourLayer.height = manifest.rows;
    this._sprites = {
      manifest,
      sheet: context.getImageData(0, 0, reader.width, reader.height),
      colourLayer,
      pictures: [],
    };
    this._draw();
  }

  open() {
    if (this._disposed || !this.canvas) return;
    this.isOpen = true;
    // Every opening starts facing the visitor.
    this.motion = { x: 0, y: 0 };
    this._settled = false;
    this._drawnCell = -1;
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
      this._drawnCell = -1;
    }
    this._settled = false;
    this._draw();
  }

  /** `pointer` is the app's cursor (-1…1 over the window), or null when there is none. */
  update({ delta = 0.016, pointer = null } = {}) {
    if (this._disposed || !this.isOpen) return;
    const target = gazeTargetFor({
      pointer,
      portrait: this._box,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      phone: this._phone,
    });
    const ease = 1 - Math.exp(-LOOK.damping * Math.max(0, Math.min(delta, 0.1)));
    this.motion.x += (target.x - this.motion.x) * ease;
    this.motion.y += (target.y - this.motion.y) * ease;
    this._settled = Math.abs(target.x - this.motion.x) + Math.abs(target.y - this.motion.y) < 0.001;
    if (this._settled) this.motion = { ...target };
    this._draw();
  }

  isResting() {
    return this._disposed || !this.isOpen || this._settled;
  }

  /**
   * Redraws only when the gaze has moved to another cell of the grid. The characters are written
   * in white and then coloured in a single pass: a fill colour per character is far too slow.
   */
  _draw() {
    if (!this._sprites || !this.isOpen || !this.canvas?.width) return;
    const { manifest, sheet, colourLayer, pictures } = this._sprites;
    const { cols, rows, gaze } = manifest;
    const { col, row } = gazeCellFor(this.motion.x, this.motion.y, gaze.gridCols, gaze.gridRows);
    const cell = row * gaze.gridCols + col;
    if (cell === this._drawnCell) return;
    this._drawnCell = cell;
    pictures[cell] ??= compose(sheet, col * cols, row * rows, cols, rows);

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
    pictures[cell].lines.forEach((pair, y) => {
      pair.forEach((line) => context.fillText(line, 0, (y + 0.5) * height));
    });
    colourLayer.getContext('2d').putImageData(pictures[cell].colours, 0, 0);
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
  }
}

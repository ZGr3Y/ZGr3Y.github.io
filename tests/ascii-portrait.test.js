import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AsciiPortrait, gazeCellFor, gazeTargetFor, glyphFor, isPhone, timelineAt, tint } from '../src/ui/AsciiPortrait.js';

describe('ASCII portrait: greeting, glitch, gaze (Issue #47)', () => {
  // Two seconds of greeting.
  const intro = { frames: 48, fps: 24 };

  it('plays the greeting at its own frame rate, whatever the screen refresh', () => {
    expect(timelineAt(0, intro)).toEqual({ phase: 'intro', frame: 0 });
    expect(timelineAt(0.5, intro)).toEqual({ phase: 'intro', frame: 12 });
    expect(timelineAt(1.99, intro)).toEqual({ phase: 'intro', frame: 47 });
  });

  it('glitches for under a fifth of a second after the last frame, then hands over to the gaze', () => {
    expect(timelineAt(2, intro)).toEqual({ phase: 'transition', step: 0 });
    expect(timelineAt(2.14, intro).phase).toBe('transition');
    expect(timelineAt(2.14, intro).step).toBeGreaterThan(0);
    expect(timelineAt(2.2, intro)).toEqual({ phase: 'gaze' });
  });
});

describe('ASCII portrait: which gaze cell to show (Issue #47)', () => {
  it('maps the gaze to a cell of the grid, row 0 at the top like the screen', () => {
    expect(gazeCellFor(0, 0, 9, 7)).toEqual({ col: 4, row: 3 });
    expect(gazeCellFor(-1, 1, 9, 7)).toEqual({ col: 0, row: 0 });
    expect(gazeCellFor(1, -1, 9, 7)).toEqual({ col: 8, row: 6 });
    // Beyond the edges it stays on the edge.
    expect(gazeCellFor(-5, -3, 9, 7)).toEqual({ col: 0, row: 6 });
  });
});

describe('ASCII portrait: where to look (Issue #47)', () => {
  const viewport = { width: 1440, height: 900 };
  const portrait = { x: 520, y: 360, size: 280 };
  /** The app's pointer is -1…1 over the whole window, y positive upwards. */
  const pointerAt = (px, py) => ({ x: (px / 1440) * 2 - 1, y: 1 - (py / 900) * 2 });
  const lookAt = (px, py) => gazeTargetFor({ pointer: pointerAt(px, py), portrait, viewport });

  it('looks ahead while the cursor is on the portrait, even though that is not the window centre', () => {
    expect(lookAt(520, 360)).toEqual({ x: 0, y: 0 });
    expect(lookAt(620, 280)).toEqual({ x: 0, y: 0 });
  });

  it('turns towards the cursor, fully when it is far away', () => {
    expect(lookAt(1400, 360)).toEqual({ x: 1, y: 0 });
    expect(lookAt(10, 360)).toEqual({ x: -1, y: 0 });
    expect(lookAt(520, 5).y).toBe(1);
    expect(lookAt(520, 890).y).toBe(-1);
    // Part of the way there, part of the turn.
    expect(lookAt(820, 360).x).toBeGreaterThan(0.2);
    expect(lookAt(820, 360).x).toBeLessThan(0.8);
  });

  it('turns fully at the window edge, even when the portrait sits close to it', () => {
    // The card opens high on the screen: there is little room above the picture.
    const high = { x: 250, y: 260, size: 280 };
    const at = (px, py) => gazeTargetFor({ pointer: pointerAt(px, py), portrait: high, viewport });

    expect(at(250, 20).y).toBe(1);
    expect(at(20, 260).x).toBe(-1);
  });

  it('looks ahead when there is no cursor', () => {
    expect(gazeTargetFor({ pointer: null, portrait, viewport })).toEqual({ x: 0, y: 0 });
  });

  it('always looks straight ahead on a phone, wherever the finger is', () => {
    const target = gazeTargetFor({
      pointer: { x: 1, y: 1 },
      portrait: { x: 195, y: 200, size: 200 },
      viewport: { width: 390, height: 844 },
      phone: true,
    });

    expect(target).toEqual({ x: 0, y: 0 });
  });

  it('counts a phone held either way, but not a tablet or a narrow desktop window', () => {
    expect(isPhone({ width: 390, height: 844, coarse: true })).toBe(true);
    expect(isPhone({ width: 844, height: 390, coarse: true })).toBe(true);
    expect(isPhone({ width: 768, height: 1024, coarse: true })).toBe(false);
    // Half a tiled desktop screen: narrow, but there is a mouse to follow.
    expect(isPhone({ width: 700, height: 900, coarse: false })).toBe(false);
  });
});

describe('ASCII portrait: characters and colour (Issue #47)', () => {
  it('draws nothing where the background was removed', () => {
    expect(glyphFor(1, 0)).toBe(' ');
    expect(glyphFor(0.5, 40)).toBe(' ');
  });

  it('keeps every part of the person visible, black hair included', () => {
    expect(glyphFor(0, 255)).not.toBe(' ');
    expect(glyphFor(1, 255)).toBe('@');
  });

  it('never uses a lighter character for a brighter pixel', () => {
    const ramp = ' .:-=+*#%@';
    const weights = Array.from({ length: 101 }, (_, i) => ramp.indexOf(glyphFor(i / 100, 255)));

    expect(weights).toEqual([...weights].sort((a, b) => a - b));
    expect(new Set(weights).size).toBeGreaterThan(5);
  });

  it('shifts the filmed colour towards the cyan of the panel', () => {
    expect(tint([200, 100, 50], 0)).toEqual([200, 100, 50]);
    expect(tint([200, 100, 50], 1)).toEqual([165, 233, 247]);
    expect(tint([0, 0, 0], 0.5)).toEqual([83, 117, 124]);
  });
});

describe('ASCII portrait: canvas size (Issue #47)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the drawing square on a phone, where 200 px at 1.5x equals the default canvas width', () => {
    vi.stubGlobal('devicePixelRatio', 1.5);
    // A canvas starts at 300 by 150 device pixels.
    const canvas = {
      width: 300,
      height: 150,
      clientWidth: 200,
      getContext: () => null,
      getBoundingClientRect: () => ({ left: 95, top: 100, width: 200, height: 200 }),
    };

    new AsciiPortrait({ canvas }).open();

    expect([canvas.width, canvas.height]).toEqual([300, 300]);
  });
});

/**
 * A tiny stand-in portrait, so the lifecycle can be watched through what lands on the canvas.
 * Every picture lights one column only: 0-2 are the greeting frames, 3-11 the 3×3 gaze grid.
 */
const TINY = {
  cols: 12,
  rows: 2,
  cellAspect: 0.6,
  intro: { sheet: 'intro.webp', frames: 3, fps: 10, columns: 3 },
  gaze: { sheet: 'gaze.webp', gridCols: 3, gridRows: 3 },
};

function sheetOf(pictures, perRow, firstLitColumn) {
  const width = perRow * TINY.cols;
  const height = Math.ceil(pictures / perRow) * TINY.rows;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let picture = 0; picture < pictures; picture += 1) {
    for (let row = 0; row < TINY.rows; row += 1) {
      const x = (picture % perRow) * TINY.cols + firstLitColumn + picture;
      const y = Math.floor(picture / perRow) * TINY.rows + row;
      data.set([200, 200, 200, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

describe('ASCII portrait: lifecycle (Issue #47)', () => {
  const sheets = { 'intro.webp': sheetOf(3, 3, 0), 'gaze.webp': sheetOf(9, 3, 3) };
  let canvas;
  let observer;
  let drawings;

  /** The picture now on the canvas, named after its lit column. */
  const onShow = () => {
    const [even, odd] = drawings.at(-1);
    const column = [...even].findIndex((character, i) => character !== ' ' || odd[i] !== ' ');
    return column < TINY.intro.frames ? `greeting ${column}` : `gaze ${column - TINY.intro.frames}`;
  };

  /** Runs the scene loop for a while, one frame at a time. */
  const run = (portrait, seconds, pointer = null) => {
    for (let i = 0; i < Math.round(seconds / 0.05); i += 1) portrait.update({ delta: 0.05, pointer });
  };

  const openPortrait = async () => {
    const portrait = new AsciiPortrait({ canvas, manifestUrl: 'http://site.test/portrait/manifest.json' });
    portrait.open();
    await portrait.load();
    return portrait;
  };

  beforeEach(() => {
    drawings = [];
    // Every drawing clears the canvas first, then writes its lines.
    const screen = {
      setTransform: () => {},
      clearRect: () => drawings.push([]),
      fillText: (line) => drawings.at(-1).push(line),
      measureText: (text) => ({ width: text.length }),
      drawImage: () => {},
    };
    canvas = {
      width: 300,
      height: 150,
      clientWidth: 120,
      getContext: () => screen,
      getBoundingClientRect: vi.fn(() => ({ left: 100, top: 100, width: 120, height: 120 })),
    };
    observer = { observe: vi.fn(), disconnect: vi.fn() };
    let decoded = null;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({
      drawImage: (image) => { decoded = image; },
      getImageData: () => decoded.pixels,
      putImageData: () => {},
    }));
    vi.stubGlobal('ResizeObserver', class { constructor() { return observer; } });
    vi.stubGlobal('ImageData', class {
      constructor(width, height) {
        this.data = new Uint8ClampedArray(width * height * 4);
      }
    });
    vi.stubGlobal('Image', class {
      async decode() {
        this.pixels = sheets[this.src.split('/').pop()];
        this.naturalWidth = this.pixels.width;
        this.naturalHeight = this.pixels.height;
      }
    });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => TINY })));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('greets, then looks ahead', async () => {
    const portrait = await openPortrait();
    expect(onShow()).toBe('greeting 0');

    run(portrait, 0.25);
    expect(onShow()).toBe('greeting 2');

    run(portrait, 0.5);
    expect(onShow()).toBe('gaze 4');
  });

  it('starts over with the greeting every time it is opened', async () => {
    const portrait = await openPortrait();
    run(portrait, 3, { x: 1, y: 1 });
    expect(onShow()).not.toBe('gaze 4');

    portrait.close();
    portrait.open();

    expect(onShow()).toBe('greeting 0');
    run(portrait, 0.75);
    expect(onShow()).toBe('gaze 4');
  });

  it('draws nothing more once closed', async () => {
    const portrait = await openPortrait();
    portrait.close();
    const before = drawings.length;

    run(portrait, 3, { x: 1, y: 1 });
    portrait.resize();

    expect(drawings).toHaveLength(before);
  });

  it('keeps the scene loop awake until the greeting is over and the face has settled', async () => {
    const portrait = new AsciiPortrait({ canvas, manifestUrl: 'http://site.test/portrait/manifest.json' });
    expect(portrait.isResting()).toBe(true);

    portrait.open();
    await portrait.load();
    expect(portrait.isResting()).toBe(false); // greeting

    run(portrait, 0.35);
    expect(portrait.isResting()).toBe(false); // glitch

    run(portrait, 3);
    expect(portrait.isResting()).toBe(true);

    portrait.update({ delta: 0.016, pointer: { x: 1, y: 1 } });
    expect(portrait.isResting()).toBe(false); // turning towards the cursor

    portrait.close();
    expect(portrait.isResting()).toBe(true);
  });

  it('lets the scene loop sleep while the sprites download, then asks to be woken', async () => {
    const onReady = vi.fn();
    const portrait = new AsciiPortrait({ canvas, manifestUrl: 'http://site.test/portrait/manifest.json', onReady });

    portrait.open();
    // Nothing to animate yet: a slow or stalled request must not keep the scene rendering.
    expect(portrait.isResting()).toBe(true);
    expect(onReady).not.toHaveBeenCalled();

    await portrait.load();
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(portrait.isResting()).toBe(false);
  });

  it('does not wake the scene loop for sprites that arrive while it is closed', async () => {
    const onReady = vi.fn();
    const portrait = new AsciiPortrait({ canvas, manifestUrl: 'http://site.test/portrait/manifest.json', onReady });

    await portrait.load();

    expect(onReady).not.toHaveBeenCalled();
  });

  it('never measures the picture during normal frames', async () => {
    const portrait = await openPortrait();
    const measured = canvas.getBoundingClientRect.mock.calls.length;

    run(portrait, 3, { x: 1, y: 1 });

    expect(canvas.getBoundingClientRect).toHaveBeenCalledTimes(measured);
  });

  it('tries again at the next opening when the download fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetch.mockResolvedValueOnce({ ok: false, status: 503 });
    const portrait = await openPortrait();
    expect(drawings).toHaveLength(0);
    expect(portrait.isResting()).toBe(true);

    portrait.close();
    portrait.open();
    await portrait.load();

    expect(onShow()).toBe('greeting 0');
  });

  it('dispose() disconnects the observer, empties the canvas and stops for good', async () => {
    const portrait = await openPortrait();
    portrait.dispose();
    const before = drawings.length;

    portrait.open();
    run(portrait, 1);

    expect(observer.disconnect).toHaveBeenCalled();
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
    expect(portrait.canvas).toBeNull();
    expect(portrait.isResting()).toBe(true);
    expect(drawings).toHaveLength(before);
  });

  it('draws nothing if it is closed before the sprites arrive', async () => {
    const portrait = new AsciiPortrait({ canvas, manifestUrl: 'http://site.test/portrait/manifest.json' });
    portrait.open();
    const download = portrait.load();
    portrait.close();
    await download;

    expect(drawings).toHaveLength(0);
  });

  it('draws nothing if it is disposed while the sprites are still downloading', async () => {
    const portrait = new AsciiPortrait({ canvas, manifestUrl: 'http://site.test/portrait/manifest.json' });
    portrait.open();
    const download = portrait.load();
    portrait.dispose();
    await download;

    expect(drawings).toHaveLength(0);
  });
});

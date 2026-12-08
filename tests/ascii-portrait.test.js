import { describe, it, expect, vi, afterEach } from 'vitest';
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

  it('always looks down on a phone, wherever the finger is', () => {
    const target = gazeTargetFor({
      pointer: { x: 1, y: 1 },
      portrait: { x: 195, y: 200, size: 200 },
      viewport: { width: 390, height: 844 },
      phone: true,
    });

    expect(target.x).toBe(0);
    expect(target.y).toBeLessThan(0);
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

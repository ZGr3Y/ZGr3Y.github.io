import { describe, it, expect } from 'vitest';
import { HologramIgnition, sampleIgnition } from '../src/ui/hologramIgnition.js';

/** 0, 0.005, ... 1 */
const scan = () => Array.from({ length: 201 }, (_, i) => i / 200);

describe('sampleIgnition: the light of the Bio Hologram as a function of time', () => {
  it('is fully off at the start and settled at the end', () => {
    expect(sampleIgnition(0)).toEqual({ dim: 0, source: 0, beam: 0, card: 0 });
    expect(sampleIgnition(1)).toEqual({ dim: 1, source: 1, beam: 1, card: 1 });
  });

  it('flashes the screen well above its steady level, then settles exactly on it', () => {
    const peak = Math.max(...scan().map((p) => sampleIgnition(p).source));
    expect(peak).toBeGreaterThanOrEqual(1.8);
    expect(sampleIgnition(0.9).source).toBeCloseTo(1, 1);
    expect(sampleIgnition(1).source).toBe(1);
  });

  it('dims the room before the projector catches, like a power dip', () => {
    const firstLit = scan().find((p) => sampleIgnition(p).source > 0);
    expect(sampleIgnition(firstLit).dim).toBeGreaterThanOrEqual(0.3);
    expect(sampleIgnition(firstLit).dim).toBeLessThan(0.7);
  });

  it('grows the beam only after the flash, and shows the card once the beam is mostly there', () => {
    const flashAt = scan().reduce((best, p) => (sampleIgnition(p).source > sampleIgnition(best).source ? p : best), 0);
    for (const p of scan()) {
      const { beam, card } = sampleIgnition(p);
      if (beam > 0) expect(p, `beam at ${p}`).toBeGreaterThan(flashAt);
      if (card > 0) expect(beam, `card at ${p}`).toBeGreaterThanOrEqual(0.6);
    }
  });

  it('clamps progress outside 0..1 to the nearest end', () => {
    expect(sampleIgnition(-0.5)).toEqual(sampleIgnition(0));
    expect(sampleIgnition(1.5)).toEqual(sampleIgnition(1));
  });

  it('keeps room, beam and card within 0..1 and never decreasing, so playing it backwards is a clean undo', () => {
    let before = sampleIgnition(0);
    for (const p of scan()) {
      const now = sampleIgnition(p);
      for (const channel of ['dim', 'beam', 'card']) {
        expect(now[channel], `${channel} at ${p}`).toBeGreaterThanOrEqual(before[channel]);
        expect(now[channel]).toBeLessThanOrEqual(1);
      }
      expect(Object.values(now).every(Number.isFinite)).toBe(true);
      expect(now.source).toBeGreaterThanOrEqual(0);
      before = now;
    }
  });
});

describe('HologramIgnition: the clock that plays the light forwards to open and backwards to close', () => {
  it('opens in about 0.95 s and lands exactly on 1', () => {
    const clock = new HologramIgnition();
    clock.step(0.475, true);
    expect(clock.progress).toBeCloseTo(0.5, 2);
    clock.step(0.475, true);
    expect(clock.progress).toBe(1);
  });

  it('closes faster than it opens and lands exactly on 0, even with frames that overshoot', () => {
    const clock = new HologramIgnition();
    for (let i = 0; i < 70; i++) clock.step(0.016, true);
    expect(clock.progress).toBe(1);
    for (let i = 0; i < 15; i++) clock.step(0.032, false);
    expect(clock.progress).toBe(0);
    clock.step(0.016, false);
    expect(clock.progress).toBe(0);
  });

  it('reports settled only when it sits on the end it is heading to, also after a reversal mid-way', () => {
    const clock = new HologramIgnition();
    expect(clock.isSettled(false)).toBe(true);
    expect(clock.isSettled(true)).toBe(false);

    clock.step(0.4, true);
    expect(clock.isSettled(true)).toBe(false);
    expect(clock.isSettled(false)).toBe(false);

    const before = clock.progress;
    clock.step(0.016, false);
    expect(before - clock.progress).toBeGreaterThan(0);
    expect(before - clock.progress).toBeLessThan(0.04);

    for (let i = 0; i < 100; i++) clock.step(0.016, true);
    expect(clock.isSettled(true)).toBe(true);
    expect(clock.isSettled(false)).toBe(false);
  });
});

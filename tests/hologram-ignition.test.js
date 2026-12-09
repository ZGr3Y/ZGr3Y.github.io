import { describe, it, expect } from 'vitest';
import { HologramIgnition, IGNITION_SECONDS, SHUTDOWN_SECONDS, sampleIgnition } from '../src/ui/hologramIgnition.js';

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

describe('HologramIgnition: the one clock of the light, shared by the room and the beam', () => {
  const open = (clock) => {
    clock.setOpen(true);
    return clock;
  };

  const play = (clock, seconds, frame = 0.016) => {
    for (let t = 0; t < seconds - 1e-9; t += frame) clock.advance(Math.min(frame, seconds - t));
  };

  it('opens in IGNITION_SECONDS and lands exactly on 1', () => {
    const clock = open(new HologramIgnition());
    play(clock, IGNITION_SECONDS / 2);
    expect(clock.progress).toBeCloseTo(0.5, 5);
    play(clock, IGNITION_SECONDS / 2 + 0.05);
    expect(clock.progress).toBe(1);
  });

  it('closes faster than it opens and lands exactly on 0, even with frames that overshoot', () => {
    const clock = open(new HologramIgnition());
    for (let i = 0; i < 70; i++) clock.advance(0.016);
    expect(clock.progress).toBe(1);
    expect(SHUTDOWN_SECONDS).toBeLessThan(IGNITION_SECONDS);

    clock.setOpen(false);
    for (let i = 0; i < Math.ceil(SHUTDOWN_SECONDS / 0.032) + 1; i++) clock.advance(0.032);
    expect(clock.progress).toBe(0);
    clock.advance(0.016);
    expect(clock.progress).toBe(0);
  });

  it('hands out the light for its progress, so every reader sees the same moment', () => {
    const clock = open(new HologramIgnition());
    for (let i = 0; i < 20; i++) clock.advance(0.016);
    expect(clock.light).toEqual(sampleIgnition(clock.progress));
  });

  it('ignores a stalled frame instead of jumping the light', () => {
    const clock = open(new HologramIgnition());
    clock.advance(5);
    expect(clock.progress).toBeLessThan(0.15);
  });

  it('darkens the room at once on open but brings it back gently on close', () => {
    const clock = open(new HologramIgnition());
    play(clock, 0.1);
    // The power dip: the room is already well on its way dark after a tenth of a second
    expect(clock.room).toBeGreaterThan(0.5);
    play(clock, IGNITION_SECONDS);
    expect(clock.room).toBe(1);

    clock.setOpen(false);
    play(clock, SHUTDOWN_SECONDS + 0.02);
    // The light is fully off, the room has not snapped back with it
    expect(clock.progress).toBe(0);
    expect(clock.light.dim).toBe(0);
    expect(clock.room).toBeGreaterThan(0.2);
    play(clock, 1);
    expect(clock.room).toBe(0);
  });

  it('reports settled only at the end it is heading to, also after a reversal mid-way', () => {
    const clock = new HologramIgnition();
    expect(clock.isSettled()).toBe(true);

    clock.setOpen(true);
    expect(clock.isSettled()).toBe(false);
    clock.advance(0.4);
    expect(clock.isSettled()).toBe(false);

    const before = clock.progress;
    clock.setOpen(false);
    clock.advance(0.016);
    expect(before - clock.progress).toBeGreaterThan(0);
    expect(before - clock.progress).toBeLessThan(0.05);
    expect(clock.isSettled()).toBe(false);

    clock.setOpen(true);
    for (let i = 0; i < 100; i++) clock.advance(0.016);
    expect(clock.isSettled()).toBe(true);
    clock.setOpen(false);
    expect(clock.isSettled()).toBe(false);
  });
});

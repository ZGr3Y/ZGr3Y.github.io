/**
 * The light of the Bio Hologram as a function of time.
 * `progress` runs from 0 (closed) to 1 (fully open); the channels are what each part of the
 * scene should show at that moment.
 */

/** The projector catches, flashes, stutters twice and settles. [progress, brightness] pairs. */
const SOURCE_KEYS = [
  [0, 0], [0.1, 0], [0.16, 2.2], [0.2, 0.35], [0.25, 1.5],
  [0.3, 0.25], [0.36, 1.25], [0.43, 0.8], [0.55, 1.12], [0.75, 1], [1, 1]
];

/** The room drops fast on the power dip, then keeps darkening while the beam builds. */
const DIM_KEYS = [[0, 0], [0.07, 0.55], [0.1, 0.62], [0.35, 0.88], [1, 1]];

/** Linear interpolation through [x, y] keys sorted by x. */
function through(keys, x) {
  for (let i = 1; i < keys.length; i++) {
    const [x1, y1] = keys[i];
    if (x <= x1) {
      const [x0, y0] = keys[i - 1];
      return y0 + (y1 - y0) * ((x - x0) / (x1 - x0));
    }
  }
  return keys[keys.length - 1][1];
}

function smoothstep(from, to, x) {
  const t = Math.min(Math.max((x - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
}

export function sampleIgnition(rawProgress) {
  const progress = Math.min(Math.max(rawProgress, 0), 1);
  return { dim: through(DIM_KEYS, progress), source: through(SOURCE_KEYS, progress), beam: smoothstep(0.2, 0.66, progress), card: smoothstep(0.5, 0.9, progress) };
}

export const IGNITION_SECONDS = 0.95;
export const SHUTDOWN_SECONDS = 0.45;

/** Plays the light forwards to open and backwards, faster, to close. */
export class HologramIgnition {
  constructor() {
    this.progress = 0;
  }

  step(delta, open) {
    const seconds = open ? IGNITION_SECONDS : SHUTDOWN_SECONDS;
    const next = this.progress + (open ? delta : -delta) / seconds;
    this.progress = Math.min(Math.max(next, 0), 1);
    return this.progress;
  }

  /** True once the clock sits on the end it is heading to, so the render loop may sleep. */
  isSettled(open) {
    return this.progress === (open ? 1 : 0);
  }
}

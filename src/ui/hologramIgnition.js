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

/** The longest frame the clock accepts, so a stalled tab does not jump the light. */
const MAX_FRAME_SECONDS = 0.1;
/** How fast the room's lights come back on close: about 0.5 s to settle. */
const ROOM_RETURN_RATE = 7;
/** Within this much of its target the room just lands there: the difference cannot be seen. */
const ROOM_SNAP = 0.01;

/**
 * The one clock of the Bio Hologram light, shared by the 3D room and the beam, so they can
 * never disagree about where the light is. It plays the light forwards to open and backwards,
 * faster, to close. Whoever owns the frame loop calls `advance` once per frame; everything
 * else only reads `light` and `room`.
 */
export class HologramIgnition {
  constructor() {
    this.isOpen = false;
    this.progress = 0;
    /** What each part of the scene should show right now (see `sampleIgnition`). */
    this.light = sampleIgnition(0);
    /**
     * How dark the room is. It follows `light.dim` at once on the way in, so the power dip is
     * sharp, but eases back on close so the lights do not snap on.
     */
    this.room = 0;
  }

  setOpen(open) {
    this.isOpen = Boolean(open);
  }

  /** Moves the clock on by one frame and refreshes the light. */
  advance(delta) {
    const seconds = this.isOpen ? IGNITION_SECONDS : SHUTDOWN_SECONDS;
    const step = Math.min(Math.max(delta, 0), MAX_FRAME_SECONDS);
    const next = this.progress + (this.isOpen ? step : -step) / seconds;
    this.progress = Math.min(Math.max(next, 0), 1);
    this.light = sampleIgnition(this.progress);

    const { dim } = this.light;
    this.room = dim >= this.room ? dim : this.room + (dim - this.room) * (1 - Math.exp(-ROOM_RETURN_RATE * step));
    if (Math.abs(this.room - dim) < ROOM_SNAP) this.room = dim;
    return this.light;
  }

  /** True once the light sits at the end it is heading to, so the render loop may sleep. */
  isSettled() {
    return this.progress === (this.isOpen ? 1 : 0) && this.room === this.light.dim;
  }
}

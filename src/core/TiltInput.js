import * as THREE from 'three';

const { degToRad, clamp } = THREE.MathUtils;
const FULL_TILT = degToRad(15); // a turn of this much moves the view all the way
const RECENTRE_SECONDS = 5; // how quickly a new way of holding the phone becomes the centre
const DEAD_ZONE = 0.03; // under half a degree: a hand holding still

/**
 * TiltInput — turns the phone's orientation into a view offset, shaped like the pointer
 * the scenes already follow: x and y in [-1, 1], right and up positive.
 */
export class TiltInput {
  /**
   * @param {Object} options
   * @param {(view: { x: number, y: number }) => void} options.onTilt
   * @param {Window} [options.target]
   * @param {() => number} [options.now] - Clock in milliseconds
   */
  constructor({ onTilt, target = window, now = () => performance.now() }) {
    this.onTilt = onTilt;
    this.target = target;
    this.now = now;
    this._disposed = false;
    this._rest = null;
    this._angle = 0;
    this._time = 0;
    this._sent = { x: 0, y: 0 };
    this._attitude = new THREE.Quaternion();
    this._turn = new THREE.Quaternion();
    this._euler = new THREE.Euler();
    this._onOrientation = this._handleOrientation.bind(this);
  }

  start() {
    const matches = query => this.target.matchMedia?.(query).matches;
    // A phone or tablet only: on a computer the mouse keeps steering.
    if (!matches('(pointer: coarse)') || matches('(prefers-reduced-motion: reduce)')) return;
    const sensor = this.target.DeviceOrientationEvent;
    if (typeof sensor?.requestPermission !== 'function') return this._listen();
    const ask = () => sensor.requestPermission().then(answer => {
      if (answer === 'granted') this._listen();
    });
    // Most browsers answer at once. iOS refuses until a tap asks (the loader's, usually).
    ask().catch(() => {
      if (this._disposed) return;
      this._askOnTap = () => ask().catch(() => {});
      this.target.addEventListener('click', this._askOnTap, { capture: true, once: true });
    });
  }

  dispose() {
    this._disposed = true;
    this.target.removeEventListener('click', this._askOnTap, { capture: true });
    this.target.removeEventListener('deviceorientation', this._onOrientation);
  }

  _listen() {
    if (!this._disposed) this.target.addEventListener('deviceorientation', this._onOrientation);
  }

  _screenAngle() {
    return this.target.screen?.orientation?.angle ?? this.target.orientation ?? 0;
  }

  _handleOrientation({ alpha, beta, gamma }) {
    // Without a gyroscope alpha is missing; the two tilts from gravity are enough.
    if (beta === null || gamma === null) return;
    this._attitude.setFromEuler(this._euler.set(degToRad(beta), degToRad(gamma), degToRad(alpha ?? 0), 'ZXY'));
    const angle = this._screenAngle();
    if (angle !== this._angle) {
      this._angle = angle;
      this._rest = null;
    }
    const time = this.now();
    this._rest ??= this._attitude.clone();
    // Capped, so a pause between readings does not swallow the movement that ends it.
    const seconds = Math.min(0.1, (time - this._time) / 1000);
    this._time = time;
    this._rest.slerp(this._attitude, 1 - Math.exp(-seconds / RECENTRE_SECONDS));

    // How the phone has turned since it was at rest, about its own axes.
    const turn = this._turn.copy(this._rest).invert().multiply(this._attitude);
    const sign = turn.w < 0 ? -2 : 2;
    // Read it about the axes the viewer sees, which move when the screen rotates.
    const screen = degToRad(angle);
    const sin = Math.sin(screen);
    const cos = Math.cos(screen);
    const x = clamp((-(turn.x * sin + turn.y * cos) * sign) / FULL_TILT, -1, 1);
    const y = clamp(((turn.x * cos - turn.y * sin) * sign) / FULL_TILT, -1, 1);
    if (Math.hypot(x - this._sent.x, y - this._sent.y) < DEAD_ZONE) return;
    this._sent = { x, y };
    this.onTilt({ x, y });
  }
}

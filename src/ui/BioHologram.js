import { Vector2, Vector3 } from 'three';
import { HologramIgnition } from './hologramIgnition.js';
import { RAY_SLOTS, layerOpacity } from './hologramBeamPass.js';

/** Room for the card's glow while its reveal wipe is clipping it. */
const GLOW_BLEED = 60;

/** Where along the card's lower edge each ray lands (0 = left corner, 1 = right corner). */
const RAY_SPOTS = [0.12, 0.3, 0.5, 0.72, 0.9];

const SHAFT_LAYERS = 9;
const PHONE_RAY_COUNT = 3;
const SHAFT_PEAK = 0.85;
const SHAFT_OPACITY = layerOpacity(SHAFT_LAYERS, SHAFT_PEAK);

const lerp = (from, to, t) => from + (to - from) * t;

/** Phones get a lighter beam, and the card sits higher. Matches the stylesheet's breakpoint. */
const PHONE_MAX_WIDTH = 768;
const isPhone = () => window.innerWidth <= PHONE_MAX_WIDTH;

/**
 * A projected DOM plane and its light cone, driven by the existing scene loop.
 * Its light comes from the same clock as the 3D room's: pass `hologramLight` to share it (then
 * whoever owns the frame loop advances it), or leave it out and this plane advances its own.
 * The light is drawn by `beam`, a `HologramBeamPass`: this class works out where everything is
 * on screen, and the app calls `renderBeam` right after it draws the room. It disposes the beam.
 */
export class BioHologram {
  constructor({ card, beam = null, hologramLight = null } = {}) {
    this.card = card;
    this.beam = beam;
    this.reveal = 0;
    this.motion = new Vector2();
    this.source = new Vector3();
    this.width = 900;
    this.height = 420;
    this._disposed = false;
    this._ignition = hologramLight || new HologramIgnition();
    this._ownsIgnition = !hologramLight;
    // Scratch state for one frame of drawing, so nothing is allocated while the light plays
    this._plane = { halfWidth: 0, halfHeight: 0, centerX: 0, centerY: 0, offsetX: 0, offsetY: 0, pitch: 0, yaw: 0, scale: 1 };
    this._frame = {
      width: 0, height: 0, originX: 0, originY: 0, left: [0, 0], right: [0, 0], spread: 0, reach: 0, brightness: 0, flare: 0,
      source: 0, room: 0, time: 0, phone: false, cardX: 0, cardY: 0, cardHalfWidth: 0, cardHalfHeight: 0,
      rays: Array.from({ length: RAY_SLOTS }, () => ({ x: 0, y: 0, half: 0, strength: 0 }))
    };
    this._shown = false;
    this._time = 0;
    this._clip = '';
    this._observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.resize()) : null;
    if (card) {
      card.hidden = true;
      this._observer?.observe(card);
    }
    beam?.setVisible(false);
  }

  resize() {
    if (!this.card || this.card.hidden) return;
    // Read only after opening, resizing or a content/font size change.
    this.width = this.card.offsetWidth || this.width;
    this.height = this.card.offsetHeight || this.height;
    const topLimit = isPhone() ? 80 : 118;
    this.centerY = Math.max(topLimit + this.height * 0.5, window.innerHeight * 0.32);
    this.card.style.left = `${window.innerWidth * 0.5}px`;
    this.card.style.top = `${this.centerY}px`;
  }

  get isOpen() {
    return this._ignition.isOpen;
  }

  open() {
    if (this._disposed || !this.card) return;
    this._ignition.setOpen(true);
    this._shown = true;
    this.card.hidden = false;
    this.card.classList.remove('is-closing');
    this.card.classList.add('is-open');
    this.resize();
    this.beam?.setVisible(true);
  }

  close() {
    if (this._disposed || !this.card) return;
    this._ignition.setOpen(false);
    this.card.classList.add('is-closing');
    this.card.classList.remove('is-open');
    if (!this._isLit()) this._hide();
  }

  isVisible() {
    return !this._disposed && (this.isOpen || this._shown);
  }

  isResting() {
    return this._disposed || (this._ignition.isSettled() && (!this.isOpen || this._motionSettled));
  }

  /** The light is still on screen: the clock has not reached 0 yet, or the room has not finished lifting. */
  _isLit() {
    return this._ignition.progress > 0 || this._ignition.room > 0;
  }

  _hide() {
    this._shown = false;
    this.card.hidden = true;
    this.card.classList.remove('is-closing');
    this.card.style.opacity = '0';
    this._setClip('');
    this.beam?.setVisible(false);
  }

  /** Writes the reveal wipe only when it changes, and clears it once the card is whole. */
  _setClip(value) {
    if (value === this._clip) return;
    this._clip = value;
    this.card.style.clipPath = value;
  }

  /** Updates compositor transforms; the animated panel is never measured here. */
  update({ delta = 0.016, pointer = { x: 0, y: 0 }, camera, source, idle = false, speedFactor = 1 } = {}) {
    if (this._disposed || !this.card || !camera || !source || !this.isVisible()) return;
    const dt = Math.max(0, Math.min(delta, 0.1));
    if (this._ownsIgnition) this._ignition.advance(dt);
    const { light, room } = this._ignition;
    this.reveal = light.card;
    // Drifting rays follow the scene's own slow-down, and freeze when it idles.
    if (!idle) this._time += dt * Math.max(0, speedFactor);

    const x = Math.max(-1, Math.min(pointer.x || 0, 1));
    const y = Math.max(-1, Math.min(pointer.y || 0, 1));
    const damping = 1 - Math.exp(-7 * dt);
    this.motion.x += (x - this.motion.x) * damping;
    this.motion.y += (y - this.motion.y) * damping;
    this._motionSettled = Math.abs(x - this.motion.x) + Math.abs(y - this.motion.y) < 0.001;
    if (this._motionSettled) this.motion.set(x, y);

    if (!this.isOpen && !this._isLit()) {
      this._hide();
      return;
    }

    this.source.copy(source).project(camera);
    const sourceX = (this.source.x + 1) * window.innerWidth * 0.5;
    const sourceY = (1 - this.source.y) * window.innerHeight * 0.5;
    const plane = this._plane;
    plane.halfWidth = this.width * 0.5;
    plane.halfHeight = this.height * 0.5;
    plane.centerX = window.innerWidth * 0.5;
    plane.centerY = this.centerY;
    plane.offsetX = this.motion.x * 7;
    plane.offsetY = -this.motion.y * 4 + (1 - this.reveal) * 14;
    plane.pitch = this.motion.y * 1.8;
    plane.yaw = this.motion.x * 3;
    plane.scale = 0.94 + this.reveal * 0.06;
    const { offsetX, offsetY, pitch, yaw, scale } = plane;

    this.card.style.opacity = String(Math.min(1, this.reveal * 1.6));
    this.card.style.transform = `translate(-50%, -50%) translate3d(${offsetX}px, ${offsetY}px, 0) perspective(1000px) rotateX(${pitch}deg) rotateY(${yaw}deg) scale(${scale})`;
    this.card.classList.toggle('is-resting', idle);
    // The plane forms from its lower edge upwards, where the beam lands; the glow gets room so the wipe does not cut it
    this._setClip(this.reveal >= 1
      ? ''
      : `inset(${(1 - this.reveal) * this.height - GLOW_BLEED}px -${GLOW_BLEED}px -${GLOW_BLEED}px -${GLOW_BLEED}px)`);

    if (this.beam) this._drawLight(light, room, sourceX, sourceY);
  }

  /** Works out the whole beam for this frame, and hands it to the pass that draws it. */
  _drawLight(light, room, originX, originY) {
    const frame = this._frame;
    const plane = this._plane;
    frame.width = window.innerWidth;
    frame.height = window.innerHeight;
    frame.originX = originX;
    frame.originY = originY;
    frame.spread = Math.max(16, Math.min(32, window.innerWidth * 0.025));
    frame.reach = light.beam;
    // The projector stutters: the whole cone follows its brightness, and flares on the flash
    frame.source = light.source;
    frame.brightness = Math.min(1.25, light.source);
    frame.flare = Math.max(0, light.source - 1);
    frame.room = room;
    frame.time = this._time;
    frame.phone = isPhone();
    frame.cardX = plane.centerX + plane.offsetX;
    frame.cardY = plane.centerY + plane.offsetY;
    frame.cardHalfWidth = plane.halfWidth * plane.scale;
    frame.cardHalfHeight = plane.halfHeight * plane.scale;
    this._projectLowerEdge(frame.left, frame.right);
    this._placeRays(frame);
    this.beam.update(frame);
  }

  /** Where the plane's lower corners land on screen: same projection as the CSS transform, without a forced layout read. */
  _projectLowerEdge(left, right) {
    const { halfWidth, halfHeight, centerX, centerY, offsetX, offsetY, pitch, yaw, scale } = this._plane;
    const rx = pitch * Math.PI / 180;
    const ry = yaw * Math.PI / 180;
    const edge = (localX, out) => {
      const px = localX * scale;
      const py = halfHeight * scale;
      const rotatedX = px * Math.cos(ry);
      const z = -px * Math.sin(ry);
      const rotatedY = py * Math.cos(rx) - z * Math.sin(rx);
      const depth = py * Math.sin(rx) + z * Math.cos(rx);
      const perspective = 1 / (1 - depth / 1000);
      out[0] = centerX + offsetX + rotatedX * perspective;
      out[1] = centerY + offsetY + rotatedY * perspective;
    };
    edge(-halfWidth, left);
    edge(halfWidth, right);
  }

  /** Where each ray lands on the card's lower edge, how wide it is and how strong: they drift and breathe. */
  _placeRays(frame) {
    const { left, right } = frame;
    const rayCount = frame.phone ? PHONE_RAY_COUNT : RAY_SLOTS;
    const shaftWidth = Math.max(8, this._plane.halfWidth * this._plane.scale * 0.1);
    frame.rays.forEach((ray, i) => {
      if (i >= rayCount) {
        ray.strength = 0;
        return;
      }
      const spot = RAY_SPOTS[i % RAY_SPOTS.length] + 0.035 * Math.sin(this._time * 0.55 + i * 1.7);
      const wobble = 0.55 + 0.45 * Math.sin(this._time * 1.15 + i * 2.3);
      ray.x = lerp(left[0], right[0], spot);
      ray.y = lerp(left[1], right[1], spot);
      ray.half = shaftWidth * (0.7 + 0.6 * wobble);
      ray.strength = frame.reach * frame.brightness * (0.35 + 0.65 * wobble) * SHAFT_OPACITY;
    });
  }

  /** Gets the beam's shaders ready ahead of the first opening. */
  prewarm(renderer) {
    if (!this._disposed) this.beam?.prewarm(renderer);
  }

  /** Draws the light over the room the renderer has just drawn. The app calls this after every frame of the room. */
  renderBeam(renderer) {
    if (this._disposed || !this.isVisible()) return;
    this.beam?.render(renderer);
  }

  dispose() {
    this._disposed = true;
    this._observer?.disconnect();
    if (this.card) this.card.hidden = true;
    this.beam?.dispose();
    this.card = null;
    this.beam = null;
  }
}

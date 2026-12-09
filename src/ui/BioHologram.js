import { Vector2, Vector3 } from 'three';
import { HologramIgnition } from './hologramIgnition.js';

/** Room for the card's glow while its reveal wipe is clipping it. */
const GLOW_BLEED = 60;

/** Where along the card's lower edge each ray lands (0 = left corner, 1 = right corner). */
const RAY_SPOTS = [0.12, 0.3, 0.5, 0.72, 0.9];

/**
 * Light has no hard edge, so a shaft is drawn as nested layers that follow a bell curve:
 * widest and faintest first, narrowest last. Each layer is only a little brighter than the
 * one around it, so the edge reads as a fade and needs no blur filter (costly on phones).
 * Returns each layer's width as a share of the widest one.
 */
const bellLayers = (count) => {
  const widths = Array.from({ length: count }, (_, i) => Math.sqrt(-2 * Math.log((i + 0.5) / count)));
  return widths.map((width) => width / widths[0]);
};

/** The opacity each of `count` stacked layers needs for the middle to reach `peak`. */
const layerOpacity = (count, peak) => 1 - Math.pow(1 - peak, 1 / count);

const SHAFT_LAYERS = 9;
const PHONE_SHAFT_LAYERS = 5;
const PHONE_RAY_COUNT = 3;
const SHAFT_PEAK = 0.85;
/** The cone is seven veils plus the volume and the core. Its widest layer is the card's width. */
const VEIL_COUNT = 7;
const CONE_REACH = bellLayers(VEIL_COUNT + 2);
const CONE_PEAK = 0.9;

const lerp = (from, to, t) => from + (to - from) * t;

/** Phones get a lighter beam, and the card sits higher. Matches the stylesheet's breakpoint. */
const PHONE_MAX_WIDTH = 768;
const isPhone = () => window.innerWidth <= PHONE_MAX_WIDTH;

/**
 * A projected DOM plane and its light cone, driven by the existing scene loop.
 * Its light comes from the same clock as the 3D room's: pass `hologramLight` to share it (then
 * whoever owns the frame loop advances it), or leave it out and this plane advances its own.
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
    this._frame = { originX: 0, originY: 0, left: [0, 0], right: [0, 0], spread: 0, reach: 0, brightness: 0, flare: 0 };
    this._shown = false;
    this._time = 0;
    this._clip = '';
    this._rayCount = null;
    this._volume = beam?.querySelector('.beam-volume');
    this._veils = beam ? Array.from(beam.querySelectorAll('.beam-veil')) : [];
    this._core = beam?.querySelector('.beam-core');
    this._rays = beam ? Array.from(beam.querySelectorAll('.beam-ray'), (ray) => Array.from(ray.querySelectorAll('path'))) : [];
    this._emitter = beam?.querySelector('.beam-emitter');
    this._streak = beam?.querySelector('.beam-streak');
    this._bloom = beam?.querySelector('.beam-bloom');
    this._vignette = beam?.querySelector('.beam-vignette');
    this._observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.resize()) : null;
    if (card) {
      card.hidden = true;
      this._observer?.observe(card);
    }
    if (beam) beam.setAttribute('hidden', '');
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
    if (this.beam) {
      this.beam.removeAttribute('hidden');
      this.beam.style.opacity = '1';
    }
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
    if (this.beam) this.beam.setAttribute('hidden', '');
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

  /** Draws the whole beam for this frame: the cone, the rays and the glows around the TV. */
  _drawLight(light, room, originX, originY) {
    const frame = this._frame;
    frame.originX = originX;
    frame.originY = originY;
    frame.spread = Math.max(16, Math.min(32, window.innerWidth * 0.025));
    frame.reach = light.beam;
    // The projector stutters: the whole cone follows its brightness, and flares on the flash
    frame.brightness = Math.min(1.25, light.source);
    frame.flare = Math.max(0, light.source - 1);
    this._projectLowerEdge(frame.left, frame.right);
    this._drawCone(frame);
    this._drawRays(frame);
    this._drawGlows(frame, light, room);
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

  /** A point on its way from the TV to where it lands on the card: how far it has got depends on how much the beam has grown. */
  _along(frame, fromX, toX, toY) {
    return `${lerp(fromX, toX, frame.reach)} ${lerp(frame.originY, toY, frame.reach)}`;
  }

  /** The cone: nested layers, widest (the card's own width) to narrowest, so its sides fade out inside the card. */
  _drawCone(frame) {
    const { originX, originY, spread, left, right } = frame;
    const middle = (left[0] + right[0]) / 2;
    const opacity = frame.brightness * layerOpacity(VEIL_COUNT + 2, CONE_PEAK);
    const layer = (path, reach) => {
      if (!path) return;
      const originSpread = spread * (0.35 + 1.65 * reach);
      const landLeft = middle + (left[0] - middle) * reach;
      const landRight = middle + (right[0] - middle) * reach;
      path.setAttribute('d', `M ${originX - originSpread} ${originY} L ${this._along(frame, originX - originSpread, landLeft, left[1])} L ${this._along(frame, originX + originSpread, landRight, right[1])} L ${originX + originSpread} ${originY} Z`);
      path.setAttribute('opacity', String(opacity));
    };
    this._veils.forEach((veil, i) => layer(veil, CONE_REACH[i]));
    layer(this._volume, CONE_REACH[VEIL_COUNT]);
    layer(this._core, CONE_REACH[VEIL_COUNT + 1]);
  }

  /** The drifting rays, each a stack of layers whose widths follow a bell curve. */
  _drawRays(frame) {
    const { originX, originY, left, right } = frame;
    const phone = isPhone();
    const rayCount = phone ? PHONE_RAY_COUNT : this._rays.length;
    const shaft = bellLayers(phone ? PHONE_SHAFT_LAYERS : SHAFT_LAYERS);
    const shaftOpacity = layerOpacity(shaft.length, SHAFT_PEAK);
    const { halfWidth, scale } = this._plane;
    const shaftWidth = Math.max(8, halfWidth * scale * 0.1);
    this._rays.forEach((layers, i) => {
      if (i >= rayCount) {
        if (this._rayCount !== rayCount) layers.forEach((layer) => layer.setAttribute('opacity', '0'));
        return;
      }
      const spot = RAY_SPOTS[i % RAY_SPOTS.length] + 0.035 * Math.sin(this._time * 0.55 + i * 1.7);
      const landX = lerp(left[0], right[0], spot);
      const landY = lerp(left[1], right[1], spot);
      const wobble = 0.55 + 0.45 * Math.sin(this._time * 1.15 + i * 2.3);
      const width = shaftWidth * (0.7 + 0.6 * wobble);
      const strength = frame.reach * frame.brightness * (0.35 + 0.65 * wobble) * shaftOpacity;
      layers.forEach((layer, k) => {
        if (k >= shaft.length) {
          layer.setAttribute('opacity', '0');
          return;
        }
        const half = width * shaft[k];
        layer.setAttribute('d', `M ${originX} ${originY} L ${this._along(frame, originX, landX - half, landY)} L ${this._along(frame, originX, landX + half, landY)} Z`);
        layer.setAttribute('opacity', String(strength));
      });
    });
    this._rayCount = rayCount;
  }

  /** The glows around the TV, and the vignette that darkens the edges of the screen as the room goes dark. */
  _drawGlows({ originX, originY, spread, flare }, light, room) {
    this._emitter?.setAttribute('cx', String(originX));
    this._emitter?.setAttribute('cy', String(originY));
    this._emitter?.setAttribute('rx', String(spread * (1 + 0.9 * flare)));
    this._emitter?.setAttribute('opacity', String(Math.min(1, light.source)));
    // A faint, soft horizontal glow, as a lens catches a bright light: only a hint, a little more on the flash
    this._streak?.setAttribute('cx', String(originX));
    this._streak?.setAttribute('cy', String(originY));
    this._streak?.setAttribute('rx', String(window.innerWidth * (0.08 + 0.06 * Math.min(1, flare))));
    this._streak?.setAttribute('ry', String(14 + 16 * Math.min(1, flare)));
    this._streak?.setAttribute('opacity', String(Math.min(1, light.source) * (0.1 + 0.2 * Math.min(1, flare))));
    // The air around the TV lights up with the flash
    const bloomRadius = Math.max(260, window.innerWidth * 0.26);
    this._bloom?.setAttribute('cx', String(originX));
    this._bloom?.setAttribute('cy', String(originY));
    this._bloom?.setAttribute('rx', String(bloomRadius));
    this._bloom?.setAttribute('ry', String(bloomRadius * 0.72));
    this._bloom?.setAttribute('opacity', String(Math.min(1, light.source * 0.55) * room));
    this._vignette?.setAttribute('opacity', String(room));
  }

  dispose() {
    this._disposed = true;
    this._observer?.disconnect();
    if (this.card) this.card.hidden = true;
    if (this.beam) this.beam.setAttribute('hidden', '');
    this.card = null;
    this.beam = null;
    this._volume = null;
    this._veils = [];
    this._core = null;
    this._rays = [];
    this._emitter = null;
    this._streak = null;
    this._bloom = null;
    this._vignette = null;
  }
}

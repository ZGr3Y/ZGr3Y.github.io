import { Vector2, Vector3 } from 'three';
import { HologramIgnition, sampleIgnition } from './hologramIgnition.js';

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
const SHAFT_PEAK = 0.85;
/** The cone is seven veils plus the volume and the core. Its widest layer is the card's width. */
const VEIL_COUNT = 7;
const CONE_REACH = bellLayers(VEIL_COUNT + 2);
const CONE_PEAK = 0.9;

const lerp = (from, to, t) => from + (to - from) * t;

/** A projected DOM plane and its light cone, driven by the existing scene loop. */
export class BioHologram {
  constructor({ card, beam = null } = {}) {
    this.card = card;
    this.beam = beam;
    this.isOpen = false;
    this.reveal = 0;
    this.motion = new Vector2();
    this.source = new Vector3();
    this.width = 900;
    this.height = 420;
    this._disposed = false;
    this._ignition = new HologramIgnition();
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
    const topLimit = window.innerWidth < 769 ? 80 : 118;
    this.centerY = Math.max(topLimit + this.height * 0.5, window.innerHeight * 0.32);
    this.card.style.left = `${window.innerWidth * 0.5}px`;
    this.card.style.top = `${this.centerY}px`;
  }

  open() {
    if (this._disposed || !this.card) return;
    this.isOpen = true;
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
    this.isOpen = false;
    this.card.classList.add('is-closing');
    this.card.classList.remove('is-open');
    if (this._ignition.progress === 0) this._hide();
  }

  isVisible() {
    return !this._disposed && (this.isOpen || this._ignition.progress > 0);
  }

  isResting() {
    return this._disposed || (!this.isOpen && this._ignition.progress === 0) ||
      (this.isOpen && this._ignition.progress === 1 && this._motionSettled);
  }

  _hide() {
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
    const light = sampleIgnition(this._ignition.step(dt, this.isOpen));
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

    if (this._ignition.progress === 0) {
      this._hide();
      return;
    }

    this.source.copy(source).project(camera);
    const sourceX = (this.source.x + 1) * window.innerWidth * 0.5;
    const sourceY = (1 - this.source.y) * window.innerHeight * 0.5;
    const halfWidth = this.width * 0.5;
    const halfHeight = this.height * 0.5;
    const centerX = window.innerWidth * 0.5;
    const centerY = this.centerY;
    const offsetX = this.motion.x * 7;
    const offsetY = -this.motion.y * 4 + (1 - this.reveal) * 14;
    const pitch = this.motion.y * 1.8;
    const yaw = this.motion.x * 3;
    const scale = 0.94 + this.reveal * 0.06;

    this.card.style.opacity = String(Math.min(1, this.reveal * 1.6));
    this.card.style.transform = `translate(-50%, -50%) translate3d(${offsetX}px, ${offsetY}px, 0) perspective(1000px) rotateX(${pitch}deg) rotateY(${yaw}deg) scale(${scale})`;
    this.card.classList.toggle('is-resting', idle);
    // The plane forms from its lower edge upwards, where the beam lands; the glow gets room so the wipe does not cut it
    this._setClip(this.reveal >= 1
      ? ''
      : `inset(${(1 - this.reveal) * this.height - GLOW_BLEED}px -${GLOW_BLEED}px -${GLOW_BLEED}px -${GLOW_BLEED}px)`);

    if (this.beam) this._drawLight({ light, sourceX, sourceY, halfWidth, halfHeight, centerX, centerY, offsetX, offsetY, pitch, yaw, scale });
  }

  /** Same plane projection as the CSS transform, without a forced layout read. */
  _drawLight({ light, sourceX, sourceY, halfWidth, halfHeight, centerX, centerY, offsetX, offsetY, pitch, yaw, scale }) {
    const rx = pitch * Math.PI / 180;
    const ry = yaw * Math.PI / 180;
    const edge = (localX) => {
      const px = localX * scale;
      const py = halfHeight * scale;
      const rotatedX = px * Math.cos(ry);
      const z = -px * Math.sin(ry);
      const rotatedY = py * Math.cos(rx) - z * Math.sin(rx);
      const depth = py * Math.sin(rx) + z * Math.cos(rx);
      const perspective = 1 / (1 - depth / 1000);
      return [centerX + offsetX + rotatedX * perspective, centerY + offsetY + rotatedY * perspective];
    };
    const left = edge(-halfWidth);
    const right = edge(halfWidth);
    const spread = Math.max(16, Math.min(32, window.innerWidth * 0.025));
    const grow = light.beam;
    // The projector stutters: the whole cone follows its brightness, and flares on the flash
    const lum = Math.min(1.25, light.source);
    const flare = Math.max(0, light.source - 1);
    const tip = (fromX, toX, toY) => `${lerp(fromX, toX, grow)} ${lerp(sourceY, toY, grow)}`;

    const middle = (left[0] + right[0]) / 2;
    const coneOpacity = lum * layerOpacity(VEIL_COUNT + 2, CONE_PEAK);
    const cone = (path, reach) => {
      if (!path) return;
      const sourceSpread = spread * (0.35 + 1.65 * reach);
      const landLeft = middle + (left[0] - middle) * reach;
      const landRight = middle + (right[0] - middle) * reach;
      path.setAttribute('d', `M ${sourceX - sourceSpread} ${sourceY} L ${tip(sourceX - sourceSpread, landLeft, left[1])} L ${tip(sourceX + sourceSpread, landRight, right[1])} L ${sourceX + sourceSpread} ${sourceY} Z`);
      path.setAttribute('opacity', String(coneOpacity));
    };
    this._veils.forEach((veil, i) => cone(veil, CONE_REACH[i]));
    cone(this._volume, CONE_REACH[VEIL_COUNT]);
    cone(this._core, CONE_REACH[VEIL_COUNT + 1]);

    const phone = window.innerWidth < 769;
    const rayCount = phone ? 3 : this._rays.length;
    const shaft = bellLayers(phone ? PHONE_SHAFT_LAYERS : SHAFT_LAYERS);
    const shaftOpacity = layerOpacity(shaft.length, SHAFT_PEAK);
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
      const strength = grow * lum * (0.35 + 0.65 * wobble) * shaftOpacity;
      layers.forEach((layer, k) => {
        if (k >= shaft.length) {
          layer.setAttribute('opacity', '0');
          return;
        }
        const half = width * shaft[k];
        layer.setAttribute('d', `M ${sourceX} ${sourceY} L ${tip(sourceX, landX - half, landY)} L ${tip(sourceX, landX + half, landY)} Z`);
        layer.setAttribute('opacity', String(strength));
      });
    });
    this._rayCount = rayCount;

    this._emitter?.setAttribute('cx', String(sourceX));
    this._emitter?.setAttribute('cy', String(sourceY));
    this._emitter?.setAttribute('rx', String(spread * (1 + 0.9 * flare)));
    this._emitter?.setAttribute('opacity', String(Math.min(1, light.source)));
    // A faint, soft horizontal glow, as a lens catches a bright light: only a hint, a little more on the flash
    this._streak?.setAttribute('cx', String(sourceX));
    this._streak?.setAttribute('cy', String(sourceY));
    this._streak?.setAttribute('rx', String(window.innerWidth * (0.08 + 0.06 * Math.min(1, flare))));
    this._streak?.setAttribute('ry', String(14 + 16 * Math.min(1, flare)));
    this._streak?.setAttribute('opacity', String(Math.min(1, light.source) * (0.1 + 0.2 * Math.min(1, flare))));
    // The air around the TV lights up with the flash
    const bloomRadius = Math.max(260, window.innerWidth * 0.26);
    this._bloom?.setAttribute('cx', String(sourceX));
    this._bloom?.setAttribute('cy', String(sourceY));
    this._bloom?.setAttribute('rx', String(bloomRadius));
    this._bloom?.setAttribute('ry', String(bloomRadius * 0.72));
    this._bloom?.setAttribute('opacity', String(Math.min(1, light.source * 0.55) * light.dim));
    this._vignette?.setAttribute('opacity', String(light.dim));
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

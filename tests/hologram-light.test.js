import { describe, it, expect, vi, afterEach } from 'vitest';
import * as THREE from 'three';
import { GatewayAct } from '../src/acts/GatewayAct.js';
import { BioHologram } from '../src/ui/BioHologram.js';

const FRAME = 0.016;

describe('GatewayAct: the light the TV throws while the Bio Hologram is open', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Runs the act for `seconds` at 60 fps with the idle speed at 0, as when the scene is at rest. */
  const run = (act, seconds) => {
    for (let t = 0; t < seconds; t += FRAME) act.update({ progress: 0.2, delta: FRAME, speedFactor: 0 });
  };
  const makeAct = () => new GatewayAct({
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(45, 1, 0.1, 100)
  });
  const lightState = (act) => ({
    key: act.keyLight.intensity,
    hemi: act.hemiLight.intensity,
    fill: act.fillLight.intensity,
    rim: act.rimLight.intensity,
    rimColor: act.rimLight.color.getHex(),
    tv: act.tvLight.intensity,
    projector: act.hologramLight.intensity,
    background: act.scene.background.getHex(),
    environment: act.scene.environmentIntensity
  });

  it('flashes the projector above its steady light, then settles on it', () => {
    const act = makeAct();
    run(act, 0.05);
    act.setBioHologramOpen(true);
    let peak = 0;
    for (let t = 0; t < 1.5; t += FRAME) {
      act.update({ progress: 0.2, delta: FRAME, speedFactor: 0 });
      peak = Math.max(peak, act.hologramLight.intensity);
    }
    expect(act.hologramLight.intensity).toBeCloseTo(3.2, 5);
    expect(peak).toBeGreaterThan(3.2 * 1.5);
    act.dispose();
  });

  it('gives every light back exactly as it was once the hologram is closed', () => {
    const act = makeAct();
    run(act, 0.05);
    const closed = lightState(act);

    act.setBioHologramOpen(true);
    run(act, 2);
    expect(lightState(act)).not.toEqual(closed);
    act.setBioHologramOpen(false);
    run(act, 2);

    const back = lightState(act);
    for (const key of Object.keys(closed)) expect(back[key], key).toBeCloseTo(closed[key], 6);
    act.dispose();
  });

  it('brings the room lights back gently on close, not in a snap', () => {
    const act = makeAct();
    run(act, 0.05);
    const closedKey = act.keyLight.intensity;
    act.setBioHologramOpen(true);
    run(act, 2);

    act.setBioHologramOpen(false);
    run(act, 0.08);
    expect(act.keyLight.intensity).toBeLessThan(closedKey * 0.5);
    run(act, 0.5);
    expect(act.keyLight.intensity).toBeLessThan(closedKey);
    act.dispose();
  });

  it('lets the render loop sleep only once the light has settled, in both directions', () => {
    const act = makeAct();
    run(act, 4); // the camera first has to travel from its start to the room
    expect(act.isResting()).toBe(true);

    act.setBioHologramOpen(true);
    run(act, 0.2);
    expect(act.isResting()).toBe(false);
    run(act, 2);
    expect(act.isResting()).toBe(true);

    act.setBioHologramOpen(false);
    run(act, 0.2);
    expect(act.isResting()).toBe(false);
    run(act, 2);
    expect(act.isResting()).toBe(true);
    act.dispose();
  });

  describe('the pool of light on the floor', () => {
    const withCanvas = () => {
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
        createRadialGradient: () => ({ addColorStop: () => {} }),
        fillRect: () => {}
      });
    };

    it('shows only while the hologram is open, and is gone from the scene on dispose', () => {
      withCanvas();
      const act = makeAct();
      const pool = act.lightPool;
      expect(pool).toBeTruthy();
      expect(act.scene.children).toContain(pool);
      run(act, 0.05);
      expect(pool.visible).toBe(false);

      act.setBioHologramOpen(true);
      run(act, 2);
      expect(pool.visible).toBe(true);
      expect(pool.material.opacity).toBeGreaterThan(0.3);

      act.setBioHologramOpen(false);
      run(act, 2);
      expect(pool.visible).toBe(false);
      expect(pool.material.opacity).toBe(0);

      const scene = act.scene;
      const disposed = [
        vi.spyOn(pool.geometry, 'dispose'),
        vi.spyOn(pool.material, 'dispose'),
        vi.spyOn(pool.material.map, 'dispose')
      ];
      act.dispose();
      expect(scene.children).not.toContain(pool);
      expect(act.lightPool).toBeNull();
      for (const spy of disposed) expect(spy).toHaveBeenCalled();
    });

    it('is simply absent where there is no 2D canvas to paint its gradient', () => {
      const act = makeAct();
      expect(act.lightPool).toBeNull();
      act.setBioHologramOpen(true);
      expect(() => run(act, 1)).not.toThrow();
      act.dispose();
    });
  });
});

describe('BioHologram: the beam and the card it projects', () => {
  const RAYS = 5;
  let hologram;
  let card;
  let beam;
  const camera = new THREE.PerspectiveCamera(45, 1.6, 0.1, 100);
  camera.position.set(0, 0, 5);
  camera.updateMatrixWorld(true);
  const source = new THREE.Vector3(0, -1, 0);

  afterEach(() => {
    hologram?.dispose();
    hologram = null;
    document.body.innerHTML = '';
  });

  const mount = () => {
    document.body.innerHTML = `
      <section class="gateway-card"></section>
      <svg class="hologram-beam-svg">
        <rect class="beam-vignette" /><ellipse class="beam-bloom" />
        ${'<path class="beam-veil" />'.repeat(7)}
        <path class="beam-volume" /><path class="beam-core" />
        ${('<g class="beam-ray">' + '<path />'.repeat(9) + '</g>').repeat(RAYS)}
        <ellipse class="beam-emitter" /><ellipse class="beam-streak" />
      </svg>`;
    card = document.querySelector('.gateway-card');
    beam = document.querySelector('.hologram-beam-svg');
    hologram = new BioHologram({ card, beam });
  };
  const run = (seconds, extra = {}) => {
    for (let t = 0; t < seconds; t += FRAME) hologram.update({ delta: FRAME, camera, source, ...extra });
  };
  const rays = () => Array.from(beam.querySelectorAll('.beam-ray'), (ray) => Array.from(ray.querySelectorAll('path'), (layer) => layer.getAttribute('d')));

  it('lights the beam before the card appears, and ends with the whole card and no clipping', () => {
    mount();
    hologram.open();
    run(0.45);
    expect(card.style.opacity).toBe('0');
    expect(beam.querySelector('.beam-volume').getAttribute('d')).toMatch(/^M [\d. -]+ L /);
    expect(beam.querySelector('.beam-volume').getAttribute('d')).not.toMatch(/NaN|Infinity/);

    run(1);
    expect(card.style.opacity).toBe('1');
    expect(card.style.clipPath).toBe('');
  });

  it('fades every ray and the cone out at their edges instead of cutting them, all inside the card', () => {
    mount();
    hologram.open();
    run(1.5);
    // "M x y L a b L c d Z": the tip of the triangle is the pair (a, b) to (c, d)
    const tipSpan = (path) => {
      const [, , tipLeft, , tipRight] = path.getAttribute('d').replace(/[MLZ]/g, '').trim().split(/\s+/).map(Number);
      return { left: tipLeft, right: tipRight, width: tipRight - tipLeft };
    };
    const cone = [...beam.querySelectorAll('.beam-veil'), beam.querySelector('.beam-volume'), beam.querySelector('.beam-core')];
    const coneWidths = cone.map((layer) => tipSpan(layer).width);
    expect(coneWidths).toEqual([...coneWidths].sort((a, b) => b - a));
    expect(new Set(cone.map((layer) => layer.getAttribute('opacity'))).size).toBe(1);
    const widest = tipSpan(cone[0]);

    for (const ray of beam.querySelectorAll('.beam-ray')) {
      const layers = Array.from(ray.querySelectorAll('path'));
      const spans = layers.map(tipSpan);
      expect(layers).toHaveLength(9);
      expect(spans.map((span) => span.width)).toEqual([...spans.map((span) => span.width)].sort((a, b) => b - a));
      expect(new Set(layers.map((layer) => layer.getAttribute('opacity'))).size).toBe(1);
      expect(Number(layers[0].getAttribute('opacity'))).toBeGreaterThan(0);
      expect(spans[0].left).toBeGreaterThanOrEqual(widest.left);
      expect(spans[0].right).toBeLessThanOrEqual(widest.right);
    }
  });

  it('forms the card from its lower edge upwards, leaving room for its glow', () => {
    mount();
    hologram.open();
    run(0.7);
    expect(card.style.clipPath).toMatch(/^inset\(-?[\d.]+px -60px -60px -60px\)$/);
  });

  it('rests only when the plane is open and still, or closed and hidden', () => {
    mount();
    expect(hologram.isResting()).toBe(true);
    hologram.open();
    run(0.3);
    expect(hologram.isResting()).toBe(false);
    run(1.5);
    expect(hologram.isResting()).toBe(true);

    hologram.close();
    run(0.2);
    expect(hologram.isResting()).toBe(false);
    run(0.6);
    expect(hologram.isResting()).toBe(true);
    expect(card.hidden).toBe(true);
    expect(beam.hasAttribute('hidden')).toBe(true);
    expect(card.style.clipPath).toBe('');
  });

  it('keeps the rays drifting while the scene is active, and freezes them when it idles', () => {
    mount();
    hologram.open();
    run(1.5);
    const before = rays();
    run(0.5, { speedFactor: 1 });
    expect(rays()).not.toEqual(before);

    run(0.2, { idle: true, speedFactor: 0 });
    const frozen = rays();
    run(0.5, { idle: true, speedFactor: 0 });
    expect(rays()).toEqual(frozen);
  });

  it('shows fewer rays on a phone', () => {
    const width = window.innerWidth;
    window.innerWidth = 390;
    try {
      mount();
      hologram.open();
      run(1.5);
      const opacities = Array.from(beam.querySelectorAll('.beam-ray'), (ray) => Number(ray.querySelector('path').getAttribute('opacity')));
      expect(opacities.filter((opacity) => opacity > 0)).toHaveLength(3);
    } finally {
      window.innerWidth = width;
    }
  });

  it('lets go of everything on dispose', () => {
    mount();
    hologram.open();
    run(0.5);
    hologram.dispose();
    expect(hologram.isResting()).toBe(true);
    expect(hologram.isVisible()).toBe(false);
    expect(() => hologram.update({ camera, source })).not.toThrow();
    expect(card.hidden).toBe(true);
    hologram = null;
  });
});

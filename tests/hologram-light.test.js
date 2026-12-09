import { describe, it, expect, vi, afterEach } from 'vitest';
import * as THREE from 'three';
import { GatewayAct } from '../src/acts/GatewayAct.js';
import { BioHologram } from '../src/ui/BioHologram.js';
import { HologramIgnition, IGNITION_SECONDS } from '../src/ui/hologramIgnition.js';
import { HologramBeamPass, RAY_SLOTS } from '../src/ui/hologramBeamPass.js';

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
    environment: act.scene.environmentIntensity,
    fogNear: act.scene.fog.near,
    fogFar: act.scene.fog.far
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

  it('turns the back rim deep indigo while the hologram is open, and white again after', () => {
    const act = makeAct();
    run(act, 0.05);
    const closed = act.rimLight.color.clone();
    expect(closed.b).toBeLessThan(closed.r * 1.5);

    act.setBioHologramOpen(true);
    run(act, 2);
    const open = act.rimLight.color;
    expect(open.b).toBeGreaterThan(open.r * 2);
    expect(open.b).toBeGreaterThan(open.g * 2);
    act.dispose();
  });

  it('thickens the haze while the hologram is open, and clears it exactly on close', () => {
    const act = makeAct();
    run(act, 0.05);
    const clear = { near: act.scene.fog.near, far: act.scene.fog.far };

    act.setBioHologramOpen(true);
    run(act, 2);
    expect(act.scene.fog.far).toBeLessThan(clear.far * 0.25);
    expect(act.scene.fog.near).toBeLessThan(clear.near * 0.25);
    expect(act.scene.fog.near).toBeLessThan(act.scene.fog.far);

    act.setBioHologramOpen(false);
    run(act, 2);
    expect(act.scene.fog.near).toBeCloseTo(clear.near, 6);
    expect(act.scene.fog.far).toBeCloseTo(clear.far, 6);
    act.dispose();
  });

  describe('the projector breathing', () => {
    const settle = (act) => {
      act.setBioHologramOpen(true);
      run(act, 2);
    };
    /** The projector's intensity over a few seconds, with the scene running at `speedFactor`. */
    const sample = (act, speedFactor) => {
      const values = [];
      for (let t = 0; t < 3; t += FRAME) {
        act.update({ progress: 0.2, delta: FRAME, speedFactor });
        values.push(act.hologramLight.intensity);
      }
      return values;
    };

    it('stays within about 3% of its steady light while the scene is active', () => {
      const act = makeAct();
      settle(act);
      const values = sample(act, 1);
      const spread = Math.max(...values) - Math.min(...values);
      expect(spread).toBeGreaterThan(3.2 * 0.03);
      expect(Math.max(...values)).toBeLessThan(3.2 * 1.035);
      expect(Math.min(...values)).toBeGreaterThan(3.2 * 0.965);
      act.dispose();
    });

    it('stops when the scene idles', () => {
      const act = makeAct();
      settle(act);
      sample(act, 1);
      const values = sample(act, 0);
      expect(new Set(values).size).toBe(1);
      act.dispose();
    });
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

  describe('one clock for the room and the beam', () => {
    const FRAMES = 40;
    const camera = new THREE.PerspectiveCamera(45, 1.6, 0.1, 100);
    camera.position.set(0, 0, 5);
    camera.updateMatrixWorld(true);
    let hologram;

    afterEach(() => {
      hologram?.dispose();
      hologram = null;
      document.body.innerHTML = '';
    });

    const build = () => {
      document.body.innerHTML = '<section class="gateway-card"></section>';
      const light = new HologramIgnition();
      const act = new GatewayAct({
        scene: new THREE.Scene(),
        camera: new THREE.PerspectiveCamera(45, 1, 0.1, 100),
        hologramLight: light
      });
      hologram = new BioHologram({
        card: document.querySelector('.gateway-card'),
        beam: new HologramBeamPass(),
        hologramLight: light
      });
      return { light, act };
    };
    const frame = (light, act) => {
      light.advance(FRAME);
      act.update({ progress: 0.2, delta: FRAME, speedFactor: 0 });
      hologram.update({ delta: FRAME, camera, source: new THREE.Vector3(0, -1, 0) });
    };

    it('opens and closes both from the one light, and only the frame loop advances it', () => {
      const { light, act } = build();
      act.setBioHologramOpen(true);
      hologram.open();
      expect(light.isOpen).toBe(true);

      for (let i = 0; i < FRAMES; i++) frame(light, act);
      // The clock moved once per frame, not once per reader
      expect(light.progress).toBeCloseTo((FRAMES * FRAME) / IGNITION_SECONDS, 5);

      // The room and the beam show the same moment of the same light
      expect(hologram.beam.uniforms.uRoom.value).toBe(light.room);
      expect(act.isHologramOpen).toBe(true);
      expect(act.hologramLight.intensity).toBeGreaterThan(0);

      act.setBioHologramOpen(false);
      hologram.close();
      expect(light.isOpen).toBe(false);
      act.dispose();
    });

    it('keeps the beam on screen until the room has finished lifting, so nothing pops off', () => {
      const { light, act } = build();
      act.setBioHologramOpen(true);
      hologram.open();
      for (let i = 0; i < 80; i++) frame(light, act);
      expect(light.isSettled()).toBe(true);

      act.setBioHologramOpen(false);
      hologram.close();
      let framesAtZero = 0;
      for (let i = 0; i < 200 && hologram.isVisible(); i++) {
        frame(light, act);
        if (light.progress === 0 && hologram.isVisible()) {
          framesAtZero += 1;
          expect(hologram.beam.isVisible).toBe(true);
        }
      }
      // The clock reached 0 while the room was still easing back, and the beam stayed for it
      expect(framesAtZero).toBeGreaterThan(3);
      expect(hologram.isVisible()).toBe(false);
      expect(document.querySelector('.gateway-card').hidden).toBe(true);
      expect(hologram.beam.isVisible).toBe(false);
      expect(hologram.isResting()).toBe(true);
      act.dispose();
    });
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
    document.body.innerHTML = '<section class="gateway-card"></section>';
    card = document.querySelector('.gateway-card');
    beam = new HologramBeamPass();
    hologram = new BioHologram({ card, beam });
  };
  const run = (seconds, extra = {}) => {
    for (let t = 0; t < seconds; t += FRAME) hologram.update({ delta: FRAME, camera, source, ...extra });
  };
  const rays = () => beam.uniforms.uRays.value.map((ray) => ray.toArray());
  const everyNumber = () => {
    const { uniforms } = beam;
    return Object.values(uniforms).flatMap(({ value }) => {
      if (typeof value === 'number') return [value];
      if (Array.isArray(value)) return value.flatMap((v) => v.toArray());
      return value.toArray();
    });
  };

  it('lights the beam before the card appears, and ends with the whole card and no clipping', () => {
    mount();
    hologram.open();
    expect(beam.isVisible).toBe(true);
    run(0.45);
    expect(card.style.opacity).toBe('0');
    expect(beam.uniforms.uReach.value).toBeGreaterThan(0);
    expect(everyNumber().every(Number.isFinite)).toBe(true);

    run(1);
    expect(card.style.opacity).toBe('1');
    expect(card.style.clipPath).toBe('');
    expect(beam.uniforms.uReach.value).toBe(1);
  });

  it('lands every ray inside the card, on its lower edge', () => {
    mount();
    hologram.open();
    run(1.5);
    const { uEdgeLeft, uEdgeRight } = beam.uniforms;
    expect(uEdgeRight.value.x).toBeGreaterThan(uEdgeLeft.value.x);
    const lit = rays().filter(([, , , strength]) => strength > 0);
    expect(lit).toHaveLength(RAY_SLOTS);
    for (const [x, y, half, strength] of lit) {
      expect(x).toBeGreaterThan(uEdgeLeft.value.x);
      expect(x).toBeLessThan(uEdgeRight.value.x);
      expect(Math.abs(y - uEdgeLeft.value.y)).toBeLessThan(4);
      expect(half).toBeGreaterThan(0);
      expect(strength).toBeGreaterThan(0);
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
    run(1.5);
    expect(hologram.isResting()).toBe(true);
    expect(card.hidden).toBe(true);
    expect(beam.isVisible).toBe(false);
    expect(card.style.clipPath).toBe('');
  });

  it('keeps the rays and the dust drifting while the scene is active, and freezes them when it idles', () => {
    mount();
    hologram.open();
    run(1.5);
    const before = rays();
    const timeBefore = beam.uniforms.uTime.value;
    run(0.5, { speedFactor: 1 });
    expect(rays()).not.toEqual(before);
    expect(beam.uniforms.uTime.value).toBeGreaterThan(timeBefore);

    run(0.2, { idle: true, speedFactor: 0 });
    const frozen = rays();
    const timeFrozen = beam.uniforms.uTime.value;
    run(0.5, { idle: true, speedFactor: 0 });
    expect(rays()).toEqual(frozen);
    expect(beam.uniforms.uTime.value).toBe(timeFrozen);
  });

  it('shows fewer rays and less dust on a phone', () => {
    const width = window.innerWidth;
    window.innerWidth = 390;
    try {
      mount();
      hologram.open();
      run(1.5);
      expect(rays().filter(([, , , strength]) => strength > 0)).toHaveLength(3);
      expect(beam._dustGeometry.drawRange.count).toBe(beam.phoneDustCount);
    } finally {
      window.innerWidth = width;
    }
    run(0.1);
    expect(rays().filter(([, , , strength]) => strength > 0)).toHaveLength(RAY_SLOTS);
    expect(beam._dustGeometry.drawRange.count).toBe(beam.dustCount);
  });

  it('draws the beam only while the plane is on screen', () => {
    mount();
    const renderer = { getPixelRatio: () => 2, autoClear: true, render: vi.fn() };
    hologram.renderBeam(renderer);
    expect(renderer.render).not.toHaveBeenCalled();

    hologram.open();
    run(0.2);
    hologram.renderBeam(renderer);
    expect(renderer.render).toHaveBeenCalledTimes(1);
    expect(beam.uniforms.uPixelRatio.value).toBe(2);
  });

  it('compiles the beam ahead of the first opening, and not after dispose', () => {
    mount();
    const renderer = { compile: vi.fn() };
    hologram.prewarm(renderer);
    expect(renderer.compile).toHaveBeenCalledWith(beam.scene, beam.camera);
    hologram.dispose();
    hologram.prewarm(renderer);
    expect(renderer.compile).toHaveBeenCalledTimes(1);
    hologram = null;
  });

  it('lets go of everything on dispose, the beam included', () => {
    mount();
    hologram.open();
    run(0.5);
    const disposed = [
      vi.spyOn(beam._lightGeometry, 'dispose'),
      vi.spyOn(beam._lightMaterial, 'dispose'),
      vi.spyOn(beam._dustGeometry, 'dispose'),
      vi.spyOn(beam._dustMaterial, 'dispose')
    ];
    hologram.dispose();
    for (const spy of disposed) expect(spy).toHaveBeenCalledTimes(1);
    expect(hologram.isResting()).toBe(true);
    expect(hologram.isVisible()).toBe(false);
    expect(() => hologram.update({ camera, source })).not.toThrow();
    expect(() => hologram.renderBeam({ render: vi.fn(), getPixelRatio: () => 1 })).not.toThrow();
    expect(card.hidden).toBe(true);
    expect(beam.isVisible).toBe(false);
    hologram = null;
  });
});

describe('HologramBeamPass: the one pass that draws the light', () => {
  const frameFor = (overrides = {}) => ({
    width: 1440, height: 900, originX: 745, originY: 683, left: [270, 546], right: [1170, 546],
    spread: 32, reach: 1, brightness: 1, flare: 0, source: 1, room: 1, time: 3, phone: false,
    cardX: 720, cardY: 332, cardHalfWidth: 450, cardHalfHeight: 214,
    rays: [{ x: 400, y: 546, half: 50, strength: 0.2 }],
    ...overrides
  });

  it('is hidden until shown, and draws over the room without clearing it, then puts the renderer back', () => {
    const pass = new HologramBeamPass();
    const seen = [];
    const renderer = { autoClear: true, getPixelRatio: () => 1.5, render: vi.fn(() => seen.push(renderer.autoClear)) };
    pass.render(renderer);
    expect(renderer.render).not.toHaveBeenCalled();

    pass.setVisible(true);
    pass.render(renderer);
    expect(renderer.render).toHaveBeenCalledWith(pass.scene, pass.camera);
    expect(seen).toEqual([false]);
    expect(renderer.autoClear).toBe(true);
    pass.dispose();
  });

  it('turns an unused ray slot off, and fills what the frame gives', () => {
    const pass = new HologramBeamPass();
    pass.update(frameFor());
    const [first, ...others] = pass.uniforms.uRays.value;
    expect(first.toArray()).toEqual([400, 546, 50, expect.closeTo(0.2, 5)]);
    expect(others).toHaveLength(RAY_SLOTS - 1);
    for (const slot of others) expect(slot.w).toBe(0);
    expect(pass.uniforms.uSource.value).toBe(1);
    pass.dispose();
  });

  it('never lets the projector flash push the glow in the air past 1, and keeps the flash apart', () => {
    const pass = new HologramBeamPass();
    pass.update(frameFor({ source: 2.2, brightness: 1.25, flare: 1.2 }));
    expect(pass.uniforms.uSource.value).toBe(1);
    expect(pass.uniforms.uBloom.value).toBe(1);
    expect(pass.uniforms.uFlare.value).toBe(1.2);
    pass.dispose();
  });

  it('is built without a GPU, releases its geometry and materials once, and ignores everything after', () => {
    const pass = new HologramBeamPass();
    const geometry = vi.spyOn(pass._lightGeometry, 'dispose');
    pass.setVisible(true);
    pass.dispose();
    pass.dispose();
    expect(geometry).toHaveBeenCalledTimes(1);
    expect(pass.scene.children).toHaveLength(0);
    expect(pass.isVisible).toBe(false);
    const renderer = { render: vi.fn(), getPixelRatio: () => 1 };
    expect(() => pass.update(frameFor())).not.toThrow();
    pass.render(renderer);
    expect(renderer.render).not.toHaveBeenCalled();
  });

  it('puts the dust in the same place on every visit', () => {
    const a = new HologramBeamPass().scene.children[1].geometry.getAttribute('aSeed').array;
    const b = new HologramBeamPass().scene.children[1].geometry.getAttribute('aSeed').array;
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(Array.from(a).every((n) => n >= -0.9 && n <= 1)).toBe(true);
  });
});

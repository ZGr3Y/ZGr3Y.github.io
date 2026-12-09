import {
  BufferAttribute,
  BufferGeometry,
  Camera,
  Mesh,
  NormalBlending,
  Points,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector4
} from 'three';

/**
 * The light of the Bio Hologram, drawn in one pass over the 3D room: the room going dark, the air
 * around the TV, a halo on the wall, the cone, the drifting rays, the glow at the TV and a few
 * specks of dust floating in the beam.
 *
 * It used to be about 54 stacked, nearly transparent SVG paths. Each one was rounded to 8 bits
 * on its own, so the steps piled up into horizontal bands, and the fade at the sides had a visible
 * edge for every path. Here every fade is computed per pixel, and a faint dither breaks up what is
 * left of the 8-bit rounding.
 *
 * Everything is in CSS pixels, y down, like the DOM card the beam lands on. `BioHologram` works
 * out where things are on screen; this module only draws them.
 */

/** How many rays the shader can draw at once. Fewer are lit on phones. */
export const RAY_SLOTS = 5;
const DUST_COUNT = 64;
const PHONE_DUST_COUNT = 26;

/** How many faint layers the old beam stacked. The shader reproduces the strength of the stack, not the layers. */
const CONE_LAYERS = 9;
const RAY_LAYERS = 9;
/** The cone's strength at its centre, close to the TV, as a share of full white. */
const CONE_PEAK = 0.9;
/**
 * The bell the old layers followed, across a beam: its edge sits this many standard deviations from
 * the middle. The bigger it is, the narrower and softer the beam.
 */
const BELL_WIDTH = 2.4;

/** The opacity each of `count` stacked layers needs for the middle to reach `peak`. */
export const layerOpacity = (count, peak) => 1 - Math.pow(1 - peak, 1 / count);

const CONE_LAYER_OPACITY = layerOpacity(CONE_LAYERS, CONE_PEAK);

const FULLSCREEN_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const LIGHT_FRAGMENT = /* glsl */ `
  uniform vec2 uResolution;
  uniform vec2 uOrigin;
  uniform vec2 uEdgeLeft;
  uniform vec2 uEdgeRight;
  uniform vec4 uCard;
  uniform vec4 uRays[RAY_COUNT];
  uniform float uSpread;
  uniform float uReach;
  uniform float uConeOpacity;
  uniform float uSource;
  uniform float uFlare;
  uniform float uBloom;
  uniform float uBloomRadius;
  uniform float uHalo;
  uniform float uRoom;
  varying vec2 vUv;

  const float CONE_LAYERS = ${CONE_LAYERS.toFixed(1)};
  const float RAY_LAYERS = ${RAY_LAYERS.toFixed(1)};
  const float BELL_WIDTH = ${BELL_WIDTH.toFixed(1)};

  // Puts a light of the given colour and strength over what is already there (premultiplied alpha).
  void over(inout vec4 dst, vec3 color, float alpha) {
    dst.rgb = color * alpha + dst.rgb * (1.0 - alpha);
    dst.a = alpha + dst.a * (1.0 - alpha);
  }

  // Distance from the centre of an ellipse, 1 at its edge.
  float ellipse(vec2 p, vec2 centre, vec2 radius) {
    return length((p - centre) / radius);
  }

  // A glow that is 1 in the middle and reaches 0 at the edge with no kink: a sphere of light.
  float glow(float d, float power) {
    return pow(1.0 - smoothstep(0.0, 1.0, min(d, 1.0)), power);
  }

  // What a pile of faint layers adds up to: each layer has opacity 'a', and the number of layers
  // covering a point falls off as a bell from the middle of the beam ('side' is 0 there, 1 at the edge).
  float bell(float a, float layers, float side) {
    float x = side * BELL_WIDTH;
    float count = layers * exp(-0.5 * x * x) * (1.0 - smoothstep(0.7, 1.0, abs(side)));
    return 1.0 - pow(1.0 - a, count);
  }

  // Interleaved gradient noise: a different value on every pixel, cheap and without a visible pattern.
  float dither() {
    return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  }

  void main() {
    vec2 p = vec2(vUv.x, 1.0 - vUv.y) * uResolution;
    vec4 c = vec4(0.0);

    // The room goes dark, the edges first.
    float edge = length((p / uResolution - vec2(0.5, 0.55)) / 0.75);
    over(c, vec3(0.008, 0.024, 0.047), 0.62 * smoothstep(0.45, 1.0, edge) * uRoom);

    // The air around the TV lights up with the flash.
    float air = ellipse(p, uOrigin, vec2(uBloomRadius, uBloomRadius * 0.72));
    over(c, mix(vec3(0.498, 0.878, 0.969), vec3(0.165, 0.498, 0.722), smoothstep(0.0, 1.0, air)), 0.5 * glow(air, 2.0) * uBloom);

    // Along the beam: 0 at the TV, 1 where it lands on the card.
    vec2 mid = 0.5 * (uEdgeLeft + uEdgeRight);
    float span = max(uOrigin.y - mid.y, 1.0);
    float halfEdge = 0.5 * (uEdgeRight.x - uEdgeLeft.x);
    float t = (uOrigin.y - p.y) / span;

    // The wall behind the beam catches some of its light: a soft pool around the beam, reaching up to the card.
    vec2 pool = vec2(mix(uOrigin.x, uCard.x, 0.65), mix(mid.y, uOrigin.y, 0.3));
    float wall = ellipse(p, pool, vec2(uCard.z * 1.35, span * 1.15 + uCard.w * 0.45));
    over(c, vec3(0.30, 0.70, 0.86), 0.24 * glow(wall, 1.6) * uHalo);

    // The beam grows from the TV: its leading end fades out instead of being cut.
    float tip = 1.0 - smoothstep(uReach - 0.08, uReach, t) * (1.0 - smoothstep(0.9, 1.0, uReach));

    // The cone.
    if (t > 0.0 && t < uReach) {
      float centre = mix(uOrigin.x, mid.x, t);
      float wide = mix(2.0 * uSpread, halfEdge, t);
      float side = (p.x - centre) / wide;
      if (abs(side) < 1.0) {
        float g = t / uReach;
        float strength = 0.5 * exp(-2.85 * g);
        vec3 tint = mix(vec3(0.776, 0.965, 1.0), vec3(0.475, 0.859, 0.933), smoothstep(0.0, 0.4, g));
        tint = mix(tint, vec3(0.545, 0.906, 0.969), smoothstep(0.4, 1.0, g));
        over(c, tint, bell(strength * uConeOpacity, CONE_LAYERS, side) * smoothstep(0.0, 0.03, t) * tip);
      }
    }

    // The rays.
    for (int i = 0; i < RAY_COUNT; i++) {
      vec4 ray = uRays[i];
      if (ray.w <= 0.0) continue;
      float tr = (uOrigin.y - p.y) / max(uOrigin.y - ray.y, 1.0);
      if (tr <= 0.0 || tr >= uReach) continue;
      float wide = max(ray.z * tr, 0.75);
      float side = (p.x - mix(uOrigin.x, ray.x, tr)) / wide;
      if (abs(side) >= 1.0) continue;
      float g = tr / uReach;
      float strength = 0.9 * pow(1.0 - g, 1.5);
      vec3 tint = mix(vec3(0.941, 0.992, 1.0), vec3(0.62, 0.918, 1.0), smoothstep(0.0, 0.55, g));
      tint = mix(tint, vec3(0.545, 0.906, 0.969), smoothstep(0.55, 1.0, g));
      over(c, tint, bell(strength * ray.w, RAY_LAYERS, side) * smoothstep(0.0, 0.03, tr) * tip);
    }

    // The bright point on the TV screen, and a faint lens streak across it.
    float point = ellipse(p, uOrigin, vec2(uSpread * (1.0 + 0.9 * uFlare), 18.0));
    over(c, mix(vec3(0.949, 0.996, 1.0), vec3(0.525, 0.875, 0.957), smoothstep(0.0, 1.0, point)), 0.95 * glow(point, 1.25) * uSource);
    float flare = min(1.0, uFlare);
    float streak = ellipse(p, uOrigin, vec2(uResolution.x * (0.08 + 0.06 * flare), 14.0 + 16.0 * flare));
    over(c, mix(vec3(0.918, 0.988, 1.0), vec3(0.435, 0.839, 0.949), smoothstep(0.0, 1.0, streak)), 0.95 * glow(streak, 1.55) * uSource * (0.1 + 0.2 * flare));

    // Spread the rounding to 8 bits over the pixels, so a smooth fade does not turn into steps.
    if (c.a > 0.0001) c.rgb += (dither() - 0.5) / 255.0;
    gl_FragColor = c;
  }
`;

const DUST_VERTEX = /* glsl */ `
  uniform vec2 uResolution;
  uniform vec2 uOrigin;
  uniform vec2 uEdgeLeft;
  uniform vec2 uEdgeRight;
  uniform float uSpread;
  uniform float uReach;
  uniform float uTime;
  uniform float uSource;
  uniform float uRoom;
  uniform float uPixelRatio;
  // along the beam, sideways, speed, phase
  attribute vec4 aSeed;
  varying float vAlpha;

  void main() {
    // Each speck rises slowly along the beam and fades in and out on the way.
    float rise = fract(aSeed.x + uTime * (0.010 + 0.018 * aSeed.z));
    float t = (0.04 + 0.92 * rise) * uReach;
    vec2 mid = 0.5 * (uEdgeLeft + uEdgeRight);
    float span = max(uOrigin.y - mid.y, 1.0);
    float wide = mix(2.0 * uSpread, 0.5 * (uEdgeRight.x - uEdgeLeft.x), t);
    vec2 axis = vec2(mix(uOrigin.x, mid.x, t), uOrigin.y - span * t);
    float phase = aSeed.w * 6.2831853;
    vec2 drift = vec2(sin(uTime * 0.31 + phase), cos(uTime * 0.23 + phase * 1.7)) * (6.0 + 8.0 * aSeed.z);
    vec2 pos = axis + vec2(aSeed.y * wide, 0.0) + drift;

    // A speck shows only where the beam lights it: bright in the middle, gone at the sides.
    float side = (pos.x - axis.x) / wide;
    float lit = exp(-0.5 * BELL_WIDTH * BELL_WIDTH * side * side);
    float twinkle = 0.6 + 0.4 * sin(uTime * (0.7 + aSeed.z) + phase * 5.0);
    vAlpha = lit * sin(3.14159265 * rise) * twinkle * (1.0 - 0.5 * rise) * min(1.0, uSource) * uRoom;
    gl_PointSize = (1.8 + 2.6 * fract(aSeed.w * 13.7)) * uPixelRatio;
    gl_Position = vec4(pos.x / uResolution.x * 2.0 - 1.0, 1.0 - pos.y / uResolution.y * 2.0, 0.0, 1.0);
  }
`.replace(/BELL_WIDTH/g, BELL_WIDTH.toFixed(1));

const DUST_FRAGMENT = /* glsl */ `
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = pow(1.0 - smoothstep(0.0, 1.0, min(d, 1.0)), 1.6) * vAlpha;
    gl_FragColor = vec4(vec3(0.82, 0.97, 1.0) * a, a);
  }
`;

/** A small, repeatable random sequence, so the dust is the same on every visit. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One speck per row: where along the beam it starts, how far to the side, how fast, and its phase. */
function dustSeeds(count) {
  const random = mulberry32(55);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    // Box-Muller: most specks sit near the middle of the beam, where the light is
    const sideways = Math.sqrt(-2 * Math.log(Math.max(random(), 1e-6))) * Math.cos(2 * Math.PI * random()) * 0.3;
    seeds[i * 4] = random();
    seeds[i * 4 + 1] = Math.max(-0.9, Math.min(0.9, sideways));
    seeds[i * 4 + 2] = random();
    seeds[i * 4 + 3] = random();
  }
  return seeds;
}

/** Fills `target` for a transparent, premultiplied-alpha overlay that ignores depth. */
const overlayMaterial = (parameters) => new ShaderMaterial({
  transparent: true,
  premultipliedAlpha: true,
  blending: NormalBlending,
  depthTest: false,
  depthWrite: false,
  toneMapped: false,
  ...parameters
});

export class HologramBeamPass {
  constructor({ dustCount = DUST_COUNT, phoneDustCount = PHONE_DUST_COUNT } = {}) {
    this.dustCount = dustCount;
    this.phoneDustCount = Math.min(phoneDustCount, dustCount);
    this._visible = false;
    this._disposed = false;

    this.uniforms = {
      uResolution: { value: new Vector2(1, 1) },
      uOrigin: { value: new Vector2() },
      uEdgeLeft: { value: new Vector2() },
      uEdgeRight: { value: new Vector2() },
      uCard: { value: new Vector4() },
      uRays: { value: Array.from({ length: RAY_SLOTS }, () => new Vector4()) },
      uSpread: { value: 24 },
      uReach: { value: 0 },
      uConeOpacity: { value: 0 },
      uSource: { value: 0 },
      uFlare: { value: 0 },
      uBloom: { value: 0 },
      uBloomRadius: { value: 260 },
      uHalo: { value: 0 },
      uRoom: { value: 0 },
      uTime: { value: 0 },
      uPixelRatio: { value: 1 }
    };

    this.camera = new Camera();
    this.scene = new Scene();

    // One triangle larger than the screen covers it all with a single draw
    this._lightGeometry = new BufferGeometry();
    this._lightGeometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this._lightMaterial = overlayMaterial({
      uniforms: this.uniforms,
      defines: { RAY_COUNT: RAY_SLOTS },
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: LIGHT_FRAGMENT
    });
    this._light = new Mesh(this._lightGeometry, this._lightMaterial);
    this._light.frustumCulled = false;
    this._light.renderOrder = 0;

    this._dustGeometry = new BufferGeometry();
    this._dustGeometry.setAttribute('position', new BufferAttribute(new Float32Array(dustCount * 3), 3));
    this._dustGeometry.setAttribute('aSeed', new BufferAttribute(dustSeeds(dustCount), 4));
    this._dustMaterial = overlayMaterial({
      uniforms: this.uniforms,
      vertexShader: DUST_VERTEX,
      fragmentShader: DUST_FRAGMENT
    });
    this._dust = new Points(this._dustGeometry, this._dustMaterial);
    this._dust.frustumCulled = false;
    this._dust.renderOrder = 1;

    this.scene.add(this._light, this._dust);
  }

  get isVisible() {
    return this._visible && !this._disposed;
  }

  setVisible(visible) {
    this._visible = Boolean(visible);
  }

  /**
   * Takes the frame `BioHologram` has worked out: where the TV and the card are on screen, how far
   * the beam has grown and how bright the projector is. Reads it and keeps nothing.
   */
  update(frame) {
    if (this._disposed) return;
    const u = this.uniforms;
    u.uResolution.value.set(frame.width, frame.height);
    u.uOrigin.value.set(frame.originX, frame.originY);
    u.uEdgeLeft.value.set(frame.left[0], frame.left[1]);
    u.uEdgeRight.value.set(frame.right[0], frame.right[1]);
    u.uCard.value.set(frame.cardX, frame.cardY, frame.cardHalfWidth, frame.cardHalfHeight);
    u.uSpread.value = frame.spread;
    u.uReach.value = frame.reach;
    u.uConeOpacity.value = frame.brightness * CONE_LAYER_OPACITY;
    u.uSource.value = Math.min(1, frame.source);
    u.uFlare.value = frame.flare;
    u.uBloom.value = Math.min(1, frame.source * 0.55) * frame.room;
    u.uBloomRadius.value = Math.max(260, frame.width * 0.26);
    u.uHalo.value = Math.min(1, frame.source) * frame.reach * frame.room;
    u.uRoom.value = frame.room;
    u.uTime.value = frame.time;
    u.uRays.value.forEach((slot, i) => {
      const ray = frame.rays[i];
      if (ray) slot.set(ray.x, ray.y, ray.half, ray.strength);
      else slot.set(0, 0, 0, 0);
    });
    this._dustGeometry.setDrawRange(0, frame.phone ? this.phoneDustCount : this.dustCount);
  }

  /** Compiles the shaders now, so the first time the hologram opens does not stall on them. */
  prewarm(renderer) {
    if (this._disposed) return;
    renderer.compile(this.scene, this.camera);
  }

  /** Draws the light over whatever the renderer has just drawn, without clearing it. */
  render(renderer) {
    if (!this.isVisible) return;
    this.uniforms.uPixelRatio.value = renderer.getPixelRatio();
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.scene, this.camera);
    renderer.autoClear = autoClear;
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._visible = false;
    this.scene.remove(this._light, this._dust);
    this._lightGeometry.dispose();
    this._lightMaterial.dispose();
    this._dustGeometry.dispose();
    this._dustMaterial.dispose();
  }
}

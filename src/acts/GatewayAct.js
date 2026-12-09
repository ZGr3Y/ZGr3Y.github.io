import * as THREE from 'three';
import { disposeThreeObject, prewarmSceneStage } from '../utils/threeUtils.js';
import { pillStageView } from './pillStageView.js';
import { HologramIgnition } from '../ui/hologramIgnition.js';

const ROOM_NORMALIZED_SIZE = 5.2;
const ACT0_END_PROGRESS = 0.2;
const ACT1_END_PROGRESS = 0.4;

/**
 * How the room, the TV and the backdrop answer the hologram light. Every number is a feel,
 * tuned on screen, so each is named for what it does.
 */
const HOLOGRAM_LIGHT = {
  /** Share of the room's own light the hologram can take away (1 would be pitch black). */
  roomDarkening: 0.965,
  /** Colours blend in linear light, where 90% dark still reads as mid grey: this bends the curve for the backdrop. */
  backdropCurve: 6,
  /** The projector breathes by this much, this fast (radians per second), while the hologram is open. */
  breathDepth: 0.03,
  breathRate: 2.1,
  /** The area light at the TV screen: steady intensity. */
  projectorIntensity: 3.2,
  /** The TV's point light: the screen's own glow, and what the projector adds on top. */
  tvScreenGlow: 0.6,
  tvProjectorGain: 3,
  /** Extra light on the deep-indigo back rim while the hologram is open. */
  rimGain: 0.5,
  /** The screen drops faster than the light on the power dip: its level is raised to this. */
  screenDipCurve: 2.5,
  /** How far the screen's emission turns to the cyan glow, and how much of it the projector's flare adds. */
  screenGlowMix: 0.55,
  screenEmissiveBase: 0.35,
  screenEmissiveLoss: 0.35,
  screenEmissiveFlare: 0.9,
  /** Brightness of the pool of light on the floor. */
  poolStrength: 0.55,
  /** The air thickens to this: things further than `far` melt into the dark. */
  haze: { near: 4.5, far: 20 },
  /** The view tilts up this much and steps back this far, leaving room for the beam under the card. */
  lookLift: 1.3,
  pushBack: 0.25
};

/** A square canvas texture holding a radial gradient, or null where there is no 2D canvas (tests). */
function createRadialTexture(size, innerRadius, outerRadius, stops) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext && canvas.getContext('2d');
  if (!ctx || typeof ctx.createRadialGradient !== 'function') return null;
  const centre = size / 2;
  const gradient = ctx.createRadialGradient(centre, centre, innerRadius, centre, centre, outerRadius);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

/**
 * GatewayAct — Act 01 Scene Coordinator (Matrix White Room & Station 01 Bio)
 * Coordinates the 3D Matrix White Room environment, balanced studio lighting,
 * smooth camera yaw transition from the Hitchhiker Guide, subtle ambient drift,
 * and pointer parallax.
 */
export class GatewayAct {
  /**
   * @param {Object} [options]
   * @param {THREE.Scene} options.scene
   * @param {THREE.PerspectiveCamera} options.camera
   * @param {THREE.Vector3} [options.roomPosition] - Spatial center for Matrix White Room
   * @param {HologramIgnition} [options.hologramLight] - The light clock shared with the beam. When
   *   given, whoever owns the frame loop advances it; otherwise this act advances its own.
   */
  constructor({ scene, camera, roomPosition = new THREE.Vector3(25, -0.5, 0), hologramLight = null } = {}) {
    this.scene = scene;
    this.camera = camera;
    this.roomPosition = roomPosition;

    this.whiteRoomModel = null;
    this.mixer = null;
    this.tvAction = null;
    this._tvAnimationFrames = [];
    this.lights = [];
    this.isDisposed = false;
    this.elapsedTime = 0;
    // The hologram light is played from one clock: room dip, projector flash, beam, card.
    this._ignition = hologramLight || new HologramIgnition();
    this._ownsIgnition = !hologramLight;
    this._glow = { room: 0, backdrop: 0, roomDim: 0, source: 0, flare: 0, screenLevel: 1 };
    this._darkScreenColor = new THREE.Color(0x161918);
    this._backdropColor = new THREE.Color();
    this._rimBaseColor = new THREE.Color(0xe7f2ff);
    this._rimHologramColor = new THREE.Color(0x2f2fb8);
    this._screenGlowColor = new THREE.Color(0x8fe9ff);

    // Waypoints for Act 0 (Loader / Hitchhiker) and Act 1 (Gateway / White Room)
    this.act0CamPos = new THREE.Vector3(0, 0.30, 1.25);
    this.act0LookAt = new THREE.Vector3(0, 0.34, 0);

    // Fog & Background palettes for Act 0 (Hitchhiker Magrathea), Act 1 (White Room), & Act 2 (Dimmed Pill Choice)
    this.act0FogColor = 0xb4b8b8;
    this.act1FogColor = 0xeaecef;
    this.act2FogColor = 0x070c13;
    this._lightRoomColor = new THREE.Color(this.act1FogColor);
    this._darkRoomColor = new THREE.Color(this.act2FogColor);
    this._hologramRoomColor = new THREE.Color(0x0a1420);
    if (this.scene) {
      this.scene.background = new THREE.Color(this.act0FogColor);
      this.scene.fog = new THREE.Fog(this.act0FogColor, 0.77, 2.32);
    }

    // Entrance into Matrix Room: centered framing on CRT TV and flanking armchairs
    this.act1EntranceCamPos = new THREE.Vector3(this.roomPosition.x - 0.2, 1.8, 5.6);
    this.act1EntranceLookAt = new THREE.Vector3(this.roomPosition.x - 0.2, 0.8, -0.5);

    // Pill choice descent waypoint: camera pitches downward to frame open hands holding pills
    // while keeping armchairs and lower half of CRT TV visible in the upper third of the viewport
    const pillStage = pillStageView(this.roomPosition);
    this.act1InteriorCamPos = pillStage.eye;
    this.act1InteriorLookAt = pillStage.target;

    // Dynamic camera coordinates and parallax state
    this.currentCamPos = this.act0CamPos.clone();
    this.currentLookAt = this.act0LookAt.clone();
    this.targetFinalCamPos = this.act0CamPos.clone();
    this.targetFinalLookAt = this.act0LookAt.clone();

    this.parallaxOffset = new THREE.Vector2(0, 0);
    this.targetParallax = new THREE.Vector2(0, 0);
    this._scratchBaseCamPos = new THREE.Vector3();
    this._scratchBaseLookAt = new THREE.Vector3();
    this._scratchHoverScale = new THREE.Vector3();

    this.contactShadow = this._createContactShadow();
    if (this.contactShadow && this.scene) {
      this.scene.add(this.contactShadow);
    }

    this.lightPool = this._createLightPool();
    if (this.lightPool && this.scene) {
      this.scene.add(this.lightPool);
    }

    this.isTvHovered = false;
    this.tvInteractiveTargets = [];
    this.tvReticle = this._createTvReticle();
    if (this.tvReticle && this.scene) {
      this.scene.add(this.tvReticle);
    }
    if (this.tvReticle) {
      this.tvReticle.traverse((child) => {
        if (child.isMesh) {
          child.userData.interactive = 'tv';
          this.tvInteractiveTargets.push(child);
        }
      });
    }

    this._setupLighting();
  }

  /**
   * Creates a 3D cyberpunk square reticle pinned to the CRT TV screen
   * @private
   * @returns {THREE.Group}
   */
  _createTvReticle() {
    const group = new THREE.Group();
    group.name = 'TvScreenReticle';

    const size = 0.26;
    const half = size / 2;

    // 1. Semi-transparent cyan fill square
    const fillGeo = new THREE.PlaneGeometry(size, size);
    const fillMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const fillMesh = new THREE.Mesh(fillGeo, fillMat);
    fillMesh.name = 'TvReticleFill';
    fillMesh.userData.interactive = 'tv';
    group.add(fillMesh);

    // 2. Outer glowing square border
    const borderPoints = [
      new THREE.Vector3(-half, -half, 0),
      new THREE.Vector3(half, -half, 0),
      new THREE.Vector3(half, half, 0),
      new THREE.Vector3(-half, half, 0),
      new THREE.Vector3(-half, -half, 0)
    ];
    const borderGeo = new THREE.BufferGeometry().setFromPoints(borderPoints);
    const borderMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
      depthWrite: false
    });
    const borderLine = new THREE.Line(borderGeo, borderMat);
    borderLine.name = 'TvReticleBorder';
    group.add(borderLine);

    // 3. Four corner reticle brackets for high-tech cyberpunk framing
    const cornerLen = size * 0.28;
    const cornerPoints = [
      new THREE.Vector3(-half, half - cornerLen, 0.001),
      new THREE.Vector3(-half, half, 0.001),
      new THREE.Vector3(-half + cornerLen, half, 0.001),
      new THREE.Vector3(half - cornerLen, half, 0.001),
      new THREE.Vector3(half, half, 0.001),
      new THREE.Vector3(half, half - cornerLen, 0.001),
      new THREE.Vector3(half, -half + cornerLen, 0.001),
      new THREE.Vector3(half, -half, 0.001),
      new THREE.Vector3(half - cornerLen, -half, 0.001),
      new THREE.Vector3(-half + cornerLen, -half, 0.001),
      new THREE.Vector3(-half, -half, 0.001),
      new THREE.Vector3(-half, -half + cornerLen, 0.001)
    ];
    const cornersGeo = new THREE.BufferGeometry().setFromPoints(cornerPoints);
    const cornersMat = new THREE.LineBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.95,
      depthWrite: false
    });
    const cornersLine = new THREE.LineSegments(cornersGeo, cornersMat);
    cornersLine.name = 'TvReticleCorners';
    group.add(cornersLine);

    // 4. Center pulsing indicator micro-square
    const centerSize = size * 0.22;
    const centerGeo = new THREE.PlaneGeometry(centerSize, centerSize);
    const centerMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.70,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const centerMesh = new THREE.Mesh(centerGeo, centerMat);
    centerMesh.name = 'TvReticleCenter';
    centerMesh.position.z = 0.001;
    centerMesh.userData.interactive = 'tv';
    group.add(centerMesh);

    // Position at default TV screen coordinates
    const defaultPos = new THREE.Vector3(
      this.roomPosition.x,
      this.roomPosition.y + 0.88,
      this.roomPosition.z - 2.55
    );
    group.position.copy(defaultPos);

    // Default hidden during loader and Hitchhiker scene
    group.visible = false;
    group.renderOrder = 10;

    this.tvReticleMaterials = [fillMat, borderMat, cornersMat, centerMat];
    this.tvReticleGeometries = [fillGeo, borderGeo, cornersGeo, centerGeo];

    return group;
  }

  /**
   * Creates a subtle procedural contact shadow disc underneath the furniture
   * @private
   * @returns {THREE.Mesh|null}
   */
  _createContactShadow() {
    if (typeof document === 'undefined') return null;
    try {
      const texture = createRadialTexture(128, 5, 60, [
        [0, 'rgba(15, 23, 42, 0.35)'],
        [0.5, 'rgba(15, 23, 42, 0.12)'],
        [1, 'rgba(15, 23, 42, 0)']
      ]);
      const material = new THREE.MeshBasicMaterial({
        map: texture,
        color: texture ? 0xffffff : 0x0f172a,
        transparent: true,
        depthWrite: false,
        opacity: texture ? 0.75 : 0.05
      });
      const geometry = new THREE.PlaneGeometry(6.0, 4.0);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(this.roomPosition.x, this.roomPosition.y + 0.01, this.roomPosition.z);
      return mesh;
    } catch {
      return null;
    }
  }

  /**
   * Creates the pool of cyan light the TV throws on the floor while the hologram is open.
   * Additive and fog-free; without a 2D canvas (tests) there is no gradient, so there is no pool.
   * @private
   * @returns {THREE.Mesh|null}
   */
  _createLightPool() {
    if (typeof document === 'undefined') return null;
    try {
      const texture = createRadialTexture(128, 2, 62, [
        [0, 'rgba(160, 232, 255, 1)'],
        [0.35, 'rgba(70, 190, 235, 0.45)'],
        [1, 'rgba(40, 140, 210, 0)']
      ]);
      if (!texture) return null;
      const material = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
        toneMapped: false
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
      mesh.name = 'TvLightPool';
      mesh.rotation.x = -Math.PI / 2;
      mesh.scale.set(4.6, 3.4, 1);
      mesh.position.set(this.roomPosition.x, this.roomPosition.y + 0.012, this.roomPosition.z + 1);
      mesh.renderOrder = 2;
      mesh.visible = false;
      return mesh;
    } catch {
      return null;
    }
  }

  /**
   * Configures balanced studio lighting for the Matrix White Room
   * @private
   */
  _setupLighting() {
    if (!this.scene) return;

    // Directional studio key light highlighting room architecture
    const keyLight = new THREE.DirectionalLight(0xffe4c4, 3.2);
    keyLight.position.set(this.roomPosition.x - 3.5, 6, 4.5);
    keyLight.target.position.set(this.roomPosition.x, this.roomPosition.y + 0.8, 0.5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    Object.assign(keyLight.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 0.1, far: 20 });
    keyLight.shadow.bias = -0.0003;
    keyLight.shadow.normalBias = 0.012;
    keyLight.shadow.radius = 5;
    keyLight.shadow.blurSamples = 8;
    keyLight.shadow.autoUpdate = false;
    keyLight.shadow.needsUpdate = true;
    this.scene.add(keyLight);
    this.scene.add(keyLight.target);
    this.keyLight = keyLight;
    this.lights.push(keyLight, keyLight.target);

    // Soft hemisphere ambient fill to maintain high-key studio light
    const hemiLight = new THREE.HemisphereLight(0xc9e2ff, 0x65524a, 0.22);
    hemiLight.position.set(this.roomPosition.x, 15, 0);
    this.scene.add(hemiLight);
    this.hemiLight = hemiLight;
    this.lights.push(hemiLight);

    const fill = new THREE.DirectionalLight(0xb1d3ff, 0.65);
    fill.position.set(this.roomPosition.x + 4, 3, 2);
    fill.target.position.copy(this.roomPosition);
    this.scene.add(fill, fill.target);
    this.fillLight = fill;
    this.lights.push(fill, fill.target);

    const rim = new THREE.DirectionalLight(0xe7f2ff, 1.7);
    rim.position.set(this.roomPosition.x + 1, 4, -3);
    rim.target.position.copy(this.roomPosition);
    this.scene.add(rim, rim.target);
    this.rimLight = rim;
    this.lights.push(rim, rim.target);

    this.tvLight = new THREE.PointLight(0xa0e5ff, 0.6, 4, 2);
    this.scene.add(this.tvLight);
    this.lights.push(this.tvLight);

    // A broad emissive projection lights the inner edges of the furniture.
    this.hologramLight = new THREE.RectAreaLight(0x8edfff, 0, 1.9, 1.2);
    this.hologramLight.position.set(this.roomPosition.x - 0.2, 2.1, 2.1);
    this.hologramLight.lookAt(this.roomPosition.x - 0.2, 0.3, 0);
    this.scene.add(this.hologramLight);
    this.lights.push(this.hologramLight);

    this.shadowFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(60, 60),
      new THREE.ShadowMaterial({ color: 0x222b39, opacity: 0.23, depthWrite: false })
    );
    this.shadowFloor.rotation.x = -Math.PI / 2;
    this.shadowFloor.receiveShadow = true;
    this.scene.add(this.shadowFloor);
  }

  /**
   * Sets and normalizes the Matrix White Room model in the scene
   * @param {THREE.Object3D} model
   */
  setWhiteRoomModel(model) {
    if (this.isDisposed || !model) return;

    if (this.whiteRoomModel && this.scene) {
      if (this.mixer) {
        this.mixer.stopAllAction();
        this.mixer = null;
        this.tvAction = null;
      }
      this.scene.remove(this.whiteRoomModel);
      disposeThreeObject(this.whiteRoomModel);
    }

    this.whiteRoomModel = model;

    // Initialize animation mixer for built-in CRT TV playback clip
    if (model.animations && model.animations.length > 0) {
      this.mixer = new THREE.AnimationMixer(this.whiteRoomModel);
      const clip = THREE.AnimationClip.findByName(model.animations, 'Animation') || model.animations[0];
      if (clip) {
        this.tvAction = this.mixer.clipAction(clip);
        this.tvAction.play();
      }
    }

    // Normalize model scale from bounding box so it frames properly
    const box = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3();
    box.getSize(size);
    const maxDim = Math.max(size.x, size.y, size.z);

    if (Number.isFinite(maxDim) && maxDim > 0) {
      const scale = ROOM_NORMALIZED_SIZE / maxDim;
      this.whiteRoomModel.scale.set(scale, scale, scale);
    }

    this.whiteRoomModel.position.copy(this.roomPosition);
    this.whiteRoomModel.updateMatrixWorld(true);
    const furnitureBounds = new THREE.Box3().setFromObject(this.whiteRoomModel);
    const floorY = Number.isFinite(furnitureBounds.min.y) ? furnitureBounds.min.y : this.roomPosition.y;
    this.shadowFloor.position.set(this.roomPosition.x, floorY - 0.004, this.roomPosition.z);
    this.keyLight.shadow.needsUpdate = true;

    // Collect CRT TV screen, reticle, and casing meshes for interactive raycast projection
    this.tvInteractiveTargets = [];
    if (this.tvReticle) {
      this.tvReticle.traverse((child) => {
        if (child.isMesh) {
          child.userData.interactive = 'tv';
          this.tvInteractiveTargets.push(child);
        }
      });
    }

    this.tvScreenMesh = null;
    this._dimmableScreenMaterials = [];
    this._tvAnimationFrames = [];
    let fallbackScreenMesh = null;
    this.whiteRoomModel.traverse((child) => {
      if (!child.isMesh && /^TV[ _]Screen/i.test(child.name || '')) {
        this._tvAnimationFrames.push(child);
      }
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        let nameChain = (child.name || '');
        let p = child.parent;
        while (p && p !== this.whiteRoomModel) {
          nameChain += ' ' + (p.name || '');
          p = p.parent;
        }
        const isAnimatedTvFrame = /^TV[ _]Screen/i.test(child.parent?.name || '');
        const lower = nameChain.toLowerCase();
        if (lower.includes('screen') || lower.includes('tv') || lower.includes('case') || lower.includes('frame') || lower.includes('527')) {
          if (!isAnimatedTvFrame || child.parent === this._tvAnimationFrames[0]) {
            child.userData.interactive = 'tv';
            this.tvInteractiveTargets.push(child);
          }
          if (lower.includes('screen_lowb') || lower.includes('527') || child.name === 'Object_527') {
            this.tvScreenMesh = child;
            child.castShadow = false;
            child.receiveShadow = false;
          } else if (lower.includes('screen')) {
            child.castShadow = false;
            child.receiveShadow = false;
            if (!fallbackScreenMesh) {
              fallbackScreenMesh = child;
            }
          }
          if ((lower.includes('screen') || lower.includes('527')) && child.material && typeof child.material.clone === 'function') {
            const clonedMat = child.material.clone();
            if (clonedMat.emissive) {
              clonedMat.emissive.setHex(0xc9e7ed);
              clonedMat.emissiveMap = clonedMat.map;
              clonedMat.emissiveIntensity = 0.35;
            }
            child.material = clonedMat;
            this._dimmableScreenMaterials.push({
              material: clonedMat,
              baseColor: clonedMat.color ? clonedMat.color.clone() : null,
              baseEmissive: clonedMat.emissive ? clonedMat.emissive.clone() : null
            });
          }
        }
      }
    });

    if (!this.tvScreenMesh) {
      this.tvScreenMesh = fallbackScreenMesh;
    }

    if (this.scene) {
      this.scene.add(this.whiteRoomModel);
    }

    // Mathematically anchor 3D square reticle to front plane of CRT TV screen
    if (this.tvScreenMesh && this.tvReticle) {
      this.whiteRoomModel.updateMatrixWorld(true);
      const screenBox = new THREE.Box3().setFromObject(this.tvScreenMesh);
      const center = new THREE.Vector3();
      screenBox.getCenter(center);
      this.tvReticle.position.set(center.x, center.y, screenBox.max.z + 0.02);
      this.tvReticle.renderOrder = 10;
      this.tvScreenWorldPos = center.clone();
      this.tvLight.position.copy(this.tvReticle.position);
      this.tvLight.position.z += 0.1;
      if (this.lightPool) {
        this.lightPool.position.set(center.x, this.roomPosition.y + 0.012, center.z + 1.1);
      }
      // The broad light leaves the screen itself and washes the room in front of it.
      this.hologramLight.width = 1.4;
      this.hologramLight.height = 0.9;
      this.hologramLight.position.set(center.x, center.y + 0.05, screenBox.max.z + 0.2);
      this.hologramLight.lookAt(center.x, this.roomPosition.y + 0.4, screenBox.max.z + 3);
    }

    if (this.mixer) {
      this.mixer.update(0);
    }
    this._syncTvAnimationFrames();
  }

  /**
   * Hides inactive stop-motion CRT TV frame nodes positioned 1 cm behind the active screen plane
   * so Three.js only submits the active front frame each draw pass.
   * @private
   */
  _syncTvAnimationFrames() {
    if (!this._tvAnimationFrames || this._tvAnimationFrames.length === 0) return;
    let frontNode = this._tvAnimationFrames[0];
    let maxZ = -Infinity;
    for (let i = 0; i < this._tvAnimationFrames.length; i++) {
      const node = this._tvAnimationFrames[i];
      node.visible = false;
      if (node.position.z > maxZ) {
        maxZ = node.position.z;
        frontNode = node;
      }
    }
    if (frontNode) {
      frontNode.visible = true;
    }
  }

  /**
   * Prewarms Gateway White Room shaders and uploads all CRT animation frame textures while loading.
   * @param {THREE.WebGLRenderer} renderer
   * @param {THREE.Camera} [preparationCamera=this.camera]
   */
  prepare(renderer, preparationCamera = this.camera) {
    if (!renderer || this.isDisposed || !this.scene || !preparationCamera) return;
    for (let i = 0; i < this._tvAnimationFrames.length; i++) {
      this._tvAnimationFrames[i].visible = true;
    }
    try {
      prewarmSceneStage(renderer, this.scene, preparationCamera);
    } finally {
      this._syncTvAnimationFrames();
    }
  }

  /**
   * Updates camera trajectory, pointer parallax, subtle ambient drift, and resting state
   * @param {Object} state
   * @param {number} state.progress - Narrative timeline progress [0.0 - 1.0]
   * @param {Object} [state.pointer] - Normalized pointer coordinates { x, y } [-1.0 - 1.0]
   * @param {number} [state.delta=0.016] - Time delta in seconds
   * @param {number} [state.speedFactor=1.0] - Idle speed dampening factor
   * @param {'blue'|'red'|null} [state.branch=null] - Selected path
   * @param {number} [state.selectionProgress=0] - Pill flight progress [0, 1]
   */
  update({ progress = 0, pointer = { x: 0, y: 0 }, delta = 0.016, speedFactor = 1.0, branch = null, selectionProgress = 0 } = {}) {
    if (this.isDisposed || !this.camera) return;

    const safeDelta = Math.max(0, Math.min(delta, 0.1));

    if (speedFactor > 0.0001) {
      this.elapsedTime += safeDelta * speedFactor;
    }

    if (this.mixer && speedFactor > 0.0001) {
      this.mixer.update(safeDelta * speedFactor);
      this._syncTvAnimationFrames();
    }

    // Room dimming factor as camera descends from CRT TV (0.22) to Pill Choice (0.35 - 0.65)
    let dimT = 0;
    if (progress > 0.22 && progress <= 0.65) {
      const rawDim = Math.max(0, Math.min((progress - 0.22) / 0.13, 1.0));
      dimT = rawDim * rawDim * (3 - 2 * rawDim);
    }

    if (this._ownsIgnition) this._ignition.advance(safeDelta);
    const glow = this._updateHologramGlow(dimT);
    this._applyRoomLights(glow, dimT);
    this._applyScreenMaterials(glow, dimT);
    this._applyBackdrop(progress, glow, dimT);

    const baseCamPos = this._scratchBaseCamPos;
    const baseLookAt = this._scratchBaseLookAt;

    if (progress <= ACT0_END_PROGRESS) {
      // Act 0 -> Act 1: Turn right from Hitchhiker book into Matrix White Room
      const t = Math.max(0, Math.min(progress / ACT0_END_PROGRESS, 1.0));
      const easedT = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      baseCamPos.lerpVectors(this.act0CamPos, this.act1EntranceCamPos, easedT);
      baseLookAt.lerpVectors(this.act0LookAt, this.act1EntranceLookAt, easedT);
    } else {
      // Act 1 exploration: subtle forward navigation deeper into the Matrix White Room
      const t = Math.max(0, Math.min((progress - ACT0_END_PROGRESS) / (ACT1_END_PROGRESS - ACT0_END_PROGRESS), 1.0));
      const easedT = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      baseCamPos.lerpVectors(this.act1EntranceCamPos, this.act1InteriorCamPos, easedT);
      baseLookAt.lerpVectors(this.act1EntranceLookAt, this.act1InteriorLookAt, easedT);
    }

    // Leave room above the CRT for its projection, retaining the visible light source.
    baseCamPos.z += HOLOGRAM_LIGHT.pushBack * glow.room;
    baseLookAt.y += HOLOGRAM_LIGHT.lookLift * glow.room;

    // Let the pill lead, then carry the camera towards the chosen branch entrance.
    if (branch === 'blue' || branch === 'red') {
      const travel = Math.max(0, Math.min((selectionProgress - 0.25) / 0.75, 1));
      const eased = travel * travel * (3 - 2 * travel);
      const side = branch === 'blue' ? -1 : 1;
      baseCamPos.x += side * eased * 0.24;
      baseCamPos.z -= eased * 0.32;
      baseLookAt.x += side * eased * 0.28;
    }

    // Compute pointer parallax target
    if (pointer && typeof pointer.x === 'number' && typeof pointer.y === 'number') {
      // Near the hands an upright screen leaves little room: lean less, so both pills stay in frame
      const reach = 1 - dimT * (1 - Math.min(1, this.camera.aspect || 1));
      this.targetParallax.set(pointer.x * 0.45 * reach, pointer.y * 0.25 * reach);
    } else {
      this.targetParallax.set(0, 0);
    }

    // Smoothly lerp parallax offset allowing true 0-damping when idle but settling when resetting
    const settleSpeed = speedFactor > 0.0001 ? speedFactor : 1.0;
    const parallaxDamp = 1.0 - Math.exp(-6.5 * safeDelta * settleSpeed);
    this.parallaxOffset.lerp(this.targetParallax, parallaxDamp);
    if (this.parallaxOffset.distanceToSquared(this.targetParallax) < 1e-7) {
      this.parallaxOffset.copy(this.targetParallax);
    }

    // Subtle ambient camera drift when inside Matrix White Room (Act 1)
    let driftX = 0;
    let driftY = 0;
    if (progress > 0.1 && speedFactor > 0.0001) {
      driftX = Math.sin(this.elapsedTime * 0.5) * 0.03 * speedFactor;
      driftY = Math.cos(this.elapsedTime * 0.38) * 0.02 * speedFactor;
    }

    // Final target positions
    this.targetFinalCamPos.copy(baseCamPos);
    this.targetFinalCamPos.x += this.parallaxOffset.x * 0.3 + driftX;
    this.targetFinalCamPos.y += this.parallaxOffset.y * 0.2 + driftY;

    this.targetFinalLookAt.copy(baseLookAt);
    this.targetFinalLookAt.x += this.parallaxOffset.x + driftX * 0.5;
    this.targetFinalLookAt.y += this.parallaxOffset.y + driftY * 0.5;

    const camDamp = 1.0 - Math.exp(-7.5 * safeDelta * settleSpeed);
    this.currentCamPos.lerp(this.targetFinalCamPos, camDamp);
    this.currentLookAt.lerp(this.targetFinalLookAt, camDamp);
    if (this.currentCamPos.distanceToSquared(this.targetFinalCamPos) < 1e-7) {
      this.currentCamPos.copy(this.targetFinalCamPos);
    }
    if (this.currentLookAt.distanceToSquared(this.targetFinalLookAt) < 1e-7) {
      this.currentLookAt.copy(this.targetFinalLookAt);
    }

    this.camera.position.copy(this.currentCamPos);
    this.camera.lookAt(this.currentLookAt);

    // Update TV screen reticle visibility and subtle cyber glow pulse
    const shouldShowReticle = progress >= ACT0_END_PROGRESS && progress <= 0.25 && !this.isHologramOpen;
    if (this.tvReticle) {
      this.tvReticle.visible = shouldShowReticle;
      if (shouldShowReticle && speedFactor > 0.0001) {
        const pulse = 0.75 + 0.25 * Math.sin(this.elapsedTime * 3.5);
        if (this.tvReticleMaterials && this.tvReticleMaterials.length >= 4) {
          this.tvReticleMaterials[0].opacity = 0.16 * pulse; // fill
          this.tvReticleMaterials[1].opacity = 0.85 * pulse; // border
          this.tvReticleMaterials[2].opacity = 0.95 * pulse; // corners
          this.tvReticleMaterials[3].opacity = 0.70 * pulse; // center
        }
        const hoverScale = this.isTvHovered ? 1.08 : 1.0;
        this._scratchHoverScale.set(hoverScale, hoverScale, 1.0);
        this.tvReticle.scale.lerp(this._scratchHoverScale, 0.2);
      }
    }
  }

  /** Whether the Bio Hologram is open (or opening): the TV's light follows it. */
  get isHologramOpen() {
    return this._ignition.isOpen;
  }

  /**
   * What the hologram light means for the room right now, worked out once per frame and shared
   * by the lights, the TV screen and the backdrop.
   * @private
   */
  _updateHologramGlow(dimT) {
    const { light, room } = this._ignition;
    const glow = this._glow;
    glow.room = room;
    glow.backdrop = 1 - Math.pow(1 - room, HOLOGRAM_LIGHT.backdropCurve);
    glow.roomDim = 1 - (1 - dimT) * (1 - room * HOLOGRAM_LIGHT.roomDarkening);
    // Slow breathing of the projector once it is open, frozen with the rest of the scene when idle
    const breath = 1 + HOLOGRAM_LIGHT.breathDepth * Math.sin(this.elapsedTime * HOLOGRAM_LIGHT.breathRate) * light.card;
    glow.source = light.source * breath;
    glow.flare = Math.max(0, glow.source - 1);
    // The screen goes dark on the power dip and stutters with the projector, then holds
    glow.screenLevel = Math.pow(1 - room * (1 - Math.min(1, glow.source)), HOLOGRAM_LIGHT.screenDipCurve);
    return glow;
  }

  /**
   * Sets every light of the room: the studio lights dim with the room, while the TV, the projector,
   * the indigo back rim and the pool on the floor come up with the hologram.
   * @private
   */
  _applyRoomLights({ room, roomDim, source, screenLevel }, dimT) {
    // Preserve darkness while practical sources and grazing light shape the subjects.
    if (this.keyLight) {
      this.keyLight.intensity = 3.2 * (1 - roomDim * 0.995);
    }
    if (this.hemiLight) {
      this.hemiLight.intensity = 0.22 * (1 - roomDim * 0.96);
    }
    this.fillLight.intensity = 0.65 * (1 - roomDim * 0.965);
    // The room's white back light turns deep indigo, so the silhouettes keep an edge in the dark.
    this.rimLight.color.copy(this._rimBaseColor).lerp(this._rimHologramColor, room);
    this.rimLight.intensity = 1.7 * (1 - roomDim * 0.90) + HOLOGRAM_LIGHT.rimGain * room * (1 - dimT);
    this.hologramLight.intensity = HOLOGRAM_LIGHT.projectorIntensity * source * (1 - dimT);
    this.tvLight.intensity = (HOLOGRAM_LIGHT.tvScreenGlow * screenLevel + HOLOGRAM_LIGHT.tvProjectorGain * source) * (1 - dimT * 0.98);
    if (this.lightPool) {
      this.lightPool.visible = source > 0.001 && dimT < 0.999;
      this.lightPool.material.opacity = Math.min(1, HOLOGRAM_LIGHT.poolStrength * source) * room * (1 - dimT);
    }
    this.shadowFloor.material.opacity = 0.23 * (1 - roomDim * 0.9);
    if (this.scene) this.scene.environmentIntensity = 0.45 * (1 - roomDim * 0.94);
    if (this.contactShadow && this.contactShadow.material) {
      const baseShadowOpacity = this.contactShadow.material.map ? 0.28 : 0.025;
      this.contactShadow.material.opacity = baseShadowOpacity * (1 - roomDim * 0.85);
    }
    if (this.scene) {
      const amb = this.scene.getObjectByName && this.scene.getObjectByName('AmbientLight');
      if (amb && amb.isLight) {
        amb.intensity = 0.12 * (1 - roomDim * 0.97);
      }
    }
  }

  /**
   * The TV screen: dark on the power dip, stuttering with the projector, glowing cyan once lit.
   * @private
   */
  _applyScreenMaterials({ room, flare, screenLevel }, dimT) {
    if (!this._dimmableScreenMaterials || this._dimmableScreenMaterials.length === 0) return;
    for (const entry of this._dimmableScreenMaterials) {
      if (entry.material.color && entry.baseColor) {
        entry.material.color.copy(entry.baseColor).lerp(this._darkScreenColor, dimT * 0.92).multiplyScalar(screenLevel);
      }
      if (entry.material.emissive && entry.baseEmissive) {
        entry.material.emissive.copy(entry.baseEmissive).multiplyScalar(1 - dimT * 0.92)
          .lerp(this._screenGlowColor, room * HOLOGRAM_LIGHT.screenGlowMix).multiplyScalar(screenLevel);
        entry.material.emissiveIntensity = HOLOGRAM_LIGHT.screenEmissiveBase * (1 - room * HOLOGRAM_LIGHT.screenEmissiveLoss)
          + HOLOGRAM_LIGHT.screenEmissiveFlare * flare;
      }
    }
  }

  /**
   * Background and fog colour, interpolated between Act 0 (Magrathea), Act 1 (White Room) and
   * Act 2 (Dimmed Room), then pulled to the hologram's dark navy. The fog also thickens with the
   * hologram: that haze is what gives the dark room its depth.
   * @private
   */
  _applyBackdrop(progress, { room, backdrop }, dimT) {
    const { scene } = this;
    if (!scene || !scene.fog) return;
    const color = this._backdropColor;
    let near = 100;
    let far = 500;
    if (progress <= ACT0_END_PROGRESS) {
      const t = Math.max(0, Math.min(progress / ACT0_END_PROGRESS, 1.0));
      near = 0.77 + t * 50;
      far = 2.32 + t * 200;
      color.setHex(t < 0.5 ? this.act0FogColor : this.act1FogColor);
    } else {
      color.copy(this._lightRoomColor).lerp(this._darkRoomColor, dimT);
    }
    color.lerp(this._hologramRoomColor, backdrop);
    if (scene.background && scene.background.isColor) scene.background.copy(color);
    if (scene.fog.color) scene.fog.color.copy(color);
    scene.fog.near = THREE.MathUtils.lerp(near, HOLOGRAM_LIGHT.haze.near, room);
    scene.fog.far = THREE.MathUtils.lerp(far, HOLOGRAM_LIGHT.haze.far, room);
  }

  /**
   * Reports whether camera, drift, and parallax have reached complete equilibrium per CODING_STANDARDS §5
   * @returns {boolean}
   */
  isResting() {
    if (this.isDisposed) return true;
    const parallaxDistSq = this.parallaxOffset.distanceToSquared(this.targetParallax);
    const camPosDistSq = this.currentCamPos.distanceToSquared(this.targetFinalCamPos);
    const lookAtDistSq = this.currentLookAt.distanceToSquared(this.targetFinalLookAt);

    return this._ignition.isSettled() && parallaxDistSq < 1e-5 && camPosDistSq < 1e-5 && lookAtDistSq < 1e-5;
  }

  /**
   * Raycasts against CRT TV to detect pointer hover or click
   * @param {{ x: number, y: number }} pointer - Normalized pointer coords [-1, 1]
   * @param {THREE.Camera} camera
   * @returns {boolean}
   */
  isTvIntersected(pointer, camera) {
    if (this.isDisposed || !camera || !pointer || !this.tvInteractiveTargets || this.tvInteractiveTargets.length === 0) {
      this.isTvHovered = false;
      return false;
    }
    // If TV reticle is currently not visible, TV is non-interactive
    if (this.tvReticle && !this.tvReticle.visible) {
      this.isTvHovered = false;
      return false;
    }
    if (this.tvReticle && typeof this.tvReticle.updateMatrixWorld === 'function') {
      this.tvReticle.updateMatrixWorld(true);
    }
    if (camera && typeof camera.updateMatrixWorld === 'function') {
      camera.updateMatrixWorld(true);
    }
    this.raycaster = this.raycaster || new THREE.Raycaster();
    this.raycaster.setFromCamera(pointer, camera);
    const hits = this.raycaster.intersectObjects(this.tvInteractiveTargets, true);
    this.isTvHovered = hits.length > 0;
    return this.isTvHovered;
  }

  /**
   * Returns world position of the CRT TV screen center or reticle
   * @returns {THREE.Vector3}
   */
  getTvScreenWorldPosition() {
    if (this.tvReticle) {
      const pos = new THREE.Vector3();
      this.tvReticle.getWorldPosition(pos);
      return pos;
    }
    if (this.tvScreenWorldPos) {
      return this.tvScreenWorldPos.clone();
    }
    return new THREE.Vector3(
      this.roomPosition.x,
      this.roomPosition.y + 0.88,
      this.roomPosition.z - 2.55
    );
  }

  /**
   * Returns world half-extents of the CRT TV screen for projector frustum calculation
   * @returns {{ halfWidth: number, halfHeight: number }}
   */
  getTvScreenExtents() {
    if (this.tvScreenMesh) {
      const box = new THREE.Box3().setFromObject(this.tvScreenMesh);
      const size = new THREE.Vector3();
      box.getSize(size);
      return {
        halfWidth: size.x * 0.48,
        halfHeight: size.y * 0.46
      };
    }
    return {
      halfWidth: 0.42,
      halfHeight: 0.30
    };
  }

  /**
   * Updates state when Bio Hologram pop-up is opened or closed
   * @param {boolean} isOpen
   */
  setBioHologramOpen(isOpen) {
    this._ignition.setOpen(isOpen);
    if (this.tvReticle && this.isHologramOpen) {
      this.tvReticle.visible = false;
    }
  }

  /**
   * Explicit visibility control for the 3D TV reticle
   * @param {boolean} visible
   */
  setTvReticleVisible(visible) {
    if (this.tvReticle) {
      this.tvReticle.visible = Boolean(visible);
    }
  }

  /**
   * Rebases current camera coordinates to external camera transform (e.g. after station transitions)
   * to prevent visual jumping when GatewayAct resumes camera control.
   * @param {THREE.Vector3} [camPos]
   * @param {THREE.Vector3} [lookAt]
   */
  rebaseCamera(camPos, lookAt) {
    if (this.isDisposed) return;
    if (camPos) {
      this.currentCamPos.copy(camPos);
    }
    if (lookAt) {
      this.currentLookAt.copy(lookAt);
    }
  }

  /**
   * Alias for rebaseCamera
   * @param {THREE.Vector3} [camPos]
   * @param {THREE.Vector3} [lookAt]
   */
  rebase(camPos, lookAt) {
    this.rebaseCamera(camPos, lookAt);
  }

  /**
   * Cleans up all 3D assets, lights, and GPU resources per CODING_STANDARDS §7
   */
  dispose() {
    this.isDisposed = true;
    this._tvAnimationFrames = [];
    this._dimmableScreenMaterials = [];
    if (this.shadowFloor) {
      this.scene?.remove(this.shadowFloor);
      disposeThreeObject(this.shadowFloor);
      this.shadowFloor = null;
    }

    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer = null;
      this.tvAction = null;
    }

    if (this.whiteRoomModel) {
      disposeThreeObject(this.whiteRoomModel);
      if (this.scene) {
        this.scene.remove(this.whiteRoomModel);
      }
      this.whiteRoomModel = null;
    }

    if (this.lightPool) {
      disposeThreeObject(this.lightPool);
      if (this.scene) {
        this.scene.remove(this.lightPool);
      }
      this.lightPool = null;
    }

    if (this.contactShadow) {
      disposeThreeObject(this.contactShadow);
      if (this.scene) {
        this.scene.remove(this.contactShadow);
      }
      this.contactShadow = null;
    }

    if (this.tvReticle) {
      if (this.scene) {
        this.scene.remove(this.tvReticle);
      }
      disposeThreeObject(this.tvReticle);
      this.tvReticle = null;
      this.tvReticleMaterials = null;
      this.tvReticleGeometries = null;
    }

    if (this.lights && this.lights.length > 0) {
      this.lights.forEach((light) => {
        if (this.scene) {
          this.scene.remove(light);
        }
        if (typeof light.dispose === 'function') {
          light.dispose();
        }
      });
      this.lights = [];
    }

    if (this.scene) {
      this.scene.fog = null;
      this.scene.background = null;
    }

    this.scene = null;
    this.camera = null;
  }
}

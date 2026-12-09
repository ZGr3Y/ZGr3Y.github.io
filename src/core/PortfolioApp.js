import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { STATIONS } from '../stations/stationsData.js';
import { IdleManager } from './IdleManager.js';
import { TiltInput } from './TiltInput.js';
import { AssetLibrary } from './AssetLibrary.js';
import { LoaderController } from './LoaderController.js';
import { LoaderUI } from '../ui/Loader.js';
import { JourneyScene } from './JourneyScene.js';
import { JourneyState } from './JourneyState.js';
import { ScrollEngine } from './ScrollEngine.js';
import { JourneyHud } from '../ui/JourneyHud.js';
import { CreditsDialog } from '../ui/CreditsDialog.js';
import { BioHologram } from '../ui/BioHologram.js';
import { HologramIgnition } from '../ui/hologramIgnition.js';
import { AsciiPortrait } from '../ui/AsciiPortrait.js';
import { WebglNotice } from '../ui/WebglNotice.js';
import { GatewayAct } from '../acts/GatewayAct.js';
import { PillChoiceAct } from '../acts/PillChoiceAct.js';
import { ExperiencesAct } from '../acts/ExperiencesAct.js';
import { HarnessAct, HARNESS_BG_COLOR } from '../acts/HarnessAct.js';
import { trapFocus } from '../utils/a11yUtils.js';
import { applySceneAnisotropy, resolveMaxAnisotropy } from '../utils/threeUtils.js';

const TILT_WAKE = 0.12; // share of the full tilt (about 2 degrees) that counts as a real turn

/**
 * PortfolioApp — Primary Application Root Seam
 * Coordinates lifecycle, station state, 3D cloud mesh rendering, and external accessibility interfaces.
 */
export class PortfolioApp {
  /**
   * @param {Object} options
   * @param {HTMLElement} [options.container] - Root DOM container (#app)
   * @param {HTMLCanvasElement} [options.canvas] - Target WebGL canvas (#cloud-canvas)
   * @param {HTMLElement} [options.srAnnouncer] - Live accessibility region
   * @param {boolean} [options.enableLoader=false] - Whether to mount the "DON'T PANIC" narrative loader and preload assets
   * @param {boolean} [options.enableJourney=true] - Whether to initialize the narrative journey state and scroll engine
   */
  constructor({ container, canvas, srAnnouncer, enableLoader = false, enableJourney = true } = {}) {
    this.container = container;
    this.canvas = canvas;
    this.srAnnouncer = srAnnouncer || (typeof document !== 'undefined' ? document.getElementById('sr-announcements') : null);
    this.enableLoader = enableLoader;
    this.enableJourney = enableJourney;

    this.stations = STATIONS;
    this.currentStationIndex = 0;
    this.isDestroyed = false;

    // Three.js and rendering state
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this._studioEnvironment = null;
    this.topology = null;
    this.assetLibrary = null;
    this.journeyScene = null;
    this.loaderUI = null;
    this.loaderController = null;
    this.journeyState = null;
    this.scrollEngine = null;
    this.journeyHud = null;
    this.creditsDialog = null;
    this.gatewayAct = null;
    this.pillChoiceAct = null;
    this.experiencesAct = null;
    this.harnessAct = null;
    this.pointer = { x: 0, y: 0 }; // what is being touched or hovered
    this.view = { x: 0, y: 0 }; // what the scenes lean towards: the mouse, or the phone's tilt
    this._hasPointer = false;
    this.tiltInput = null;
    this._tiltSteers = false;
    this.webglNotice = null;
    this._tiltWokeAt = { x: 0, y: 0 };
    this.idleManager = null;
    this._animFrameId = null;
    this._isLoopRunning = false;
    this._isPreparingScene = false;
    this._lastFrameTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this._projectsCameraOwned = false;
    this._branchCameraOwner = null;
    this._lastProjectsActiveAttr = null;
    this._lastHarnessActiveAttr = null;
    this._arsenalFallback = false;
    this._scratchBranchPose = {
      position: new THREE.Vector3(),
      target: new THREE.Vector3(),
    };

    // Floating Minimalist HUD Navigation state
    this.hudNav = null;
    this._hudButtons = [];

    // Holographic Bio Pop-up state projected from CRT TV
    this.isBioHologramOpen = false;
    // One clock for the whole hologram light: the 3D room and the beam both read it, and this loop advances it.
    this.hologramLight = new HologramIgnition();
    this.hologramBeamSvg = null;
    this.bioHologram = null;
    this.asciiPortrait = null;
    this._hologramTriggerElement = null;

    // Spatial Camera Waypoint Controller state
    this._targetCamPos = new THREE.Vector3(0, 0, 16);
    this._targetCamLookAt = new THREE.Vector3(0, 0, 0);
    this._currentCamLookAt = new THREE.Vector3(0, 0, 0);
    this._isCameraTransitioning = false;

    // Sequential navigation debounce & touch swipe state
    this._lastNavTime = 0;
    this._navCooldownMs = 450;
    this._touchStartX = null;
    this._touchStartY = null;
    this._touchStartCanScrollDown = false;
    this._touchStartCanScrollUp = false;
    this.stationContainer = null;

    this.init();
  }

  /**
   * Initialize state, DOM hooks, and 3D graphics pipeline
   */
  init() {
    if (this.container) {
      this.container.setAttribute('data-active-station', this.stations[0].id);
      this.stationContainer = this.container.querySelector('.station-container') ||
        (typeof document !== 'undefined' ? document.getElementById('station-container') : null);
      this._initHUD();
      this._initStations();

      if (typeof document !== 'undefined') {
        this.hologramBeamSvg = (this.container && this.container.querySelector('.hologram-beam-svg')) ||
          document.querySelector('.hologram-beam-svg');
        const gatewayCard = (this.container && this.container.querySelector('.station-card.gateway-card')) ||
          (this.stationContainer && this.stationContainer.querySelector('.station-card.gateway-card')) ||
          document.querySelector('.station-card.gateway-card');
        this.bioHologram = new BioHologram({ card: gatewayCard, beam: this.hologramBeamSvg, hologramLight: this.hologramLight });
        this.asciiPortrait = new AsciiPortrait({
          canvas: gatewayCard?.querySelector('.holo-portrait-canvas'),
          onReady: () => this._resumeLoop()
        });
        if (gatewayCard && !this.isBioHologramOpen) {
          gatewayCard.setAttribute('inert', '');
          gatewayCard.setAttribute('aria-hidden', 'true');
        }
        const gatewayCloseBtn = this.container.querySelector('.station-card.gateway-card .card-close-btn');
        if (gatewayCloseBtn) {
          gatewayCloseBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.closeBioHologram();
          });
        }
      }
    }

    if (this.canvas) {
      this._initThree();
      if (!this.renderer && this.container && typeof document !== 'undefined') {
        const contacts = this.stations.find((station) => station.id === 'transmission');
        this.webglNotice = new WebglNotice({ channels: contacts?.channels });
        this.webglNotice.mount(this.container);
      }
    }
  }

  /**
   * Mounts and initializes the minimalist floating HUD station bar
   * @private
   */
  _initHUD() {
    if (!this.container || typeof document === 'undefined') return;

    let hud = this.container.querySelector('.hud-nav');
    if (!hud) {
      hud = document.createElement('nav');
      hud.className = 'hud-nav';
      hud.setAttribute('aria-label', 'Station Navigation');
      this.container.prepend(hud);
    }

    this.hudNav = hud;
    if (this.enableJourney) {
      this.container.setAttribute('data-journey-active', 'true');
    }
    this._renderHUD();
  }

  /**
   * Populates the HUD buttons from the STATIONS registry
   * @private
   */
  _renderHUD() {
    if (!this.hudNav || typeof document === 'undefined') return;
    this.hudNav.innerHTML = '';
    this._hudButtons = [];

    this.stations.forEach((station, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `hud-btn ${idx === this.currentStationIndex ? 'active' : ''}`;
      btn.setAttribute('data-station-index', String(idx));
      if (idx === this.currentStationIndex) {
        btn.setAttribute('aria-current', 'step');
      }

      const indexSpan = document.createElement('span');
      indexSpan.className = 'hud-index';
      indexSpan.textContent = station.index;

      const sepSpan = document.createElement('span');
      sepSpan.className = 'hud-sep';
      sepSpan.setAttribute('aria-hidden', 'true');
      sepSpan.textContent = '//';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'hud-name';
      nameSpan.textContent = station.name;

      btn.appendChild(indexSpan);
      btn.appendChild(sepSpan);
      btn.appendChild(nameSpan);

      btn.addEventListener('click', () => {
        if (this.loaderController && !this.loaderController.isCompleted()) return;
        if (this.isStationGated(idx)) {
          if (this.scrollEngine) {
            this.scrollEngine.scrollTo(0.38);
          }
          if (this.pillChoiceAct) {
            this.pillChoiceAct.handlePointerMove(this.pointer || { x: 0, y: 0 });
          }
          return;
        }
        this.navigateTo(idx);
      });

      this.hudNav.appendChild(btn);
      this._hudButtons.push(btn);
    });

    this._updateHudStationState();
  }

  /**
   * Synchronizes HUD station button accessibility and disabled states with journey branch gate
   * @private
   */
  _updateHudStationState() {
    if (!this._hudButtons || this._hudButtons.length === 0) return;
    this._hudButtons.forEach((btn, idx) => {
      const isGated = this.isStationGated(idx);
      if (isGated) {
        btn.setAttribute('aria-disabled', 'true');
        btn.classList.add('is-gated');
      } else {
        btn.removeAttribute('aria-disabled');
        btn.classList.remove('is-gated');
      }
    });
  }

  /**
   * Initializes and manages station content overlays inside stationContainer
   * @private
   */
  _initStations() {
    if (!this.stationContainer || typeof document === 'undefined') return;

    this.stations.forEach((station) => {
      const existing = this.stationContainer.querySelector(`.station-card[data-station="${station.id}"]`);
      if (!existing) {
        if (station.id === 'gateway') {
          this._renderGatewayCard();
        } else if (station.id === 'lab') {
          this._renderLabCard();
        } else if (station.id === 'arsenal') {
          this._renderArsenalCard();
        } else if (station.id === 'transmission') {
          this._renderTransmissionCard();
        } else {
          this._renderStationPlaceholder(station);
        }
      } else {
        if (station.id === 'lab' && !existing.querySelector('.lab-projects-grid')) {
          existing.remove();
          this._renderLabCard();
        } else if (station.id === 'arsenal' && !existing.querySelector('.arsenal-disciplines-grid')) {
          existing.remove();
          this._renderArsenalCard();
        } else if (station.id === 'transmission' && !existing.querySelector('.terminal-box')) {
          existing.remove();
          this._renderTransmissionCard();
        }
      }
    });

    this._updateStationVisibility();
  }

  /**
   * Renders semantic placeholder card for upcoming station slices
   * @param {Object} station
   * @private
   */
  _renderStationPlaceholder(station) {
    if (!this.stationContainer || typeof document === 'undefined') return;

    const card = document.createElement('section');
    card.className = `station-card ${station.id}-card`;
    card.setAttribute('data-station', station.id);
    card.setAttribute('aria-label', `Station ${station.index}: ${station.name}`);
    card.setAttribute('hidden', '');
    card.innerHTML = `
      <div class="station-badge">
        <span class="badge-dot" aria-hidden="true"></span>
        <span>STATION ${station.index} // ${station.name} PROTOCOL</span>
      </div>
      <h2 class="hero-name">${station.name}</h2>
      <div class="hero-role">
        <span class="hero-title">${station.subtitle}</span>
      </div>
      <p class="hero-bio">${station.description || 'Architecture and engineering artifacts in active configuration.'}</p>
    `;
    this.stationContainer.appendChild(card);
  }

  /**
   * Renders Station 01 Gateway Card markup
   * @private
   */
  _renderGatewayCard() {
    if (!this.stationContainer || typeof document === 'undefined') return;
    const gatewayData = this.stations.find((s) => s.id === 'gateway') || this.stations[0];
    const hero = gatewayData.hero || {};
    const actionsMarkup = (hero.actions || []).map((action) => {
      const isDownload = Boolean(action.isDownload);
      const downloadAttr = isDownload ? `download="${action.url.replace(/^.*[\\/]/, '')}"` : '';
      const externalAttrs = action.isExternal ? 'target="_blank" rel="noopener noreferrer"' : '';
      const btnClass = isDownload ? 'btn btn-cv' : 'btn btn-github';
      const icon = isDownload ? '↓' : '↗';
      return `
        <a href="${action.url}" ${downloadAttr} ${externalAttrs} class="${btnClass}" title="${action.label}">
          <span>${action.label}</span>
          <span class="btn-icon" aria-hidden="true">${icon}</span>
        </a>
      `;
    }).join('');

    const card = document.createElement('section');
    card.className = 'station-card gateway-card';
    card.setAttribute('data-station', 'gateway');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-label', 'Station 01: Gateway Bio Hologram');
    if (!this.isBioHologramOpen) {
      card.setAttribute('inert', '');
      card.setAttribute('aria-hidden', 'true');
    }
    card.innerHTML = `
      <button type="button" class="card-close-btn" aria-label="Close Bio Hologram" title="Close Bio Hologram">✕</button>
      <div class="holo-scan-window" aria-hidden="true"><div class="holo-scan-line"></div></div>
      <div class="holo-corner holo-corner-tl" aria-hidden="true"></div>
      <div class="holo-corner holo-corner-tr" aria-hidden="true"></div>
      <div class="holo-corner holo-corner-bl" aria-hidden="true"></div>
      <div class="holo-corner holo-corner-br" aria-hidden="true"></div>
      <div class="holo-body">
        <div class="holo-portrait" aria-hidden="true">
          <canvas class="holo-portrait-canvas"></canvas>
        </div>
        <div class="holo-content">
          <div class="station-badge">
            <span class="badge-dot" aria-hidden="true"></span>
            <span>${hero.badge || 'SYSTEM ONLINE // CLOUD MESH PROTOCOL'}</span>
          </div>
          <h1 class="hero-name">${hero.name || 'PAOLO MARIA SCARLATA'}</h1>
          <div class="hero-role">
            <span class="hero-alias">${hero.alias || 'ZGr3Y'}</span>
            <span class="hero-sep" aria-hidden="true">//</span>
            <span class="hero-title">${hero.role || 'Cloud Systems & Security Engineer'}</span>
          </div>
          <p class="hero-bio">${hero.bio || ''}</p>
          <div class="station-actions">
            ${actionsMarkup}
          </div>
        </div>
      </div>
    `;
    this.stationContainer.appendChild(card);

    const closeBtn = card.querySelector('.card-close-btn');
    if (closeBtn) {
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeBioHologram();
      });
    }
  }

  /**
   * Renders Station 02 Lab Card with project Cloud Cards
   * @private
   */
  _renderLabCard() {
    if (!this.stationContainer || typeof document === 'undefined') return;
    const labData = this.stations.find((s) => s.id === 'lab') || this.stations[1];
    const projects = labData.projects || [];

    const card = document.createElement('section');
    card.className = 'station-card lab-card';
    card.setAttribute('data-station', 'lab');
    card.setAttribute('aria-label', `Station ${labData.index}: ${labData.name}`);
    card.setAttribute('hidden', '');

    const projectsMarkup = projects.map((project) => {
      const isWip = project.status === 'wip';
      const ghMarkup = project.github
        ? `<a href="${project.github}" target="_blank" rel="noopener noreferrer" class="btn btn-github btn-sm" title="View Source on GitHub">
             <span>GitHub</span>
             <span class="btn-icon" aria-hidden="true">↗</span>
           </a>`
        : '';
      const inspectMarkup = !isWip
        ? `<button type="button" class="btn btn-inspect btn-sm" data-project-id="${project.id}" aria-label="Inspect Architecture for ${project.title}">
             <span>Inspect Architecture</span>
             <span class="btn-icon" aria-hidden="true">🔍</span>
           </button>`
        : `<span class="badge-wip">IN DEVELOPMENT</span>`;
      const tagsMarkup = (project.tags || []).map((tag) => `<span class="tag-chip">${tag}</span>`).join('');
      const statusPill = !isWip
        ? `<span class="status-pill status-production">PRODUCTION</span>`
        : '';

      return `
        <article class="project-card ${isWip ? 'project-card-wip' : ''}" data-project="${project.id}">
          <div class="project-card-header">
            <span class="project-badge">${project.badge}</span>
            ${statusPill}
          </div>
          <h3 class="project-title">${project.title}</h3>
          <p class="project-desc">${project.shortDesc}</p>
          <div class="project-tags">
            ${tagsMarkup}
          </div>
          <div class="project-actions">
            ${inspectMarkup}
            ${ghMarkup}
          </div>
        </article>
      `;
    }).join('');

    card.innerHTML = `
      <div class="station-badge">
        <span class="badge-dot" aria-hidden="true"></span>
        <span>STATION ${labData.index} // ${labData.name} PROTOCOL</span>
      </div>
      <h2 class="hero-name">${labData.name}</h2>
      <div class="hero-role">
        <span class="hero-title">${labData.subtitle}</span>
      </div>
      <div class="lab-projects-grid">
        ${projectsMarkup}
      </div>
    `;

    card.addEventListener('click', (e) => {
      const inspectBtn = e.target.closest('.btn-inspect');
      if (inspectBtn) {
        const projectId = inspectBtn.getAttribute('data-project-id');
        const project = projects.find((p) => p.id === projectId);
        if (project) {
          this._openArchitectureModal(project, inspectBtn);
        }
      }
    });

    this.stationContainer.appendChild(card);
  }

  /**
   * Renders Station 03 Arsenal Card with tactical disciplines and skill chips
   * @private
   */
  _renderArsenalCard() {
    if (!this.stationContainer || typeof document === 'undefined') return;
    const arsenalData = this.stations.find((s) => s.id === 'arsenal') || this.stations[2];
    const categories = arsenalData.categories || [];

    const card = document.createElement('section');
    card.className = 'station-card arsenal-card';
    card.setAttribute('data-station', 'arsenal');
    card.setAttribute('aria-label', `Station ${arsenalData.index}: ${arsenalData.name}`);
    card.setAttribute('hidden', '');

    const categoriesMarkup = categories.map((cat) => {
      const skillsMarkup = (cat.skills || []).map((skill) => `
        <span class="skill-chip">
          <span class="skill-dot" style="background-color: ${cat.color}; box-shadow: 0 0 6px ${cat.color};" aria-hidden="true"></span>
          <span class="skill-name">${skill}</span>
        </span>
      `).join('');

      return `
        <div class="discipline-card" style="--category-accent: ${cat.color};">
          <div class="discipline-header">
            <span class="discipline-icon" aria-hidden="true">${cat.icon}</span>
            <h3 class="discipline-title">${cat.title}</h3>
          </div>
          <div class="skill-chips">
            ${skillsMarkup}
          </div>
        </div>
      `;
    }).join('');

    card.innerHTML = `
      <div class="station-badge">
        <span class="badge-dot" aria-hidden="true"></span>
        <span>STATION ${arsenalData.index} // ${arsenalData.name} PROTOCOL</span>
      </div>
      <h2 class="hero-name">${arsenalData.name}</h2>
      <div class="hero-role">
        <span class="hero-title">${arsenalData.subtitle}</span>
      </div>
      <div class="arsenal-disciplines-grid">
        ${categoriesMarkup}
      </div>
    `;

    this.stationContainer.appendChild(card);
  }

  /**
   * Renders Station 04 Transmission Card with simulated cloud terminal and channel uplinks
   * @private
   */
  _renderTransmissionCard() {
    if (!this.stationContainer || typeof document === 'undefined') return;
    const transData = this.stations.find((s) => s.id === 'transmission') || this.stations[3];
    const terminal = transData.terminal || { hostname: 'zgr3y@cloud-node-01', commands: [] };
    const channels = transData.channels || [];

    const card = document.createElement('section');
    card.className = 'station-card transmission-card';
    card.setAttribute('data-station', 'transmission');
    card.setAttribute('aria-label', `Station ${transData.index}: ${transData.name}`);
    card.setAttribute('hidden', '');

    const commandsMarkup = (terminal.commands || []).map((c) => `
      <div class="terminal-command-line">
        <span class="terminal-prompt" aria-hidden="true">${terminal.hostname}:~$</span>
        <span class="terminal-cmd">${c.cmd}</span>
      </div>
      <div class="terminal-output-line">${c.output}</div>
    `).join('');

    const channelsMarkup = channels.map((ch) => {
      const downloadAttr = ch.isDownload ? `download="${ch.url.split('/').pop() || 'resume.pdf'}"` : '';
      const targetAttr = !ch.isDownload && !ch.url.startsWith('mailto:') ? 'target="_blank" rel="noopener noreferrer"' : '';

      return `
        <a href="${ch.url}" class="channel-card" ${downloadAttr} ${targetAttr} title="${ch.title}">
          <div class="channel-header">
            <span class="channel-icon" aria-hidden="true">${ch.icon}</span>
            <h3 class="channel-title">${ch.title}</h3>
            <span class="channel-arrow" aria-hidden="true">${ch.isDownload ? '↓' : '↗'}</span>
          </div>
          <p class="channel-desc">${ch.desc}</p>
        </a>
      `;
    }).join('');

    card.innerHTML = `
      <div class="station-badge">
        <span class="badge-dot" aria-hidden="true"></span>
        <span>STATION ${transData.index} // ${transData.name} PROTOCOL</span>
      </div>
      <h2 class="hero-name">${transData.name}</h2>
      <div class="hero-role">
        <span class="hero-title">${transData.subtitle}</span>
      </div>
      <div class="transmission-layout">
        <div class="terminal-box" aria-label="Simulated Cloud Terminal">
          <div class="terminal-header">
            <div class="terminal-dots" aria-hidden="true">
              <span class="terminal-dot dot-red"></span>
              <span class="terminal-dot dot-yellow"></span>
              <span class="terminal-dot dot-green"></span>
            </div>
            <span class="terminal-hostname">${terminal.hostname}</span>
            <span class="terminal-status-pill">STATUS: SECURE</span>
          </div>
          <div class="terminal-body">
            ${commandsMarkup}
            <div class="terminal-cursor-line" aria-hidden="true">
              <span class="terminal-prompt">${terminal.hostname}:~$</span>
              <span class="terminal-cursor">_</span>
            </div>
          </div>
        </div>
        <div class="channels-grid">
          ${channelsMarkup}
        </div>
      </div>
    `;

    this.stationContainer.appendChild(card);
  }

  /**
   * Opens the accessible Architecture Deep-Dive modal dialog
   * @param {Object} project
   * @param {HTMLElement} [triggerElement]
   * @private
   */
  _openArchitectureModal(project, triggerElement = null) {
    this._closeArchitectureModal();

    if (!this.container || typeof document === 'undefined') return;

    const titleId = `modal-title-${project.id}`;
    const modal = document.createElement('div');
    modal.className = 'architecture-modal architecture-modal-overlay';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', titleId);
    modal.setAttribute('aria-label', `Architecture Deep-Dive: ${project.title}`);

    const tagsMarkup = (project.tags || []).map((t) => `<span class="tag-chip">${t}</span>`).join('');
    const ghMarkup = project.github
      ? `<a href="${project.github}" target="_blank" rel="noopener noreferrer" class="btn btn-github btn-sm" title="View Source on GitHub">
           <span>GitHub Repository</span>
           <span class="btn-icon" aria-hidden="true">↗</span>
         </a>`
      : '';

    modal.innerHTML = `
      <div class="architecture-modal-content">
        <header class="modal-header">
          <div class="modal-badge-group">
            <span class="project-badge">${project.badge}</span>
            <span class="status-pill status-production">PRODUCTION</span>
          </div>
          <button type="button" class="modal-close-btn" aria-label="Close modal">✕</button>
        </header>
        <h3 id="${titleId}" class="modal-title">${project.title}</h3>
        <p class="modal-full-desc">${project.fullDesc || project.shortDesc}</p>
        <div class="modal-tags">
          ${tagsMarkup}
        </div>
        <div class="modal-actions">
          ${ghMarkup}
        </div>
      </div>
    `;

    const closeBtn = modal.querySelector('.modal-close-btn');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => this._closeArchitectureModal());
    }

    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        this._closeArchitectureModal();
      }
    });

    this._modalTriggerElement = triggerElement;
    this._modalKeyHandler = (e) => {
      if (e.key === 'Escape') {
        this._closeArchitectureModal();
        return;
      }

      if (e.key === 'Tab') {
        trapFocus(modal, e);
      }
    };
    window.addEventListener('keydown', this._modalKeyHandler);

    if (this.stationContainer) {
      this._previousContainerOverflow = this.stationContainer.style.overflow;
      this.stationContainer.style.overflow = 'hidden';
    }

    if (this.scrollEngine) {
      this.scrollEngine.setLocked(true);
    }

    this.container.appendChild(modal);
    this.activeModal = modal;

    if (closeBtn && typeof closeBtn.focus === 'function') {
      closeBtn.focus();
    }
  }

  /**
   * Closes active architecture modal and cleans up listeners
   * @private
   */
  _closeArchitectureModal() {
    if (this._modalKeyHandler) {
      window.removeEventListener('keydown', this._modalKeyHandler);
      this._modalKeyHandler = null;
    }

    if (this.activeModal) {
      this.activeModal.remove();
      this.activeModal = null;
    }

    if (this.scrollEngine) {
      this.scrollEngine.setLocked(false);
    }

    if (this.stationContainer) {
      this.stationContainer.style.overflow = this._previousContainerOverflow || '';
      this._previousContainerOverflow = null;
    }

    if (this._modalTriggerElement && typeof this._modalTriggerElement.focus === 'function') {
      this._modalTriggerElement.focus();
      this._modalTriggerElement = null;
    }
  }

  /**
   * Opens the holographic Bio pop-up projected from the CRT TV
   * @param {HTMLElement|null} triggerElement Element that triggered the opening (for focus restoration)
   */
  openBioHologram(triggerElement = null) {
    this.isBioHologramOpen = true;
    if (this.scrollEngine) {
      this.scrollEngine.setLocked(true);
      // Freeze or reset any in-flight descent target so hologram overlay remains open and usable
      if (this.getActiveStation().id === 'gateway') {
        this.scrollEngine.targetProgress = 0.20;
        this.scrollEngine.currentProgress = 0.20;
        if (this.journeyState) {
          this.journeyState.setProgress(0.20);
        }
      } else {
        this.scrollEngine.freeze();
      }
    }
    this._hologramTriggerElement = triggerElement || (typeof document !== 'undefined' ? document.activeElement : null);
    if (!this._hologramTriggerElement || (typeof document !== 'undefined' && this._hologramTriggerElement === document.body)) {
      this._hologramTriggerElement = this.canvas;
    }
    if (this.gatewayAct) {
      this.gatewayAct.setBioHologramOpen(true);
    }
    const gatewayCard = this.stationContainer?.querySelector('.station-card.gateway-card');
    if (gatewayCard) {
      this.bioHologram?.open();
      this.asciiPortrait?.open();
      gatewayCard.removeAttribute('inert');
      gatewayCard.removeAttribute('aria-hidden');
      gatewayCard.setAttribute('role', 'dialog');
      gatewayCard.setAttribute('aria-modal', 'true');
      const closeBtn = gatewayCard.querySelector('.card-close-btn');
      if (closeBtn && typeof closeBtn.focus === 'function') {
        closeBtn.focus();
      }
    }
    this._updateHologramBeam();
    if (this.idleManager) {
      this.idleManager.recordActivity();
    }
    this._resumeLoop();
  }

  /**
   * Closes the holographic Bio pop-up
   */
  closeBioHologram() {
    if (!this.isBioHologramOpen) return;
    this.isBioHologramOpen = false;
    if (this.scrollEngine) {
      this.scrollEngine.setLocked(false);
    }
    if (this.gatewayAct) {
      this.gatewayAct.setBioHologramOpen(false);
    }
    const gatewayCard = this.stationContainer?.querySelector('.station-card.gateway-card');
    if (gatewayCard) {
      this.bioHologram?.close();
      this.asciiPortrait?.close();
      gatewayCard.setAttribute('inert', '');
      gatewayCard.setAttribute('aria-hidden', 'true');
    }
    if (this._hologramTriggerElement && typeof this._hologramTriggerElement.focus === 'function') {
      this._hologramTriggerElement.focus();
      this._hologramTriggerElement = null;
    } else if (typeof document !== 'undefined' && document.activeElement && gatewayCard?.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    if (this.idleManager) {
      this.idleManager.recordActivity();
    }
    this._resumeLoop();
  }

  /**
   * Toggles the holographic Bio pop-up open/closed
   */
  toggleBioHologram() {
    if (this.isBioHologramOpen) {
      this.closeBioHologram();
    } else {
      this.openBioHologram();
    }
  }

  /** Advances the projected plane and light cone without measuring animated DOM. */
  _updateHologramBeam(delta = 0.016) {
    if (!this.bioHologram?.isVisible() || !this.camera || !this.gatewayAct) return;
    this.bioHologram.update({
      delta,
      pointer: this.view,
      camera: this.camera,
      source: this.gatewayAct.getTvScreenWorldPosition(),
      idle: this.idleManager?.getSpeedFactor() === 0,
      speedFactor: this.idleManager ? this.idleManager.getSpeedFactor() : 1
    });
    this.asciiPortrait?.update({ delta, pointer: this._hasPointer ? this.pointer : null });
  }

  /**
   * Toggles visibility of station cards based on the currently active station
   * @private
   */
  _updateStationVisibility() {
    if (!this.stationContainer) return;

    const activeStation = this.getActiveStation();
    const cards = this.stationContainer.querySelectorAll('.station-card');
    cards.forEach((card) => {
      const stationId = card.getAttribute('data-station');
      if (stationId === activeStation.id) {
        card.classList.add('active');
        card.removeAttribute('hidden');
      } else {
        card.classList.remove('active');
        card.setAttribute('hidden', '');
      }
    });
    this._syncArsenalCard();

    if (this.journeyState) {
      this._updateJourneyCardVisibility(this.journeyState.getProgress());
    }
  }

  /**
   * Shows the Arsenal card on its own Station, and in the Blue Branch whenever the
   * surveillance room is unavailable (failed or timed-out model).
   * @private
   */
  _syncArsenalCard() {
    const card = this.stationContainer?.querySelector('.station-card[data-station="arsenal"]');
    if (!card) return;
    const visible = this._arsenalFallback || this.getActiveStation().id === 'arsenal';
    card.hidden = !visible;
    card.classList.toggle('active', visible);
  }

  /**
   * Synchronizes station card visibility windows with continuous journey progress
   * @param {number} progress
   * @private
   */
  _updateJourneyCardVisibility(progress) {
    if (!this.stationContainer) return;
    const gatewayCard = this.stationContainer.querySelector('.station-card[data-station="gateway"]');
    if (!gatewayCard) return;

    const isGatewayActiveStation = this.getActiveStation().id === 'gateway';

    if (isGatewayActiveStation && progress <= 0.25) {
      gatewayCard.classList.add('active');
      gatewayCard.classList.remove('faded');
      gatewayCard.hidden = Boolean(this.bioHologram && !this.bioHologram.isVisible());
    } else if (isGatewayActiveStation && progress > 0.25 && progress <= 0.42) {
      if (this.isBioHologramOpen) {
        this.closeBioHologram();
      }
      gatewayCard.classList.add('active');
      gatewayCard.classList.add('faded');
      gatewayCard.removeAttribute('hidden');
    } else {
      if (this.isBioHologramOpen) {
        this.closeBioHologram();
      }
      gatewayCard.classList.remove('active');
      gatewayCard.classList.remove('faded');
      gatewayCard.setAttribute('hidden', '');
    }

    // Scrolling back up to the armchairs view restores choice gate and enables re-selection
    if (progress <= 0.24 && this.journeyState && this.journeyState.getBranch() !== 'unselected') {
      this.journeyState.resetBranch();
      if (this.pillChoiceAct) {
        this.pillChoiceAct.resetSelection();
      }
    }
  }

  /**
   * Safely initializes Three.js scene, topology graph, and idle manager
   * @private
   */
  _initThree() {
    this.scene = new THREE.Scene();

    const width = typeof window !== 'undefined' ? window.innerWidth : 800;
    const height = typeof window !== 'undefined' ? window.innerHeight : 600;

    const activeStation = this.getActiveStation();
    const initCamPos = activeStation?.camera?.position || { x: 0, y: 0, z: 16 };
    const initCamTarget = activeStation?.camera?.target || { x: 0, y: 0, z: 0 };

    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
    this.camera.position.set(initCamPos.x, initCamPos.y, initCamPos.z);
    this._targetCamPos.set(initCamPos.x, initCamPos.y, initCamPos.z);
    this._targetCamLookAt.set(initCamTarget.x, initCamTarget.y, initCamTarget.z);
    this._currentCamLookAt.set(initCamTarget.x, initCamTarget.y, initCamTarget.z);
    this.camera.lookAt(this._currentCamLookAt);

    // Initialize WebGLRenderer with graceful fallback for headless test environments
    try {
      const gl = typeof this.canvas.getContext === 'function' &&
        (this.canvas.getContext('webgl2') || this.canvas.getContext('webgl'));

      if (gl) {
        this.renderer = new THREE.WebGLRenderer({
          canvas: this.canvas,
          alpha: true,
          antialias: true,
          powerPreference: 'high-performance'
        });
        this.renderer.setSize(width, height);
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        RectAreaLightUniformsLib.init();
        this.renderer.toneMappingExposure = 1.05;
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.VSMShadowMap;
        const studio = new RoomEnvironment();
        const pmrem = new THREE.PMREMGenerator(this.renderer);
        this._studioEnvironment = pmrem.fromScene(studio, 0.04);
        this.scene.environment = this._studioEnvironment.texture;
        this.scene.environmentIntensity = 0.45;
        studio.dispose();
        pmrem.dispose();
        this.renderer.setPixelRatio(Math.min(typeof window !== 'undefined' ? window.devicePixelRatio : 1, 1.75));
      } else {
        this.renderer = null;
      }
    } catch {
      this.renderer = null;
    }

    // Minimal semantic canvas placeholder maintaining visual presence per AGENTS.md § 1
    // until Ticket 03 wires Act 0 (Hitchhiker Foundation)
    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.9);
    this.ambientLight.name = 'AmbientLight';
    this.scene.add(this.ambientLight);

    const placeholderGeo = new THREE.IcosahedronGeometry(1.2, 1);
    const placeholderMat = new THREE.MeshBasicMaterial({
      color: 0x0284c7,
      wireframe: true,
      transparent: true,
      opacity: 0.2
    });
    this.placeholderMesh = new THREE.Mesh(placeholderGeo, placeholderMat);
    this.placeholderMesh.name = 'JourneyPlaceholder';
    this.scene.add(this.placeholderMesh);

    // Initialize AssetLibrary, JourneyScene, GatewayAct, and "DON'T PANIC" Loader when enabled
    if (this.enableLoader) {
      this.canvas.tabIndex = 0;
      this.canvas.setAttribute('role', 'group');
      this.canvas.setAttribute('aria-label', 'Interactive 3D scene. Enter opens the TV. At the pill choice, use Left or Right then Enter.');
      this.assetLibrary = new AssetLibrary();
      this.journeyScene = new JourneyScene({ scene: this.scene });
      this.gatewayAct = new GatewayAct({ scene: this.scene, camera: this.camera, hologramLight: this.hologramLight });
      this.pillChoiceAct = new PillChoiceAct({
        scene: this.scene,
        camera: this.camera,
        roomPosition: this.gatewayAct.roomPosition,
        canvas: this.canvas,
        onSelect: (branch) => {
          if (this.journeyState) {
            this.journeyState.selectBranch(branch);
          }
          if (this.idleManager) {
            this.idleManager.recordActivity();
          }
          this._resumeLoop();
        }
      });
      this.experiencesAct = new ExperiencesAct({
        container: this.container, scene: this.scene, camera: this.camera, renderer: this.renderer, canvas: this.canvas,
        projects: this.stations.find(station => station.id === 'lab').projects,
        wake: () => { this.idleManager?.recordActivity(); this._resumeLoop(); }
      });
      const experiencesPrepCam = this.camera.clone();
      experiencesPrepCam.layers?.enable?.(1);
      const expPose = this.experiencesAct.getCameraPose(this._scratchBranchPose);
      experiencesPrepCam.position.copy(expPose.position);
      experiencesPrepCam.lookAt(expPose.target);
      const experiencesReady = this.experiencesAct.prepare(experiencesPrepCam);
      this.harnessAct = new HarnessAct({
        container: this.container, scene: this.scene, camera: this.camera, renderer: this.renderer, canvas: this.canvas,
        wake: () => { this.idleManager?.recordActivity(); this._resumeLoop(); }
      });
      this.camera.position.copy(this.gatewayAct.act0CamPos);
      this._currentCamLookAt.copy(this.gatewayAct.act0LookAt);
      this.camera.lookAt(this._currentCamLookAt);

      // Preload critical models, textures, and shaders in full during the loader screen
      const criticalModels = [
        './models/the_hitchhikers_guide_to_the_galaxy.glb',
        './models/the_matrix_white_room.glb',
        './models/hand.glb',
        './models/robotic_hand.glb',
        './models/surveillance_room.glb'
      ];
      const criticalAssets = this.assetLibrary.preloadCritical(criticalModels, { timeoutMs: 20000 });
      // Show the book as soon as it arrives, independently of the larger models.
      const bookReady = this.assetLibrary.load(criticalModels[0], { timeoutMs: 20000 }).then(book => {
        if (book && !this.isDestroyed && this.journeyScene) {
          this.journeyScene.setHitchhikerModel(book);
          if (this.placeholderMesh && this.scene) {
            this.scene.remove(this.placeholderMesh);
          }
          if (this.idleManager) this.idleManager.recordActivity();
          this._resumeLoop();
        }
      });
      const assetPromise = Promise.all([criticalAssets, bookReady, experiencesReady])
        .then(async ([models]) => {
          if (this.isDestroyed) return;
          const [, room, humanHand, roboticHand, surveillanceRoom] = models || [];
          if (room && this.gatewayAct) this.gatewayAct.setWhiteRoomModel(room);
          if (humanHand && this.pillChoiceAct) this.pillChoiceAct.setHumanHandModel(humanHand);
          if (roboticHand && this.pillChoiceAct) this.pillChoiceAct.setRoboticHandModel(roboticHand);
          if (surveillanceRoom && this.harnessAct) this.harnessAct.setRoomModel(surveillanceRoom);

          const maxAniso = resolveMaxAnisotropy(this.renderer, 16);
          applySceneAnisotropy(this.scene, maxAniso);

          if (this.renderer && this.pillChoiceAct) {
            // Keep the loader's book frame intact while hidden scene variants compile and upload.
            this._isPreparingScene = true;
            try {
              const preparationCamera = this.camera.clone();
              preparationCamera.position.copy(this.gatewayAct.act1EntranceCamPos);
              preparationCamera.lookAt(this.gatewayAct.act1EntranceLookAt);
              this.gatewayAct.prepare(this.renderer, preparationCamera);
              preparationCamera.position.copy(this.gatewayAct.act1InteriorCamPos);
              preparationCamera.lookAt(this.gatewayAct.act1InteriorLookAt);
              await this.pillChoiceAct.prepare(this.renderer, preparationCamera);
              if (this.harnessAct) {
                const harnessPose = this.harnessAct.getCameraPose(this._scratchBranchPose);
                preparationCamera.position.copy(harnessPose.position);
                preparationCamera.lookAt(harnessPose.target);
                await this.harnessAct.prepare(this.renderer, preparationCamera);
              }
              if (!this.isDestroyed) this.renderer.render(this.scene, this.camera);
            } finally {
              this._isPreparingScene = false;
            }
          }
          if (this.idleManager) this.idleManager.recordActivity();
          this._resumeLoop();
        })
        .catch(error => {
          if (!this.isDestroyed) {
            console.warn('[PortfolioApp] Scene preparation unavailable:', error);
            this._resumeLoop();
          }
        });

      // Initialize Loader UI and Controller if container exists
      if (this.container && typeof document !== 'undefined') {
        this.loaderUI = new LoaderUI();
        this.loaderUI.mount(this.container);

        this.loaderController = new LoaderController({
          minDwellMs: 4000,
          maxTimeoutMs: 22000,
          assetPromise,
          requireClick: true
        });

        if (this.loaderUI) {
          this.loaderUI.onEnter(() => {
            this.loaderController.complete();
          });
        }

        this.loaderController.onProgress((state) => {
          if (this.loaderUI) {
            this.loaderUI.update(state);
          }
        });

        this.loaderController.onComplete(() => {
          // Fetch the portrait sprites now, so the first opening does not wait for them.
          this.asciiPortrait?.load();
          if (this.scrollEngine) {
            this.scrollEngine.setLocked(false);
          }
          if (this.loaderUI) {
            this.loaderUI.dismiss().then(() => {
              this.loaderUI = null;
            });
          }
          // Smooth zoom-through from Hitchhiker Guide into Matrix White Room upon loader completion
          if (this.scrollEngine && this.journeyState && this.journeyState.getProgress() < 0.2) {
            this.scrollEngine.scrollTo(0.2);
            if (this.idleManager) {
              this.idleManager.recordActivity();
            }
            this._resumeLoop();
          }
        });

        this.loaderController.start();
      }
    }

    // Initialize JourneyState, ScrollEngine, Minimal HUD, and Credits Dialog (Ticket 04)
    if (this.enableJourney && this.container && typeof document !== 'undefined') {
      this.journeyState = new JourneyState();
      this.journeyState.onProgress((progress) => {
        this._updateJourneyCardVisibility(progress);
      });
      this.journeyState.onBranch((branch) => {
        if (branch === 'unselected' && this.pillChoiceAct) {
          this.pillChoiceAct.resetSelection();
        } else if (this.pillChoiceAct && this.pillChoiceAct.selectedBranch !== branch) {
          this.pillChoiceAct.selectBranch(branch);
        }
        if (branch !== 'unselected' && this.enableLoader && this.getActiveStation().id === 'gateway' &&
            this.journeyState.getProgress() >= 0.30 && this.scrollEngine) {
          this.scrollEngine.scrollTo(0.60);
        }
        if (this.journeyHud) {
          this.journeyHud.update();
        }
        this._updateHudStationState();
        if (this.idleManager) {
          this.idleManager.recordActivity();
        }
        this._resumeLoop();
      });
      this._updateHudStationState();
      this.scrollEngine = new ScrollEngine({
        journeyState: this.journeyState,
        snapPoints: [0.20, 0.45, 0.70, 0.95],
        snapMode: true,
        hasScrollHeadroom: (dir) => this._canScrollInDirection(dir),
        onSnap: (_targetIndex, nextProgress) => {
          if (
            this.enableLoader &&
            this.getActiveStation().id === 'gateway' &&
            this.journeyState &&
            this.journeyState.getBranch() === 'unselected' &&
            nextProgress > 0.38
          ) {
            this.scrollEngine.scrollTo(0.38);
          }
        }
      });
      if (this.loaderController && !this.loaderController.isCompleted()) {
        this.scrollEngine.setLocked(true);
      }
      this.creditsDialog = new CreditsDialog({
        onLockScroll: (locked) => {
          if (this.scrollEngine) this.scrollEngine.setLocked(locked);
        },
        onOpenModal: () => {
          this.activeModal = 'credits';
        },
        onCloseModal: () => {
          if (this.activeModal === 'credits') {
            this.activeModal = null;
          }
        }
      });
      this.journeyHud = new JourneyHud({
        container: this.container,
        journeyState: this.journeyState,
        onOpenCredits: () => {
          if (this.creditsDialog) {
            const trigger = this.container.querySelector('.btn-credits-trigger');
            this.creditsDialog.open(trigger);
          }
        }
      });
      this.journeyHud.mount();

      if (this.hudNav) {
        this.container.setAttribute('data-journey-active', 'true');
      }
    }

    // 3D scene topology placeholder (superseded by Journey scrollytelling acts in Phase 2)
    this.topology = null;

    // Initialize 5s slow-motion idle power damping
    this.idleManager = new IdleManager({
      idleTimeoutMs: 5000,
      onWake: () => this._resumeLoop()
    });

    // Event listeners
    this._onResize = () => {
      if (!this.camera || typeof window === 'undefined') return;
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();

      if (this.renderer) {
        this.renderer.setSize(w, h);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
      }
      this.bioHologram?.resize();
      this.asciiPortrait?.resize();
      if (this.topology && typeof this.topology.onResize === 'function') {
        this.topology.onResize();
      }
      if (this.idleManager) {
        this.idleManager.recordActivity();
      }
      this._resumeLoop();
    };

    this._onPointerMove = (e) => {
      this._updatePointerFromClient(e.clientX, e.clientY, { steersView: e.pointerType !== 'touch' });
      if (this.gatewayAct && this.pointer && this.camera && this.getActiveStation().id === 'gateway') {
        const prog = this.journeyState ? this.journeyState.getProgress() : 0;
        const isLoaderDone = !this.loaderController || this.loaderController.isCompleted();
        if (isLoaderDone && prog >= 0.19 && prog <= 0.26) {
          const isTv = this.gatewayAct.isTvIntersected(this.pointer, this.camera);
          if (isTv && !this.isBioHologramOpen) {
            document.body.style.cursor = 'pointer';
          } else if (document.body.style.cursor === 'pointer' && !e.target?.closest?.('a, button, .interactive')) {
            document.body.style.cursor = '';
          }
        } else if (document.body.style.cursor === 'pointer' && !e.target?.closest?.('a, button, .interactive')) {
          document.body.style.cursor = '';
        }
      }
    };

    this._onPointerLeave = (e) => {
      if (document.body.style.cursor === 'pointer') {
        document.body.style.cursor = '';
      }
      this._clearPointer();
      // A mouse that leaves lets the view recentre; a lifted finger leaves it where the tilt put it
      if (e?.pointerType !== 'touch') this.view = { x: 0, y: 0 };
    };

    this._onKeyDown = (e) => {
      if (!e || !e.key || e.repeat || this.activeModal) return;
      if (this.experiencesAct?.hasOpenSelection()) {
        if (e.key === 'Escape') {
          this.experiencesAct.close();
        } else if (e.key === 'Tab') {
          trapFocus(this.experiencesAct.host, e);
        }
        return;
      }
      if (this.isBioHologramOpen) {
        if (e.key === 'Escape') {
          this.closeBioHologram();
        } else if (e.key === 'Tab') {
          const gatewayCard = this.stationContainer?.querySelector('.station-card.gateway-card');
          if (gatewayCard) {
            trapFocus(gatewayCard, e);
          }
        }
        return;
      }
      if (e.target === this.canvas && !e.ctrlKey && !e.metaKey) {
        const progress = this.journeyState?.getProgress() || 0;
        if (e.key === 'Enter' && progress >= 0.19 && progress <= 0.26 &&
            (!this.loaderController || this.loaderController.isCompleted())) {
          e.preventDefault();
          this.openBioHologram(this.canvas);
          return;
        }
        if (this.pillChoiceAct?.handleKeyDown(e)) {
          this.idleManager?.recordActivity();
          this._resumeLoop();
          return;
        }
      }
      let direction = 0;
      if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        direction = 1;
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        direction = -1;
      }
      if (direction !== 0) {
        if (this._canScrollInDirection(direction)) return;
        this._triggerSequentialNav(direction);
      }
    };

    this._onWheel = (e) => {
      if (!e || typeof e.deltaY !== 'number' || this._isNavigationBlocked()) return;
      if (e.ctrlKey || e.metaKey) return;
      if (Math.abs(e.deltaY) < 15) return;
      const direction = e.deltaY > 0 ? 1 : -1;
      if (this._canScrollInDirection(direction)) return;
      this._triggerSequentialNav(direction);
    };

    this._onFocusIn = () => {
      if (this.idleManager) {
        this.idleManager.recordActivity();
      }
      this._resumeLoop();
    };

    this._onTouchStart = (e) => {
      if (this._isNavigationBlocked()) return;
      // Multi-touch gestures (e.g. pinch-to-zoom) must not trigger station swipe navigation
      if (e.touches && e.touches.length === 1) {
        const isFromHUD = e.target && typeof e.target.closest === 'function' && e.target.closest('.hud-nav');
        if (!isFromHUD) {
          this._touchStartX = e.touches[0].clientX;
          this._touchStartY = e.touches[0].clientY;
          this._touchStartCanScrollDown = this._canScrollInDirection(1);
          this._touchStartCanScrollUp = this._canScrollInDirection(-1);
        } else {
          this._touchStartX = null;
          this._touchStartY = null;
          this._touchStartCanScrollDown = false;
          this._touchStartCanScrollUp = false;
        }
        this._updatePointerFromClient(e.touches[0].clientX, e.touches[0].clientY, { steersView: false });
      } else {
        this._touchStartX = null;
        this._touchStartY = null;
        this._touchStartCanScrollDown = false;
        this._touchStartCanScrollUp = false;
      }
    };

    this._onTouchMove = (e) => {
      if (this._isNavigationBlocked()) return;
      if (e.touches && e.touches.length > 0) {
        const touch = e.touches[0];
        this._updatePointerFromClient(touch.clientX, touch.clientY, { steersView: false });
      }
    };

    this._onTouchEnd = (e) => {
      if (this._isNavigationBlocked()) return;
      // If there are still active touches (e.g. multi-touch lift), cancel gesture navigation
      if (e.touches && e.touches.length > 0) {
        this._touchStartX = null;
        this._touchStartY = null;
        this._touchStartCanScrollDown = false;
        this._touchStartCanScrollUp = false;
        this._clearPointer();
        return;
      }

      const SWIPE_MIN_DISTANCE_PX = 50;
      const VERTICAL_DOMINANCE_RATIO = 1.5;
      const HORIZONTAL_DOMINANCE_RATIO = 1.2;

      if (this._touchStartY !== null) {
        let endX = null;
        let endY = null;
        if (e.changedTouches && e.changedTouches.length > 0) {
          endX = e.changedTouches[0].clientX;
          endY = e.changedTouches[0].clientY;
        } else if (e.touches && e.touches.length > 0) {
          endX = e.touches[0].clientX;
          endY = e.touches[0].clientY;
        }

        if (typeof endY === 'number' && typeof this._touchStartY === 'number') {
          const diffY = endY - this._touchStartY;
          const diffX = (typeof endX === 'number' && typeof this._touchStartX === 'number')
            ? endX - this._touchStartX
            : 0;

          if (Math.abs(diffY) >= SWIPE_MIN_DISTANCE_PX && Math.abs(diffY) > Math.abs(diffX) * VERTICAL_DOMINANCE_RATIO) {
            const direction = diffY < 0 ? 1 : -1;
            const canScrollAtStart = direction > 0 ? this._touchStartCanScrollDown : this._touchStartCanScrollUp;
            if (!canScrollAtStart && !this._canScrollInDirection(direction)) {
              this._triggerSequentialNav(direction);
            }
          } else if (Math.abs(diffX) >= SWIPE_MIN_DISTANCE_PX && Math.abs(diffX) > Math.abs(diffY) * HORIZONTAL_DOMINANCE_RATIO) {
            const direction = diffX < 0 ? 1 : -1;
            this._triggerSequentialNav(direction);
          }
        }
        this._touchStartX = null;
        this._touchStartY = null;
        this._touchStartCanScrollDown = false;
        this._touchStartCanScrollUp = false;
      }
      this._clearPointer();
    };

    this._onTouchCancel = () => {
      this._touchStartX = null;
      this._touchStartY = null;
      this._touchStartCanScrollDown = false;
      this._touchStartCanScrollUp = false;
      this._clearPointer();
    };

    this._onPointerDown = (e) => {
      if (typeof window === 'undefined') return;
      if (e && typeof e.clientX === 'number' && typeof e.clientY === 'number') {
        this._updatePointerFromClient(e.clientX, e.clientY, { steersView: e.pointerType !== 'touch' });
      } else {
        if (this.idleManager) {
          this.idleManager.recordActivity();
        }
        this._resumeLoop();
      }

      // Check CRT TV click to toggle Bio Hologram pop-up
      if (this.gatewayAct && this.pointer && this.camera && this.getActiveStation().id === 'gateway') {
        const prog = this.journeyState ? this.journeyState.getProgress() : 0;
        const isLoaderDone = !this.loaderController || this.loaderController.isCompleted();
        if (isLoaderDone && prog >= 0.19 && prog <= 0.26) {
          const isTvHit = this.gatewayAct.isTvIntersected(this.pointer, this.camera);
          if (isTvHit) {
            this.toggleBioHologram();
            if (this.idleManager) {
              this.idleManager.recordActivity();
            }
            this._resumeLoop();
            return;
          }
        }
      }

      // Check click outside card to dismiss Bio Hologram
      if (this.isBioHologramOpen && e && e.target && typeof e.target.closest === 'function') {
        if (!e.target.closest('.station-card.gateway-card')) {
          this.closeBioHologram();
        }
      }

      // Check Pill Choice raycast click when in Gateway station
      if (this.pillChoiceAct && this.pointer && this.getActiveStation().id === 'gateway' && !this.isBioHologramOpen) {
        const clickedPill = this.pillChoiceAct.handlePointerClick(this.pointer);
        if (clickedPill) {
          if (this.journeyState) {
            this.journeyState.selectBranch(clickedPill);
          }
          if (this.idleManager) {
            this.idleManager.recordActivity();
          }
          this._resumeLoop();
        }
      }

      if (this.topology && typeof this.topology.triggerPulse === 'function') {
        this.topology.triggerPulse(null, 1.0);
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this._onResize);
      window.addEventListener('pointermove', this._onPointerMove);
      window.addEventListener('pointerleave', this._onPointerLeave);
      window.addEventListener('pointerdown', this._onPointerDown);
      window.addEventListener('focusin', this._onFocusIn);
      window.addEventListener('keydown', this._onKeyDown);
      window.addEventListener('wheel', this._onWheel, { passive: true });
      window.addEventListener('touchstart', this._onTouchStart, { passive: true });
      window.addEventListener('touchmove', this._onTouchMove, { passive: true });
      window.addEventListener('touchend', this._onTouchEnd);
      window.addEventListener('touchcancel', this._onTouchCancel);

      // On a phone the finger does not steer the view: holding and turning the phone does
      this.tiltInput = new TiltInput({
        onTilt: (view) => {
          const turn = Math.hypot(view.x - this._tiltWokeAt.x, view.y - this._tiltWokeAt.y);
          const realTurn = turn >= TILT_WAKE && this._viewMovesScene();
          // A hand's sway is followed while the scene runs. Once it has gone idle only a real turn
          // counts, so the sway cannot keep the camera from coming to rest.
          if (!realTurn && this.idleManager?.isIdle()) return;
          this.view = view;
          this._tiltSteers = true;
          if (!realTurn) return;
          this._tiltWokeAt = view;
          this.idleManager?.recordActivity();
          this._resumeLoop();
        }
      });
      this.tiltInput.start();
    }

    // Start render animation loop
    this._startLoop();
  }

  /**
   * Starts the requestAnimationFrame loop
   * @private
   */
  _startLoop() {
    if (this._isLoopRunning || this.isDestroyed) return;
    this._isLoopRunning = true;
    this._lastFrameTime = typeof performance !== 'undefined' ? performance.now() : Date.now();

    this._renderFrame = (currentTime) => {
      if (this.isDestroyed) {
        this._isLoopRunning = false;
        return;
      }

      const frameDelta = Math.max(0, (currentTime - this._lastFrameTime) / 1000);
      const delta = Math.min(frameDelta, .1);
      this._lastFrameTime = currentTime;

      this.hologramLight.advance(delta);

      const activeStation = this.getActiveStation();
      const isGatewayStation = activeStation.id === 'gateway';
      const currentProgress = this.journeyState ? this.journeyState.getProgress() : 0;
      const activeBranchMode = this._syncBranchCamera(activeStation, currentProgress, delta, frameDelta);

      const shouldAdvanceWaypoint = !activeBranchMode && (this._isCameraTransitioning || (!isGatewayStation && this.camera && this.camera.position.distanceToSquared(this._targetCamPos) > 0.0001));
      if (this.camera && shouldAdvanceWaypoint && !this._cameraFlight && !activeBranchMode) {
        const camLerp = Math.min(1.0, Math.max(0.01, delta * 3.5));
        this.camera.position.lerp(this._targetCamPos, camLerp);
        this._currentCamLookAt.lerp(this._targetCamLookAt, camLerp);
        this.camera.lookAt(this._currentCamLookAt);

        const distPosSq = this.camera.position.distanceToSquared(this._targetCamPos);
        const distLookSq = this._currentCamLookAt.distanceToSquared(this._targetCamLookAt);

        if (distPosSq < 0.01 && distLookSq < 0.01) {
          this.camera.position.copy(this._targetCamPos);
          this._currentCamLookAt.copy(this._targetCamLookAt);
          this.camera.lookAt(this._currentCamLookAt);
          this._isCameraTransitioning = false;
        }

        if (this.gatewayAct && isGatewayStation && typeof this.gatewayAct.rebaseCamera === 'function') {
          this.gatewayAct.rebaseCamera(this.camera.position, this._currentCamLookAt);
        }
      }

      if (this.idleManager) {
        this.idleManager.update(delta);
      }

      const speedFactor = this.idleManager ? this.idleManager.getSpeedFactor() : 1.0;

      if (this.placeholderMesh && speedFactor > 0.0001) {
        this.placeholderMesh.rotation.y += delta * 0.15 * speedFactor;
        this.placeholderMesh.rotation.x += delta * 0.08 * speedFactor;
      }

      if (this.gatewayAct && isGatewayStation && !this._isCameraTransitioning && !activeBranchMode) {
        this.gatewayAct.update({
          progress: currentProgress,
          pointer: this.view,
          delta,
          speedFactor,
          branch: this.pillChoiceAct?.selectedBranch,
          selectionProgress: this.pillChoiceAct?.getSelectionProgress() || 0
        });
      }

      if (this.pillChoiceAct && isGatewayStation && !this._isCameraTransitioning && !activeBranchMode) {
        this.pillChoiceAct.update({
          progress: currentProgress,
          pointer: this.pointer || { x: 0, y: 0 },
          delta,
          speedFactor
        });
      }

      const redActive = activeBranchMode === 'red';
      const blueActive = activeBranchMode === 'blue';

      if (this.experiencesAct) {
        this.experiencesAct.setActive(redActive && !this._cameraFlight);
        if (this._lastProjectsActiveAttr !== redActive) {
          this._lastProjectsActiveAttr = redActive;
          this.container?.setAttribute('data-experiences-active', String(redActive));
        }
        this.experiencesAct.update(delta, speedFactor);
      }

      if (this.harnessAct) {
        const blueSettled = blueActive && !this._cameraFlight;
        this.harnessAct.setActive(blueSettled);
        if (this._tiltSteers) this.harnessAct.setViewOffset(this.view);
        if (this._cameraFlight) {
          const flightProgress = this._cameraFlight.elapsed / Math.max(0.001, this._cameraFlight.duration);
          if ((blueActive && flightProgress > 0.35) || this._cameraFlight.leavingBlue) {
            this.harnessAct.setStageVisible(true);
          }
        }
        // The room replaces the DOM Arsenal card only once its model is really on stage
        const roomShown = blueActive && this.harnessAct.ready;
        if (this._lastHarnessActiveAttr !== roomShown) {
          this._lastHarnessActiveAttr = roomShown;
          this.container?.setAttribute('data-harness-active', String(roomShown));
        }
        const needsArsenalFallback = blueActive && !this.harnessAct.ready;
        if (this._arsenalFallback !== needsArsenalFallback) {
          this._arsenalFallback = needsArsenalFallback;
          this._syncArsenalCard();
        }
        this.harnessAct.update(delta, speedFactor);
      }

      if (this.journeyScene) {
        this.journeyScene.update(
          delta,
          speedFactor,
          this.view,
          this.journeyState ? this.journeyState.getProgress() : 0
        );
      }

      if (this.scrollEngine) {
        this.scrollEngine.update(delta);
      }
      if (this.journeyHud) {
        this.journeyHud.update();
      }

      if (this.topology) {
        this.topology.update(delta, speedFactor);
      }

      // Idle Damping GPU throttling & Hidden Tab Freeze (0% GPU + 0% CPU)
      const isHidden = typeof document !== 'undefined' && document.hidden;
      const isTopologyResting = !this.topology || (typeof this.topology.isResting === 'function' ? this.topology.isResting() : true);
      const isGatewayResting = !isGatewayStation || !this.gatewayAct || this.gatewayAct.isResting();
      const isPillChoiceResting = !isGatewayStation || !this.pillChoiceAct || this.pillChoiceAct.isResting();
      const isHarnessResting = !this.harnessAct || this.harnessAct.isResting(speedFactor);
      const isResting =
        (!this.experiencesAct || this.experiencesAct.isResting()) &&
        isHarnessResting &&
        !this._isCameraTransitioning &&
        isTopologyResting &&
        isGatewayResting &&
        isPillChoiceResting &&
        (!this.bioHologram || this.bioHologram.isResting()) &&
        (!this.asciiPortrait || this.asciiPortrait.isResting());
      const shouldSuspend = isHidden || (speedFactor <= 0.0001 && isResting);

      if (this.bioHologram?.isVisible()) {
        this._updateHologramBeam(delta);
      }

      if (!shouldSuspend && !this._isPreparingScene && this.renderer && this.scene && this.camera) {
        this.renderer.render(this.scene, this.camera);
      }

      if (shouldSuspend) {
        // Suspend requestAnimationFrame loop completely to avoid continuous idle CPU wakeups
        this._isLoopRunning = false;
        this._animFrameId = null;
        return;
      }

      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        this._animFrameId = window.requestAnimationFrame(this._renderFrame);
      }
    };

    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      this._animFrameId = window.requestAnimationFrame(this._renderFrame);
    }
  }

  /**
   * Determines which Act 3 branch owns the camera for the given station and timeline progress.
   * @returns {'red' | 'blue' | null}
   * @private
   */
  _resolveBranchMode(activeStation, currentProgress) {
    const isGatewayStation = activeStation?.id === 'gateway';
    const selectedBranch = this.journeyState?.getBranch();
    const inAct3Window = isGatewayStation && currentProgress >= 0.6 && currentProgress < 0.8;
    const isLeavingAct3ToGateway = isGatewayStation &&
      this._branchCameraOwner === null &&
      this.scrollEngine &&
      this.scrollEngine.getTargetProgress() < 0.6;

    if (this.experiencesAct && (activeStation?.id === 'lab' || (inAct3Window && !isLeavingAct3ToGateway && selectedBranch === 'red'))) {
      return 'red';
    }
    if (this.harnessAct && (activeStation?.id === 'arsenal' || (inAct3Window && !isLeavingAct3ToGateway && selectedBranch === 'blue'))) {
      return 'blue';
    }
    return null;
  }

  /**
   * Synchronizes ownership of the shared camera between Gateway and Act 3 branches
   * (Red -> ExperiencesAct, Blue -> HarnessAct), avoiding per-frame allocations once converged.
   * @private
   */
  _syncBranchCamera(activeStation, currentProgress, delta, frameDelta) {
    const isGatewayStation = activeStation.id === 'gateway';
    const branchMode = this._resolveBranchMode(activeStation, currentProgress);
    const activeBranchAct = branchMode === 'red' ? this.experiencesAct : branchMode === 'blue' ? this.harnessAct : null;
    this._projectsCameraOwned = branchMode === 'red';

    if (branchMode !== this._branchCameraOwner) {
      this._branchCameraOwner = branchMode;
      if (activeBranchAct) {
        const pose = activeBranchAct.getCameraPose(this._scratchBranchPose);
        this._startCameraFlight(pose.position, pose.target, branchMode);
      } else if (isGatewayStation && this.gatewayAct) {
        this._startCameraFlight(this.gatewayAct.act1InteriorCamPos, this.gatewayAct.act1InteriorLookAt, null);
      }
    }

    if (activeBranchAct && !this._cameraFlight) {
      const pose = activeBranchAct.getCameraPose(this._scratchBranchPose);
      if (this.camera.position.distanceToSquared(pose.position) > 1e-6) {
        this.camera.position.lerp(pose.position, 1 - Math.exp(-4 * delta));
      } else {
        this.camera.position.copy(pose.position);
      }
      this._currentCamLookAt.copy(pose.target);
      this.camera.lookAt(pose.target);
    }

    // All stations share a camera; the flight owns it until the dolly finishes.
    if (this._cameraFlight) {
      this._advanceCameraFlight(delta);
    }

    return branchMode;
  }

  /** A continuous curved dolly from the actual camera pose, without scene swaps. */
  _startCameraFlight(position, target, branchMode = null) {
    if (!this.camera) return;
    const normalizedMode = branchMode === true ? 'red' : branchMode === false ? null : branchMode;
    const inAct3Branch = normalizedMode === 'red' || normalizedMode === 'blue';
    const leavingBlue = normalizedMode !== 'blue' && Boolean(this.harnessAct?.root?.visible || this.harnessAct?.active);
    const destProgress = this.scrollEngine
      ? this.scrollEngine.getTargetProgress()
      : (this.journeyState?.getProgress() ?? 0.4);

    if (!inAct3Branch && this.getActiveStation().id === 'gateway' && this.pillChoiceAct) {
      this.pillChoiceAct.rootGroup.visible = destProgress >= 0.22;
    }
    const start = this.camera.position.clone();
    const direction = this.camera.getWorldDirection(new THREE.Vector3());
    const startLook = start.clone().addScaledVector(direction, 8);
    const end = position.clone();
    this._targetCamPos.copy(end);
    this._targetCamLookAt.copy(target);

    let backgroundTarget;
    if (normalizedMode === 'red') {
      backgroundTarget = new THREE.Color('#979d9b');
    } else if (normalizedMode === 'blue') {
      backgroundTarget = HARNESS_BG_COLOR.clone();
    } else if (this.getActiveStation().id === 'gateway' && this.gatewayAct) {
      backgroundTarget = destProgress <= 0.25
        ? this.gatewayAct._lightRoomColor.clone()
        : this.gatewayAct._darkRoomColor.clone();
    } else {
      backgroundTarget = new THREE.Color('#060b10');
    }

    let targetFogNear = 100;
    let targetFogFar = 500;
    if (normalizedMode === 'blue') {
      targetFogNear = 26;
      targetFogFar = 64;
    } else if (normalizedMode !== 'red' && destProgress <= 0.1) {
      targetFogNear = 0.77;
      targetFogFar = 2.32;
    } else if (normalizedMode !== 'red' && destProgress <= 0.205 && this.getActiveStation().id === 'gateway') {
      const fogT = Math.max(0, Math.min(destProgress / 0.2, 1.0));
      targetFogNear = 0.77 + fogT * 50;
      targetFogFar = 2.32 + fogT * 200;
    }

    let targetAmbient = null;
    if (normalizedMode === 'blue') {
      targetAmbient = 0.55;
    } else if (leavingBlue) {
      if (this.getActiveStation().id === 'gateway' && this.gatewayAct) {
        let dimT = 0;
        if (destProgress > 0.22 && destProgress <= 0.65) {
          const rawDim = Math.max(0, Math.min((destProgress - 0.22) / 0.13, 1.0));
          dimT = rawDim * rawDim * (3 - 2 * rawDim);
        }
        targetAmbient = 0.12 * (1 - dimT * 0.97);
      } else {
        targetAmbient = 0.9;
      }
    }

    this._cameraFlight = {
      elapsed: 0,
      duration: 1.4,
      startLook,
      target: target.clone(),
      branchMode: normalizedMode,
      projects: inAct3Branch,
      leavingBlue,
      curve: new THREE.CubicBezierCurve3(
        start,
        start.clone().lerp(end, 0.25).add(new THREE.Vector3(0, 1.2, 0)),
        start.clone().lerp(end, 0.7).add(new THREE.Vector3(0, 1.4, 0)),
        end
      ),
      background: this.scene.background?.isColor ? this.scene.background.clone() : new THREE.Color('#060b10'),
      backgroundTarget,
      startFogNear: this.scene.fog ? this.scene.fog.near : targetFogNear,
      startFogFar: this.scene.fog ? this.scene.fog.far : targetFogFar,
      targetFogNear,
      targetFogFar,
      startAmbient: this.ambientLight ? this.ambientLight.intensity : 0.9,
      targetAmbient,
    };
    this._isCameraTransitioning = true;
  }

  _advanceCameraFlight(delta) {
    const flight = this._cameraFlight;
    flight.elapsed += delta;
    const t = THREE.MathUtils.clamp(flight.elapsed / flight.duration, 0, 1);
    const eased = t * t * t * (t * (t * 6 - 15) + 10);
    this.camera.position.copy(flight.curve.getPoint(eased));
    this._currentCamLookAt.lerpVectors(flight.startLook, flight.target, eased);
    this.camera.lookAt(this._currentCamLookAt);
    if (this.scene.background?.isColor) {
      this.scene.background.copy(flight.background).lerp(flight.backgroundTarget, eased);
      this.scene.fog?.color?.copy(this.scene.background);
    }
    if (this.scene.fog) {
      this.scene.fog.near = THREE.MathUtils.lerp(flight.startFogNear, flight.targetFogNear, eased);
      this.scene.fog.far = THREE.MathUtils.lerp(flight.startFogFar, flight.targetFogFar, eased);
    }
    if (this.ambientLight && flight.targetAmbient !== null) {
      this.ambientLight.intensity = THREE.MathUtils.lerp(flight.startAmbient, flight.targetAmbient, eased);
    }
    if (t === 1) {
      this._cameraFlight = null;
      this._isCameraTransitioning = false;
      if (flight.leavingBlue && this.harnessAct) {
        this.harnessAct.setStageVisible(false);
      }
      if (flight.projects && this.pillChoiceAct) this.pillChoiceAct.rootGroup.visible = false;
      if (!flight.projects && this.getActiveStation().id === 'gateway') {
        this.gatewayAct?.rebaseCamera(this.camera.position, this._currentCamLookAt);
      }
    }
  }

  /**
   * Normalizes viewport client coordinates [-1.0 to 1.0], updates topology pointer if present, records activity, and wakes loop
   * @param {number} clientX
   * @param {number} clientY
   * @param {Object} [options]
   * @param {boolean} [options.steersView=true] - False for a finger, which touches but does not steer
   * @private
   */
  _updatePointerFromClient(clientX, clientY, { steersView = true } = {}) {
    if (typeof window === 'undefined') return;
    const width = window.innerWidth || 800;
    const height = window.innerHeight || 600;
    const normX = (clientX / width) * 2 - 1;
    const normY = -(clientY / height) * 2 + 1;
    this.pointer = { x: normX, y: normY };
    this._hasPointer = true;
    if (steersView) this.view = this.pointer;

    if (this.topology && typeof this.topology.setPointer === 'function') {
      this.topology.setPointer(normX, normY);
    }
    if (this.pillChoiceAct && this.getActiveStation().id === 'gateway') {
      this.pillChoiceAct.handlePointerMove(this.pointer);
    }
    if (this.idleManager) {
      this.idleManager.recordActivity();
    }
    this._resumeLoop();
  }

  /**
   * Clears pointer state and wakes loop to animate return to equilibrium
   * @private
   */
  _clearPointer() {
    if (typeof window === 'undefined') return;
    this.pointer = { x: 0, y: 0 };
    this._hasPointer = false;
    if (this.topology && typeof this.topology.setPointer === 'function') {
      this.topology.setPointer(null, null);
    }
    this._resumeLoop();
  }

  /**
   * Whether the scene on screen leans with the view; elsewhere a tilt changes nothing.
   * @private
   */
  _viewMovesScene() {
    if (this._branchCameraOwner) return this._branchCameraOwner === 'blue';
    return this.getActiveStation().id === 'gateway';
  }

  /**
   * Resumes the animation loop if it was suspended during idle
   * @private
   */
  _resumeLoop() {
    if (this.isDestroyed || this._isLoopRunning) return;
    this._startLoop();
  }

  /**
   * Returns whether the animation loop is currently actively scheduling frames
   * @returns {boolean}
   */
  isLoopRunning() {
    return this._isLoopRunning;
  }

  /**
   * Returns whether the camera is currently interpolating between station waypoints
   * @returns {boolean}
   */
  isCameraTransitioning() {
    return Boolean(this._isCameraTransitioning);
  }

  /**
   * Advances sequentially to the next station
   */
  navigateNext() {
    if (this.currentStationIndex < this.stations.length - 1) {
      this.navigateTo(this.currentStationIndex + 1);
    }
  }

  /**
   * Returns sequentially to the previous station
   */
  navigatePrev() {
    if (this.currentStationIndex > 0) {
      this.navigateTo(this.currentStationIndex - 1);
    }
  }

  /**
   * Checks whether stationContainer can scroll further in the requested direction.
   * direction > 0: downward swipe / scroll down (next station)
   * direction < 0: upward swipe / scroll up (prev station)
   * @param {number} direction
   * @returns {boolean}
   * @private
   */
  _isNavigationBlocked() {
    return Boolean(this.activeModal || this.isBioHologramOpen || this.experiencesAct?.hasOpenSelection());
  }

  _canScrollInDirection(direction) {
    const sc = this.stationContainer || (this.container?.querySelector ? this.container.querySelector('.station-container') : null);
    if (!sc) return false;
    const maxScroll = sc.scrollHeight - sc.clientHeight;
    if (maxScroll <= 5) return false;
    if (direction > 0) return sc.scrollTop < maxScroll - 5;
    if (direction < 0) return sc.scrollTop > 5;
    return false;
  }

  /**
   * Triggers sequential navigation with debounce cooldown protection
   * @param {number} direction - Positive (+1) for next station, negative (-1) for previous
   * @private
   */
  _triggerSequentialNav(direction) {
    if (this.loaderController && !this.loaderController.isCompleted()) return;
    const now = Date.now();
    if (now - this._lastNavTime < this._navCooldownMs) return;
    this._lastNavTime = now;

    const isGateway = Boolean(this.enableLoader) && this.getActiveStation().id === 'gateway';
    const currentProg = this.scrollEngine ? this.scrollEngine.getCurrentProgress() : 0;

    if (isGateway) {
      if (direction > 0) {
        if (currentProg < 0.28) {
          // Descent within Gateway: tilts down to Pill Choice scene
          if (this.scrollEngine) {
            this.scrollEngine.scrollTo(0.38);
          }
          if (this.idleManager) {
            this.idleManager.recordActivity();
          }
          this._resumeLoop();
          return;
        } else if (this.journeyState) {
          // End this visual slice at the branch entrance; Act 3 is not built yet.
          if (this.scrollEngine) {
            this.scrollEngine.scrollTo(this.journeyState.getBranch() === 'unselected' ? 0.38 : 0.60);
          }
          if (this.pillChoiceAct) {
            this.pillChoiceAct.handlePointerMove(this.pointer || { x: 0, y: 0 });
          }
          return;
        }
      } else if (direction < 0) {
        if (currentProg > 0.42 && this.journeyState && this.journeyState.getBranch() !== 'unselected') {
          this.journeyState.resetBranch();
          this.scrollEngine.scrollTo(0.38);
          if (this.idleManager) this.idleManager.recordActivity();
          this._resumeLoop();
          return;
        }
        if (currentProg > 0.28) {
          // Ascend within Gateway: tilts up to armchairs view above TV
          if (this.scrollEngine) {
            this.scrollEngine.scrollTo(0.20);
          }
          if (this.idleManager) {
            this.idleManager.recordActivity();
          }
          this._resumeLoop();
          return;
        }
      }
    }

    if (direction > 0) {
      this.navigateNext();
    } else if (direction < 0) {
      this.navigatePrev();
    }
  }

  getActiveStationIndex() {
    return this.currentStationIndex;
  }

  getActiveStation() {
    return this.stations[this.currentStationIndex] || this.stations[0];
  }

  /**
   * Returns whether direct navigation to the specified station is currently gated
   * by an unselected branch choice in the narrative loader journey.
   * @param {number} stationIndex
   * @returns {boolean}
   */
  isStationGated(stationIndex) {
    return Boolean(
      this.enableLoader &&
      this.journeyState &&
      this.journeyState.getBranch() === 'unselected' &&
      stationIndex > 0
    );
  }

  async navigateTo(stationIndex) {
    if (this.isDestroyed) return;
    if (stationIndex < 0 || stationIndex >= this.stations.length) return;
    if (this.currentStationIndex === stationIndex) return;

    if (this.isStationGated(stationIndex)) {
      if (this.scrollEngine) {
        this.scrollEngine.scrollTo(0.38);
      }
      if (this.pillChoiceAct) {
        this.pillChoiceAct.handlePointerMove(this.pointer || { x: 0, y: 0 });
      }
      return;
    }

    this.currentStationIndex = stationIndex;
    const activeStation = this.getActiveStation();

    // Synchronize narrative journey progress with discrete station snap point
    if (this.scrollEngine && this.scrollEngine.snapPoints && this.scrollEngine.snapPoints[stationIndex] !== undefined) {
      this.scrollEngine.scrollTo(this.scrollEngine.snapPoints[stationIndex]);
    }

    // Trigger smooth 3D camera waypoint transition
    if (this.camera && activeStation && activeStation.camera) {
      const targetPos = activeStation.camera.position || { x: 0, y: 0, z: 16 };
      const targetLookAt = activeStation.camera.target || { x: 0, y: 0, z: 0 };
      this._targetCamPos.set(targetPos.x, targetPos.y, targetPos.z);
      this._targetCamLookAt.set(targetLookAt.x, targetLookAt.y, targetLookAt.z);
      const wasBranchOwned = Boolean(this._branchCameraOwner);
      const targetBranchMode =
        activeStation.id === 'lab' && this.experiencesAct
          ? 'red'
          : activeStation.id === 'arsenal' && this.harnessAct
            ? 'blue'
            : null;
      this._branchCameraOwner = targetBranchMode;
      this._projectsCameraOwned = targetBranchMode === 'red';
      const destProgress = this.scrollEngine?.snapPoints?.[stationIndex] ??
        (this.scrollEngine ? this.scrollEngine.getTargetProgress() : 0.4);
      const pose =
        targetBranchMode === 'red'
          ? this.experiencesAct.getCameraPose(this._scratchBranchPose)
          : targetBranchMode === 'blue'
            ? this.harnessAct.getCameraPose(this._scratchBranchPose)
            : (activeStation.id === 'gateway' && wasBranchOwned && this.gatewayAct)
              ? (destProgress <= 0.25
                  ? { position: this.gatewayAct.act1EntranceCamPos, target: this.gatewayAct.act1EntranceLookAt }
                  : { position: this.gatewayAct.act1InteriorCamPos, target: this.gatewayAct.act1InteriorLookAt })
              : { position: this._targetCamPos, target: this._targetCamLookAt };
      this._startCameraFlight(pose.position, pose.target, targetBranchMode);
    }

    if (this.container) {
      this.container.setAttribute('data-active-station', activeStation.id);
    }

    if (activeStation.id !== 'gateway') {
      if (this.isBioHologramOpen) {
        this.closeBioHologram();
      }
      if (this.gatewayAct) {
        this.gatewayAct.setTvReticleVisible(false);
      }
      if (this.pillChoiceAct) {
        if (this.pillChoiceAct.rootGroup && !this._cameraFlight) {
          this.pillChoiceAct.rootGroup.visible = false;
        }
        this.pillChoiceAct.hoveredPill = null;
        this.pillChoiceAct._applyHoverStates();
      }
      if (this.ambientLight) {
        this.ambientLight.intensity = 0.9;
      }
    }

    if (this._hudButtons && this._hudButtons.length > 0) {
      this._hudButtons.forEach((btn, idx) => {
        if (idx === stationIndex) {
          btn.classList.add('active');
          btn.setAttribute('aria-current', 'step');
        } else {
          btn.classList.remove('active');
          btn.removeAttribute('aria-current');
        }
      });
    }

    this._updateStationVisibility();

    if (this.srAnnouncer) {
      this.srAnnouncer.textContent = `Navigated to station ${activeStation.name}: ${activeStation.subtitle}`;
    }

    this._resumeLoop();
  }

  /**
   * Complete teardown of Three.js context, animation frame, and listeners
   */
  destroy() {
    this._closeArchitectureModal();
    if (this.isBioHologramOpen) {
      this.closeBioHologram();
    }
    this.isDestroyed = true;
    this.bioHologram?.dispose();
    this.bioHologram = null;
    this.asciiPortrait?.dispose();
    this.asciiPortrait = null;
    this._isLoopRunning = false;
    this._isCameraTransitioning = false;

    if (typeof window !== 'undefined') {
      if (this._animFrameId && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(this._animFrameId);
      }
      window.removeEventListener('resize', this._onResize);
      window.removeEventListener('pointermove', this._onPointerMove);
      window.removeEventListener('pointerleave', this._onPointerLeave);
      window.removeEventListener('pointerdown', this._onPointerDown);
      window.removeEventListener('focusin', this._onFocusIn);
      window.removeEventListener('keydown', this._onKeyDown);
      window.removeEventListener('wheel', this._onWheel);
      window.removeEventListener('touchstart', this._onTouchStart);
      window.removeEventListener('touchmove', this._onTouchMove);
      window.removeEventListener('touchend', this._onTouchEnd);
      window.removeEventListener('touchcancel', this._onTouchCancel);
    }
    this.tiltInput?.dispose();
    this.tiltInput = null;
    this.webglNotice?.dispose();
    this.webglNotice = null;

    if (this.placeholderMesh) {
      if (this.placeholderMesh.geometry) this.placeholderMesh.geometry.dispose();
      if (this.placeholderMesh.material) this.placeholderMesh.material.dispose();
      if (this.scene) this.scene.remove(this.placeholderMesh);
      this.placeholderMesh = null;
    }

    if (this.ambientLight) {
      if (this.scene) this.scene.remove(this.ambientLight);
      this.ambientLight = null;
    }

    if (this.loaderController) {
      this.loaderController.dispose();
      this.loaderController = null;
    }

    if (this.loaderUI) {
      this.loaderUI.dispose();
      this.loaderUI = null;
    }

    if (this.scrollEngine) {
      this.scrollEngine.dispose();
      this.scrollEngine = null;
    }

    if (this.journeyHud) {
      this.journeyHud.dispose();
      this.journeyHud = null;
    }

    if (this.creditsDialog) {
      this.creditsDialog.dispose();
      this.creditsDialog = null;
    }

    if (this.journeyState) {
      this.journeyState.dispose();
      this.journeyState = null;
    }

    if (this.journeyScene) {
      this.journeyScene.dispose();
      this.journeyScene = null;
    }

    this.experiencesAct?.dispose();
    this.experiencesAct = null;
    this.harnessAct?.dispose();
    this.harnessAct = null;
    this._projectsCameraOwned = false;
    this._branchCameraOwner = null;
    this._lastProjectsActiveAttr = null;
    this._lastHarnessActiveAttr = null;
    this._arsenalFallback = false;
    if (this.container) {
      this.container.removeAttribute('data-experiences-active');
      this.container.removeAttribute('data-harness-active');
    }

    if (this.gatewayAct) {
      this.gatewayAct.dispose();
      this.gatewayAct = null;
    }

    if (this.pillChoiceAct) {
      this.pillChoiceAct.dispose();
      this.pillChoiceAct = null;
    }

    if (this.assetLibrary) {
      this.assetLibrary.dispose();
      this.assetLibrary = null;
    }

    if (this.topology) {
      this.topology.dispose();
      this.topology = null;
    }

    if (this.idleManager) {
      this.idleManager.dispose();
      this.idleManager = null;
    }

    if (this.renderer) {
      if (this._studioEnvironment) {
        if (this.scene) this.scene.environment = null;
        this._studioEnvironment.dispose();
        this._studioEnvironment = null;
      }
      this.renderer.dispose();
      this.renderer = null;
    }

    if (this._hudButtons) {
      this._hudButtons = [];
    }

    if (this.hudNav) {
      this.hudNav.innerHTML = '';
      this.hudNav = null;
    }

    if (this.container) {
      this.container.removeAttribute('data-active-station');
    }

    this.stationContainer = null;
  }

  /**
   * Standardized resource teardown lifecycle per CODING_STANDARDS.md §7
   */
  dispose() {
    this.destroy();
  }
}

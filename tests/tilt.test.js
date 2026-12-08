import { describe, it, expect, vi, afterEach } from 'vitest';
import { TiltInput } from '../src/core/TiltInput.js';
import { PortfolioApp } from '../src/core/PortfolioApp.js';

// A phone as the page sees it: an event target with a screen and the user's motion preference.
function phone({ angle = 0, reducedMotion = false } = {}) {
  const wanted = reducedMotion ? ['(pointer: coarse)', '(prefers-reduced-motion: reduce)'] : ['(pointer: coarse)'];
  const target = new EventTarget();
  target.screen = { orientation: { angle } };
  target.matchMedia = query => ({ matches: wanted.includes(query) });
  return target;
}

// A tilt input on that phone, with a clock the test moves by hand.
function listen(target = phone()) {
  const views = [];
  let time = 0;
  const tilt = new TiltInput({ target, now: () => time, onTilt: view => views.push(view) });
  tilt.start();
  const hold = (alpha, beta, gamma, milliseconds = 16) => {
    time += milliseconds;
    target.dispatchEvent(Object.assign(new Event('deviceorientation'), { alpha, beta, gamma }));
  };
  return { tilt, target, views, hold, view: () => views.at(-1) ?? { x: 0, y: 0 } };
}

const settled = () => new Promise(resolve => setTimeout(resolve));

describe('TiltInput: the phone as a window into the room', () => {
  // W3C axes: upright is beta 90; turning right lowers alpha; pointing the camera up raises beta.
  it('looks right when the phone turns right and up when it points up', () => {
    const right = listen();
    right.hold(0, 90, 0);
    right.hold(350, 90, 0);
    expect(right.view().x).toBeGreaterThan(0.5);
    expect(Math.abs(right.view().y)).toBeLessThan(0.05);

    const up = listen();
    up.hold(0, 90, 0);
    up.hold(0, 100, 0);
    expect(up.view().y).toBeGreaterThan(0.5);
    expect(Math.abs(up.view().x)).toBeLessThan(0.05);
  });

  it('settles back to the centre when the phone is held at its new angle', () => {
    const { hold, view } = listen();
    hold(0, 90, 0);
    hold(350, 90, 0);
    const justTurned = view().x;
    for (let i = 0; i < 30; i++) hold(350, 90, 0, 100); // three seconds
    expect(view().x).toBeLessThan(justTurned);
    expect(view().x).toBeGreaterThan(0.1);
    for (let i = 0; i < 300; i++) hold(350, 90, 0, 100); // half a minute
    expect(view().x).toBeLessThan(0.05);
  });

  it('ignores the tremor of a hand, so a still phone lets Idle Damping take over', () => {
    const { views, hold } = listen();
    hold(0, 90, 0);
    for (let i = 0; i < 200; i++) hold(i % 2 ? 0.15 : 359.85, 90 + (i % 3) * 0.1, 0);
    expect(views).toHaveLength(0);
  });

  // On its side the phone reports other angles. Top edge to the left (screen angle 90): upright
  // is gamma -90, and past it the sensor flips to alpha 180, beta -180. Mirrored for 270.
  it('keeps right and up where the viewer sees them with the phone on its side', () => {
    const sideways = [
      { angle: 90, upright: -90, pointedUp: 80 },
      { angle: 270, upright: 89.9, pointedUp: -80.1 }
    ];
    for (const { angle, upright, pointedUp } of sideways) {
      const right = listen(phone({ angle }));
      right.hold(0, 0, upright);
      right.hold(350, 0, upright);
      expect(right.view().x).toBeGreaterThan(0.5);
      expect(Math.abs(right.view().y)).toBeLessThan(0.05);

      const up = listen(phone({ angle }));
      up.hold(0, 0, upright);
      up.hold(180, -180, pointedUp);
      expect(up.view().y).toBeGreaterThan(0.5);
      expect(Math.abs(up.view().x)).toBeLessThan(0.05);
    }
  });

  it('takes the way the phone is held after a screen rotation as the new centre', () => {
    const target = phone();
    const { hold, view } = listen(target);
    hold(0, 90, 0);
    hold(355, 90, 0);
    target.screen.orientation.angle = 90;
    hold(80, 0, -90); // sideways now, and pointed somewhere else
    expect(view().x).toBeCloseTo(0, 5);
    expect(view().y).toBeCloseTo(0, 5);
    hold(70, 0, -90);
    expect(view().x).toBeGreaterThan(0.5);
  });

  it('works on a phone without a gyroscope, which reports no compass angle', () => {
    const { hold, view } = listen();
    hold(null, 90, 0);
    hold(null, 100, 0);
    expect(view().y).toBeGreaterThan(0.5);
  });

  it('stays out of the way when the viewer asked for reduced motion', () => {
    const { views, hold } = listen(phone({ reducedMotion: true }));
    hold(0, 90, 0);
    hold(340, 90, 0);
    expect(views).toHaveLength(0);
  });

  it('waits for a real reading before choosing the centre', () => {
    const { views, hold } = listen();
    hold(null, null, null); // what a device without a sensor reports
    hold(0, 90, 0);
    expect(views).toHaveLength(0);
  });

  // Chrome has the permission call too, and answers it at once: the loader already follows the phone.
  it('listens from the start where the browser grants without a tap', async () => {
    const target = phone();
    target.DeviceOrientationEvent = { requestPermission: async () => 'granted' };
    const { views, hold } = listen(target);
    await settled();
    hold(0, 90, 0);
    hold(340, 90, 0);
    expect(views.length).toBeGreaterThan(0);
  });

  it('asks again on the first tap where it must (iOS), and stays off if the viewer says no', async () => {
    for (const answer of ['denied', 'granted']) {
      const target = phone();
      let tapped = false;
      const requestPermission = vi.fn(async () => {
        if (!tapped) throw new Error('NotAllowedError');
        return answer;
      });
      target.DeviceOrientationEvent = { requestPermission };
      const { views, hold } = listen(target);
      await settled();
      tapped = true;
      target.dispatchEvent(new Event('click'));
      target.dispatchEvent(new Event('click'));
      await settled();
      hold(0, 90, 0);
      hold(340, 90, 0);
      expect(requestPermission).toHaveBeenCalledTimes(2);
      expect(views.length > 0).toBe(answer === 'granted');
    }
  });

  it('lets go of the sensor when disposed, even with the permission still pending', async () => {
    const running = listen();
    running.hold(0, 90, 0);
    running.tilt.dispose();
    running.hold(340, 90, 0);
    expect(running.views).toHaveLength(0);

    const target = phone();
    target.DeviceOrientationEvent = { requestPermission: async () => 'granted' };
    const pending = listen(target);
    pending.tilt.dispose();
    await settled();
    pending.hold(0, 90, 0);
    pending.hold(340, 90, 0);
    expect(pending.views).toHaveLength(0);
  });
});

describe('PortfolioApp on a phone: the tilt steers the view, the finger only touches', () => {
  let app;
  let time = 1000;

  function open({ coarse = true } = {}) {
    vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
      matches: coarse && query === '(pointer: coarse)', addEventListener() {}, removeEventListener() {}
    }));
    const container = document.createElement('div');
    container.innerHTML = '<div class="station-container"></div>';
    app = new PortfolioApp({
      container, canvas: document.createElement('canvas'), srAnnouncer: document.createElement('div'),
      enableLoader: true, enableJourney: true
    });
    frames();
    return app.camera.position.clone();
  }
  function frames(count = 150) {
    for (let i = 0; i < count; i++) app._renderFrame((time += 16));
  }
  function finger(type, x, y) {
    const point = [{ clientX: x, clientY: y }];
    window.dispatchEvent(Object.assign(new Event(type), { touches: type === 'touchend' ? [] : point, changedTouches: point }));
  }
  function hold(alpha, beta, gamma) {
    window.dispatchEvent(Object.assign(new Event('deviceorientation'), { alpha, beta, gamma }));
  }

  afterEach(() => {
    app.destroy();
    vi.restoreAllMocks();
  });

  it('keeps the view still under the finger, which still reaches what it touches', () => {
    const still = open();
    const click = vi.spyOn(app.pillChoiceAct, 'handlePointerClick');
    const corner = { clientX: window.innerWidth, clientY: 0 };
    window.dispatchEvent(new PointerEvent('pointerdown', { ...corner, pointerType: 'touch' }));
    window.dispatchEvent(new PointerEvent('pointermove', { ...corner, pointerType: 'touch' }));
    finger('touchstart', corner.clientX, corner.clientY);
    finger('touchmove', corner.clientX, corner.clientY);
    frames();
    expect(click).toHaveBeenCalledWith({ x: 1, y: 1 });
    expect(app.camera.position.distanceTo(still)).toBeLessThan(0.001);
  });

  it('leans the view the way the phone is tilted, and keeps it there after a tap', () => {
    const still = open();
    hold(0, 90, 0);
    hold(350, 90, 0);
    frames();
    const tilted = app.camera.position.x;
    expect(tilted).toBeGreaterThan(still.x + 0.05);

    finger('touchstart', 10, 10);
    finger('touchend', 10, 10);
    frames();
    expect(app.camera.position.x).toBeCloseTo(tilted, 3);
  });

  it('leaves the desktop alone: the mouse steers and a laptop sensor is ignored', () => {
    const still = open({ coarse: false });
    hold(0, 90, 0);
    hold(350, 90, 0);
    frames();
    expect(app.camera.position.distanceTo(still)).toBeLessThan(0.001);

    window.dispatchEvent(new MouseEvent('pointermove', { clientX: window.innerWidth, clientY: window.innerHeight / 2 }));
    frames();
    expect(app.camera.position.x).toBeGreaterThan(still.x + 0.05);
  });

  it('recentres the view when the mouse leaves, but not when a finger lifts off a tilted phone', () => {
    const desktop = open({ coarse: false });
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: window.innerWidth, clientY: window.innerHeight / 2 }));
    frames();
    window.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
    frames(300);
    expect(app.camera.position.x).toBeCloseTo(desktop.x, 2);
    app.destroy();

    open();
    hold(0, 90, 0);
    hold(350, 90, 0);
    frames();
    const tilted = app.camera.position.x;
    window.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'touch' }));
    frames();
    expect(app.camera.position.x).toBeCloseTo(tilted, 3);
  });

  it('resumes an idle scene when the phone moves, not when it is held still', () => {
    open();
    hold(0, 90, 0);
    app._isLoopRunning = false;
    hold(0.1, 90, 0);
    expect(app.isLoopRunning()).toBe(false);
    hold(350, 90, 0);
    expect(app.isLoopRunning()).toBe(true);
  });

  it('leans the Arsenal room too, and leaves the unicorns as they are', async () => {
    for (const [branch, station, follows] of [['blue', 2, true], ['red', 1, false]]) {
      open();
      app.journeyState.selectBranch(branch);
      await app.navigateTo(station);
      frames(400);
      const before = app.camera.position.clone();
      hold(0, 90, 0);
      hold(350, 90, 0);
      frames();
      const moved = app.camera.position.distanceTo(before);
      if (follows) expect(moved).toBeGreaterThan(0.05);
      else expect(moved).toBeLessThan(0.001);
      app.destroy();
    }
  });

  it('keeps both pills on screen however far an upright phone is tilted', () => {
    open();
    app.camera.aspect = 390 / 844;
    app.camera.updateProjectionMatrix();
    app.scrollEngine.setLocked(false); // the loader holds the scroll until it is dismissed
    app.scrollEngine.scrollTo(0.45); // the pill choice
    frames(400);
    expect(app.journeyState.getProgress()).toBeCloseTo(0.45, 2);
    const poses = [[20, 90], [340, 90], [0, 110], [0, 70]]; // left, right, up, down
    hold(0, 90, 0);
    for (const [alpha, beta] of poses) {
      hold(alpha, beta, 0);
      frames();
      for (const pill of [app.pillChoiceAct.bluePill, app.pillChoiceAct.redPill]) {
        const spot = pill.mesh.getWorldPosition(app.camera.position.clone()).project(app.camera);
        expect(Math.abs(spot.x)).toBeLessThan(0.9);
        expect(spot.y).toBeGreaterThan(-0.82); // clear of the bottom navigation
      }
    }
  });

  it('does not wake the unicorns, which ignore the tilt', async () => {
    open();
    app.journeyState.selectBranch('red');
    await app.navigateTo(1);
    frames(400);
    app._isLoopRunning = false;
    hold(0, 90, 0);
    hold(340, 90, 0);
    expect(app.isLoopRunning()).toBe(false);
  });

  it('lets the scene go idle under the small sway of a hand, in the Arsenal too', async () => {
    for (const station of [0, 2]) {
      open();
      if (station) {
        app.journeyState.selectBranch('blue');
        await app.navigateTo(station);
      }
      frames(400);
      hold(0, 90, 0);
      hold(350, 90, 0); // a real turn
      frames();
      const activity = vi.spyOn(app.idleManager, 'recordActivity');
      for (let i = 0; i < 40; i++) {
        hold(i % 2 ? 350.5 : 349.5, 90, 0);
        frames(1);
      }
      expect(activity).not.toHaveBeenCalled();
      app.destroy();
    }
  });

  it('comes to rest under a swaying hand once the scene has gone quiet', async () => {
    for (const station of [0, 2]) {
      open();
      if (station) {
        app.journeyState.selectBranch('blue');
        await app.navigateTo(station);
      }
      frames(400);
      hold(0, 90, 0);
      hold(350, 90, 0);
      frames();
      const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 20000); // quiet seconds go by
      for (let i = 0; i < 300; i++) {
        if (i % 6 === 0) hold(i % 12 ? 350.5 : 349.5, 90, 0); // ten times a second
        if (app.isLoopRunning()) frames(1);
      }
      expect(app.isLoopRunning()).toBe(false);
      later.mockRestore();
      app.destroy();
    }
  });
});

import { describe, it, expect, afterEach } from 'vitest';
import { Group, PerspectiveCamera, Scene } from 'three';
import { HarnessAct } from '../src/acts/HarnessAct.js';

describe('HarnessAct (Blue Branch Station Seam)', () => {
  let act;
  let container;

  function mountRoom() {
    container = document.createElement('div');
    document.body.appendChild(container);
    act = new HarnessAct({ container, scene: new Scene(), camera: new PerspectiveCamera() });
    act.setRoomModel(new Group());
    act.setActive(true);
  }

  const monitorButtons = () => [...container.querySelectorAll('.harness-monitors button')];
  const monitorButton = (name) => monitorButtons().find((b) => b.textContent.startsWith(name));
  const tooltip = () => container.querySelector('.harness-tooltip');
  const tooltipTitle = () => container.querySelector('.harness-tooltip__title').textContent;

  afterEach(() => {
    act?.dispose();
    act = null;
    document.body.innerHTML = '';
  });

  it('offers one focusable control per monitor that opens its telemetry', () => {
    mountRoom();
    expect(monitorButtons()).toHaveLength(28);

    monitorButton('KUBERNETES').focus();

    expect(tooltip().hidden).toBe(false);
    expect(tooltipTitle()).toBe('KUBERNETES');
    expect(tooltip().textContent).toContain(
      'Container orchestration architecture and cloud-native deployment manifests.'
    );
  });
});

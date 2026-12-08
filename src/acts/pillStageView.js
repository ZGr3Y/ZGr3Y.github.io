import * as THREE from 'three';

/**
 * Where the camera rests on the pill choice. GatewayAct flies there and PillChoiceAct
 * poses the hands for it, so both read it from here.
 * @param {THREE.Vector3} roomPosition
 * @returns {{ eye: THREE.Vector3, target: THREE.Vector3 }}
 */
export function pillStageView(roomPosition) {
  const x = roomPosition.x - 0.2;
  return {
    eye: new THREE.Vector3(x, 1.72, 5.22),
    target: new THREE.Vector3(x, -0.94, 0.9)
  };
}

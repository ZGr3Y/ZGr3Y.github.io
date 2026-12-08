import { describe, it, expect } from 'vitest';
import { Euler, Matrix4, MathUtils, Vector3 } from 'three';
import { selectGazeFrames } from '../scripts/lib/gaze-selection.mjs';

const EYE_SHAPES = ['InLeft', 'InRight', 'OutLeft', 'OutRight', 'UpLeft', 'UpRight', 'DownLeft', 'DownRight'];

/**
 * A measured video frame, as the face tracker reports it. Camera space: x to the right of the
 * picture, y up, z towards the lens. Positive yaw turns the nose to the right of the picture,
 * positive pitch lifts it, roll tilts the head towards a shoulder.
 *
 * The head turns around the neck, which sits below and behind the point the tracker reports.
 * `moved` shifts the whole person, in centimetres.
 */
function frame(index, { t = 1, yaw = 0, pitch = 0, roll = 0, blink = 0, eyes = {}, moved = [0, 0, 0] } = {}) {
  const rotation = new Euler(-MathUtils.degToRad(pitch), MathUtils.degToRad(yaw), MathUtils.degToRad(roll), 'YXZ');
  const turn = new Matrix4().makeRotationFromEuler(rotation);
  const origin = new Vector3(0, -4, -46)
    .sub(new Vector3(0, -4, -6).applyMatrix4(turn))
    .add(new Vector3(...moved));
  const rows = turn.setPosition(origin).transpose().elements;
  const shapes = Object.fromEntries(EYE_SHAPES.map((name) => [`eyeLook${name}`, 0]));
  return {
    index,
    t,
    matrix: [rows.slice(0, 4), rows.slice(4, 8), rows.slice(8, 12), rows.slice(12, 16)],
    shapes: { ...shapes, eyeBlinkLeft: blink, eyeBlinkRight: blink, ...eyes },
  };
}

const SETTINGS = {
  gridCols: 3,
  gridRows: 3,
  yawRange: 30,
  pitchRange: 20,
  gazeWindow: [0, 10],
  neutralWindow: [20, 21],
  maxBlink: 0.55,
  maxCellsOff: 0.75,
  crop: { x: 100, y: 50, size: 200 },
  frameWidth: 640,
  frameHeight: 480,
};

/** Frames 11..19 cover a 3x3 grid in screen order: top-left first, bottom-right last. */
function fullCoverage() {
  const frames = [];
  for (const pitch of [20, 0, -20]) {
    for (const yaw of [-30, 0, 30]) frames.push(frame(11 + frames.length, { yaw, pitch }));
  }
  return frames;
}

const lookingAtTheCamera = frame(99, { t: 20.5 });

/** A real take has hundreds of frames in between the grid directions, filmed sitting still. */
const restOfTheTake = Array.from({ length: 300 }, (_, i) =>
  frame(1000 + i, { yaw: [-15, 15, 8, -8][i % 4], pitch: [10, -10, 6][i % 3] }),
);
const indexes = (cells) => cells.map((cell) => cell.index);

describe('Gaze frame selection (Issue #47)', () => {
  it('lays the cells out like the screen: left turns on the left, raised heads on top', () => {
    const cells = selectGazeFrames([...fullCoverage().reverse(), lookingAtTheCamera], SETTINGS);

    // The middle cell is the rest pose, covered below.
    expect(indexes(cells)).toEqual([11, 12, 13, 14, 99, 16, 17, 18, 19]);
  });

  it('never shows a frame with closed eyes', () => {
    const blinking = frame(50, { yaw: -30, pitch: 20, blink: 0.9 });
    const eyesOpen = frame(51, { yaw: -24, pitch: 18 });
    const frames = [blinking, eyesOpen, ...fullCoverage().slice(1), lookingAtTheCamera];

    expect(indexes(selectGazeFrames(frames, SETTINGS))[0]).toBe(51);
  });

  it('measures directions from how you look into the camera, not from the camera axis', () => {
    // The phone sits low: looking straight at it already reads as turned and lifted.
    const offset = { yaw: -5, pitch: -9 };
    const tilted = fullCoverage().map((f, i) => {
      const pitch = [20, 0, -20][Math.floor(i / 3)] + offset.pitch;
      const yaw = [-30, 0, 30][i % 3] + offset.yaw;
      return frame(f.index, { yaw, pitch });
    });
    const atCamera = frame(99, { t: 20.5, ...offset });
    // Straight up as seen by the camera, but higher than what this person meant by "up".
    const upOnTheCameraAxis = frame(60, { yaw: 0, pitch: 20 });

    const cells = selectGazeFrames([upOnTheCameraAxis, ...tilted, atCamera], SETTINGS);

    expect(indexes(cells)[1]).toBe(12);
  });

  it('rests on the moment you look into the camera, so the still portrait faces the visitor', () => {
    const eyesAway = frame(98, { t: 20.2, eyes: { eyeLookInLeft: 0.8, eyeLookOutRight: 0.8 } });
    const justAsStraight = frame(15);

    const cells = selectGazeFrames([...fullCoverage(), justAsStraight, eyesAway, frame(97, { t: 20.4 }), lookingAtTheCamera, frame(96, { t: 20.6 })], SETTINGS);

    expect([96, 97, 99]).toContain(indexes(cells)[4]);
  });

  it('ignores frames outside the gaze part of the take', () => {
    const duringTheWave = frame(70, { t: 15, yaw: -30, pitch: 20 });
    const frames = [duringTheWave, ...fullCoverage().slice(1), frame(71, { yaw: -26, pitch: 17 }), lookingAtTheCamera];

    expect(indexes(selectGazeFrames(frames, SETTINGS))[0]).toBe(71);
  });

  it('prefers a level head to a tilted one, so neighbouring cells do not wobble', () => {
    const tiltedButExact = frame(80, { yaw: 0, pitch: 20, roll: 16 });
    const levelAndClose = frame(81, { yaw: 3, pitch: 18 });
    const frames = fullCoverage().filter((f) => f.index !== 12);

    const cells = selectGazeFrames([tiltedButExact, levelAndClose, ...frames, lookingAtTheCamera], SETTINGS);

    expect(indexes(cells)[1]).toBe(81);
  });

  it('prefers eyes that look the same way as the head', () => {
    // Nose to the right of the picture while the eyes still point left, then the same turn done properly.
    const eyesLeft = frame(90, { yaw: 30, eyes: { eyeLookInLeft: 0.8, eyeLookOutRight: 0.8 } });
    const eyesRight = frame(91, { yaw: 27, eyes: { eyeLookOutLeft: 0.3, eyeLookInRight: 0.3 } });
    const frames = fullCoverage().filter((f) => f.index !== 16);

    const cells = selectGazeFrames([eyesLeft, eyesRight, ...frames, lookingAtTheCamera], SETTINGS);

    expect(indexes(cells)[5]).toBe(91);
  });

  it('stops when nothing close enough to a direction was filmed, naming the cell', () => {
    const withoutBottomRight = fullCoverage().slice(0, -1);

    expect(() => selectGazeFrames([...withoutBottomRight, lookingAtTheCamera], SETTINGS)).toThrow(/row 2, column 2/);
  });

  it('says the neutral window is the problem when the eyes are closed all through it', () => {
    const closedAtCamera = frame(99, { t: 20.5, blink: 0.9 });

    expect(() => selectGazeFrames([...fullCoverage(), closedAtCamera], SETTINGS)).toThrow(/neutral window/);
  });

  it('says where to re-frame each shot so the head stays put when the body drifts', () => {
    // 2 cm to the right at 46 cm from a 63° camera, 480 px tall, is 17 px.
    const drifted = frame(11, { yaw: -30, pitch: 20, moved: [2, 0, 0] });

    const cells = selectGazeFrames([drifted, ...fullCoverage().slice(1), ...restOfTheTake, lookingAtTheCamera], SETTINGS);

    expect(cells[0].box.left).toBeCloseTo(117, -0.5);
    expect(cells[0].box.top).toBeCloseTo(50, -0.5);
    // A turned head that did not drift keeps the configured framing.
    expect(Math.abs(cells[8].box.left - 100)).toBeLessThan(3);
    expect(Math.abs(cells[8].box.top - 50)).toBeLessThan(3);
  });

  it('shrinks the framing of a shot filmed from further away, so the head keeps its size', () => {
    const leaningBack = frame(11, { yaw: -30, pitch: 20, moved: [0, 0, -4.6] });

    const cells = selectGazeFrames([leaningBack, ...fullCoverage().slice(1), ...restOfTheTake, lookingAtTheCamera], SETTINGS);

    // 200 px × 46 cm / 50.6 cm, still centred on the head.
    expect(cells[0].box.size).toBe(182);
    expect(cells[0].box.left + cells[0].box.size / 2).toBeCloseTo(200, -0.5);
    expect(cells[8].box.size).toBeCloseTo(200, -0.5);
  });
});

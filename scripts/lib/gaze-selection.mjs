/**
 * Picks, from the measured frames of the take, the one shown in each cell of the gaze grid.
 *
 * A frame is `{ index, t, matrix, shapes }`: the face tracker's 4x4 head matrix and its
 * eye blendshape scores. Camera space is x to the right of the picture, y up.
 */

/** Head tilt that costs as much as being one whole cell away from the wanted direction. */
const ROLL_TOLERANCE_DEG = 10;
/** Same, for eyes that disagree with the cell's direction. */
const EYE_TOLERANCE = 1;
/** How far the eyes are expected to lead the head at the edge of the grid. */
const EYE_FOLLOW = 0.2;
/** Vertical field of view of the virtual camera MediaPipe's face geometry assumes. */
const TRACKER_FOV_DEG = 63;

const degrees = (radians) => (radians * 180) / Math.PI;

/** Head angles (rotation order yaw, pitch, roll) and eye direction, both positive to the right and up. */
function measure({ matrix: m, shapes: s }) {
  const forward = Math.hypot(m[0][2], m[1][2], m[2][2]);
  return {
    yaw: degrees(Math.atan2(m[0][2], m[2][2])),
    pitch: degrees(Math.asin(m[1][2] / forward)),
    roll: degrees(Math.atan2(m[1][0], m[1][1])),
    // "Left" and "Right" name the person's own eyes: their left is the right of the picture.
    eyeX: (s.eyeLookOutLeft + s.eyeLookInRight - s.eyeLookInLeft - s.eyeLookOutRight) / 2,
    eyeY: (s.eyeLookUpLeft + s.eyeLookUpRight - s.eyeLookDownLeft - s.eyeLookDownRight) / 2,
  };
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** Median of each field across a list of same-shaped records. */
const medianOf = (records) =>
  Object.fromEntries(Object.keys(records[0]).map((key) => [key, median(records.map((r) => r[key]))]));

const within = ([from, to]) => (frame) => frame.t >= from && frame.t <= to;

/** Solves a·x = b for a small, well-conditioned symmetric matrix. */
function solve(a, b) {
  const rows = a.map((row, i) => [...row, b[i]]);
  rows.forEach((pivot, i) => {
    rows.slice(i + 1).forEach((row) => {
      const factor = row[i] / pivot[i];
      for (let j = i; j < row.length; j += 1) row[j] -= factor * pivot[j];
    });
  });
  const x = new Array(b.length).fill(0);
  for (let i = b.length - 1; i >= 0; i -= 1) {
    const rest = x.reduce((sum, value, j) => sum + rows[i][j] * value, 0);
    x[i] = (rows[i][b.length] - rest) / rows[i][i];
  }
  return x;
}

/**
 * Finds the point of the head that stays still while it turns, roughly the top of the neck:
 * the tracker's own origin sits near the face and swings with every turn.
 * Returns a function giving that point, in camera space, for a frame's matrix.
 */
function fitNeck(matrices) {
  // For every frame, centre - rotation·offset = origin, with centre and offset unknown.
  const ata = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => (i === j ? 1e-6 : 0)));
  const atb = new Array(6).fill(0);
  for (const m of matrices) {
    for (let axis = 0; axis < 3; axis += 1) {
      const row = [0, 0, 0, -m[axis][0], -m[axis][1], -m[axis][2]];
      row[axis] = 1;
      for (let i = 0; i < 6; i += 1) {
        atb[i] += row[i] * m[axis][3];
        for (let j = 0; j < 6; j += 1) ata[i][j] += row[i] * row[j];
      }
    }
  }
  const [ox, oy, oz] = solve(ata, atb).slice(3);
  return (m) => [0, 1, 2].map((axis) => m[axis][3] + m[axis][0] * ox + m[axis][1] * oy + m[axis][2] * oz);
}

/**
 * @param {object} settings `crop` is the square `{x, y, size}`, in video pixels, that frames the
 *   head when looking into the lens. `maxCellsOff` is how far, on each axis and counted in grid
 *   cells, a filmed head may be from a cell's direction.
 * @returns {{index: number, error: number, box: {left: number, top: number, size: number}}[]}
 *   one entry per cell, row-major, top-left first. `error` is the angle in degrees between the
 *   wanted and the filmed direction. `box` is the crop moved and resized for that frame, so the
 *   head stays in the same place and keeps its size.
 */
export function selectGazeFrames(frames, settings) {
  const { gridCols, gridRows, yawRange, pitchRange, gazeWindow, neutralWindow, maxBlink, maxCellsOff, crop } = settings;

  // Directions are measured from how the person looks straight into the lens.
  const rest = frames.filter(within(neutralWindow)).map(measure);
  if (rest.length === 0) throw new Error(`No face found in the neutral window ${neutralWindow.join('–')} s`);
  const neutral = medianOf(rest);

  const neckOf = fitNeck(frames.filter(within(gazeWindow)).map((frame) => frame.matrix));
  const focal = settings.frameHeight / 2 / Math.tan((TRACKER_FOV_DEG * Math.PI) / 360);
  const onScreen = (frame) => {
    const [x, y, z] = neckOf(frame.matrix);
    return { x: settings.frameWidth / 2 - (focal * x) / z, y: settings.frameHeight / 2 + (focal * y) / z, depth: -z };
  };
  const home = medianOf(frames.filter(within(neutralWindow)).map(onScreen));
  const framing = (neck) => {
    const size = Math.round((crop.size * home.depth) / neck.depth);
    return {
      left: Math.round(crop.x + crop.size / 2 + neck.x - home.x - size / 2),
      top: Math.round(crop.y + crop.size / 2 + neck.y - home.y - size / 2),
      size,
    };
  };

  const eyesOpenIn = (span) => frames
    .filter(within(span))
    .filter((frame) => Math.max(frame.shapes.eyeBlinkLeft, frame.shapes.eyeBlinkRight) <= maxBlink)
    .map((frame) => {
      const measured = measure(frame);
      return {
        index: frame.index,
        neck: onScreen(frame),
        ...Object.fromEntries(Object.keys(measured).map((key) => [key, measured[key] - neutral[key]])),
      };
    });
  const candidates = eyesOpenIn(gazeWindow);
  // The middle cell is where the portrait rests: take it from the moment of looking into the lens.
  const restCandidates = eyesOpenIn(neutralWindow);

  const yawStep = (2 * yawRange) / (gridCols - 1);
  const pitchStep = (2 * pitchRange) / (gridRows - 1);

  const cells = [];
  for (let row = 0; row < gridRows; row += 1) {
    for (let col = 0; col < gridCols; col += 1) {
      const x = (col / (gridCols - 1)) * 2 - 1;
      const y = 1 - (row / (gridRows - 1)) * 2;
      const atRest = x === 0 && y === 0;
      const yawOff = (c) => c.yaw - x * yawRange;
      const pitchOff = (c) => c.pitch - y * pitchRange;
      const cost = (c) =>
        (yawOff(c) / yawStep) ** 2 +
        (pitchOff(c) / pitchStep) ** 2 +
        (c.roll / ROLL_TOLERANCE_DEG) ** 2 +
        ((c.eyeX - x * EYE_FOLLOW) / EYE_TOLERANCE) ** 2 +
        ((c.eyeY - y * EYE_FOLLOW) / EYE_TOLERANCE) ** 2;

      const nearby = (atRest ? restCandidates : candidates).filter(
        (c) => Math.abs(yawOff(c)) <= maxCellsOff * yawStep && Math.abs(pitchOff(c)) <= maxCellsOff * pitchStep,
      );
      if (nearby.length === 0) {
        throw new Error(
          atRest
            ? `No open-eyed look into the lens in the neutral window ${neutralWindow.join('–')} s`
            : `No frame looks towards row ${row}, column ${col}: narrow the range or film again`,
        );
      }
      const best = nearby.reduce((a, b) => (cost(b) < cost(a) ? b : a));
      cells.push({ index: best.index, error: Math.hypot(yawOff(best), pitchOff(best)), box: framing(best.neck) });
    }
  }
  return cells;
}

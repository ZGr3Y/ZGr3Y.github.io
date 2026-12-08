# /// script
# requires-python = "==3.12.*"
# dependencies = ["mediapipe==1.3.0", "numpy==2.5.5"]
# ///
"""The computer-vision half of `npm run portrait:build`, run through uv on local files only.

track JOBS MODEL OUT   JOBS: [{"index", "t", "path"}] in video order.
                       OUT:  [{"index", "t", "matrix", "shapes"}], for the frames with a face.
matte JOBS MODEL       JOBS: [{"image", "alpha"}]; writes each person mask as raw 8-bit pixels.
"""
import json
import sys

import mediapipe as mp
import numpy as np
from mediapipe.tasks import python as mp_tasks
from mediapipe.tasks.python import vision


def track(jobs, model):
    options = vision.FaceLandmarkerOptions(
        base_options=mp_tasks.BaseOptions(model_asset_path=model),
        running_mode=vision.RunningMode.VIDEO,
        num_faces=1,
        output_face_blendshapes=True,
        output_facial_transformation_matrixes=True,
    )
    faces, previous_ms = [], -1
    with vision.FaceLandmarker.create_from_options(options) as landmarker:
        for job in jobs:
            previous_ms = max(round(job['t'] * 1000), previous_ms + 1)
            result = landmarker.detect_for_video(mp.Image.create_from_file(job['path']), previous_ms)
            if not result.facial_transformation_matrixes:
                continue
            faces.append({
                'index': job['index'],
                't': job['t'],
                'matrix': np.asarray(result.facial_transformation_matrixes[0]).tolist(),
                'shapes': {
                    shape.category_name: shape.score
                    for shape in result.face_blendshapes[0]
                    if shape.category_name.startswith(('eyeBlink', 'eyeLook'))
                },
            })
    return faces


def matte(jobs, model):
    options = vision.ImageSegmenterOptions(
        base_options=mp_tasks.BaseOptions(model_asset_path=model),
        output_confidence_masks=True,
    )
    with vision.ImageSegmenter.create_from_options(options) as segmenter:
        for job in jobs:
            background = segmenter.segment(mp.Image.create_from_file(job['image'])).confidence_masks[0]
            person = 1.0 - background.numpy_view()
            # The model leaves a faint haze over a plain wall: cut it, keep the soft edge.
            alpha = np.clip((person - 0.1) / 0.8, 0.0, 1.0)
            (alpha * 255).round().astype(np.uint8).tofile(job['alpha'])


if __name__ == '__main__':
    command, jobs_path, model_path = sys.argv[1:4]
    with open(jobs_path) as handle:
        work = json.load(handle)
    if command == 'track':
        with open(sys.argv[4], 'w') as handle:
            json.dump(track(work, model_path), handle)
    elif command == 'matte':
        matte(work, model_path)
    else:
        sys.exit(f'unknown command: {command}')

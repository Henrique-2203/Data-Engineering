"""Resumable image-sequence renderer.

  /opt/bpyenv/bin/python blender/render_shot.py s01_opening --profile preview [--frames 1-105] [--samples N]

* Frames go to renders/<profile>/<shot>/raw/frame_0001.png. Each frame is written to a temporary name and
  renamed only when complete, so an existing file always means a finished frame.
* Existing, valid frames are skipped (resume after interruption). A frame is re-rendered if missing, empty
  or unreadable.
* The scene is built once per process; persistent data keeps the BVH between frames.
* Also writes shot.json (SFX events, subtitles, fps, timings) for the assembly step.
"""
import os, sys, time, json, argparse, importlib
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..'))
_PYDEPS = os.path.join(ROOT, 'tools', 'windows', 'pydeps')
if os.path.isdir(_PYDEPS):
    sys.path.insert(0, _PYDEPS)   # Pillow installed locally by tools/windows/run_local_test.ps1
sys.path.insert(0, os.path.join(HERE, 'scripts')); sys.path.insert(0, os.path.join(HERE, 'shots'))
ap = argparse.ArgumentParser()
ap.add_argument('shot'); ap.add_argument('--profile', default='preview')
ap.add_argument('--frames', default=None); ap.add_argument('--samples', type=int, default=None)
ap.add_argument('--out', default=None)
a = ap.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:])
import bpy
from PIL import Image
prof = dict(json.load(open(os.path.join(ROOT, 'src', 'config', 'render.json')))['profiles'][a.profile])
if a.samples:
    prof['samples'] = a.samples
mod = importlib.import_module(a.shot)
t_build = time.time()
meta = mod.build(prof)
t_build = time.time() - t_build
s = bpy.context.scene
out = os.path.abspath(a.out) if a.out else os.path.join(ROOT, 'renders', a.profile, a.shot)
raw = os.path.join(out, 'raw'); os.makedirs(raw, exist_ok=True)
frames = range(s.frame_start, s.frame_end + 1)
if a.frames:
    if '-' in a.frames:
        start, end = map(int, a.frames.split('-'))
        frames = range(start, end + 1)
    else:
        frames = [int(frame) for frame in a.frames.split(',')]
    if not frames or min(frames) < s.frame_start or max(frames) > s.frame_end:
        ap.error(f'frames must be inside {s.frame_start}-{s.frame_end}')


def valid(p):
    try:
        if os.path.getsize(p) < 2048:
            return False
        with Image.open(p) as im:
            im.verify()
        return True
    except Exception:
        return False


timings = {}
tp = os.path.join(out, 'timings.json')
if os.path.exists(tp):
    timings = json.load(open(tp))
for f in frames:
    p = os.path.join(raw, f'frame_{f:04d}.png')
    if valid(p):
        continue
    s.frame_set(f)
    tmp = os.path.join(raw, f'.tmp_{f:04d}.png')
    s.render.filepath = tmp
    t0 = time.time()
    bpy.ops.render.render(write_still=True)
    os.replace(tmp, p)
    timings[str(f)] = round(time.time() - t0, 2)
    json.dump(timings, open(tp, 'w'))
    print(f'FRAME {f}/{max(frames)} {timings[str(f)]}s', flush=True)
meta.update(dict(shot=a.shot, profile=a.profile, fps=s.render.fps, resolution=[s.render.resolution_x, s.render.resolution_y],
                 frames=[s.frame_start, s.frame_end], samples=prof['samples'], build_seconds=round(t_build, 1)))
with open(os.path.join(out, 'shot.json'), 'w', encoding='utf-8') as file:
    json.dump(meta, file, ensure_ascii=False, indent=1)
print('SHOT DONE', out)

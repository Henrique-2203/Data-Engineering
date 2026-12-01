"""Controlled render benchmarks (Phase 04). Builds a representative scene once, then renders it under different
settings, timing the render only and measuring quality (PSNR vs a 256-sample reference).

  /opt/bpyenv/bin/python blender/bench/benchmark.py --scene concept_01_quarto --res 540
Results are appended to renders/bench/results.jsonl.
"""
import os, sys, time, json, runpy, argparse
HERE = os.path.dirname(os.path.abspath(__file__))
SCN = os.path.join(HERE, '..', 'scenes')
_PYDEPS = os.path.join(os.path.join(HERE, '..', '..'), 'tools', 'windows', 'pydeps')
if os.path.isdir(_PYDEPS):
    sys.path.insert(0, _PYDEPS)   # Pillow installed locally by tools/windows/run_local_test.ps1
sys.path.insert(0, SCN)
ap = argparse.ArgumentParser()
ap.add_argument('--scene', default='concept_01_quarto')
ap.add_argument('--res', type=int, default=540)       # width; height = 16/9
ap.add_argument('--tests', default='all')
ap.add_argument('--log', default=None, help='results file (default renders/bench/results.jsonl)')
ap.add_argument('--no-ref', action='store_true', help='skip the 256-sample reference (no PSNR)')
A = ap.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:])   # works under `blender -b --python`
os.environ['RBC_BUILD_ONLY'] = '1'
sys.argv = [A.scene + '.py']
runpy.run_path(os.path.join(SCN, A.scene + '.py'), run_name='__main__')
import bpy
import numpy as np
from PIL import Image
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
OUT = os.path.join(ROOT, 'renders', 'bench', A.scene)
os.makedirs(OUT, exist_ok=True)
s = bpy.context.scene
s.render.resolution_x, s.render.resolution_y = A.res, int(A.res * 16 / 9)
s.render.resolution_percentage = 100
s.render.use_persistent_data = False
BASE = dict(samples=s.cycles.samples, denoise=True, max_bounces=6, dof=True, persistent=False, engine='CYCLES', light_tree=True)


def apply(cfg):
    s.render.engine = 'BLENDER_EEVEE' if cfg['engine'] == 'EEVEE' else 'CYCLES'
    c = s.cycles
    c.samples = cfg['samples']; c.use_denoising = cfg['denoise']
    c.max_bounces = cfg['max_bounces']
    c.diffuse_bounces = min(3, cfg['max_bounces']); c.glossy_bounces = min(3, cfg['max_bounces'])
    c.transmission_bounces = min(6, cfg['max_bounces'])
    c.use_light_tree = cfg['light_tree']
    s.camera.data.dof.use_dof = cfg['dof']
    s.render.use_persistent_data = cfg['persistent']
    if cfg['engine'] == 'EEVEE':
        try:
            s.eevee.taa_render_samples = cfg['samples']
        except Exception:
            pass


def render(name, cfg, frames=1):
    apply(cfg)
    path = os.path.join(OUT, name + '.png')
    t0 = time.time()
    for f in range(frames):
        s.frame_set(1 + f)
        s.render.filepath = path
        bpy.ops.render.render(write_still=True)
    dt = (time.time() - t0) / frames
    return path, dt


def psnr(a, b):
    x = np.asarray(Image.open(a).convert('RGB'), dtype=np.float64)
    y = np.asarray(Image.open(b).convert('RGB'), dtype=np.float64)
    mse = ((x - y) ** 2).mean()
    return 99.0 if mse == 0 else 10 * np.log10(255 ** 2 / mse)


tests = [
    ('ref_256', dict(BASE, samples=256)),
    ('s16_dn', dict(BASE, samples=16)),
    ('s32_dn', dict(BASE, samples=32)),
    ('s64_dn', dict(BASE, samples=64)),
    ('s128_dn', dict(BASE, samples=128)),
    ('s64_nodn', dict(BASE, samples=64, denoise=False)),
    ('s32_dn_b3', dict(BASE, samples=32, max_bounces=3)),
    ('s32_dn_nodof', dict(BASE, samples=32, dof=False)),
    ('s32_dn_nolighttree', dict(BASE, samples=32, light_tree=False)),
    ('s32_dn_persist_x3', dict(BASE, samples=32, persistent=True)),
    ('s32_dn_nopersist_x3', dict(BASE, samples=32, persistent=False)),
    ('eevee_32', dict(BASE, samples=32, engine='EEVEE')),
]
nobj = len([o for o in bpy.data.objects if o.type == 'MESH'])
nmesh = len(bpy.data.meshes)
ref = None
log = open(A.log or os.path.join(ROOT, 'renders', 'bench', 'results.jsonl'), 'a')
for name, cfg in tests:
    if A.tests != 'all' and name not in A.tests.split(',') and not (name == 'ref_256' and not A.no_ref):
        continue
    frames = 3 if name.endswith('_x3') else 1
    try:
        path, dt = render(name, cfg, frames)
    except Exception as e:
        print('BENCH', name, 'FAILED', e); continue
    if name == 'ref_256':
        ref = path
    q = psnr(path, ref) if ref and name != 'ref_256' else None
    row = dict(device=(os.environ.get('RBC_DEVICE') or 'CPU').upper(), engine_device=s.cycles.device, scene=A.scene, res=f'{s.render.resolution_x}x{s.render.resolution_y}', test=name, sec_per_frame=round(dt, 2),
               psnr_vs_ref=None if q is None else round(q, 2), mesh_objects=nobj, unique_meshes=nmesh, **{k: v for k, v in cfg.items()})
    print('BENCH', json.dumps(row)); log.write(json.dumps(row) + '\n'); log.flush()

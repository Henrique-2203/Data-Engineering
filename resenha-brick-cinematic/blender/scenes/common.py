"""Shared scene setup for concept frames / shots. Run any scene with:
   /opt/bpyenv/bin/python blender/scenes/<scene>.py [--out path.png] [--pct 100] [--samples N] [--save-blend]
"""
import sys, os, argparse, math, random
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'scripts'))
import bpy
from rbc import core, world as W, materials as M
from rbc.core import ROOT, new_obj, set_collection, collection
from rbc.bricks import brick_mesh, sphere_mesh


def args(default_name):
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=os.path.join(ROOT, 'renders', 'concepts', default_name + '.png'))
    ap.add_argument('--pct', type=int, default=100)
    ap.add_argument('--samples', type=int, default=None)
    ap.add_argument('--save-blend', action='store_true')
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
    return ap.parse_args(argv)


def start(a, bloom=0.35, vignette=0.32):
    core.reset_scene()
    W.setup_render(samples=a.samples, pct=a.pct)
    W.world('#07080B', 1.0)
    W.compositor(bloom=bloom, threshold=1.6, vignette=vignette)


def void_bricks(n=70, center=(0, 0, 0), spread=(90, 90, 60), min_dist=30, seed=9, cols=('#1D222B', '#272C37', '#151920', '#3DDC97')):
    """Distant floating bricks in the void: out of focus they turn into soft bokeh shapes."""
    r = random.Random(seed)
    set_collection(collection('Void'))
    cx, cy, cz = center
    k = 0
    while k < n:
        p = (cx + r.uniform(-spread[0], spread[0]), cy + r.uniform(-spread[1] * 0.2, spread[1]), cz + r.uniform(-spread[2], spread[2]))
        if math.dist(p, center) < min_dist:
            continue
        col = cols[-1] if r.random() < 0.06 else r.choice(cols[:-1])
        o = new_obj(f'void{k}', brick_mesh(r.choice([1, 2, 2, 4]), r.choice([1, 2]), r.choice([1, 3])), M.plastic(col, 0.35), p,
                    (r.uniform(0, 360), r.uniform(0, 360), r.uniform(0, 360)))
        k += 1


def finish(a, post=None):
    if os.environ.get('RBC_BUILD_ONLY'):      # used by the benchmark / sequence renderer
        return
    if a.save_blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'blender', 'scenes', os.path.splitext(os.path.basename(a.out))[0] + '.blend'))
    raw = a.out.replace('.png', '_raw.png')
    bpy.context.scene.render.filepath = raw
    bpy.ops.render.render(write_still=True)
    if post:
        post(raw, a.out)
    else:
        os.replace(raw, a.out)
    print('WROTE', a.out)

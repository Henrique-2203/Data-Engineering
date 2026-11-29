"""QC: find frames where a character's parts interpenetrate the set or each other (no rendering, geometry only).

  python blender/qc/check_intersections.py s01_opening [--profile hybrid_test] [--step 2] [--out report.json]
  (or: blender -b --python blender/qc/check_intersections.py -- s01_opening)

For each sampled frame, each character mesh part is tested against nearby set meshes with BVH overlap.
Known/acceptable contacts (the figure sitting on its chair seat, hands on the keyboard, feet on the floor)
are reported as 'contact' when the overlap is shallow; deeper overlaps are 'penetration' and need fixing.
Output: JSON list of {frame, time, part, other, kind} + a summary printed at the end.
"""
import os, sys, json, argparse, importlib
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
_PYDEPS = os.path.join(ROOT, 'tools', 'windows', 'pydeps')
if os.path.isdir(_PYDEPS):
    sys.path.insert(0, _PYDEPS)   # Pillow installed locally by tools/windows/run_local_test.ps1
sys.path.insert(0, os.path.join(ROOT, 'blender', 'scripts')); sys.path.insert(0, os.path.join(ROOT, 'blender', 'shots'))
ap = argparse.ArgumentParser(); ap.add_argument('shot'); ap.add_argument('--profile', default='hybrid_test')
ap.add_argument('--step', type=int, default=2); ap.add_argument('--out', default=None)
a = ap.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:])
import bpy
from mathutils.bvhtree import BVHTree
prof = json.load(open(os.path.join(ROOT, 'src', 'config', 'render.json')))['profiles'][a.profile]
importlib.import_module(a.shot).build(prof)
s = bpy.context.scene
cast = [o for o in bpy.data.collections['Cast'].all_objects if o.type == 'MESH'] if 'Cast' in bpy.data.collections else []
env = [o for o in bpy.data.objects if o.type == 'MESH' and o not in cast and not o.name.startswith(('dust', 'void', 'wave_ring'))]
CONTACT_OK = ('_tile', '_seat', '_base', '_ms_pad')   # expected support contacts (floor, seat, mousepad)
PAIR_OK = [('_hs_', '_hsstand')]                        # headset resting on its stand


def bbox_world(o):
    pts = [o.matrix_world @ __import__('mathutils').Vector(c) for c in o.bound_box]
    return [min(p[i] for p in pts) for i in range(3)], [max(p[i] for p in pts) for i in range(3)]


def boxes_touch(b1, b2, pad=0.02):
    return all(b1[0][i] - pad <= b2[1][i] and b2[0][i] - pad <= b1[1][i] for i in range(3))


report = []
for f in range(s.frame_start, s.frame_end + 1, a.step):
    s.frame_set(f)
    dg = bpy.context.evaluated_depsgraph_get()
    vis = lambda o: not o.hide_render
    cs = [o for o in cast if vis(o)]
    es = [o for o in env if vis(o)]
    cb = {o: bbox_world(o) for o in cs}
    eb = {o: bbox_world(o) for o in es}
    trees = {}

    def tree(o):
        if o not in trees:
            trees[o] = BVHTree.FromObject(o, dg)
        return trees[o]
    for c in cs:
        for e in es:
            if not boxes_touch(cb[c], eb[e]):
                continue
            hits = tree(c).overlap(tree(e))
            if hits:
                ok = any(k in e.name for k in CONTACT_OK) or any(p in c.name and q in e.name for p, q in PAIR_OK)
                kind = 'contact' if ok and len(hits) < 60 else 'penetration'
                report.append(dict(frame=f, time=round((f - 1) / s.render.fps, 3), part=c.name, other=e.name, kind=kind, tris=len(hits)))
out = a.out or os.path.join(ROOT, 'renders', 'qc', f'{a.shot}_intersections.json')
os.makedirs(os.path.dirname(out), exist_ok=True)
json.dump(report, open(out, 'w'), indent=1)
pen = [r for r in report if r['kind'] == 'penetration']
print(f'QC {a.shot}: {len(report)} overlaps, {len(pen)} penetrations in {len(set(r["frame"] for r in pen))} frames -> {out}')
from collections import Counter
for (p, o), n in Counter((r['part'], r['other']) for r in pen).most_common(15):
    print(f'  {n:3d} frames  {p}  x  {o}')

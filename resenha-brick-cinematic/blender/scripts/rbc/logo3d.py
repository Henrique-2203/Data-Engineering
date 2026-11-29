"""3D version of the Resenha BR symbol, extruded from assets/brand/logo_geometry.json (same source as the 2D
signature). Geometry is not redrawn: disc, bubble, tail and eyes keep the measured proportions.
Faces -Y, centred at origin, `size` = disc diameter in scene units.
"""
import bmesh, json, math, os
from mathutils import Vector
from .core import ROOT, empty, new_obj, finish_mesh
from . import materials as M

GEOM = json.load(open(os.path.join(ROOT, 'assets', 'brand', 'logo_geometry.json')))


def _bubble_outline(k, n_arc=10):
    b = GEOM['bubble']
    x0, y0, x1, y1, r = b['x0'], b['y0'], b['x1'], b['y1'], b['corner_r']
    (tx0, ty0), (tx1, _), (ax, ay) = GEOM['tail']['points']
    slope = (ax - tx1) / (ay - ty0)
    x_cross = tx1 + slope * (y1 - ty0)          # hypotenuse meets the bubble bottom edge
    pts = []

    def arc(cx, cy, a0, a1):
        for i in range(n_arc + 1):
            a = math.radians(a0 + (a1 - a0) * i / n_arc)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    # clockwise in image space (y down): top-left -> top-right -> bottom-right -> tail -> bottom-left
    arc(x0 + r, y0 + r, 180, 270)
    arc(x1 - r, y0 + r, 270, 360)
    arc(x1 - r, y1 - r, 0, 90)
    pts.append((x_cross, y1))
    pts.append((ax, ay))
    pts.append((tx0, y1))
    arc(x0 + r, y1 - r, 90, 180)
    return [((x - 500) * k, -(y - 500) * k) for x, y in pts]


def _prism(name, outline, z0, z1, bevel):
    bm = bmesh.new()
    vb = [bm.verts.new((x, z0, y)) for x, y in outline]
    vt = [bm.verts.new((x, z1, y)) for x, y in outline]
    bm.faces.new(vb)
    bm.faces.new(vt[::-1])
    n = len(outline)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([vb[i], vb[j], vt[j], vt[i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    cap_edges = [e for e in bm.edges if all(abs(v.co.y - z0) < 1e-5 for v in e.verts) or all(abs(v.co.y - z1) < 1e-5 for v in e.verts)]
    bmesh.ops.bevel(bm, geom=cap_edges, offset=bevel, segments=3, affect='EDGES', clamp_overlap=True)
    return finish_mesh(bm, name, smooth_angle=50)


def build(name='ResenhaLogo3D', size=10.0, depth=1.2, loc=(0, 0, 0), parent=None, glow=0.0):
    k = size / 1000.0
    root = empty(name, loc, parent=parent, size=size * 0.3)
    green = M.plastic('#3DDC97', 0.24, name='logo_green') if not glow else M.glow_plastic('#3DDC97', glow, name=f'logo_green_glow{glow}')
    dark = M.plastic(GEOM['bubble']['color'], 0.3, name='logo_dark', jitter=0)
    circle = [(math.cos(2 * math.pi * i / 96) * 500 * k, math.sin(2 * math.pi * i / 96) * 500 * k) for i in range(96)]
    new_obj(f'{name}_disc', _prism(f'{name}_discm', circle, 0, depth, depth * 0.18), green, (0, 0, 0), parent=root)
    new_obj(f'{name}_glyph', _prism(f'{name}_glyphm', _bubble_outline(k), -depth * 0.12, depth * 0.3, depth * 0.06), dark, (0, 0, 0), parent=root)
    for i, e in enumerate(GEOM['eyes']):
        c = [((e['cx'] - 500) * k + math.cos(2 * math.pi * j / 48) * e['r'] * k, -(e['cy'] - 500) * k + math.sin(2 * math.pi * j / 48) * e['r'] * k) for j in range(48)]
        new_obj(f'{name}_eye{i}', _prism(f'{name}_eyem{i}', c, -depth * 0.14, depth * 0.2, depth * 0.03), green, (0, 0, 0), parent=root)
    return root

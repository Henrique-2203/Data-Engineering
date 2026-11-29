"""Procedural brick geometry. 1 unit = stud pitch. Plate = 0.4, brick = 1.2 (3 plates).

Meshes are cached and shared between objects (cheap instancing in Cycles); colour comes from object-level
material slots. Every piece has bevelled edges and a small seam gap so assemblies read as real parts.
"""
import bmesh, math
from mathutils import Matrix, Vector
from .core import cached, finish_mesh, new_obj

PLATE = 0.4
GAP = 0.012
STUD_R = 0.30
STUD_H = 0.18


def _bevel_all(bm, offset, segs=3):
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=offset, segments=segs, profile=0.5,
                    affect='EDGES', clamp_overlap=True)


def _add_studs(bm, positions, z, r=STUD_R, h=STUD_H, segs=22):
    for (x, y) in positions:
        bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=r, radius2=r, depth=h,
                              matrix=Matrix.Translation((x, y, z + h / 2 - 0.01)))
    top = z + h - 0.01
    edges = [e for e in bm.edges if all(abs(v.co.z - top) < 1e-4 for v in e.verts)]
    bmesh.ops.bevel(bm, geom=edges, offset=0.035, segments=2, profile=0.5, affect='EDGES', clamp_overlap=True)


def rbox_mesh(sx, sy, sz, bevel=0.04, segs=3, base=True):
    """Rounded box. base=True: z from 0..sz, else centred."""
    key = ('rbox', round(sx, 4), round(sy, 4), round(sz, 4), bevel, segs, base)

    def build():
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        for v in bm.verts:
            v.co.x *= sx; v.co.y *= sy; v.co.z *= sz
            if base:
                v.co.z += sz / 2
        _bevel_all(bm, min(bevel, min(sx, sy, sz) * 0.45), segs)
        return finish_mesh(bm, f'rbox_{sx:.2f}x{sy:.2f}x{sz:.2f}')
    return cached(key, build)


def brick_mesh(w, d, plates=3, studs=True, bevel=0.03):
    key = ('brick', w, d, plates, studs, bevel)

    def build():
        bm = bmesh.new()
        h = plates * PLATE - GAP
        bmesh.ops.create_cube(bm, size=1.0)
        for v in bm.verts:
            v.co.x = v.co.x * (w - 2 * GAP)
            v.co.y = v.co.y * (d - 2 * GAP)
            v.co.z = (v.co.z + 0.5) * h
        _bevel_all(bm, bevel, 2)
        if studs:
            pos = [(-w / 2 + 0.5 + i, -d / 2 + 0.5 + j) for i in range(w) for j in range(d)]
            _add_studs(bm, pos, h)
        return finish_mesh(bm, f'brick_{w}x{d}x{plates}{"" if studs else "_tile"}')
    return cached(key, build)


def round_mesh(r=0.48, plates=3, stud=True, segs=28):
    key = ('round', r, plates, stud)

    def build():
        bm = bmesh.new()
        h = plates * PLATE - GAP
        bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=r, radius2=r, depth=h,
                              matrix=Matrix.Translation((0, 0, h / 2)))
        _bevel_all_edges_by_z(bm, [0, h], 0.03)
        if stud:
            _add_studs(bm, [(0, 0)], h)
        return finish_mesh(bm, f'round_{r}_{plates}')
    return cached(key, build)


def _bevel_all_edges_by_z(bm, zs, off):
    edges = [e for e in bm.edges if any(all(abs(v.co.z - z) < 1e-4 for v in e.verts) for z in zs)]
    bmesh.ops.bevel(bm, geom=edges, offset=off, segments=2, profile=0.5, affect='EDGES', clamp_overlap=True)


def cylinder_mesh(r1, r2, h, segs=24, bevel=0.02, base=True, axis='Z'):
    key = ('cyl', r1, r2, h, segs, bevel, base, axis)

    def build():
        bm = bmesh.new()
        z0 = h / 2 if base else 0
        bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=r1, radius2=r2, depth=h,
                              matrix=Matrix.Translation((0, 0, z0)))
        if bevel:
            zs = [0, h] if base else [-h / 2, h / 2]
            _bevel_all_edges_by_z(bm, zs, bevel)
        if axis != 'Z':
            rot = Matrix.Rotation(math.radians(90), 4, 'Y' if axis == 'X' else 'X')
            bmesh.ops.transform(bm, matrix=rot, verts=bm.verts)
        return finish_mesh(bm, f'cyl_{r1}_{r2}_{h}')
    return cached(key, build)


def slope_mesh(w, d, plates=3, bevel=0.03):
    """Classic slope: full height at the back (+y), sloping to one plate at the front."""
    key = ('slope', w, d, plates)

    def build():
        bm = bmesh.new()
        h = plates * PLATE - GAP
        hx, hy = w / 2 - GAP, d / 2 - GAP
        lo = PLATE - GAP
        back_y = hy - 1.0 + 0.0 if d > 1 else hy - 0.4
        pts = [(-hx, -hy, 0), (hx, -hy, 0), (hx, hy, 0), (-hx, hy, 0),
               (-hx, -hy, lo), (hx, -hy, lo), (hx, back_y, h), (-hx, back_y, h),
               (hx, hy, h), (-hx, hy, h)]
        v = [bm.verts.new(p) for p in pts]
        faces = [(0, 3, 2, 1), (0, 1, 5, 4), (4, 5, 6, 7), (7, 6, 8, 9), (2, 3, 9, 8),
                 (1, 2, 8, 6, 5), (0, 4, 7, 9, 3)]
        for f in faces:
            bm.faces.new([v[i] for i in f])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        _bevel_all(bm, bevel, 2)
        if d > 1:
            _add_studs(bm, [(-w / 2 + 0.5 + i, hy - 0.5) for i in range(w)], h)
        return finish_mesh(bm, f'slope_{w}x{d}')
    return cached(key, build)


def torus_mesh(R, r, arc_deg=360, segs=40, rsegs=14, cap=True):
    """Torus (or arc of a torus) in the XZ plane around the Y axis, starting at +X going counter-clockwise."""
    key = ('torus', R, r, arc_deg, segs, rsegs)

    def build():
        bm = bmesh.new()
        n = segs + (0 if arc_deg >= 360 else 1)
        rings = []
        for i in range(n):
            a = math.radians(arc_deg) * i / segs
            c = Vector((math.cos(a) * R, 0, math.sin(a) * R))
            radial = Vector((math.cos(a), 0, math.sin(a)))
            ring = []
            for j in range(rsegs):
                b = 2 * math.pi * j / rsegs
                p = c + radial * (math.cos(b) * r) + Vector((0, math.sin(b) * r, 0))
                ring.append(bm.verts.new(p))
            rings.append(ring)
        closed = arc_deg >= 360
        for i in range(n if closed else n - 1):
            a, b = rings[i], rings[(i + 1) % n]
            for j in range(rsegs):
                bm.faces.new([a[j], a[(j + 1) % rsegs], b[(j + 1) % rsegs], b[j]])
        if not closed and cap:
            bm.faces.new(rings[0][::-1]); bm.faces.new(rings[-1])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        return finish_mesh(bm, f'torus_{R}_{r}_{arc_deg}', smooth_angle=80)
    return cached(key, build)


def sphere_mesh(r, segs=24, rings=12):
    key = ('sphere', r, segs)

    def build():
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=r)
        return finish_mesh(bm, f'sphere_{r}', smooth_angle=90)
    return cached(key, build)


# ---------- placement helpers ----------

def brick(name, w, d, plates, mat, loc, rot_z=0, studs=True, parent=None):
    return new_obj(name, brick_mesh(w, d, plates, studs), mat, loc, (0, 0, rot_z), parent=parent)


def rbox(name, size, mat, loc, rot=(0, 0, 0), bevel=0.04, parent=None, base=True):
    return new_obj(name, rbox_mesh(*size, bevel=bevel, base=base), mat, loc, rot, parent=parent)


def cyl(name, r, h, mat, loc, rot=(0, 0, 0), r2=None, segs=24, bevel=0.02, parent=None):
    return new_obj(name, cylinder_mesh(r, r if r2 is None else r2, h, segs, bevel), mat, loc, rot, parent=parent)

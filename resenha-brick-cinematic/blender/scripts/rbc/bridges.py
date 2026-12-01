"""Green brick bridges between islands, the visual metaphor of friendship.

state: 'built' | 'broken' (fraction present, missing pieces fall into the void) |
       'rebuild' (front position s0 along the path: placed behind, glowing at the front, flying in ahead).
"""
import math, random
from mathutils import Vector, Matrix
from .core import empty, new_obj, brand
from . import materials as M
from .bricks import brick_mesh, round_mesh, rbox_mesh, PLATE

GREENS = ['#3DDC97', '#3DDC97', '#3DDC97', '#34C686', '#48E2A0']


def _bez(p0, c, p1, t):
    return p0 * (1 - t) ** 2 + c * 2 * (1 - t) * t + p1 * t * t


def _tan(p0, c, p1, t):
    return ((c - p0) * 2 * (1 - t) + (p1 - c) * 2 * t).normalized()


def _frame(t):
    x = t
    y = Vector((0, 0, 1)).cross(x).normalized()
    z = x.cross(y)
    m = Matrix((x, y, z)).transposed()
    return m.to_4x4()


def path_points(p0, p1, arch, n):
    p0, p1 = Vector(p0), Vector(p1)
    c = (p0 + p1) / 2 + Vector((0, 0, arch))
    return p0, c, p1


def bridge(name, p0, p1, arch=1.5, state='built', frac=1.0, s0=1.0, seed=1, glow=6.0, rails=True, fall_depth=18.0):
    r = random.Random(seed)
    p0, c, p1 = path_points(p0, p1, arch, 0)
    # approx length
    L = sum(((_bez(p0, c, p1, (i + 1) / 40) - _bez(p0, c, p1, i / 40)).length for i in range(40)))
    root = empty(name, (0, 0, 0), size=0.5)
    n = max(3, int(L / 2.0))
    pieces = []
    for layer in (0, 1):
        for i in range(n + (0 if layer else -1)):
            s = (i + 0.5 + 0.5 * layer) / n if layer else (i + 1.0) / n
            s = min(max(s, 0.0), 1.0)
            pos = _bez(p0, c, p1, s)
            tg = _tan(p0, c, p1, s)
            pieces.append(('deck', s, pos + Vector((0, 0, layer * PLATE)), tg, (4 if layer else 2, 2)))
    if rails:
        for i in range(0, n + 1, 2):
            s = i / n
            pos = _bez(p0, c, p1, s); tg = _tan(p0, c, p1, s)
            side = Vector((0, 0, 1)).cross(tg).normalized()
            for sg in (-1, 1):
                pieces.append(('post', s, pos + side * sg * 0.5 + Vector((0, 0, 2 * PLATE)), tg, None))
        for i in range(n):
            s = (i + 0.5) / n
            pos = _bez(p0, c, p1, s); tg = _tan(p0, c, p1, s)
            side = Vector((0, 0, 1)).cross(tg).normalized()
            for sg in (-1, 1):
                pieces.append(('rail', s, pos + side * sg * 0.5 + Vector((0, 0, 2 * PLATE + 1.6)), tg, None))
    objs = []
    for k, (kind, s, pos, tg, dims) in enumerate(pieces):
        col = r.choice(GREENS)
        mat = M.plastic(col, 0.26)
        place = True
        disp = Vector((0, 0, 0)); rot = Vector((0, 0, 0))
        glowing = False
        u = r.random()
        if state == 'broken':
            mid = math.sin(math.pi * s)
            p_miss = min(1.0, (1 - frac) * (0.55 + 0.9 * mid))
            if u < p_miss:
                if r.random() < 0.45:
                    place = False
                else:
                    disp = Vector((r.uniform(-2, 2), r.uniform(-2, 2), -r.uniform(1.5, fall_depth)))
                    rot = Vector((r.uniform(-90, 90), r.uniform(-90, 90), r.uniform(-90, 90)))
        elif state == 'rebuild':
            if s > s0:
                k_ = (s - s0) / 0.3
                if k_ > 1.0:
                    if r.random() < 0.55:
                        place = False
                    disp = Vector((r.uniform(-4, 4), r.uniform(-4, 4), -r.uniform(6, fall_depth)))
                else:
                    disp = Vector((r.uniform(-1.5, 1.5), r.uniform(-1.5, 1.5), -r.uniform(0.5, 5.0))) * k_
                    disp.z += 0.6 * (1 - k_)
                rot = Vector((r.uniform(-60, 60), r.uniform(-60, 60), r.uniform(-60, 60))) * min(1.0, k_ * 1.2)
            elif s > s0 - 0.14:
                glowing = True
        if not place:
            continue
        if glowing:
            mat = M.glow_plastic('#3DDC97', glow * (1 - (s0 - s) / 0.14) + 0.5, name=f'bridgeglow_{round(glow * (1 - (s0 - s) / 0.14), 1)}')
        if kind == 'deck':
            me = brick_mesh(dims[0], dims[1], 1)
        elif kind == 'post':
            me = round_mesh(0.42, 4, True)
        else:
            me = rbox_mesh(2.0, 0.5, 0.36, 0.06)
        o = new_obj(f'{name}_{kind}{k}', me, mat, (0, 0, 0), parent=root)
        m = Matrix.Translation(pos + disp) @ _frame(tg)
        if kind == 'post':
            m = Matrix.Translation(pos + disp)
        o.matrix_world = m
        if rot.length:
            o.rotation_euler.x += math.radians(rot.x); o.rotation_euler.y += math.radians(rot.y); o.rotation_euler.z += math.radians(rot.z)
        objs.append(o)
    root['length'] = L
    return root, objs, (p0, c, p1)


def point_on(path, s):
    p0, c, p1 = path
    return _bez(p0, c, p1, s)

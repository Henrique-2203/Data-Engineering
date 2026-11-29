"""Articulated toy figures ("Tropa" figures). Rigid moulded parts on a pivot hierarchy, like real toys.

Joint hierarchy (all Empties, rotate in degrees with Character.pose()):
  root > pelvis > hip_L/R > knee_L/R
                > spine > neck > head
                        > shoulder_L/R > elbow_L/R > wrist_L/R
Character faces -Y. Character's left = +X. Standing height ~5.0 units (+hair).
Expressions are printed-face atlas cells, switched with constant keys (stop-motion replacement faces).
"""
import bpy, bmesh, math, json, os
from mathutils import Vector, Matrix
from .core import ROOT, new_obj, empty, finish_mesh, cached, link
from . import materials as M, textures as T
from .bricks import rbox_mesh, cylinder_mesh, sphere_mesh, torus_mesh

CAST = json.load(open(os.path.join(ROOT, 'blender', 'characters', 'cast.json')))

HEAD_R, HEAD_H = 0.62, 1.12
TORSO_BW, TORSO_TW, TORSO_H, TORSO_D = 1.80, 1.40, 1.52, 0.84
PELVIS_Z = 1.76


# ------------------------------------------------------------------ meshes
def head_mesh(segs=56):
    def build():
        bm = bmesh.new()
        uv = bm.loops.layers.uv.new('UVMap')
        rb, rt = 0.13, 0.19
        prof = []
        for k in range(7):
            a = -math.pi / 2 + (math.pi / 2) * k / 6
            prof.append((HEAD_R - rb + math.cos(a) * rb, rb + math.sin(a) * rb))
        for k in range(1, 8):
            z = rb + (HEAD_H - rb - rt) * k / 8
            prof.append((HEAD_R * (1 + 0.03 * math.sin(math.pi * (z / HEAD_H))), z))
        for k in range(7):
            a = (math.pi / 2) * k / 6
            prof.append((HEAD_R - rt + math.cos(a) * rt, HEAD_H - rt + math.sin(a) * rt))
        rings = []
        for i in range(segs + 1):
            u = i / segs
            al = 2 * math.pi * (u - 0.5)
            rings.append([bm.verts.new((r * math.sin(al), -r * math.cos(al), z)) for (r, z) in prof])
        for i in range(segs):
            for j in range(len(prof) - 1):
                f = bm.faces.new([rings[i][j], rings[i + 1][j], rings[i + 1][j + 1], rings[i][j + 1]])
                for lp, (ii, jj) in zip(f.loops, [(i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)]):
                    lp[uv].uv = (ii / segs, prof[jj][1] / HEAD_H)
        bot = bm.verts.new((0, 0, 0)); top = bm.verts.new((0, 0, HEAD_H))
        for i in range(segs):
            f = bm.faces.new([rings[i + 1][0], rings[i][0], bot])
            for lp in f.loops: lp[uv].uv = (0.001, 0.001)
            f = bm.faces.new([rings[i][-1], rings[i + 1][-1], top])
            for lp in f.loops: lp[uv].uv = (0.001, 0.999)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        # neck stud / top stud (hidden by hair, kept for toy authenticity)
        return finish_mesh(bm, 'fig_head', smooth_angle=70)
    return cached('fig_head', build)


def torso_mesh():
    def build():
        bm = bmesh.new()
        bw, tw, h, d = TORSO_BW / 2, TORSO_TW / 2, TORSO_H, TORSO_D / 2
        td = d * 0.88
        pts = [(-bw, -d, 0), (bw, -d, 0), (bw, d, 0), (-bw, d, 0),
               (-tw, -td, h), (tw, -td, h), (tw, td, h), (-tw, td, h)]
        v = [bm.verts.new(p) for p in pts]
        for f in [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]:
            bm.faces.new([v[i] for i in f])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=0.07, segments=4, profile=0.5, affect='EDGES', clamp_overlap=True)
        uv = bm.loops.layers.uv.new('UVMap')
        bm.normal_update()
        for f in bm.faces:
            for lp in f.loops:
                if f.normal.y < -0.25:
                    lp[uv].uv = ((lp.vert.co.x + TORSO_BW / 2) / TORSO_BW, lp.vert.co.z / TORSO_BW)
                else:
                    lp[uv].uv = (0.002, 0.998)
        return finish_mesh(bm, 'fig_torso', smooth_angle=40)
    return cached('fig_torso', build)


def hand_mesh():
    """C-shaped gripping hand (axis = local Y) on a short wrist stem."""
    def build():
        bm = bmesh.new()
        R, r, gap = 0.17, 0.085, 70
        segs, rs = 30, 12
        arc = 360 - gap
        start = -90 + gap / 2   # opening faces down/forward
        rings = []
        for i in range(segs + 1):
            a = math.radians(start + arc * i / segs)
            c = Vector((math.cos(a) * R, 0, math.sin(a) * R))
            rad = Vector((math.cos(a), 0, math.sin(a)))
            rings.append([bm.verts.new(c + rad * math.cos(2 * math.pi * j / rs) * r + Vector((0, math.sin(2 * math.pi * j / rs) * r * 1.25, 0))) for j in range(rs)])
        for i in range(segs):
            for j in range(rs):
                bm.faces.new([rings[i][j], rings[i][(j + 1) % rs], rings[i + 1][(j + 1) % rs], rings[i + 1][j]])
        for ring in (rings[0], rings[-1][::-1]):
            c = bm.verts.new(sum((v.co for v in ring), Vector()) / rs)
            for j in range(rs):
                bm.faces.new([ring[(j + 1) % rs], ring[j], c])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        for v in bm.verts:
            v.co.z -= R + 0.08
        bmesh.ops.create_cone(bm, cap_ends=True, segments=16, radius1=0.1, radius2=0.1, depth=0.16,
                              matrix=Matrix.Translation((0, 0, -0.06)))
        return finish_mesh(bm, 'fig_hand', smooth_angle=80)
    return cached('fig_hand', build)


def _metaball_mesh(name, elements, resolution=0.035, threshold=0.6):
    mb = bpy.data.metaballs.new(name + 'MB')
    mb.resolution = resolution
    mb.render_resolution = resolution
    mb.threshold = threshold
    for e in elements:
        el = mb.elements.new(type=e.get('type', 'BALL'))
        # the iso-surface of a metaball sits at ~0.67 x its radius (threshold 0.6, stiffness 2):
        # scale so 'r' is the visible radius
        el.co = e['co']; el.radius = e['r'] * 1.45
        el.stiffness = e.get('stiff', 2.0)
        if 'size' in e:
            el.size_x, el.size_y, el.size_z = e['size']
        el.use_negative = e.get('neg', False)
    ob = bpy.data.objects.new(name + 'MBobj', mb)
    bpy.context.scene.collection.objects.link(ob)
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    bpy.data.objects.remove(ob); bpy.data.metaballs.remove(mb)
    for p in me.polygons:
        p.use_smooth = True
    return me


def hair_shell_mesh(key, t=0.11, front_h=0.84, back_h=0.28, side_h=0.45, grooves=0.025, groove_n=9,
                    part=None, quiff=0.0, top_lift=0.06, segs=64, rows=18):
    """Sculpted hair cap: the head profile offset outward above a hairline, with moulded strand grooves."""
    def build():
        bm = bmesh.new()
        H, R = HEAD_H, HEAD_R

        def head_r(z):
            return R * (1 + 0.03 * math.sin(math.pi * z / H))

        rc = 0.19

        def profile(zh):
            """(r, z) samples, uniform in arc length: side wall -> corner arc -> flat crown."""
            zc = H - rc
            pts = []
            side_len = max(0.0, zc - zh)
            arc_len = (rc + t) * math.pi / 2
            top_len = R - rc
            L = side_len + arc_len + top_len
            for k in range(rows + 1):
                d = L * k / rows
                if d <= side_len:
                    z = zh + d; pts.append((head_r(z) + t, z))
                elif d <= side_len + arc_len:
                    a2 = (d - side_len) / (rc + t)
                    pts.append((R - rc + (rc + t) * math.cos(a2), zc + (rc + t) * math.sin(a2)))
                else:
                    f = (d - side_len - arc_len) / top_len
                    pts.append(((R - rc) * (1 - f), H + t + top_lift * math.sin(f * math.pi / 2)))
            return pts

        grid = []
        for i in range(segs):
            al = 2 * math.pi * i / segs - math.pi          # -pi..pi, 0 = front (-Y)
            a = abs(al) / math.pi                           # 0 front .. 1 back
            side = math.exp(-((a - 0.5) / 0.12) ** 2)       # dip for sideburns/ears
            zh = (front_h * (1 - a) ** 1.4 + back_h * (1 - (1 - a) ** 1.4)) * H
            if a < 0.7:
                zh = min(zh, (front_h - (front_h - side_h) * side) * H)
            col = []
            for k, (rr, z0) in enumerate(profile(zh)):
                v = k / rows
                g = 1 + grooves * math.sin(groove_n * al + 2.5 * v) * (0.3 + v) * (rr > 0.15)
                if part is not None:
                    g -= 0.05 * math.exp(-((al - math.radians(part)) / 0.07) ** 2) * (v > 0.2)
                q = quiff * math.exp(-(al / 0.6) ** 2) * max(0.0, v - 0.4)
                col.append(bm.verts.new((rr * g * math.sin(al), -rr * g * math.cos(al), z0 + q)))
            grid.append(col)
        for i in range(segs):
            a, b = grid[i], grid[(i + 1) % segs]
            for k in range(rows):
                bm.faces.new([a[k], b[k], b[k + 1], a[k + 1]])
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
        # close crown
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = finish_mesh(bm, f'hairshell_{key}', smooth_angle=80)
        return me
    return cached(('hairshell', key), build)


HAIR_SHELLS = {
    'swept':  dict(t=0.10, front_h=0.80, back_h=0.30, grooves=0.03, groove_n=7, top_lift=0.10),
    'neat':   dict(t=0.10, front_h=0.86, back_h=0.32, grooves=0.018, groove_n=11, part=35, quiff=0.10, top_lift=0.08),
    'messy':  dict(t=0.13, front_h=0.80, back_h=0.24, grooves=0.05, groove_n=6, top_lift=0.12),
    'curly':  dict(t=0.12, front_h=0.82, back_h=0.26, grooves=0.0, top_lift=0.10),
    'cap_tufts': dict(t=0.07, front_h=0.92, back_h=0.30, side_h=0.42, grooves=0.03, groove_n=14, top_lift=0.0),
}


# ------------------------------------------------------------------ hair styles (head-local coords)
def _shell(n_theta, n_phi, R, cz, zmin, face_cut=0.55, jitter=0.0, rr=0.2, seed=1, sz=1.0):
    import random
    r = random.Random(seed)
    out = []
    for i in range(n_phi):
        ph = math.radians(5 + 85 * i / max(1, n_phi - 1))       # from top towards equator
        for j in range(n_theta):
            th = 2 * math.pi * (j + 0.5 * (i % 2)) / n_theta
            x, y, z = R * math.sin(ph) * math.sin(th), -R * math.sin(ph) * math.cos(th), cz + R * math.cos(ph) * sz
            if z < zmin:
                continue
            if y < -0.2 and z < cz + face_cut * R * sz and abs(x) < 0.55:
                continue
            out.append({'co': (x + r.uniform(-jitter, jitter), y + r.uniform(-jitter, jitter), z + r.uniform(-jitter, jitter)),
                        'r': rr * r.uniform(0.85, 1.15)})
    return out


def hair_elements(style):
    H = HEAD_H
    face_neg = {'co': (0, -0.95, 0.36), 'r': 0.50, 'neg': True, 'type': 'ELLIPSOID', 'size': (1.0, 0.8, 1.0), 'stiff': 2}
    if style == 'swept':
        el = [{'co': (0, 0.06, H * 0.78), 'r': 0.70, 'type': 'ELLIPSOID', 'size': (1.0, 1.0, 0.72), 'stiff': 2},
              {'co': (0, 0.30, H * 0.45), 'r': 0.55, 'type': 'ELLIPSOID', 'size': (1.05, 0.7, 0.9)},
              {'co': (-0.30, -0.47, H * 0.96), 'r': 0.30, 'type': 'ELLIPSOID', 'size': (1.3, 0.7, 0.55)},
              {'co': (0.05, -0.55, H * 1.00), 'r': 0.30, 'type': 'ELLIPSOID', 'size': (1.4, 0.65, 0.55)},
              {'co': (0.38, -0.46, H * 0.93), 'r': 0.28, 'type': 'ELLIPSOID', 'size': (1.1, 0.7, 0.6)},
              {'co': (0.20, -0.28, H * 1.16), 'r': 0.32, 'type': 'ELLIPSOID', 'size': (1.4, 1.1, 0.5)},
              {'co': (0.60, -0.05, H * 0.60), 'r': 0.18}, {'co': (-0.60, -0.05, H * 0.60), 'r': 0.18}, face_neg]
        return el
    if style == 'curly':
        el = _shell(18, 7, 0.74, H * 0.66, H * 0.28, face_cut=0.40, jitter=0.04, rr=0.165, seed=11)
        el += [{'co': (0, 0.05, H * 0.80), 'r': 0.52, 'type': 'ELLIPSOID', 'size': (1.0, 1.0, 0.8)}]
        return el
    if style == 'neat':
        return [{'co': (0, 0.05, H * 0.86), 'r': 0.68, 'type': 'ELLIPSOID', 'size': (1.0, 1.0, 0.62)},
                {'co': (0, 0.28, H * 0.52), 'r': 0.52, 'type': 'ELLIPSOID', 'size': (1.05, 0.7, 0.85)},
                {'co': (0.22, -0.42, H * 0.98), 'r': 0.30, 'type': 'ELLIPSOID', 'size': (1.4, 0.8, 0.45)},
                {'co': (-0.25, -0.40, H * 1.02), 'r': 0.26, 'type': 'ELLIPSOID', 'size': (1.0, 0.8, 0.5)},
                {'co': (0.6, 0.0, H * 0.62), 'r': 0.14}, {'co': (-0.6, 0.0, H * 0.62), 'r': 0.14}, face_neg]
    if style == 'messy':
        el = [{'co': (0, 0.05, H * 0.80), 'r': 0.70, 'type': 'ELLIPSOID', 'size': (1.0, 1.0, 0.72)},
              {'co': (0, 0.32, H * 0.46), 'r': 0.56, 'type': 'ELLIPSOID', 'size': (1.1, 0.75, 0.95)}, face_neg]
        import random
        r = random.Random(4)
        for k in range(11):
            a = math.radians(-160 + k * 32)
            el.append({'co': (0.55 * math.sin(a), -0.55 * math.cos(a) * 0.9, H * (1.02 + r.uniform(-0.05, 0.1))),
                       'r': 0.25, 'type': 'ELLIPSOID', 'size': (0.6, 0.6, 1.25)})
        el += [{'co': (-0.32, -0.50, H * 0.92), 'r': 0.26, 'type': 'ELLIPSOID', 'size': (0.9, 0.6, 0.9)},
               {'co': (0.06, -0.56, H * 0.96), 'r': 0.26, 'type': 'ELLIPSOID', 'size': (0.9, 0.6, 0.8)},
               {'co': (0.40, -0.48, H * 0.90), 'r': 0.24, 'type': 'ELLIPSOID', 'size': (0.9, 0.6, 0.9)}]
        return el
    if style == 'cap_tufts':
        return [{'co': (0.58, -0.25, H * 0.66), 'r': 0.17}, {'co': (-0.58, -0.25, H * 0.66), 'r': 0.17},
                {'co': (0.52, 0.30, H * 0.62), 'r': 0.2}, {'co': (-0.52, 0.30, H * 0.62), 'r': 0.2},
                {'co': (0.28, 0.58, H * 0.62), 'r': 0.13}, {'co': (-0.28, 0.58, H * 0.62), 'r': 0.13}, {'co': (0, 0.63, H * 0.60), 'r': 0.14}]
    raise ValueError(style)


# ------------------------------------------------------------------ Character
JOINTS = ['root', 'pelvis', 'hip_L', 'hip_R', 'knee_L', 'knee_R', 'spine', 'neck', 'head',
          'shoulder_L', 'shoulder_R', 'elbow_L', 'elbow_R', 'wrist_L', 'wrist_R']

REST = {'shoulder_L': (0, -12, 0), 'shoulder_R': (0, 12, 0), 'elbow_L': (-28, 0, 0), 'elbow_R': (-28, 0, 0)}

POSES = {
    'stand': {},
    'sit': {'hip_L': (-90, 0, 0), 'hip_R': (-90, 0, 0), 'knee_L': (90, 0, 0), 'knee_R': (90, 0, 0)},
    'type': {'shoulder_L': (-48, -8, 0), 'shoulder_R': (-48, 8, 0), 'elbow_L': (-38, 0, 0), 'elbow_R': (-38, 0, 0),
             'wrist_L': (0, 0, 0), 'wrist_R': (0, 0, 0)},
    'cheer': {'shoulder_L': (-10, -150, 0), 'shoulder_R': (-10, 150, 0), 'elbow_L': (-20, 0, 0), 'elbow_R': (-20, 0, 0)},
    'slam': {'shoulder_L': (-70, -10, 0), 'shoulder_R': (-120, 10, 0), 'elbow_L': (-30, 0, 0), 'elbow_R': (-60, 0, 0)},
    'gesture': {'shoulder_L': (-60, -45, 0), 'shoulder_R': (-85, 25, 0), 'elbow_L': (-60, 0, 0), 'elbow_R': (-35, 0, 0)},
    'laugh_back': {'spine': (-14, 0, 0), 'shoulder_L': (-35, -25, 0), 'shoulder_R': (-20, 10, 0), 'elbow_L': (-80, 0, 0)},
    'think': {'shoulder_R': (-30, 5, 0), 'elbow_R': (-130, 0, 0), 'head': (8, 0, 0)},
    'slump': {'spine': (12, 0, 0), 'head': (14, 0, 0), 'shoulder_L': (-20, -6, 0), 'shoulder_R': (-20, 6, 0),
              'elbow_L': (-50, 0, 0), 'elbow_R': (-50, 0, 0)},
}


class Character:
    def __init__(self, cid, outfit=None, name=None):
        self.spec = CAST[cid]
        self.id = cid
        self.outfit = outfit or self.spec['default_outfit']
        self.name = name or cid
        self.j = {}
        self.parts = {}
        self._build()

    # -- materials
    def _mat(self, hexcol, rough=0.32, sss=0.0):
        return M.plastic(hexcol, rough=rough, sss=sss)

    def _build(self):
        sp = self.spec
        of = sp['outfits'][self.outfit]
        skin = sp['skin']
        n = self.name
        J = self.j
        J['root'] = empty(f'{n}_root', size=0.6)
        J['pelvis'] = empty(f'{n}_pelvis', (0, 0, PELVIS_Z), parent=J['root'])
        # hips & legs
        legs = self._mat(of['legs'], 0.36)
        shoes = self._mat(of['shoes'], 0.4)
        self.parts['hips'] = new_obj(f'{n}_hips', rbox_mesh(TORSO_BW, 0.86, 0.42, 0.05), legs, (0, 0, 0), parent=J['pelvis'])
        for side, sx in (('L', 1), ('R', -1)):
            hp = J[f'hip_{side}'] = empty(f'{n}_hip_{side}', (sx * 0.45, -0.42, 0.0), parent=J['pelvis'], size=0.2)
            new_obj(f'{n}_thigh_{side}', rbox_mesh(0.86, 0.84, 0.76, 0.08, base=False), legs, (0, 0.42, -0.36), parent=hp)
            kn = J[f'knee_{side}'] = empty(f'{n}_knee_{side}', (0, 0.42, -0.74), parent=hp, size=0.2)
            new_obj(f'{n}_knee_{side}_m', cylinder_mesh(0.40, 0.40, 0.84, 24, 0.03, base=False, axis='X'), legs, (0, 0, 0.0), parent=kn)
            new_obj(f'{n}_shin_{side}', rbox_mesh(0.86, 0.82, 0.62, 0.07, base=False), legs, (0, 0, -0.36), parent=kn)
            new_obj(f'{n}_foot_{side}', rbox_mesh(0.88, 1.06, 0.34, 0.09), shoes, (0, -0.11, -1.02), parent=kn)
            new_obj(f'{n}_sole_{side}', rbox_mesh(0.9, 1.08, 0.08, 0.03), self._mat(of.get('soles', '#E6E8EE'), 0.5), (0, -0.11, -1.04), parent=kn)
        # torso
        J['spine'] = empty(f'{n}_spine', (0, 0, 0.42), parent=J['pelvis'])
        tprint = T.torso_print(of['torso_print'], dict(of['print_colors'], skin=skin), f'{self.id}_{self.outfit}')
        tmat = M.decal_plastic(of['torso'], tprint, rough=of.get('torso_rough', 0.38), name=f'{n}_torso_mat')
        self.parts['torso'] = new_obj(f'{n}_torso', torso_mesh(), tmat, (0, 0, 0), parent=J['spine'])
        # arms
        up = self._mat(of['upper_arm'], 0.36)
        fo = self._mat(of['forearm'], 0.36, sss=0.0)
        hand = self._mat(skin, 0.35)
        for side, sx in (('L', 1), ('R', -1)):
            sh = J[f'shoulder_{side}'] = empty(f'{n}_shoulder_{side}', (sx * 0.86, 0, TORSO_H - 0.30), parent=J['spine'], size=0.2)
            new_obj(f'{n}_shoulderball_{side}', sphere_mesh(0.27), up, (0, 0, 0), parent=sh)
            new_obj(f'{n}_upperarm_{side}', cylinder_mesh(0.255, 0.235, 0.62, 22, 0.0), up, (0, 0, -0.62), parent=sh)
            el = J[f'elbow_{side}'] = empty(f'{n}_elbow_{side}', (0, 0, -0.60), parent=sh, size=0.15)
            new_obj(f'{n}_elbowball_{side}', sphere_mesh(0.235), fo, (0, 0, 0), parent=el)
            new_obj(f'{n}_forearm_{side}', cylinder_mesh(0.235, 0.215, 0.56, 22, 0.025), fo, (0, 0, -0.56), parent=el)
            if of.get('cuff'):
                new_obj(f'{n}_cuff_{side}', cylinder_mesh(0.225, 0.225, 0.1, 22, 0.02), self._mat(of['cuff'], 0.4), (0, 0, -0.56), parent=el)
            wr = J[f'wrist_{side}'] = empty(f'{n}_wrist_{side}', (0, 0, -0.56), parent=el, size=0.12)
            new_obj(f'{n}_hand_{side}', hand_mesh(), hand, (0, 0, 0), (0, 0, 90 * sx), parent=wr)
        # neck & head
        J['neck'] = empty(f'{n}_neck', (0, 0, TORSO_H), parent=J['spine'])
        new_obj(f'{n}_neckm', cylinder_mesh(0.27, 0.27, 0.16, 20, 0.02), hand, (0, 0, -0.02), parent=J['neck'])
        J['head'] = empty(f'{n}_head', (0, 0, 0.13), parent=J['neck'])
        atlas = T.face_atlas(self.id, sp['face'])
        self.head_mat = M.decal_plastic(skin, atlas, rough=0.30, name=f'{n}_head_mat', atlas=(T.EXPR_COLS, T.EXPR_ROWS), sss=0.06)
        self.parts['head'] = new_obj(f'{n}_headm', head_mesh(), self.head_mat, (0, 0, 0), parent=J['head'])
        # hair / headwear
        hs = of.get('hair', sp['hair'])
        hair_mat = M.plastic(hs['color'], rough=0.34)
        if hs['style'] in HAIR_SHELLS:
            shell = new_obj(f'{n}_hairshell', hair_shell_mesh(hs['style'], **HAIR_SHELLS[hs['style']]), hair_mat, (0, 0, 0), parent=J['head'])
            sol = shell.modifiers.new('solid', 'SOLIDIFY'); sol.thickness = 0.06; sol.offset = -1
            sub = shell.modifiers.new('sub', 'SUBSURF'); sub.levels = 1; sub.render_levels = 2
        if hs['style'] and hs['style'] not in ('neat', 'cap_tufts'):
            me = cached(('hair', self.id, hs['style']), lambda: _metaball_mesh(f'{self.id}{hs["style"]}', hair_elements(hs['style'])))
            new_obj(f'{n}_hair', me, hair_mat, (0, 0, 0), parent=J['head'])
        for acc in of.get('accessories', []):
            getattr(self, '_acc_' + acc['type'])(acc)
        self.pose('stand')
        self.expr(sp.get('default_expr', 'smile'))

    # -- accessories
    def _acc_headset(self, a):
        n, h = self.name, self.j['head']
        band = M.plastic(a['color'], 0.3)
        cush = M.plastic(a.get('cushion', '#24262C'), 0.6)
        acc = M.plastic(a.get('accent', a['color']), 0.25)
        R = a.get('band_r', 0.82)
        hs = empty(f'{n}_headset', (0, a.get('y', 0.0), 0), parent=h, size=0.2)
        self.parts['headset'] = hs
        bb = new_obj(f'{n}_hs_band', torus_mesh(R, 0.075, 180, 36, 12), band, (0, 0, HEAD_H * 0.52 + a.get('lift', 0.0)), (0, 0, 0), scale=(1, 1.2, 1.12), parent=hs)
        bb.scale = (1.0, 1.25, a.get('band_z', 1.1))
        for sx in (1, -1):
            cup = new_obj(f'{n}_hs_cup{sx}', cylinder_mesh(0.30, 0.27, 0.20, 28, 0.05, base=False, axis='X'), band, (sx * (R + 0.02), 0, HEAD_H * 0.52), parent=hs)
            new_obj(f'{n}_hs_cush{sx}', torus_mesh(0.19, 0.07, 360, 28, 10), cush, (sx * (R - 0.09), 0, HEAD_H * 0.52), (0, 0, 90), parent=hs)
            new_obj(f'{n}_hs_ring{sx}', torus_mesh(0.21, 0.025, 360, 28, 8), acc, (sx * (R + 0.125), 0, HEAD_H * 0.52), (0, 0, 90), parent=hs)
        if a.get('mic', True):
            cu = bpy.data.curves.new(f'{n}_mic', 'CURVE'); cu.dimensions = '3D'
            sp = cu.splines.new('BEZIER'); sp.bezier_points.add(1)
            p0, p1 = sp.bezier_points
            p0.co = (R + 0.05, -0.05, HEAD_H * 0.45); p0.handle_left = p0.co; p0.handle_right = (R + 0.1, -0.40, HEAD_H * 0.32)
            p1.co = (0.35, -0.80, HEAD_H * 0.28); p1.handle_left = (0.62, -0.85, HEAD_H * 0.28); p1.handle_right = p1.co
            cu.bevel_depth = 0.035; cu.bevel_resolution = 4; cu.resolution_u = 16
            mo = bpy.data.objects.new(f'{n}_micc', cu); link(mo); mo.parent = hs
            mo.data.materials.append(band)
            new_obj(f'{n}_mictip', sphere_mesh(0.075), acc, (0.33, -0.80, HEAD_H * 0.28), parent=hs)

    def _acc_glasses(self, a):
        n, h = self.name, self.j['head']
        fr = M.plastic(a['color'], 0.25)
        g = empty(f'{n}_glasses', (0, -HEAD_R - 0.035, HEAD_H * 0.60), parent=h, size=0.1)
        for sx in (1, -1):
            new_obj(f'{n}_rim{sx}', torus_mesh(0.135, 0.028, 360, 32, 8), fr, (sx * 0.20, 0, 0), parent=g)
            # no lens geometry: clear lenses refract the dark interior and read as sunglasses at this scale
            new_obj(f'{n}_arm{sx}', rbox_mesh(0.035, 0.66, 0.04, 0.012, base=False), fr, (sx * 0.62, 0.32, 0.02), (0, 0, sx * 4), parent=g)
        new_obj(f'{n}_bridge', torus_mesh(0.05, 0.02, 180, 12, 6), fr, (0, 0, 0.03), parent=g)

    def _acc_cap(self, a):
        n, h = self.name, self.j['head']
        mat = M.plastic(a['color'], 0.4)
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=40, v_segments=20, radius=1.0)
        for v in list(bm.verts):
            if v.co.z < -0.02:
                bm.verts.remove(v)
        me = finish_mesh(bm, f'{n}_capdome', smooth_angle=80)
        dome = new_obj(f'{n}_cap', me, mat, (0, 0.02, HEAD_H * 0.74), parent=h)
        dome.scale = (0.79, 0.81, 0.58)
        sol = dome.modifiers.new('solid', 'SOLIDIFY'); sol.thickness = 0.05
        new_obj(f'{n}_capband', cylinder_mesh(0.78, 0.77, 0.10, 40, 0.02), mat, (0, 0.02, HEAD_H * 0.70), parent=h)
        brim = new_obj(f'{n}_brim', rbox_mesh(0.95, 0.62, 0.05, 0.02, base=False), mat, (0, 0.88 if a.get('backwards', True) else -0.88, HEAD_H * 0.74), (8 if a.get('backwards', True) else -8, 0, 0), parent=h)
        new_obj(f'{n}_capbtn', sphere_mesh(0.07), M.plastic(a.get('accent', a['color']), 0.3), (0, 0.02, HEAD_H * 0.74 + 0.60), parent=h)
        if a.get('logo_color'):
            new_obj(f'{n}_capmark', cylinder_mesh(0.12, 0.12, 0.02, 20, 0, base=False, axis='Y'), M.plastic(a['logo_color'], 0.3), (0, -0.74, HEAD_H * 0.92), (-25, 0, 0), parent=h)

    def _acc_hood(self, a):
        n, sp = self.name, self.j['spine']
        mat = M.plastic(a['color'], 0.42)
        hood = new_obj(f'{n}_hood', torus_mesh(0.46, 0.17, 360, 40, 14), mat, (0, 0.10, TORSO_H - 0.02), (90, 0, 0), parent=sp)
        hood.scale = (1.15, 1.0, 1.0)
        new_obj(f'{n}_hoodback', sphere_mesh(0.42), mat, (0, 0.40, TORSO_H - 0.12), parent=sp).scale = (1.25, 0.55, 0.7)
        for sx in (1, -1):
            new_obj(f'{n}_string{sx}', cylinder_mesh(0.022, 0.022, 0.45, 8, 0.0), M.plastic(a.get('strings', '#E6E8EE'), 0.4), (sx * 0.13, -0.43, TORSO_H - 0.55), (8, 0, 0), parent=sp)
            new_obj(f'{n}_aglet{sx}', cylinder_mesh(0.03, 0.03, 0.07, 8, 0.0), M.plastic('#9AA1AE', 0.3, metallic=0.6), (sx * 0.13, -0.445, TORSO_H - 0.6), parent=sp)

    def _acc_backpack(self, a):
        n, sp = self.name, self.j['spine']
        mat = M.plastic(a['color'], 0.5)
        dark = M.plastic(a.get('accent', '#3A2A20'), 0.5)
        bp = empty(f'{n}_backpack', (0, 0.42, 0.15), parent=sp, size=0.2)
        self.parts['backpack'] = bp
        new_obj(f'{n}_bp_body', rbox_mesh(1.30, 0.55, 1.25, 0.16), mat, (0, 0.28, 0), parent=bp)
        new_obj(f'{n}_bp_pocket', rbox_mesh(0.95, 0.25, 0.55, 0.1), dark, (0, 0.62, 0.1), parent=bp)
        new_obj(f'{n}_bp_flap', rbox_mesh(1.28, 0.6, 0.18, 0.08), dark, (0, 0.30, 1.12), parent=bp)
        for sx in (1, -1):
            new_obj(f'{n}_strap{sx}', rbox_mesh(0.2, 0.06, 1.45, 0.02), dark, (sx * 0.42, -0.86, -0.05), (4, 0, 0), parent=bp)
            new_obj(f'{n}_strapT{sx}', rbox_mesh(0.2, 0.9, 0.06, 0.02), dark, (sx * 0.42, -0.42, 1.38), parent=bp)

    def _acc_wristband(self, a):
        mat = M.plastic(a['color'], 0.45)
        for side in a.get('sides', ['L']):
            new_obj(f'{self.name}_wband{side}', cylinder_mesh(0.245, 0.245, 0.14, 22, 0.03), mat, (0, 0, -0.5), parent=self.j[f'elbow_{side}'])

    def _acc_watch(self, a):
        new_obj(f'{self.name}_watch', cylinder_mesh(0.24, 0.24, 0.09, 22, 0.02), M.plastic(a['color'], 0.3), (0, 0, -0.5), parent=self.j['elbow_L'])
        new_obj(f'{self.name}_watchface', cylinder_mesh(0.09, 0.09, 0.04, 20, 0.01, base=False, axis='X'), M.plastic('#C9CED8', 0.2, metallic=0.8), (0.24, 0, -0.455), parent=self.j['elbow_L'])

    # -- posing
    def pose(self, *names, extra=None):
        for jn in JOINTS:
            if jn == 'root':
                continue   # root carries placement (see place()); poses never reset it
            r = REST.get(jn, (0, 0, 0))
            self.j[jn].rotation_euler = [math.radians(a) for a in r]
        for nm in names:
            for jn, r in POSES[nm].items():
                self.j[jn].rotation_euler = [math.radians(a) for a in r]
        for jn, r in (extra or {}).items():
            self.j[jn].rotation_euler = [math.radians(a) for a in r]
        return self

    def place(self, loc, rot_z=0):
        self.j['root'].location = loc
        self.j['root'].rotation_euler = (0, 0, math.radians(rot_z))
        return self

    def expr(self, name, frame=None):
        M.set_atlas_cell(self.head_mat, T.EXPRESSIONS.index(name), frame)
        return self

    def key(self, frame, stepped=True):
        """Keyframe all joints. stepped=True gives stop-motion (constant) interpolation."""
        for jn in JOINTS:
            o = self.j[jn]
            o.keyframe_insert('rotation_euler', frame=frame)
            o.keyframe_insert('location', frame=frame)
        if stepped:
            for jn in JOINTS:
                ad = self.j[jn].animation_data
                if ad and ad.action:
                    for fc in getattr(ad.action, 'fcurves', []):
                        for k in fc.keyframe_points:
                            k.interpolation = 'CONSTANT'

    def attach(self, obj, joint='wrist_R', loc=(0, 0, -0.25), rot=(0, 0, 0)):
        obj.parent = self.j[joint]
        obj.location = loc
        obj.rotation_euler = [math.radians(a) for a in rot]
        return obj

    @property
    def seat_height(self):
        """Seat top z that makes a 'sit'-posed figure rest on it (root at floor)."""
        return PELVIS_Z - 0.84

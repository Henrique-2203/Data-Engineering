"""Furniture and props, each built from brick-like rounded parts. Every builder returns a root Empty.
Origin = floor contact point. Front of each prop faces -Y.
"""
import bpy, bmesh, math, random
from mathutils import Matrix, Vector
from .core import empty, new_obj, cached, finish_mesh
from . import materials as M
from .bricks import rbox_mesh, brick_mesh, cylinder_mesh, sphere_mesh, torus_mesh, round_mesh, PLATE


def _p(name, me, mat, loc, parent, rot=(0, 0, 0)):
    return new_obj(name, me, mat, loc, rot, parent=parent)


def keyboard_mesh():
    def build():
        bm = bmesh.new()
        for r in range(4):
            for c in range(13 if r < 3 else 9):
                w = 0.15 if not (r == 3 and c == 4) else 0.15 * 5
                x = -0.98 + c * 0.165 + (0.08 if r == 3 else 0) + (0.33 if r == 3 and c > 4 else 0)
                if r == 3 and c > 4:
                    x += 0.5
                bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation((x + w / 2 - 0.075, -0.27 + r * 0.17, 0.05)) @ Matrix.Diagonal((w, 0.15, 0.08, 1)))
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=0.018, segments=2, affect='EDGES', clamp_overlap=True)
        return finish_mesh(bm, 'keys')
    return cached('keys', build)


def desk(name, parent, loc, rot_z=0, top='#1B1E24', legs='#272C37', w=8.0, d=3.0, h=2.6):
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    _p(f'{name}_top', brick_mesh(int(w), int(d), 1, studs=False), M.plastic(top, 0.3), (0, 0, h - PLATE), root)
    for sx in (-1, 1):
        for sy in (-1, 1):
            _p(f'{name}_leg{sx}{sy}', round_mesh(0.3, int((h - PLATE) / PLATE), False), M.plastic(legs, 0.35), (sx * (w / 2 - 0.5), sy * (d / 2 - 0.5), 0), root)
    _p(f'{name}_brace', rbox_mesh(w - 1.2, 0.3, 0.3, 0.05), M.plastic(legs, 0.35), (0, d / 2 - 0.5, 0.6), root)
    return root


def monitor(name, parent, loc, rot_z=0, screen_img=None, on=True, frame='#14161B', w=4.2, h=2.5, strength=1.1):
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    fm = M.plastic(frame, 0.32)
    _p(f'{name}_base', rbox_mesh(1.6, 1.0, 0.12, 0.05), fm, (0, 0.15, 0), root)
    _p(f'{name}_neck', rbox_mesh(0.3, 0.18, 1.0, 0.05), fm, (0, 0.35, 0.1), root)
    _p(f'{name}_bezel', rbox_mesh(w, 0.22, h, 0.07), fm, (0, 0.25, 0.9), root)
    me = bpy.data.meshes.new(f'{name}_scr')
    hw, hh = w / 2 - 0.1, h - 0.1
    me.from_pydata([(-hw, 0, 0.95), (hw, 0, 0.95), (hw, 0, 0.9 + hh), (-hw, 0, 0.9 + hh)], [], [(0, 1, 2, 3)])
    me.uv_layers.new(name='UVMap')
    for i, uv in enumerate([(0, 0), (1, 0), (1, 1), (0, 1)]):
        me.uv_layers[0].data[i].uv = uv
    scr = new_obj(f'{name}_screen', me, M.screen(screen_img, strength, off=not on), (0, 0.13, 0), parent=root)
    root['screen'] = scr.name
    return root


def pc_tower(name, parent, loc, rot_z=0, case='#14161B', glow='#3DDC97', on=True):
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    cm = M.plastic(case, 0.3)
    _p(f'{name}_case', rbox_mesh(1.5, 2.8, 3.2, 0.08), cm, (0, 0, 0), root)
    _p(f'{name}_glass', rbox_mesh(0.06, 2.4, 2.7, 0.02), M.transparent('#9FB2C8', 0.08), (-0.76, 0, 0.25), root)
    gm = M.emissive(glow, 6.0 if on else 0.0, name=f'pcglow_{glow}_{on}')
    for k in range(2):
        _p(f'{name}_fan{k}', torus_mesh(0.42, 0.05, 360, 32, 8), gm if on else cm, (-0.55, -0.55 + k * 1.1, 2.05), root, (0, 0, 90))
    _p(f'{name}_strip', rbox_mesh(0.08, 0.06, 2.6, 0.02), gm if on else cm, (0.3, -1.42, 0.3), root)
    _p(f'{name}_btn', cylinder_mesh(0.09, 0.09, 0.05, 16, 0.01, base=False, axis='Y'), gm if on else cm, (-0.3, -1.42, 2.9), root)
    return root


def chair(name, parent, loc, rot_z=0, main='#15171C', accent='#3DDC97', seat_h=0.92):
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    mm, am = M.plastic(main, 0.42), M.plastic(accent, 0.35)
    for k in range(5):
        a = k * 72
        _p(f'{name}_spoke{k}', rbox_mesh(0.22, 1.1, 0.14, 0.05), mm, (math.sin(math.radians(a)) * 0.5, -math.cos(math.radians(a)) * 0.5, 0.12), root, (0, 0, a))
        _p(f'{name}_wheel{k}', sphere_mesh(0.12, 12, 6), mm, (math.sin(math.radians(a)) * 1.0, -math.cos(math.radians(a)) * 1.0, 0.1), root)
    _p(f'{name}_piston', cylinder_mesh(0.14, 0.14, seat_h - 0.3, 16, 0.02), M.plastic('#9AA1AE', 0.2, metallic=0.8), (0, 0, 0.2), root)
    _p(f'{name}_seat', rbox_mesh(2.0, 1.9, 0.32, 0.12), mm, (0, 0, seat_h - 0.32), root)
    _p(f'{name}_seatin', rbox_mesh(1.3, 1.6, 0.05, 0.03), am, (0, -0.05, seat_h - 0.01), root)
    _p(f'{name}_back', rbox_mesh(1.9, 0.32, 2.9, 0.14), mm, (0, 0.92, seat_h - 0.1), root, (-8, 0, 0))
    _p(f'{name}_backin', rbox_mesh(0.55, 0.05, 2.3, 0.02), am, (0, 0.74, seat_h + 0.25), root, (-8, 0, 0))
    _p(f'{name}_head', rbox_mesh(1.2, 0.36, 0.55, 0.15), am, (0, 1.32, seat_h + 2.65), root, (-8, 0, 0))
    # no armrests: figures hop in from the side (animation), armrests would clip the legs
    _p(f'{name}_wing', rbox_mesh(2.1, 0.2, 0.5, 0.08), am, (0, 0.95, seat_h + 2.05), root, (-8, 0, 0))
    return root


def office_chair(name, parent, loc, rot_z=0, main='#3A3F4A', seat_h=0.92):
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    mm = M.plastic(main, 0.5)
    dk = M.plastic('#1D222B', 0.4)
    for k in range(5):
        a = k * 72
        _p(f'{name}_spoke{k}', rbox_mesh(0.2, 1.0, 0.12, 0.05), dk, (math.sin(math.radians(a)) * 0.45, -math.cos(math.radians(a)) * 0.45, 0.12), root, (0, 0, a))
    _p(f'{name}_piston', cylinder_mesh(0.13, 0.13, seat_h - 0.3, 16, 0.02), dk, (0, 0, 0.2), root)
    _p(f'{name}_seat', rbox_mesh(1.9, 1.8, 0.28, 0.12), mm, (0, 0, seat_h - 0.28), root)
    _p(f'{name}_back', rbox_mesh(1.8, 0.26, 1.8, 0.14), mm, (0, 0.9, seat_h + 0.3), root, (-6, 0, 0))
    _p(f'{name}_backpost', rbox_mesh(0.25, 0.15, 0.6, 0.04), dk, (0, 0.95, seat_h - 0.1), root)
    return root


def bookshelf_wall(name, parent, loc, rot_z=0, length=5, plank='#3A2F28', seed=1, items=('books', 'trophy', 'plant')):
    """A wall shelf with books and objects. Origin at the wall surface, shelf extends to -Y."""
    r = random.Random(seed)
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    _p(f'{name}_plank', brick_mesh(length, 2, 1, studs=False), M.plastic(plank, 0.4), (0, -1.0, 0), root)
    for sx in (-1, 1):
        _p(f'{name}_brk{sx}', rbox_mesh(0.2, 0.9, 0.5, 0.03), M.plastic('#9AA1AE', 0.3, metallic=0.6), (sx * (length / 2 - 0.6), -0.55, -0.5), root)
    x = -length / 2 + 0.35
    book_cols = ['#C8553D', '#2F6FE0', '#E8DCC4', '#F2B134', '#3A6B5A', '#8E2F3C', '#4A505C', '#B5835A']
    if 'books' in items:
        for i in range(r.randint(5, 8)):
            w = r.uniform(0.18, 0.34); h = r.uniform(0.9, 1.35)
            b = _p(f'{name}_book{i}', rbox_mesh(w, 1.1, h, 0.04), M.plastic(r.choice(book_cols), 0.45), (x + w / 2, -0.95, PLATE), root)
            if i == 6:
                b.rotation_euler = (0, math.radians(-18), 0)
            x += w + 0.03
    x += 0.4
    if 'trophy' in items:
        gold = M.plastic('#E7B84A', 0.18, metallic=0.85)
        _p(f'{name}_tb', rbox_mesh(0.6, 0.6, 0.25, 0.05), M.plastic('#1D222B', 0.3), (x + 0.3, -0.95, PLATE), root)
        _p(f'{name}_tstem', cylinder_mesh(0.07, 0.07, 0.35, 12, 0.0), gold, (x + 0.3, -0.95, PLATE + 0.25), root)
        _p(f'{name}_tcup', cylinder_mesh(0.18, 0.32, 0.45, 20, 0.03), gold, (x + 0.3, -0.95, PLATE + 0.6), root)
        for sx in (-1, 1):
            _p(f'{name}_th{sx}', torus_mesh(0.12, 0.03, 200, 12, 6), gold, (x + 0.3 + sx * 0.33, -0.95, PLATE + 0.85), root, (0, 0, 0))
        x += 0.9
    if 'plant' in items and x < length / 2 - 0.6:
        plant(f'{name}_plant', root, (x + 0.35, -0.95, PLATE), small=True)
    return root


def plant(name, parent, loc, small=False, pot='#C8553D', leaf='#2F6B45'):
    root = empty(name, loc, parent=parent)
    s = 0.55 if small else 1.0
    _p(f'{name}_pot', cylinder_mesh(0.42 * s, 0.32 * s, 0.7 * s, 20, 0.04), M.plastic(pot, 0.5), (0, 0, 0), root)
    _p(f'{name}_soil', cylinder_mesh(0.38 * s, 0.38 * s, 0.05, 20, 0), M.plastic('#3A2A20', 0.9), (0, 0, 0.62 * s), root)
    lm = M.plastic(leaf, 0.4)
    r = random.Random(hash(name) & 0xffff)
    for k in range(7):
        a = k * 51 + r.uniform(-10, 10)
        tilt = r.uniform(25, 50)
        lf = _p(f'{name}_leaf{k}', sphere_mesh(0.4 * s, 16, 8), lm, (0, 0, 0.65 * s), root, (tilt, 0, a))
        lf.scale = (0.32, 0.12, 1.25)
        lf.location = (math.sin(math.radians(a)) * 0.22 * s, -math.cos(math.radians(a)) * 0.22 * s, 0.95 * s)
    return root


def desk_lamp(name, parent, loc, rot_z=0, col='#E6E8EE', light=True, power=18, hexl='#FFC98A'):
    from .world import point
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    m = M.plastic(col, 0.3)
    _p(f'{name}_base', cylinder_mesh(0.45, 0.5, 0.15, 24, 0.04), m, (0, 0, 0), root)
    _p(f'{name}_arm1', cylinder_mesh(0.06, 0.06, 1.5, 10, 0), m, (0, 0, 0.15), root, (0, 18, 0))
    _p(f'{name}_joint', sphere_mesh(0.1, 12, 6), m, (0.46, 0, 1.58), root)
    _p(f'{name}_arm2', cylinder_mesh(0.06, 0.06, 1.0, 10, 0), m, (0.46, 0, 1.58), root, (0, 80, 0))
    shade = _p(f'{name}_shade', cylinder_mesh(0.2, 0.42, 0.5, 24, 0.02), m, (1.4, 0, 1.35), root, (0, 160, 0))
    _p(f'{name}_bulb', sphere_mesh(0.14, 12, 6), M.emissive(hexl, 25 if light else 0, name=f'bulb_{light}'), (1.38, 0, 1.25), root)
    if light:
        L = point(f'{name}_L', (0, 0, 0), power, hexl, 0.15)
        L.parent = root; L.location = (1.38, 0, 1.05)
    return root


def wall_clock(name, parent, loc, rot_z=0, hour=2.5, face='#F4F1EA', rim='#1D222B'):
    """Analog clock, face toward -Y. hour in [0,12)."""
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    _p(f'{name}_rim', cylinder_mesh(0.95, 0.95, 0.22, 40, 0.05, base=False, axis='Y'), M.plastic(rim, 0.3), (0, 0, 0), root)
    _p(f'{name}_face', cylinder_mesh(0.84, 0.84, 0.06, 40, 0.0, base=False, axis='Y'), M.plastic(face, 0.4), (0, -0.1, 0), root)
    tick = M.plastic('#1D222B', 0.4)
    for k in range(12):
        a = math.radians(k * 30)
        _p(f'{name}_tick{k}', rbox_mesh(0.06, 0.03, 0.16 if k % 3 == 0 else 0.09, 0.01, base=False), tick,
           (math.sin(a) * 0.70, -0.14, math.cos(a) * 0.70), root, (0, k * 30, 0))
    hh = empty(f'{name}_hour', (0, -0.16, 0), (0, hour * 30, 0), parent=root, size=0.1)
    _p(f'{name}_hhand', rbox_mesh(0.08, 0.03, 0.45, 0.01), tick, (0, 0, -0.05), hh)
    mh = empty(f'{name}_min', (0, -0.18, 0), (0, (hour % 1) * 360, 0), parent=root, size=0.1)
    _p(f'{name}_mhand', rbox_mesh(0.05, 0.03, 0.66, 0.01), tick, (0, 0, -0.05), mh)
    _p(f'{name}_pin', cylinder_mesh(0.06, 0.06, 0.08, 12, 0, base=False, axis='Y'), M.plastic('#C8553D', 0.3), (0, -0.2, 0), root)
    root['hour_pivot'] = hh.name; root['min_pivot'] = mh.name
    return root


def poster(name, parent, loc, img, rot_z=0, w=1.8, h=2.5):
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    me = bpy.data.meshes.new(name + 'm')
    me.from_pydata([(-w / 2, 0, 0), (w / 2, 0, 0), (w / 2, 0, h), (-w / 2, 0, h)], [], [(0, 1, 2, 3)])
    me.uv_layers.new(name='UVMap')
    for i, uv in enumerate([(0, 0), (1, 0), (1, 1), (0, 1)]):
        me.uv_layers[0].data[i].uv = uv
    new_obj(name + '_img', me, M.decal_plastic('#FFFFFF', img, rough=0.5, name=f'poster_{img}'), (0, -0.02, 0), parent=root)
    _p(name + '_tile', rbox_mesh(w + 0.12, 0.08, h + 0.12, 0.02), M.plastic('#E6E8EE', 0.4), (0, 0.02, -0.06), root)
    return root


def window(name, parent, loc, sky_img, w=3.0, h=3.6, rot_z=0, frame='#E6E8EE', sky_strength=1.5):
    """Window frame + glass + emissive sky card behind it (night -> dawn swap via the image)."""
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    fm = M.plastic(frame, 0.35)
    _p(name + '_l', rbox_mesh(0.22, 1.1, h, 0.04), fm, (-w / 2, 0, 0), root)
    _p(name + '_r', rbox_mesh(0.22, 1.1, h, 0.04), fm, (w / 2, 0, 0), root)
    _p(name + '_b', rbox_mesh(w + 0.22, 1.3, 0.22, 0.04), fm, (0, -0.1, 0), root)
    _p(name + '_t', rbox_mesh(w + 0.22, 1.1, 0.22, 0.04), fm, (0, 0, h - 0.22), root)
    _p(name + '_m', rbox_mesh(0.12, 0.3, h, 0.03), fm, (0, 0, 0), root)
    _p(name + '_g', rbox_mesh(w, 0.03, h, 0.0), M.transparent('#CFE0F0', 0.04), (0, 0, 0), root)
    me = bpy.data.meshes.new(name + 'sky')
    me.from_pydata([(-w * 1.2, 0, -h * 0.3), (w * 1.2, 0, -h * 0.3), (w * 1.2, 0, h * 1.3), (-w * 1.2, 0, h * 1.3)], [], [(0, 1, 2, 3)])
    me.uv_layers.new(name='UVMap')
    for i, uv in enumerate([(0, 0), (1, 0), (1, 1), (0, 1)]):
        me.uv_layers[0].data[i].uv = uv
    sky = new_obj(name + '_sky', me, M.screen(sky_img, sky_strength, name=f'sky_{sky_img}_{sky_strength}'), (0, 1.2, 0), parent=root)
    sky.visible_shadow = False
    return root


def beanbag(name, parent, loc, col='#2F6FE0'):
    from .characters import _metaball_mesh
    me = cached(('beanbag',), lambda: _metaball_mesh('beanbag', [
        {'co': (0, 0, 0.5), 'r': 1.1, 'type': 'ELLIPSOID', 'size': (1.0, 1.0, 0.55)},
        {'co': (0, 0.55, 0.95), 'r': 0.8, 'type': 'ELLIPSOID', 'size': (1.0, 0.6, 0.8)}], 0.06))
    return new_obj(name, me, M.plastic(col, 0.6), loc, parent=parent)


def rug(name, parent, loc, col='#3A4252', r=2.6):
    return new_obj(name, cylinder_mesh(r, r, 0.12, 48, 0.04), M.plastic(col, 0.7), loc, parent=parent)


def mug(name, parent, loc, col='#E6E8EE', coffee=True):
    root = empty(name, loc, parent=parent)
    m = M.plastic(col, 0.3)
    _p(name + '_b', cylinder_mesh(0.26, 0.24, 0.5, 20, 0.03), m, (0, 0, 0), root)
    _p(name + '_h', torus_mesh(0.14, 0.04, 220, 14, 6), m, (0.28, 0, 0.27), root, (0, -110, 0))
    if coffee:
        _p(name + '_c', cylinder_mesh(0.22, 0.22, 0.02, 20, 0), M.plastic('#3A2318', 0.15), (0, 0, 0.44), root)
    return root


def soda(name, parent, loc, col='#C8553D'):
    return new_obj(name, cylinder_mesh(0.2, 0.2, 0.55, 20, 0.04), M.plastic(col, 0.2, metallic=0.6), loc, parent=parent)


def controller(name, parent, loc, rot_z=0, col='#1D222B'):
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    m = M.plastic(col, 0.35)
    _p(name + '_b', rbox_mesh(1.1, 0.6, 0.18, 0.08), m, (0, 0, 0), root)
    for sx in (-1, 1):
        _p(name + f'_g{sx}', sphere_mesh(0.28, 14, 8), m, (sx * 0.45, 0.2, 0.08), root)
    for k, c in enumerate(['#3DDC97', '#C8553D', '#2F6FE0', '#F2B134']):
        a = k * 90
        _p(name + f'_k{k}', cylinder_mesh(0.05, 0.05, 0.06, 10, 0), M.plastic(c, 0.3), (0.3 + math.cos(math.radians(a)) * 0.1, math.sin(math.radians(a)) * 0.1, 0.17), root)
    return root


def keyboard(name, parent, loc, rot_z=0, base='#1D222B', keys='#2B2F37'):
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    _p(name + '_base', rbox_mesh(2.3, 0.8, 0.1, 0.03), M.plastic(base, 0.35), (0, 0, 0), root)
    _p(name + '_keys', keyboard_mesh(), M.plastic(keys, 0.4), (0, 0, 0.08), root)
    return root


def mouse(name, parent, loc, col='#1D222B'):
    root = empty(name, loc, parent=parent)
    _p(name + '_pad', rbox_mesh(1.4, 1.2, 0.04, 0.01), M.plastic('#0F1115', 0.7), (0, 0, 0), root)
    o = _p(name + '_m', sphere_mesh(0.22, 16, 8), M.plastic(col, 0.3), (0, 0, 0.12), root)
    o.scale = (0.8, 1.2, 0.5)
    return root


def laptop(name, parent, loc, rot_z=0, col='#9AA1AE', screen_img=None, on=True):
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    m = M.plastic(col, 0.25, metallic=0.5)
    _p(name + '_base', rbox_mesh(2.2, 1.5, 0.1, 0.03), m, (0, 0, 0), root)
    lid = empty(name + '_hinge', (0, 0.72, 0.1), (-12, 0, 0), parent=root)
    _p(name + '_lid', rbox_mesh(2.2, 0.08, 1.45, 0.03), m, (0, 0.02, 0), lid)
    me = bpy.data.meshes.new(name + 'scr')
    me.from_pydata([(-1.0, 0, 0.08), (1.0, 0, 0.08), (1.0, 0, 1.38), (-1.0, 0, 1.38)], [], [(0, 1, 2, 3)])
    me.uv_layers.new(name='UVMap')
    for i, uv in enumerate([(0, 0), (1, 0), (1, 1), (0, 1)]):
        me.uv_layers[0].data[i].uv = uv
    new_obj(name + '_screen', me, M.screen(screen_img, 1.6, off=not on), (0, -0.025, 0), parent=lid)
    return root


def book_stack(name, parent, loc, n=4, seed=2, rot_z=0, open_top=False):
    r = random.Random(seed)
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    cols = ['#C8553D', '#2F6FE0', '#F2B134', '#3A6B5A', '#8E2F3C', '#E8DCC4']
    z = 0
    for i in range(n):
        h = r.uniform(0.18, 0.3)
        w, d = r.uniform(1.2, 1.5), r.uniform(0.9, 1.1)
        b = _p(f'{name}_b{i}', rbox_mesh(w, d, h, 0.04), M.plastic(r.choice(cols), 0.45), (r.uniform(-0.08, 0.08), r.uniform(-0.08, 0.08), z), root, (0, 0, r.uniform(-12, 12)))
        _p(f'{name}_p{i}', rbox_mesh(w - 0.08, d - 0.1, h - 0.07, 0.02), M.plastic('#F4F1EA', 0.6), (b.location.x - 0.03, b.location.y, z + 0.035), root, (0, 0, math.degrees(b.rotation_euler.z)))
        z += h
    if open_top:
        notebook(f'{name}_nb', root, (0, 0, z))
    return root


def notebook(name, parent, loc, rot_z=0):
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    for sx in (-1, 1):
        _p(f'{name}_pg{sx}', rbox_mesh(1.0, 1.3, 0.06, 0.02), M.plastic('#F4F1EA', 0.6), (sx * 0.52, 0, 0), root, (0, sx * 4, 0))
    _p(f'{name}_sp', cylinder_mesh(0.05, 0.05, 1.3, 10, 0, base=False, axis='Y'), M.plastic('#4A505C', 0.3), (0, 0, 0.06), root)
    _p(f'{name}_pen', cylinder_mesh(0.035, 0.035, 0.9, 8, 0, base=False, axis='X'), M.plastic('#2F6FE0', 0.3), (0.5, -0.2, 0.12), root, (0, 0, 25))
    return root


def papers(name, parent, loc, n=5, seed=4):
    r = random.Random(seed)
    root = empty(name, loc, parent=parent)
    for i in range(n):
        _p(f'{name}_{i}', rbox_mesh(1.0, 1.35, 0.02, 0.005), M.plastic('#F4F6FA', 0.6), (r.uniform(-0.1, 0.1), r.uniform(-0.1, 0.1), i * 0.025), root, (0, 0, r.uniform(-15, 15)))
    return root


def calendar(name, parent, loc, rot_z=0, img=None):
    return poster(name, parent, loc, img, rot_z, 1.5, 1.7)


def headset_prop(name, parent, loc, rot=(0, 0, 0), color='#15171C', accent='#3DDC97'):
    """Loose headset lying on a desk (scene 04)."""
    root = empty(name, loc, rot, parent=parent)
    band = M.plastic(color, 0.3)
    o = _p(name + '_band', torus_mesh(0.82, 0.075, 180, 36, 12), band, (0, 0, 0), root, (90, 0, 0))
    o.scale = (1.0, 1.0, 1.1)
    for sx in (1, -1):
        _p(name + f'_cup{sx}', cylinder_mesh(0.30, 0.27, 0.20, 28, 0.05, base=False, axis='X'), band, (sx * 0.84, 0, 0), root)
        _p(name + f'_ring{sx}', torus_mesh(0.21, 0.025, 360, 28, 8), M.plastic(accent, 0.25), (sx * 0.95, 0, 0), root, (0, 0, 90))
    return root


def big_clock(name, parent, loc, hour=5.6, size=4.0, rot=(0, 0, 0)):
    """Brick-built floating clock (scene 02): round green-rimmed face, studs on the rim."""
    root = empty(name, loc, rot, parent=parent)
    root.scale = (size, size, size)
    wall_clock(name + '_c', root, (0, 0, 0), 0, hour, face='#F4F1EA', rim='#272C37')
    for k in range(12):
        a = math.radians(k * 30)
        _p(name + f'_stud{k}', cylinder_mesh(0.09, 0.09, 0.08, 14, 0.01, base=False, axis='Y'), M.plastic('#3DDC97', 0.3), (math.sin(a) * 0.9, -0.12, math.cos(a) * 0.9), root)
    return root


# ---------------------------------------------------------------- personality props (Phase 04)
def led_strip(name, parent, loc, length, rot_z=0, col='#3DDC97', strength=3.0, axis='X'):
    """Thin emissive strip (under shelves / desk edge). Subtle: lights the wall, not a neon sign."""
    sx, sy = (length, 0.06) if axis == 'X' else (0.06, length)
    return new_obj(name, rbox_mesh(sx, sy, 0.05, 0.02), M.emissive(col, strength, name=f'led_{col}_{strength}'), loc, (0, 0, rot_z), parent=parent)


def pizza_box(name, parent, loc, rot_z=0, open_=True):
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    card = M.plastic('#D8B98A', 0.7)
    _p(name + '_b', rbox_mesh(1.9, 1.9, 0.22, 0.03), card, (0, 0, 0), root)
    _p(name + '_pz', cylinder_mesh(0.8, 0.8, 0.06, 32, 0.02), M.plastic('#E8A33C', 0.6), (0, 0, 0.2), root)
    for k in range(5):
        a = math.radians(k * 70 + 10)
        _p(name + f'_pep{k}', cylinder_mesh(0.12, 0.12, 0.03, 14, 0.0), M.plastic('#B83A2A', 0.5), (math.cos(a) * 0.45, math.sin(a) * 0.45, 0.25), root)
    if open_:
        lid = empty(name + '_hinge', (0, 0.95, 0.22), (-105, 0, 0), parent=root)
        _p(name + '_lid', rbox_mesh(1.9, 1.9, 0.05, 0.02), card, (0, -0.95, 0), lid)
    return root


def clothes(name, parent, loc, col='#2F6FE0', rot_z=0):
    o = new_obj(name, rbox_mesh(1.3, 1.0, 0.12, 0.06), M.plastic(col, 0.8), loc, (0, 0, rot_z), parent=parent)
    o2 = new_obj(name + 'b', rbox_mesh(0.5, 0.9, 0.1, 0.05), M.plastic(col, 0.8), (loc[0] + 0.5, loc[1] + 0.4, loc[2] + 0.05), (0, 4, rot_z + 30), parent=parent)
    return o


def rubber_duck(name, parent, loc, rot_z=0):
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    y = M.plastic('#F2C230', 0.25)
    b = _p(name + '_b', sphere_mesh(0.28, 18, 10), y, (0, 0, 0.22), root); b.scale = (1.15, 1.0, 0.8)
    _p(name + '_h', sphere_mesh(0.17, 16, 8), y, (0, -0.15, 0.48), root)
    k = _p(name + '_k', sphere_mesh(0.08, 12, 6), M.plastic('#E8762C', 0.3), (0, -0.31, 0.46), root); k.scale = (0.9, 1.3, 0.5)
    for sx in (-1, 1):
        _p(name + f'_e{sx}', sphere_mesh(0.025, 8, 4), M.plastic('#15171C', 0.2), (sx * 0.07, -0.29, 0.53), root)
    return root


def pennants(name, parent, loc, length=5.0, rot_z=0, cols=('#F07A3A', '#F2C230', '#2F6FE0', '#3DDC97', '#C8553D')):
    """String of little flags across a wall (party/festa junina feel)."""
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    n = int(length / 0.55)
    for i in range(n):
        x = -length / 2 + (i + 0.5) * length / n
        sag = -0.35 * math.sin(math.pi * (i + 0.5) / n)
        f = _p(name + f'_f{i}', cylinder_mesh(0.22, 0.0, 0.45, 3, 0.0), M.plastic(cols[i % len(cols)], 0.5), (x, -0.06, sag), root, (180, 0, 0))
        f.scale = (1, 0.15, 1)
    _p(name + '_str', cylinder_mesh(0.015, 0.015, length, 6, 0, base=False, axis='X'), M.plastic('#E6E8EE', 0.5), (0, -0.06, -0.15), root)
    return root


def lava_lamp(name, parent, loc, col='#F07A3A'):
    root = empty(name, loc, parent=parent)
    _p(name + '_base', cylinder_mesh(0.22, 0.16, 0.3, 16, 0.02), M.plastic('#9AA1AE', 0.2, metallic=0.7), (0, 0, 0), root)
    _p(name + '_glass', cylinder_mesh(0.14, 0.2, 0.75, 16, 0.02), M.glow_plastic(col, 2.5, name=f'lava_{col}'), (0, 0, 0.3), root)
    _p(name + '_cap', cylinder_mesh(0.12, 0.08, 0.15, 16, 0.02), M.plastic('#9AA1AE', 0.2, metallic=0.7), (0, 0, 1.05), root)
    return root


def trophy(name, parent, loc, scale=1.0, col='#E7B84A', base='#1D222B'):
    root = empty(name, loc, parent=parent); root.scale = (scale, scale, scale)
    gold = M.plastic(col, 0.18, metallic=0.85)
    _p(name + '_b', rbox_mesh(0.6, 0.6, 0.25, 0.05), M.plastic(base, 0.3), (0, 0, 0), root)
    _p(name + '_s', cylinder_mesh(0.07, 0.07, 0.35, 12, 0.0), gold, (0, 0, 0.25), root)
    _p(name + '_c', cylinder_mesh(0.18, 0.32, 0.45, 20, 0.03), gold, (0, 0, 0.6), root)
    for sx in (-1, 1):
        _p(name + f'_h{sx}', torus_mesh(0.12, 0.03, 200, 12, 6), gold, (sx * 0.33, 0, 0.85), root)
    return root


def football(name, parent, loc):
    root = empty(name, loc, parent=parent)
    _p(name + '_b', sphere_mesh(0.42, 24, 12), M.plastic('#F4F6FA', 0.3), (0, 0, 0.42), root)
    for k in range(6):
        a = math.radians(k * 60)
        p = _p(name + f'_p{k}', sphere_mesh(0.13, 6, 4), M.plastic('#15171C', 0.3), (math.cos(a) * 0.34, math.sin(a) * 0.34, 0.42 + (0.2 if k % 2 else -0.2)), root)
        p.scale = (1, 1, 0.5)
    _p(name + '_top', sphere_mesh(0.13, 6, 4), M.plastic('#15171C', 0.3), (0, 0, 0.83), root).scale = (1, 1, 0.4)
    return root


def framed_print(name, parent, loc, img, rot_z=0, w=1.8, h=1.5, frame='#15171C'):
    root = poster(name, parent, loc, img, rot_z, w, h)
    fm = M.plastic(frame, 0.3)
    for (x, z, sx, sz) in [(0, -0.12, w + 0.3, 0.14), (0, h + 0.02, w + 0.3, 0.14), (-w / 2 - 0.08, h / 2 - 0.05, 0.14, h + 0.3), (w / 2 + 0.08, h / 2 - 0.05, 0.14, h + 0.3)]:
        _p(name + f'_fr{x}{z}', rbox_mesh(sx, 0.14, sz, 0.03), fm, (x, -0.04, z), root)
    return root


def whiteboard(name, parent, loc, img, rot_z=0):
    return framed_print(name, parent, loc, img, rot_z, 3.0, 1.9, '#9AA1AE')


def briefcase(name, parent, loc, rot_z=0):
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    _p(name + '_b', rbox_mesh(1.5, 0.5, 1.1, 0.08), M.plastic('#4A2E22', 0.45), (0, 0, 0), root)
    _p(name + '_h', torus_mesh(0.22, 0.05, 180, 14, 6), M.plastic('#2B1B14', 0.4), (0, 0, 1.12), root, (0, 0, 0))
    for sx in (-1, 1):
        _p(name + f'_l{sx}', rbox_mesh(0.14, 0.08, 0.1, 0.02), M.plastic('#C9A24A', 0.2, metallic=0.8), (sx * 0.4, -0.27, 0.85), root)
    return root


def file_boxes(name, parent, loc, n=3, rot_z=0, cols=('#2F6FE0', '#E6E8EE', '#8E2F3C')):
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    for i in range(n):
        _p(name + f'_{i}', rbox_mesh(0.5, 1.2, 1.3, 0.04), M.plastic(cols[i % len(cols)], 0.5), (i * 0.55, 0, 0), root)
        _p(name + f'_lb{i}', rbox_mesh(0.3, 0.02, 0.5, 0.01), M.plastic('#F4F6FA', 0.6), (i * 0.55, -0.61, 0.6), root)
    return root


def bookcase(name, parent, loc, rot_z=0, wood='#5E412E', seed=3, shelves=4, width=3.0):
    """Floor bookcase packed with books (Biel)."""
    r = random.Random(seed)
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    wm = M.plastic(wood, 0.45)
    H = shelves * 1.5
    for sx in (-1, 1):
        _p(name + f'_side{sx}', rbox_mesh(0.18, 1.2, H, 0.03), wm, (sx * width / 2, 0, 0), root)
    _p(name + '_back', rbox_mesh(width, 0.1, H, 0.02), wm, (0, 0.55, 0), root)
    cols = ['#C8553D', '#2F6FE0', '#E8DCC4', '#F2B134', '#3A6B5A', '#8E2F3C', '#4A505C', '#B5835A', '#F4F1EA']
    for k in range(shelves + 1):
        _p(name + f'_sh{k}', rbox_mesh(width, 1.2, 0.12, 0.02), wm, (0, 0, k * 1.5), root)
        if k == shelves:
            break
        x = -width / 2 + 0.15
        while x < width / 2 - 0.35:
            w = r.uniform(0.15, 0.3); h = r.uniform(0.9, 1.3)
            b = _p(name + f'_bk{k}_{x:.2f}', rbox_mesh(w, 0.95, h, 0.03), M.plastic(r.choice(cols), 0.45), (x + w / 2, -0.05, k * 1.5 + 0.12), root)
            if r.random() < 0.12:
                b.rotation_euler = (0, math.radians(-14), 0)
            x += w + 0.02
    return root


def sticky_notes(name, parent, loc, rot_z=0, n=7, seed=5):
    r = random.Random(seed)
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    for i in range(n):
        _p(name + f'_{i}', rbox_mesh(0.4, 0.03, 0.4, 0.01), M.plastic(r.choice(['#F2C230', '#F07A9A', '#7FD3F0', '#B8E986']), 0.6),
           (r.uniform(-1.0, 1.0), 0, r.uniform(-0.6, 0.6)), root, (0, r.uniform(-10, 10), 0))
    return root


def backpack_prop(name, parent, loc, rot_z=0, col='#8A5A3B', accent='#5E3D28'):
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    _p(name + '_body', rbox_mesh(1.3, 0.6, 1.4, 0.18), M.plastic(col, 0.5), (0, 0, 0), root)
    _p(name + '_pk', rbox_mesh(0.95, 0.25, 0.6, 0.1), M.plastic(accent, 0.5), (0, -0.38, 0.15), root)
    _p(name + '_flap', rbox_mesh(1.28, 0.65, 0.2, 0.08), M.plastic(accent, 0.5), (0, 0, 1.3), root)
    return root


def coffee_maker(name, parent, loc, rot_z=0):
    root = empty(name, loc, (0, 0, rot_z), parent=parent)
    _p(name + '_b', rbox_mesh(0.9, 0.9, 1.3, 0.08), M.plastic('#2B2F37', 0.35), (0, 0, 0), root)
    _p(name + '_pot', cylinder_mesh(0.3, 0.34, 0.5, 18, 0.03), M.transparent('#3A2318', 0.1), (0, -0.25, 0.08), root)
    return root


def headset_stand(name, parent, loc, col='#15171C'):
    root = empty(name, loc, parent=parent)
    m = M.plastic(col, 0.3)
    _p(name + '_b', cylinder_mesh(0.35, 0.4, 0.1, 20, 0.03), m, (0, 0, 0), root)
    _p(name + '_p', cylinder_mesh(0.06, 0.06, 1.3, 10, 0.0), m, (0, 0, 0.1), root)
    _p(name + '_t', rbox_mesh(0.6, 0.2, 0.08, 0.03), m, (0, 0, 1.4), root)
    return root

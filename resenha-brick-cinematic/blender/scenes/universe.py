"""The 'Tropa' universe: five floating room-islands joined by green brick bridges.

States drive every wide shot of the film:
  together - night->dawn, all bridges built, every room lit (S02)
  life     - Dudu's room became an office, Biel's a study, bridges losing pieces, islands drifting (S03)
  apart    - bridges gone, islands far apart, rooms dark (S04)
  rebuild  - the notification brick flies, bridges re-assemble behind it (S05)
  final    - everything reconnected, warm light, bricks converge into the symbol (S06)
"""
import math, random
from common import *          # imports bpy first (mathutils needs it)
from mathutils import Vector
from rbc import rooms, characters as C, bridges as B, props as P, logo3d
from rbc.core import set_collection, collection, empty, new_obj

# island centre positions for the 'together' state (vertical pentagon for 9:16)
LAYOUT = {   # ring of islands, gentle height steps so bridges stay under ~15 degrees
    'leo':     ((0.0, -34.0, 0.0), 0),
    'dudu':    ((24.0, -6.0, 6.0), 12),
    'rafa':    ((16.0, 32.0, 15.0), 6),
    'biel':    ((-16.0, 32.0, 14.0), -6),
    'tavinho': ((-24.0, -6.0, 5.0), -12),
}
RING = [('leo', 'dudu'), ('dudu', 'rafa'), ('rafa', 'biel'), ('biel', 'tavinho'), ('tavinho', 'leo')]
CENTER = Vector((0.0, 0.0, 8.0))

ACTIONS = {   # character pose + expression per state
    'together': {'leo': (['sit', 'type'], 'grin', {'head': (-4, 0, 20)}),
                 'tavinho': (['sit', 'gesture'], 'laugh', {'head': (-8, 0, 10)}),
                 'rafa': (['sit', 'cheer'], 'shout', {'spine': (-8, 0, 0)}),
                 'dudu': (['sit', 'slam'], 'rage', {'spine': (12, 0, 0)}),
                 'biel': (['sit', 'laugh_back'], 'laugh', {'spine': (-22, 0, 0), 'head': (-10, 0, 0)})},
}


def island_pos(key, spread=1.0, drop=0.0):
    p, rz = LAYOUT[key]
    v = CENTER + (Vector(p) - CENTER) * spread
    v.z -= drop
    return v, rz


def bridge_ends(a, b, pa, pb):
    """Endpoints on the baseplate edges facing each other (deck top at plate level)."""
    d = (pb - pa); d.z = 0; d.normalize()
    e0 = pa + d * 7.6 + Vector((0, 0, -0.4))
    e1 = pb - d * 7.6 + Vector((0, 0, -0.4))
    return e0, e1


def build(state='together', sky=None, spread=None, frac=1.0, s0=1.0, variants=None, lights=None, chars=True,
          outfits=None, actions=None, hide_chars=(), rebuild_pairs=None, seed=5):
    sky = sky or {'together': 'dawn', 'life': 'day', 'apart': 'night', 'rebuild': 'night', 'final': 'dawn'}[state]
    spread = spread if spread is not None else {'together': 1.0, 'life': 1.18, 'apart': 1.6, 'rebuild': 1.0, 'final': 1.0}[state]
    variants = variants or {}
    lights = lights or {}
    outfits = outfits or {}
    acts = dict(ACTIONS['together']); acts.update(actions or {})
    info = {'islands': {}, 'chars': {}, 'bridges': {}, 'pos': {}}
    for index, k in enumerate(LAYOUT):
        pos, rz = island_pos(k, spread)
        info['pos'][k] = pos
        var = variants.get(k, 'gamer')
        on = lights.get(k, True)
        scr = 'off' if not on else ('call' if state in ('rebuild', 'final') else 'game')
        isl = rooms.build_island(k, variant=var, lights_on=on, sky=sky, screen=scr, loc=tuple(pos), rot_z=rz,
                                 seed=index + 1, extra={'hour': 5.6 if state == 'together' else 2.0})
        info['islands'][k] = isl
        if chars and k not in hide_chars:
            set_collection(collection('Cast'))
            ch = C.Character(k, outfit=outfits.get(k))
            poses, ex, extra = acts[k]
            ch.place((-3.2, 1.5, 0.4), -90).pose(*poses, extra=extra).expr(ex)
            ch.j['root'].parent = isl['root']
            info['chars'][k] = ch
    set_collection(collection('Bridges'))
    for i, (a, b) in enumerate(RING):
        e0, e1 = bridge_ends(a, b, info['pos'][a], info['pos'][b])
        st, fr, sp = 'built', 1.0, 1.0
        if state in ('life',):
            st, fr = 'broken', frac
        if state == 'apart':
            st, fr = 'broken', 0.0
        if state == 'rebuild':
            if rebuild_pairs and (a, b) in rebuild_pairs:
                st, sp = 'rebuild', rebuild_pairs[(a, b)]
            else:
                st, fr = 'broken', 0.05
        arch = 2.0
        root, objs, path = B.bridge(f'br_{a}_{b}', e0, e1, arch, st, fr, sp, seed=seed + i)
        info['bridges'][(a, b)] = (root, objs, path)
    return info


def universe_lights(mood='dawn'):
    set_collection(collection('Lights'))
    if mood == 'dawn':
        W.area('sun', (70, -30, 45), CENTER, 30, 260000, '#FFC08A')
        W.area('sky', (-60, -70, 70), CENTER, 40, 160000, '#9FB4D8')
        W.area('rimG', (0, 90, 10), CENTER, 30, 120000, '#3DDC97')
        W.area('under', (0, -20, -60), CENTER, 50, 90000, '#3A4C6A')
    elif mood == 'night':
        W.area('moon', (-60, -60, 80), CENTER, 30, 180000, '#7F9CC8')
        W.area('fill', (60, -60, 10), CENTER, 30, 40000, '#3A4A6A')
        W.area('rimG', (0, 90, 10), CENTER, 30, 60000, '#3DDC97')
        W.area('under', (0, -20, -60), CENTER, 50, 50000, '#2A3A5A')
    elif mood == 'cold':
        W.area('moon', (-60, -40, 80), CENTER, 25, 90000, '#7F9CC8')
        W.area('fill', (50, -70, 10), CENTER, 30, 14000, '#2A3550')
    elif mood == 'day':
        W.area('sun', (70, -30, 60), CENTER, 30, 240000, '#FFE6C8')
        W.area('sky', (-60, -70, 70), CENTER, 40, 140000, '#CFE3FF')


def dawn_glow(strength=1.0, hexcol='#FFB37A', sun=True):
    """Distant soft sun disc + halo behind the ring: fills the upper frame with the dawn."""
    from rbc.bricks import sphere_mesh
    set_collection(collection('Sky'))
    if sun:
      o = new_obj('dawn_sun', sphere_mesh(1.0, 32, 16), M.emissive(hexcol, 6.0 * strength, name=f'sun_{strength}'), (10, 260, 95))
      o.scale = (16, 16, 16); o.visible_shadow = False
    import bpy
    me = bpy.data.meshes.new('halo')
    me.from_pydata([(-1, 0, -1), (1, 0, -1), (1, 0, 1), (-1, 0, 1)], [], [(0, 1, 2, 3)])
    h = new_obj('dawn_halo', me, M.soft_glow('#C2643C', 1.6 * strength, falloff=2.5), (10, 255, 95))
    h.scale = (150, 1, 110); h.visible_shadow = False

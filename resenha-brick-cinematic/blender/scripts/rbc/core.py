import bpy, bmesh, json, os, math, random
from mathutils import Vector, Matrix, Euler

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
CFG = os.path.join(ROOT, 'src', 'config')
CACHE = os.path.join(ROOT, 'assets', 'textures', 'generated')
os.makedirs(CACHE, exist_ok=True)


def load(name):
    return json.load(open(os.path.join(CFG, name)))


BRAND = load('brand.json')
RENDER = load('render.json')


def srgb_to_lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hexrgb(h, linear=True):
    h = h.lstrip('#')
    rgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(srgb_to_lin(c) for c in rgb) if linear else tuple(rgb)


def rgba(h, a=1.0):
    return (*hexrgb(h), a)


def brand(key):
    return BRAND['colors'].get(key) or BRAND['lighting'][key]


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    # data-blocks are gone after a reset: drop the Python-side caches too (several builds per process)
    _MESH_CACHE.clear()
    from . import materials
    materials._MATS.clear()
    s = bpy.context.scene
    s.unit_settings.system = 'NONE'
    return s


def collection(name, parent=None):
    if name in bpy.data.collections:
        return bpy.data.collections[name]
    c = bpy.data.collections.new(name)
    (parent or bpy.context.scene.collection).children.link(c)
    return c


_ACTIVE_COLL = [None]


def set_collection(c):
    _ACTIVE_COLL[0] = c


def link(obj, coll=None):
    (coll or _ACTIVE_COLL[0] or bpy.context.scene.collection).objects.link(obj)
    return obj


def new_obj(name, mesh, mat=None, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1), parent=None, coll=None):
    o = bpy.data.objects.new(name, mesh)
    if mat is not None and mesh is not None:
        # object-level material slot so one shared mesh can carry different colours
        if len(mesh.materials) == 0:
            mesh.materials.append(None)
        o.material_slots[0].link = 'OBJECT'
        o.material_slots[0].material = mat
    o.location = loc
    o.rotation_euler = [math.radians(a) for a in rot]
    o.scale = scale
    link(o, coll)
    if parent is not None:
        o.parent = parent
    return o


def empty(name, loc=(0, 0, 0), rot=(0, 0, 0), parent=None, coll=None, size=0.3):
    e = bpy.data.objects.new(name, None)
    e.empty_display_size = size
    e.location = loc
    e.rotation_euler = [math.radians(a) for a in rot]
    link(e, coll)
    if parent is not None:
        e.parent = parent
    return e


def finish_mesh(bm, name, smooth_angle=35, smooth=True):
    me = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
        try:
            me.set_sharp_from_angle(angle=math.radians(smooth_angle))
        except Exception:
            pass
    return me


_MESH_CACHE = {}


def cached(key, builder):
    if key not in _MESH_CACHE:
        _MESH_CACHE[key] = builder()
    return _MESH_CACHE[key]


def rng(seed):
    return random.Random(seed)

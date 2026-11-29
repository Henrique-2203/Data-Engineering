"""Animation toolkit.

Two time bases, on purpose:
  * camera and light moves are smooth (Bezier keys at the full frame rate);
  * characters and bricks move in stop-motion poses: keys every 1/POSE_RATE s with CONSTANT interpolation
    (15 poses/s = "on twos" at 30 fps, every frame at the 15 fps preview).
In-between poses are computed here with eased interpolation, so the stepping is intentional, not a symptom
of sparse keys.
"""
import bpy, math
from mathutils import Vector, Euler, Matrix
from .core import load

TL = load('timeline.json')
POSE_RATE = TL.get('stop_motion_pose_rate', 15)


def fps():
    return bpy.context.scene.render.fps


def frame(t):
    """Film time (s) -> frame number (1-based)."""
    return 1 + int(round(t * fps()))


def pose_frames(t0, t1, rate=None):
    """(time, frame) pairs of the pose grid between t0 and t1 (inclusive).

    HYBRID TECHNIQUE (approved, Phase 04 review): the timeline is always 30 fps; camera, lights and FX are keyed
    smoothly; characters default to 15 poses/s ("on twos": every pose held exactly 2 frames at 30 fps);
    rate=30 ("on ones") is allowed where the motion needs it (fast falls, impacts, whip pans of a prop).
    Never use video frame interpolation: every frame is a rendered pose.
    """
    rate = rate or POSE_RATE
    step = 1.0 / rate
    out, seen = [], set()
    k = math.ceil(t0 * rate - 1e-6)
    while k / rate <= t1 + 1e-6:
        t = k / rate
        f = frame(t)
        if f not in seen:            # rate above the scene fps (e.g. 30 poses in the 15 fps preview) collapses
            seen.add(f); out.append((t, f))
        k += 1
    return out


# ---------------------------------------------------------------- easing
def ease(x, kind='inout'):
    x = min(max(x, 0.0), 1.0)
    if kind == 'linear':
        return x
    if kind == 'in':
        return x ** 3
    if kind == 'out':
        return 1 - (1 - x) ** 3
    if kind == 'back':        # overshoot then settle (impact)
        c = 1.9
        return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2
    if kind == 'bounce':
        if x < 0.72:
            return (x / 0.72) ** 2
        y = (x - 0.86) / 0.14
        return 1 - 0.06 * (1 - y * y)
    return x * x * (3 - 2 * x) if kind == 'smooth' else (4 * x ** 3 if x < 0.5 else 1 - (-2 * x + 2) ** 3 / 2)


def _lerp(a, b, t):
    return a + (b - a) * t


def _set_constant(obj_or_id):
    ad = obj_or_id.animation_data
    if not ad or not ad.action:
        return
    for fc in _fcurves(ad.action):
        for k in fc.keyframe_points:
            k.interpolation = 'CONSTANT'


def _fcurves(action):
    fcs = getattr(action, 'fcurves', None)
    if fcs is not None:
        return list(fcs)
    out = []            # Blender 5 layered actions
    for layer in getattr(action, 'layers', []):
        for strip in layer.strips:
            for cb in strip.channelbags:
                out.extend(cb.fcurves)
    return out


def set_interp(idblock, kind='BEZIER'):
    ad = idblock.animation_data
    if ad and ad.action:
        for fc in _fcurves(ad.action):
            for k in fc.keyframe_points:
                k.interpolation = kind


# ---------------------------------------------------------------- character performance
class Performance:
    """Key poses for a Character, sampled on the stop-motion grid.

    add(t, pose_names, extra, expr=None, loc=None, rot_z=None, ease_kind='inout')
    Joints missing from a key hold the previous key's value.
    """

    def __init__(self, char):
        self.c = char
        self.keys = []
        self.exprs = []

    def add(self, t, poses=(), extra=None, expr=None, loc=None, rot_z=None, ease_kind='inout', rate=None):
        """rate: poses/s used for the motion *into* this key (None = POSE_RATE = on twos; 30 = on ones)."""
        self.c.pose(*poses, extra=extra)
        rot = {jn: tuple(self.c.j[jn].rotation_euler) for jn in self.c.j if jn != 'root'}
        root = self.c.j['root']
        self.keys.append(dict(t=t, rot=rot, loc=tuple(loc) if loc else None, rz=rot_z, ease=ease_kind, rate=rate))
        if expr:
            self.exprs.append((t, expr))
        return self

    def blink(self, t, back='smile', dur=0.13):
        self.exprs.append((t, 'blink'))
        self.exprs.append((t + dur, back))
        return self

    def bake(self, t_end=None):
        keys = sorted(self.keys, key=lambda k: k['t'])
        root = self.c.j['root']
        # fill missing root loc/rot with previous values
        cur_loc = tuple(root.location); cur_rz = math.degrees(root.rotation_euler.z)
        for k in keys:
            if k['loc'] is None:
                k['loc'] = cur_loc
            if k['rz'] is None:
                k['rz'] = cur_rz
            cur_loc, cur_rz = k['loc'], k['rz']
        t0, t1 = keys[0]['t'], t_end if t_end is not None else keys[-1]['t']
        grid, seen = [], set()
        for a_, b_ in zip(keys, keys[1:] + [dict(keys[-1], t=t1)]):
            for t, f in pose_frames(a_['t'], b_['t'], b_.get('rate')):
                if f not in seen:
                    seen.add(f); grid.append((t, f))
        for t, f in sorted(grid, key=lambda x: x[1]):
            i = max(0, max(j for j, k in enumerate(keys) if k['t'] <= t + 1e-6))
            a, b = keys[i], keys[min(i + 1, len(keys) - 1)]
            x = 0.0 if b['t'] == a['t'] else (t - a['t']) / (b['t'] - a['t'])
            e = ease(x, b['ease'])
            for jn, ra in a['rot'].items():
                rb = b['rot'][jn]
                self.c.j[jn].rotation_euler = [_lerp(ra[q], rb[q], e) for q in range(3)]
                self.c.j[jn].keyframe_insert('rotation_euler', frame=f)
            root.location = [_lerp(a['loc'][q], b['loc'][q], e) for q in range(3)]
            hop = b.get('hop', 0)
            root.rotation_euler = (0, 0, math.radians(_lerp(a['rz'], b['rz'], e)))
            root.keyframe_insert('location', frame=f)
            root.keyframe_insert('rotation_euler', frame=f)
        for jn in self.c.j:
            _set_constant(self.c.j[jn])
        from . import materials as M
        from . import textures as T
        for t, ex in sorted(self.exprs):
            M.set_atlas_cell(self.c.head_mat, T.EXPRESSIONS.index(ex), frame(t))
        _set_constant(self.c.head_mat.node_tree)


def hop_offsets(perf, t0, t1, height=0.6):
    """Add a vertical arc to the root between t0 and t1 (a little jump), on the pose grid."""
    root = perf.c.j['root']
    for t, f in pose_frames(t0, t1):
        x = (t - t0) / (t1 - t0)
        bpy.context.scene.frame_set(f)
        root.location.z += math.sin(math.pi * x) * height
        root.keyframe_insert('location', frame=f)
    _set_constant(root)


# ---------------------------------------------------------------- bricks snapping in
def snap_in(obj, t_start, dur=0.27, drop=3.0, spin=25.0, side=(0.0, 0.0), kind='back', seed=0, rate=None):
    """Piece falls/flies from an offset into its final local transform with an overshoot settle.
    Hidden before t_start. Stepped on the pose grid."""
    import random
    r = random.Random(seed)
    loc0 = Vector(obj.location); rot0 = Euler(obj.rotation_euler)
    off = Vector((side[0] + r.uniform(-0.3, 0.3), side[1] + r.uniform(-0.3, 0.3), drop))
    sp = Vector((r.uniform(-spin, spin), r.uniform(-spin, spin), r.uniform(-spin, spin)))
    f_hide = frame(t_start) - 1
    obj.hide_render = True; obj.keyframe_insert('hide_render', frame=max(1, f_hide))
    obj.hide_viewport = True; obj.keyframe_insert('hide_viewport', frame=max(1, f_hide))
    first = True
    for t, f in pose_frames(t_start, t_start + dur, rate):
        x = (t - t_start) / dur
        e = ease(x, kind)
        obj.location = loc0 + off * (1 - e)
        obj.rotation_euler = (rot0.x + math.radians(sp.x) * (1 - e), rot0.y + math.radians(sp.y) * (1 - e), rot0.z + math.radians(sp.z) * (1 - e))
        obj.keyframe_insert('location', frame=f); obj.keyframe_insert('rotation_euler', frame=f)
        if first:
            obj.hide_render = False; obj.keyframe_insert('hide_render', frame=f)
            obj.hide_viewport = False; obj.keyframe_insert('hide_viewport', frame=f)
            first = False
    obj.location = loc0; obj.rotation_euler = rot0
    obj.keyframe_insert('location', frame=frame(t_start + dur) + 1)
    obj.keyframe_insert('rotation_euler', frame=frame(t_start + dur) + 1)
    _set_constant(obj)
    return frame(t_start + dur)


# ---------------------------------------------------------------- smooth values (lights, materials, camera)
def key_value(owner, path, keys, index=-1, interp='BEZIER'):
    """keys: [(t, value)] smooth."""
    for t, v in keys:
        if index >= 0:
            getattr(owner, path)[index] = v
            owner.keyframe_insert(path, index=index, frame=frame(t))
        else:
            setattr(owner, path, v)
            owner.keyframe_insert(path, frame=frame(t))


def key_socket(socket, keys):
    for t, v in keys:
        socket.default_value = v
        socket.keyframe_insert('default_value', frame=frame(t))


def camera_path(cam, target, keys):
    """keys: [(t, cam_loc, target_loc, focal_mm)] with smooth Bezier interpolation; camera tracks `target`."""
    for t, cl, tl, lens in keys:
        f = frame(t)
        cam.location = cl; cam.keyframe_insert('location', frame=f)
        target.location = tl; target.keyframe_insert('location', frame=f)
        if lens:
            cam.data.lens = lens; cam.data.keyframe_insert('lens', frame=f)
    for idb in (cam, target, cam.data):
        ad = idb.animation_data
        if ad and ad.action:
            for fc in _fcurves(ad.action):
                for k in fc.keyframe_points:
                    k.interpolation = 'BEZIER'
                    k.handle_left_type = k.handle_right_type = 'AUTO_CLAMPED'

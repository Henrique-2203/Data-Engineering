"""S01 — A PRIMEIRA PEÇA (film 0.0 - 7.0 s). Phase 04 animated preview.

Beat sheet (film time; narration starts at 1.0 s, see src/config/narration.json):
 0.00-0.85  darkness; one green 2x2 brick falls, macro camera tracks it
 0.85       impact: thump, an energy wave runs over the studs of the bare baseplate
 0.95-2.90  the room snaps together outward from the impact: floor, walls, desk, chair, PC, monitor, decor
            ("Você lembra?" 1.12-1.71)
 1.05       the first brick hops up as the floor slides in under it (it stays in the room: Léo's brick)
 2.70-3.05  Léo assembles from his parts, looks at us (surprised -> smile, blink)
 3.20       monitor powers on; Léo turns to it, grins ("Quando a gente dizia que ia jogar...")
 3.55-4.35  grabs the headset from its stand, puts it on with both hands ("...só mais uma")
 4.40-4.95  anticipation crouch, hops into the chair, settles
 5.00-7.00  types, mouse hand, head bob; laughs with the friends at 6.0; camera pushes in to his face
"""
import math, random, os, sys
import bpy
from mathutils import Vector, Matrix
from rbc import core, world as W, materials as M, rooms, characters as C, props as P, anim as A
from rbc.core import set_collection, collection, new_obj, empty
from rbc.bricks import brick_mesh, torus_mesh

DURATION = 7.0
IMPACT = Vector((4.6, -3.4, 0.0))           # on the bare baseplate (top of plate z = 0)
STAND = Vector((-4.45, -0.25, 0.4 + 2.6))   # headset stand on the desk, on Léo's right-hand side
START = Vector((-2.45, -1.1, 0.4))          # where Léo assembles; clear of the desk edge (QC)
SEAT = Vector((-3.2, 1.5, 0.4))
SUBTITLES = ['p01', 'p02']


def build(profile):
    events = []
    core.reset_scene()
    s = W.setup_render(samples=profile['samples'], res=profile['resolution'])
    s.render.fps = profile['fps']
    s.cycles.max_bounces = profile.get('max_bounces', 6)
    s.render.use_persistent_data = profile.get('persistent_data', True)
    s.frame_start, s.frame_end = 1, A.frame(DURATION) - 1
    W.world_gradient('#0B0D11', '#121821', '#0E2A1F', 1.0, glow_amt=0.55)
    W.compositor(bloom=0.35, threshold=1.6, vignette=0.32)

    # ------------------------------------------------------------ room (fully built, then animated in)
    isl = rooms.build_island('leo', variant='gamer', screen='game', sky='night', extra={'hour': 2.6})
    root = isl['root']
    bpy.context.view_layer.update()
    # Léo's own headset stand + the first brick
    set_collection(collection('Island_leo'))
    brick = new_obj('first_brick', brick_mesh(2, 2, 3), M.plastic('#3DDC97', 0.24, name='first_brick_mat'), tuple(IMPACT), (0, 0, 12), parent=root)

    # ------------------------------------------------------------ the fall + impact
    t_imp = 0.85
    for t, f in A.pose_frames(0.0, 1.3, rate=30):   # the fall reads as physics: on ones (hybrid exception)
        if t < t_imp:
            x = t / t_imp
            z = 9.0 * (1 - x * x)           # gravity
            brick.location = IMPACT + Vector((0, 0, z)); brick.rotation_euler = (math.radians(14 * (1 - x)), math.radians(-9 * (1 - x)), math.radians(12 + 40 * (1 - x)))
        elif t < 1.05:
            x = (t - t_imp) / 0.2
            brick.location = IMPACT + Vector((0, 0, 0.32 * math.sin(math.pi * x)))   # small bounce
            brick.rotation_euler = (0, 0, math.radians(12))
        else:   # the floor tiles slide in under it: it hops onto the floor (z 0.4) and settles
            x = min(1.0, (t - 1.05) / 0.2)
            brick.location = IMPACT + Vector((0, 0, 0.4 * A.ease(x, 'back') + 0.35 * math.sin(math.pi * x)))
        brick.keyframe_insert('location', frame=f); brick.keyframe_insert('rotation_euler', frame=f)
    A._set_constant(brick)
    events += [(0.05, 'whoosh', -20, {'dur': 0.8}), (t_imp, 'thump', -6, {}), (0.97, 'click', -12, {}), (1.22, 'click', -12, {})]

    # energy wave over the studs: emission band driven by a keyed radius
    base = bpy.data.objects['leo_base']
    wm = base.material_slots[0].material.copy(); wm.name = 'baseplate_wave'
    base.material_slots[0].material = wm
    nt = wm.node_tree; N, L = nt.nodes, nt.links
    bsdf = next(n for n in N if n.type == 'BSDF_PRINCIPLED')
    geo = N.new('ShaderNodeNewGeometry')
    dist = N.new('ShaderNodeVectorMath'); dist.operation = 'DISTANCE'
    dist.inputs[1].default_value = tuple(root.matrix_world @ IMPACT)
    L.new(geo.outputs['Position'], dist.inputs[0])
    radius = N.new('ShaderNodeValue'); radius.name = 'WaveRadius'
    sub = N.new('ShaderNodeMath'); sub.operation = 'SUBTRACT'
    L.new(dist.outputs['Value'], sub.inputs[0]); L.new(radius.outputs[0], sub.inputs[1])
    ab = N.new('ShaderNodeMath'); ab.operation = 'ABSOLUTE'; L.new(sub.outputs[0], ab.inputs[0])
    band = N.new('ShaderNodeMapRange'); band.inputs['From Min'].default_value = 0.0; band.inputs['From Max'].default_value = 1.1
    band.inputs['To Min'].default_value = 1.0; band.inputs['To Max'].default_value = 0.0
    L.new(ab.outputs[0], band.inputs['Value'])
    amp = N.new('ShaderNodeValue'); amp.name = 'WaveAmp'
    mul = N.new('ShaderNodeMath'); mul.operation = 'MULTIPLY'
    L.new(band.outputs['Result'], mul.inputs[0]); L.new(amp.outputs[0], mul.inputs[1])
    bsdf.inputs['Emission Color'].default_value = core.rgba('#3DDC97')
    L.new(mul.outputs[0], bsdf.inputs['Emission Strength'])
    A.key_socket(radius.outputs[0], [(0.0, 0.0), (t_imp, 0.0), (1.75, 15.0)])
    A.key_socket(amp.outputs[0], [(0.0, 0.0), (t_imp, 0.0), (t_imp + 0.04, 7.0), (1.75, 0.0)])
    events.append((t_imp, 'wave', -16, {'dur': 1.3}))
    ring = new_obj('wave_ring', torus_mesh(1.0, 0.03, 360, 64, 6), M.emissive('#3DDC97', 6.0, name='ring_emit'), tuple(IMPACT + Vector((0, 0, 0.05))), (90, 0, 0), parent=root)
    ring.visible_shadow = False
    A.key_value(ring, 'scale', [(t_imp, (0.01, 0.01, 0.01)), (1.6, (14, 14, 14))])
    A.key_value(ring, 'hide_render', [(0.0, True), (t_imp, False), (1.6, True)])

    # ------------------------------------------------------------ the room snaps together
    groups = [  # (name prefix, start, spread, drop)
        ('_tile', 0.95, 0.0, 1.2), ('_rug', 1.25, 0.0, 2.0), ('_wb', 1.25, 0.0, 2.6), ('_wl', 1.25, 0.0, 2.6),
        ('_desk', 1.45, 0.3, 2.5), ('_pc', 1.7, 0.25, 2.5), ('_chair', 1.8, 0.3, 2.5), ('_win', 1.9, 0.2, 2.0),
        ('_mon', 2.05, 0.25, 2.0), ('_kb', 2.3, 0.05, 1.5), ('_ms', 2.35, 0.05, 1.5), ('_pad', 2.4, 0.05, 1.5),
        ('_hsstand', 2.3, 0.1, 1.5), ('_lamp', 2.2, 0.25, 1.8), ('_shelf', 2.3, 0.5, 1.8), ('_poster', 2.55, 0.0, 1.5),
        ('_clock', 2.6, 0.2, 1.5), ('_bean', 2.4, 0.0, 4.0), ('_led', 2.85, 0.0, 0.6)]
    imp_w = root.matrix_world @ IMPACT
    pieces = [o for o in bpy.data.collections['Island_leo'].all_objects if o.type in ('MESH', 'CURVE') and o.name.startswith('leo_')]
    rng = random.Random(4)
    for o in pieces:
        nm = o.name[len('leo'):]
        g = next((g for g in groups if nm.startswith(g[0])), None)
        if g is None:
            continue   # baseplate, underside: already there in the dark
        pfx, t0, spread, drop = g
        pw = o.matrix_world.translation
        if pfx == '_tile':
            t = t0 + (pw - imp_w).length * 0.032
        elif pfx in ('_wb', '_wl'):
            row = int(round(o.location.z / 1.2))
            t = t0 + row * 0.13 + (abs(pw.x - imp_w.x) + abs(pw.y - imp_w.y)) * 0.006
        else:
            t = t0 + spread * min(1.0, max(0.0, (pw.z - 0.4) / 4.0)) + rng.uniform(0, 0.05)
        kind = 'bounce' if pfx == '_bean' else 'back'
        A.snap_in(o, t, dur=0.24 if pfx != '_bean' else 0.4, drop=drop, spin=20 if pfx not in ('_tile', '_wb', '_wl') else 6, kind=kind, seed=hash(o.name) & 0xffff)
        if rng.random() < (0.35 if pfx in ('_tile', '_wb', '_wl') else 0.8):
            events.append((t + 0.2, 'click', -15 + rng.uniform(-3, 2), {}))

    # ------------------------------------------------------------ lights come up with the build
    set_collection(collection('Lights'))
    key = W.area('key', (-4, -12, 12), (-3, 1.5, 4), 6, 6000, '#FFE3C4')
    rim = W.area('rimG', (4, 8, 9), (-3, 1.5, 4.8), 4, 2400, '#3DDC97')
    fill = W.area('fill', (10, -5, 4), (-2, 1, 3), 8, 1400, '#9FB4D8')
    top = W.area('top', (0, 0, 16), (0, 0, 0), 10, 2000, '#C9D6F0')
    brick_rim = W.area('brickRim', tuple(root.matrix_world @ (IMPACT + Vector((-2.5, 3.0, 7.0)))), tuple(root.matrix_world @ IMPACT), 3, 900, '#3DDC97')
    brick_top = W.area('brickTop', tuple(root.matrix_world @ (IMPACT + Vector((1.0, -2.0, 14.0)))), tuple(root.matrix_world @ IMPACT), 2.5, 650, '#E6E8EE')
    A.key_value(brick_top.data, 'energy', [(0.0, 650), (1.2, 650), (2.4, 0.0)])
    for lt, full, t_on in [(key, 6000, 2.4), (rim, 2400, 2.0), (fill, 1400, 2.6), (top, 2000, 2.6)]:
        A.key_value(lt.data, 'energy', [(0.0, full * 0.03), (1.0, full * 0.06), (t_on, full)])
    A.key_value(brick_rim.data, 'energy', [(0.0, 900), (1.6, 900), (2.6, 150)])
    for lt in isl['lights']:
        full = lt.data.energy
        t_on = 3.2 if 'monL' in lt.name else 2.0
        A.key_value(lt.data, 'energy', [(0.0, 0.0), (t_on - 0.01, 0.0), (t_on + 0.25, full)])
    lamp_light = next(o for o in bpy.data.objects if o.name == 'leo_lamp_L')
    A.key_value(lamp_light.data, 'energy', [(0.0, 0.0), (2.5, 0.0), (2.56, lamp_light.data.energy)])
    events.append((2.5, 'click', -10, {'pitch': 0.7}))
    # monitor powers on at "jogar"
    scr = bpy.data.objects[isl['monitor']['screen']]
    sm = scr.material_slots[0].material
    es = next(n for n in sm.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Emission Strength']
    A.key_socket(es, [(0.0, 0.0), (3.19, 0.0), (3.24, 1.8), (3.4, 1.1)])
    events.append((3.2, 'blip', -9, {}))

    # ------------------------------------------------------------ Léo
    set_collection(collection('Cast'))
    leo = C.Character('leo', outfit='hoodie')
    leo.j['root'].parent = root
    leo.place(tuple(START), 0).pose('stand')
    hs = leo.parts['headset']
    # detach the headset: it starts hanging on the stand, travels with the hand, then sits on the head
    bpy.context.view_layer.update()
    rest_local = hs.matrix_local.copy()
    hs.parent = None
    stand_m = Matrix.Translation(root.matrix_world @ (STAND + Vector((0, 0, 1.45 - 1.48 + 0.12)))) @ Matrix.Rotation(math.radians(0), 4, 'Z')

    perf = A.Performance(leo)
    R = lambda *a: a
    perf.add(2.70, ['stand'], {'head': (0, 0, 0)}, expr='surprised', loc=START, rot_z=8)
    perf.add(2.95, ['stand'], {'head': (-6, 0, 6), 'shoulder_L': (-70, -45, 0), 'elbow_L': (-95, 0, 0)}, expr='smile', ease_kind='back')
    perf.blink(3.30, 'smile')
    # turns to the desk as the monitor wakes up
    perf.add(3.30, ['stand'], {'head': (-4, 0, -30)}, ease_kind='inout')
    perf.add(3.50, ['stand'], {'head': (-8, 0, -6)}, expr='grin', rot_z=-80)
    # reach the headset (anticipation: small lean back first)
    perf.add(3.62, ['stand'], {'spine': (-6, 0, 0), 'shoulder_R': (-40, 10, 0), 'elbow_R': (-60, 0, 0)}, rot_z=-86)
    perf.add(3.78, ['stand'], {'spine': (18, 0, -8), 'shoulder_R': (-118, 2, 0), 'elbow_R': (-16, 0, 0), 'head': (6, 0, -8)}, ease_kind='back')
    t_grab = 3.80
    # lift it overhead with both hands
    perf.add(4.02, ['stand'], {'spine': (-4, 0, 0), 'shoulder_R': (-168, 26, 0), 'elbow_R': (-30, 0, 0), 'shoulder_L': (-160, -26, 0), 'elbow_L': (-34, 0, 0), 'head': (-12, 0, 0)}, expr='grin')
    t_lift = 4.02
    perf.add(4.25, ['stand'], {'shoulder_R': (-150, 70, 0), 'elbow_R': (-70, 0, 0), 'shoulder_L': (-150, -70, 0), 'elbow_L': (-70, 0, 0), 'head': (4, 0, 0)}, expr='laugh', ease_kind='back')
    t_on = 4.25
    perf.add(4.40, ['stand'], {'shoulder_R': (-40, 20, 0), 'elbow_R': (-60, 0, 0), 'head': (0, 0, 10)}, expr='grin')
    # anticipation crouch, hop, land in the chair
    perf.add(4.52, ['stand'], {'hip_L': (-35, 0, 0), 'hip_R': (-35, 0, 0), 'knee_L': (55, 0, 0), 'knee_R': (55, 0, 0), 'spine': (14, 0, 0), 'shoulder_L': (20, -10, 0), 'shoulder_R': (20, 10, 0)}, loc=START + Vector((0, 0, -0.25)), rot_z=-90)
    mid = Vector((-2.7, (START.y + SEAT.y) / 2, START.z + 1.4))   # hop sideways, away from the desk edge (QC)
    perf.add(4.70, ['sit'], {'hip_L': (-35, 0, 0), 'hip_R': (-35, 0, 0), 'knee_L': (55, 0, 0), 'knee_R': (55, 0, 0), 'shoulder_L': (-60, -40, 0), 'shoulder_R': (-60, 40, 0), 'spine': (-6, 0, 0)}, loc=mid, rot_z=-90, ease_kind='out')
    perf.add(4.86, ['sit'], {'spine': (10, 0, 0), 'head': (8, 0, 0)}, loc=SEAT + Vector((0, 0, -0.06)), rot_z=-90, ease_kind='in')
    perf.add(5.00, ['sit', 'type'], {'head': (-4, 0, 10)}, loc=SEAT, rot_z=-90, expr='grin', ease_kind='back')
    events += [(3.78, 'rustle', -16, {}), (4.25, 'click', -10, {'pitch': 0.75}), (4.27, 'click', -12, {'pitch': 0.9}),
               (4.52, 'click', -18, {}), (4.86, 'thump', -14, {'pitch': 1.6})]
    # typing on the pose grid: alternating hands, a head bob, a laugh with the friends at 6.0
    t = 5.0; k = 0
    while t < DURATION:
        laugh = 6.0 <= t < 6.7
        up = k % 2
        ex = {'shoulder_L': (-60 - 5 * up, -8, 0), 'elbow_L': (-50 + 8 * up, 0, 0),     # forearms clear the keys (QC)
              'shoulder_R': (-58 - 5 * (1 - up), 8, 0), 'elbow_R': (-48 + 8 * (1 - up), 0, 0),
              'head': (-4 + 3 * math.sin(k * 1.3), 0, 10 + 6 * math.sin(k * 0.7))}
        if laugh:
            ex.update({'spine': (-1, 0, 0), 'head': (-9, 0, 18), 'shoulder_R': (-30, 30, 0), 'elbow_R': (-80, 0, 0), 'shoulder_L': (-62, -20, 0), 'elbow_L': (-55, 0, 0)})
        perf.add(t, ['sit', 'type'], ex, loc=SEAT, rot_z=-90, ease_kind='inout')
        if not laugh and t > 5.05:
            events.append((t + 0.03, 'key', -19 + random.Random(k).uniform(-3, 2), {}))
        t += 2.0 / A.POSE_RATE; k += 1
    perf.exprs += [(6.0, 'laugh'), (6.7, 'grin')]
    perf.blink(5.6, 'grin')
    perf.bake(DURATION)
    # Léo assembles from his parts (legs -> torso -> arms -> head), stop-motion pops
    parts_order = [('thigh', 2.70), ('knee', 2.70), ('shin', 2.70), ('foot', 2.70), ('sole', 2.70), ('hips', 2.74), ('torso', 2.78),
                   ('hood', 2.80), ('string', 2.80), ('aglet', 2.80), ('shoulderball', 2.82), ('upperarm', 2.82), ('elbowball', 2.84), ('forearm', 2.84),
                   ('cuff', 2.84), ('hand', 2.86), ('neckm', 2.86), ('headm', 2.90), ('hairshell', 2.94), ('hair', 2.96)]
    for o in [o for o in bpy.data.collections['Cast'].all_objects if o.type in ('MESH', 'CURVE')]:
        nm = o.name[len('leo_'):]
        hit = next((tt for p_, tt in parts_order if nm.startswith(p_)), None)
        if hit is None or o.name.startswith('leo_hs_') or o.name.startswith('leo_mic'):
            continue
        A.snap_in(o, hit, dur=0.14, drop=1.2, spin=30, kind='back', seed=hash(o.name) & 0xff)
    for tt in (2.72, 2.79, 2.86, 2.92):
        events.append((tt, 'pop', -14, {}))

    # bake the headset path: stand -> hand -> head
    hand = leo.j['wrist_R']
    head = leo.j['head']
    hand_off = None
    for t, f in A.pose_frames(0.0, DURATION):
        s.frame_set(f)
        if t < t_grab:
            m = stand_m
        elif t < t_lift + 1e-6 or hand_off is None:
            if hand_off is None:
                hand_off = hand.matrix_world.inverted() @ stand_m
            m = hand.matrix_world @ hand_off
        elif t < t_on:
            x = A.ease((t - t_lift) / (t_on - t_lift), 'inout')
            m_from = hand.matrix_world @ hand_off
            m_to = head.matrix_world @ rest_local
            loc = m_from.translation.lerp(m_to.translation, x)
            rot = m_from.to_quaternion().slerp(m_to.to_quaternion(), x)
            m = Matrix.Translation(loc) @ rot.to_matrix().to_4x4()
        else:
            m = head.matrix_world @ rest_local
        hs.matrix_world = m
        hs.keyframe_insert('location', frame=f); hs.keyframe_insert('rotation_euler', frame=f)
    A._set_constant(hs)
    # the headset only exists once its stand has snapped in (no floating headset during the build)
    for o in [hs] + list(hs.children_recursive):
        if o.type in ('MESH', 'CURVE'):
            for f_, h_ in ((1, True), (A.frame(2.55), False)):
                o.hide_render = h_; o.keyframe_insert('hide_render', frame=f_)
            A._set_constant(o)

    # ------------------------------------------------------------ camera: fluid, story-driven
    set_collection(collection('Camera'))
    W_ = lambda v: tuple(root.matrix_world @ Vector(v))
    cam = W.camera(loc=(0, -10, 3), target=(0, 0, 0), lens=40, fstop=5.6)
    tgt = empty('cam_target', (0, 0, 0), size=0.2)
    for c in list(cam.constraints):
        cam.constraints.remove(c)
    tr = cam.constraints.new('TRACK_TO'); tr.target = tgt; tr.track_axis = 'TRACK_NEGATIVE_Z'; tr.up_axis = 'UP_Y'
    cam.data.dof.focus_object = tgt
    I = IMPACT
    A.camera_path(cam, tgt, [
        (0.00, W_(I + Vector((1.5, -3.2, 11.0))), W_(I + Vector((0, 0, 8.2))), 50),    # macro, above the brick: studs read
        (0.80, W_(I + Vector((1.8, -3.0, 2.6))), W_(I + Vector((0, 0, 0.6))), 50),     # rides down with it
        (1.05, W_(I + Vector((2.2, -3.6, 1.5))), W_(I + Vector((-0.3, 0.6, 0.5))), 46),
        (2.60, W_((4.0, -15.0, 8.6)), W_((-1.4, 0.6, 3.4)), 30),                         # dolly out + crane up: the room appears
        (3.60, W_((1.2, -12.6, 7.4)), W_((-3.0, -0.6, 4.2)), 32),                        # slow arc toward Léo
        (4.80, W_((-3.4, -8.6, 6.4)), W_((-3.3, 0.6, 4.3)), 32),
        (7.00, W_((-6.6, -3.0, 5.7)), W_((-3.0, 1.5, 4.55)), 30),                        # push in to his face (monitor POV)
    ])
    # depth of field opens up as we leave the macro shot (toy-scale f-numbers, see world.camera)
    # macro phase: focus rides on the falling brick, frame by frame (no focus drift)
    for f in range(1, A.frame(1.2) + 1):
        s.frame_set(f)
        tgt.location = brick.matrix_world.translation + Vector((0, 0, 0.6))
        tgt.keyframe_insert('location', frame=f)
    A.set_interp(tgt, 'BEZIER')
    # depth of field opens up as we leave the macro shot (toy-scale f-numbers, see world.camera)
    k = W.dof_k()
    A.key_value(cam.data.dof, 'aperture_fstop', [(0.0, 20.0 * k), (1.2, 20.0 * k), (2.6, 12.0 * k), (7.0, 9.0 * k)])
    return dict(events=events, duration=DURATION, subtitles=SUBTITLES)

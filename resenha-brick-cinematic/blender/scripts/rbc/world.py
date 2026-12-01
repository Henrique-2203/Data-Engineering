"""Render settings, cinematic camera (macro lens + DOF), lights, world and compositor (bloom, vignette)."""
import bpy, math
from mathutils import Vector
from .core import RENDER, hexrgb, rgba, link, new_obj
from . import materials as M


def setup_render(samples=None, res=None, pct=100, motion_blur=False):
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    c = s.cycles
    c.device = 'CPU'
    _maybe_gpu(c)
    c.samples = samples or RENDER['concept_samples']
    c.use_adaptive_sampling = True
    c.adaptive_threshold = 0.015
    c.use_denoising = True
    c.denoiser = 'OPENIMAGEDENOISE'
    c.max_bounces = RENDER['max_bounces']
    c.diffuse_bounces = 3; c.glossy_bounces = 3; c.transmission_bounces = 6; c.transparent_max_bounces = 8
    c.caustics_reflective = False; c.caustics_refractive = False
    c.blur_glossy = 1.0
    c.seed = RENDER['seed']
    c.sample_clamp_indirect = 6.0
    try:
        c.use_light_tree = True
    except Exception:
        pass
    s.render.resolution_x, s.render.resolution_y = res or RENDER['resolution']
    s.render.resolution_percentage = pct
    s.render.film_transparent = False
    s.render.use_motion_blur = motion_blur
    s.render.image_settings.file_format = 'PNG'
    s.render.image_settings.color_depth = '8'
    vs = s.view_settings
    vs.view_transform = RENDER['view_transform']
    try:
        vs.look = RENDER['look']
    except Exception:
        pass
    vs.exposure = RENDER.get('look', {}).get('exposure', 0.0)   # +EV for phone screens (render.json look)
    s.render.threads_mode = 'AUTO'
    return s


def _maybe_gpu(c):
    """RBC_DEVICE=HIP|CUDA|OPTIX|ONEAPI|METAL switches Cycles to the GPU (e.g. Windows + AMD Radeon RX 6600: HIP).
    Falls back to CPU, with a message, if no device of that type is found."""
    import os
    dev = os.environ.get('RBC_DEVICE', '').upper()
    if not dev or dev == 'CPU':
        return
    try:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = dev
        prefs.refresh_devices() if hasattr(prefs, 'refresh_devices') else prefs.get_devices()
        found = [d for d in prefs.devices if d.type == dev]
        for d in prefs.devices:
            d.use = d.type == dev
        if found:
            c.device = 'GPU'
            print('RBC: rendering on', dev, [d.name for d in found])
        else:
            print('RBC: no', dev, 'device found, staying on CPU')
    except Exception as e:
        print('RBC: GPU setup failed, staying on CPU:', e)


def world(hexcol='#0B0D11', strength=1.0):
    w = bpy.data.worlds.new('World') if not bpy.data.worlds else bpy.data.worlds[0]
    bpy.context.scene.world = w
    w.use_nodes = True
    bg = w.node_tree.nodes.get('Background') or w.node_tree.nodes.new('ShaderNodeBackground')
    bg.inputs[0].default_value = rgba(hexcol)
    bg.inputs[1].default_value = strength
    out = w.node_tree.nodes.get('World Output') or w.node_tree.nodes.new('ShaderNodeOutputWorld')
    w.node_tree.links.new(bg.outputs[0], out.inputs[0])
    return w


def camera(name='Cam', loc=(0, -20, 5), target=(0, 0, 2), lens=50, fstop=2.0, focus=None, sensor=36, shift=(0, 0)):
    cd = bpy.data.cameras.new(name)
    cd.lens = lens
    cd.sensor_width = sensor
    cd.sensor_fit = 'HORIZONTAL'
    cd.clip_start = 0.05; cd.clip_end = 2000
    cd.shift_x, cd.shift_y = shift
    co = bpy.data.objects.new(name, cd)
    link(co)
    co.location = loc
    look_at(co, target)
    cd.dof.use_dof = fstop is not None
    if fstop:
        # 1 scene unit = 1 stud = 8 mm. `fstop` is the real-world f-number of a macro lens shooting
        # actual toys, so the depth of field matches miniature photography.
        cd.dof.aperture_fstop = fstop * dof_k()
        cd.dof.aperture_blades = 7
        cd.dof.aperture_rotation = math.radians(12)
        cd.dof.focus_distance = focus if focus else (Vector(target) - Vector(loc)).length
    bpy.context.scene.camera = co
    return co


def dof_k():
    """Real-world f-number -> Blender aperture_fstop at toy scale, times the global look.dof_scale."""
    return RENDER.get('stud_mm', 8.0) / 1000.0 * RENDER.get('look', {}).get('dof_scale', 1.0)


def look_at(obj, target, roll=0.0):
    d = Vector(target) - obj.location
    q = d.to_track_quat('-Z', 'Y')
    obj.rotation_euler = q.to_euler()
    if roll:
        obj.rotation_euler.rotate_axis('Z', math.radians(roll))


def area(name, loc, target, size=4.0, power=200, hexcol='#FFFFFF', size_y=None, spread=None):
    ld = bpy.data.lights.new(name, 'AREA')
    ld.energy = power
    ld.color = hexrgb(hexcol)
    ld.shape = 'RECTANGLE'
    ld.size = size
    ld.size_y = size_y or size
    if spread:
        ld.spread = math.radians(spread)
    o = bpy.data.objects.new(name, ld)
    link(o)
    o.location = loc
    look_at(o, target)
    return o


def point(name, loc, power=50, hexcol='#FFFFFF', radius=0.2):
    ld = bpy.data.lights.new(name, 'POINT')
    ld.energy = power; ld.color = hexrgb(hexcol); ld.shadow_soft_size = radius
    o = bpy.data.objects.new(name, ld); link(o); o.location = loc
    return o


def spot(name, loc, target, power=300, hexcol='#FFFFFF', angle=40, blend=0.5, radius=0.3):
    ld = bpy.data.lights.new(name, 'SPOT')
    ld.energy = power; ld.color = hexrgb(hexcol); ld.spot_size = math.radians(angle); ld.spot_blend = blend
    ld.shadow_soft_size = radius
    o = bpy.data.objects.new(name, ld); link(o); o.location = loc; look_at(o, target)
    return o


def world_gradient(base='#0B0D11', horizon='#141A24', glow='#0F2A20', strength=1.0, glow_amt=0.5):
    """Atmosphere instead of flat black: a soft lift toward the horizon and a faint brand-green glow from below.
    Values stay close to the official background token #0B0D11."""
    w = bpy.data.worlds.new('World') if not bpy.data.worlds else bpy.data.worlds[0]
    bpy.context.scene.world = w
    w.use_nodes = True
    nt = w.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new('ShaderNodeOutputWorld')
    bg = nt.nodes.new('ShaderNodeBackground')
    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(tc.outputs['Generated'], sep.inputs[0])
    # Generated z: 0 = straight down, 0.5 = horizon, 1 = up
    up = nt.nodes.new('ShaderNodeMapRange'); up.inputs['From Min'].default_value = 0.5; up.inputs['From Max'].default_value = 0.95
    nt.links.new(sep.outputs['Z'], up.inputs['Value'])
    dn = nt.nodes.new('ShaderNodeMapRange'); dn.inputs['From Min'].default_value = 0.5; dn.inputs['From Max'].default_value = 0.05
    nt.links.new(sep.outputs['Z'], dn.inputs['Value'])
    m1 = nt.nodes.new('ShaderNodeMix'); m1.data_type = 'RGBA'
    nt.links.new(up.outputs['Result'], m1.inputs[0])
    m1.inputs[6].default_value = rgba(horizon); m1.inputs[7].default_value = rgba(base)
    m2 = nt.nodes.new('ShaderNodeMix'); m2.data_type = 'RGBA'
    gm = nt.nodes.new('ShaderNodeMath'); gm.operation = 'MULTIPLY'; gm.inputs[1].default_value = glow_amt
    nt.links.new(dn.outputs['Result'], gm.inputs[0])
    nt.links.new(gm.outputs[0], m2.inputs[0])
    nt.links.new(m1.outputs[2], m2.inputs[6]); m2.inputs[7].default_value = rgba(glow)
    nt.links.new(m2.outputs[2], bg.inputs['Color'])
    bg.inputs['Strength'].default_value = strength
    nt.links.new(bg.outputs[0], out.inputs['Surface'])
    w['bg_node'] = bg.name
    return w


def compositor(bloom=0.5, threshold=1.0, vignette=0.35):
    """Blender 5.x compositor: subtle lens bloom (only practicals / brand glow exceed the threshold) + vignette."""
    s = bpy.context.scene
    ng = bpy.data.node_groups.new('Comp', 'CompositorNodeTree')
    s.compositing_node_group = ng
    ng.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
    N, L = ng.nodes, ng.links
    rl = N.new('CompositorNodeRLayers')
    out = N.new('NodeGroupOutput')
    last = rl.outputs['Image']
    if bloom > 0:
        g = N.new('CompositorNodeGlare')
        g.inputs['Type'].default_value = 'Bloom'
        g.inputs['Threshold'].default_value = threshold
        g.inputs['Strength'].default_value = bloom
        if 'Size' in g.inputs:
            g.inputs['Size'].default_value = 0.8
        L.new(last, g.inputs['Image'])
        last = g.outputs['Image']
    if vignette > 0:
        m = N.new('CompositorNodeEllipseMask')
        m.inputs['Size'].default_value = (1.15, 1.0)
        bl = N.new('CompositorNodeBlur')
        bl.inputs['Size'].default_value = (260, 260)
        L.new(m.outputs[0], bl.inputs['Image'])
        mr = N.new('ShaderNodeMapRange')
        mr.inputs['To Min'].default_value = 1.0 - vignette
        L.new(bl.outputs[0], mr.inputs['Value'])
        mx = N.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY'
        mx.inputs[0].default_value = 1.0
        L.new(last, mx.inputs[6]); L.new(mr.outputs['Result'], mx.inputs[7])
        last = mx.outputs[2]
    L.new(last, out.inputs[0])


def dust(count=160, bounds=((-40, 40), (-30, 40), (-10, 30)), seed=3, hexcol='#E6E8EE', strength=2.0, size=0.04):
    """Floating dust specks: sells macro scale and catches light."""
    import random
    from .bricks import sphere_mesh
    r = random.Random(seed)
    mat = M.emissive(hexcol, strength, name=f'dust_{hexcol}_{strength}')
    me = sphere_mesh(size, 8, 4)
    for i in range(count):
        o = new_obj(f'dust{i}', me, mat, (r.uniform(*bounds[0]), r.uniform(*bounds[1]), r.uniform(*bounds[2])))
        o.visible_shadow = False
        s = r.uniform(0.4, 1.4); o.scale = (s, s, s)

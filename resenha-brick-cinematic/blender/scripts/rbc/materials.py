"""PBR materials: injection-moulded ABS plastic with subtle imperfections, screens, glow, decals."""
import bpy
from .core import hexrgb, rgba

_MATS = {}


def _nodes(mat):
    mat.use_nodes = True
    nt = mat.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    return nt, nt.nodes, nt.links


def _imperfections(nodes, links, bsdf, rough, bump_strength=0.012, var=0.05):
    """Per-object colour jitter + roughness breakup + micro-bump (finger marks / mould texture)."""
    tc = nodes.new('ShaderNodeTexCoord')
    noise = nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 3.0
    noise.inputs['Detail'].default_value = 4.0
    links.new(tc.outputs['Object'], noise.inputs['Vector'])
    mr = nodes.new('ShaderNodeMapRange')
    mr.inputs['To Min'].default_value = max(0.02, rough - var)
    mr.inputs['To Max'].default_value = rough + var * 1.6
    links.new(noise.outputs['Fac'], mr.inputs['Value'])
    links.new(mr.outputs['Result'], bsdf.inputs['Roughness'])
    micro = nodes.new('ShaderNodeTexNoise')
    micro.inputs['Scale'].default_value = 140.0
    micro.inputs['Detail'].default_value = 2.0
    links.new(tc.outputs['Object'], micro.inputs['Vector'])
    bump = nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = bump_strength
    bump.inputs['Distance'].default_value = 0.02
    links.new(micro.outputs['Fac'], bump.inputs['Height'])
    links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return tc


def _color_jitter(nodes, links, color_socket_src, amount=0.035):
    """Each brick is a slightly different moulding batch: tiny value/hue shift from Object Info Random."""
    oi = nodes.new('ShaderNodeObjectInfo')
    hsv = nodes.new('ShaderNodeHueSaturation')
    mr = nodes.new('ShaderNodeMapRange')
    mr.inputs['To Min'].default_value = 1.0 - amount
    mr.inputs['To Max'].default_value = 1.0 + amount
    links.new(oi.outputs['Random'], mr.inputs['Value'])
    links.new(mr.outputs['Result'], hsv.inputs['Value'])
    links.new(color_socket_src, hsv.inputs['Color'])
    return hsv.outputs['Color']


def plastic(hexcol, rough=0.28, name=None, sss=0.0, jitter=0.035, coat=0.0, metallic=0.0):
    key = name or f'plastic_{hexcol}_{rough}_{sss}_{coat}_{metallic}'
    if key in _MATS:
        return _MATS[key]
    m = bpy.data.materials.new(key)
    nt, nodes, links = _nodes(m)
    out = nodes.new('ShaderNodeOutputMaterial')
    bsdf = nodes.new('ShaderNodeBsdfPrincipled')
    links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    rgb = nodes.new('ShaderNodeRGB')
    rgb.outputs[0].default_value = rgba(hexcol)
    col = _color_jitter(nodes, links, rgb.outputs[0], jitter) if jitter else rgb.outputs[0]
    links.new(col, bsdf.inputs['Base Color'])
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['IOR'].default_value = 1.54
    if sss > 0:
        bsdf.inputs['Subsurface Weight'].default_value = sss
        bsdf.inputs['Subsurface Scale'].default_value = 0.06
    if coat > 0:
        bsdf.inputs['Coat Weight'].default_value = coat
        bsdf.inputs['Coat Roughness'].default_value = 0.08
    _imperfections(nodes, links, bsdf, rough)
    _MATS[key] = m
    return m


def transparent(hexcol, rough=0.06, emission=0.0, name=None, emission_hex=None):
    key = name or f'trans_{hexcol}_{rough}_{emission}'
    if key in _MATS:
        return _MATS[key]
    m = bpy.data.materials.new(key)
    nt, nodes, links = _nodes(m)
    out = nodes.new('ShaderNodeOutputMaterial')
    bsdf = nodes.new('ShaderNodeBsdfPrincipled')
    links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    bsdf.inputs['Base Color'].default_value = rgba(hexcol)
    bsdf.inputs['Transmission Weight'].default_value = 1.0
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['IOR'].default_value = 1.5
    if emission > 0:
        bsdf.inputs['Emission Color'].default_value = rgba(emission_hex or hexcol)
        bsdf.inputs['Emission Strength'].default_value = emission
    _MATS[key] = m
    return m


def emissive(hexcol, strength=4.0, name=None):
    key = name or f'emit_{hexcol}_{strength}'
    if key in _MATS:
        return _MATS[key]
    m = bpy.data.materials.new(key)
    nt, nodes, links = _nodes(m)
    out = nodes.new('ShaderNodeOutputMaterial')
    em = nodes.new('ShaderNodeEmission')
    em.inputs['Color'].default_value = rgba(hexcol)
    em.inputs['Strength'].default_value = strength
    links.new(em.outputs[0], out.inputs['Surface'])
    _MATS[key] = m
    return m


def glow_plastic(hexcol, strength=6.0, name=None):
    """Plastic that also glows (the notification brick): glossy shell + internal emission."""
    key = name or f'glowplastic_{hexcol}_{strength}'
    if key in _MATS:
        return _MATS[key]
    m = bpy.data.materials.new(key)
    nt, nodes, links = _nodes(m)
    out = nodes.new('ShaderNodeOutputMaterial')
    bsdf = nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Base Color'].default_value = rgba(hexcol)
    bsdf.inputs['Roughness'].default_value = 0.15
    bsdf.inputs['Transmission Weight'].default_value = 0.35
    bsdf.inputs['Emission Color'].default_value = rgba(hexcol)
    bsdf.inputs['Emission Strength'].default_value = strength
    links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    _MATS[key] = m
    return m


def screen(image_path, strength=2.2, name=None, off=False):
    """LCD: emissive image under a glossy dark glass coat (reflections stay visible)."""
    key = name or f'screen_{image_path}_{strength}_{off}'
    if key in _MATS:
        return _MATS[key]
    m = bpy.data.materials.new(key)
    nt, nodes, links = _nodes(m)
    out = nodes.new('ShaderNodeOutputMaterial')
    bsdf = nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Base Color'].default_value = rgba('#07080A')
    bsdf.inputs['Roughness'].default_value = 0.07
    bsdf.inputs['Coat Weight'].default_value = 0.6
    if not off and image_path:
        tex = nodes.new('ShaderNodeTexImage')
        tex.image = bpy.data.images.load(image_path, check_existing=True)
        tex.extension = 'CLIP'
        uv = nodes.new('ShaderNodeTexCoord')
        links.new(uv.outputs['UV'], tex.inputs['Vector'])
        links.new(tex.outputs['Color'], bsdf.inputs['Emission Color'])
        bsdf.inputs['Emission Strength'].default_value = strength
    links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    _MATS[key] = m
    return m


def decal_plastic(hexcol, image_path, rough=0.3, name=None, atlas=None, sss=0.0):
    """Plastic with a printed decal (faces, torso prints). `atlas=(cols, rows)` enables expression swapping
    by keyframing the Mapping node location (constant interpolation = stop-motion replacement faces)."""
    key = name or f'decal_{hexcol}_{image_path}'
    if key in _MATS:
        return _MATS[key]
    m = bpy.data.materials.new(key)
    nt, nodes, links = _nodes(m)
    out = nodes.new('ShaderNodeOutputMaterial')
    bsdf = nodes.new('ShaderNodeBsdfPrincipled')
    links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    tc = _imperfections(nodes, links, bsdf, rough, bump_strength=0.006, var=0.03)
    tex = nodes.new('ShaderNodeTexImage')
    tex.image = bpy.data.images.load(image_path, check_existing=True)
    tex.extension = 'CLIP'
    tex.interpolation = 'Cubic'
    mp = nodes.new('ShaderNodeMapping')
    mp.name = 'ExprMapping'
    if atlas:
        mp.inputs['Scale'].default_value = (1 / atlas[0], 1 / atlas[1], 1)
        mp.inputs['Location'].default_value = (0, (atlas[1] - 1) / atlas[1], 0)
    links.new(tc.outputs['UV'], mp.inputs['Vector'])
    links.new(mp.outputs['Vector'], tex.inputs['Vector'])
    rgb = nodes.new('ShaderNodeRGB')
    rgb.outputs[0].default_value = rgba(hexcol)
    mix = nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    links.new(tex.outputs['Alpha'], mix.inputs['Factor'])
    links.new(rgb.outputs[0], mix.inputs[6])
    links.new(tex.outputs['Color'], mix.inputs[7])
    links.new(mix.outputs[2], bsdf.inputs['Base Color'])
    if sss:
        bsdf.inputs['Subsurface Weight'].default_value = sss
        bsdf.inputs['Subsurface Scale'].default_value = 0.05
    bsdf.inputs['IOR'].default_value = 1.54
    m['atlas'] = list(atlas) if atlas else [1, 1]
    _MATS[key] = m
    return m


def set_atlas_cell(mat, index, frame=None):
    cols, rows = mat['atlas']
    c, r = index % cols, index // cols
    mp = mat.node_tree.nodes['ExprMapping']
    mp.inputs['Location'].default_value = (c / cols, (rows - 1 - r) / rows, 0)
    if frame is not None:
        mp.inputs['Location'].keyframe_insert('default_value', frame=frame)
        fc = mat.node_tree.animation_data.action.fcurves if mat.node_tree.animation_data else []
        for f in fc:
            for k in f.keyframe_points:
                k.interpolation = 'CONSTANT'


def soft_glow(hexcol, strength=1.0, name=None, falloff=2.2):
    """Radial soft glow card (no hard edge): emission * (1 - r)^falloff, transparent outside."""
    key = name or f'softglow_{hexcol}_{strength}_{falloff}'
    if key in _MATS:
        return _MATS[key]
    m = bpy.data.materials.new(key)
    nt, nodes, links = _nodes(m)
    out = nodes.new('ShaderNodeOutputMaterial')
    tc = nodes.new('ShaderNodeTexCoord')
    gr = nodes.new('ShaderNodeTexGradient'); gr.gradient_type = 'SPHERICAL'
    links.new(tc.outputs['Object'], gr.inputs['Vector'])
    pw = nodes.new('ShaderNodeMath'); pw.operation = 'POWER'; pw.inputs[1].default_value = falloff
    links.new(gr.outputs['Fac'], pw.inputs[0])
    em = nodes.new('ShaderNodeEmission'); em.inputs['Color'].default_value = rgba(hexcol)
    mul = nodes.new('ShaderNodeMath'); mul.operation = 'MULTIPLY'; mul.inputs[1].default_value = strength
    links.new(pw.outputs[0], mul.inputs[0]); links.new(mul.outputs[0], em.inputs['Strength'])
    tr = nodes.new('ShaderNodeBsdfTransparent')
    mix = nodes.new('ShaderNodeMixShader')
    links.new(pw.outputs[0], mix.inputs['Fac'])
    links.new(tr.outputs[0], mix.inputs[1]); links.new(em.outputs[0], mix.inputs[2])
    links.new(mix.outputs[0], out.inputs['Surface'])
    _MATS[key] = m
    return m

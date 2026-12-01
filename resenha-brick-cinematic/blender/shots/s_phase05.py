"""Phase 05 candidate shots S02-S06. Global frame numbers, 30fps, local HIP.
Set RBC_SHOT=S02..S06 before invoking render_shot.py s_phase05.
Initial sparse frames validated on RX 6600. Photography revision needs a second local check.
"""
import os, sys, math, random
import bpy
from PIL import Image, ImageDraw
from mathutils import Vector
from rbc import core, world as W, materials as M, anim as A, bridges as B, textures as T
from rbc.core import collection, set_collection, empty, new_obj
from rbc.bricks import cylinder_mesh, rbox
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'scenes'))
import universe as U
import life_sets

RANGES = {'S02':(6.,15.3,['p03','p04','p05','p06']),
          'S03':(15.3,26.1,['p07','p08','p09']),
          'S04':(26.1,32.3,['p10','p11']),
          'S05':(32.3,36.6,['p12','p13']),
          'S06':(36.6,39.7,['p14'])}
CAST = ['leo','tavinho','rafa','dudu','biel']

def cam(name, keys, fstop=None):
    set_collection(collection('Camera'))
    t, pos, target, lens = keys[0]
    c = W.camera(name, pos, target, lens, fstop=fstop)
    tgt = empty(name+'_target', target, size=.2)
    tr = c.constraints.new('TRACK_TO')
    tr.target=tgt; tr.track_axis='TRACK_NEGATIVE_Z'; tr.up_axis='UP_Y'
    if fstop is not None: c.data.dof.focus_object=tgt
    A.camera_path(c,tgt,keys)
    m=bpy.context.scene.timeline_markers.new(name,frame=A.frame(t))
    m.camera=c
    return c

def wide(name,t0,t1,start=(0,-110,88),end=(12,-101,81),target=(0,0,9),lens=52):
    return cam(name,[(t0,start,target,lens),(t1,end,target,lens)])

def close(info, key, name, t0, t1, start=(-5.8,-5.2,6.0), end=(-6.5,-3.4,5.7), target=(-3.2,1.5,4.5), lens=32, fill=430):
    # Same monitor-side axis as the approved S01 close: the face looks toward local -X.
    root=info['islands'][key]['root']; bpy.context.view_layer.update()
    tr=lambda v: tuple(root.matrix_world @ Vector(v))
    set_collection(collection('Lights'))
    W.area(name+'_portrait',tr((-6.0,-2.8,7.0)),tr(target),3.4,fill,'#DDE8F2')
    return cam(name,[(t0,tr(start),tr(target),lens),(t1,tr(end),tr(target),lens)],fstop=18)

def horizon(strength=.8):
    # No visible solar sphere. Warm large halo behind the set.
    U.dawn_glow(strength,sun=False)

def starry_space(world):
    tree = world.node_tree
    sky = tree.nodes[world['bg_node']]
    stars = tree.nodes.new('ShaderNodeTexVoronoi')
    stars.inputs['Scale'].default_value = 220
    direction = next(node for node in tree.nodes if node.type == 'TEX_COORD')
    tree.links.new(direction.outputs['Normal'], stars.inputs['Vector'])
    palette = tree.nodes.new('ShaderNodeValToRGB')
    palette.color_ramp.elements[0].position = .07
    palette.color_ramp.elements[0].color = (.44,.62,1,1)
    palette.color_ramp.elements[1].position = .16
    palette.color_ramp.elements[1].color = (.002,.003,.011,1)
    tree.links.new(stars.outputs['Distance'], palette.inputs[0])
    backdrop = tree.nodes.new('ShaderNodeBackground')
    tree.links.new(palette.outputs['Color'], backdrop.inputs['Color'])
    rays = tree.nodes.new('ShaderNodeLightPath')
    mix = tree.nodes.new('ShaderNodeMixShader')
    tree.links.new(rays.outputs['Is Camera Ray'], mix.inputs[0])
    tree.links.new(sky.outputs[0], mix.inputs[1])
    tree.links.new(backdrop.outputs[0], mix.inputs[2])
    output = next(node for node in tree.nodes if node.type == 'OUTPUT_WORLD')
    tree.links.new(mix.outputs[0], output.inputs['Surface'])


def isolated_set(build_set, start, end):
    existing = set(bpy.data.objects)
    build_set(start,end)
    # These interiors share the Blender scene, but only exist during their own cuts.
    for obj in set(bpy.data.objects) - existing:
        A.key_value(obj, 'hide_render',
                    [(0,True),(start,obj.hide_render),(end,True)], interp='CONSTANT')


def remove_headset(char):
    hs=char.parts.get('headset')
    if hs:
        for o in [hs]+list(hs.children_recursive):
            o.hide_render=True

def hide_debris(info):
    for _,objs,_ in info['bridges'].values():
        for o in objs:
            o.hide_render=True

def act(char, t0, t1, pose, expression, other=None, other_expr=None):
    p = A.Performance(char)
    p.add(t0, ['sit', pose], {'head': (-3, 0, 6)}, expr=expression)
    p.add(t0 + (t1-t0)*.35, ['sit', pose], {'head': (1, 0, -3)})
    p.add(t0 + (t1-t0)*.58, ['sit', other or pose],
          {'head': (-8, 0, 10)}, expr=other_expr)
    p.add(t1, ['sit', pose], {'head': (2, 0, 2)}, expr=expression)
    p.bake(t1)


def dawn(info, start, end):
    room = info['islands']['leo']
    root = room['root']
    bpy.context.view_layer.update()
    tr = lambda v: tuple(root.matrix_world @ Vector(v))
    # Extend the practical walls above the lens for this interior camera.
    wall = M.plastic('#303846', .46)
    rbox('bedroom back extension', (16,1,7), wall, (0,6.5,9.6), parent=root)
    rbox('bedroom side extension', (1,13,7), wall, (-7.5,-.5,9.6), parent=root)
    rbox('bedroom ceiling', (16,14,.35), M.plastic('#555563', .52), (0,0,13), parent=root)
    W.area('bedroom soft fill',tr((2,-4,8)),tr((-2,2,3)),5,460,'#CEDEFF')
    bounce = W.area('morning reflected from sill',tr((.6,4.9,5.9)),tr((-2,-2,2)),
                    3.1,0,'#FFB16A')
    A.key_value(bounce.data,'energy',[(start,0),(start+1.15,50),(end,1350)])
    light = room['lights'][0].data
    A.key_value(light, 'energy', [(start, 65), (start+.65, 120), (end, 1900)])
    A.key_value(light, 'color', [(start, core.hexrgb('#7F9CC8')),
                                  (end, core.hexrgb('#FFC891'))])
    # Blend the window image over the same interval as the light entering the room.
    sky = bpy.data.objects['leo_win_sky']
    mat = sky.active_material.copy()
    sky.active_material = mat
    tree = mat.node_tree
    shader = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
    night = next(n for n in tree.nodes if n.type == 'TEX_IMAGE')
    day = tree.nodes.new('ShaderNodeTexImage')
    day.image = bpy.data.images.load(T.sky(os.path.join(core.CACHE, 'sky_dawn.png'), 'dawn'),
                                     check_existing=True)
    tree.links.new(night.inputs['Vector'].links[0].from_socket, day.inputs['Vector'])
    mix = tree.nodes.new('ShaderNodeMixRGB')
    tree.links.new(night.outputs['Color'], mix.inputs[1])
    tree.links.new(day.outputs['Color'], mix.inputs[2])
    tree.links.new(mix.outputs[0], shader.inputs['Emission Color'])
    A.key_socket(mix.inputs[0], [(start, 0), (start+.5, .08), (end, 1)])
    A.key_socket(shader.inputs['Emission Strength'], [(start, .7), (end, 1.6)])
    set_collection(collection('Lights'))
    sun = W.spot('sun through window', tr((-.15, 5.65, 6.4)),
                 tr((-3.4, 1.15, 3.55)), 0, '#FFD39B', angle=48, blend=.53)
    A.key_value(sun.data, 'energy', [(start, 0), (start+1.2, 160), (end, 4200)])
    cam('Leo looks at dawn', [(start,tr((1.6,-8.7,5.95)),tr((-1.75,2.2,3.95)),31),
                             (end,tr((1.85,-8.25,5.7)),tr((-.8,2.6,4.0)),31)], fstop=15)
    ch = info['chars']['leo']
    p = A.Performance(ch)
    p.add(start, ['sit','type'], expr='focused')
    p.add(start+.83, ['sit','type'], {'shoulder_R':(-61,8,0), 'head':(3,0,0)})
    p.add(start+1.35, ['sit'], {'head':(-7,0,-24)}, expr='surprised')
    p.add(end-.35, ['sit'], {'head':(-13,0,-105), 'spine':(-5,0,-20)}, expr='grin')
    p.bake(end)


def bridge_close(info, pair, name, t0, t1):
    path = info['bridges'][pair][2]
    focus = B.point_on(path, .47)
    end = B.point_on(path, .61)
    along = (path[-1]-path[0]).normalized()
    side = Vector((along.y, -along.x, 0))
    cam(name, [(t0, focus+side*13+Vector((0,0,7)), focus, 35),
               (t1, end+side*11+Vector((0,0,5)), end, 32)], fstop=18)


def animate_bridges(info, pairs, start, end, building):
    rng = random.Random(18 if building else 17)
    for index, pair in enumerate(pairs):
        _, objs, path = info['bridges'][pair]
        axis = (path[-1]-path[0]).normalized()
        pieces = sorted(objs, key=lambda o: (o.location-path[0]).dot(axis))
        for j, obj in enumerate(pieces):
            fraction = j / max(1, len(pieces)-1)
            delay = (0 if index == 0 else .31 + .09*index) + .59*fraction
            at = start + (end-start-.55)*delay
            mat = obj.active_material.copy()
            obj.active_material = mat
            shader = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
            shader.inputs['Emission Color'].default_value = core.rgba('#3DDC97')
            strength = shader.inputs['Emission Strength']
            if building:
                A.snap_in(obj, at, dur=.27, drop=-rng.uniform(3,7), spin=30,
                          kind='back', seed=index*10000+j)
                A.key_socket(strength, [(at, .15), (at+.25, 5), (at+.53, .95)])
            else:
                loc = obj.location.copy()
                rot = obj.rotation_euler.copy()
                drift = Vector((rng.uniform(-2,2), rng.uniform(-2,2), -11))
                A.key_value(obj, 'location', [(start, loc), (at, loc), (at+.52, loc+drift)])
                A.key_value(obj, 'rotation_euler', [(start, rot), (at, rot),
                            (at+.52, (rot.x+1.5, rot.y-.9, rot.z+.6))])
                A.key_socket(strength, [(start, 1.65), (at+.16, .65), (at+.48, 0)])
                A.key_value(obj, 'hide_render', [(start, False), (at+.53, True)],
                            interp='CONSTANT')


def send_message(info, ch, start):
    p = A.Performance(ch)
    hold = {'head': (18,0,10), 'shoulder_L': (-56,24,0), 'elbow_L': (-83,0,0),
            'wrist_L': (39,0,6), 'shoulder_R': (-43,12,0), 'elbow_R': (-60,0,0)}
    p.add(start, ['sit','slump'], expr='sad')
    p.add(27.4, ['sit','slump'], {'head': (23,0,10)})
    p.add(28.5, ['sit'], hold, expr='focused')
    p.add(30.50, ['sit'], hold)
    p.add(30.82, ['sit'], {**hold, 'wrist_L':(34,0,6)})
    p.add(31.08, ['sit'], hold, expr='grin')
    p.bake(32.3)

    # The desk accessory sits on the original phone sightline.
    root = info['islands']['leo']['root']
    for obj in root.children_recursive:
        if obj.name.startswith('leo_hsstand'):
            obj.hide_render = True

    set_collection(collection('Signal'))
    # The claw wraps around a side pin. The handset sits beyond the claw,
    # with its display tilted towards Léo and the camera.
    phone = empty('phone grip', (0,0,-.25), (180,0,0), parent=ch.j['wrist_L'])
    shell = M.plastic('#141B25')
    pin = cylinder_mesh(.079,.079,.37,axis='X',base=False)
    new_obj('phone side pin',pin,shell,parent=phone)
    rbox('phone body', (.66,.11,1.13), shell, (.51,0,0), parent=phone, base=False)
    w,h = .58,1.02
    mesh = bpy.data.meshes.new('group chat display')
    mesh.from_pydata([(.51+w/2,.058,-h/2),(.51-w/2,.058,-h/2),
                      (.51-w/2,.058,h/2),(.51+w/2,.058,h/2)], [], [(0,1,2,3)])
    uv = mesh.uv_layers.new()
    for loop, coord in zip(uv.data,[(0,0),(1,0),(1,1),(0,1)]):
        loop.uv = coord
    glass = new_obj('Tropa group chat',mesh,loc=(0,0,0),parent=phone)
    for sent in (False,True):
        image = Image.new('RGB',(420,740),'#101B28')
        draw = ImageDraw.Draw(image)
        title = T._font(T.FONT_B,45)
        body = T._font(T.FONT_M,32)
        draw.rectangle((0,0,420,108),fill='#233C49')
        draw.text((24,29),'Grupo da Tropa',font=title,fill='#F2F6F2')
        draw.text((28,142),'Faz tempo, hein?',font=body,fill='#C7D9DA')
        box = (48,400,398,552) if sent else (18,558,402,700)
        draw.rounded_rectangle(box,radius=24,fill='#225747' if sent else '#253746')
        draw.multiline_text((box[0]+18,box[1]+20),'Bora uma resenha\nhoje, tropa?',font=body,fill='#FFFFFF',spacing=8)
        draw.text((box[2]-90,box[3]-43),'Enviada' if sent else 'Enviar',
                  font=T._font(T.FONT_B,20),fill='#62E9AA')
        path = os.path.join(core.CACHE,'group_sent.png' if sent else 'group_draft.png')
        image.save(path)
        material = M.screen(path,1.25)
        if not sent:
            glass.data.materials.append(material)
            continue
        sent_screen = new_obj('sent group message',mesh.copy(),material,parent=phone)
        sent_screen.location = glass.location
    for part in (obj for obj in phone.children if obj != sent_screen):
        visibility = [(start,True),(27.48,False)]
        if part == glass:
            visibility.append((30.82,True))
        A.key_value(part,'hide_render',visibility,interp='CONSTANT')
    A.key_value(sent_screen,'hide_render',[(start,True),(30.82,False)],interp='CONSTANT')
    bpy.context.scene.frame_set(A.frame(30.82))
    source = phone.matrix_world @ Vector((.51,.06,0))
    pos = source + Vector((-1.2,-1.6,2.25))
    W.area('phone close fill',pos+Vector((0,0,2)),source,2,110,'#AECEFA')
    cam('group chat',[(28.5,pos,source,47),(31.04,pos,source,49)],fstop=15)

    tile = empty('envelope tile', source)
    rbox('envelope plate', (1.75,.24,1.09), M.glow_plastic('#B9FFDD', 2.4),
         (0,0,0), parent=tile, base=False)
    ink = M.plastic('#17634C', .4)
    for side in (-1,1):
        rbox('embossed flap', (1.0,.055,.09), ink, (.39*side,-.136,.16),
             (0,-25*side,0), parent=tile, base=False)
    for part in tile.children:
        A.key_value(part, 'hide_render', [(start,True), (31.04,False)], interp='CONSTANT')
    dest = info['pos']['dudu'] + Vector((0,0,5.2))
    lift = source + Vector((2,-1,5))
    A.key_value(tile, 'location', [(31.04,source), (31.36,lift), (32.25,dest)])
    A.key_value(tile, 'rotation_euler', [(31.04,(0,0,0)), (32.25,(.15,-.17,.28))])
    offset = Vector((1,-8,3))
    cam('envelope flight', [(31.04,source+offset,source,35),
                            (31.36,lift+offset,lift,35),
                            (32.25,dest+offset,dest,35)], fstop=16)


def build(profile):
    sid=os.environ.get('RBC_SHOT','').upper()
    if sid not in RANGES: raise ValueError('Set RBC_SHOT to S02, S03, S04, S05 or S06')
    a,b,subs=RANGES[sid]
    if profile['fps']!=30: raise ValueError('Phase 05 requires 30 fps')
    core.reset_scene()
    s=W.setup_render(samples=profile['samples'],res=profile['resolution'])
    if s.cycles.device!='GPU' and os.environ.get('RBC_REQUIRE_GPU')=='1':
        raise RuntimeError('HIP unavailable; refusing accidental CPU render')
    s.render.fps=30;s.cycles.max_bounces=profile.get('max_bounces',6)
    s.render.use_persistent_data=profile.get('persistent_data',True)
    s.frame_start=A.frame(a);s.frame_end=A.frame(b)-1
    world = W.world_gradient('#0B0D11','#121821','#0E2A1F',1.0,.55)
    if sid == 'S03':
        starry_space(world)
    W.compositor(bloom=.30,threshold=1.6,vignette=.22)
    events=[]
    if sid=='S02':
        info=U.build('together', sky='night')
        U.universe_lights('night');horizon(.8)
        dawn(info, a, 9.55)
        close(info,'tavinho','laugh',9.55,11.07,start=(-5.5,-4.8,5.8),end=(-6.4,-3.2,5.8),lens=34)
        close(info,'rafa','game',11.07,12.59,start=(-4.55,-4.1,5.7),end=(-4.25,-3.7,5.58),lens=34)
        close(info,'biel','conversation',12.59,b,start=(-6.2,-4.1,5.8),end=(-6.3,-3.4,5.6))
        for k,ch in info['chars'].items():
            if k == 'leo':
                continue
            pose,ex,other,other_ex={
                'tavinho':('gesture','laugh','laugh_back','grin'),
                'rafa':('type','focused','cheer','shout'),
                'dudu':('type','focused','gesture','grin'),
                'biel':('gesture','grin','laugh_back','laugh')}[k]
            act(ch,a,b,pose,ex,other,other_ex)
        events += [(9.65,'key',-20,{}),(10.95,'click',-17,{}),(12.65,'blip',-22,{})]
    elif sid=='S03':
        info=U.build('life',spread=1.18,frac=1.,
                     lights={'leo':False,'tavinho':False,'rafa':False},
                     actions={k:(['sit','slump'],'tired',{}) for k in CAST})
        U.universe_lights('day')
        wide('life',a,16.21,start=(0,-132,104),end=(8,-125,94))
        isolated_set(life_sets.office,16.21,17.51)
        cam('work', [(16.21,(4.7,232.4,6.85),(-.6,240.2,3.55),28),
                     (17.51,(4.35,232.8,6.65),(-.5,240.1,3.5),28)], fstop=21)
        isolated_set(life_sets.lecture_hall,17.51,21.3)
        cam('faculty', [(17.51,(1.8,485.5,10.7),(0,468,3.35),27),
                        (21.3,(1.15,485.15,10.6),(0,467.6,3.5),27)], fstop=24)
        close(info,'rafa','tomorrow',21.3,23.05,start=(-4.95,-4.4,5.85),
              end=(-4.7,-4.15,5.7),lens=34,fill=420)
        rafa = A.Performance(info['chars']['rafa'])
        rafa.add(21.30,['sit','type'],{'head':(5,0,8)},expr='smile')
        rafa.add(21.62,['sit','gesture'],{'head':(2,0,15)},expr='laugh')
        rafa.add(22.4,['sit','type'],{'head':(7,0,10)},expr='smile')
        rafa.bake(23.05)
        bridge_close(info,U.RING[0],'bridge fracture',23.05,24.65)
        wide('distance',24.65,b,start=(8,-125,94),end=(0,-150,113))
        animate_bridges(info,U.RING,23.06,25.95,building=False)
        events += [(22.1,'click',-22,{}),(23.1,'click',-22,{}),(24.5,'thump',-24,{})]
    elif sid=='S04':
        info=U.build('apart',spread=1.18,lights={k:k=='leo' for k in CAST},
                     actions={k:(['sit','slump'],'sad',{}) for k in CAST})
        U.universe_lights('night')
        hide_debris(info)
        close(info,'leo','alone',a,28.5,start=(-5.6,-5.4,6.0),end=(-6.3,-3.6,5.7),lens=34,fill=620)
        remove_headset(info['chars']['leo'])
        # The old game is no longer running. Keep the practical monitor light, not the football texture.
        screen=bpy.data.objects[info['islands']['leo']['monitor']['screen']]
        screen.data.materials.clear()
        screen.data.materials.append(M.screen(None, strength=0.0, off=True))
        send_message(info, info['chars']['leo'], a)
        events += [(30.82,'blip',-8,{}),(31.14,'whoosh',-18,{'dur':1.05})]
    elif sid=='S05':
        info=U.build('final',spread=1.18,sky='dawn')
        U.universe_lights('dawn');horizon(.65)
        bridge_close(info,U.RING[0],'first pieces connect',a,34.75)
        wide('rebuild',34.75,b,start=(3,-130,95),end=(14,-115,88))
        animate_bridges(info,U.RING,a+.20,b-.08,building=True)
        for k,ch in info['chars'].items():
            act(ch,a,b,'type','grin','gesture','laugh')
        events += [(a+.12+i*.16,'click',-20,{'pitch':.85+(i%4)*.12}) for i in range(24)]
    else:
        info=U.build('final',spread=1.18)
        U.universe_lights('dawn');horizon(.8)
        wide('reconnected',a,37.35,start=(14,-115,88),end=(4,-110,82))
        close(info,'leo','friends',37.35,b,start=(-5.8,-5.2,6.0),end=(-6.5,-3.3,5.6),lens=34)
        for k,ch in info['chars'].items(): act(ch,a,b,'type','grin','laugh_back','laugh')
        events += [(37.35,'blip',-18,{})]
    s.frame_set(s.frame_start)
    return dict(events=events,duration=b-a,subtitles=subs,scene=sid)

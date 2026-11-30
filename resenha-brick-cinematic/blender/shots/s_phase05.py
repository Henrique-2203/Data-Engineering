"""Phase 05 candidate shots S02-S06. Global frame numbers, 30fps, local HIP.
Set RBC_SHOT=S02..S06 before invoking render_shot.py s_phase05.
Initial sparse frames validated on RX 6600. Photography revision needs a second local check.
"""
import os, sys, math, random
import bpy
from mathutils import Vector
from rbc import core, world as W, materials as M, anim as A, bridges as B, textures as T
from rbc.core import collection, set_collection, empty, new_obj
from rbc.bricks import brick_mesh
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'scenes'))
import universe as U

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

def remove_headset(char):
    hs=char.parts.get('headset')
    if hs:
        for o in [hs]+list(hs.children_recursive):
            o.hide_render=True

def hide_debris(info):
    for _,objs,_ in info['bridges'].values():
        for o in objs:
            o.hide_render=True

def act(char,t0,t1,pose,expression,other=None,other_expr=None):
    p=A.Performance(char)
    base=['sit',pose]
    p.add(t0,base,{'head':(-3,0,6)},expr=expression)
    for i,t in enumerate([t0+(t1-t0)*j/8 for j in range(1,8)]):
        odd=i%2
        chosen=other if other and odd else pose
        p.add(t,['sit',chosen],{'head':(-4+6*odd,0,7-12*odd)},
              expr=other_expr if other_expr and odd else expression)
    p.add(t1,base,{'head':(-3,0,6)},expr=expression)
    p.bake(t1)

def rebuild(info,pairs,t0,t1):
    rng=random.Random(18)
    for k,pair in enumerate(pairs):
        _, objs, path=info['bridges'][pair]
        p0=path[0]
        bpy.context.view_layer.update()
        ordered=sorted(objs,key=lambda o:(o.matrix_world.translation-p0).length)
        for j,o in enumerate(ordered):
            q=j/max(1,len(ordered)-1)
            at=t0+(t1-t0-.28)*(k+q)/len(pairs)
            A.snap_in(o,at,dur=.27,drop=-rng.uniform(2,6),spin=30,kind='back',seed=k*10000+j)

def falling(info,t0,t1):
    rng=random.Random(17)
    for _,(_,objs,path) in info['bridges'].items():
        p0,p1=path[0],path[-1]
        for o in objs:
            if rng.random()>.8: continue
            loc=Vector(o.location); rot=o.rotation_euler.copy()
            at=rng.uniform(t0,t1-.75)
            for t,f in A.pose_frames(at,at+.7):
                x=(t-at)/.7
                o.location=loc+Vector((0,0,-16*x*x))
                o.rotation_euler=(rot.x+x*1.5,rot.y-x*.9,rot.z+x*.6)
                o.keyframe_insert('location',frame=f);o.keyframe_insert('rotation_euler',frame=f)
            A._set_constant(o)
            A.key_value(o,'hide_render',[(t0,False),(at+.7,True)],interp='CONSTANT')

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
    W.world_gradient('#0B0D11','#121821','#0E2A1F',1.0,.55)
    W.compositor(bloom=.30,threshold=1.6,vignette=.22)
    events=[]
    if sid=='S02':
        info=U.build('together')
        U.universe_lights('dawn');horizon(.8)
        wide('dawn',a,9.55,start=(0,-110,88),end=(10,-104,85))
        close(info,'tavinho','laugh',9.55,10.80,start=(-5.5,-4.8,5.8),end=(-6.4,-3.2,5.8),lens=34)
        close(info,'rafa','game',10.80,12.55,start=(-5.5,-5.3,6.1),end=(-6.3,-3.8,5.6),lens=34)
        close(info,'biel','conversation',12.55,b,start=(-6.2,-4.1,5.8),end=(-6.3,-3.4,5.6))
        for k,ch in info['chars'].items():
            pose,ex,other,other_ex={
                'leo':('type','grin','laugh_back','laugh'),
                'tavinho':('gesture','laugh','laugh_back','grin'),
                'rafa':('type','focused','cheer','shout'),
                'dudu':('type','focused','gesture','grin'),
                'biel':('gesture','grin','laugh_back','laugh')}[k]
            act(ch,a,b,pose,ex,other,other_ex)
        events += [(9.65,'key',-20,{}),(10.95,'click',-17,{}),(12.65,'blip',-22,{})]
    elif sid=='S03':
        info=U.build('life',spread=1.18,frac=1.,variants={'dudu':'office','biel':'study'},
                     lights={'leo':False,'tavinho':False,'rafa':False},
                     actions={k:(['sit','slump'],'tired',{}) for k in CAST})
        U.universe_lights('day')
        remove_headset(info['chars']['dudu']);remove_headset(info['chars']['biel'])
        wide('life',a,18.05,start=(0,-132,104),end=(8,-125,94))
        close(info,'dudu','work',18.05,18.92,start=(-5.7,-5.1,6.3),end=(-6.2,-4.0,6.0),lens=30)
        close(info,'biel','study',18.92,21.3,start=(-5.7,-5.7,6.8),end=(-6.4,-3.8,5.9),lens=30)
        wide('distance',21.3,b,start=(8,-125,94),end=(0,-150,113))
        act(info['chars']['dudu'],a,b,'type','tired','think','focused')
        act(info['chars']['biel'],a,b,'think','tired','type','focused')
        falling(info,21.55,25.75)
        events += [(22.1,'click',-22,{}),(23.1,'click',-22,{}),(24.5,'thump',-24,{})]
    elif sid=='S04':
        info=U.build('apart',spread=1.18,lights={k:k=='leo' for k in CAST},
                     actions={k:(['sit','slump'],'sad',{}) for k in CAST})
        U.universe_lights('night')
        hide_debris(info)
        close(info,'leo','alone',a,29.8,start=(-5.6,-5.4,6.0),end=(-6.3,-3.6,5.7),lens=34,fill=620)
        remove_headset(info['chars']['leo'])
        # The old game is no longer running. Keep the practical monitor light, not the football texture.
        screen=bpy.data.objects[info['islands']['leo']['monitor']['screen']]
        screen.data.materials.clear()
        screen.data.materials.append(M.screen(None, strength=0.0, off=True))
        act(info['chars']['leo'],a,29.4,'slump','sad')
        # Notification represented by one luminous physical brick, not a fabricated app screenshot.
        set_collection(collection('Signal'))
        root=info['islands']['leo']['root']; bpy.context.view_layer.update()
        p0=root.matrix_world @ Vector((-4.4,1.5,3.8))
        p1=info['pos']['dudu']+Vector((0,0,7))
        o=new_obj('message_brick',brick_mesh(2,2,1),M.glow_plastic('#3DDC97',1.4),tuple(p0))
        A.key_value(o,'hide_render',[(a,True),(29.65,False)],interp='CONSTANT')
        A.key_value(o,'location',[(29.65,tuple(p0)),(30.95,tuple(p0+Vector((0,0,7)))),(32.25,tuple(p1))])
        A.key_value(o,'rotation_euler',[(29.65,(0,0,0)),(32.25,(0,.7,1.5))])
        # Track the physical notification instead of losing it in an extreme wide shot.
        mid=p0+Vector((0,0,7))
        offset=Vector((9,-17,8))
        cam('signal',[(29.8,tuple(p0+offset),tuple(p0),38),
                      (30.95,tuple(mid+offset),tuple(mid),38),
                      (32.25,tuple(p1+offset),tuple(p1),38)],fstop=24)
        events += [(29.65,'blip',-8,{}),(30.95,'whoosh',-18,{'dur':1.2})]
    elif sid=='S05':
        info=U.build('final',spread=1.18,sky='dawn')
        U.universe_lights('dawn');horizon(.65)
        wide('rebuild',a,b,start=(3,-130,95),end=(14,-115,88))
        rebuild(info,U.RING,a+.04,b-.12)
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

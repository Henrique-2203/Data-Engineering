"""Resenha's symbol assembles from studded plastic pieces during the final voiceover."""
import math
import bpy
from mathutils import Vector
from rbc import anim as A, core, logo3d, materials as M, world as W
from rbc.bricks import cylinder_mesh


def clip(poly, axis, bound, sense):
    clipped = []
    for p, q in zip(poly, poly[1:] + poly[:1]):
        a, b = sense * (p[axis]-bound), sense * (q[axis]-bound)
        if a >= 0:
            clipped.append(p)
        if (a > 0 and b < 0) or (a < 0 and b > 0):
            t = a / (a-b)
            clipped.append(tuple(u+(v-u)*t for u,v in zip(p,q)))
    return clipped


def inside(x, z, poly):
    crosses = 0
    for p, q in zip(poly, poly[1:] + poly[:1]):
        if (p[1] > z) != (q[1] > z):
            crosses += x < p[0]+(q[0]-p[0])*(z-p[1])/(q[1]-p[1])
    return crosses % 2


def pieces(name, outline, root, palette, front, back, studs):
    pitch = .66
    step = 1.32
    stud = cylinder_mesh(.222,.222,.14,24,bevel=.032,base=False,axis='Y')
    objects = []
    for row in range(-5,5):
        z0 = row*step
        strip = clip(clip(outline,1,z0+.012,1),1,z0+step-.012,-1)
        for col in range(-5,5):
            x0 = col*1.98 + (row%2)*.99
            shape = clip(clip(strip,0,x0+.012,1),0,x0+1.968,-1)
            area = abs(sum(p[0]*q[1]-q[0]*p[1]
                           for p,q in zip(shape,shape[1:]+shape[:1])))/2
            if area < .016:
                continue
            x = sum(p[0] for p in shape)/len(shape)
            z = sum(p[1] for p in shape)/len(shape)
            mesh = logo3d._prism(name,[(p-x,q-z) for p,q in shape],front,back,.036)
            mat = palette[(row*7+col*3)%len(palette)]
            brick = core.new_obj(name,mesh,mat,(x,0,z),parent=root)
            if studs:
                for i in range(3):
                    for j in range(2):
                        sx = x0+(i+.5)*pitch
                        sz = z0+(j+.5)*pitch
                        if all(inside(sx+dx,sz+dz,outline) for dx,dz in (
                                (.24,0),(-.24,0),(0,.24),(0,-.24))):
                            core.new_obj(name+' stud',stud,mat,(sx-x,front-.058,sz-z),parent=brick)
            objects.append(brick)
    return sorted(objects,key=lambda o: (o.location.z*.83+abs(o.location.x)*.29))





def fly(piece, index, start, duration):
    side = -1 if index%2 else 1
    A.snap_in(piece,start,dur=duration,drop=side*(2.3+.24*(index%5)),
              spin=55,side=(side*4.9,-3-(index%3)),seed=272+index,rate=30)
    for stud in piece.children:
        A.key_value(stud,'hide_render',[(39.69,True),(start,False)],interp='CONSTANT')


def build(profile):
    core.reset_scene()
    scene = W.setup_render(samples=profile['samples'],res=profile['resolution'])
    if scene.cycles.device != 'GPU':
        raise RuntimeError('HIP unavailable for the signature')
    scene.cycles.max_bounces = profile.get('max_bounces',6)
    scene.render.use_persistent_data = True
    scene.render.fps = 30
    scene.frame_start, scene.frame_end = 1192,1410
    W.world_gradient('#071017','#0A1920','#071910',.38,.16)
    W.compositor(bloom=.24,threshold=1.5,vignette=.30)
    core.set_collection(core.collection('Resenha signature'))
    root = core.empty('Assembled Resenha symbol')
    green = [M.plastic(color,.26) for color in ('#49DA97','#43DF9A','#3BD58D','#39D591','#54E2A1')]
    dark = [M.plastic(color,.33) for color in ('#141920','#13181E','#151A20')]
    circle = [(6.0*math.cos(i*math.tau/120),6.0*math.sin(i*math.tau/120)) for i in range(120)]
    tiles = pieces('Green brick',circle,root,green,0,.57,True)
    glyph = pieces('Chat bubble brick',logo3d._bubble_outline(.012),root,dark,-.43,.035,False)
    for i, brick in enumerate(tiles):
        fly(brick,i,39.70 + 2.83*i/max(1,len(tiles)-1),.39)
    for i, brick in enumerate(glyph):
        fly(brick,len(tiles)+i,41.68 + 1.74*i/max(1,len(glyph)-1),.39)
    for i, eye in enumerate(logo3d.GEOM['eyes']):
        r = eye['r']*.012
        mesh = cylinder_mesh(r,r,.27,48,bevel=.048,base=False,axis='Y')
        tile = core.new_obj('Chat eye',mesh,green[0],
                            ((eye['cx']-500)*.012,-.50,(500-eye['cy'])*.012),parent=root)
        fly(tile,70+i,43.67+.23*i,.35)
    target = core.empty('Signature focus',(0,0,0))
    camera = W.camera('Signature',(2,-24,1),(0,0,0),51,fstop=None)
    track = camera.constraints.new('TRACK_TO')
    track.target = target
    track.track_axis = 'TRACK_NEGATIVE_Z'
    track.up_axis = 'UP_Y'
    A.camera_path(camera,target,[(39.7,(2.1,-24,1.7),(0,0,-.1),46),
        (44.3,(0,-21.5,0),(0,0,0),49)])
    core.set_collection(core.collection('Signature lighting'))
    W.area('Green plastic key',(-6,-10,9),(0,0,0),8,3800,'#F7FFF9')
    W.area('Side fill',(7,-5,2),(0,0,0),6,1250,'#9BD8C3')
    W.area('Outline light',(1,3,9),(0,0,0),7,2300,'#69FFE2')
    scene.frame_set(scene.frame_start)
    return dict(events=[],duration=7.3,subtitles=[],scene='S07')

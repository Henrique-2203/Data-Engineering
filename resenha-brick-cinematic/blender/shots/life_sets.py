"""Interior sets for the life montage, built at minifigure scale."""
import math
import os
from PIL import Image, ImageDraw
from rbc import anim as A, characters as C, materials as M, props as P, rooms, world as W
from rbc.bricks import brick, rbox
from rbc import textures as T
from rbc.core import CACHE, collection, empty, set_collection

WOOD = '#AE7851'
BLUE = '#24435B'


def box(name, size, color, loc, root):
    return rbox(name, size, M.plastic(color, .34), loc, parent=root)


def figure(name, cast, loc, angle, t0, t1, poses, gesture, head, outfit=None):
    ch = C.Character(cast, outfit=outfit, name=name)
    ch.place(loc, angle)
    headset = ch.parts.get('headset')
    if headset:
        for obj in headset.children_recursive:
            obj.hide_render = True
    p = A.Performance(ch)
    p.add(t0, poses, expr='focused')
    p.add(t0 + (t1-t0)*.48, poses, gesture)
    p.add(t1, poses, head)
    p.bake(t1)


def office(t0, t1):
    set_collection(collection('Open office'))
    root = empty('office_set', (0, 240, 0))
    box('carpet', (20, 16, .4), BLUE, (0, 0, -.4), root)
    for x in range(-9,10,2):
        for y in range(-7,8,2):
            box('polished floor tile',(1.98,1.98,.09),'#92989A',(x,y,-.085),root)
    # An emissive horizon behind the skyline keeps the window view bright at a low sun angle.
    sky = T.sky(os.path.join(CACHE,'office_horizon.png'),'dawn')
    P.window('city horizon',root,(0,18,-4),sky,w=42,h=21,sky_strength=1.9)
    box('west office wall', (.35,16,8.4), '#C1AC92', (-9.9,0,0), root)
    P.bookcase('west shelving',root,(-8.9,1.2,0),rot_z=90,width=4.5)
    P.plant('west window plant',root,(-6,4.9,0))
    box('office side wall', (.35, 16, 8.2), '#ADC2CB', (10, 0, 0), root)
    box('office ceiling fascia', (20, .48, .9), '#CED9DD', (0, 6, 7.8), root)
    box('office ceiling', (20, 15, .35), '#7C99AC', (0, 0, 8.4), root)
    for y in (2, 5):
        box('ceiling beam', (20, .35, .32), '#B6C6CB', (0, y, 7.9), root)
    for x in (-9, -6, -3, 0, 3, 6, 9):
        box('window mullion', (.18, .35, 8), '#384B58', (x, 6, 0), root)
    for z in (.4, 3.4, 7.8):
        box('window rail', (19, .35, .18), '#384B58', (0, 6, z), root)
    for x, height in ((-9, 5), (-5, 8), (0, 5.8), (5, 7.4), (9, 5.2)):
        box('city building', (3, 2, height), '#839BAE', (x, 11, -2), root)
        for z in range(0, int(height)-2):
            box('city windows', (2.4, .12, .22), '#D5E6ED', (x, 9.94, z), root)
    for x, y, name, cast in ((0, -2, 'Dudu', 'dudu'), (-3.75, 2.9, 'Office colleague A', 'rafa'),
                             (3.6, 2.9, 'Office colleague B', 'tavinho')):
        P.desk(name+' desk', root, (x, y-.5, 0), top='#C6AE8B', w=4.6, d=2.5, h=2.6)
        P.laptop(name+' laptop', root, (x, y+.22, 2.62), rot_z=180,
                 screen_img=rooms._screen_img('office', cast))
        P.office_chair(name+' chair', root, (x, y+1.76, 0), seat_h=1.1)
        P.mug(name+' mug', root, (x+1.64, y-.9, 2.76), col='#D39350')
        P.papers(name+' papers',root,(x-1.5,y-.3,2.61),n=3)
        box('drawer pedestal',(1.1,1.55,2.12),'#99633F',(x+1.45,y-.5,.04),root)
        for height in (.44,1.14,1.84):
            box('drawer pull',(.49,.08,.09),'#D2C9B6',(x+1.45,y-1.31,height),root)
        if name == 'Dudu':
            P.desk_lamp('task lamp',root,(x-1.7,y-.93,2.62),rot_z=45,
                        col='#767C79',power=12)
        else:
            box('desk divider',(4.7,.16,1.5),'#B6AB9F',(x,y-1.53,2.58),root)
            P.plant(name+' succulent',root,(x+1.7,y+.13,2.61),small=True)
        figure(name, cast, (x, 240+y+1.76, 0), 0, t0, t1, ['sit','type'],
               {'shoulder_R':(-59, 8, 0), 'elbow_R':(-31, 0, 0)}, {'head':(8,0,6)}, outfit='office' if cast == 'dudu' else None)
    P.plant('office plant', root, (8, 4, 0))
    P.bookcase('office archive', root, (8.3,4.7,.02), width=3)
    W.area('office windows', (-4, 245.6, 6.3), (0, 238, 2), 3, 5400, '#FFB56F')
    W.area('office fill', (-5, 235, 7), (0, 240, 2), 6, 980, '#DFE9FF')


def lecture_hall(t0, t1):
    set_collection(collection('Lecture hall'))
    root = empty('lecture_set', (0, 470, 0))
    box('lecture floor', (24, 25, .5), WOOD, (0, 0, -.5), root)
    box('lecture back wall', (24, .6, 18), '#A98D74', (0, -10.3, 0), root)
    box('lecture side wall', (.44, 24, 18), '#806D5A', (-11.4, 0, 0), root)
    for x in range(-11,12):
        box('walnut wall slat',(.94,.15,13),'#6D4836' if x%3 else '#79513B',(x,-9.89,0),root)
    box('stage deck',(20,5,.44),'#A67B53',(0,-7.2,-.02),root)
    for x in (-9, -6, 0, 6, 9):
        box('acoustic panel', (1.5, .18, 1.65), '#715748', (x, -9.9, 7.6), root)
    box('chalkboard', (15, .32, 5.2), '#244839', (0, -9.6, 1.6), root)
    for z in (1.5, 6.76):
        box('board frame', (15.4, .55, .19), '#AD845D', (0, -9.6, z), root)
    path=os.path.join(CACHE,'lecture_calculus.png')
    image=Image.new('RGB',(1200,440),'#233833')
    chalk=ImageDraw.Draw(image)
    font=T._font(T.FONT_B,39)
    for x,label in ((80,'f(x) = sin x'),(485,'dy / dx'),(829,'A = b.h / 2')):
        chalk.text((x,46),label,font=font,fill='#E4E3D4')
        chalk.line([(x,142),(x,340),(x+277,340)],fill='#A6BDAA',width=4)
    chalk.line([(80+i,230-56*math.sin(i/40)) for i in range(277)],fill='#E5DBC3',width=5)
    chalk.line([(485+i,320-.0023*i*i) for i in range(277)],fill='#D7DAB9',width=5)
    chalk.line([(840,332),(1050,157),(1090,332),(840,332)],fill='#D0BE93',width=5)
    image.save(path)
    board = P.poster('chalk lesson',root,(0,-9.34,1.78),path,rot_z=180,w=14.6,h=4.92)
    drawing = next(part for part in board.children if part.name.endswith('_img'))
    drawing.location.y = -.085
    nodes = drawing.active_material.node_tree.nodes
    chalk_color = next(n for n in nodes if n.type == 'TEX_IMAGE').outputs['Color']
    chalk_surface = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    drawing.active_material.node_tree.links.new(chalk_color, chalk_surface.inputs['Base Color'])
    box('lecture ceiling',(25,32,.5),'#534637',(0,0,16),root)
    box('other auditorium wall',(.44,30,17),'#806D5A',(11.4,0,0),root)
    for side in (-1,1):
        for y in (-7,-4,-1,2,5,8,11):
            box('side acoustic ribs',(.26,1.9,12),'#79543C',(11.12*side,y,0),root)
    P.desk('professor table',root,(4,-6.95,.44),w=4,d=2,h=2.2)
    P.laptop('lecture laptop',root,(4,-6.95,2.65))
    box('lectern', (1.4, 1.3, 2.8), WOOD, (-2.1, -6.4, 0), root)
    figure('Professor', 'dudu', (0, 463.1, .44), 180, t0, t1, ['stand'],
           {'shoulder_R':(-72, 28, 0), 'elbow_R':(-48, 0, 0), 'head':(-7,0,12)},
           {'shoulder_R':(-34, 12, 0), 'head':(0,0,-16)}, outfit='office')
    for row, (y, z) in enumerate(((0, .35), (4.4, 1.55), (8.8, 2.75))):
        brick('tier', 22, 4, 3, M.plastic(WOOD, .4), (0, y+.45, z-1.2), studs=False, parent=root)
        box('aisle tread',(2.5,4.1,.14),'#71777B',(0,y+.4,z),root)
        for side in (-1,1):
            box('aisle guide lamp',(.29,.48,.10),'#F2BD61',(side*.98,y-.99,z+.14),root)
        for x in (-8, -4, 4, 8):
            lead = row == 1 and x == 4
            name = 'Biel' if lead else f'Student {row} {x}'
            box('seat', (2.1, 1.4, .45), BLUE, (x, y+1, z+.8), root)
            box('seat back', (2.1, .28, 1.8), BLUE, (x, y+1.82, z+.8), root)
            P.desk(name+' writing bench', root, (x, y-1, z), w=3.5, d=1.2, h=2.1, top='#B48665')
            if (row+x//4)%3 == 0:
                P.laptop(name+' screen',root,(x,y-.9,z+2.11),rot_z=180,screen_img=rooms._screen_img('office','biel'))
            else:
                P.notebook(name+' notebook', root, (x, y-1, z+2.11),rot_z=x)
            if x > 0:
                P.mug(name+' cup',root,(x+1.15,y-1,z+2.11),col='#C8B38D')
            cast = 'biel' if lead else ('tavinho','dudu','leo')[(row + x//4)%3]
            figure(name, cast, (x, 471+y, z), 0, t0+.04*(row+1), t1,
                   ['sit','type'], {'head':(15,0,8 if lead else x)}, {'head':(-8,0,0)})
    # The rear workstation anchors the camera's view down the centre aisle.
    P.desk('rear bench',root,(0,10.6,2.75),w=4.3,d=1.45,h=2.15,top='#B99570')
    P.laptop('rear laptop',root,(.44,10.75,4.92),rot_z=180,screen_img=rooms._screen_img('office','biel'))
    P.notebook('rear notes',root,(-1.42,10.55,4.92),rot_z=-7)
    P.office_chair('rear chair',root,(0,12.55,2.75),seat_h=1.05)
    box('rear landing',(7,4,.4),WOOD,(0,12,2.35),root)
    figure('Rear student','biel',(0,482.55,2.75),0,t0,t1,['sit','type'],
           {'head':(14,0,-7)},{'head':(-4,0,2)})
    W.area('lecture key', (0, 464, 11), (0, 473, 2), 11, 6300, '#FFE1B8')
    W.area('lecture skylight', (-5, 477, 13), (0, 468, 2), 12, 5500, '#CDDFFF')

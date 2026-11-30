"""Interior sets for the life montage, built at minifigure scale."""
from rbc import anim as A, characters as C, materials as M, props as P, rooms, world as W
from rbc.bricks import brick, rbox
from rbc.core import collection, empty, set_collection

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
    for x, y, name, cast in ((0, -2, 'Dudu', 'dudu'), (-5, 3, 'Office colleague A', 'rafa'),
                             (5, 3, 'Office colleague B', 'tavinho')):
        P.desk(name+' desk', root, (x, y-.5, 0), top='#C6AE8B', w=4.6, d=2.5, h=2.6)
        P.laptop(name+' laptop', root, (x, y+.22, 2.62), rot_z=180,
                 screen_img=rooms._screen_img('office', cast))
        P.office_chair(name+' chair', root, (x, y+1.76, 0), seat_h=1.1)
        P.mug(name+' mug', root, (x+1.64, y-.9, 2.76), col='#D39350')
        figure(name, cast, (x, 240+y+1.76, 0), 0, t0, t1, ['sit','type'],
               {'shoulder_R':(-59, 8, 0), 'elbow_R':(-31, 0, 0)}, {'head':(8,0,6)}, outfit='office' if cast == 'dudu' else None)
    P.plant('office plant', root, (8, 4, 0))
    W.area('office windows', (1, 246, 9), (0, 240, 2), 10, 3200, '#F5E0BF')
    W.area('office fill', (-5, 235, 7), (0, 240, 2), 7, 1800, '#DAECFF')


def lecture_hall(t0, t1):
    set_collection(collection('Lecture hall'))
    root = empty('lecture_set', (0, 470, 0))
    box('lecture floor', (24, 25, .5), WOOD, (0, 0, -.5), root)
    box('lecture back wall', (24, .6, 18), '#A98D74', (0, -10.3, 0), root)
    box('lecture side wall', (.44, 24, 18), '#806D5A', (-11.4, 0, 0), root)
    for x in (-9, -6, 0, 6, 9):
        box('acoustic panel', (1.5, .18, 1.65), '#715748', (x, -9.9, 7.6), root)
    box('chalkboard', (15, .32, 5.2), '#244839', (0, -9.6, 1.6), root)
    for x, z, width in ((-3, 5.2, 3.5), (-3.6, 4.7, 2.2), (1.7, 4.7, 3.4),
                        (1.2, 4.2, 2.4), (3, 3.55, 2.5)):
        box('chalk notation', (width, .03, .06), '#DBE1C5', (x, -9.41, z), root)
    for z in (1.5, 6.76):
        box('board frame', (15.4, .55, .19), '#AD845D', (0, -9.6, z), root)
    box('lectern', (1.4, 1.3, 2.8), WOOD, (-2.1, -6.4, 0), root)
    figure('Professor', 'dudu', (0, 463.1, 0), 180, t0, t1, ['stand'],
           {'shoulder_R':(-72, 28, 0), 'elbow_R':(-48, 0, 0), 'head':(-7,0,12)},
           {'shoulder_R':(-34, 12, 0), 'head':(0,0,-16)}, outfit='office')
    for row, (y, z) in enumerate(((0, .35), (4.4, 1.55), (8.8, 2.75))):
        brick('tier', 22, 4, 3, M.plastic(WOOD, .4), (0, y+.45, z-1.2), studs=False, parent=root)
        for x in (-8, -4, 4, 8):
            lead = row == 1 and x == 4
            name = 'Biel' if lead else f'Student {row} {x}'
            box('seat', (2.1, 1.4, .45), BLUE, (x, y+1, z+.8), root)
            box('seat back', (2.1, .28, 1.8), BLUE, (x, y+1.82, z+.8), root)
            P.desk(name+' writing bench', root, (x, y-1, z), w=3.5, d=1.2, h=2.1, top='#B48665')
            P.notebook(name+' notebook', root, (x, y-1, z+2.27))
            cast = 'biel' if lead else ('tavinho','dudu','leo')[(row + x//4)%3]
            figure(name, cast, (x, 471+y, z), 0, t0+.04*(row+1), t1,
                   ['sit','type'], {'head':(15,0,8 if lead else x)}, {'head':(-8,0,0)})
    W.area('lecture key', (0, 464, 11), (0, 473, 2), 11, 6300, '#FFE1B8')
    W.area('lecture skylight', (-5, 477, 13), (0, 468, 2), 12, 5500, '#CDDFFF')

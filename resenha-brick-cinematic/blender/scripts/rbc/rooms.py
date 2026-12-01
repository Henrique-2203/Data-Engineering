"""Floating room islands. Each island = studded baseplate, tiled floor, two brick walls (back +Y, left -X),
a stepped brick underside (so it floats in the void), furniture and practical lights.

Island-local coordinates: floor surface z = 0.4, x in [-8, 8], y in [-7, 7].
Desk is against the left wall, so a seated figure faces -X and the camera (front-right) sees the face 3/4.
"""
import bpy, math, random, os
from .core import empty, new_obj, CACHE, set_collection, collection
from . import materials as M, props as P, textures as T
from .bricks import brick_mesh, rbox, PLATE
from .world import area, point

W, D = 16, 14
FLOOR_Z = 0.4

ROOM_STYLES = {
    'leo':     {'wall': ['#2A3242', '#252C3A', '#303A4C'], 'floor': ['#6B4A34', '#5E412E', '#77543B'], 'chair': ('#15171C', '#3DDC97'),
                'rug': '#1F3A33', 'bean': '#3DDC97', 'poster': 'planet', 'case_glow': '#3DDC97'},
    'tavinho': {'wall': ['#4A332F', '#563B35', '#3F2C28'], 'floor': ['#8A6A4A', '#7A5C40', '#94744F'], 'chair': ('#2B1F1C', '#F07A3A'),
                'rug': '#6B3A2A', 'bean': '#F2B134', 'poster': 'arcade', 'case_glow': '#F2B134'},
    'rafa':    {'wall': ['#1F2D4A', '#1A2640', '#253556'], 'floor': ['#3A4252', '#333A48', '#42495A'], 'chair': ('#13285C', '#E6E8EE'),
                'rug': '#13285C', 'bean': '#2F6FE0', 'poster': 'arcade', 'case_glow': '#2F6FE0'},
    'dudu':    {'wall': ['#3A3A40', '#33343A', '#424249'], 'floor': ['#5E4A3A', '#544234', '#685242'], 'chair': ('#1D222B', '#8E2F3C'),
                'rug': '#3A2A2E', 'bean': '#8E2F3C', 'poster': 'planet', 'case_glow': '#C8553D'},
    'biel':    {'wall': ['#3E3A2E', '#36332A', '#464234'], 'floor': ['#8A7356', '#7C674C', '#95805F'], 'chair': ('#3A2F28', '#B5835A'),
                'rug': '#5C6B4A', 'bean': '#B5835A', 'poster': 'planet', 'case_glow': '#E8DCC4'},
}


def _pick(r, pal):
    return pal[0] if r.random() < 0.7 else r.choice(pal[1:])


def _fill_row(x0, x1, start_offset, r):
    """Split [x0,x1] into brick lengths (running bond)."""
    out = []
    x = x0
    first = True
    while x < x1 - 1e-6:
        L = 4
        if first and start_offset:
            L = start_offset
        L = min(L, x1 - x)
        if L >= 3 and r.random() < 0.15:
            L = 3 if L > 3 else L
        out.append((x, int(round(L))))
        x += int(round(L))
        first = False
    return out


def build_island(key, char_style=None, variant='gamer', lights_on=True, sky='night', screen='call',
                 seed=None, loc=(0, 0, 0), rot_z=0, wall_rows=8, underside=True, extra=None):
    st = ROOM_STYLES[char_style or key]
    r = random.Random(seed if seed is not None else hash(key) & 0xffff)
    coll = collection(f'Island_{key}')
    set_collection(coll)
    root = empty(f'{key}_island', loc, (0, 0, rot_z), size=1.0)
    info = {'root': root, 'key': key, 'lights': []}

    # baseplate + floor
    new_obj(f'{key}_base', brick_mesh(W, D, 1), M.plastic('#272C37', 0.38), (0, 0, -PLATE), parent=root)
    for row in range(6):
        y = -6 + row * 2 + 1
        xs = [4, 4, 4, 2] if row % 2 == 0 else [2, 4, 4, 4]
        x = -7
        for L in xs:
            new_obj(f'{key}_tile{row}_{x}', brick_mesh(L, 2, 1, studs=False), M.plastic(_pick(r, st['floor']), 0.32),
                    (x + L / 2, y, 0), parent=root)
            x += L

    # walls: back wall (y in [6,7]) with window gap; left wall (x in [-8,-7])
    win = (-3, 1, 3, 6) if wall_rows >= 7 else None   # x0,x1,row0,row1
    for row in range(wall_rows):
        z = row * 1.2
        off = 2 if row % 2 else 0
        intervals = [(-8, 8)]
        if win and win[2] <= row <= win[3]:
            intervals = [(-8, win[0]), (win[1], 8)]
        for (a, b) in intervals:
            for (x, L) in _fill_row(a, b, off if a == -8 else 0, r):
                new_obj(f'{key}_wb{row}_{x}', brick_mesh(L, 1, 3), M.plastic(_pick(r, st['wall']), 0.36), (x + L / 2, 6.5, z), parent=root)
        if win and row == win[2] - 1:
            pass
        for (y, L) in _fill_row(-7, 6, 0 if row % 2 else 2, r):
            o = new_obj(f'{key}_wl{row}_{y}', brick_mesh(L, 1, 3), M.plastic(_pick(r, st['wall']), 0.36), (-7.5, y + L / 2, z), (0, 0, 90), parent=root)
    if win:
        sky_img = T.sky(os.path.join(CACHE, f'sky_{sky}.png'), sky)
        P.window(f'{key}_win', root, ((win[0] + win[1]) / 2, 6.5, win[2] * 1.2), sky_img, w=win[1] - win[0], h=(win[3] - win[2] + 1) * 1.2,
                 sky_strength={'night': 1.2, 'dawn': 3.0, 'day': 2.5, 'dusk': 1.0}[sky])
        skycol = {'night': '#30437A', 'dawn': '#FFB37A', 'day': '#CFE3FF', 'dusk': '#6A5A8A'}[sky]
        info['lights'].append(area(f'{key}_skyL', (-1, 9.5, 6.0), (-1, 0, 1.5), 4.0, {'night': 120, 'dawn': 700, 'day': 500, 'dusk': 100}[sky], skycol))
        info['lights'][-1].parent = root

    # floating underside: stepped dark layers built from bricks
    if underside:
        dark = ['#3A4150', '#454D5E', '#343A48', '#4E5668']
        layers = [(14, 12), (12, 10), (10, 8), (7, 6), (4, 4), (2, 2)]
        z = -PLATE
        for li, (lw, ld) in enumerate(layers):
            z -= 1.2
            xs = _fill_row(-lw / 2, lw / 2, 2 if li % 2 else 0, r)
            for yy in range(int(ld // 2)):
                for (x, L) in xs:
                    new_obj(f'{key}_u{li}_{yy}_{x}', brick_mesh(L, 2, 3), M.plastic(_pick(r, dark), 0.45),
                            (x + L / 2 + r.uniform(-0.0, 0.0), -ld / 2 + yy * 2 + 1, z), parent=root)

    _furnish(key, root, st, variant, lights_on, screen, r, info, extra or {})
    return info


def _screen_img(kind, key):
    from .core import BRAND
    path = os.path.join(CACHE, f'screen_{kind}.png')
    if os.path.exists(path):
        return path
    if kind == 'call':
        from PIL import Image
        import sys
        sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', '..', 'src', 'utils'))
        from logo import official_or_reconstruction
        lg = official_or_reconstruction(256)
        members = [('Léo', '#3DDC97'), ('Tavinho', '#F07A3A'), ('Rafa', '#2F6FE0'), ('Dudu', '#8E2F3C'), ('Biel', '#B5835A')]
        return T.resenha_call_ui(path, members, speaking=(0, 2), share=True, logo=lg)
    if kind == 'game':
        return T.game_screen(path)
    if kind == 'office':
        return T.office_screen(path)
    return None


def _furnish(key, root, st, variant, lights_on, screen, r, info, extra):
    z = FLOOR_Z
    on = lights_on and screen != 'off'
    if variant in ('gamer', 'gamer_off'):
        P.desk(f'{key}_desk', root, (-5.5, 1.5, z), 90, top='#1B1E24')
        img = _screen_img(screen, key) if on else None
        mon = P.monitor(f'{key}_mon', root, (-6.6, 1.5, z + 2.6), -90 + 180, img, on=on)
        info['monitor'] = mon
        P.keyboard(f'{key}_kb', root, (-4.55, 1.5, z + 2.6 + 0.02), 90)
        P.mouse(f'{key}_ms', root, (-4.6, 3.3, z + 2.6 + 0.02))
        P.pc_tower(f'{key}_pc', root, (-5.6, -4.1, z), 90, glow=st['case_glow'], on=on)
        P.desk_lamp(f'{key}_lamp', root, (-6.3, 4.4, z + 2.6), -90, light=lights_on, power=60)
        if key != 'leo':     # Léo's desk is the tidy one
            P.soda(f'{key}_soda', root, (-5.0, 5.0, z + 2.6), r.choice(['#C8553D', '#2F6FE0', '#F2B134']))
        P.controller(f'{key}_pad', root, (-5.9, 3.3, z + 2.6 + 0.02) if key == 'leo' else (-4.8, -1.3, z + 2.6 + 0.02), 90 if key == 'leo' else 70)
        info['chair'] = P.chair(f'{key}_chair', root, (-2.9, 1.5, z), -90, *st['chair'])
        if key not in ('rafa', 'dudu'):
            pimg = T.poster_circuit(os.path.join(CACHE, 'poster_circuit.png')) if key == 'leo' else T.poster(os.path.join(CACHE, f'poster_{st["poster"]}.png'), st['poster'])
            P.poster(f'{key}_poster', root, (-7.0, -2.5, 4.6), pimg, 90, 1.9, 2.6)
    elif variant == 'office':
        P.desk(f'{key}_desk', root, (-5.5, 1.5, z), 90, top='#E6E8EE', legs='#9AA1AE')
        P.laptop(f'{key}_lap', root, (-5.6, 1.5, z + 2.62), 90, screen_img=_screen_img('office', key), on=lights_on)
        P.papers(f'{key}_pap', root, (-5.3, -1.0, z + 2.62))
        P.papers(f'{key}_pap2', root, (-5.6, 4.2, z + 2.62), 8, 7)
        P.mug(f'{key}_mug', root, (-4.6, 3.2, z + 2.62), '#E6E8EE')
        P.plant(f'{key}_pl', root, (-6.2, -2.0, z + 2.62), small=True, pot='#E6E8EE')
        P.desk_lamp(f'{key}_lamp', root, (-6.3, 4.6, z + 2.62), -90, col='#2B2F37', light=lights_on, power=10, hexl='#F4F6FA')
        info['chair'] = P.office_chair(f'{key}_chair', root, (-2.9, 1.5, z), -90)
        cal = _calendar_img()
        P.calendar(f'{key}_cal', root, (-7.0, -2.5, 4.8), 90, cal)
        P.pc_tower(f'{key}_pc', root, (-5.6, -4.1, z), 90, glow=st['case_glow'], on=False)
    elif variant == 'study':
        P.desk(f'{key}_desk', root, (-5.5, 1.5, z), 90, top='#8A6A4A', legs='#5E412E')
        P.book_stack(f'{key}_bs1', root, (-6.0, 4.0, z + 2.62), 5, 3)
        P.book_stack(f'{key}_bs2', root, (-6.1, -1.6, z + 2.62), 3, 9, open_top=False)
        P.notebook(f'{key}_nb', root, (-5.0, 1.2, z + 2.62), 90)
        P.laptop(f'{key}_lap', root, (-6.0, 1.3, z + 2.62), 90, col='#2B2F37', screen_img=_screen_img('office', key), on=lights_on)
        P.mug(f'{key}_mug', root, (-4.6, 3.4, z + 2.62), '#F2B134')
        P.desk_lamp(f'{key}_lamp', root, (-6.3, 4.6, z + 2.62), -90, col='#F2B134', light=lights_on, power=14)
        info['chair'] = P.chair(f'{key}_chair', root, (-2.9, 1.5, z), -90, *st['chair'])
        P.pc_tower(f'{key}_pc', root, (-5.6, -4.1, z), 90, glow=st['case_glow'], on=False)
        P.book_stack(f'{key}_bs3', root, (3.5, -3.0, z), 6, 12)
        P.poster(f'{key}_poster', root, (-7.0, -2.5, 4.6), T.poster(os.path.join(CACHE, f'poster_{st["poster"]}.png'), st['poster']), 90, 1.9, 2.6)
    # shared decor (shelf contents and floor pieces depend on who lives here)
    shelf_items = {'leo': ('books', 'plant'), 'rafa': ('books',), 'tavinho': ('books', 'plant'),
                   'dudu': ('books',), 'biel': ('books', 'plant')}.get(key, ('books', 'trophy', 'plant'))
    P.bookshelf_wall(f'{key}_shelf', root, (3.6, 6.0, 5.6), 0, 6, seed=r.randint(0, 99), items=shelf_items)
    info['clock'] = P.wall_clock(f'{key}_clock', root, (4.6, 6.0, 8.4), 0, hour=extra.get('hour', 2.6))
    P.rug(f'{key}_rug', root, (1.5, -0.5, z), st['rug'])
    if key not in ('biel', 'dudu', 'leo'):
        P.beanbag(f'{key}_bean', root, (5.6, 3.8, z), st['bean'])
    _personality(key, root, variant, lights_on, r, info)
    # practical/monitor light: cool light from the screen onto the seated figure
    if on:
        L = area(f'{key}_monL', (0, 0, 0), (1, 0, 0), 2.6, 160, '#CFEFE2' if screen == 'call' else '#D8E6FF', size_y=1.6)
        L.parent = root; L.location = (-6.0, 1.5, 4.2)
        L.rotation_euler = (0, math.radians(-90), 0)
        info['lights'].append(L)


def _personality(key, root, variant, lights_on, r, info):
    """Each room tells who its owner is (Phase 04 brief): few objects, chosen for narrative."""
    z = FLOOR_Z
    led = lights_on
    if key == 'leo':      # organised black + green setup, close to the Resenha identity
        wood = M.plastic('#77492E', .35)
        rbox('leo_bed_frame', (3.5,5.8,.6), wood, (4.55,2.5,z+.38), parent=root)
        rbox('leo_bed_headboard', (3.65,.35,2.1), wood, (4.55,5.33,z), parent=root)
        rbox('leo_mattress', (3.4,5.5,.53), M.plastic('#E4D9BD',.54), (4.55,2.47,z+.96), parent=root)
        rbox('leo_quilt', (3.5,3.9,.24), M.plastic('#26394A',.53), (4.55,1.58,z+1.47), parent=root)
        rbox('leo_pillow', (2.55,.96,.31), M.plastic('#F3E8D4',.48), (4.55,4.54,z+1.49), bevel=.14, parent=root)
        rbox('leo_nightstand', (1.35,1.38,1.55), wood, (1.9,4.65,z), parent=root)
        P.desk_lamp('leo_reading_lamp', root, (2.1,4.7,z+1.55), rot_z=155, col='#C09A6F',light=led,power=48)
        P.pennants('leo_pennants', root, (-.4,5.85,9), 7.4)
        P.mug('leo_mug',root,(-5.25,3.65,z+2.63))
        P.notebook('leo_notes',root,(-5.15,-1.55,z+2.62),rot_z=12)
        if led:
            P.led_strip(f'{key}_led_shelf', root, (3.6, 5.85, 5.5), 5.6, col='#3DDC97', strength=2.2)
            P.led_strip(f'{key}_led_desk', root, (-6.9, 1.5, z + 2.55), 7.6, col='#3DDC97', strength=1.6, axis='Y')
        P.headset_stand(f'{key}_hsstand', root, (-4.45, -0.25, z + 2.6))
    elif key == 'tavinho':   # fun, colourful, a bit messy
        P.pizza_box(f'{key}_pizza', root, (3.2, -3.6, z), 18)
        P.clothes(f'{key}_shirt', root, (5.0, 0.6, z), '#2F6FE0', 25)
        P.clothes(f'{key}_sock', root, (-0.4, -4.6, z), '#F2C230', -40)
        P.rubber_duck(f'{key}_duck', root, (-6.2, -0.6, z + 2.6), 70)
        P.pennants(f'{key}_flags', root, (1.0, 5.95, 8.9), 12.0)
        P.lava_lamp(f'{key}_lava', root, (-6.3, -2.6, z + 2.6))
        P.soda(f'{key}_soda2', root, (-4.7, -2.4, z + 2.6), '#F2B134')
    elif key == 'rafa':      # trophies, sport, competitive setup, discreet blue light
        for i, (x, sc) in enumerate([(1.4, 1.0), (2.2, 1.35), (3.0, 0.85)]):
            P.trophy(f'{key}_tro{i}', root, (x + 3.0, 5.0, 5.6 + 0.4), sc, col=['#E7B84A', '#C9CED8', '#E7B84A'][i])
        P.framed_print(f'{key}_jersey', root, (-7.0, -2.5, 4.4), T.jersey_frame_img(os.path.join(CACHE, 'jersey_frame.png')), 90, 2.2, 1.85)
        P.football(f'{key}_ball', root, (2.8, -3.4, z))
        if variant == 'gamer':   # second, smaller screen: the competitive setup
            P.monitor(f'{key}_mon2', root, (-6.3, -1.9, z + 2.6), 120, _screen_img('game', key) if led else None, on=led, w=3.0, h=1.9)
        if led:
            P.led_strip(f'{key}_led_desk', root, (-6.9, 1.5, z + 2.55), 7.6, col='#2F6FE0', strength=1.6, axis='Y')
            P.led_strip(f'{key}_led_shelf', root, (3.6, 5.85, 5.5), 5.6, col='#2F6FE0', strength=1.4)
    elif key == 'dudu':      # coffee, documents, the work routine creeping in
        P.mug(f'{key}_mug1', root, (-4.6, 3.6, z + 2.62), '#E6E8EE')
        P.mug(f'{key}_mug2', root, (-6.2, -2.4, z + 2.62), '#8E2F3C')
        if variant != 'office':
            P.papers(f'{key}_docs', root, (-6.0, -0.9, z + 2.62), 6, 3)
        P.file_boxes(f'{key}_files', root, (4.2, 4.7, z), 3)
        P.briefcase(f'{key}_brief', root, (-1.6, 3.8, z), 15)
        P.whiteboard(f'{key}_wb', root, (-7.0, -2.2, 4.6), T.whiteboard_img(os.path.join(CACHE, 'whiteboard.png')), 90)
        P.coffee_maker(f'{key}_coffee', root, (6.2, 4.6, z + 0.0))
    elif key == 'biel':      # books, backpack, notebooks: university
        P.bookcase(f'{key}_bookcase', root, (4.9, 5.3, z), 0, seed=4)
        P.backpack_prop(f'{key}_bag', root, (1.0, 3.9, z), -20)
        P.book_stack(f'{key}_floorbooks', root, (5.4, -2.6, z), 4, 21)
        P.sticky_notes(f'{key}_notes', root, (-6.95, -2.5, 7.6), 90)
        if variant != 'study':
            P.notebook(f'{key}_nb', root, (-5.0, -1.0, z + 2.62), 90)


def _calendar_img():
    from PIL import Image, ImageDraw, ImageFont
    p = os.path.join(CACHE, 'calendar.png')
    if os.path.exists(p):
        return p
    img = Image.new('RGB', (500, 560), (244, 246, 250)); d = ImageDraw.Draw(img)
    d.rectangle([0, 0, 500, 110], fill=(200, 85, 61))
    f = ImageFont.truetype(T.FONT_EB, 54); d.text((250, 56), 'MARÇO', font=f, anchor='mm', fill=(255, 255, 255))
    fs = ImageFont.truetype(T.FONT_SB, 30)
    for i in range(31):
        x, y = 40 + (i % 7) * 66, 150 + (i // 7) * 78
        d.text((x, y), str(i + 1), font=fs, fill=(60, 66, 78))
        if i < 17:
            d.line([(x - 12, y - 6), (x + 34, y + 36)], fill=(200, 85, 61), width=5)
    img.save(p); return p

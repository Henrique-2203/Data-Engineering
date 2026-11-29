"""Concept 06 — all five rooms reconnected; green bricks converge to the centre and form the Resenha BR symbol
(3D, extruded from the measured geometry). End-card typography on top (S06)."""
from universe import *
import overlay
from rbc import logo3d

a = args('concept_06_composicao_final')
start(a, bloom=0.45)
u = build('final', sky='dawn',
          actions={'leo': (['sit', 'cheer'], 'laugh', {}), 'tavinho': (['sit', 'gesture'], 'laugh', {}),
                   'rafa': (['sit', 'cheer'], 'shout', {}), 'dudu': (['sit', 'cheer'], 'grin', {}),
                   'biel': (['sit', 'laugh_back'], 'laugh', {})})
LC = CENTER + Vector((0, 8, 27))
set_collection(collection('Logo'))
logo = logo3d.build('logo3d', size=21.0, depth=2.4, loc=tuple(LC))
logo.rotation_euler = (math.radians(14), 0, 0)
W.point('logoL', tuple(LC + Vector((0, -6, 0))), 3000, '#3DDC97', 2.0)
# converging bricks: spiral paths from every bridge into the symbol
r = random.Random(11)
for i in range(140):
    t = r.random() ** 0.7
    ang = r.uniform(0, 2 * math.pi)
    # bricks stay outside the disc (radius 10.5) and slightly behind its face: the symbol is never covered
    rad = 12.5 + (1 - t) * 26
    p = LC + Vector((math.cos(ang) * rad, 3.5 + r.uniform(0, 4), math.sin(ang) * rad * 0.55 - (1 - t) * 6))
    mat = M.glow_plastic('#3DDC97', 2.5 + 4 * t, name=f'conv{int(t * 4)}') if r.random() < 0.35 else M.plastic(r.choice(['#3DDC97', '#34C686', '#48E2A0']), 0.26)
    new_obj(f'conv{i}', brick_mesh(r.choice([1, 2, 2, 4]), r.choice([1, 2]), r.choice([1, 3])), mat, tuple(p),
            (r.uniform(0, 360), r.uniform(0, 360), r.uniform(0, 360)))
dawn_glow(0.8, sun=False)
universe_lights('dawn')
CAM = Vector((0, -78, 30))
W.camera(loc=tuple(CAM), target=(0, 4, 2.0), lens=27, fstop=16, focus=(CAM - LC).length)
bpy.context.scene.view_settings.exposure = 0.8
void_bricks(120, center=tuple(CENTER), spread=(110, 120, 80), min_dist=48, seed=61)
W.dust(200, ((-45, 45), (-40, 50), (-30, 50)), strength=1.0, size=0.06)


def endcard(img):
    C = overlay.COL
    overlay.text_block(img, [[('Sua tropa. ', C['text_primary']), ('Seu lugar.', C['text_primary'])], [('Suas histórias.', C['green_primary'])]], 1250, size=58, font=overlay.F_XB)
    overlay.text_block(img, ['Manda pra tropa.'], 1405, size=40, font=overlay.F_SB, color=C['text_primary'])
    overlay.text_block(img, ['resenha-br.com.br'], 1462, size=32, font=overlay.F_MD, color=C['text_secondary'])
    return img


finish(a, post=lambda raw, out: overlay.compose(raw, out, None, extra=endcard))

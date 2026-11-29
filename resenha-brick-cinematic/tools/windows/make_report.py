"""Summarise a local test run into RELATORIO_LOCAL.md (run with Blender's Python or any Python 3).
   python tools/windows/make_report.py <run_dir>"""
import json, os, sys, statistics
run = sys.argv[1]
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
CLOUD_CPU_FINAL = {'43': 77.75, '187': 111.47}     # Phase 04, 4 vCPU Xeon, 64 spp, 1080x1920 (render only)
CLOUD_CPU_PREVIEW_AVG = 6.39                       # Phase 04, 540x960 15 fps, 16 spp
FILM_FRAMES = 1410                                 # ~47 s at 30 fps


def timings(d):
    p = os.path.join(run, d, 'timings.json')
    return json.load(open(p)) if os.path.exists(p) else {}


L = ['# Teste local (Windows + Blender + HIP)', '']
probe = os.path.join(run, 'gpu_probe.json')
if os.path.exists(probe):
    g = json.load(open(probe))
    L += [f"- Blender: {g.get('blender')} · SO: {g.get('os')}", f"- Dispositivos HIP: {g['types'].get('HIP')}", '']
L += ['## Amostra de animação (t = 3,4–5,4 s: headset + salto para a cadeira)', '', '| Versão | Perfil | Quadros | s/quadro (média) | Total |', '|---|---|---|---|---|']
for d, label in (('atual_15fps', 'Atual (timeline 15 fps)'), ('hibrido_30fps', 'Híbrida (30 fps, personagens on twos)')):
    t = timings(d)
    if t:
        v = list(t.values())
        L.append(f'| {label} | {d} | {len(v)} | {statistics.mean(v):.2f} | {sum(v) / 60:.1f} min |')
L += ['', 'Vídeos: `atual_15fps.mp4`, `hibrido_30fps.mp4` e `comparacao_lado_a_lado.mp4` (esquerda: atual, com quadros duplicados para 30 fps, sem interpolação; direita: híbrida).', '']
tf = timings('final_frames')
if tf:
    L += ['## Quadros FINAL (1080×1920, 64 amostras) — GPU local vs CPU na nuvem', '', '| Quadro | Local (s) | Nuvem CPU (s) | Aceleração |', '|---|---|---|---|']
    sp = []
    for k, v in sorted(tf.items(), key=lambda x: int(x[0])):
        c = CLOUD_CPU_FINAL.get(k)
        if c:
            sp.append(c / v)
        L.append(f"| {k} | {v:.1f} | {c if c else '—'} | {f'{c / v:.1f}×' if c else '—'} |")
    avg = statistics.mean(tf.values())
    L += ['', f'**Estimativa do filme completo** ({FILM_FRAMES} quadros, mesma qualidade): {avg * FILM_FRAMES / 3600:.1f} h '
              f'(média {avg:.1f} s/quadro nos dois quadros medidos; planos abertos costumam ser ~2× mais rápidos, então este é um limite superior).', '']
bp = os.path.join(run, 'bench.jsonl')
if os.path.exists(bp):
    L += ['## Benchmark (concept_01_quarto, 540×960)', '', '| Dispositivo | Teste | s/quadro | PSNR vs ref. (dB) |', '|---|---|---|---|']
    for line in open(bp):
        r = json.loads(line)
        L.append(f"| {r.get('device')} ({r.get('engine_device')}) | {r['test']} | {r['sec_per_frame']} | {r['psnr_vs_ref']} |")
open(os.path.join(run, 'RELATORIO_LOCAL.md'), 'w', encoding='utf-8').write('\n'.join(L) + '\n')
print('REPORT', os.path.join(run, 'RELATORIO_LOCAL.md'))

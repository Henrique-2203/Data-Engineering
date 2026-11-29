# Resenha BR — *Construindo Memórias* (campanha "A call nunca acabou")

Filme publicitário 3D em estética de brinquedos de montar, para Instagram Reels (1080×1920). Projeto independente: não modifica o repositório da plataforma Resenha BR.

**Estado: Fases 01–04 aprovadas; ajustes pós-Fase 04 (técnica híbrida 30 fps / on twos, look, QC de interpenetração) em código. Fase 05 não iniciada. Render na nuvem suspenso. → Leia primeiro `docs/HANDOFF.md`.**

**Teste local no Windows + RX 6600:** `tools\windows\RUN_LOCAL_TEST.bat` (ver `docs/07_render_windows_rx6600.md`).

## Estrutura

```
resenha-brick-cinematic/
  assets/
    brand/        logo_geometry.json (geometria medida do símbolo), reconstrução SVG/PNG
    audio/        narration_original.mp3 (ElevenLabs, sem alterações)
    references/   captura do logotipo recebida
    textures/generated/   rostos, estampas, telas e pôsteres gerados (cache, recriável)
  blender/
    characters/cast.json  elenco reutilizável (roupas, cabelos, rostos, acessórios)
    scripts/rbc/          biblioteca: core, materials, bricks, characters, props, rooms, bridges, logo3d, textures, world
    scenes/               common.py, universe.py, overlay.py, concept_0X_*.py, lineup.py
    render_concepts.sh    renderiza os 6 frames + o lineup
  src/
    config/   brand.json · narration.json · timeline.json · render.json   (fontes únicas de verdade)
    utils/    logo.py (render e validação do símbolo)
  renders/concepts/       frames conceituais em PNG (Fase 03)
  docs/                   análise técnica, identidade, narração/timeline, pendências
```

## Instalação (Linux, sem GPU)

```bash
python3 -m venv /opt/bpyenv
/opt/bpyenv/bin/pip install bpy==5.3.0 pillow numpy      # Blender como módulo Python (Cycles incluso)
sudo apt-get install -y ffmpeg                           # encoder (as fontes Inter já estão em assets/fonts)
```

Também roda num Blender ≥ 5.0 instalado: `blender -b --python blender/scenes/concept_01_quarto.py -- --pct 50`.

## Renderizar

```bash
# um frame (rápido, para iterar): 30% da resolução, 16 amostras
/opt/bpyenv/bin/python blender/scenes/concept_02_conectados.py --pct 30 --samples 16 --out /tmp/teste.png
# todos os frames conceituais em resolução final
blender/render_concepts.sh 128
# símbolo: regenera SVG/PNG e o relatório de validação contra a referência
/opt/bpyenv/bin/python src/utils/logo.py
```

Flags das cenas: `--out`, `--pct`, `--samples`, `--save-blend` (salva o `.blend` em `blender/scenes/`, para abrir no Blender).

## Reutilizar em novos episódios

```python
from rbc.characters import Character
leo = Character('leo', outfit='hoodie')
leo.place((0, 0, 0.4), -90).pose('sit', 'type', extra={'head': (0, 0, 20)}).expr('laugh')
leo.key(frame=12)            # keyframe constante = stop-motion
```

- Novo figurino ou personagem: edite `blender/characters/cast.json`.
- Novo quarto: `rooms.build_island(key, variant='gamer'|'office'|'study', ...)`.
- Universo inteiro em qualquer estado: `universe.build('together'|'life'|'apart'|'rebuild'|'final')`.

## Documentos

- `docs/01_analise_tecnica.md`: ambiente, escolha de arquitetura, custo de render
- `docs/02_identidade_e_direcao_de_arte.md`: cores, tipografia, logotipo, materiais, elenco
- `docs/03_narracao_e_timeline.md`: timestamps medidos e mapa de cenas
- `docs/04_frames_conceituais.md`: o que cada frame mostra
- `docs/05_pendencias_e_limitacoes.md`: o que falta e o que precisa de decisão

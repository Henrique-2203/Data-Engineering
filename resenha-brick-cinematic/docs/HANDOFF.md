# HANDOFF — como retomar o projeto (leia primeiro)

**Branch:** `ccr-a55d586d-os1bez` (nunca fazer merge na `main` sem autorização explícita).
**Estado:** Fases 01–04 concluídas e aprovadas. Ajustes pós-Fase 04 implementados em código. **Fase 05 NÃO iniciada** (aguarda o teste local do cliente). Última atualização: 29/11/2026.

## 1. Próximo passo imediato (cliente, no Windows)

1. `git clone` do repositório e `git checkout ccr-a55d586d-os1bez`
2. Instalar o Blender ≥ 5.0 e o driver AMD Adrenalin atualizado (RX 6600 / HIP)
3. Rodar `tools\windows\RUN_LOCAL_TEST.bat` (detalhes: `docs/07_render_windows_rx6600.md`)
4. Mandar para a próxima sessão o `RELATORIO_LOCAL.md` e os MP4 de `renders/local_tests/<data>/`

Com isso, a próxima sessão decide: amostras finais (por tipo de plano), estratégia de render (GPU local × nuvem) e validação visual dos ajustes de look.

## 2. Decisões aprovadas pelo cliente (não reabrir)

| Tema | Decisão |
|---|---|
| Elenco | Léo (protagonista, moletom #3DDC97), Tavinho (engraçado), Rafa (competitivo), Dudu (trabalhador), Biel (universitário). Nomes, visuais e expressões **aprovados** (`blender/characters/cast.json`) |
| Estética | Brinquedos de montar, plástico ABS, sem nenhuma marca LEGO; tons de pele variados |
| Identidade | Tokens oficiais #3DDC97 / #0B0D11 / #272C37 / #E6E8EE (`src/config/brand.json`); verde usado de forma simbólica |
| Logotipo | Reconstrução medida (99,88 %) **provisória**; trocar pelo arquivo oficial (`assets/brand/logo_official.png|svg`) antes do render final |
| Interface do app | Tela de chamada **provisória**; trocar por capturas reais antes do render final; plano dedicado à interface (participantes em canal de voz, indicadores de fala, compartilhamento de tela) na Fase 05; não inventar funções |
| Assinatura final | Símbolo oficial + nome escrito "Resenha BR" + "Sua tropa. Seu lugar. Suas histórias." + "Manda pra tropa." + resenha-br.com.br |
| Narração | Arquivo original sem alteração, entrando em 1,0 s de filme (`src/config/narration.json`) |
| Timeline | ~47 s; reconstrução das pontes começa em "bora uma resenha?" |
| FPS | **30 FPS** finais |
| Técnica de animação | **Híbrida stop-motion** (ver §3) |
| Áudio | Efeitos originais sintetizados (`src/utils/sfx.py`); trilha musical ainda não definida (precisa ser original/licenciada) |
| Legendas | Inter Bold, palavras-chave em verde, áreas seguras do Reels (`blender/scenes/overlay.py`) |
| Quartos | Cada quarto mantém sua personalidade (`rbc/rooms.py::_personality`) — preservar |
| Render na nuvem | **Suspenso** pelo cliente (limite semanal). Não renderizar na nuvem sem nova autorização |

## 3. Técnica híbrida (decisão técnica central)

- Timeline e exportação **sempre em 30 fps reais**.
- Câmera, luzes e efeitos (onda, brilhos, foco) com chaves Bezier, avaliados a cada quadro (30/s).
- Personagens e peças por padrão em **15 poses/s ("on twos")**: cada pose dura exatamente 2 quadros, com intermediárias calculadas com *easing*/antecipação/overshoot (`rbc/anim.py`).
- **30 poses/s ("on ones") permitido por trecho** quando a arte pedir: `Performance.add(..., rate=30)`, `snap_in(..., rate=30)`, `pose_frames(..., rate=30)`. Hoje usado na queda/quique da primeira peça (S01).
- **Proibido:** interpolação artificial de vídeo (minterpolate, RIFE, etc.). Duplicar quadros só é permitido para comparar material antigo de 15 fps.
- Perfis (`src/config/render.json`): `preview` (legado 15 fps, só para comparação), `hybrid_test` (30 fps, 540×960, 16 amostras), `final` (30 fps, 1080×1920, 64 amostras — amostras finais a decidir após o teste local).

## 4. Ajustes artísticos registrados (pós-Fase 04)

| Pedido | O que foi feito | Validado? |
|---|---|---|
| Reduzir moderadamente o desfoque | `render.json > look.dof_scale = 1.4` (todos os f-numbers ×1,4 ≈ 1 stop a mais de profundidade), aplicado por `world.dof_k()` em todas as câmeras novas e na S01 | ❌ precisa de render (teste local) |
| Melhorar visibilidade no celular | `look.exposure = +0.3 EV` global (`world.setup_render`). Os frames conceituais antigos mantêm suas exposições próprias | ❌ precisa de render |
| Aproveitar o espaço vertical | **Diretriz para a Fase 05** (§6) — não alterado ainda para não mexer em enquadramentos aprovados sem ver o resultado | — |
| Refinar interpenetrações | Ferramenta automática `blender/qc/check_intersections.py` (sem render). S01: de 152 penetrações (amostragem a cada 3 quadros) para **46 em 22 de 210 quadros** (todos os quadros): teclado, mesa, controle, salto e encosto corrigidos. Restam contatos mínimos (mão segurando o suporte do headset, antebraço apoiado no teclado, 2–4 quadros do tronco no encosto ao pousar) | ✅ geometria / ❌ visual |
| Preservar a identidade dos quartos | Mantido; a cadeira foi recuada 0,3 em todos os quartos (folga do encosto) e o controle do Léo saiu da frente do suporte | ✅ geometria |

## 5. Mapa do código

```
src/config/       brand.json · narration.json · timeline.json (técnica) · render.json (perfis, look)
src/utils/        logo.py · sfx.py (efeitos) · assemble.py (legendas + mix + MP4; aceita trechos)
blender/scripts/rbc/   core · materials · bricks · characters · props · rooms · bridges · logo3d
                       textures · world (render/câmera/luz/GPU) · anim (técnica híbrida) · fonts
blender/shots/    s01_opening.py  (única cena animada até agora)
blender/scenes/   frames conceituais da Fase 03, universe.py, overlay.py, rooms_sheet.py
blender/render_shot.py   render por sequência com retomada
blender/bench/benchmark.py   benchmarks (CPU/GPU)
blender/qc/check_intersections.py   QC de interpenetração
tools/windows/    RUN_LOCAL_TEST.bat · run_local_test.ps1 · probe_gpu.py · make_report.py
assets/fonts/     Inter (OFL) — portável Linux/Windows
docs/             01–07 + este HANDOFF
```

Comandos úteis (Linux, ou troque `/opt/bpyenv/bin/python X.py` por `blender -b --python X.py --` no Windows):
```
python blender/render_shot.py s01_opening --profile hybrid_test --frames 103-163
python src/utils/assemble.py renders/hybrid_test/s01_opening
python blender/qc/check_intersections.py s01_opening --profile hybrid_test --step 1
python blender/bench/benchmark.py --scene concept_01_quarto --res 540 --tests s32_dn
```

## 6. Plano da Fase 05 (quando autorizado)

1. Validar no teste local: técnica híbrida, `dof_scale`, `exposure`; fixar amostras por tipo de plano (sugestão: 64 em closes de personagem, 32–48 em planos abertos).
2. Diretriz vertical (9:16): sujeito principal entre 30 % e 65 % da altura; usar o terço superior para profundidade (outra ilha, janela, relógio, brilho do amanhecer) em vez de vazio; legendas na faixa 1250–1500 px; câmeras com leve *tilt down* e alvo um pouco abaixo do rosto nos planos abertos.
3. Animar S02–S06 em `blender/shots/` reutilizando `universe.py` (estados together/life/apart/rebuild/final), `Performance` e `snap_in`; rodar o QC em cada cena.
4. Plano dedicado à interface do Resenha (com capturas reais) e assinatura com o nome escrito.
5. Trocar logo/interface pelos oficiais; trilha musical; mix final; QC da Fase 06.
6. Render por cenas com `render_shot.py` (retomada automática), montagem com `assemble.py`.

## 7. Pendências do cliente

Logotipo oficial (vetor) + wordmark · capturas reais do app (voz, indicador de fala, compartilhamento de tela) · trilha musical · confirmação de ouvido dos tempos da narração · resultado do teste local.

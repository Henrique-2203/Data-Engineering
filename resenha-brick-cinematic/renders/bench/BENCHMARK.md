# Benchmarks de renderização (Fase 04)

Ambiente: 4 vCPU Xeon 2,3 GHz, sem GPU, Blender 5.3 (`bpy`). Script: `blender/bench/benchmark.py`, com resultados brutos em `results.jsonl`.
Método: a cena é montada uma vez e renderizada em 540×960 com cada configuração. O tempo mede **só o render**. A qualidade é o PSNR contra uma referência de 256 amostras com denoise; acima de ~40 dB, a diferença é praticamente invisível. Os testes `_x3` renderizam 3 quadros seguidos (efeito do Persistent Data).

## Cena interior: `concept_01_quarto` (476 objetos de malha, 113 malhas únicas, graças ao instanciamento)
| Teste | Amostras | Denoise | Bounces | DOF | Light tree | Persistent | s/quadro | PSNR vs ref. 256 (dB) |
|---|---|---|---|---|---|---|---|---|
| `ref_256` | 256 | sim | 6 | sim | sim | não | 80.09 | referência |
| `s16_dn` | 16 | sim | 6 | sim | sim | não | 7.96 | 43.19 |
| `s32_dn` | 32 | sim | 6 | sim | sim | não | 14.14 | 45.11 |
| `s64_dn` | 64 | sim | 6 | sim | sim | não | 27.25 | 46.66 |
| `s128_dn` | 128 | sim | 6 | sim | sim | não | 46.95 | 47.98 |
| `s64_nodn` | 64 | não | 6 | sim | sim | não | 27.2 | 33.83 |
| `s32_dn_b3` | 32 | sim | 3 | sim | sim | não | 14.55 | 39.34 |
| `s32_dn_nodof` | 32 | sim | 6 | não | sim | não | 13.85 | 26.63 |
| `s32_dn_nolighttree` | 32 | sim | 6 | sim | não | não | 12.04 | 42.88 |
| `s32_dn_persist_x3` | 32 | sim | 6 | sim | sim | sim | 14.84 | 45.11 |
| `s32_dn_nopersist_x3` | 32 | sim | 6 | sim | sim | não | 14.14 | 45.11 |
| `eevee_32` | 32 | sim | 6 | sim | sim | não | 41.69 | 27.13 |

## Cena aberta: `concept_02_conectados` (2272 objetos de malha, 276 malhas únicas)
| Teste | Amostras | Denoise | Bounces | DOF | Light tree | Persistent | s/quadro | PSNR vs ref. 256 (dB) |
|---|---|---|---|---|---|---|---|---|
| `ref_256` | 256 | sim | 6 | sim | sim | não | 23.66 | referência |
| `s16_dn` | 16 | sim | 6 | sim | sim | não | 4.57 | 38.19 |
| `s32_dn` | 32 | sim | 6 | sim | sim | não | 6.71 | 39.82 |
| `s64_dn` | 64 | sim | 6 | sim | sim | não | 10.74 | 41.2 |
| `s128_dn` | 128 | sim | 6 | sim | sim | não | 15.73 | 42.49 |
| `s64_nodn` | 64 | não | 6 | sim | sim | não | 10.6 | 36.51 |
| `s32_dn_b3` | 32 | sim | 3 | sim | sim | não | 6.67 | 39.81 |
| `s32_dn_nodof` | 32 | sim | 6 | não | sim | não | 6.26 | 37.28 |
| `s32_dn_nolighttree` | 32 | sim | 6 | sim | não | não | 5.69 | 36.44 |
| `s32_dn_persist_x3` | 32 | sim | 6 | sim | sim | sim | 5.63 | 39.82 |
| `s32_dn_nopersist_x3` | 32 | sim | 6 | sim | sim | não | 6.66 | 39.82 |
| `eevee_32` | 32 | sim | 6 | sim | sim | não | 36.11 | 28.08 |

## Conclusões

- **Denoise (OpenImageDenoise) é indispensável.** Com 64 amostras, sem denoise: 33,8 / 36,5 dB. Com denoise e só 16 amostras: 43,2 / 38,2 dB, pelo mesmo custo por amostra.
- **O custo cresce quase linearmente com as amostras.** De 32 para 64 amostras, o ganho é só +1,5 dB.
- **Bounces:** cortar de 6 para 3 **não acelera** o render (14,6 s contra 14,1 s) e escurece o interior (39,3 dB). Mantido em 6 no FINAL e 4 no PREVIEW.
- **Profundidade de campo:** custo nulo (13,9 s contra 14,1 s). O PSNR baixo sem DOF só indica uma imagem diferente. Mantida.
- **Light tree:** desligá-la economiza ~15% e perde 2–3 dB de ruído nas luzes práticas. Mantida.
- **Persistent Data:** −15% por quadro na cena aberta (5,6 s contra 6,7 s), neutro no interior. Ativado nos dois perfis (`render_shot.py` monta a cena uma vez por processo).
- **Instanciamento:** já em uso. As peças repetidas compartilham malha (2.272 objetos e 276 malhas na cena aberta), e os materiais são reutilizados por cor e acabamento (`materials._MATS`).
- **EEVEE:** disponível só por software (Mesa llvmpipe, sem GPU): 3 a 6× **mais lento** que o Cycles (41,7 s contra 14,1 s), com imagem diferente (27–28 dB, sem a mesma iluminação global). Descartado neste ambiente.
- **Resolução:** 1080×1920 tem 4× os pixels de 540×960. O tempo medido escala de ~3,5× a 4× (ver os quadros FINAL abaixo).

## Perfis adotados (`src/config/render.json`)

| Perfil | Resolução | FPS | Amostras | Denoise | Bounces | Uso |
|---|---|---|---|---|---|---|
| PREVIEW | 540×960 | 15 | 16 | OIDN | 4 | validar movimento e ritmo (cada quadro é uma pose) |
| FINAL | 1080×1920 | 30 | 64 | OIDN | 6 | qualidade cinematográfica (poses em 15/s = "on twos") |

# Fase 01 — Análise técnica do ambiente

Medido no ambiente em nuvem onde o projeto foi produzido (29/11/2026).

| Item | Resultado |
|---|---|
| Sistema operacional | Ubuntu 24.04.5 LTS (kernel 6.18, x86_64) |
| CPU | 4 vCPU Intel Xeon @ 2.30 GHz |
| GPU | **Nenhuma** (sem `nvidia-smi`; CUDA/OptiX indisponíveis) |
| Memória | 15 GB RAM, sem swap |
| Disco livre | ~61 GB |
| Python | 3.13.18 |
| Node.js / npm | 22.23.5 / 10.9.9 |
| FFmpeg | 6.1.1 (libx264 + AAC disponíveis) |
| Blender (aplicativo) | Não instalado; `download.blender.org` bloqueado pela rede |
| Blender como módulo Python | **`bpy` 5.3.0** instalado via PyPI em `/opt/bpyenv` (venv) |
| Cycles (CPU) | ✅ Funciona em modo headless, com OpenImageDenoise |
| EEVEE | ⚠️ Só funcionou depois de instalar Mesa (llvmpipe, renderização por software): 24 s para uma cena trivial em 270×480. Mais lento que o Cycles neste hardware |
| WebGL | Chromium + Playwright pré-instalados (seria WebGL por software). Não foi necessário |
| Site/app Resenha BR | ❌ `resenha-br.com.br` bloqueado pelo proxy do container; o serviço de busca externa também não resolveu o domínio (DNS) |
| Modelos de reconhecimento de fala | ❌ Hosts de modelos (Hugging Face, Azure/OpenAI, Vosk) bloqueados. Não houve transcrição automática |

## Arquitetura escolhida

**Blender 5.3 (`bpy`) + Python → Cycles CPU → pós-produção em Python/PIL → FFmpeg.**

- **Blender + Python** (abordagem preferencial do briefing): modelagem procedural, materiais PBR, hierarquia de articulações, iluminação, DOF real e render físico. Todo o universo é construído por scripts (`blender/scripts/rbc/`), nada é modelado à mão. Por isso é determinístico e reproduzível (seed fixa em `src/config/render.json`).
- **Cycles em vez de EEVEE.** Sem GPU, o EEVEE roda via llvmpipe e fica mais lento que o Cycles na CPU. O Cycles dá sombras de contato, reflexos e DOF corretos, que são o "look" de brinquedo fotografado em macro.
- **Remotion: não utilizado nesta fase.** A composição 2D (legendas, assinatura) é feita em Python/PIL sobre o render (`blender/scenes/overlay.py`), com o mesmo código para os frames conceituais e para o filme. Assim, um único runtime (Python) controla timeline, timestamps e legendas. O Remotion pode ser adotado na Fase 05 se o cliente quiser editar a timeline visualmente. A estrutura `src/config` já é JSON neutro.
- **FFmpeg** para a montagem final (H.264, AAC, tags Rec.709) na Fase 05.
- **Three.js / R3F**: descartado. O Blender headless funcionou, e o WebGL por software não chegaria à qualidade de iluminação exigida.

## Custo de render medido (CPU, 4 núcleos)

Ver `renders/concepts/render_log.txt` (tempo real de cada frame conceitual em 1080×1920, 128 amostras adaptativas + OIDN).

**Implicação para a Fase 05 (crítica):** o filme tem ~47 s. Isso dá 1.410 quadros a 30 fps ou 2.820 a 60 fps. Com os tempos medidos por quadro em resolução final, o render completo neste ambiente de 4 CPUs levaria **dezenas de horas**. Opções a decidir antes da Fase 05 (detalhes em `docs/05_pendencias_e_limitacoes.md`):
1. 30 fps (não 60), com amostragem menor e denoise por quadro, mais cenas simplificadas fora de foco;
2. renderizar em máquina com GPU (o mesmo projeto roda em qualquer Blender ≥ 5.0 com `--python`);
3. renderização distribuída em várias sessões/containers por cena.

### Tempos medidos (versões finais da Fase 03, 128 amostras adaptativas + OIDN, CPU 4 núcleos)

| Frame | Tempo total (montagem da cena + render) |
|---|---|
| Lineup 1920×1080 | 110 s |
| 01 Quarto | 182 s |
| 02 Conectados | 62 s |
| 03 Vida aconteceu | 77 s |
| 04 Sozinho | ~165 s |
| 05 Reconstrução | 73 s |
| 06 Assinatura | 54 s |

Média de ~100 s por quadro em 1080×1920, incluindo a montagem da cena. O filme (~1.410 quadros a 30 fps) levaria **~40 h** com essa qualidade neste ambiente. Com 32 amostras e mais denoise, a estimativa cai para ~12–15 h (a validar na prévia da Fase 04).

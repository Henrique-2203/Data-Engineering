# Render local no Windows com AMD Radeon RX 6600 (Blender + HIP)

**Status:** procedimento automatizado pronto. **Não testado em Windows/HIP** (o ambiente em nuvem não tem GPU nem Windows). As partes em Python foram testadas no Linux, incluindo a sonda de GPU, o relatório e a montagem de trechos. O script PowerShell ainda não foi executado.

## Pré-requisitos (uma vez)

1. **Driver AMD Adrenalin** atualizado. A RX 6600 é RDNA2 (gfx1032), suportada pelo Cycles HIP no Windows.
2. **Blender 5.x** (blender.org), instalado no caminho padrão. Se estiver em outro lugar, use `-Blender "caminho\blender.exe"`.
3. **Git**, para clonar: `git clone <repo>` e depois `git checkout ccr-a55d586d-os1bez`.
4. **FFmpeg**: se faltar, o script tenta `winget install Gyan.FFmpeg`.

Não é preciso instalar Python. O script usa o Python do próprio Blender e instala o Pillow em `tools\windows\pydeps`, sem pedir permissão de administrador. As fontes Inter já estão no repositório (`assets/fonts`).

## Executar

Na pasta do repositório: dê dois cliques em `tools\windows\RUN_LOCAL_TEST.bat` ou rode no PowerShell:

```
.\tools\windows\RUN_LOCAL_TEST.bat                 # tudo
.\tools\windows\RUN_LOCAL_TEST.bat -SkipBenchmark  # só a amostra e os quadros FINAL
.\tools\windows\RUN_LOCAL_TEST.bat -CompareCPU     # benchmark extra na CPU para medir a aceleração
.\tools\windows\RUN_LOCAL_TEST.bat -AllowCPU       # se a GPU não for detectada, segue na CPU
.\tools\windows\RUN_LOCAL_TEST.bat -Run renders\local_tests\20261130_1012   # retoma um teste interrompido
```

## O que ele faz e produz (`renders/local_tests/<data_hora>/`)

| Etapa | Saída |
|---|---|
| Sonda de dispositivos Cycles (para se não houver HIP, salvo com `-AllowCPU`) | `gpu_probe.json` |
| Benchmark na GPU: `concept_01_quarto`, 540×960, 16/32/64 amostras e referência de 256 | `bench.jsonl` |
| Amostra da abertura, t = 3,4–5,4 s (headset e salto para a cadeira), na mesma qualidade e nas duas técnicas | `atual_15fps.mp4` (técnica da Fase 04, timeline em 15 fps), `hibrido_30fps.mp4` (técnica híbrida aprovada), `comparacao_lado_a_lado.mp4` (atual à esquerda, só com quadros duplicados; híbrida à direita) |
| Dois quadros FINAL (1080×1920, 64 amostras), os mesmos medidos na nuvem: 78 s e 111 s em CPU | `final_frames/raw/*.png`, `timings.json` |
| Relatório com tempos reais, aceleração contra a CPU da nuvem e estimativa do filme completo | `RELATORIO_LOCAL.md` |

Cada render grava em nome temporário e só renomeia quando termina. Rodar de novo com `-Run <pasta>` pula os quadros prontos.

## Se algo falhar

- **"Nenhuma GPU HIP encontrada":** atualize o driver e confira *Edit → Preferences → System → Cycles Render Devices → HIP* no Blender.
- **Política de execução do PowerShell:** o `.bat` já usa `-ExecutionPolicy Bypass`.
- **Erro em Python:** a mensagem sai no console e o Blender retorna código de erro (`--python-exit-code 1`). Envie o log para a próxima sessão.
- **Memória de vídeo (8 GB):** as cenas atuais usam instanciamento (até 276 malhas únicas) e devem caber. Se faltar VRAM, reduza `samples` no perfil ou use `-AllowCPU`.

## Uso futuro (Fase 05)

Qualquer cena: `blender -b --python blender\render_shot.py -- <cena> --profile final`, com `RBC_DEVICE=HIP` no ambiente (`$env:RBC_DEVICE="HIP"`). Depois monte com `python src\utils\assemble.py renders\final\<cena>`.

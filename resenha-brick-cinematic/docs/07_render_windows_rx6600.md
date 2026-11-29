# Futuro: render local no Windows com AMD Radeon RX 6600 (HIP)

**Status: preparado, não testado** (este ambiente não tem GPU). O código seleciona a GPU pela variável `RBC_DEVICE`. Sem dispositivo compatível, cai para CPU com aviso (fallback testado aqui).

1. Instale o **Blender 5.x** e o **driver AMD Adrenalin** atualizado. A RX 6600 (RDNA2, gfx1032) é suportada pelo Cycles HIP no Windows.
2. No Blender, confira em *Edit → Preferences → System → Cycles Render Devices → HIP* se a RX 6600 aparece.
3. Instale Pillow e numpy no Python embutido do Blender:
   `"C:\Program Files\Blender Foundation\Blender 5.3\5.3\python\bin\python.exe" -m pip install pillow numpy`
4. Instale a fonte **Inter** (rsms.me/inter) e ajuste os caminhos `F_*` em `blender/scenes/overlay.py` e `rbc/textures.py`, que hoje apontam para `/usr/share/fonts/...`.
5. Renderize: `blender\windows_render_final.bat s01_opening final`. O renderizador retoma de onde parou e pula quadros já válidos.
6. Monte o vídeo com `python src/utils/assemble.py renders/final/s01_opening` (precisa de FFmpeg no PATH).

Ganho esperado: a ser medido. Rode `blender/bench/benchmark.py` com `RBC_DEVICE=HIP` e compare com `renders/bench/BENCHMARK.md`. Os 8 GB de VRAM da RX 6600 comportam as cenas atuais, com folga estimada pelo instanciamento (276 malhas únicas na cena mais pesada).

# Fase 04 — Prévia animada: relatório

## Entregáveis

| Item | Arquivo |
|---|---|
| Prévia animada (PREVIEW, 540×960, 15 fps, 7,0 s, H.264 + AAC) | `renders/preview/s01_opening/s01_opening_preview.mp4` |
| Frame FINAL 1 (t = 1,40 s: impacto, quarto se montando, "Você lembra?") | `renders/final/s01_opening/FINAL_t1.40s_frame0043.png` |
| Frame FINAL 2 (t = 6,20 s: Léo rindo com a tropa, close) | `renders/final/s01_opening/FINAL_t6.20s_frame0187.png` |
| Personalidade dos quartos (os 5 lado a lado) | `renders/previews/quartos_personalidade.png` |
| Benchmarks | `renders/bench/BENCHMARK.md` · `renders/bench/results.jsonl` |
| Cena animada (código) | `blender/shots/s01_opening.py` |

## O que a prévia mostra (tempo de filme; voz entra em 1,0 s)

| Tempo | Ação |
|---|---|
| 0,00–0,85 | Escuridão. A peça verde 2×2 cai e a câmera macro a acompanha (foco preso à peça quadro a quadro) |
| 0,85 | Impacto: baque e um clique. Uma **onda verde** (#3DDC97) percorre os pinos da base, com anel de energia |
| 0,95–2,90 | O quarto se encaixa peça por peça, do ponto de impacto para fora: piso, paredes fiada a fiada, mesa (pernas antes do tampo), PC, cadeira, janela, monitor, periféricos, prateleira, LEDs. Cada peça cai com antecipação e assenta com leve sobressalto. As luzes acendem junto ("Você lembra?") |
| 1,05 | A primeira peça dá um pulinho quando o piso desliza por baixo dela. Ela fica no quarto: é a "peça do Léo" |
| 2,70–3,05 | Léo se monta peça por peça (pernas, tronco, braços, cabeça, cabelo), olha para a câmera (surpreso, sorriso, piscada) |
| 3,20 | O monitor liga (bip), e Léo vira para ele com um sorriso aberto ("…ia jogar…") |
| 3,55–4,35 | Antecipação, alcança o headset no suporte, levanta com as duas mãos e coloca na cabeça, rindo ("…só mais uma…") |
| 4,40–4,95 | Agacha (antecipação), pula de lado para a cadeira e assenta (impacto e ajuste) |
| 5,00–7,00 | Digita (mãos alternadas, cabeça acompanhando), pisca, **gargalhada com a tropa** em 6,0 s. A câmera faz um *dolly in* até o rosto |

Câmera: um único movimento contínuo. Macro, depois *dolly out* com *crane up* revelando o quarto, arco em direção ao Léo, até o *push-in* no rosto (visão do monitor). As curvas Bezier são suaves, em 15/30 quadros por segundo.

## Melhorias implementadas nesta fase

1. **Sistema de animação** (`rbc/anim.py`):
   - Personagens e peças em **15 poses/s com interpolação constante**: "on twos" a 30 fps, cada pose segurada exatamente 2 quadros.
   - As intermediárias são calculadas com *easing*, antecipação e *overshoot*. O stop-motion é intencional, não falta de chaves.
   - Câmera e luzes são suaves (Bezier).
   - Trocas de expressão por rosto de substituição.
2. **Atuação do Léo:** inclinação de cabeça, mudanças de expressão (6 expressões, com piscadas), braços e mãos, interação com o headset, salto com antecipação e impacto, digitação, risada com mudança de postura.
3. **Headset de verdade:** sai do suporte, acompanha a mão de forma rígida, transita para a cabeça e fica preso nela.
4. **Quartos com personalidade:**
   - Léo: preto e verde, organizado, LED verde discreto, suporte de headset, pôster original de "conexões".
   - Tavinho: caixa de pizza, bandeirinhas, patinho de borracha, luminária de lava, roupas no chão.
   - Rafa: troféus, quadro com a camisa 10, bola, segundo monitor, LED azul discreto.
   - Dudu: canecas, documentos, caixas de arquivo, quadro branco de metas, maleta, cafeteira.
   - Biel: estante cheia, pilha de livros no chão, mochila, caderno, post-its.
5. **Atmosfera:** fundo em gradiente sutil, preso aos tokens: #0B0D11, com leve elevação no horizonte e um brilho verde quase imperceptível por baixo. Substitui o preto chapado.
6. **Menos ruído visual:** a poeira flutuante foi removida da prévia. As peças aparecem só quando têm função narrativa.
7. **DOF controlado:** f-number em escala de brinquedo ajustado por trecho (f/20 no macro, f/12 na revelação, f/9 no rosto) e foco amarrado ao alvo. O desfoque não esconde mais o personagem.
8. **Áudio:**
   - Efeitos **originais sintetizados** (`src/utils/sfx.py`, sem samples): queda, baque, onda, ~90 encaixes com variação de tom, bip do monitor, headset, pops do personagem, digitação.
   - Narração original sem alteração, atrasada 1,0 s.
   - Mix normalizado para −14 LUFS (medido: −14,8 LUFS).
9. **Pipeline:**
   - Perfis PREVIEW e FINAL.
   - Renderizador por sequência de imagens **com retomada**: grava em nome temporário e renomeia ao concluir; quadros válidos são pulados.
   - Montagem automática (legendas, mix, MP4 Rec.709).
   - Seleção de GPU para o futuro (HIP).

## Tempos reais de renderização

| O quê | Tempo |
|---|---|
| Prévia completa, 105 quadros PREVIEW (540×960, 16 amostras) | **11 min 14 s** no total (6,4 s/quadro em média; montagem da cena 3 s) |
| Montagem do MP4 (legendas, mix, encode) | 30 s |
| Frame FINAL t = 1,40 s (1080×1920, 64 amostras) | **78 s** |
| Frame FINAL t = 6,20 s (1080×1920, 64 amostras) | **111 s** |

## Estimativa atualizada do filme completo (~47 s, 1.410 quadros a 30 fps, só CPU)

| Configuração FINAL | s/quadro (estimado a partir das medições) | Total |
|---|---|---|
| 64 amostras (qualidade dos frames FINAL acima) | ~95 s interiores / ~45 s planos abertos, média ~75 s | **~29 h** |
| 32 amostras + OIDN (−1,5 dB) | ~50 s / ~27 s, média ~40 s | **~16 h** |
| 32 amostras + reaproveitar quadros com câmera parada (poses "on twos") | — | **~12–14 h** |

Os 40 h anteriores caíram para 16–29 h graças aos ajustes medidos (amostras, denoise, persistent data). Recomendação: 48–64 amostras nos planos fechados de personagem e 32 nos planos abertos, rodando em lotes por cena (com retomada) ou na RX 6600 (ver `docs/07_render_windows_rx6600.md`).

## Limitações técnicas restantes

- **Logotipo e interface ainda provisórios:** reconstrução medida e tela de chamada provisória, conforme aprovado. Trocar pelos assets oficiais antes do render final.
- **Trilha musical:** não incluída. A prévia tem só narração e efeitos. A trilha precisa ser original ou licenciada.
- **Tempos de palavras dentro de cada frase** (ex.: "jogar") são estimativas. Os limites de frase vêm do áudio real, sem reconhecimento de fala.
- **Pequenas interpenetrações** em poses extremas (joelho na cadeira durante o salto, dedos no teclado). Serão revisadas no QC da Fase 06.
- **A primeira peça** ficou maior que os objetos de mesa (é um brick 2×2 inteiro). Se preferir, pode virar uma placa (1/3 da altura) sem mudar a cena.
- **Planos com GPU e o enquadramento dedicado à interface** do Resenha (voz, indicadores de fala, compartilhamento de tela) ficam para a Fase 05, quando chegarem as capturas reais. A assinatura final terá o nome "Resenha BR" escrito junto ao símbolo, como pedido.

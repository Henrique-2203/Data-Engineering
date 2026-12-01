# Continuidade do comercial Resenha

O corte atual tem 47 s, 1080 × 1920 e 30 fps. Foi renderizado localmente em Blender 5.3 por HIP na RX 6600. A marca mostrada é Resenha. O endereço é resenhabr.com.br.

- Os cenários incluem amanhecer no quarto do Léo, escritório do Dudu e auditório. As ilhas aparecem no espaço estrelado sem a geometria dos interiores ao fundo.
- Rafa está visível durante a partida e tem plano próprio por volta de 21,3 s para “Amanhã a gente joga, mano”. Léo segura o celular pela lateral e o envelope aparece após o convite no Grupo da Tropa.
- O símbolo se monta com peças entre 39,7 s e 44,3 s e fica em quadro até 47 s. A assinatura tem apenas o símbolo e a voz. As legendas permanecem nas cenas anteriores.
- A capa 9:16 usa as ilhas e o título “Bora uma resenha?”, sem URL. A chamada para o site fica na legenda do Reels.

## Arquivos locais

O [MP4 final para Reels](<C:/Users/luizh/Documents/Codex/2026-11-30/referenced-chatgpt-conversation-this-is-an/outputs/Resenha-final-Reels-47s.mp4>) está salvo no computador do usuário. A partir do diretório desta conversa, o caminho é `outputs/Resenha-final-Reels-47s.mp4`. A capa está em `outputs/Resenha-capa-Reels.jpg`. O MP4 anterior à troca de fala está em `outputs/Resenha-final-logo-47s-1080x1920.mp4`. A locução editada e o JSON com as legendas estão em `work/resenha-locucao-sincronizada.wav` e `work/resenha-narracao-final.json`. Os quadros do corpo estão em `work/film47-final` e os da assinatura em `work/signature-final/raw`. Esses arquivos de mídia são locais.

Para remontar a partir dos quadros, passe `--profile final --narration <json> --signature-frames <pasta raw da assinatura>` para `src/utils/assemble_film_draft.py`. A cena da assinatura é `blender/shots/s07_signature.py`, quadros 1192–1331 em movimento, com o último quadro mantido até 1410.

## Fala final concluída

O MP4 final preserva o “Resenha.” já gravado. A nova fala, “Aquele amanhã é hoje, vem pro resenha.”, entra por volta de 41,12 s.

A troca foi feita com `src/utils/replace_closing_voice.py`. A faixa de vídeo foi copiada diretamente e seu SHA-256 coincide com o da versão anterior. O arquivo final foi verificado com 1.410 quadros, 47 segundos, 1080 × 1920 e 30 fps.

Use a branch `chatgpt/resenha-cinematic-fase05` para qualquer continuidade deste corte.

# Continuidade do comercial Resenha

O corte atual tem 47 s, 1080 × 1920 e 30 fps. Foi renderizado localmente em Blender 5.3 por HIP na RX 6600. A marca mostrada é Resenha. O endereço é resenhabr.com.br.

- Os cenários incluem amanhecer no quarto do Léo, escritório do Dudu e auditório. As ilhas aparecem no espaço estrelado sem a geometria dos interiores ao fundo.
- Rafa está visível durante a partida e tem plano próprio por volta de 21,3 s para “Amanhã a gente joga, mano”. Léo segura o celular pela lateral e o envelope aparece após o convite no Grupo da Tropa.
- O símbolo se monta com peças entre 39,7 s e 44,3 s e fica em quadro até 47 s. A assinatura tem apenas o símbolo e a voz. As legendas permanecem nas cenas anteriores.
- A capa 9:16 usa as ilhas e o título “Bora uma resenha?”, sem URL. A chamada para o site fica na legenda do Reels.

## Arquivos locais

No diretório desta conversa em Documents/Codex, o MP4 mais recente está em `outputs/Resenha-final-logo-47s-1080x1920.mp4` e a capa em `outputs/Resenha-capa-Reels.jpg`. A nova gravação original fica na pasta Downloads do usuário. A locução editada e o JSON com as legendas estão em `work/resenha-locucao-sincronizada.wav` e `work/resenha-narracao-final.json`. Os quadros do corpo estão em `work/film47-final` e os da assinatura em `work/signature-final/raw`. Esses arquivos de mídia são locais.

Para remontar a partir dos quadros, passe `--profile final --narration <json> --signature-frames <pasta raw da assinatura>` para `src/utils/assemble_film_draft.py`. A cena da assinatura é `blender/shots/s07_signature.py`, quadros 1192–1331 em movimento, com o último quadro mantido até 1410.

## Última pendência

Preservar “Resenha.” e substituir “Sua tropa. Seu lugar. Suas histórias. Manda pra tropa.” pela nova fala. Fala escolhida pelo usuário: “Aquele amanhã é hoje, vem pro resenha.” A gravação desse trecho ainda precisa chegar. Grave apenas a nova frase, com até 4,58 s.

Após receber a gravação, executar `python src/utils/replace_closing_voice.py <mp4 com logo animado> <nova fala> <novo mp4>`. O programa mantém o vídeo por cópia direta e substitui o áudio após 41 s. Conferir o encaixe com o logo e os 47 s finais. Trabalhar na branch `chatgpt/resenha-cinematic-fase05`. A main e a branch do Claude ficam como estão.

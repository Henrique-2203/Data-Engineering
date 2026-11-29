# Identidade visual e direção de arte

Arquivo central: `src/config/brand.json` (todas as cenas e a camada 2D leem dele).

## Cores

| Papel | HEX | Origem |
|---|---|---|
| Verde primário | `#3DDC97` | **Token oficial** (confirmado pelo cliente). Bate com o centro do disco do logotipo na referência |
| Fundo principal | `#0B0D11` | **Token oficial** |
| Superfícies (máx.) | `#272C37` | **Token oficial** ("até #272C37") |
| Texto principal | `#E6E8EE` | **Token oficial** |
| Fundo secundário | `#151920` | Interpolado entre os tokens (não oficial) |
| Superfície intermediária | `#1D222B` | Interpolado (não oficial) |
| Texto secundário | `#9AA1AE` | Derivado do texto principal (não oficial) |
| Gradiente do logotipo, claro | `#5EEAAE` | Amostrado no canto superior esquerdo do disco da referência |
| Gradiente do logotipo, escuro | `#2EC886` | Amostrado no canto inferior direito |
| Glifo (balão) | `#121317` | Amostrado no balão (mediana RGB 18,19,23) |

Regra de uso no filme: o verde é **simbólico** (amizade, conexão). Aparece só na primeira peça, no moletom do Léo, nas pontes, nos acentos dos headsets, na notificação, na reconstrução, nas palavras-chave das legendas e na marca. Os cenários são grafite, madeira e cores secundárias controladas. Não há roxo.

## Tipografia

A plataforma usa a fonte nativa do sistema (system font stack). No filme usamos **Inter** como substituta fixa (determinística, instalada pelo pacote `fonts-inter`), em pesos ExtraBold, Bold, SemiBold e Medium.

## Logotipo

- Referência recebida: captura de tela do perfil (o símbolo com 711 px de diâmetro), salva em `assets/references/logo_reference_screenshot.jpg`.
- A geometria foi **medida pixel a pixel** e normalizada (`assets/brand/logo_geometry.json`): disco, balão (retângulo com raio 112,5/1000), cauda triangular e olhos (r = 46/1000).
- Validação (`src/utils/logo.py` gera `docs/logo_validation.png`): **99,88 % de concordância** de forma com a referência e diferença média de 4,1/255 por canal. A área do botão de lápis da captura foi excluída da comparação.
- O 2D (`assets/brand/logo_symbol_reconstruction.svg|png`) e o 3D (`rbc/logo3d.py`) saem do **mesmo JSON**: o símbolo não foi redesenhado.
- ⚠️ **Pendente:** arquivo vetorial oficial (SVG/PDF) e o logotipo com o nome (wordmark), se houver. Basta colocar `assets/brand/logo_official.png` (ou `.svg`) e o código passa a usar esse arquivo automaticamente. Hoje, onde aparece "Resenha BR" por escrito, é texto em Inter, não o wordmark oficial.

## Linguagem do universo

- **Escala:** 1 unidade = 1 pino (8 mm). Plate = 0,4; brick = 1,2. O DOF da câmera é calculado como uma lente macro real fotografando brinquedos (`fstop × 8 mm`).
- **Plástico ABS:** Principled BSDF com IOR 1,54, variação de cor por peça (lote de injeção), rugosidade irregular e micro-relevo (marcas de dedo e molde). Rostos e estampas são "impressos" (decal com tinta ligeiramente mais fosca).
- **Peças:** cantos chanfrados, fresta de 0,012 entre peças (as emendas aparecem), pinos com borda arredondada.
- **Luz:** key suave quente, contraluz verde da marca, luzes práticas (abajur quente, brilho frio do monitor, céu pela janela), bloom só nas fontes de luz e vinheta leve. Tone mapping AgX Punchy.
- **Universo:** ilhas-quarto flutuantes com "subsolo" escalonado de tijolos escuros, num vazio escuro com tijolos distantes fora de foco (bokeh) e poeira em suspensão.

## Elenco (reutilizável): `blender/characters/cast.json`

| | Nome provisório | Papel | Silhueta |
|---|---|---|---|
| 01 | **Léo** | Protagonista | Moletom verde da marca com capuz e cordões, headset preto com acento verde e microfone, cabelo com franja |
| 02 | **Tavinho** | O engraçado | Camisa tropical laranja (hibiscos), cabelo cacheado, headset branco, expressões exageradas |
| 03 | **Rafa** | O competitivo | Camisa 10 azul listrada, boné virado, munhequeiras, sobrancelhas fortes |
| 04 | **Dudu** | O trabalhador | Casual (camiseta bordô, barba por fazer) → **escritório** (camisa, gravata, blazer, crachá, relógio) |
| 05 | **Biel** | O universitário | Suéter creme, óculos redondos, sardas, mochila, cabelo bagunçado |

Cada figura tem cabeça, cabelo esculpido, torso estampado, braços com ombro, cotovelo e punho, mãos em "C", quadril, coxas, joelhos, canelas e pés. São 15 articulações e uma API de pose (`Character.pose()`). Cada uma tem **12 expressões impressas** (`smile, grin, laugh, nostalgic, sad, surprised, focused, shout, rage, blink, silly, tired`), trocadas por keyframe constante, como os rostos de substituição do stop-motion. Os nomes são provisórios.

Escolha de direção: tons de pele variados (o Brasil é diverso e o espectador deve se reconhecer no grupo) em vez do amarelo clássico dos brinquedos de montar. Nenhuma marca, logo ou elemento LEGO é usado.

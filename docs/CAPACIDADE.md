# Quanto o Resenha aguenta e quando vale pagar

Medido em 10/11/2026 com os testes `e2e/capacity/server-load.mjs` (servidor, com Postgres de verdade) e
`e2e/capacity/call-size.mjs` (calls de 2 a 8 pessoas). Rode de novo depois de mudanças grandes.

## 1. Servidor (chat, presença, entrar em call)

Pessoas conectadas ao mesmo tempo, em grupos de 10 amigos, 20% delas em call:

| Pessoas | Memória | Uso normal (1 mensagem/min por pessoa) | Muito agitado (1 mensagem a cada 10 s) |
|---|---|---|---|
| 100 | 185 MB | 2% de 1 núcleo · mensagem chega em 10 ms | 6% · 10 ms |
| 300 | 246 MB | 3% · 10 ms | 12% · 9 ms (as mais lentas: 0,7 s) |
| 600 | 250 MB | 6% · 9 ms | 22% · 8 ms |

O plano grátis do Render dá **512 MB** e **0,1 núcleo (10%)**:

- **Memória** sobra até 600 pessoas.
- **Processador** é o limite: no uso normal o grátis aguenta **~600 pessoas conectadas juntas**; num pico muito agitado,
  **~150 a 250**. Acima disso o Render segura o processador e as mensagens começam a atrasar (a voz e a transmissão não,
  porque vão direto entre os aparelhos).
- O plano pago mais barato do Render (Starter, ~US$ 7/mês) dá 0,5 núcleo: uns **5 vezes mais** (o pico agitado de 600 pessoas cabe).

## 2. Banco de dados (Neon grátis: 0,5 GB)

- Cada mensagem ocupa **~560 bytes** com os índices (fotos e arquivos ficam no R2, fora do banco).
- 0,5 GB ≈ **800 mil mensagens** (menos o espaço de contas, servidores etc.).
- Exemplo: 100 pessoas mandando 50 mensagens por dia = 5 mil/dia → **~5 meses** de folga.
- Painel da equipe → Sistema mostra quanto já foi usado; o envio de arquivos já trava antes de estourar.

## 3. Calls

Na call do Resenha cada pessoa se conecta **direto** com todas as outras (sem servidor de mídia no meio). Isso é ótimo
para a qualidade e não custa nada de servidor, mas cada pessoa envia uma cópia da voz para cada outra:

| Pessoas na call | Conectaram | Upload de voz de cada pessoa | Quem transmite a tela (720p 60) para todos |
|---|---|---|---|
| 2 | todos, em 0,4 s | ~100 kbps | ~4 Mbps (1 espectador) |
| 4 | todos, em 0,6 s | ~290 kbps | ~11 Mbps (3 espectadores) |
| 6 | todos, em 0,9 s | ~480 kbps | ~12 Mbps (5 espectadores) |
| 8 | todos, em 1,9 s | ~670 kbps | ~11 Mbps (7 espectadores) |

- **Voz**: até 8–10 pessoas a voz é leve (menos de 1 Mbps de upload para cada um). O limite atual é 10 por call (`MAX_VOICE_PEERS`).
- **Transmissão**: com o turbo o PC codifica **uma vez só**, mas a internet ainda manda **uma cópia para cada espectador**.
  Regra prática do upload de quem transmite: **bitrate × número de espectadores** (1080p 60 ≈ 8 Mbps cada; 720p 60 ≈ 4 Mbps).
  Com 5 amigos assistindo em 1080p são ~40 Mbps de upload; muita internet residencial não tem isso.
  - Até **3–4 espectadores** em 1080p (ou 5–6 em 720p) funciona bem numa boa fibra.
  - No teste com 6 e 8 pessoas o FPS de quem assiste caiu, mas ali as 8 "pessoas" eram navegadores rodando no mesmo
    computador de teste (o processador dele lotou). Num grupo real, cada um está no próprio PC.
- **Para transmitir para muita gente** (10, 20, 50 pessoas) é preciso um **servidor de mídia (SFU)**: quem transmite manda
  uma cópia só e o servidor repassa. Isso gasta banda de servidor, que custa dinheiro. Opções para estudar quando chegar a hora:
  Cloudflare Calls (tem uma franquia grande de tráfego grátis por mês) ou um servidor próprio barato.

### Servidor de mídia (etapa 3, só no laboratório)

- **Cloudflare Realtime SFU**: quem transmite manda **uma cópia** em 3 qualidades (simulcast: original, ~720p e ~360p,
  todas no FPS escolhido) e a Cloudflare entrega a cada pessoa a que a internet dela aguenta. O upload de quem transmite
  não cresce com o número de espectadores.
- Liga em Painel da equipe → Saúde → 🧪 Laboratório → "Transmitir pelo servidor de mídia" (só no aparelho de quem
  transmite). Se falhar, quem assiste volta sozinho para o direto (P2P/turbo).
- Variáveis no Render: `CLOUDFLARE_SFU_APP_ID` e `CLOUDFLARE_SFU_APP_TOKEN` (Cloudflare → Realtime → SFU → criar app).
  A chave só fica no servidor; o Resenha confere dono da sessão, call e "quem pode assistir" (`server/src/sfu.ts`).
- Custo: **a mesma franquia grátis do TURN** (1.000 GB por mês somando os dois; depois US$ 0,05 por GB, só o que a
  Cloudflare entrega). O limite de segurança `CLOUDFLARE_TURN_LIMIT_MB` (500 GB) agora soma TURN + SFU: chegou nele,
  os dois pausam até o mês virar e todo mundo fica no direto, sem cobrança. 1080p60 ≈ 2,7 GB por hora **por espectador**.
- Teste automático: `e2e/stream-sfu.mjs` (com um SFU de mentira, `e2e/mock-sfu.mjs`, que fala a mesma API).

## 4. TURN (quem não tem conexão direta: 4G/5G, CGNAT)

- **Provedor principal: Cloudflare Realtime** (TURN Server): **1.000 GB por mês grátis**, depois US$ 0,05 por GB.
  Variáveis no Render: `CLOUDFLARE_TURN_KEY_ID` e `CLOUDFLARE_TURN_API_TOKEN` (Cloudflare → Realtime → TURN Server →
  criar chave). Com a Cloudflare funcionando, o Metered **não** é entregue aos navegadores (só entra se a Cloudflare falhar).
- **Limite de segurança: 500 GB por mês** (`CLOUDFLARE_TURN_LIMIT_MB`, padrão `500000`). Chegando nele, o TURN da
  Cloudflare **pausa até o mês virar** (fica só o Metered de reserva), para nunca passar da parte grátis. A equipe recebe
  e-mail aos 80% (400 GB) e quando pausa; o painel Sistema mostra. Para liberar mais, aumente a variável no Render.
- **Reserva: Metered** (`METERED_TURN_DOMAIN`, `METERED_TURN_API_KEY`), cota pequena no plano grátis.
- Painel da equipe → Saúde mostra quantos minutos passaram pelo TURN e quantos MB no mês. A conta é uma estimativa do
  Resenha (só conta o aparelho que usa o TURN pelo próprio lado); o número oficial é o do painel do provedor.
- Coloque a cota em `TURN_QUOTA_MB` (no Render) para ver a barra em Sistema e receber aviso quando passar de 80%:
  com a Cloudflare, `1000000` (1.000 GB).
- Transmissões via TURN já vão em qualidade reduzida para economizar.

## 5. Internet do servidor (Render)

- O plano Hobby do Render dá **5 GB de internet por mês**; o que passar custa **US$ 0,15 por GB** (com cartão
  cadastrado). Sem cartão, ao passar dos 5 GB o Render **suspende o site** até o mês virar (aconteceu em 21/11/2026).
- Painel da equipe → Sistema → **Internet do servidor este mês**: quanto saiu do servidor (páginas, app, API e
  WebSocket) e o custo estimado. É uma estimativa nossa; o oficial é o do Render (Billing → Included Bandwidth).
- Aviso por e-mail aos 80% de `BANDWIDTH_ALERT_GB` (padrão 20 GB, ~US$ 2,25 de custo). Também: `BANDWIDTH_FREE_GB` (5)
  e `BANDWIDTH_PRICE_USD` (0.15), se o plano mudar.
- Para gastar pouco: o site vai compactado (brotli) e a **Cloudflare (nuvem laranja) entrega da cópia dela** o app,
  as imagens e o vídeo do site (regra de cache "Arquivos do Resenha": `/assets/`, `/landing/`, `/api/images/`,
  `/api/emojis/`, respeitando o Cache-Control do servidor). Com a Cloudflare na frente, o IP de cada pessoa vem do
  cabeçalho que ela manda, só quando o pedido vem de um endereço oficial dela (`server/src/proxy.ts`).

## 6. Avisos automáticos

Painel da equipe → Sistema → **Limites do plano (agora)**: processador, memória, TURN e quem está conectado. Banco e
arquivos ficam logo abaixo. Passou de **80%** em algum limite, a equipe recebe um **e-mail** (no máximo um por dia por
limite). Variáveis (no Render, se o plano mudar): `CPU_LIMIT` (núcleos, padrão 0.1), `MEMORY_LIMIT_MB` (512),
`TURN_QUOTA_MB` (sem padrão).

## 7. Quando pagar o quê

| Sinal | O que fazer |
|---|---|
| Processador passando de 80% nos horários de pico, ou mais de ~150 pessoas online juntas com chat agitado | Render Starter (~US$ 7/mês). De quebra, o site não dorme e dá para ligar o site de teste (`docs/LANCAMENTOS.md`) |
| Banco passando de 80% | Plano pago do Neon (cobrado pelo uso) ou apagar mensagens antigas de servidores abandonados |
| Arquivos passando de 80% (R2, 10 GB grátis) | O R2 cobra pouco por GB acima do grátis; antes disso dá para baixar as cotas por pessoa/servidor |
| TURN perto da cota | Com a Cloudflare: passar de 1.000 GB/mês custa US$ 0,05 por GB a mais (ligue um alerta de cobrança na Cloudflare) |
| Querem transmitir para mais de ~5 pessoas, ou calls com mais de 10 | Servidor de mídia (SFU): é uma mudança de arquitetura, vale planejar junto |

Hoje, com um grupo de amigos, **tudo cabe no grátis com bastante folga**. O primeiro limite que deve aparecer, se o
Resenha crescer, é o processador do Render em horário de pico.

## 8. Horas de processamento do Neon (o que derrubou o site)

O Neon grátis dá **100 CU-horas por mês**. Ele dorme 5 minutos depois da última consulta, e **só gasta acordado** (no mínimo 0,25 CU: cada
hora acordado custa 0,25 CU-h). Acordado o mês inteiro no mínimo daria ~186 CU-h, então dormir é obrigatório. A cota acabou com 110 CU-h
usadas (erro `53000`), com só 43 MB guardados: o problema era tempo acordado, não tamanho.

Medido com **relógio simulado** e banco local (`npm run test:economia`), antes e depois das mudanças:

| Situação | Acordado antes | Acordado depois | Consultas |
|---|---|---|---|
| 24 h, aba esquecida aberta | 4,12 h | 0,36 h | 322 → 62 |
| 8 h, uma pessoa sozinha e muda na call | 1,43 h | 0,18 h | 112 → 25 |
| 8 h, duas pessoas mudas na call | 8 h | 0,71 h | 5014 → 84 |
| 8 h, uma pessoa online ouvindo Spotify | 8 h | 0,09 h | 532 → 13 |
| 24 h, uma visita ao site a cada 20 min | 9,72 h | 0,40 h | 442 → 67 |
| 24 h misturadas (conversa + call esquecida + aba aberta) | 14,16 h | 5,11 h | 6588 → 1398 |

São números de simulação. **A economia real só se conhece olhando o gráfico do Neon** alguns dias depois de publicar.

O que mudou: as faxinas do servidor rodam juntas, "de carona" quando o banco já está acordado (com prazo máximo para cada uma); os números de
saúde das calls juntam na memória e são gravados em lote; a página inicial e quem está online sozinho não consultam o banco à toa.
Ainda acorda o banco (de propósito): mensagens, login, abrir o app e mudança de música/jogo com mais de uma pessoa online (as permissões são
conferidas na hora, sem cache).

A conta da Cloudflare (TURN + SFU) fica numa reserva adiantada no banco: 8 h de voz pelo TURN não acordam o banco nenhuma vez a mais, e gastar
o limite **inteiro** do mês custa no máximo ~500 gravações (pior caso ~10 CU-h, se cada uma acordasse o banco). O número do painel inclui a reserva.

**Vigiar de fora, sem gastar Neon** (plano, nada contratado): `/api/health` diz se o servidor está de pé e `/api/ready` diz se as últimas
consultas estão funcionando (503 se não). Nenhum dos dois consulta o banco. Cuidado: um vigia que chama a cada poucos minutos impede o Render
de dormir (~744 h por mês, das 750 h grátis da conta inteira). Um intervalo de 30 min ou mais, ou só em horário de uso, é mais seguro.
`/api/ready` só sabe do que já foi tentado: sem ninguém usando, ele repete o último resultado conhecido.

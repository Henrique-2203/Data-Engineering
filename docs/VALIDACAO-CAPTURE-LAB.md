# Capture Lab — como compilar, rodar e validar o desempenho (Windows)

Objetivo: descobrir, **com medição em hardware real**, o que pesa no FPS do jogo enquanto o Resenha transmite. Os dois transportes (Turbo e WebRTC) perdem FPS do jogo (≈180 → 50–60 FPS), então os suspeitos são os componentes compartilhados: prioridade de CPU/GPU, captura, prévia local. **A causa ainda NÃO está confirmada.**

> Nada daqui vai para a produção nem para outros usuários. Tudo é local, em memória, desligado por padrão.

## 1. Preparar o ambiente (Resenha LAB)
Branch: `claude/dreamy-albattani-5wws7x`. O servidor do LAB e o app de desktop precisam estar nesta branch.

**Atualizar o servidor do LAB sem perder o banco (PGlite):**
1. Pare o servidor do LAB (Ctrl+C).
2. **Não apague a pasta do banco** (a que está em `DATA_DIR`; padrão `./data/pglite`). Se tiver dúvida, copie essa pasta antes.
3. Na pasta do projeto: `git fetch origin claude/dreamy-albattani-5wws7x` e `git checkout claude/dreamy-albattani-5wws7x` e `git pull`.
4. `npm ci` e `npm run build` (o `build` é obrigatório: gera o site que o servidor entrega).
5. Suba o servidor do LAB como sempre, **com o mesmo `DATA_DIR`**. O esquema do banco é idempotente; nenhuma migração nova foi adicionada nesta fase.

**Compilar/rodar o app de desktop experimental:**
- O código do desktop mudou (`desktop/src/*.js`), então o app **precisa ser reiniciado com esta versão**; o site sozinho não basta para as prioridades.
- Forma mais simples (sem instalador, **sem atualização automática**, que substituiria o experimento pela versão publicada): na pasta `desktop`, `npm ci` e depois, no PowerShell:
  ```
  $env:RESENHA_LAB = "1"
  npm start -- --url=http://ENDERECO-DO-LAB:PORTA
  ```
  Troque pelo endereço do seu servidor do LAB. **Sem `--url` o app abre a produção.** Sem `RESENHA_LAB=1` o Capture Lab fica desligado no app (o painel avisa).
- Para gerar instalador (`npm run dist`) também seria preciso `RESENHA_LAB=1` ao abrir; **não publique** esse instalador.

## 2. Entrar no Capture Lab
Conta da equipe → Denúncias → aba **Saúde** → seção **🔬 Capture Lab**. O texto no topo diz se o modo laboratório do app está ativo (e as versões reais de Electron/Chromium).

## 3. Controles (todos reais)
| Controle | O que muda de verdade | Observação |
|---|---|---|
| Prioridade de CPU: Elevada / Normal | Elevada = hoje (processos GPU/Tab/Utility do Resenha "acima do normal" ao transmitir). Normal = tudo normal. | Só no app, só nos processos do Resenha. Nunca tempo real. |
| Prioridade de GPU: Elevada / Normal | Elevada = hoje (agendador da GPU em "alta"). Normal = normal. | Independente da CPU. |
| Prévia local | Tira o `<video>` da própria transmissão da tela (nada é decodificado/desenhado). Quem assiste continua recebendo. | Vale na hora, mesmo transmitindo. |
| Captura isolada | Lê e **descarta** os quadros da tela. Não codifica, não envia, não mostra prévia, não avisa ninguém. | Aplica a mesma prioridade da transmissão para comparar nas mesmas condições. |
| Aplicar / Restaurar padrão | Aplica o experimento escolhido ou volta ao comportamento de sempre. | Ao recarregar a página, fechar a janela ou depois de 20 min, o app volta ao padrão sozinho. |

## 4. Gravador
1. Comece a transmitir (ou a captura isolada). Sem isso a coleta recusa.
2. Escolha **Nome** (BASELINE, CAPTURE_ONLY, TURBO_DEFAULT, CPU_NORMAL, GPU_NORMAL, PREVIEW_OFF, WEBRTC_NORMAL...) e **Duração** (30/60/120 s) e as opções do experimento.
3. **Iniciar coleta**: há **5 s** de contagem; volte ao jogo. A coleta continua com o Resenha minimizado ou sem foco. O experimento escolhido vale **só durante a coleta**: ao terminar **ou cancelar**, tudo é restaurado.
4. Volte ao Resenha, veja o resumo, digite o **FPS do jogo que você observou** (o Resenha não mede o jogo; é opcional) e **Exportar JSON** (arquivo local, na pasta de downloads).

## 5. Roteiro sugerido (60 s cada, mesma cena do jogo; repita 2–3 vezes cada)
| # | Nome | Como |
|---|---|---|
| 1 | BASELINE | Jogo SEM transmitir; só anote o FPS do jogo (campo manual, ou o contador do próprio jogo). |
| 2 | CAPTURE_ONLY | Captura isolada ligada (sem transmitir). Compare o FPS do jogo com o BASELINE. |
| 3 | TURBO_DEFAULT | Transmissão Turbo com tudo no padrão. |
| 4 | CPU_NORMAL | Turbo, CPU = Normal (GPU elevada). |
| 5 | GPU_NORMAL | Turbo, GPU = Normal (CPU elevada). |
| 6 | PREVIEW_OFF | Turbo, prévia local desligada. |
| 7 | WEBRTC_NORMAL | Desligue o Turbo (Configurações → Voz e vídeo) e transmita. |

Leitura: se CAPTURE_ONLY já derruba o FPS do jogo, o custo está na **captura**. Se só aparece com a transmissão completa, olhe codificação/envio. Se CPU_NORMAL/GPU_NORMAL/PREVIEW_OFF melhoram o FPS do jogo, aquele componente pesa. **Diferenças pequenas entre coletas únicas podem ser ruído**: repita.

## 6. O que o JSON traz (`resenha-capture-lab/1`)
`samples[]` (~1/s, `t` monotônico em ms, `gapMs` real entre amostras) e `summary`. Campos: FPS lido pelo pipeline (`capture.readFps`), cadência da fonte pelos carimbos dos quadros, FPS codificado/enviado/mostrado por quem assiste, resolução original e codificada, FPS configurado, intervalos entre quadros (histograma de 1 ms), latência do codificador, filas, descartes por motivo, Mbps, buffer por espectador, CPU total e dos processos do Resenha, memória do Resenha, estado da janela, prioridade pedida e **resultado real da aplicação**, transporte, configuração do experimento, versões (site, app, Electron, Chromium), eventos.
- `null` = não medido; `0` = medido zero.
- `summary.fps.*`: média/mín/máx e **% de segundos** ≥ 58 FPS e < 30 FPS (cada amostra é uma média de 1 s).
- `summary.frameInterval`: p50/p95/p99/pior e "1% low" calculados de **intervalos individuais** entre quadros (resolução de 1 ms), não de médias.
- CPU do Resenha vem do tempo de CPU acumulado dos processos (100 = um núcleo); `resenhaCpuPctOfTotal` normaliza pelos núcleos lógicos.

## 7. Limitações conhecidas (leia antes de interpretar)
- **FPS do jogo não é medido** (sem DLL, sem hook, sem tocar no CS2/anticheat): só o valor que você digita.
- **Utilização de GPU e do motor de codificação: `null`** (o Electron não expõe sem subprocesso/contadores do Windows; fica para a etapa 2).
- **Encoder**: o relatório diz o que foi PEDIDO (`hardware-preferred` ou `software`); **só `software` pode ser confirmado**. `hardware: null` = pedido, **não confirmado**. A preferência hardware/software do encoder e o encoder isolado **não foram implementados** nesta etapa.
- **Backend de captura (WGC/DXGI): não investigado nem selecionável** nesta etapa. O `main.js` liga as flags `WebRtcAllowWgcScreenCapturer/WindowCapturer`, mas **não conseguimos verificar** os nomes nem se o backend WGC é de fato usado no Electron 44/Chromium 152 (o Chromium de teste daqui é de Linux; o relato `issues.chromium.org/issues/565075148` não pôde ser aberto pelo ambiente). Não presuma DXGI nem WGC sem evidência (ex.: `chrome://gpu` e logs no app real).
- Captura de áudio do PC e processos auxiliares (hipótese F) não têm controle próprio ainda.
- Os testes automáticos não substituem esta validação: a tela deles é sintética.

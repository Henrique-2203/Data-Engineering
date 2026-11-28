# Capture Lab — como compilar, rodar e validar o desempenho (Windows)

Objetivo: descobrir, **com medição em hardware real**, (1) por que a captura entrega ≈45 FPS e (2) o que pesa no FPS do jogo enquanto o Resenha transmite. **A causa ainda NÃO está confirmada.** Contexto e hipóteses: `docs/AUDITORIA-BACKEND-CAPTURA.md`. Estudo de captura nativa: `docs/ESTUDO-CAPTURA-NATIVA.md`.

> Nada daqui vai para a produção nem para outros usuários. Tudo é local, em memória, desligado por padrão.

## 1. Preparar o ambiente (Resenha LAB)
Branch: `claude/dreamy-albattani-5wws7x`. O servidor do LAB e o app de desktop precisam estar nesta branch.

**Atualizar o servidor do LAB sem perder o banco (PGlite):**
1. Pare o servidor do LAB (Ctrl+C). **Não apague a pasta do banco** (a de `DATA_DIR`; padrão `./data/pglite`). Se tiver dúvida, copie-a antes.
2. Na pasta do projeto: `git fetch origin claude/dreamy-albattani-5wws7x`, `git checkout claude/dreamy-albattani-5wws7x`, `git pull`.
3. `npm ci` e `npm run build` (obrigatório: gera o site que o servidor entrega).
4. Suba o servidor **com o mesmo `DATA_DIR`**. O esquema é idempotente; esta fase **não** adicionou migração.

**Rodar o desktop experimental** (precisa reiniciar o app com esta versão: `desktop/src/*.js` mudou; o site sozinho não basta). Na pasta `desktop`, no PowerShell:
```
npm ci
$env:RESENHA_LAB = "1"
npm start -- --url=http://ENDERECO-DO-LAB:PORTA
```
Sem `--url` o app abre a produção. Sem `RESENHA_LAB=1` o Capture Lab fica desligado no app. Rodando assim (sem instalador) a atualização automática não substitui o experimento.

**Diagnóstico opcional do backend (só em rodada de diagnóstico, nunca em benchmark):** acrescente `$env:RESENHA_LAB_LOG = "1"`. Grava o log do Chromium na pasta de dados do app e o relatório passa a trazer contagens de palavras-chave (padrões não verificados). Pode alterar a medição.

## 2. Entrar no Capture Lab
Conta da equipe → Denúncias → aba **Saúde** → **🔬 Capture Lab**. O texto no topo diz se o modo laboratório do app está ativo e as versões reais de Electron/Chromium.

## 3. Controles (todos reais)
| Controle | O que muda de verdade |
|---|---|
| Prioridade de CPU / GPU: Elevada ou Normal | Elevada = hoje. Só nos processos do Resenha; nunca tempo real. O app **relê** a prioridade depois de aplicar e o relatório mostra o resultado por tipo de processo. |
| Prévia local | Tira o `<video>` da própria transmissão (nada é decodificado nem desenhado); quem assiste não é afetado. |
| Resolução e FPS pedidos à captura | Valem na **próxima** vez que a captura/transmissão for iniciada; ficam registrados em `capture.start.request`. |
| Captura isolada | Lê e **descarta** os quadros. Não codifica, não envia, não mostra prévia, não avisa ninguém. **Não coexiste com a transmissão:** iniciar a transmissão libera a captura isolada (e o contrário é recusado). |
| Monitor ou janela | Escolha no seletor. O relatório registra qual foi (`capture.start.kind`) e a taxa de atualização do monitor. |

Aplicar/Restaurar: o experimento volta ao padrão sozinho ao recarregar, fechar a janela ou após 20 min.

## 3.1. Como garantir que resolução e FPS foram aplicados (procedimento exato)
**Regra:** a resolução e o FPS pedidos valem **só quando a captura COMEÇA**. Mudar o seletor depois não muda uma captura que já está rodando. (Foi exatamente o que invalidou os primeiros benchmarks: o painel dizia 1080p30 e a captura já estava em 1080p60.)

1. Escolha **Resolução pedida** e **FPS pedido** no painel **antes** de capturar.
2. Para **captura isolada**: clique **Iniciar captura isolada** (ela usa exatamente o que o painel mostra). Para **transmissão**: clique **Aplicar experimento** e só então comece a transmitir.
3. Confira a linha **"Captura atual"** do painel: ela mostra o **pedido** e o que a **faixa concedeu** (ex.: `pedido 1080p30 · concedido pela faixa 1080p30 · parâmetros do laboratório`). Se disser "padrão" quando você escolheu outra coisa, pare e reinicie a captura.
4. Se você mudar um controle com a captura já ligada, aparece um **alerta** (`resolução: o experimento declara 720p, mas a captura foi iniciada com 1080p…`) e o botão **Iniciar coleta fica bloqueado**. Pare a captura e inicie de novo.
5. A coleta **se recusa a começar** com captura divergente e, se a captura for reiniciada **durante** a coleta, o relatório sai **INVÁLIDO**.
6. Depois de exportar, confira no JSON: `config.applied.captureHeight/captureFps` (declarado), `capture.start.request` (o que foi enviado à API), `capture.start.track.settings` (o que a faixa concedeu) e `capture.check`. `capture.check.internal` não vazio = falha do Resenha (relatório inválido); `capture.check.browser` = o navegador entregou outra coisa (aviso, não invalida).

O nome do arquivo identifica a coleta: `resenha-capture-lab-CUSTOM-MONITOR-1080P30-<data-hora>.json` (preset, origem MONITOR/JANELA/ABA, resolução e FPS que a captura **realmente** pediu; `-INVALIDO` quando o relatório não vale como aquele preset).

### Cuidado com a página de teste (contador de quadros)
A página mostra "atualizações por segundo desta página". Ela precisa estar **visível, na frente e atualizando no ritmo do monitor** durante os 60 s (com a contagem de 5 s, troque para ela). Se mostrar bem menos que a taxa do monitor (ex.: ≈30 em um monitor de 180 Hz), é a **própria página** que está limitada (janela coberta ou em segundo plano) e o teste **não mede a captura**. Em captura de **monitor**, o que aparece é o desktop inteiro: se a página não estiver em tela cheia na frente, a captura mostra outra coisa.

## 4. Presets e coleta
Escolher um **preset** configura os controles; mexer num controle depois vira **CUSTOM**. A **anotação** é livre e **não** define o experimento.

| Preset | Pré-requisito | Controles |
|---|---|---|
| BASELINE | **sem** captura nem transmissão | padrão (mede CPU, memória e estado do app) |
| CAPTURE_ONLY | captura isolada ligada | padrão |
| CAPTURE_CPU_NORMAL / CAPTURE_GPU_NORMAL / CAPTURE_CPU_GPU_NORMAL | captura isolada ligada | CPU normal / GPU normal / os dois normais |
| TURBO_DEFAULT | transmitindo no Turbo, alguém assistindo | padrão |
| TURBO_CPU_NORMAL / TURBO_GPU_NORMAL | idem | CPU normal / GPU normal |
| TURBO_PREVIEW_OFF | idem | prévia desligada |
| WEBRTC_NORMAL | Turbo **desligado** (Configurações → Voz e vídeo), transmitindo com alguém assistindo | padrão |
| CUSTOM | qualquer | o que estiver nos controles |

**Iniciar coleta** (30/60/120 s): 5 s de contagem para voltar ao jogo; a coleta continua com o Resenha minimizado. O experimento vale só durante a coleta e é restaurado ao terminar **ou cancelar** (o painel mostra o que foi liberado).

**Validade:** o relatório só vale como aquele preset se a configuração aplicada **e** o modo observado corresponderem (≥90% das amostras no modo esperado). Caso contrário sai marcado **INVÁLIDO** (`presetCheck`, nome do arquivo com `-INVALIDO`), com o motivo. Falhas parciais de prioridade viram **avisos**.

Depois: digite o **FPS do jogo que você observou** (o Resenha não o mede; veja PresentMon abaixo) e **Exportar JSON** (arquivo local).

## 5. Roteiro (60 s cada, mesma cena; repita 2–3 vezes cada, em ordem alternada)
1. **Controle sem jogo:** abra `docs/ferramentas/contador-de-quadros.html` em janela sem bordas (F11) e rode CAPTURE_ONLY capturando essa janela e depois o monitor. Se a captura **já** passa de 55 FPS aqui, o limite é específico do jogo (carga da GPU, modo de exibição).
2. **Pedido de FPS (testa H1):** CUSTOM + captura isolada com FPS pedido **60**, depois **30**, depois (se possível) outro. Compare a mediana de `frameInterval`: se 30 FPS pedidos der ≈ 38 ms (e não ≈ 33), o Chromium soma o tempo de captura ao período.
3. **Resolução:** CUSTOM 720p x 1080p, com o mesmo FPS pedido.
4. **Monitor x janela:** CAPTURE_ONLY capturando o monitor e depois a janela do jogo.
5. **Jogo:** BASELINE (jogo sem captura), CAPTURE_ONLY, CAPTURE_CPU_NORMAL, CAPTURE_GPU_NORMAL, CAPTURE_CPU_GPU_NORMAL, TURBO_DEFAULT, TURBO_CPU_NORMAL, TURBO_GPU_NORMAL, TURBO_PREVIEW_OFF, WEBRTC_NORMAL.
6. Em cada coleta, anote o **FPS do jogo**. **A partida varia muito**: repita no mesmo ponto do mapa e compare médias de várias coletas, não coletas isoladas (dois testes iguais já deram 70–75 e até 96 FPS).

### FPS do jogo sem tocar no jogo
Use uma ferramenta externa baseada em eventos do Windows (ETW), como o **PresentMon** (código aberto) ou o CapFrameX, que lê os eventos de apresentação do sistema **sem injetar nada no processo**. Exporte o CSV e compare com o relatório do Resenha pelo horário. O Resenha não instala hook, DLL nem lê o processo do jogo.

## 6. O que o JSON traz (`resenha-capture-lab/2`)
`preset`, `label`, `config.requested` (pedido) x `config.applied` (aplicado) x `config.nativePriority` (resultado e leitura de volta por tipo de processo), `mode` (esperado x observado, amostras por modo), `presetCheck`, `capture.start/end` (pedido ao navegador, `getSettings`/`getConstraints`/`getCapabilities` filtrados, tipo da origem e taxa do monitor), `hardware` (pedido x suportado x usado), `backend` (flags **pedidas** x capturador **identificado** pelos histogramas), `environment` (versões, Windows build, núcleos, memória, GPU/driver, monitores), `releases`, `manual`, `events`, `samples[]` (~1/s) e `summary`.
- `null` = não medido; `0` = medido zero.
- `summary.fps.*`: média/mín/máx e **% de segundos** ≥ 58 e < 30 FPS (cada amostra é média de 1 s).
- `summary.frameInterval` (carimbos de origem) e `summary.arrivalInterval` (chegada ao JavaScript): p50/p95/p99/pior e "1% low" de **intervalos individuais** (resolução de 1 ms). `summary.loop`: espera pelo quadro e tempo de tratamento.
- `timestampCadence` vem dos carimbos dos **mesmos** quadros que `captureRead` conta: **não** é uma segunda medição independente da origem.

## 7. Comparação com o OBS Studio (mesmo PC)
Objetivo: saber se um capturador maduro (OBS) entrega 60 FPS **de quadros novos** neste PC, isolando captura de rede/transporte.

**Condições iguais:** mesmo CS2 e mesmo cenário/ponto do mapa, mesmas configurações gráficas, monitor 1920×1080, vídeo de saída 1080p60, testar **monitor** e **janela**.
1. OBS → Configurações → Vídeo: base e saída 1920×1080, **60 FPS**.
2. Fonte: **Captura de Tela** (monitor) e depois **Captura de Janela** com o método **Windows 10 (1903 e superior)**, que é o WGC. Não use "Captura de Jogo" (injeta no processo; fora do escopo). Mantenha o jogo em janela sem bordas.
3. Saída: modo Avançado → Gravação, tipo Padrão, **encoder H.264 AMD (AMF) por hardware** quando disponível, gravação **local** (sem rede).
4. Painel **Estatísticas** do OBS: anote **Frames perdidos por atraso de renderização**, **Frames ignorados por atraso de codificação**, FPS e uso de CPU. (Frames "perdidos pela rede" não se aplicam à gravação local.)
5. **GPU, VRAM e CPU:** Gerenciador de Tarefas (aba Desempenho) ou a ferramenta do fabricante, anotando média e pico; use a mesma ferramenta nos dois programas.
6. **FPS do jogo:** PresentMon/CapFrameX, no mesmo cenário, nos casos sem captura, com OBS e com Resenha.

**Cuidado com a leitura:**
- O FPS **configurado** do OBS (60) é a taxa de saída: ele **repete** quadros quando a fonte é mais lenta. Para ver quadros **novos**, grave a `contador-de-quadros.html` (ou o jogo) e conte números distintos por segundo no vídeo gravado (`ffprobe`/editor quadro a quadro), ou compare a cadência de quadros únicos.
- Frames perdidos por **renderização** indicam que o OBS não conseguiu compor no ritmo; frames ignorados por **codificação** indicam o encoder. São causas diferentes e devem ser registradas separadamente.
- A gravação local do OBS **não** representa o Resenha inteiro (rede, WebRTC/Turbo, espectadores): serve para comparar **captura e codificação**, não a arquitetura de transmissão.

## 8. Limitações (leia antes de interpretar)
- **FPS do jogo não é medido pelo Resenha** (sem DLL, hook ou leitura do CS2/anticheat); só o valor digitado ou o de uma ferramenta ETW.
- **Backend de captura:** a identificação (histogramas do Chromium) e a leitura de prioridade de GPU **não foram validadas em Electron/Windows reais**. Três flags do `main.js` não existem no Electron 44.9.0 (`docs/AUDITORIA-BACKEND-CAPTURA.md`). O relato do Chromium 565075148 não pôde ser lido.
- **Encoder:** `hardwareAcceleration` e `isConfigSupported()` não provam uso de hardware. No Turbo (WebCodecs) só **software** é confirmável; `hardware` fica `unknown`. No WebRTC entram `encoderImplementation`/`powerEfficientEncoder`.
- **GPU% e VRAM:** `null` (o Electron não expõe sem contadores do Windows). Versão do driver via `app.getGPUInfo` (não validado).
- A preferência hardware/software do Turbo, o encoder isolado e o controle de áudio **não foram implementados**.
- Os testes automáticos usam tela sintética e **não substituem** esta validação.

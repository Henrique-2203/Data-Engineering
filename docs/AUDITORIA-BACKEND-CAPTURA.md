# Auditoria do backend de captura (Electron 44.9.0 / Chromium 152)

Escopo: como o Resenha captura a tela no Windows, o que realmente existe no Electron em uso e o que ainda é **hipótese**. Fase 2.2.

## 1. Caminho de captura no código do Resenha
1. `client/src/voice/engine.ts` chama `navigator.mediaDevices.getDisplayMedia({ video: { frameRate: {ideal,max}, width/height {ideal,max} }, … })`. As restrições são as do preset de tela (ou as do Capture Lab, se um experimento estiver aplicado) e ficam registradas no relatório (`capture.start.request`).
2. No app de desktop, `desktop/src/main.js` intercepta com `session.setDisplayMediaRequestHandler`: abre o seletor próprio, lista origens com `desktopCapturer.getSources({ types: ['screen','window'] })` e responde `callback({ video: source })`.
3. **Quem escolhe o capturador (WGC, DXGI ou GDI) é o Chromium**, internamente (`DesktopCaptureDevice` → capturador do WebRTC). O Resenha só entrega a origem e as restrições. Nenhum código do repositório seleciona o backend.
4. O Turbo lê os quadros com `MediaStreamTrackProcessor` (`maxBufferSize: 2`) e codifica com `VideoEncoder`; o WebRTC convencional anexa a mesma faixa ao `RTCPeerConnection`.

## 2. Evidência: flags do `main.js` x binário real
Fonte: `electron.exe` do **Electron 44.9.0 para Windows (win32-x64)**, baixado do release oficial e examinado só como texto (`strings`; nada foi executado). O método foi validado com features que sabidamente existem. Nesta build os nomes de feature aparecem com o prefixo `k` (ex.: `kWebRtcHideLocalIpsWithMdns`).

| Flag em `enable-features` (main.js) | No binário | Conclusão |
|---|---|---|
| `WebRtcAllowWgcScreenCapturer` | **ausente** (com ou sem `k`) | Sem efeito nesta versão (o Chromium ignora nomes desconhecidos). |
| `WebRtcAllowWgcWindowCapturer` | **ausente** | Sem efeito. |
| `MediaFoundationH264CbpEncoding` | **ausente** | Sem efeito. |
| `MediaFoundationVideoEncodeAccelerator` | **presente** (`kMediaFoundationVideoEncodeAccelerator`) | Existe; se o nome sem `k` na linha de comando casa com ela e qual o padrão **não foi determinado**. |

Outros nomes **presentes** que merecem investigação (nenhum foi ligado/desligado; efeito e padrão desconhecidos): `kWebRtcAllowWgcUsingTexture`, `kWebRtcWgcRequireBorder`, `kDirectXCapturer`, `kMediaFoundationUseSWBRCForH264Desktop`, `kMediaFoundationSWBRCForH264ForceAMDGPU`, e as chaves de linha de comando `disable-video-capture-use-gpu-memory-buffer`, `disable-accelerated-video-encode`, `disable-zero-copy-dxgi-video`, `disable-nv12-dxgi-video`.

**Decisão:** as três flags inexistentes foram **mantidas** no `main.js` (para não mudar o comportamento fora do laboratório) com o comentário corrigido. Sugestão ao dono: removê-las numa mudança aprovada separada. **Não foram adicionadas flags novas.**

## 3. Capturadores presentes na build
O binário contém código dos três: WGC (`wgc_capturer_win.cc`, `wgc_capture_session.cc`, `wgc_capture_source.cc`), DXGI (`dxgi_duplicator_controller.cc`, `ScreenCapturerWinDirectx`) e GDI (`ScreenCapturerWinGdi`, `WindowCapturerWinGdi`). Ter o código **não** diz qual está em uso. Como o Resenha não tem as flags `AllowWgc*` válidas, a escolha é o padrão do Chromium 152: **provável**, mas **não provado**, que seja WGC.

## 4. Como identificar o backend que rodou (implementado, não validado em Electron real)
O binário traz histogramas internos que só recebem amostras do capturador em uso: `WebRTC.DesktopCapture.Win.WgcCapturerFrameTime`, `…DirectXCapturerFrameTime`, `…ScreenGdiCapturerFrameTime`, `…WindowGdiCapturerFrameTime` (e `…DesktopCapturerImpl`, `Media.VideoCaptureManager.DesktopCaptureImplementationAndType`).
- O Capture Lab lê `chrome://histograms` (janela escondida, só sob demanda e só em modo laboratório) **antes e depois** da coleta e identifica o capturador pela **diferença de amostras** (95% ou mais numa família). Resultado em `report.backend.identified` (`wgc`/`dxgi`/`gdi`/`mixed`/`null`) com `identifiedBy: 'histograms'` e `histogramDelta`.
- Secundário e mais fraco: `RESENHA_LAB_LOG=1` grava o log do Chromium e conta palavras-chave (padrões de `--vmodule` **não verificados**).
- **Pendente de validação no Windows real:** `chrome://histograms` existir no Electron, o formato do texto e se os histogramas acumulam sem o consentimento de métricas. Se algo falhar, o resultado é `null` ("não identificado"), nunca um palpite. Flags **pedidas** ficam em `requestedFeatures`, separadas.

## 5. Hipóteses sobre o limite de ≈45 FPS (nenhuma confirmada)
Dados do operador (captura isolada): mediana de intervalo **21–23 ms**, p99 **28–29 ms**, nenhum segundo ≥ 58 FPS, CPU do Resenha ≈ 4%.
- **H1 – pacing do Chromium soma o tempo de captura ao período pedido.** 1000/60 = 16,7 ms + ≈5 ms de captura ≈ 21,7 ms ≈ 46 FPS, que bate com os números. Se for isso, pedir 30 FPS deveria dar ≈ 33 + 5 ≈ 38 ms (≈ 26 FPS), e não 33 ms. **Teste:** preset CUSTOM com FPS pedido 30 e 60 (`docs/VALIDACAO-CAPTURE-LAB.md`). Um FPS pedido de 90 ou 120 também ajudaria (extensão futura).
- **H2 – o capturador só entrega quando o desktop atualiza** (WGC entrega por evento de composição). Com o jogo a 100–125 FPS isso deveria bastar, então é menos provável; um conteúdo controlado (`docs/ferramentas/contador-de-quadros.html`, que muda a cada atualização do monitor) separa "o jogo" do "capturador".
- **H3 – interação com a taxa de atualização de 180 Hz do monitor.** O relatório agora registra a taxa do monitor (`environment.displays[].refreshHz`, e a da origem em `capture.start.refreshHz`).
- **H4 – loop de leitura/backpressure.** Ainda **não avaliada**: os relatórios antigos não tinham essa medida. A partir desta versão, `summary.loop` traz a espera pelo quadro (`readWaitAvgMs`) e o tempo de tratamento por quadro (`procAvgMs`). Se `procAvgMs` for muito menor que o intervalo e `readWaitAvgMs` ≈ intervalo, o quadro simplesmente **não é entregue** mais cedo (origem); se `procAvgMs` for grande, o loop é o gargalo.
- **H5 – conversão/cópia de textura.** Não separável com os dados atuais; `kWebRtcAllowWgcUsingTexture` e `disable-video-capture-use-gpu-memory-buffer` são pistas.

Como ler o relatório: `frameInterval` (carimbos de origem) x `arrivalInterval` (chegada ao JavaScript): se os dois são iguais, o ritmo vem da **origem**; se a chegada é mais irregular, o atraso é do **pipeline**.

## 6. Relato do Chromium (565075148)
**Não foi possível acessar** (`issues.chromium.org` não resolve a partir deste ambiente). Nada foi concluído a partir dele. Se o dono colar o conteúdo, avaliamos a aplicabilidade à versão 152.

## 7. O que continua indisponível
- Seleção alternativa de backend: **não implementada** (não há flag comprovada para isso; qualquer troca exigiria reiniciar o Electron e seria um experimento separado, explícito e reversível).
- Confirmação de encoder por hardware no Turbo (WebCodecs não informa a implementação). No WebRTC, `encoderImplementation`/`powerEfficientEncoder` entram no relatório.
- Versão do driver gráfico, GPU% e VRAM: o driver vem de `app.getGPUInfo('basic')` (não validado); GPU% e VRAM seguem `null`.

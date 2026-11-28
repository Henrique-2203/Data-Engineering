# Estudo de viabilidade: captura nativa no Windows

Status: **estudo e proposta; nada foi implementado nem integrado.** Só faz sentido avançar se os experimentos do Capture Lab (`docs/VALIDACAO-CAPTURE-LAB.md`) mostrarem que a captura do Chromium é o gargalo e que parâmetros do Chromium não resolvem.

Restrições firmes: **sem injetar DLL, sem hook de renderização, sem tocar no processo do jogo.** Só APIs oficiais do Windows, consentimento explícito do operador e processo separado.

## 1. O que sabemos hoje (evidência)
- No hardware do operador (RX 6600, monitor 1080p/180 Hz, Electron 44.9.0), a **captura isolada** (sem encoder, envio, prévia) entregou ≈44–48 FPS, mediana de intervalo 21–23 ms e p99 28–29 ms. Ou seja: cadência **estável e baixa**, sem travadas longas. Isso parece mais um *ritmo de entrega* do que quedas aleatórias.
- A build Windows do Electron 44.9.0 contém **três** capturadores: WGC (`wgc_capturer_win.cc`, `wgc_capture_session.cc`), DXGI Desktop Duplication (`dxgi_duplicator_controller.cc`, `ScreenCapturerWinDirectx`) e GDI (`ScreenCapturerWinGdi`, `WindowCapturerWinGdi`). Qual deles roda **não** é escolhido pelo Resenha: é decisão interna do Chromium (ver `docs/AUDITORIA-BACKEND-CAPTURA.md`).

## 2. Opções nativas

### A. Windows Graphics Capture (WGC) em helper nativo
- API oficial (`Windows.Graphics.Capture`, Windows 10 1903+); captura **monitor ou janela**; entrega texturas D3D11 (BGRA) na GPU; é o mesmo mecanismo que o OBS usa em "Captura de Janela/Tela (WGC)". Mostra a borda amarela em janelas (configurável a partir do Windows 11 / 10 2104 com permissão do app).
- Latência baixa; funciona com jogos em janela sem bordas (o caso do CS2 do operador). Em tela cheia exclusiva pode falhar ou degradar (a maioria dos jogos hoje roda em "tela cheia otimizada", que é tratada como janela pelo DWM).
- Pode usar `MinUpdateInterval` (Windows 11) e entrega por evento (`FrameArrived`) sem timer próprio: **não depende do ritmo de polling do Chromium**.

### B. DXGI Desktop Duplication
- Só **monitor** (não janela). Entrega por `AcquireNextFrame`; bom com alta taxa de atualização; limitações: sessões protegidas, troca de resolução/modo exige recriar, e cada processo/sessão tem limite de duplicações por saída.
- Complementa o WGC para "monitor inteiro"; para janela, só WGC.

### C. Direct3D 11 e memória de GPU
Os dois caminhos entregam textura D3D11. O caro é **tirar da GPU**: 1080p60 BGRA = ~500 MB/s; NV12 = ~187 MB/s. Copiar quadros brutos para o renderer do Electron anularia o ganho.

### D. Manter os quadros na GPU
Só é viável se o **helper também codifica**: textura D3D11 → conversão BGRA→NV12 na GPU (Video Processor) → **Media Foundation Transform H.264 por hardware** (AMD AMF, NVIDIA NVENC, Intel QSV, todos expostos como MFT H.264) → só o fluxo comprimido (alguns Mbps) sai da GPU.

### E. Integração com o Turbo
O Turbo já trafega **H.264 Annex B em pedaços por RTCDataChannel**, com pedido de quadro-chave e camadas. O helper pode entregar exatamente esse formato por pipe nomeado/IPC (com autenticação do pipe), e o `TurboSender` passaria a aceitar uma **fonte de quadros já codificados** no lugar do `VideoEncoder`. O WebRTC convencional continuaria no caminho do Chromium.

## 3. Avaliação

| Critério | Resultado |
|---|---|
| Latência | Menor que a do Chromium (sem polling/timer, sem cópia GPU→CPU→GPU). |
| Cópias | Zero cópias de pixel brutos até o codec; só bytes comprimidos cruzam processos. |
| Formatos | Entrada BGRA; conversão para NV12 na GPU (D3D11 Video Processor). |
| Compatibilidade GPU | AMD/NVIDIA/Intel via MFT H.264: caminho padrão do Windows, mas **comportamentos de rate control variam por fabricante** (ver `kMediaFoundationSWBRCForH264Force*` no Chromium: há tratamento específico para AMD). Exige testes nos três. |
| Janela x monitor | WGC cobre os dois; DXGI só monitor. |
| Mudança de resolução | Recriar sessão de captura e reconfigurar o encoder; precisa de recuperação robusta. |
| Encerramento/recuperação | Perda de dispositivo D3D, troca de monitor, bloqueio de tela, suspensão: cada um precisa de tratamento. |
| Distribuição | Binário extra no instalador (electron-builder `extraResources`), **assinatura de código** (SmartScreen) e risco de falso positivo de antivírus. |
| Licenças | APIs do Windows sem custo; C++/WinRT (MIT). **Evitar x264/ffmpeg com GPL**; codificar via MFT da plataforma. |
| Anticheat | WGC/DXGI são APIs do sistema que leem a composição da tela; não tocam o jogo. É o mesmo princípio de "captura de tela/janela" do OBS (distinto da "captura de jogo", que injeta). **Não há garantia contratual de cada anticheat**; manter sem injeção e documentar. |
| Custo/manutenção | Alto: C++/Rust + testes em 3 fabricantes + assinatura + atualizações. Fora do orçamento de custo zero apenas se exigir certificado pago (assinatura de código tem custo). |

## 4. Proposta de interface comum (para o futuro; não implementada)

```ts
/** Qualquer origem de captura: a do Chromium hoje, um helper nativo amanhã. */
interface CaptureSource {
  readonly kind: 'chromium' | 'native-wgc' | 'native-dxgi';
  /** o que a origem sabe fazer */
  readonly capabilities: {
    monitor: boolean;
    window: boolean;
    /** entrega quadros JÁ codificados (H.264 Annex B), sem passar pelo VideoEncoder */
    deliversEncoded: boolean;
    /** entrega VideoFrame/textura para o pipeline do navegador */
    deliversFrames: boolean;
  };
  start(req: CaptureRequest): Promise<CaptureHandle>;
}

interface CaptureHandle {
  /** o que foi pedido x o que a origem concedeu (mesmo formato de TrackInfo) */
  info(): { requested: CaptureRequest; granted: TrackInfo | null; backend: string | null };
  /** exatamente um dos dois, conforme `capabilities` */
  frames?: ReadableStream<VideoFrame>;
  encoded?: ReadableStream<{ data: Uint8Array; key: boolean; timestampUs: number }>;
  requestKeyFrame(): void;
  /** cadência real medida pela própria origem (independente do consumidor) */
  stats(): { framesDelivered: number; sourceIntervalHist: [number, number][] };
  stop(): Promise<void>;
  onEnded(cb: () => void): void;
}
```
A medição de cadência feita **dentro** do helper seria a primeira medição *independente* da origem (hoje, `readFps` e a cadência por carimbos vêm dos mesmos quadros).

## 5. Recomendação e critérios de decisão
1. **Não construir o pipeline agora.** Primeiro, os experimentos do Capture Lab (FPS pedido 30/60, 720p/1080p, monitor x janela, captura de uma página de teste, comparação com OBS). Se o ritmo muda com o FPS pedido de forma previsível, o gargalo é parâmetro/pacing do Chromium e talvez dê para resolver sem helper.
2. Se a captura do Chromium continuar em ≈45 FPS em todas as variações **e** o OBS (WGC) entregar 60 no mesmo PC, há justificativa técnica.
3. Primeiro protótipo (entrega posterior, **após revisão independente**): helper mínimo que só **captura via WGC e descarta**, medindo a cadência no 1080p/180 Hz do operador, sem codificar. Se ele entregar ≈60 sem custo perceptível ao jogo, abre-se o estudo do helper que codifica (D/E).
4. Só então avaliar custo de assinatura de código e distribuição (hoje fora do custo zero).

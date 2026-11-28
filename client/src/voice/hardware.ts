/**
 * O encoder usa hardware? Distingue o que foi PEDIDO, o que o sistema diz SUPORTAR e o que foi CONFIRMADO em uso.
 * Funções PURAS (testáveis em Node). Nada de coleta por quadro.
 *
 * Regras:
 *  - VideoEncoder.isConfigSupported() com 'prefer-hardware' devolve "suportado" mesmo se cair no software: NÃO confirma hardware.
 *  - O campo hardwareAcceleration só expressa a PREFERÊNCIA: NÃO é prova de uso.
 *  - WebCodecs (Turbo) não informa a implementação: só dá para CONFIRMAR software (quando foi preciso pedir software).
 *  - WebRTC informa encoderImplementation / powerEfficientEncoder nas estatísticas: esse é o único indício direto.
 */
export type HwUsed = 'hardware' | 'software' | 'unknown';
export interface HwEvidence {
  /** o que o Resenha pediu */
  requested: 'hardware-preferred' | 'software' | null;
  /** o status das funções de GPU do navegador diz que a codificação por GPU está disponível? (apenas SUPORTE) */
  supported: 'gpu-feature-enabled' | 'gpu-feature-disabled' | 'unknown';
  /** uso EFETIVO: só 'hardware'/'software' quando há evidência; senão 'unknown' */
  used: HwUsed;
  /** de onde veio a conclusão (para auditar) */
  evidence: string;
}

const HW_IMPL = /MediaFoundation|VideoToolbox|VAAPI|VaApi|D3D|NVENC|NvEnc|AMF|QSV|MFT|hardware/i;
const SW_IMPL = /OpenH264|libvpx|libaom|SW|software|SimulcastEncoderAdapter\(.*(libvpx|OpenH264)/i;

export function classifyImplementation(name: string | null | undefined): HwUsed {
  if (!name) return 'unknown';
  if (SW_IMPL.test(name) && !HW_IMPL.test(name)) return 'software';
  if (HW_IMPL.test(name)) return 'hardware';
  return 'unknown';
}

function supportOf(featureVideoEncode: string | null | undefined): HwEvidence['supported'] {
  if (!featureVideoEncode) return 'unknown';
  return /^enabled/.test(featureVideoEncode) ? 'gpu-feature-enabled' : 'gpu-feature-disabled';
}

export interface HwInput {
  transport: string;
  /** TurboSender.hardware: false = foi preciso pedir software; null = pedimos hardware (preferência) e o navegador não diz o que usou */
  turboHardware: boolean | null | undefined;
  /** estatísticas WebRTC (outbound-rtp) */
  webrtcImplementation?: string | null;
  webrtcPowerEfficient?: boolean | null;
  /** app.getGPUFeatureStatus().video_encode (só no app de desktop em modo laboratório) */
  featureVideoEncode?: string | null;
}

export function hardwareEvidence(i: HwInput): HwEvidence {
  const supported = supportOf(i.featureVideoEncode);
  if (i.transport === 'turbo') {
    if (i.turboHardware === false) return { requested: 'software', supported, used: 'software', evidence: 'nenhuma configuração de hardware foi aceita; o Turbo pediu software' };
    return { requested: 'hardware-preferred', supported, used: 'unknown', evidence: 'WebCodecs não informa a implementação: hardware pedido, uso não confirmado' };
  }
  if (i.transport === 'webrtc' || i.transport === 'sfu') {
    const byName = classifyImplementation(i.webrtcImplementation);
    if (byName !== 'unknown') return { requested: 'hardware-preferred', supported, used: byName, evidence: `encoderImplementation informado pelo WebRTC (${i.webrtcImplementation})` };
    if (typeof i.webrtcPowerEfficient === 'boolean') return { requested: 'hardware-preferred', supported, used: i.webrtcPowerEfficient ? 'hardware' : 'software', evidence: 'powerEfficientEncoder informado pelo WebRTC' };
    return { requested: 'hardware-preferred', supported, used: 'unknown', evidence: 'o WebRTC não informou a implementação do encoder' };
  }
  return { requested: null, supported, used: 'unknown', evidence: 'sem codificação neste modo' };
}

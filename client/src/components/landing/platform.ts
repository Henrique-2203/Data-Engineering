import { useState } from 'react';
import { api } from '../../lib/api';
import { isIos } from '../../lib/install';
import { isAndroidPhone } from '../AndroidDownload';

/**
 * Plataforma do visitante, para escolher o botão de instalação. Reaproveita a detecção que já existe
 * (isIos inclui o iPad em "modo computador"; isAndroidPhone exclui quem já está no app Android).
 * Em caso de dúvida, "unknown": a pessoa sempre pode usar no navegador e ver todas as opções.
 */
export type Platform = 'windows' | 'android' | 'ios' | 'mac' | 'linux' | 'unknown';

export function detectPlatform(): Platform {
  try {
    if (/ResenhaAndroid\//.test(navigator.userAgent)) return 'unknown'; // já está no app
    if (isIos()) return 'ios';
    if (isAndroidPhone()) return 'android';
    const hint = ((navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform ?? '').toLowerCase();
    const ua = navigator.userAgent.toLowerCase();
    if (hint.startsWith('win') || ua.includes('windows nt')) return 'windows';
    if (hint.startsWith('mac') || ua.includes('macintosh')) return 'mac';
    if (ua.includes('cros')) return 'unknown'; // Chromebook: navegador
    if (hint.includes('linux') || ua.includes('x11') || ua.includes('linux')) return 'linux';
  } catch {
    /* navegador incomum: cai no padrão */
  }
  return 'unknown';
}

/** Detectada uma vez por visita (não muda enquanto a página está aberta). */
export function usePlatform() {
  const [p] = useState(detectPlatform);
  return p;
}

/** Versão do instalador do Windows (/api/download/info), uma consulta por visita; '' se falhar. */
let winVersion: Promise<string> | null = null;
export const windowsVersion = () =>
  (winVersion ??= api<{ windowsVersion: string }>('/download/info').then(
    (r) => r.windowsVersion || '',
    () => '',
  ));

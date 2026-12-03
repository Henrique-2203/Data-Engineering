import { api } from './api';
import { installId } from './push';

/** "Seus dispositivos" (N4.1). Nunca recebe endpoint, token nem chave: só o estado de cada instalação da PRÓPRIA conta. */
export type DeliverySummary = 'client_confirmed' | 'provider_accepted' | 'temporary_failure' | 'permanent_failure' | 'expired' | 'permission_denied' | 'subscribed' | 'unknown';
export interface DeviceItem {
  id: string;
  name: string;
  platform: 'web' | 'android' | 'windows' | 'ios' | 'unknown';
  channel: 'webpush' | 'fcm' | 'electron';
  current: boolean;
  state: 'active' | 'expired';
  channelAvailable: boolean;
  /** teste possível (real ou SIMULADO no laboratório) */
  testAvailable: boolean;
  simulated: boolean;
  permission: 'granted' | 'denied' | 'default' | 'unknown';
  createdAt: string;
  lastSeenAt: string;
  lastAttemptAt: string | null;
  lastResult: 'accepted' | 'temporary' | 'permanent' | 'skipped' | null;
  lastDetail: string | null;
  confirmedAt: string | null;
  connected: boolean;
  foreground: boolean;
  summary: DeliverySummary;
  attempts7d: { accepted: number; temporary: number; permanent: number; skipped: number };
}

export const devicesApi = {
  list: () => api<{ devices: DeviceItem[] }>(`/devices?installId=${encodeURIComponent(installId())}`),
  rename: (id: string, name: string) => api<{ ok: boolean }>(`/devices/${encodeURIComponent(id)}`, { method: 'PATCH', body: { name } }),
  revoke: (id: string) => api<{ ok: boolean }>(`/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  test: (id: string) => api<{ result: 'accepted' | 'temporary' | 'permanent' | 'skipped'; simulated: boolean; message: string }>(`/devices/${encodeURIComponent(id)}/test`, { body: {} }),
};

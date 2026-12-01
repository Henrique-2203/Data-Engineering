import { api } from './api';
import type { OccurrenceDetail, OpsOverview } from '../../../shared/ops';

/** Central de operações (N3). Com o motor desligado o servidor responde 404 (a interface cai no modo das entidades). */
export const opsApi = {
  overview: (state: 'open' | 'resolved' = 'open', fresh = false) => api<OpsOverview>(`/ops/occurrences?state=${state}${fresh ? '&fresh=1' : ''}`),
  detail: (id: string) => api<{ occurrence: OccurrenceDetail }>(`/ops/occurrences/${encodeURIComponent(id)}`),
  act: (id: string, action: 'acknowledge' | 'investigate' | 'release' | 'resolve', reason?: string) =>
    api<{ occurrence: OccurrenceDetail }>(`/ops/occurrences/${encodeURIComponent(id)}/${action}`, { body: reason ? { reason } : {} }),
};

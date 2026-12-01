import { create } from 'zustand';
import { api } from '../lib/api';
import { notificationsApi } from '../lib/notificationsApi';
import { useApp } from './app';

/**
 * Indicadores OPERACIONAIS e de CRESCIMENTO do Founder Center. Só junta o que o painel da equipe já consulta (mesmas rotas
 * administrativas, nada novo sobre ninguém) e NÃO duplica a lógica de resolução: pendência = o estado real do chamado, da denúncia
 * ou do apoio, nunca "notificação não lida". Cada fonte falha sozinha: uma fonte fora do ar vira "indisponível", nunca zero.
 */
export type SourceState<T> = { state: 'loading' } | { state: 'ok'; data: T; at: number } | { state: 'error'; message: string; at: number; last?: { data: T; at: number } };

export interface Capacity {
  cpu: { avgPct: number; peakPct: number; limitPct: number };
  memory: { usedMb: number; limitMb: number };
  live: { online: number; inVoice: number; calls: number; streaming: number };
  warnings: string[];
}
export interface SystemInfo {
  backups: { startedAt: string; ok: boolean | null }[];
  email: { enabled: boolean; lastOkAt: string | null; lastError: { at: string } | null };
}
export interface Stats {
  days: ({ day: string } & Record<string, number>)[];
  totals: { users: number; waitlist: number; invited: number; active7: number; active30: number };
}
export interface ApoioInfo {
  totals: { pending: number; confirmed: number };
  supporters: { status: string; confirmedAt: string | null }[];
}
export interface ReportsInfo {
  open: number;
  /** motivos que o servidor já trata como graves (menores, automutilação): sobem para P1 */
  grave: number;
}
export interface UnreadByPriority {
  p0: number;
  p1: number;
  p2: number;
  /** a contagem parou no limite da página (mostrar "50+") */
  capped: boolean;
}

interface OpsState {
  gen: number;
  loading: boolean;
  reports: SourceState<ReportsInfo>;
  support: SourceState<{ open: number }>;
  apoio: SourceState<ApoioInfo>;
  capacity: SourceState<Capacity>;
  system: SourceState<SystemInfo>;
  stats: SourceState<Stats>;
  unread: SourceState<UnreadByPriority>;
}

const L = { state: 'loading' } as const;
const FRESH = (): Omit<OpsState, 'gen'> => ({ loading: false, reports: L, support: L, apoio: L, capacity: L, system: L, stats: L, unread: L });
export const useOps = create<OpsState>(() => ({ gen: 0, ...FRESH() }));
const set = useOps.setState;
const get = useOps.getState;

type Key = 'reports' | 'support' | 'apoio' | 'capacity' | 'system' | 'stats' | 'unread';
async function run<K extends Key>(gen: number, key: K, fn: () => Promise<OpsState[K] extends SourceState<infer T> ? T : never>) {
  try {
    const data = await fn();
    if (gen === get().gen) set({ [key]: { state: 'ok', data, at: Date.now() } } as Partial<OpsState>);
  } catch (e) {
    if (gen !== get().gen) return;
    const prev = get()[key] as SourceState<unknown>;
    const last = prev.state === 'ok' ? { data: prev.data, at: prev.at } : prev.state === 'error' ? prev.last : undefined;
    set({ [key]: { state: 'error', message: (e as Error).message || 'Falha na consulta.', at: Date.now(), last } } as Partial<OpsState>);
  }
}

const GRAVE = new Set(['minors', 'selfharm']);
let inflight: Promise<void> | null = null;

/** Consulta tudo (uma execução por vez). Chamado ao abrir, pelo botão "Atualizar" e depois de uma recuperação de notificações. */
export function loadOps(opts: { engine: boolean } = { engine: false }): Promise<void> {
  if (inflight) return inflight;
  if (!useApp.getState().isPlatformAdmin) return Promise.resolve();
  const gen = get().gen;
  set({ loading: true });
  inflight = (async () => {
    await Promise.all([
      run(gen, 'reports', async () => {
        const r = await api<{ reports: { reason: string }[] }>('/admin/reports?status=open');
        return { open: r.reports.length, grave: r.reports.filter((x) => GRAVE.has(x.reason)).length };
      }),
      run(gen, 'support', () => api<{ open: number }>('/admin/support/count')),
      run(gen, 'apoio', () => api<ApoioInfo>('/admin/apoio')),
      run(gen, 'capacity', () => api<Capacity>('/admin/capacity')),
      run(gen, 'system', () => api<SystemInfo>('/admin/system')),
      run(gen, 'stats', () => api<Stats>('/admin/stats?days=30')),
      opts.engine
        ? run(gen, 'unread', async () => {
            const q = (priority: 0 | 1 | 2) => notificationsApi.list({ scope: 'admin', unread: true, priority, limit: 50 });
            const [a, b, c] = await Promise.all([q(0), q(1), q(2)]);
            return { p0: a.items.length, p1: b.items.length, p2: c.items.length, capped: a.hasMore || b.hasMore || c.hasMore };
          })
        : Promise.resolve(),
    ]);
  })().finally(() => {
    inflight = null;
    if (gen === get().gen) set({ loading: false });
  });
  return inflight;
}

export function resetOps() {
  inflight = null;
  set({ gen: get().gen + 1, ...FRESH() });
}

let lastUser: string | null = null;
useApp.subscribe((s) => {
  const u = s.me?.id ?? null;
  if (u !== lastUser) {
    lastUser = u;
    resetOps();
  }
});

// ---------- derivados (puros, testáveis) ----------

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'muted';

export interface OpsBreakdown {
  label: string;
  n: number;
  /** aba do painel completo onde está o trabalho real */
  tab: string;
}
export interface OpsCard {
  priority: 0 | 1 | 2;
  /** null = indisponível (nunca mostrar 0 quando não deu para consultar) */
  value: number | null;
  /** o valor é só parte do total (alguma fonte falhou ou não existe classificação automática) */
  limited: boolean;
  note?: string;
  rows: OpsBreakdown[];
  /** notificações NÃO LIDAS desta prioridade (outra coisa: ler não resolve) */
  unreadNotifications: number | null;
}

const okData = <T,>(s: SourceState<T>) => (s.state === 'ok' ? s.data : s.state === 'error' ? s.last?.data : undefined);

/** Backup mais recente terminou com falha? (o estado real, não a notificação) */
export const backupFailing = (sys: SystemInfo | undefined) => (sys?.backups?.length ? sys.backups.find((b) => b.ok !== null)?.ok === false : false);
/** E-mail com erro depois do último envio bem-sucedido? */
export const emailFailing = (sys: SystemInfo | undefined) => {
  const e = sys?.email;
  if (!e?.lastError) return false;
  return !e.lastOkAt || Date.parse(e.lastError.at) > Date.parse(e.lastOkAt);
};

export function buildCards(s: Pick<OpsState, 'reports' | 'support' | 'apoio' | 'capacity' | 'system' | 'unread'>): OpsCard[] {
  const rep = okData(s.reports);
  const sup = okData(s.support);
  const apo = okData(s.apoio);
  const cap = okData(s.capacity);
  const sys = okData(s.system);
  const un = okData(s.unread);
  const unread = (p: 'p0' | 'p1' | 'p2') => (un ? un[p] : null);

  // P0: não há detecção automática hoje (docs/NOTIFICATION-ENGINE.md §4): indisponível, nunca "0 incidentes"
  const critical: OpsCard = { priority: 0, value: null, limited: true, note: 'Ainda não há detecção automática de incidentes críticos (chega com a N3). Isto não significa que não haja nenhum.', rows: [], unreadNotifications: unread('p0') };

  // P1 operacional: denúncia grave aberta, backup mais recente com falha, e-mail falhando
  const urgentRows: OpsBreakdown[] = [];
  let urgentKnown = 0;
  let urgentMissing = 0;
  if (rep) {
    urgentKnown += rep.grave;
    if (rep.grave) urgentRows.push({ label: 'Denúncias graves abertas', n: rep.grave, tab: 'open' });
  } else urgentMissing++;
  if (sys) {
    const b = backupFailing(sys) ? 1 : 0;
    const m = emailFailing(sys) ? 1 : 0;
    urgentKnown += b + m;
    if (b) urgentRows.push({ label: 'Último backup falhou', n: 1, tab: 'system' });
    if (m) urgentRows.push({ label: 'E-mails falhando', n: 1, tab: 'system' });
  } else urgentMissing++;
  const urgent: OpsCard = { priority: 1, value: urgentMissing === 2 ? null : urgentKnown, limited: urgentMissing > 0, note: urgentMissing ? 'Parte das fontes não respondeu: o número pode estar incompleto.' : undefined, rows: urgentRows, unreadNotifications: unread('p1') };

  // P2 operacional: denúncias comuns, chamados abertos, apoios para conferir, limites do plano (sem contar a mesma coisa duas vezes)
  const pendRows: OpsBreakdown[] = [];
  let pendKnown = 0;
  let pendMissing = 0;
  if (rep) {
    const common = rep.open - rep.grave;
    pendKnown += common;
    if (common) pendRows.push({ label: 'Denúncias abertas', n: common, tab: 'open' });
  } else pendMissing++;
  if (sup) {
    pendKnown += sup.open;
    if (sup.open) pendRows.push({ label: 'Chamados sem resposta', n: sup.open, tab: 'support' });
  } else pendMissing++;
  if (apo) {
    pendKnown += apo.totals.pending;
    if (apo.totals.pending) pendRows.push({ label: 'Apoios para conferir', n: apo.totals.pending, tab: 'apoio' });
  } else pendMissing++;
  if (cap) {
    pendKnown += cap.warnings.length;
    if (cap.warnings.length) pendRows.push({ label: 'Limites do plano acima de 80%', n: cap.warnings.length, tab: 'system' });
  } else pendMissing++;
  const pending: OpsCard = { priority: 2, value: pendMissing === 4 ? null : pendKnown, limited: pendMissing > 0, note: pendMissing ? 'Parte das fontes não respondeu: o número pode estar incompleto.' : undefined, rows: pendRows, unreadNotifications: unread('p2') };
  return [critical, urgent, pending];
}

export type PlatformKind = 'loading' | 'ok' | 'issues' | 'partial' | 'unknown' | 'stale';
export interface PlatformStatus {
  kind: PlatformKind;
  title: string;
  detail: string;
  problems: string[];
}
const STALE_MS = 10 * 60_000;

/**
 * Status da plataforma a partir do que foi CONSULTADO (capacidade e sistema). "Serviço acessível" quer dizer só isso:
 * o servidor respondeu e nenhum dos dados consultados indica problema. NÃO prova que tudo está funcionando.
 */
export function platformStatus(s: Pick<OpsState, 'capacity' | 'system'>, now = Date.now()): PlatformStatus {
  const { capacity: c, system: y } = s;
  if (c.state === 'loading' && y.state === 'loading') return { kind: 'loading', title: 'Consultando…', detail: 'Buscando os dados da plataforma.', problems: [] };
  const cap = okData(c);
  const sys = okData(y);
  if (!cap && !sys) return { kind: 'unknown', title: 'Estado desconhecido', detail: 'Não foi possível consultar a capacidade nem o sistema. Isso não quer dizer que esteja tudo bem.', problems: [] };
  const problems: string[] = [];
  if (cap) problems.push(...cap.warnings.map((w) => `Limite do plano: ${w}`));
  if (backupFailing(sys)) problems.push('O último backup falhou');
  if (emailFailing(sys)) problems.push('O envio de e-mails está falhando');
  const missing = [!cap && 'capacidade', !sys && 'sistema'].filter(Boolean) as string[];
  const oldest = Math.min(...[c, y].map((x) => (x.state === 'ok' ? x.at : x.state === 'error' ? (x.last?.at ?? 0) : now)));
  if (problems.length) return { kind: 'issues', title: 'Problemas detectados', detail: `${problems.length} ponto(s) pedem atenção.`, problems };
  if (missing.length) return { kind: 'partial', title: 'Consulta incompleta', detail: `Sem resposta de: ${missing.join(', ')}. O que foi consultado não mostra problemas.`, problems: [] };
  if (now - oldest > STALE_MS) return { kind: 'stale', title: 'Dados desatualizados', detail: 'A última consulta bem-sucedida tem mais de 10 minutos.', problems: [] };
  return { kind: 'ok', title: 'Serviço acessível', detail: 'O servidor respondeu e capacidade, backups e e-mail não indicam problemas. Isto não garante que cada recurso esteja funcionando.', problems: [] };
}

export type Period = 'today' | '7' | '30';
export interface Indicator {
  id: 'signups' | 'active' | 'voice' | 'apoio';
  label: string;
  /** null = indisponível neste período/fonte */
  value: number | null;
  hint: string;
  spark: number[] | null;
}

const spDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

/**
 * Semântica (docs/FOUNDER-CENTER-DESIGN.md §3):
 *  - Novas contas: soma diária de cadastros (fuso de São Paulo, como o painel de números).
 *  - Pessoas ativas: pessoas ÚNICAS. Hoje = contas com atividade hoje; 7/30 dias = contas distintas com atividade na janela
 *    (totals.active7/active30). NUNCA a soma dos "ativos por dia" (contaria a mesma pessoa várias vezes).
 *  - Entradas em call: soma de entradas em canal de voz (não é número de calls nem de pessoas).
 *  - Apoios confirmados: confirmados pela equipe na janela. Pendente não conta e não há valores aqui.
 */
export function buildIndicators(stats: Stats | undefined, apoio: ApoioInfo | undefined, period: Period): Indicator[] {
  const n = period === 'today' ? 1 : Number(period);
  const days = stats?.days.slice(-n) ?? [];
  const sum = (k: string) => days.reduce((a, d) => a + (d[k] ?? 0), 0);
  const series = (k: string) => (n > 1 && days.length === n ? days.map((d) => d[k] ?? 0) : null);
  const hide = (v: number[] | null) => (v && v.some((x) => x > 0) ? v : null);
  const dayList = days.map((d) => d.day);
  const conf = apoio?.supporters.filter((x) => x.status === 'confirmed' && x.confirmedAt) ?? [];
  const confDays = conf.map((x) => spDay(x.confirmedAt!));
  const apoioSeries = n > 1 && dayList.length === n ? dayList.map((d) => confDays.filter((c) => c === d).length) : null;
  const label = period === 'today' ? 'hoje' : `últimos ${n} dias`;
  const active = !stats ? null : period === 'today' ? (days[days.length - 1]?.active_user ?? 0) : period === '7' ? stats.totals.active7 : stats.totals.active30;
  return [
    { id: 'signups', label: 'Novas contas', value: stats ? sum('signup') : null, hint: label, spark: hide(series('signup')) },
    { id: 'active', label: 'Pessoas ativas', value: active, hint: `pessoas únicas, ${label}`, spark: hide(series('active_user')) },
    { id: 'voice', label: 'Entradas em call', value: stats ? sum('voice_join') : null, hint: `entradas em canal de voz, ${label}`, spark: hide(series('voice_join')) },
    { id: 'apoio', label: 'Apoios confirmados', value: apoio ? confDays.filter((c) => dayList.includes(c)).length : null, hint: `confirmados pela equipe, ${label}`, spark: hide(apoioSeries) },
  ];
}

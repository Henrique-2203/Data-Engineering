import { create } from 'zustand';
import { api } from '../lib/api';
import { notificationsApi } from '../lib/notificationsApi';
import { opsApi } from '../lib/opsApi';
import type { Occurrence, OpsOverview } from '../../../shared/ops';
import { OCCURRENCE_KINDS, STATE_LABEL } from '../../../shared/ops';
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
/** não lidas ADMINISTRATIVAS por prioridade: contagem EXATA do servidor (GET /unread-count → byPriority.admin), sem limite de página */
export interface UnreadByPriority {
  p0: number;
  p1: number;
  p2: number;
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
  /** ocorrências ativas (central de operações, N3); só existe com o motor ligado */
  occ: SourceState<OpsOverview>;
  /** ocorrências resolvidas recentes (carregadas sob demanda) */
  occResolved: SourceState<OpsOverview>;
}

const L = { state: 'loading' } as const;
const FRESH = (): Omit<OpsState, 'gen'> => ({ loading: false, reports: L, support: L, apoio: L, capacity: L, system: L, stats: L, unread: L, occ: L, occResolved: L });
export const useOps = create<OpsState>(() => ({ gen: 0, ...FRESH() }));
const set = useOps.setState;
const get = useOps.getState;

type Key = 'reports' | 'support' | 'apoio' | 'capacity' | 'system' | 'stats' | 'unread' | 'occ' | 'occResolved';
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
export function loadOps(opts: { engine: boolean; fresh?: boolean } = { engine: false }): Promise<void> {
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
            const r = await notificationsApi.unreadCount();
            if (!r.byPriority) throw new Error('O servidor não informou a contagem por prioridade.');
            const [p0, p1, p2] = r.byPriority.admin;
            return { p0, p1, p2 };
          })
        : Promise.resolve(),
      opts.engine ? run(gen, 'occ', () => opsApi.overview('open', opts.fresh)) : Promise.resolve(),
    ]);
  })().finally(() => {
    inflight = null;
    if (gen === get().gen) set({ loading: false });
  });
  return inflight;
}

/** Ocorrências resolvidas recentes (aba "Resolvidas"), sob demanda. */
export function loadResolved() {
  const gen = get().gen;
  return run(gen, 'occResolved', () => opsApi.overview('resolved'));
}
/** Só ocorrências em aberto (leve): depois de uma ação ou de um aviso `ops:changed`. */
export function loadOccurrences() {
  const gen = get().gen;
  return run(gen, 'occ', () => opsApi.overview('open'));
}

/** O Founder Center está aberto? (um aviso `ops:changed` só recarrega se estiver; ao abrir, tudo é carregado de qualquer jeito) */
let founderOpen = false;
export const setFounderOpen = (v: boolean) => void (founderOpen = v);
let opsTimer: ReturnType<typeof setTimeout> | undefined;
export function opsChangedSoon() {
  if (!founderOpen) return;
  clearTimeout(opsTimer);
  opsTimer = setTimeout(() => {
    void loadOccurrences();
    void loadResolved().catch(() => {});
    void loadOps({ engine: true });
  }, 500);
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

/**
 * Visão de uma fonte: `fresh` = a última consulta funcionou; `stale` = a última FALHOU mas existe um dado antigo (nunca é tratado como
 * atual); `missing` = sem dado nenhum; `loading` = primeira consulta em andamento. Só `fresh` sustenta "Tudo em dia" ou "Serviço acessível".
 */
export interface SourceView<T> {
  status: 'loading' | 'fresh' | 'stale' | 'missing';
  data?: T;
  /** quando o dado foi obtido (para "atualizado há ...") */
  at?: number;
}
export function view<T>(s: SourceState<T>): SourceView<T> {
  if (s.state === 'loading') return { status: 'loading' };
  if (s.state === 'ok') return { status: 'fresh', data: s.data, at: s.at };
  return s.last ? { status: 'stale', data: s.last.data, at: s.last.at } : { status: 'missing' };
}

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
  /** o valor é só parte do total (fonte sem resposta, dado antigo ou sem classificação automática) */
  limited: boolean;
  /** alguma fonte usada é um dado ANTIGO (a atualização falhou) */
  stale: boolean;
  /** texto curto do estado (cabe no cartão compacto) */
  state: 'consultando' | 'em aberto' | 'indisponível' | 'parcial' | 'desatualizado' | 'cobertura parcial';
  /** explicação (só no painel expandido) */
  note?: string;
  rows: OpsBreakdown[];
  /** notificações NÃO LIDAS desta prioridade (outra coisa: ler não resolve); exato, vem do servidor */
  unreadNotifications: number | null;
  /** ocorrências desta prioridade (central de operações); vazio no modo das entidades (motor desligado) */
  occurrences: Occurrence[];
  /** só no P0: o que é monitorado e o que NÃO é */
  coverage?: { monitored: string[]; missing: string[] };
}

export type OpsSources = Pick<OpsState, 'reports' | 'support' | 'apoio' | 'capacity' | 'system' | 'unread'> & Partial<Pick<OpsState, 'occ'>>;

/** Backup mais recente terminou com falha? (o estado real, não a notificação) */
export const backupFailing = (sys: SystemInfo | undefined) => (sys?.backups?.length ? sys.backups.find((b) => b.ok !== null)?.ok === false : false);
/** E-mail com erro depois do último envio bem-sucedido? */
export const emailFailing = (sys: SystemInfo | undefined) => {
  const e = sys?.email;
  if (!e?.lastError) return false;
  return !e.lastOkAt || Date.parse(e.lastError.at) > Date.parse(e.lastOkAt);
};

/** Cartões a partir das OCORRÊNCIAS ativas (motor ligado): estado real do servidor, com cobertura honesta de P0. */
function cardsFromOccurrences(ov: OpsOverview, stale: boolean, un: SourceView<UnreadByPriority>): OpsCard[] {
  const unread = (p: 'p0' | 'p1' | 'p2') => (un.status === 'fresh' && un.data ? un.data[p] : null);
  const mon = ov.coverage.filter((d) => d.critical && d.state !== 'unavailable').map((d) => d.label);
  const miss = ov.coverage.filter((d) => d.critical && d.state === 'unavailable').map((d) => d.label);
  const by = (p: 0 | 1 | 2) => ov.items.filter((o) => o.priority === p);
  const rowsOf = (items: Occurrence[]) => {
    const g = new Map<string, OpsBreakdown>();
    for (const o of items) {
      const k = OCCURRENCE_KINDS[o.kind];
      const cur = g.get(o.kind) ?? { label: k.rowLabel, n: 0, tab: k.tab };
      cur.n += 1;
      g.set(o.kind, cur);
    }
    return [...g.values()];
  };
  const mk = (p: 0 | 1 | 2): OpsCard => {
    const items = by(p);
    const n = ov.counts.open[p];
    // P0 = 0 com monitoramento INCOMPLETO nunca é mostrado como zero: "—" com a explicação da cobertura
    const partial = p === 0 && n === 0 && !ov.criticalCoverageComplete;
    return {
      priority: p,
      value: partial ? null : n,
      limited: partial || stale,
      stale,
      state: stale ? 'desatualizado' : partial ? 'cobertura parcial' : 'em aberto',
      note: stale ? 'A última atualização falhou: o número vem de uma consulta anterior e pode ter mudado.' : partial ? 'Nenhum incidente crítico foi detectado pelos monitores ativos, mas nem tudo é monitorado: isso não prova que não há problema.' : undefined,
      rows: rowsOf(items),
      unreadNotifications: unread(p === 0 ? 'p0' : p === 1 ? 'p1' : 'p2'),
      occurrences: items,
      ...(p === 0 ? { coverage: { monitored: mon, missing: miss } } : {}),
    };
  };
  return [mk(0), mk(1), mk(2)];
}

export function buildCards(s: OpsSources): OpsCard[] {
  const occ = s.occ ? view(s.occ) : null;
  if (occ?.data && (occ.status === 'fresh' || occ.status === 'stale')) return cardsFromOccurrences(occ.data, occ.status === 'stale', view(s.unread));
  const rep = view(s.reports);
  const sup = view(s.support);
  const apo = view(s.apoio);
  const cap = view(s.capacity);
  const sys = view(s.system);
  const un = view(s.unread);
  // não lidas: dado antigo NÃO vale (é um contador que muda o tempo todo); sem consulta atual, "indisponível"
  const unread = (p: 'p0' | 'p1' | 'p2') => (un.status === 'fresh' && un.data ? un.data[p] : null);
  const loading = (...v: SourceView<unknown>[]) => v.every((x) => x.status === 'loading');
  const staleAny = (...v: SourceView<unknown>[]) => v.some((x) => x.status === 'stale');
  const missingAny = (...v: SourceView<unknown>[]) => v.some((x) => x.status === 'missing');
  const stateOf = (value: number | null, ...v: SourceView<unknown>[]): OpsCard['state'] =>
    loading(...v) ? 'consultando' : value === null ? 'indisponível' : missingAny(...v) ? 'parcial' : staleAny(...v) ? 'desatualizado' : 'em aberto';
  const noteOf = (...v: SourceView<unknown>[]) =>
    staleAny(...v) ? 'A última atualização falhou: o número vem de uma consulta anterior e pode ter mudado.' : missingAny(...v) ? 'Parte das fontes não respondeu: o número pode estar incompleto.' : undefined;

  // P0: não há detecção automática: indisponível, nunca "0 incidentes"
  const critical: OpsCard = {
    priority: 0,
    value: null,
    limited: true,
    stale: false,
    state: 'indisponível',
    note: 'Monitoramento automático ainda indisponível: não dá para afirmar que não há nenhum incidente crítico.',
    rows: [],
    unreadNotifications: unread('p0'),
    occurrences: [],
  };

  // P1 operacional: denúncia grave aberta, backup mais recente com falha, e-mail falhando
  const urgentRows: OpsBreakdown[] = [];
  let urgentKnown = 0;
  let urgentSources = 0;
  if (rep.data) {
    urgentSources++;
    urgentKnown += rep.data.grave;
    if (rep.data.grave) urgentRows.push({ label: 'Denúncias graves abertas', n: rep.data.grave, tab: 'open' });
  }
  if (sys.data) {
    urgentSources++;
    const b = backupFailing(sys.data) ? 1 : 0;
    const m = emailFailing(sys.data) ? 1 : 0;
    urgentKnown += b + m;
    if (b) urgentRows.push({ label: 'Último backup falhou', n: 1, tab: 'system' });
    if (m) urgentRows.push({ label: 'E-mails falhando', n: 1, tab: 'system' });
  }
  const uv = [rep, sys];
  const urgentValue = urgentSources === 0 ? null : urgentKnown;
  const urgent: OpsCard = {
    priority: 1,
    value: urgentValue,
    limited: missingAny(...uv) || staleAny(...uv),
    stale: staleAny(...uv),
    state: stateOf(urgentValue, ...uv),
    note: noteOf(...uv),
    rows: urgentRows,
    unreadNotifications: unread('p1'),
    occurrences: [],
  };

  // P2 operacional: denúncias comuns, chamados aguardando a equipe, apoios para conferir, limites do plano (sem contar a mesma coisa duas vezes)
  const pendRows: OpsBreakdown[] = [];
  let pendKnown = 0;
  let pendSources = 0;
  if (rep.data) {
    pendSources++;
    const common = rep.data.open - rep.data.grave;
    pendKnown += common;
    if (common) pendRows.push({ label: 'Denúncias abertas', n: common, tab: 'open' });
  }
  if (sup.data) {
    pendSources++;
    pendKnown += sup.data.open;
    if (sup.data.open) pendRows.push({ label: 'Chamados aguardando a equipe', n: sup.data.open, tab: 'support' });
  }
  if (apo.data) {
    pendSources++;
    pendKnown += apo.data.totals.pending;
    if (apo.data.totals.pending) pendRows.push({ label: 'Apoios para conferir', n: apo.data.totals.pending, tab: 'apoio' });
  }
  if (cap.data) {
    pendSources++;
    pendKnown += cap.data.warnings.length;
    if (cap.data.warnings.length) pendRows.push({ label: 'Limites do plano acima de 80%', n: cap.data.warnings.length, tab: 'system' });
  }
  const pv = [rep, sup, apo, cap];
  const pendValue = pendSources === 0 ? null : pendKnown;
  const pending: OpsCard = {
    priority: 2,
    value: pendValue,
    limited: missingAny(...pv) || staleAny(...pv),
    stale: staleAny(...pv),
    state: stateOf(pendValue, ...pv),
    note: noteOf(...pv),
    rows: pendRows,
    unreadNotifications: unread('p2'),
    occurrences: [],
  };
  return [critical, urgent, pending];
}

/**
 * "Tudo em dia" só quando TODAS as fontes de P1/P2 têm consulta atual (fresh) e nada está em aberto. Dado antigo, parcial,
 * carregando ou indisponível nunca sustentam a mensagem, mesmo com cache recente.
 */
export function allClear(s: OpsSources): boolean {
  const occ = s.occ ? view(s.occ) : null;
  if (occ?.status === 'stale') return false; // a última atualização das ocorrências falhou: não sustenta "Tudo em dia"
  if (occ?.status === 'fresh' && occ.data) {
    // com ocorrências: nada aberto em P0–P2 e as fontes de ENTIDADE (denúncias, chamados, apoios) com consulta atual
    const ent = occ.data.coverage.filter((d) => ['reports', 'support', 'apoio'].includes(d.id));
    return ent.every((d) => d.state !== 'unavailable') && occ.data.counts.open[0] + occ.data.counts.open[1] + occ.data.counts.open[2] === 0;
  }
  const need = [view(s.reports), view(s.system), view(s.support), view(s.apoio), view(s.capacity)];
  if (!need.every((v) => v.status === 'fresh')) return false;
  const [, urgent, pending] = buildCards(s);
  return urgent.value === 0 && pending.value === 0;
}

export type PlatformKind = 'loading' | 'ok' | 'issues' | 'partial' | 'unknown' | 'stale';
export interface PlatformStatus {
  kind: PlatformKind;
  /** frase curta (cabe numa linha no celular) */
  title: string;
  /** explicação completa (só na expansão) */
  detail: string;
  problems: string[];
  /** quando foi a última consulta bem-sucedida dos dados usados */
  updatedAt: number | null;
}
const STALE_MS = 10 * 60_000;

/**
 * Status da plataforma a partir do que foi CONSULTADO (capacidade e sistema). "Serviço acessível" quer dizer só isso:
 * o servidor respondeu e nenhum dado consultado (todos com consulta ATUAL) indica problema. NÃO prova que tudo funciona.
 * Consulta que falhou depois de um sucesso conta como "dados desatualizados", nunca como "acessível".
 */
export function platformStatus(s: Pick<OpsState, 'capacity' | 'system'>, now = Date.now()): PlatformStatus {
  const c = view(s.capacity);
  const y = view(s.system);
  const times = [c.at, y.at].filter((t): t is number => typeof t === 'number');
  const updatedAt = times.length ? Math.min(...times) : null;
  if (c.status === 'loading' && y.status === 'loading') return { kind: 'loading', title: 'Consultando…', detail: 'Buscando os dados da plataforma.', problems: [], updatedAt };
  if (!c.data && !y.data) return { kind: 'unknown', title: 'Estado desconhecido', detail: 'Não foi possível consultar a capacidade nem o sistema. Isso não quer dizer que esteja tudo bem.', problems: [], updatedAt };
  const problems: string[] = [];
  if (c.data) problems.push(...c.data.warnings.map((w) => `Limite do plano: ${w}`));
  if (backupFailing(y.data)) problems.push('O último backup falhou');
  if (emailFailing(y.data)) problems.push('O envio de e-mails está falhando');
  const missing = [!c.data && 'capacidade', !y.data && 'sistema'].filter(Boolean) as string[];
  const stale = [c.status === 'stale' && 'capacidade', y.status === 'stale' && 'sistema'].filter(Boolean) as string[];
  const old = updatedAt !== null && now - updatedAt > STALE_MS;
  if (problems.length) return { kind: 'issues', title: 'Problemas detectados', detail: `${problems.length} ponto(s) pedem atenção.${stale.length ? ` (A atualização de ${stale.join(' e ')} falhou: o dado pode ter mudado.)` : ''}`, problems, updatedAt };
  if (missing.length) return { kind: 'partial', title: 'Consulta parcial', detail: `Sem resposta de: ${missing.join(', ')}. O que foi consultado não mostra problemas.`, problems: [], updatedAt };
  if (stale.length || old) return { kind: 'stale', title: 'Dados desatualizados', detail: stale.length ? `A atualização de ${stale.join(' e ')} falhou; o que aparece vem de uma consulta anterior.` : 'A última consulta bem-sucedida tem mais de 10 minutos.', problems: [], updatedAt };
  return { kind: 'ok', title: 'Serviço acessível', detail: 'O servidor respondeu e capacidade, backups e e-mail não indicam problemas. Isto não garante que cada recurso esteja funcionando.', problems: [], updatedAt };
}

/** O destaque do Início: sempre baseado em dado real e dito com honestidade (ativo x aviso recebido). */
export interface Highlight {
  /** `active`: a entidade real continua em aberto agora; `received`: só há um aviso recebido (não dá para confirmar que continua aberto) */
  kind: 'active' | 'received';
  priority: 0 | 1;
  title: string;
  text: string;
  /** aba do painel completo para investigar (incidente ativo) */
  tab?: string;
  /** notificação a abrir (aviso recebido) */
  notificationId?: string;
  /** ocorrência a abrir (problema ativo detectado) */
  occurrenceId?: string;
}
export function buildHighlight(s: OpsSources, unreadP0?: { id: string; title: string; body: string }): Highlight | null {
  // 0) com a central de operações: o problema ATIVO mais grave (P0, depois P1) vindo de um detector com consulta atual
  const occ = s.occ ? view(s.occ) : null;
  if (occ?.status === 'fresh' && occ.data) {
    const top = occ.data.items.find((o) => o.priority <= 1);
    if (top) {
      const k = OCCURRENCE_KINDS[top.kind];
      return { kind: 'active', priority: top.priority as 0 | 1, title: k.title, text: `${k.impact} Estado: ${STATE_LABEL[top.state].toLowerCase()}.`, occurrenceId: top.id, tab: k.tab };
    }
  }
  // 1) aviso crítico (P0) não lido: não existe entidade para confirmar → "aviso recebido", nunca "incidente ativo"
  if (unreadP0) return { kind: 'received', priority: 0, title: unreadP0.title, text: `${unreadP0.body} É um aviso recebido: ainda não dá para confirmar que o problema continua aberto.`, notificationId: unreadP0.id };
  // 2) P1 real e ABERTO agora (entidades com consulta atual)
  const rep = view(s.reports);
  if (rep.status === 'fresh' && rep.data && rep.data.grave > 0) return { kind: 'active', priority: 1, title: rep.data.grave === 1 ? 'Denúncia grave aguardando análise' : `${rep.data.grave} denúncias graves aguardando análise`, text: 'Denúncia de motivo grave ainda em aberto. Abra a fila para analisar.', tab: 'open' };
  const sys = view(s.system);
  if (sys.status === 'fresh' && backupFailing(sys.data)) return { kind: 'active', priority: 1, title: 'O último backup falhou', text: 'O backup mais recente não foi concluído. Veja os detalhes em Sistema.', tab: 'system' };
  if (sys.status === 'fresh' && emailFailing(sys.data)) return { kind: 'active', priority: 1, title: 'O envio de e-mails está falhando', text: 'Houve erro depois do último envio bem-sucedido. Veja os detalhes em Sistema.', tab: 'system' };
  return null;
}

export type Period = 'today' | '7' | '30';
export interface Indicator {
  id: 'signups' | 'active' | 'voice' | 'apoio';
  label: string;
  /** null = indisponível neste período/fonte */
  value: number | null;
  hint: string;
  spark: number[] | null;
  /** o que o gráfico representa, quando difere do número (ex.: ativos por dia x pessoas únicas) */
  sparkNote?: string;
}

const spFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
const spDay = (d: Date | string) => spFmt.format(typeof d === 'string' ? new Date(d) : d);
/** Os últimos `n` dias no fuso de São Paulo (hoje primeiro). Calculado do relógio, sem depender da fonte de estatísticas. O Brasil não usa horário de verão. */
export const lastSpDays = (n: number, now = Date.now()) => Array.from({ length: n }, (_, i) => spDay(new Date(now - i * 86_400_000)));

/**
 * Semântica (docs/FOUNDER-CENTER-DESIGN.md §3):
 *  - Novas contas: soma diária de cadastros (fuso de São Paulo, como o painel de números).
 *  - Pessoas ativas: pessoas ÚNICAS. Hoje = contas com atividade hoje; 7/30 dias = contas distintas com atividade na janela
 *    (totals.active7/active30). NUNCA a soma dos "ativos por dia". O gráfico é a série de ativos POR DIA (não soma ao número).
 *  - Entradas em call: soma de entradas em canal de voz (não é número de calls nem de pessoas).
 *  - Apoios confirmados: confirmados pela equipe na janela, calculada do relógio (não depende das estatísticas). Sem valores.
 */
export function buildIndicators(stats: Stats | undefined, apoio: ApoioInfo | undefined, period: Period, now = Date.now()): Indicator[] {
  const n = period === 'today' ? 1 : Number(period);
  const days = stats?.days.slice(-n) ?? [];
  const sum = (k: string) => days.reduce((a, d) => a + (d[k] ?? 0), 0);
  const series = (k: string) => (stats && n > 1 && days.length === n ? days.map((d) => d[k] ?? 0) : null);
  const hide = (v: number[] | null) => (v && v.some((x) => x > 0) ? v : null);
  const window = lastSpDays(n, now); // hoje primeiro
  const conf = apoio?.supporters.filter((x) => x.status === 'confirmed' && x.confirmedAt) ?? [];
  const confDays = conf.map((x) => spDay(x.confirmedAt!));
  const apoioSeries = n > 1 ? [...window].reverse().map((d) => confDays.filter((c) => c === d).length) : null;
  const label = period === 'today' ? 'hoje' : `últimos ${n} dias`;
  const active = !stats ? null : period === 'today' ? (days[days.length - 1]?.active_user ?? 0) : period === '7' ? stats.totals.active7 : stats.totals.active30;
  return [
    { id: 'signups', label: 'Novas contas', value: stats ? sum('signup') : null, hint: label, spark: hide(series('signup')) },
    { id: 'active', label: 'Pessoas ativas', value: active, hint: `pessoas únicas, ${label}`, spark: hide(series('active_user')), sparkNote: 'Gráfico: ativos por dia (o número é de pessoas únicas no período, não a soma do gráfico).' },
    { id: 'voice', label: 'Entradas em call', value: stats ? sum('voice_join') : null, hint: `entradas em canal de voz, ${label}`, spark: hide(series('voice_join')) },
    { id: 'apoio', label: 'Apoios confirmados', value: apoio ? confDays.filter((c) => window.includes(c)).length : null, hint: `confirmados pela equipe, ${label}`, spark: apoio ? hide(apoioSeries) : null },
  ];
}

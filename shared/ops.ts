/**
 * Central de operações (fase N3): contratos compartilhados. Uma OCORRÊNCIA é um problema operacional ativo (diferente de uma notificação, que é
 * o aviso histórico). O texto de cada tipo vem deste catálogo FECHADO (nunca de dados de pessoas): impacto, ação recomendada e onde resolver.
 */

/** Estados conceituais. Para suporte, denúncias e apoios a fonte da verdade da RESOLUÇÃO é a entidade real (chamado, denúncia, apoio). */
export type OccurrenceState = 'pending' | 'acknowledged' | 'investigating' | 'resolved';
export const OCCURRENCE_STATES: readonly OccurrenceState[] = ['pending', 'acknowledged', 'investigating', 'resolved'];
export const STATE_LABEL: Record<OccurrenceState, string> = { pending: 'Pendente', acknowledged: 'Reconhecido', investigating: 'Em investigação', resolved: 'Resolvido' };

/** Detectada = evidência suficiente; suspeita = sinais abaixo do limiar (não abre ocorrência por si só). */
export type OccurrenceConfidence = 'detected' | 'suspected';
/** Como foi resolvida: por quem tem permissão (manual), porque a entidade real foi resolvida, ou por recuperação comprovada pela própria fonte. */
export type ResolvedSource = 'manual' | 'entity' | 'recovery';

export const OCCURRENCE_KIND_NAMES = ['report', 'support', 'apoio', 'email', 'backup', 'capacity', 'storage'] as const;
export type OccurrenceKind = (typeof OCCURRENCE_KIND_NAMES)[number];

export interface KindInfo {
  /** serviço afetado (texto curto) */
  service: string;
  category: 'reports' | 'support' | 'apoio' | 'infra' | 'backups';
  /** título genérico (nunca assunto, nomes ou detalhes) */
  title: string;
  /** impacto conhecido ou potencial */
  impact: string;
  /** ação recomendada */
  action: string;
  /** aba do painel completo onde está o trabalho real (lista fechada) */
  tab: string;
  /** `entity`: resolve pelo fluxo real da entidade; `technical`: pode ser resolvida aqui (com motivo) */
  source: 'entity' | 'technical';
  /** rótulo do grupo na central de operações */
  rowLabel: string;
}

export const OCCURRENCE_KINDS: Record<OccurrenceKind, KindInfo> = {
  report: { service: 'Moderação', category: 'reports', title: 'Denúncia aguardando análise', impact: 'Conteúdo ou conta denunciada continua ativo até a equipe analisar.', action: 'Abra a fila de denúncias, analise a cópia da prova e resolva ou descarte.', tab: 'open', source: 'entity', rowLabel: 'Denúncias abertas' },
  support: { service: 'Suporte', category: 'support', title: 'Chamado aguardando a equipe', impact: 'Uma pessoa aguarda resposta da equipe.', action: 'Abra o chamado e responda; ele sai da lista quando a equipe responde.', tab: 'support', source: 'entity', rowLabel: 'Chamados aguardando a equipe' },
  apoio: { service: 'Programa de apoio', category: 'apoio', title: 'Apoio aguardando conferência', impact: 'Uma pessoa informou o Pix e aguarda a confirmação do selo.', action: 'Confira o Pix no extrato e confirme (ou ignore) no painel de apoios.', tab: 'apoio', source: 'entity', rowLabel: 'Apoios para conferir' },
  email: { service: 'E-mail', category: 'infra', title: 'Envio de e-mails falhando', impact: 'Códigos de confirmação, recuperação de senha e avisos podem não chegar às pessoas.', action: 'Veja o último erro em Sistema e confira a chave e o remetente do provedor de e-mail.', tab: 'system', source: 'technical', rowLabel: 'E-mails falhando' },
  backup: { service: 'Backups', category: 'backups', title: 'Falha no backup', impact: 'Sem backup recente, uma perda de dados seria difícil de recuperar.', action: 'Veja o erro em Sistema, confira a chave de backup e rode um backup manual.', tab: 'system', source: 'technical', rowLabel: 'Backup com falha' },
  capacity: { service: 'Plano de hospedagem', category: 'infra', title: 'Limite do plano acima de 80%', impact: 'Perto do limite, o serviço pode ficar lento ou parar de aceitar novos dados.', action: 'Veja qual limite em Sistema e o guia de capacidade; libere espaço ou aumente o plano.', tab: 'system', source: 'technical', rowLabel: 'Limites do plano' },
  storage: { service: 'Banco de dados', category: 'infra', title: 'Armazenamento do banco quase cheio', impact: 'Com o banco cheio, novas mensagens e contas deixam de ser gravadas.', action: 'Libere espaço (limpeza de dados antigos) ou aumente o plano do banco com urgência.', tab: 'system', source: 'technical', rowLabel: 'Banco quase cheio' },
};
export const isOccurrenceKind = (k: unknown): k is OccurrenceKind => typeof k === 'string' && (OCCURRENCE_KIND_NAMES as readonly string[]).includes(k);

export interface Occurrence {
  id: string;
  kind: OccurrenceKind;
  service: string;
  category: string;
  priority: 0 | 1 | 2 | 3 | 4;
  state: OccurrenceState;
  confidence: OccurrenceConfidence;
  /** id seguro da entidade (chamado, denúncia, apoio); nunca dados de pessoas */
  entityId: string | null;
  firstAt: string;
  lastAt: string;
  /** falhas/ocorrências relacionadas (1 para uma entidade; N para falhas agrupadas) */
  count: number;
  reopenCount: number;
  ackAt: string | null;
  ackBy: string | null;
  assignee: string | null;
  investigatingAt: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  resolvedSource: ResolvedSource | null;
  resolutionReason: string | null;
}

export type OccurrenceAction = 'opened' | 'failure' | 'acknowledged' | 'investigating' | 'released' | 'resolved' | 'reopened' | 'recovered' | 'escalated';
export const ACTION_LABEL: Record<OccurrenceAction, string> = {
  opened: 'Ocorrência aberta',
  failure: 'Nova falha registrada',
  acknowledged: 'Reconhecida',
  investigating: 'Investigação assumida',
  released: 'Investigação devolvida',
  resolved: 'Resolvida',
  reopened: 'Reaberta (o problema voltou)',
  recovered: 'Recuperação comprovada',
  escalated: 'Prioridade elevada',
};
export interface OccurrenceEvent {
  at: string;
  action: OccurrenceAction;
  actor: string | null;
  fromState: OccurrenceState | null;
  toState: OccurrenceState | null;
  reason: string | null;
}

/** Cobertura do monitoramento: o que é vigiado de verdade e o que NÃO é (nunca "0 críticos" como prova de ausência quando incompleto). */
export type DetectorState = 'ok' | 'detected' | 'suspected' | 'unavailable';
export interface Detector {
  id: string;
  label: string;
  state: DetectorState;
  /** por que está indisponível / o que a suspeita significa */
  detail: string | null;
  /** esta fonte pode gerar P0 */
  critical: boolean;
}
export interface OpsOverview {
  items: Occurrence[];
  /** total que existe no servidor e se a lista veio LIMITADA (200 em aberto; 50 resolvidas nos últimos 30 dias): nunca apresentar como completa */
  total: number;
  limited: boolean;
  counts: { open: [number, number, number, number, number]; pending: number; acknowledged: number; investigating: number };
  coverage: Detector[];
  /** todos os detectores que poderiam gerar P0 estão ativos? (false = cobertura parcial) */
  criticalCoverageComplete: boolean;
  generatedAt: string;
}
export interface OccurrenceDetail extends Occurrence {
  history: OccurrenceEvent[];
}

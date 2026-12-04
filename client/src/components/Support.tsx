import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, LifeBuoy as Buoy, RotateCcw, Send } from 'lucide-react';
import type { SupportCategory, SupportTicket } from '../../../shared/types';
import { api, ApiError } from '../lib/api';
import { askConfirm } from '../lib/ask';
import { onSocketReady } from '../lib/socket';
import { desktop } from '../lib/desktop';
import { closeModal, toast, useApp } from '../store/app';
import { Modal, useSubmit } from './Modals';
import { Avatar } from './Avatar';
import { DiagnosticsView, FindingsList } from './CallReport';
import { type CallDiagnostics, explain } from '../voice/diagnostics';
import { uuidv4 } from '../lib/uuid';

const isDiagnostics = (d: unknown): d is CallDiagnostics => !!d && typeof d === 'object' && (d as { v?: number }).v === 1 && Array.isArray((d as CallDiagnostics).peers);

export const SUPPORT_CATEGORIES: { id: SupportCategory; label: string }[] = [
  { id: 'call', label: 'Voz, call ou transmissão' },
  { id: 'bug', label: 'Algo quebrou / deu erro' },
  { id: 'account', label: 'Minha conta (senha, e-mail, segurança)' },
  { id: 'question', label: 'Dúvida de como usar' },
  { id: 'idea', label: 'Sugestão' },
  { id: 'other', label: 'Outro assunto' },
];
const catLabel = (id: string) => SUPPORT_CATEGORIES.find((c) => c.id === id)?.label ?? id;
// open = a equipe precisa responder · answered = a equipe respondeu e aguarda a PESSOA · closed = encerrado
const STATUS: Record<SupportTicket['status'], string> = { open: 'Aguardando a equipe', answered: 'Respondido: aguardando você', closed: 'Encerrado' };
const ADMIN_STATUS: Record<SupportTicket['status'], string> = { open: 'Aguardando a equipe', answered: 'Aguardando a pessoa', closed: 'Encerrado' };

/** Rascunhos POR CHAMADO (nunca vazam para outro atendimento) e id de envio estável até o servidor confirmar (sem mensagem duplicada). */
const drafts = new Map<string, string>();
const sendIds = new Map<string, string>();
const sendId = (key: string) => {
  let id = sendIds.get(key);
  if (!id) sendIds.set(key, (id = uuidv4()));
  return id;
};
const SYNC_EVENTS = ['resenha:support-update', 'resenha:support-sync'] as const;
const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Informação técnica básica (só com a permissão da pessoa): ajuda a entender problemas de call e transmissão. */
async function deviceInfo() {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'outro';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'outro';
  let app = 'navegador';
  if (desktop) app = `app de Windows ${(await desktop.getSettings().catch(() => null))?.version ?? ''}`.trim();
  return `${app} · ${browser} · ${os}`;
}

export function SupportModal({ ticketId }: { ticketId?: string } = {}) {
  const [tickets, setTickets] = useState<SupportTicket[] | null>(null);
  const [view, setView] = useState<'list' | 'new' | string>(ticketId ?? 'list');
  const load = () =>
    api<{ tickets: SupportTicket[] }>('/support').then(
      (r) => {
        setTickets(r.tickets);
        if (!r.tickets.length) setView((v) => (v === 'list' ? 'new' : v));
      },
      (e) => toast(e.message),
    );
  useEffect(() => {
    void load();
    // atualiza sozinho: resposta da equipe, ação em outro aparelho e reconexão (sem polling)
    const onUpdate = () => void load();
    for (const ev of SYNC_EVENTS) window.addEventListener(ev, onUpdate);
    const off = onSocketReady(() => void load());
    const onVisible = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      for (const ev of SYNC_EVENTS) window.removeEventListener(ev, onUpdate);
      off();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const open = tickets?.find((t) => t.id === view);
  if (open) return <TicketThread key={open.id} ticket={open} onBack={() => setView('list')} onChange={load} onNew={() => setView('new')} />;
  if (view === 'new')
    return (
      <NewTicket
        canGoBack={!!tickets?.length}
        onBack={() => setView('list')}
        onCreated={(t) => {
          void load();
          setView(t.id);
        }}
      />
    );

  return (
    <Modal title="Suporte" wide>
      <p className="muted">Fale direto com a equipe do Resenha. A resposta aparece aqui, no celular (se ligou as notificações) e no seu e-mail.</p>
      {!tickets && <p className="muted">Carregando…</p>}
      <ul className="ticket-list">
        {tickets?.map((t) => (
          <li key={t.id}>
            <button className={`ticket-item${t.unread ? ' unread' : ''}`} onClick={() => setView(t.id)}>
              <span className="ticket-subject ellipsis">
                {t.unread && <span className="dot" aria-label="Resposta nova" />} {t.subject}
              </span>
              <span className={`ticket-status ${t.status}`}>{t.unread ? 'Resposta nova' : STATUS[t.status]}</span>
              <span className="muted small">
                {catLabel(t.category)} · {when(t.updatedAt)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="modal-actions">
        <a className="btn ghost" href="/suporte" target="_blank" rel="noopener">
          Dúvidas comuns
        </a>
        <button className="btn primary" onClick={() => setView('new')}>
          Novo chamado
        </button>
      </div>
    </Modal>
  );
}

function NewTicket({ canGoBack, onBack, onCreated }: { canGoBack: boolean; onBack(): void; onCreated(t: SupportTicket): void }) {
  const [category, setCategory] = useState<SupportCategory>('call');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [sendDevice, setSendDevice] = useState(true);
  const { busy, error, submit } = useSubmit(async () => {
    const r = await api<{ ticket: SupportTicket }>('/support', {
      body: { category, subject: subject.trim(), message: message.trim(), device: sendDevice ? await deviceInfo() : undefined },
    });
    toast('Chamado aberto! A equipe vai responder por aqui.');
    onCreated(r.ticket);
  });
  return (
    <Modal title="Novo chamado">
      <form className="form" onSubmit={submit}>
        <label>
          Assunto
          <select value={category} onChange={(e) => setCategory(e.target.value as SupportCategory)}>
            {SUPPORT_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Título
          <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={100} required placeholder="Ex.: minha transmissão trava no Valorant" />
        </label>
        <label>
          O que aconteceu?
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={6}
            maxLength={4000}
            required
            placeholder="Conte o que você fez, o que esperava e o que aconteceu. Se tiver, diga o horário."
          />
        </label>
        <label className="check">
          <input type="checkbox" checked={sendDevice} onChange={(e) => setSendDevice(e.target.checked)} />
          Mandar junto o tipo de aparelho (navegador ou versão do app). Ajuda a resolver problemas de call.
        </label>
        <p className="muted small">Nunca mande senha nem códigos de verificação: a equipe do Resenha nunca pede isso.</p>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          {canGoBack ? (
            <button type="button" className="btn ghost" onClick={onBack}>
              Voltar
            </button>
          ) : (
            <button type="button" className="btn ghost" onClick={closeModal}>
              Cancelar
            </button>
          )}
          <button className="btn primary" disabled={busy || subject.trim().length < 3 || message.trim().length < 3}>
            Enviar
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Uma conversa de atendimento: balões alinhados por remetente (a minha à direita), horários e eventos (funcionou, reaberto, encerrado). */
export function Conversation({ ticket, viewer }: { ticket: SupportTicket; viewer: 'user' | 'team' }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [ticket.id, ticket.messages.length]);
  return (
    <div className="chat" ref={box} role="log" aria-label="Conversa do chamado" aria-live="polite">
      {ticket.messages.map((m) => {
        if (m.kind === 'solved' || m.kind === 'closed_by_team')
          return (
            <div key={m.id} className={`chat-event ${m.kind}`}>
              {m.kind === 'solved' ? (viewer === 'user' ? 'Você confirmou que funcionou.' : 'A pessoa confirmou que funcionou.') : 'A equipe encerrou este chamado.'}
              <span className="muted small"> · {when(m.createdAt)}</span>
            </div>
          );
        const mine = (viewer === 'team') === m.fromTeam;
        return (
          <div key={m.id} className={`chat-msg ${mine ? 'mine' : 'theirs'}${m.fromTeam ? ' team' : ''}`}>
            <div className="chat-head">
              {m.fromTeam ? (
                <>
                  <Buoy size={14} /> <strong>Equipe do Resenha</strong>
                </>
              ) : (
                <>
                  <Avatar user={ticket.user} size={16} /> <strong>{viewer === 'user' ? 'Você' : ticket.user.displayName}</strong>
                </>
              )}
              <span className="muted small">{when(m.createdAt)}</span>
            </div>
            {m.kind === 'still_needs_help' && <span className="chat-tag">Ainda preciso de ajuda</span>}
            {m.kind === 'reopened' && <span className="chat-tag">Chamado reaberto</span>}
            <p>{m.body}</p>
          </div>
        );
      })}
    </div>
  );
}
/** compatibilidade: a lista de mensagens (versão antiga) agora é a conversa */
export const TicketMessages = ({ ticket }: { ticket: SupportTicket }) => <Conversation ticket={ticket} viewer="team" />;

const errMsg = (e: unknown) => (e instanceof ApiError && e.status === 0 ? 'Sem conexão: tente de novo.' : (e as Error).message || 'Não foi possível enviar.');

function TicketThread({ ticket, onBack, onChange, onNew }: { ticket: SupportTicket; onBack(): void; onChange(): void; onNew(): void }) {
  const [reply, setReply] = useState(() => drafts.get(ticket.id) ?? '');
  const [intent, setIntent] = useState<'reply' | 'need-help' | 'reopen'>('reply');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const closed = ticket.status === 'closed';
  const teamAnswered = ticket.status === 'answered';
  const setDraft = (v: string) => {
    setReply(v);
    drafts.set(ticket.id, v);
  };
  useEffect(() => {
    if (!ticket.unread) return;
    void api(`/support/${ticket.id}/read`, { body: {} }).then(() => {
      useApp.setState((s) => ({ supportUnread: Math.max(0, s.supportUnread - 1) }));
      onChange();
    });
  }, [ticket.id, ticket.unread]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Envia como mensagem comum, "ainda preciso de ajuda" ou reabertura. O mesmo id de envio vale até o servidor confirmar (sem duplicar). */
  async function send() {
    const text = reply.trim();
    if (busy || text.length < 3) return;
    const key = `${ticket.id}:${intent}`;
    setBusy(true);
    setError(null);
    try {
      const path = intent === 'need-help' ? 'need-help' : intent === 'reopen' ? 'reopen' : 'messages';
      await api(`/support/${ticket.id}/${path}`, { body: { message: text, clientId: sendId(key) } });
      sendIds.delete(key);
      drafts.delete(ticket.id);
      setReply('');
      setIntent('reply');
      onChange();
    } catch (e) {
      setError(errMsg(e));
      if (e instanceof ApiError && e.status === 409) onChange(); // o chamado mudou (ex.: encerrado em outro aparelho): atualiza a tela
    } finally {
      setBusy(false);
    }
  }
  async function worked() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/support/${ticket.id}/resolve`, { body: {} });
      toast('Que bom! Chamado encerrado.');
      onChange();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  const startIntent = (i: 'need-help' | 'reopen') => {
    setIntent(i);
    setTimeout(() => field.current?.focus(), 50);
  };
  const closedBy = ticket.closedBy === 'team' ? 'pela equipe' : 'por você';

  return (
    <Modal title={ticket.subject} wide>
      <button className="link-btn small" onClick={onBack}>
        <ArrowLeft size={14} /> Meus chamados
      </button>
      <p className={`ticket-banner ${ticket.status}`} role="status">
        {STATUS[ticket.status]}
        {closed && ticket.closedAt ? ` ${closedBy} em ${when(ticket.closedAt)}` : ''}
      </p>
      <Conversation ticket={ticket} viewer="user" />
      {isDiagnostics(ticket.diagnostics) && (
        <details className="diag-details">
          <summary>Diagnóstico da call anexado</summary>
          <FindingsList findings={explain(ticket.diagnostics)} />
        </details>
      )}
      {closed ? (
        intent === 'reopen' ? null : ticket.canReopen ? (
          <div className="chat-actions">
            <p className="muted small">Se o problema voltou, reabra este chamado: a conversa anterior continua aqui e a equipe volta a ver o chamado.</p>
            <button className="btn primary" onClick={() => startIntent('reopen')}>
              <RotateCcw size={16} /> Reabrir chamado
            </button>
          </div>
        ) : (
          <div className="chat-actions">
            <p className="muted small">Este chamado não pode mais ser reaberto (limite de reaberturas ou de dias). A conversa fica guardada aqui.</p>
            <button className="btn primary" onClick={onNew}>
              Abrir um novo chamado
            </button>
          </div>
        )
      ) : (
        teamAnswered &&
        intent === 'reply' && (
          <div className="chat-actions" aria-label="Depois da resposta da equipe">
            <p className="muted small">A equipe respondeu. Isso resolveu?</p>
            <div className="chat-actions-row">
              <button className="btn primary" disabled={busy} onClick={() => void worked()}>
                <Check size={16} /> Funcionou!
              </button>
              <button className="btn" disabled={busy} onClick={() => startIntent('need-help')}>
                Ainda preciso de ajuda
              </button>
            </div>
          </div>
        )
      )}
      {(!closed || intent === 'reopen') && (
        <form
          className="chat-composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <label>
            <span className="sr-only">Responder</span>
            <textarea
              ref={field}
              aria-label="Responder"
              value={reply}
              onChange={(e) => setDraft(e.target.value)}
              rows={3}
              maxLength={4000}
              placeholder={intent === 'need-help' ? 'Explique o que ainda não funcionou' : intent === 'reopen' ? 'Explique o que voltou a acontecer' : 'Escreva sua resposta'}
            />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="modal-actions">
            {intent !== 'reply' && (
              <button type="button" className="btn ghost" onClick={() => setIntent('reply')}>
                Cancelar
              </button>
            )}
            <button className="btn primary" disabled={busy || reply.trim().length < 3}>
              <Send size={14} /> {intent === 'reopen' ? 'Reabrir e enviar' : intent === 'need-help' ? 'Enviar: ainda preciso de ajuda' : 'Enviar'}
            </button>
          </div>
        </form>
      )}
      {closed && error && intent !== 'reopen' && <p className="error" role="alert">{error}</p>}
    </Modal>
  );
}

type AdminFilter = 'open' | 'answered' | 'closed' | 'all';
const FILTER_LABEL: Record<AdminFilter, string> = { open: 'Aguardando a equipe', answered: 'Aguardando a pessoa', closed: 'Encerrados', all: 'Todos' };

/**
 * Painel da equipe → Suporte: conversa por chamado. "Aguardando a equipe" = precisa de resposta; "Aguardando a pessoa" = a equipe já
 * respondeu (não é pendência da equipe, mas continua consultável). Rascunhos isolados por chamado, envio sem duplicar e atualização
 * em tempo real (evento support:changed). `ticketId`: abre direto um chamado (vindo do Founder Center ou de uma notificação).
 */
export function AdminSupport({ ticketId }: { ticketId?: string } = {}) {
  const [status, setStatus] = useState<AdminFilter>(ticketId ? 'all' : 'open');
  const [tickets, setTickets] = useState<SupportTicket[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(ticketId ?? null);
  const [counts, setCounts] = useState<{ open: number; answered: number } | null>(null);
  const [text, setText] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const openRef = useRef(openId);
  openRef.current = openId;

  const load = useCallback(async () => {
    try {
      const [list, c] = await Promise.all([api<{ tickets: SupportTicket[] }>(`/admin/support?status=${status}`), api<{ open: number; answered: number }>('/admin/support/count')]);
      let items = list.tickets;
      // chamado pedido por link/notificação que não está nesta lista (outro filtro): busca direto
      const want = openRef.current;
      if (want && !items.some((t) => t.id === want)) {
        const one = await api<{ ticket: SupportTicket }>(`/admin/support/${want}`).catch(() => null);
        if (one) items = [one.ticket, ...items];
      }
      setTickets(items);
      setCounts(c);
      useApp.setState({ openSupport: c.open });
    } catch (e) {
      toast((e as Error).message);
    }
  }, [status]);
  useEffect(() => {
    setTickets(null);
    void load();
  }, [load]);
  useEffect(() => {
    // tempo real: outro aparelho ou a pessoa mexeram no chamado; reconexão e volta para a aba
    const onChange = () => void load();
    window.addEventListener('resenha:support-admin-update', onChange);
    const off = onSocketReady(() => void load());
    const onVisible = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('resenha:support-admin-update', onChange);
      off();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  const draftOf = (id: string) => text[id] ?? drafts.get(`admin:${id}`) ?? '';
  const setDraft = (id: string, v: string) => {
    setText((x) => ({ ...x, [id]: v }));
    drafts.set(`admin:${id}`, v);
  };

  async function send(t: SupportTicket) {
    const msg = draftOf(t.id).trim();
    if (busy || msg.length < 3) return;
    setBusy(t.id);
    setErrors((e) => ({ ...e, [t.id]: '' }));
    try {
      await api(`/support/${t.id}/messages`, { body: { message: msg, clientId: sendId(`admin:${t.id}`) } });
      sendIds.delete(`admin:${t.id}`);
      drafts.delete(`admin:${t.id}`);
      setText((x) => ({ ...x, [t.id]: '' }));
      toast('Resposta enviada.');
      void load();
    } catch (err) {
      setErrors((e) => ({ ...e, [t.id]: errMsg(err) }));
      if (err instanceof ApiError && err.status === 409) void load();
    } finally {
      setBusy(null);
    }
  }
  async function closeIt(t: SupportTicket) {
    if (!(await askConfirm({ title: 'Encerrar este chamado?', message: 'A pessoa será avisada na conversa e poderá reabrir se o problema voltar.', confirmLabel: 'Encerrar' }))) return;
    try {
      await api(`/support/${t.id}/close`, { body: {} });
      void load();
    } catch (e) {
      toast((e as Error).message);
    }
  }

  return (
    <div className="admin-support">
      <div className="search-selects">
        <select aria-label="Situação dos chamados" value={status} onChange={(e) => setStatus(e.target.value as AdminFilter)}>
          {(Object.keys(FILTER_LABEL) as AdminFilter[]).map((f) => (
            <option key={f} value={f}>
              {FILTER_LABEL[f]}
              {counts && f === 'open' ? ` (${counts.open})` : counts && f === 'answered' ? ` (${counts.answered})` : ''}
            </option>
          ))}
        </select>
      </div>
      {tickets?.length === 0 && <p className="muted center">{status === 'open' ? '🎉 Nenhum chamado esperando a equipe.' : 'Nada por aqui.'}</p>}
      <ul className="ticket-list">
        {tickets?.map((t) => {
          const teamBefore = t.messages.some((m) => m.fromTeam);
          const fresh = t.status === 'open' && teamBefore; // a pessoa respondeu depois da equipe
          return (
            <li key={t.id} className="admin-ticket" id={`ticket-${t.id}`}>
              <button className="ticket-item" onClick={() => setOpenId(openId === t.id ? null : t.id)} aria-expanded={openId === t.id}>
                <span className="ticket-subject ellipsis">
                  {fresh && <span className="dot" aria-label="Resposta nova da pessoa" />} {t.subject}
                </span>
                <span className={`ticket-status ${t.status}`}>{fresh ? 'Resposta nova' : ADMIN_STATUS[t.status]}</span>
                <span className="muted small">
                  @{t.user.username} · {catLabel(t.category)} · {when(t.updatedAt)}
                  {t.reopenCount ? ` · reaberto ${t.reopenCount}×` : ''}
                </span>
              </button>
              {openId === t.id && (
                <div className="admin-ticket-body">
                  <Conversation ticket={t} viewer="team" />
                  {isDiagnostics(t.diagnostics) && (
                    <div className="admin-diag">
                      <strong>Diagnóstico da call</strong>
                      <FindingsList findings={explain(t.diagnostics)} />
                      <DiagnosticsView diag={t.diagnostics} />
                    </div>
                  )}
                  {t.status !== 'closed' ? (
                    <div className="chat-composer">
                      <textarea aria-label="Resposta da equipe" value={draftOf(t.id)} onChange={(e) => setDraft(t.id, e.target.value)} rows={3} maxLength={4000} placeholder={`Responder a @${t.user.username} (o chamado passa a aguardar a pessoa)`} />
                      {errors[t.id] && <p className="error" role="alert">{errors[t.id]}</p>}
                      <div className="modal-actions">
                        <button className="btn ghost small" onClick={() => void closeIt(t)}>
                          Encerrar
                        </button>
                        <button className="btn primary small" disabled={busy === t.id || draftOf(t.id).trim().length < 3} onClick={() => void send(t)}>
                          Responder
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="muted small">
                      Encerrado {t.closedBy === 'team' ? 'pela equipe' : 'pela pessoa (Funcionou!)'}
                      {t.closedAt ? ` em ${when(t.closedAt)}` : ''}. Só a pessoa pode reabrir.
                    </p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, LifeBuoy as Buoy, RotateCcw, Search, Send } from 'lucide-react';
import type { SupportCategory, SupportTicket } from '../../../shared/types';
import { api, ApiError } from '../lib/api';
import { askConfirm } from '../lib/ask';
import { onSocketReady } from '../lib/socket';
import { requestId } from '../lib/request-id';
import { desktop } from '../lib/desktop';
import { goHome, toast, useApp } from '../store/app';
import { useSubmit } from './Modals';
import { MobileHeader } from './MobileHeader';
import { Avatar } from './Avatar';
import { DiagnosticsView, FindingsList } from './CallReport';
import { type CallDiagnostics, explain } from '../voice/diagnostics';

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
  if (!id) sendIds.set(key, (id = requestId()));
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

export function SupportPage({ ticketId }: { ticketId?: string } = {}) {
  const [tickets, setTickets] = useState<SupportTicket[] | null>(null);
  const [view, setView] = useState<'list' | 'new' | string>(ticketId ?? 'list');
  const load = () =>
    api<{ tickets: SupportTicket[] }>('/support').then(
      (r) => {
        setTickets(r.tickets);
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
  const creating = view === 'new';
  const backToList = () => setView('list');

  return (
    <section className="user-support-page" aria-label="Suporte">
      <MobileHeader title="Suporte" icon={<Buoy size={19} aria-hidden="true" />} actions={
        <button className="btn ghost small" onClick={() => goHome()}>Voltar ao início</button>
      } />
      <div className={`user-support-layout${open || creating ? ' has-view' : ''}`}>
        <aside className="user-support-list" aria-label="Meus chamados">
          <div className="user-support-list-head">
            <h3>Meus chamados</h3>
            <button className="btn primary small" onClick={() => setView('new')}>Novo chamado</button>
          </div>
          {!tickets && <p className="muted" role="status">Carregando chamados…</p>}
          {tickets?.length === 0 && <p className="muted small">Você ainda não abriu chamados.</p>}
      <ul className="ticket-list">
        {tickets?.map((t) => (
          <li key={t.id}>
            <button className={`ticket-item${t.unread ? ' unread' : ''}`} onClick={() => setView(t.id)} aria-current={open?.id === t.id ? 'true' : undefined}>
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
          <a className="btn ghost small" href="/suporte" target="_blank" rel="noopener">Dúvidas comuns</a>
        </aside>
        <section className="user-support-content" aria-label={creating ? 'Formulário de chamado' : 'Detalhes do chamado'}>
          {open ? (
            <TicketThread key={open.id} ticket={open} onBack={backToList} onChange={load} onNew={() => setView('new')} />
          ) : creating ? (
            <NewTicket
              onBack={backToList}
              onCreated={(t) => {
                setTickets((current) => [t, ...(current ?? []).filter((item) => item.id !== t.id)]);
                setView(t.id);
                void load();
              }}
            />
          ) : (
            <div className="user-support-empty">
              <Buoy size={28} aria-hidden="true" />
              <h3>Como podemos ajudar?</h3>
              <p className="muted">Abra um chamado ou selecione uma conversa para acompanhar a resposta da equipe.</p>
            </div>
          )}
        </section>
      </div>
    </section>
  );
}

function NewTicket({ onBack, onCreated }: { onBack(): void; onCreated(t: SupportTicket): void }) {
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
      <form className="form user-support-new" onSubmit={submit}>
        <h3>Novo chamado</h3>
        <p className="muted">Conte o que aconteceu. Você poderá acompanhar a resposta em Meus chamados.</p>
        <div className="user-support-fields">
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
        </div>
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
          Incluir o tipo de aparelho e a versão do navegador ou do app
        </label>
        <p className="muted small">Nunca envie senhas ou códigos de verificação.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onBack}>Cancelar</button>
          <button className="btn primary" disabled={busy || subject.trim().length < 3 || message.trim().length < 3}>
            Enviar
          </button>
        </div>
      </form>
  );
}

/** Uma conversa de atendimento: balões alinhados por remetente (a minha à direita), horários e eventos (funcionou, reaberto, encerrado). */
export function Conversation({ ticket, viewer }: { ticket: SupportTicket; viewer: 'user' | 'team' }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [ticket.id, ticket.messages.length]);
  return (
    <div className="support-thread-log" ref={box} role="log" aria-label="Conversa do chamado" aria-live="polite">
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
  const [wantsToReopen, setWantsToReopen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const closed = ticket.status === 'closed';
  const canReopen = closed && ticket.closedBy === 'team' && ticket.canReopen;
  const reopening = canReopen && wantsToReopen;
  useEffect(() => {
    if (reopening) field.current?.focus();
  }, [reopening]);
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

  /** O mesmo id de envio vale até o servidor confirmar, inclusive ao reabrir. */
  async function send() {
    const text = reply.trim();
    if (busy || text.length < 3 || (closed && !reopening)) return;
    const path = reopening ? 'reopen' : 'messages';
    const key = `${ticket.id}:${path}`;
    setBusy(true);
    setError(null);
    try {
      await api(`/support/${ticket.id}/${path}`, { body: { message: text, clientId: sendId(key) } });
      sendIds.delete(key);
      drafts.delete(ticket.id);
      setReply('');
      setWantsToReopen(false);
      onChange();
    } catch (e) {
      setError(errMsg(e));
      if (e instanceof ApiError && e.status === 409) onChange(); // o chamado mudou (ex.: encerrado em outro aparelho): atualiza a tela
    } finally {
      setBusy(false);
    }
  }
  const closedBy = ticket.closedBy === 'team' ? 'pela equipe' : 'por você';

  return (
    <div className="user-support-thread">
      <div className="user-support-thread-head">
        <button className="btn ghost small" onClick={onBack}>
          <ArrowLeft size={16} /> Meus chamados
        </button>
        <div className="user-support-thread-meta">
          <h3>{ticket.subject}</h3>
          <span className="muted small">{catLabel(ticket.category)}</span>
          <p className={`ticket-banner ${ticket.status}`} role="status">
        {STATUS[ticket.status]}
        {closed && ticket.closedAt ? ` ${closedBy} em ${when(ticket.closedAt)}` : ''}
          </p>
        </div>
      </div>
      <div className="user-support-history">
      <Conversation ticket={ticket} viewer="user" />
      {isDiagnostics(ticket.diagnostics) && (
        <details className="diag-details">
          <summary>Diagnóstico da call anexado</summary>
          <FindingsList findings={explain(ticket.diagnostics)} />
        </details>
      )}
      </div>
      <div className="user-support-reply">
      {closed && !reopening && (
        <div className="user-support-closed-actions">
          {canReopen ? (
            <button className="btn ghost" onClick={() => setWantsToReopen(true)}>
              <RotateCcw size={16} /> Reabrir chamado
            </button>
          ) : (
            <button className="btn ghost" onClick={onNew}>Abrir novo chamado</button>
          )}
        </div>
      )}
      {(!closed || reopening) && (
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
              placeholder={reopening ? 'Explique o que voltou a acontecer' : 'Escreva sua resposta'}
            />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="modal-actions">
            {reopening && (
              <button type="button" className="btn ghost" onClick={() => setWantsToReopen(false)}>
                Cancelar
              </button>
            )}
            <button className="btn primary" disabled={busy || reply.trim().length < 3}>
              <Send size={14} /> {reopening ? 'Reabrir e enviar' : 'Enviar'}
            </button>
          </div>
        </form>
      )}
      {closed && error && !reopening && <p className="error" role="alert">{error}</p>}
      </div>
    </div>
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
  const [query, setQuery] = useState('');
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

  const selected = tickets?.find((ticket) => ticket.id === openId);
  const needle = query.trim().toLocaleLowerCase('pt-BR');
  const results = tickets?.filter((t) =>
    [t.subject, t.user.username, catLabel(t.category)].some((value) => value.toLocaleLowerCase('pt-BR').includes(needle)),
  );
  return (
    <div className={`admin-support support-desk${selected ? ' has-ticket' : ''}`}>
      <section className="support-inbox" aria-label="Fila de chamados">
        <header className="support-inbox-head">
          <h3>Chamados</h3>
          {counts && <span className="support-pending">{counts.open} {counts.open === 1 ? 'pendente' : 'pendentes'}</span>}
        </header>
        <label className="support-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" aria-label="Buscar chamados carregados" placeholder="Buscar por título, pessoa ou assunto" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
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
      {tickets === null && <p className="muted support-list-message" role="status">Carregando chamados…</p>}
      {results?.length === 0 && <p className="muted support-list-message">{needle ? 'Nenhum chamado corresponde à busca.' : status === 'open' ? 'Nenhum chamado aguardando a equipe.' : 'Nenhum chamado nesta situação.'}</p>}
      <ul className="ticket-list">
        {results?.map((t) => {
          const teamBefore = t.messages.some((m) => m.fromTeam);
          const fresh = t.status === 'open' && teamBefore; // a pessoa respondeu depois da equipe
          return (
            <li key={t.id} className="admin-ticket" id={`ticket-${t.id}`}>
              <button className="ticket-item" onClick={() => setOpenId(t.id)} aria-current={openId === t.id ? 'true' : undefined}>
                <span className="ticket-subject ellipsis">
                  {fresh && <span className="dot" aria-label="Resposta nova da pessoa" />} {t.subject}
                </span>
                <span className={`ticket-status ${t.status}`}>{fresh ? 'Resposta nova' : ADMIN_STATUS[t.status]}</span>
                <span className="muted small">
                  @{t.user.username} · {catLabel(t.category)} · {when(t.updatedAt)}
                  {t.reopenCount ? ` · reaberto ${t.reopenCount}×` : ''}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      </section>
      <section className="support-detail" aria-label="Conversa do chamado">
        {selected ? (
          <>
            <header className="support-detail-head">
              <button className="btn ghost small support-back" onClick={() => setOpenId(null)}><ArrowLeft size={16} /> Chamados</button>
              <div className="support-detail-meta">
                <div><h3>{selected.subject}</h3><p className="muted small">@{selected.user.username} · {catLabel(selected.category)}</p></div>
                <span className={`ticket-status ${selected.status}`}>{ADMIN_STATUS[selected.status]}</span>
              </div>
            </header>
            <div className="admin-ticket-body">
                  <Conversation ticket={selected} viewer="team" />
                  {isDiagnostics(selected.diagnostics) && (
                    <div className="admin-diag">
                      <strong>Diagnóstico da call</strong>
                      <FindingsList findings={explain(selected.diagnostics)} />
                      <DiagnosticsView diag={selected.diagnostics} />
                    </div>
                  )}
                  {selected.status !== 'closed' ? (
                    <div className="chat-composer">
                      <textarea aria-label="Resposta da equipe" value={draftOf(selected.id)} onChange={(e) => setDraft(selected.id, e.target.value)} rows={3} maxLength={4000} placeholder={`Responder a @${selected.user.username} (o chamado passa a aguardar a pessoa)`} />
                      {errors[selected.id] && <p className="error" role="alert">{errors[selected.id]}</p>}
                      <div className="modal-actions">
                        <button className="btn ghost small" onClick={() => void closeIt(selected)}>
                          Encerrar
                        </button>
                        <button className="btn primary small" disabled={busy === selected.id || draftOf(selected.id).trim().length < 3} onClick={() => void send(selected)}>
                          Responder
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="muted small">
                      Encerrado {selected.closedBy === 'team' ? 'pela equipe' : 'pela pessoa (Funcionou!)'}
                      {selected.closedAt ? ` em ${when(selected.closedAt)}` : ''}. Só a pessoa pode reabrir.
                    </p>
                  )}
            </div>
          </>
        ) : (
          <div className="support-detail-empty"><Buoy size={24} aria-hidden="true" /><p>Selecione um chamado para ver a conversa.</p></div>
        )}
      </section>
    </div>
  );
}

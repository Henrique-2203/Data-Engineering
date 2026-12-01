import { Check, Loader2, Lock, Smartphone } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { DeliveryMode, NotificationCategory, NotificationPreference } from '../../../../shared/notifications';
import { ApiError } from '../../lib/api';
import { notificationsApi } from '../../lib/notificationsApi';
import { pushActive, pushSupported } from '../../lib/push';
import { openModal } from '../../store/app';
import { useNotifications } from '../../store/notifications';
import { EngineGate } from './EngineGate';
import { categoryIcon, categoryLabel, Skeleton, StateBox } from './meta';

const MODE_LABEL: Record<DeliveryMode, string> = { immediate: 'Imediato', digest: 'Resumo', center: 'Somente central', off: 'Desligado' };
const MODE_HELP: Record<DeliveryMode, string> = {
  immediate: 'Aviso na hora.',
  digest: 'Sem aviso imediato; por enquanto só na central.',
  center: 'Sem aviso na hora; fica na central de alertas.',
  off: 'Não cria o aviso (não vale para urgentes P1 nem críticos P0).',
};
const ORDER: DeliveryMode[] = ['immediate', 'digest', 'center', 'off'];

/** Agrupadas por finalidade (as categorias vêm do servidor; aqui só a organização visual). */
const GROUPS: { title: string; categories: NotificationCategory[] }[] = [
  { title: 'Segurança e sistema', categories: ['security', 'infra', 'backups', 'stream_health'] },
  { title: 'Comunidade e suporte', categories: ['reports', 'support', 'apoio'] },
  { title: 'Crescimento', categories: ['signups', 'waitlist'] },
  { title: 'Resumos', categories: ['daily'] },
];

type RowState = 'idle' | 'saving' | 'saved' | 'error';

/**
 * Preferências do fundador, em linhas compactas (ícone, nome, seletor de modo). Nada é "salvo" de mentirinha: a escolha só vira
 * definitiva (e o "Salvo" só aparece) depois que o servidor confirma; se falhar, volta ao valor anterior e mostra o erro por categoria.
 * Categorias que só aceitam "Imediato" (Segurança e Infraestrutura) aparecem travadas, sem botão. Os modos vêm de `allowed`.
 */
export function FounderPreferences() {
  const engine = useNotifications((s) => s.engine);
  const [prefs, setPrefs] = useState<NotificationPreference[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<Record<string, { state: RowState; message?: string }>>({});

  const load = useCallback(() => {
    setError(null);
    setPrefs(null);
    notificationsApi.preferences().then(
      (r) => setPrefs(r.preferences),
      (e) => setError(e instanceof ApiError && e.status === 0 ? 'Sem conexão com o servidor.' : (e as Error).message || 'Falha ao carregar as preferências.'),
    );
  }, []);
  useEffect(() => {
    if (engine === 'ready') load();
  }, [engine, load]);

  async function choose(category: NotificationCategory, mode: DeliveryMode) {
    const before = prefs?.find((p) => p.category === category);
    if (!before || before.mode === mode || rows[category]?.state === 'saving') return;
    setRows((r) => ({ ...r, [category]: { state: 'saving' } }));
    try {
      await notificationsApi.savePreferences([{ category, mode }]);
      setPrefs((p) => p?.map((x) => (x.category === category ? { ...x, mode } : x)) ?? p);
      setRows((r) => ({ ...r, [category]: { state: 'saved' } }));
      setTimeout(() => setRows((r) => (r[category]?.state === 'saved' ? { ...r, [category]: { state: 'idle' } } : r)), 2500);
    } catch (e) {
      setRows((r) => ({ ...r, [category]: { state: 'error', message: e instanceof ApiError && e.status === 0 ? 'Sem conexão: não foi salvo.' : `Não foi salvo: ${(e as Error).message}` } }));
    }
  }

  const push = pushSupported() ? (pushActive() ? 'ativado' : 'desativado') : 'indisponível';
  const byCat = new Map((prefs ?? []).map((p) => [p.category, p]));
  const known = new Set(GROUPS.flatMap((g) => g.categories));
  const groups = [...GROUPS, ...((prefs ?? []).some((p) => !known.has(p.category)) ? [{ title: 'Outras', categories: (prefs ?? []).filter((p) => !known.has(p.category)).map((p) => p.category) }] : [])];

  const row = (p: NotificationPreference) => {
    const st = rows[p.category]?.state ?? 'idle';
    const locked = p.allowed.length === 1;
    return (
      <li key={p.category} className="fc-pref">
        <span className="fc-pref-ico">{categoryIcon(p.category)}</span>
        <div className="fc-pref-name">
          <b>{categoryLabel(p.category)}</b>
          <span className="fc-muted">
            {locked ? 'Sempre ativo' : p.category === 'daily' ? 'O Resenha Daily ainda não está disponível.' : MODE_HELP[p.mode]}
          </span>
        </div>
        <div className="fc-pref-ctl">
          {locked ? (
            <span className="fc-lock" title="Esta categoria não pode ser alterada">
              <Lock size={14} aria-hidden /> Imediato
            </span>
          ) : (
            <select aria-label={`Modo de ${categoryLabel(p.category)}`} value={p.mode} disabled={st === 'saving'} onChange={(e) => void choose(p.category, e.target.value as DeliveryMode)}>
              {ORDER.filter((m) => p.allowed.includes(m)).map((m) => (
                <option key={m} value={m}>
                  {MODE_LABEL[m]}
                </option>
              ))}
            </select>
          )}
          <span className={`fc-pref-state ${st}`} aria-live="polite">
            {st === 'saving' && (
              <>
                <Loader2 size={14} className="spin" /> Salvando…
              </>
            )}
            {st === 'saved' && (
              <>
                <Check size={14} /> Salvo
              </>
            )}
          </span>
        </div>
        {st === 'error' && (
          <p className="fc-inline-err fc-pref-err" role="alert">
            {rows[p.category]?.message}
          </p>
        )}
      </li>
    );
  };

  return (
    <EngineGate>
      <div className="fc-prefs">
        <StateBox tone="info" title="Como funcionam os avisos">
          Cada categoria tem o seu modo, só para a sua conta. Avisos <b>urgentes (P1)</b>, como denúncia grave e backup com falha, nunca vão para Resumo nem ficam desligados — mas podem ficar só na central. O Resenha Daily ainda não está disponível: escolher <b>Resumo</b> não gera nenhum relatório por enquanto.
        </StateBox>
        {error && (
          <StateBox tone="bad" title="Não foi possível carregar" action={<button className="fc-btn" onClick={load}>Tentar de novo</button>}>
            {error}
          </StateBox>
        )}
        {!prefs && !error && <Skeleton lines={6} />}
        {prefs && prefs.length === 0 && <StateBox tone="warn" title="Sem categorias para configurar">Esta conta não tem categorias administrativas. Se a permissão foi removida, reabra o Founder Center.</StateBox>}
        {prefs &&
          prefs.length > 0 &&
          groups.map((g) => {
            const items = g.categories.map((c) => byCat.get(c)).filter((x): x is NotificationPreference => !!x);
            return items.length ? (
              <section key={g.title} className="fc-pref-group" aria-label={g.title}>
                <h4>{g.title}</h4>
                <ul className="fc-pref-list">{items.map(row)}</ul>
              </section>
            ) : null;
          })}
        <div className="fc-device">
          <Smartphone size={20} aria-hidden />
          <div>
            <b>Notificações neste aparelho: {push}</b>
            <p className="fc-muted">O envio para o celular depende de o navegador estar inscrito. Ainda não foi validado com o app fechado ou o celular bloqueado.</p>
          </div>
          <button className="fc-btn" onClick={() => openModal({ kind: 'userSettings', section: 'notifications' })}>
            Ajustar
          </button>
        </div>
      </div>
    </EngineGate>
  );
}

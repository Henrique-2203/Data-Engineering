import { Check, Loader2, Smartphone } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { DeliveryMode, NotificationPreference } from '../../../../shared/notifications';
import { ApiError } from '../../lib/api';
import { notificationsApi } from '../../lib/notificationsApi';
import { pushActive, pushSupported } from '../../lib/push';
import { openModal } from '../../store/app';
import { useNotifications } from '../../store/notifications';
import { EngineGate } from './EngineGate';
import { categoryIcon, categoryLabel, Skeleton, StateBox } from './meta';

const MODE_LABEL: Record<DeliveryMode, string> = { immediate: 'Imediato', digest: 'Resumo', center: 'Somente central', off: 'Desligado' };
const MODE_HELP: Record<DeliveryMode, string> = {
  immediate: 'Aviso na hora (no app e, se o aparelho estiver inscrito, no celular).',
  digest: 'Sem aviso imediato. O Resenha Daily ainda não existe: por enquanto o item só aparece na central.',
  center: 'Sem aviso na hora; o item fica na central de alertas.',
  off: 'Não cria o aviso. Não vale para avisos urgentes (P1) nem críticos (P0).',
};
const ORDER: DeliveryMode[] = ['immediate', 'digest', 'center', 'off'];

type RowState = 'idle' | 'saving' | 'saved' | 'error';

/**
 * Preferências do fundador. Nada é "salvo" de mentirinha: a escolha só vira definitiva (e o "Salvo" só aparece) depois que o
 * servidor confirma; se falhar, volta ao valor anterior e mostra o erro. Só mostra os modos que o servidor permite (`allowed`).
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

  async function choose(category: NotificationPreference['category'], mode: DeliveryMode) {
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
  return (
    <EngineGate>
      <div className="fc-prefs">
        <StateBox tone="info" title="Como funcionam os avisos">
          Cada categoria tem o seu modo, só para a sua conta. Segurança e Infraestrutura são sempre imediatos. Avisos <b>urgentes (P1)</b>, como denúncia grave e backup com falha, nunca vão para Resumo nem ficam desligados — mas podem ficar só na central. O Resenha Daily ainda não foi implementado: escolher <b>Resumo</b> não gera nenhum relatório diário por enquanto.
        </StateBox>
        {error && (
          <StateBox tone="bad" title="Não foi possível carregar" action={<button className="fc-btn" onClick={load}>Tentar de novo</button>}>
            {error}
          </StateBox>
        )}
        {!prefs && !error && <Skeleton lines={6} />}
        {prefs && prefs.length === 0 && <StateBox tone="warn" title="Sem categorias para configurar">Esta conta não tem categorias administrativas. Se a permissão foi removida, reabra o Founder Center.</StateBox>}
        {prefs && prefs.length > 0 && (
          <ul className="fc-pref-list">
            {prefs.map((p) => {
              const st = rows[p.category]?.state ?? 'idle';
              const locked = p.allowed.length === 1;
              return (
                <li key={p.category} className="fc-pref">
                  <div className="fc-pref-name">
                    <span className="fc-pref-ico">{categoryIcon(p.category)}</span>
                    <div>
                      <b>{categoryLabel(p.category)}</b>
                      <span className="fc-muted fc-pref-help">{locked ? 'Sempre imediato (não pode ser desligado).' : MODE_HELP[p.mode]}</span>
                    </div>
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
                  <div className="fc-seg" role="radiogroup" aria-label={`Modo de ${categoryLabel(p.category)}`}>
                    {ORDER.filter((m) => p.allowed.includes(m)).map((m) => (
                      <button key={m} role="radio" aria-checked={p.mode === m} className={p.mode === m ? 'on' : ''} disabled={st === 'saving'} onClick={() => void choose(p.category, m)}>
                        {MODE_LABEL[m]}
                      </button>
                    ))}
                  </div>
                  {st === 'error' && (
                    <p className="fc-inline-err" role="alert">
                      {rows[p.category]?.message}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <div className="fc-device">
          <Smartphone size={20} aria-hidden />
          <div>
            <b>Notificações neste aparelho: {push}</b>
            <p className="fc-muted">O envio para o celular depende de o navegador estar inscrito. Isto ainda não foi validado com o app fechado ou o celular bloqueado.</p>
          </div>
          <button className="fc-btn" onClick={() => openModal({ kind: 'userSettings', section: 'notifications' })}>
            Ajustar
          </button>
        </div>
      </div>
    </EngineGate>
  );
}

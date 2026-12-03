import { Globe, Monitor, Pencil, Send, Smartphone, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../../lib/api';
import { askConfirm, askText } from '../../lib/ask';
import { devicesApi, type DeliverySummary, type DeviceItem } from '../../lib/devicesApi';
import { disablePush } from '../../lib/push';
import { androidPushReauthorize, androidPushState, hasNativePush, onAndroidPushState } from '../../lib/androidPush';
import type { FcmRegState } from '../../lib/fcmRegistrar';
import { toast } from '../../store/app';
import { relTime, Skeleton, StateBox, useNow } from './meta';

const SUMMARY: Record<DeliverySummary, { text: string; tone: 'ok' | 'info' | 'warn' | 'bad' }> = {
  client_confirmed: { text: 'Confirmado pelo aparelho', tone: 'ok' },
  provider_accepted: { text: 'O provedor aceitou o envio (isso não prova que apareceu)', tone: 'info' },
  temporary_failure: { text: 'Falha temporária na última entrega', tone: 'warn' },
  permanent_failure: { text: 'Falha permanente: a inscrição foi recusada', tone: 'bad' },
  expired: { text: 'Inscrição expirada: abra o Resenha neste aparelho para renová-la', tone: 'bad' },
  permission_denied: { text: 'Permissão de notificação negada neste aparelho', tone: 'bad' },
  subscribed: { text: 'Inscrito, sem entrega registrada ainda', tone: 'info' },
  unknown: { text: 'Estado desconhecido', tone: 'warn' },
};
const CHANNEL: Record<DeviceItem['channel'], string> = { webpush: 'Web Push', fcm: 'Android (FCM)', electron: 'Windows' };
/** estado do registro nativo DESTE aparelho (app Android); null = não precisa de ação */
const NATIVE: Partial<Record<FcmRegState, string>> = {
  revoked: 'As notificações deste aparelho foram desativadas. Ative de novo para voltar a receber.',
  permission_denied: 'O Android está bloqueando as notificações do Resenha neste aparelho.',
  error: 'Não foi possível registrar este aparelho agora.',
};
const PERMISSION: Record<DeviceItem['permission'], string> = { granted: 'concedida', denied: 'negada', default: 'ainda não perguntada', unknown: 'não informada' };
const ICON = { web: <Globe size={18} />, windows: <Monitor size={18} />, android: <Smartphone size={18} />, ios: <Smartphone size={18} />, unknown: <Globe size={18} /> } as const;
const errMsg = (e: unknown) => (e instanceof ApiError && e.status === 0 ? 'Sem conexão com o servidor.' : (e as Error).message || 'Não foi possível concluir.');

/**
 * "Seus dispositivos": as instalações da PRÓPRIA conta. Estados honestos e separados: inscrito, permissão reportada, provedor aceitou e
 * aparelho confirmou. Só aparece o que existe: navegadores com Web Push e, com o FCM configurado no servidor, o app Android (N4.2).
 */
export function FounderDevices() {
  const [devices, setDevices] = useState<DeviceItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<Record<string, string>>({});
  const now = useNow();
  const native = hasNativePush();
  const [nativeState, setNativeState] = useState<FcmRegState | null>(androidPushState());
  useEffect(() => onAndroidPushState(setNativeState), []);

  const load = useCallback(() => {
    devicesApi.list().then(
      (r) => {
        setDevices(r.devices);
        setError(null);
      },
      (e) => setError(errMsg(e)),
    );
  }, []);
  useEffect(() => {
    load();
    // o servidor avisa quando algo muda (teste confirmado, revogação em outro aparelho): sem polling
    window.addEventListener('resenha:devices-changed', load);
    return () => window.removeEventListener('resenha:devices-changed', load);
  }, [load]);

  async function rename(d: DeviceItem) {
    const name = await askText({ title: 'Nome deste aparelho', placeholder: 'Ex.: Celular da Ana', confirmLabel: 'Salvar', maxLength: 40 });
    if (!name?.trim()) return;
    try {
      await devicesApi.rename(d.id, name.trim());
      load();
    } catch (e) {
      toast(errMsg(e));
    }
  }
  async function revoke(d: DeviceItem) {
    if (!(await askConfirm({ title: `Revogar "${d.name}"?`, message: 'Este aparelho deixa de receber notificações. Para voltar a receber, ligue as notificações nele de novo.', confirmLabel: 'Revogar' }))) return;
    try {
      await devicesApi.revoke(d.id);
      if (d.current && d.channel === 'webpush') await disablePush(); // o próprio aparelho se desinscreve (senão renovaria a inscrição ao abrir)
      // app Android: o servidor bloqueia a recriação silenciosa e o aparelho limpa a associação ao saber da mudança (devices:changed)
      toast('Aparelho revogado.');
      load();
    } catch (e) {
      toast(errMsg(e));
    }
  }
  async function test(d: DeviceItem) {
    setBusy(d.id);
    setNote((n) => ({ ...n, [d.id]: '' }));
    try {
      const r = await devicesApi.test(d.id);
      setNote((n) => ({ ...n, [d.id]: r.message }));
      load();
    } catch (e) {
      setNote((n) => ({ ...n, [d.id]: errMsg(e) }));
    } finally {
      setBusy(null);
    }
  }

  async function reauthorize() {
    setBusy('native');
    try {
      const s = await androidPushReauthorize();
      toast(s === 'registered' ? 'Notificações ativadas neste aparelho.' : s === 'disabled' ? 'As notificações nativas ainda não estão ligadas no servidor.' : 'Ainda não deu para ativar: confira a permissão do Resenha nas configurações do Android.');
      load();
    } finally {
      setBusy(null);
    }
  }
  const fcmOn = !!devices?.some((d) => d.channel === 'fcm' && d.channelAvailable);

  return (
    <section className="fc-pref-group fc-devices" aria-label="Seus dispositivos">
      <h4>Seus dispositivos</h4>
      {native && nativeState && NATIVE[nativeState] && (
        <StateBox tone="warn" title="Notificações neste aparelho" action={<button className="fc-btn" disabled={busy === 'native'} onClick={() => void reauthorize()}>Ativar notificações neste aparelho</button>}>
          {NATIVE[nativeState]}
        </StateBox>
      )}
      {error && (
        <StateBox tone="bad" title="Não foi possível carregar os dispositivos" action={<button className="fc-btn" onClick={load}>Tentar de novo</button>}>
          {error}
        </StateBox>
      )}
      {!devices && !error && <Skeleton lines={2} />}
      {devices && devices.length === 0 && (
        <StateBox title="Nenhum aparelho com notificações ligadas">Ligue as notificações no navegador deste aparelho (Configurações → Notificações) para ele aparecer aqui.</StateBox>
      )}
      {devices && devices.length > 0 && (
        <ul className="fc-pref-list">
          {devices.map((d) => {
            const s = SUMMARY[d.summary];
            return (
              <li key={d.id} className="fc-dev">
                <span className="fc-pref-ico">{ICON[d.platform]}</span>
                <div className="fc-dev-main">
                  <b>
                    {d.name} {d.current && <span className="fc-chipstate st-resolved">Este aparelho</span>}
                  </b>
                  <span className={`fc-dev-sum ${s.tone}`}>
                    {d.channelAvailable ? s.text : d.simulated ? `LABORATÓRIO · entrega SIMULADA (nada é enviado ao provedor) · ${s.text}` : 'Este tipo de aparelho ainda não recebe notificações em segundo plano'}
                  </span>
                  <span className="fc-muted fc-dev-meta">
                    {CHANNEL[d.channel]} · permissão {PERMISSION[d.permission]} · visto {relTime(d.lastSeenAt, now)}
                    {d.lastAttemptAt ? ` · última tentativa ${relTime(d.lastAttemptAt, now)}` : ''}
                    {d.connected ? (d.foreground ? ' · app aberto agora' : ' · conectado') : ''}
                  </span>
                  {note[d.id] && (
                    <span className="fc-dev-note" role="status">
                      {note[d.id]}
                    </span>
                  )}
                </div>
                <div className="fc-dev-actions">
                  {d.testAvailable && d.state === 'active' && (
                    <button className="fc-iconbtn" aria-label={`Enviar teste ${!d.channelAvailable ? 'SIMULADO ' : ''}para ${d.name}`} title={!d.channelAvailable ? 'Enviar teste SIMULADO' : 'Enviar teste'} disabled={busy === d.id} onClick={() => void test(d)}>
                      <Send size={16} />
                    </button>
                  )}
                  <button className="fc-iconbtn" aria-label={`Renomear ${d.name}`} title="Renomear" onClick={() => void rename(d)}>
                    <Pencil size={16} />
                  </button>
                  <button className="fc-iconbtn" aria-label={`Revogar ${d.name}`} title="Revogar" onClick={() => void revoke(d)}>
                    <Trash2 size={16} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="fc-muted fc-dev-foot">
        {fcmOn
          ? 'Navegadores com Web Push e o aplicativo Android (FCM) podem receber avisos com o app fechado; a entrega com o celular bloqueado ou em economia de bateria ainda não foi validada em aparelho real. O aplicativo de Windows ainda não recebe notificações em segundo plano.'
          : 'Hoje só navegadores com Web Push recebem avisos com o app fechado. O aplicativo Android e o de Windows ainda não recebem notificações em segundo plano.'}
      </p>
    </section>
  );
}

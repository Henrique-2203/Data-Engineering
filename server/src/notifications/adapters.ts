import type { Db } from '../db.ts';

/**
 * Contratos de ENTREGA por dispositivo (N4.1). O motor monta UMA mensagem genérica e entrega, instalação por instalação, pelo adaptador do
 * canal da instalação. Cada adaptador devolve o resultado DE CADA instalação (nunca um "tudo certo" agregado), para que a entrega parcial
 * e as retentativas independentes da N1.1 continuem valendo para qualquer canal.
 *
 * Regras que todo adaptador cumpre:
 *  - `accepted` só quando o provedor REALMENTE aceitou (ou, num simulador, quando o roteiro do teste diz isso e o resultado é marcado como
 *    simulado). Nenhum adaptador afirma sucesso sem executar uma entrega.
 *  - `accepted` NÃO prova que o aviso apareceu na tela: quem prova é a confirmação do cliente (`confirmed_at`), outro estado.
 *  - `temporary` vale nova tentativa; `permanent` não (com `detail: 'gone'` = credencial encerrada: a instalação passa a "expirada");
 *    `skipped` = não tentado (aplicativo em primeiro plano, canal ainda não implementado...): não é sucesso nem falha.
 *  - Nada de endpoint, token ou chave em detalhes e logs.
 */
export type DeviceChannel = 'webpush' | 'fcm' | 'electron';
export type DevicePlatform = 'web' | 'android' | 'windows' | 'ios' | 'unknown';

/** Uma instalação autenticada (linha de push_subscriptions). A credencial do canal (endpoint/token e chaves) só vive aqui dentro. */
export interface DeviceRow {
  id: string;
  user_id: string;
  install_id: string | null;
  platform: DevicePlatform;
  channel: DeviceChannel;
  /** credencial do canal (endpoint Web Push; no futuro o token do FCM). Nunca sai em API nem diagnóstico. */
  endpoint: string;
  p256dh: string | null;
  auth: string | null;
  name: string | null;
  /** FCM (N4.2): associação revogável atual desta instalação (vai na mensagem; o app descarta o que não for dela) */
  bind_id?: string | null;
}

/** Mensagem GENÉRICA (título e texto do catálogo; nunca assunto, nomes, e-mails, IPs, valores ou tokens). */
export interface DeviceMessage {
  title: string;
  body: string;
  tag: string;
  /** engine = aviso do motor (nid); test = teste de instalação (did/rid); support = resposta do suporte à pessoa (sid) */
  kind: 'engine' | 'test' | 'support';
  nid?: string;
  sid?: string;
  priority?: number;
  /** teste de instalação: id da instalação e do recibo, para o aparelho confirmar que mostrou */
  did?: string;
  rid?: string;
  /** fim do prazo de ENTREGA (ISO): depois dele o provedor não deve mais entregar (FCM: android.ttl) */
  expiresAt?: string;
}

export interface DeviceDelivery {
  id: string;
  result: 'accepted' | 'temporary' | 'permanent' | 'skipped';
  detail?: string;
  /** falha temporária: o provedor pediu para esperar (Retry-After), em ms */
  retryAfterMs?: number;
}

export interface DeviceAdapter {
  readonly channel: DeviceChannel;
  /** o canal está pronto para uso no produto? (false = a interface não o oferece como disponível) */
  readonly implemented: boolean;
  /** o resultado vem de um roteiro de teste, não de um provedor real */
  readonly simulated: boolean;
  send(db: Db, devices: DeviceRow[], msg: DeviceMessage): Promise<DeviceDelivery[]>;
}

/** Canal sem adaptador real: NUNCA afirma sucesso; devolve "não tentado". */
export class UnsupportedAdapter implements DeviceAdapter {
  readonly implemented = false;
  readonly simulated = false;
  constructor(readonly channel: DeviceChannel) {}
  async send(_db: Db, devices: DeviceRow[]): Promise<DeviceDelivery[]> {
    return devices.map((d) => ({ id: d.id, result: 'skipped' as const, detail: 'channel_not_implemented' }));
  }
}

/**
 * Simulador de FCM para testes: SEM credenciais, SEM rede e SEM Firebase. O resultado vem do prefixo do "token" da instalação
 * (sim-ok-*, sim-temp-*, sim-gone-*, sim-denied-*); qualquer outro prefixo é recusado (nunca aceito por padrão). Guarda o que "enviou".
 */
export class SimulatedFcmAdapter implements DeviceAdapter {
  readonly channel = 'fcm' as const;
  readonly implemented = false;
  readonly simulated = true;
  readonly sent: { deviceId: string; message: DeviceMessage }[] = [];
  /** laboratório (FCM_SIMULATED): o app Android de verdade manda um token real; aqui ele é "aceito" como SIMULADO, sem rede */
  constructor(private readonly acceptAll = false) {}
  async send(_db: Db, devices: DeviceRow[], msg: DeviceMessage): Promise<DeviceDelivery[]> {
    return devices.map((d) => {
      this.sent.push({ deviceId: d.id, message: msg });
      if (this.acceptAll) return { id: d.id, result: 'accepted' as const, detail: 'simulated' };
      if (d.endpoint.startsWith('sim-ok-')) return { id: d.id, result: 'accepted' as const, detail: 'simulated' };
      if (d.endpoint.startsWith('sim-temp-')) return { id: d.id, result: 'temporary' as const, detail: 'simulated' };
      if (d.endpoint.startsWith('sim-gone-')) return { id: d.id, result: 'permanent' as const, detail: 'gone' };
      return { id: d.id, result: 'permanent' as const, detail: 'simulated_refused' };
    });
  }
}

/** Adaptadores por canal. O padrão tem só o que existe de verdade; os demais canais ficam "não implementados". */
export class AdapterRegistry {
  private readonly map = new Map<DeviceChannel, DeviceAdapter>();
  constructor(adapters: DeviceAdapter[] = []) {
    for (const c of ['webpush', 'fcm', 'electron'] as const) this.map.set(c, new UnsupportedAdapter(c));
    for (const a of adapters) this.map.set(a.channel, a);
  }
  register(a: DeviceAdapter) {
    this.map.set(a.channel, a);
  }
  get(channel: DeviceChannel): DeviceAdapter {
    return this.map.get(channel) ?? new UnsupportedAdapter(channel);
  }
  /** o canal está realmente disponível ao usuário? (usado pela interface para não mostrar o que não existe) */
  available(channel: DeviceChannel) {
    const a = this.get(channel);
    return a.implemented && !a.simulated;
  }
}

import { CALL_MESSAGE_LIMIT } from '../../shared/chatLimits.ts';
import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import { config } from './config.ts';
import { sessionFromToken, tokenFromHeaders } from './auth.ts';
import { canSee, channelAudience, isTimedOut, loadChannel, memberAccess } from './access.ts';
import type { Db } from './db.ts';
import { usableExpression } from './expressions.ts';
import { bump } from './stats.ts';
import { Perm, has, topRolePosition } from '../../shared/permissions.ts';
import { audit } from './audit.ts';
import { randomUUID } from 'node:crypto';
import type { PublicUser, RtcSignal, VoiceState, Activity, TogetherState, CallChatMessage, ScreenAudience } from '../../shared/types.ts';
import { checkAutomod } from './community.ts';
import { PhoneCamHub } from './phoneCam.ts';
import { killState } from './killswitch.ts';
import { youtubeDuration, youtubeVideoDetails } from './ytDuration.ts';
import { assertNotBlocked, blockedByMe, blockedEitherWay } from './blocks.ts';
import { HttpError } from './http.ts';
import { limit } from './security.ts';
import { isDbUnavailable } from './dbGuard.ts';
import { countStat, ingestHealth } from './telemetry.ts';
import { IdleCallGuard } from './idleCall.ts';
import type { IdleMode } from '../../shared/idleCall.ts';
import { isPresenceStatus, type PresenceShown, type PresenceStatus } from '../../shared/presence.ts';

type Ack = (res: any) => void;

/** limite contra abuso nos eventos do socket (o `limit` das rotas lança erro; aqui só recusa) */
const allow = (key: string, max: number, windowMs: number) => {
  try {
    limit(key, max, windowMs);
    return true;
  } catch {
    return false;
  }
};

/**
 * Camada de tempo real: presença, digitação, estado de voz e
 * retransmissão de sinalização WebRTC entre os participantes.
 */
export class Realtime {
  readonly io: Server;
  /** "Assistir juntos": vídeo de cada call (some quando a call esvazia) */
  private together = new Map<string, TogetherState>();
  /** quem pode assistir a transmissão de cada pessoa (socketId de quem transmite) */
  private screenAudience = new Map<string, ScreenAudience>();
  /** chat privado de cada call (só na memória; some quando a call esvazia) */
  private callChat = new Map<string, CallChatMessage[]>();
  private lastCallChat = new Map<string, number[]>();
  /** desligando para atualizar (ver index.ts) */
  shuttingDown = false;
  /** userId -> número de conexões abertas */
  private online = new Map<string, number>();
  /** status MANUAL de quem está conectado (userId -> status). Vem do banco quando a primeira conexão abre. */
  private manualPresence = new Map<string, PresenceStatus>();
  /** "Online" que virou "Ausente" sozinho (nenhuma conexão visível por um tempo). O status manual sempre prevalece. */
  private autoAway = new Set<string>();
  private autoAwayTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** conexões com o Resenha visível na tela (userId -> socketIds): quem não tem nenhuma recebe notificação no celular */
  private activeSockets = new Map<string, Set<string>>();
  /** socketId -> estado de voz */
  private voice = new Map<string, VoiceState>();
  /** silenciado/ensurdecido por moderador, por servidor e pessoa ("guildId:userId"); vale até tirarem */
  private voiceMod = new Map<string, { mute: boolean; deaf: boolean }>();
  /** quem um moderador está movendo: pode entrar no canal de destino mesmo se ele tiver limite */
  private moveTickets = new Map<string, { channelId: string; until: number }>();
  /** "Jogando agora": userId -> jogo (só em memória, some quando a pessoa sai) */
  private activities = new Map<string, Activity>();
  /** participantes de cada conversa direta com chamada ativa (para entregar eventos só a eles) */
  private dmMembers = new Map<string, string[]>();
  /** canais de voz privados de servidor: quem pode ver (null/ausente = todos do servidor) */
  private voiceAudience = new Map<string, string[] | null>();
  /** câmera do celular como câmera do computador (recurso em teste) */
  private phoneCam!: PhoneCamHub;
  /** chamadas tocando: canal da DM -> quem ligou, quem recebe e o tempo limite */
  private rings = new Map<string, { caller: PublicUser; callerSocket: string; callee: string; timer: ReturnType<typeof setTimeout> }>();

  /** chamadas abandonadas (só memória; desligada até a equipe ligar no painel) */
  private idle = new IdleCallGuard(
    {
      states: () => this.voice.values(),
      busy: (s) =>
        s.camera ||
        s.screen ||
        !!this.together.get(s.channelId)?.playing ||
        this.rings.has(s.channelId) ||
        (this.activities.has(s.userId) && this.activities.get(s.userId)!.kind !== 'music'),
      visible: (userId) => this.isActive(userId),
      warn: (sid, w) => this.io.to(sid).emit('voice:idle-warning', w),
      cancel: (sid, id) => this.io.to(sid).emit('voice:idle-cancel', { id }),
      remove: (sid) => this.kickFromVoice(sid, 'Você saiu da call por falta de atividade.', 'idle'),
      count: (c) => countStat(`idle_${c}`, '', true),
    },
    config.idleCall,
    () => performance.now(),
  );
  private idleTimer: ReturnType<typeof setInterval> | null = null;
  get idleMode() {
    return this.idle.mode;
  }
  /** Único lugar que muda o modo: a trava IDLE_CALL=off do Render vence tudo (painel e o que estiver gravado). Vale na hora para todo mundo; desligar cancela os avisos que estiverem na tela. */
  setIdleMode(mode: IdleMode) {
    this.idle.setMode(config.idleCall.locked ? 'off' : mode);
    this.idleClock();
    for (const sid of this.voice.keys()) this.io.to(sid).emit('voice:idle-mode', { on: this.idle.mode !== 'off' });
  }
  /** alguém entrou ou saiu de uma call; o relógio só existe com a proteção ligada e alguém em call */
  private idleClock() {
    this.idle.sync();
    const need = this.idle.mode !== 'off' && this.voice.size > 0;
    if (need && !this.idleTimer) {
      this.idleTimer = setInterval(() => this.idle.tick(), 2000);
      this.idleTimer.unref?.();
    } else if (!need && this.idleTimer) {
      clearInterval(this.idleTimer);
      this.idleTimer = null;
    }
  }
  /** a pessoa fez algo em outro lugar do app (mandou mensagem) */
  noteActivity(userId: string) {
    this.idle.activityOf(userId);
  }

  constructor(
    http: HttpServer,
    private db: Db,
  ) {
    this.io = new Server(http, {
      // só aceita conexões vindas do próprio site (ou de clientes sem navegador, que não mandam Origin)
      allowRequest: (req, cb) => {
        const origin = req.headers.origin;
        if (!origin) return cb(null, true);
        try {
          cb(null, new URL(origin).host === req.headers.host);
        } catch {
          cb(null, false);
        }
      },
      // o maior pacote legítimo é uma descrição de conexão de vídeo (alguns KB): nada de aceitar 1 MB por evento (WS-06)
      maxHttpBufferSize: 256_000,
      pingInterval: 20000,
      pingTimeout: 20000,
    });

    this.phoneCam = new PhoneCamHub(this.io, this.db, (sid) => this.voice.has(sid));
    this.io.use(async (socket, next) => {
      try {
        // o site entra pelo cookie protegido; clientes sem navegador mandam o token
        const session = await sessionFromToken(db, socket.handshake.auth?.token ?? tokenFromHeaders(socket.handshake.headers));
        if (!session) return next(new Error('unauthorized'));
        // no máximo 15 conexões abertas por conta, e reconexão em laço é travada (WS-06)
        const open = this.io.of('/').adapter.rooms.get(`user:${session.user.id}`)?.size ?? 0;
        if (open >= 15) return next(new Error('too_many_connections'));
        limit(`wsconn:${session.user.id}`, 120, 60_000);
        socket.data.user = session.user;
        socket.data.sessionHash = session.sessionHash;
        next();
      } catch (err) {
        // o texto original do banco não sai do servidor; o app entende "unavailable" e tenta de novo com espera crescente
        if (isDbUnavailable(err)) return next(new Error('unavailable'));
        next(err instanceof HttpError ? err : new Error('error'));
        if (!(err instanceof HttpError)) console.error('[realtime] erro ao autenticar a conexão', err);
      }
    });

    this.io.on('connection', (socket) => {
      this.onConnection(socket).catch((err) => {
        console.error('[realtime] erro na conexão', isDbUnavailable(err) ? (err as Error).message : err);
        socket.disconnect(true);
      });
    });
  }

  /** Chamado a cada conexão (ex.: colocar no servidor oficial quem estava com o app aberto quando ele foi criado). */
  private connectHooks: ((userId: string) => Promise<void>)[] = [];
  onUserConnect(fn: (userId: string) => Promise<void>) {
    this.connectHooks.push(fn);
  }
  /** Roda os mesmos ganchos para quem já está conectado agora. */
  async runConnectHooksForOnline() {
    for (const userId of [...this.online.keys()]) {
      for (const hook of this.connectHooks) await hook(userId).catch((err) => console.warn('[realtime] hook de conexão', err));
    }
  }

  // ---------- API usada pelas rotas REST ----------

  emitGuild(guildId: string, event: string, payload: unknown) {
    this.io.to(`guild:${guildId}`).emit(event, payload);
  }

  emitUser(userId: string, event: string, payload: unknown) {
    this.io.to(`user:${userId}`).emit(event, payload);
  }

  /**
   * Com quem esta pessoa se relaciona (servidor em comum, amizade ou conversa direta): é para eles, e só eles, que vão
   * a presença ("online"), o "Jogando agora" e as mudanças de perfil. Antes isso ia para TODOS os conectados (WS-08).
   */
  private async relatedTo(userId: string): Promise<{ rooms: string[]; ids: Set<string> }> {
    const rows = await this.db.query<{ kind: string; id: string }>(
      `select 'g' as kind, guild_id as id from members where user_id = $1
       union select 'u', case when requester_id = $1 then addressee_id else requester_id end from friendships where status = 'accepted' and (requester_id = $1 or addressee_id = $1)
       union select 'u', d2.user_id from dm_members d1 join dm_members d2 on d1.channel_id = d2.channel_id and d2.user_id <> d1.user_id where d1.user_id = $1`,
      [userId],
    );
    const guilds = rows.filter((r) => r.kind === 'g').map((r) => r.id);
    const ids = new Set(rows.filter((r) => r.kind === 'u').map((r) => r.id));
    if (guilds.length) {
      const mates = await this.db.query<{ user_id: string }>('select distinct user_id from members where guild_id = any($1)', [guilds]);
      for (const m of mates) ids.add(m.user_id);
    }
    ids.delete(userId);
    return { rooms: [...guilds.map((g) => `guild:${g}`), ...[...ids].map((id) => `user:${id}`)], ids };
  }

  /** manda o evento só para quem se relaciona com a pessoa (e para os outros aparelhos dela) */
  async emitRelated(userId: string, event: string, payload: unknown | (() => unknown)) {
    // ninguém mais conectado: não há para quem mandar, então nem consulta o banco. (Quem estiver entrando agora recebe o estado
    // atual no 'ready', que é montado depois de a pessoa ser contada como conectada.)
    if (!this.othersOnline(userId)) {
      const body = typeof payload === 'function' ? (payload as () => unknown)() : payload;
      if (body !== undefined) this.emitUser(userId, event, body);
      return;
    }
    const { rooms } = await this.relatedTo(userId).catch(() => ({ rooms: [] as string[] }));
    // quem tem bloqueio com a pessoa não recebe presença/atividade/perfil dela (e ela não recebe os dele)
    // (não deu para ler os bloqueios: não manda a ninguém além da própria pessoa, em vez de arriscar mostrar a quem não devia)
    const blocked = await blockedEitherWay(this.db, userId).catch(() => null);
    if (!blocked) rooms.length = 0;
    const hidden = (blocked ?? []).map((id) => `user:${id}`);
    // Presença 2.0: o conteúdo é calculado AGORA, depois das consultas acima (que são assíncronas): se o status mudou
    // enquanto esperávamos, nunca sai um aviso velho (nem "online" de quem acabou de ficar invisível).
    const body = typeof payload === 'function' ? (payload as () => unknown)() : payload;
    if (body === undefined) return;
    const to = this.io.to([`user:${userId}`, ...rooms]);
    (hidden.length ? to.except(hidden) : to).emit(event, body);
  }

  /** há mais alguém conectado, além desta pessoa? */
  private othersOnline(userId: string) {
    return this.online.size > (this.online.has(userId) ? 1 : 0);
  }

  /** há mais alguém conectado neste servidor, além desta pessoa? */
  private othersInGuild(guildId: string, userId: string) {
    for (const sid of this.io.of('/').adapter.rooms.get(`guild:${guildId}`) ?? []) {
      if ((this.io.sockets.sockets.get(sid)?.data.user as PublicUser | undefined)?.id !== userId) return true;
    }
    return false;
  }

  /** o que os outros devem saber da presença de alguém neste instante */
  private presenceNow(userId: string) {
    const shown = this.shownPresence(userId);
    return { userId, online: !!shown, ...(shown ? { status: shown } : {}) };
  }

  /** a atividade (jogo/música) que os outros podem ver neste instante: nenhuma se a pessoa está invisível ou desconectada */
  private activityNow(userId: string) {
    const act = this.activities.get(userId);
    return { userId, activity: this.shownPresence(userId) && act ? act : null };
  }

  // ---------- Presença 2.0 ----------

  /**
   * O que TERCEIROS podem ver: 'online' | 'busy' | 'away', ou null. Null vale para desconectado E para invisível
   * (status Indisponível): por dentro são coisas diferentes, por fora ninguém consegue distinguir.
   */
  shownPresence(userId: string): PresenceShown | null {
    if (!this.online.has(userId)) return null;
    const manual = this.manualPresence.get(userId) ?? 'online';
    if (manual === 'unavailable') return null;
    if (manual === 'online') return this.autoAway.has(userId) ? 'away' : 'online';
    return manual;
  }

  /** só quem aparece como busy/away (quem é "online" é o padrão e não precisa de entrada) */
  private shownDetails(ids: Iterable<string>): Record<string, PresenceShown> {
    const out: Record<string, PresenceShown> = {};
    for (const id of ids) {
      const p = this.shownPresence(id);
      if (p && p !== 'online') out[id] = p;
    }
    return out;
  }

  /** Avisa quem se relaciona com a pessoa (e os outros aparelhos dela) do que ela mostra agora. */
  private async broadcastPresence(userId: string, withActivity: boolean) {
    await this.emitRelated(userId, 'presence:update', () => this.presenceNow(userId));
    if (withActivity) await this.emitRelated(userId, 'activity:update', () => this.activityNow(userId));
  }

  /** Os aparelhos da própria pessoa sabem o status MANUAL dela (também quando está invisível). */
  private emitSelfPresence(userId: string) {
    this.emitUser(userId, 'presence:self', { status: this.manualPresence.get(userId) ?? 'online', auto: this.autoAway.has(userId) });
  }

  /** Troca o status manual (já validado e gravado pela rota). Sincroniza todas as sessões e quem se relaciona com a pessoa. */
  async setManualPresence(userId: string, status: PresenceStatus) {
    if (!isPresenceStatus(status) || !this.online.has(userId)) return;
    const before = this.shownPresence(userId);
    this.manualPresence.set(userId, status);
    this.emitSelfPresence(userId);
    // ficar invisível/visível muda também o "Jogando agora" que os outros veem
    if (this.shownPresence(userId) !== before || !before) await this.broadcastPresence(userId, true);
  }

  /** Nenhuma conexão visível por um tempo: "Online" vira "Ausente" (só se o status manual for Online). Voltou a ver: desfaz. */
  private refreshAutoAway(userId: string) {
    const visible = (this.activeSockets.get(userId)?.size ?? 0) > 0;
    if (visible) {
      const t = this.autoAwayTimers.get(userId);
      if (t) clearTimeout(t);
      this.autoAwayTimers.delete(userId);
      if (this.autoAway.delete(userId)) {
        this.emitSelfPresence(userId);
        void this.broadcastPresence(userId, false);
      }
      return;
    }
    if (this.autoAwayTimers.has(userId) || this.autoAway.has(userId) || !this.online.has(userId)) return;
    const timer = setTimeout(() => {
      this.autoAwayTimers.delete(userId);
      if (!this.online.has(userId) || (this.activeSockets.get(userId)?.size ?? 0) > 0) return;
      this.autoAway.add(userId);
      this.emitSelfPresence(userId);
      void this.broadcastPresence(userId, false);
    }, config.autoAwayMs);
    timer.unref?.();
    this.autoAwayTimers.set(userId, timer);
  }

  /** duas pessoas acabaram de se relacionar (amizade aceita, conversa nova): cada uma passa a ver a presença da outra */
  linkUsers(a: string, b: string) {
    for (const [x, y] of [[a, b], [b, a]] as const) {
      const shown = this.shownPresence(y);
      if (shown) this.emitUser(x, 'presence:update', { userId: y, online: true, status: shown });
      const act = this.activities.get(y);
      if (act && shown) this.emitUser(x, 'activity:update', { userId: y, activity: act });
    }
  }

  /** bloqueio novo: cada um deixa de ver a presença do outro (também nos servidores em comum) */
  async hidePresence(a: string, b: string) {
    for (const [x, y] of [[a, b], [b, a]] as const) {
      this.emitUser(x, 'presence:update', { userId: y, online: false });
      this.emitUser(x, 'activity:update', { userId: y, activity: null });
    }
  }

  /** bloqueio desfeito: volta a presença de quem ainda se relaciona (servidor em comum) e não tem bloqueio do outro lado */
  async showPresence(a: string, b: string) {
    const rel = await this.relatedTo(a).catch(() => null);
    if (!rel?.ids.has(b)) return;
    if ((await blockedEitherWay(this.db, a).catch((): string[] => [])).includes(b)) return;
    this.linkUsers(a, b);
  }

  /** Sessões encerradas (sair do aparelho, troca de senha): derruba as conexões delas na hora. */
  endSessions(hashes: string[]) {
    if (!hashes.length) return;
    for (const socket of this.io.sockets.sockets.values()) {
      if (hashes.includes(socket.data.sessionHash)) {
        socket.emit('session:ended');
        socket.disconnect(true);
      }
    }
  }

  /** Conta excluída: derruba todas as conexões dela. */
  endUser(userId: string) {
    for (const socket of this.io.sockets.sockets.values()) {
      if ((socket.data.user as PublicUser | undefined)?.id === userId) {
        socket.emit('session:ended');
        socket.disconnect(true);
      }
    }
  }

  /** Coloca as conexões do usuário na sala do servidor (após entrar via convite). */
  userJoinedGuild(userId: string, guildId: string) {
    this.io.in(`user:${userId}`).socketsJoin(`guild:${guildId}`);
    // envia ao novo membro quem está online e em voz nesse servidor
    this.emitUser(userId, 'voice:states', { guildId, states: this.voiceStatesFor(guildId, userId) });
    void (async () => {
      const mates = await this.db.query<{ user_id: string }>('select user_id from members where guild_id = $1', [guildId]).catch(() => []);
      const ids = new Set(mates.map((m) => m.user_id));
      const visibleIds = [...this.online.keys()].filter((id) => ids.has(id) && this.shownPresence(id));
      this.emitUser(userId, 'presence:bulk', { online: visibleIds, presence: this.shownDetails(visibleIds) });
      // quem já estava no servidor passa a ver esta pessoa online (se ela não estiver invisível)
      const shown = this.shownPresence(userId);
      if (shown) this.io.to(`guild:${guildId}`).emit('presence:update', { userId, online: true, status: shown });
    })();
  }

  userLeftGuild(userId: string, guildId: string) {
    for (const [sid, s] of this.voice) {
      if (s.userId === userId && s.guildId === guildId) this.kickFromVoice(sid, 'Você saiu do servidor.');
    }
    this.io.in(`user:${userId}`).socketsLeave(`guild:${guildId}`);
  }

  guildDeleted(guildId: string) {
    for (const [sid, s] of this.voice) {
      if (s.guildId === guildId) this.kickFromVoice(sid, 'O servidor foi excluído.');
    }
    this.io.in(`guild:${guildId}`).socketsLeave(`guild:${guildId}`);
  }

  /** Algo mudou na estrutura do servidor (cargos, canais, permissões...): todos recarregam. */
  guildChanged(guildId: string) {
    this.emitGuild(guildId, 'guild:refresh', { guildId });
  }

  private canSeeVoice(state: VoiceState, userId: string) {
    const audience = this.voiceAudience.get(state.channelId);
    return !audience || audience.includes(userId);
  }

  /** Quem está em voz nesse servidor, do ponto de vista dessa pessoa (sem canais privados que ela não vê). */
  voiceStatesFor(guildId: string, userId: string): VoiceState[] {
    return [...this.voice.values()].filter((s) => s.guildId === guildId && this.canSeeVoice(s, userId));
  }

  /**
   * Depois de mudar cargos/permissões/castigos: recalcula quem vê cada canal de voz ocupado,
   * tira da voz quem perdeu acesso ou ficou de castigo, e reenvia a lista de quem está em voz.
   */
  async recheckVoice(guildId: string) {
    const channelIds = new Set([...this.voice.values()].filter((s) => s.guildId === guildId).map((s) => s.channelId));
    for (const channelId of channelIds) {
      const channel = await loadChannel(this.db, channelId);
      if (!channel) continue;
      this.voiceAudience.set(channelId, await channelAudience(this.db, channel));
      for (const [sid, s] of this.voice) {
        if (s.channelId !== channelId) continue;
        const access = await memberAccess(this.db, guildId, s.userId);
        if (!access || !canSee(access, channel)) this.kickFromVoice(sid, 'Você não tem mais acesso a esse canal de voz.');
        else if (isTimedOut(access)) this.kickFromVoice(sid, 'Você foi colocado de castigo e saiu da chamada.');
      }
    }
    const members = await this.db.query<{ user_id: string }>('select user_id from members where guild_id = $1', [guildId]);
    for (const m of members) this.emitUser(m.user_id, 'voice:states', { guildId, states: this.voiceStatesFor(guildId, m.user_id) });
  }

  channelDeleted(channelId: string) {
    for (const [sid, s] of this.voice) {
      if (s.channelId === channelId) this.kickFromVoice(sid, 'O canal de voz foi excluído.');
    }
  }

  // ---------- Conexão ----------

  private async onConnection(socket: Socket) {
    const user = socket.data.user as PublicUser;
    socket.join(`user:${user.id}`);
    this.phoneCam.attach(socket, user);

    // Flood de eventos (WS-06): passou de 1500 eventos em 10 s a conexão é derrubada. Os eventos mais "caros" têm limite próprio abaixo.
    let floodAt = Date.now();
    let floodN = 0;
    socket.use((_packet, next) => {
      const now = Date.now();
      if (now - floodAt > 10_000) {
        floodAt = now;
        floodN = 0;
      }
      if (++floodN > 1500) {
        socket.disconnect(true);
        return;
      }
      next();
    });
    const soft = new Map<string, { at: number; n: number }>();
    /** limite suave por evento: acima dele o evento é ignorado (sem derrubar a conexão) */
    const allowed = (event: string, max: number, ms: number) => {
      const now = Date.now();
      const b = soft.get(event);
      if (!b || now - b.at > ms) {
        soft.set(event, { at: now, n: 1 });
        return true;
      }
      return ++b.n <= max;
    };

    const rows = await this.db.query<{ guild_id: string }>(
      'select guild_id from members where user_id = $1',
      [user.id],
    );
    const guildIds = rows.map((r) => r.guild_id);
    for (const g of guildIds) socket.join(`guild:${g}`);

    // O status manual vem do banco (a fonte da verdade). A leitura é feita ANTES de contar a sessão: depois do await, a contagem e o
    // registro abaixo acontecem de forma síncrona, então duas primeiras sessões simultâneas nunca calculam "1" as duas.
    // Se a consulta falhar, NÃO divulgamos Online: a pessoa fica invisível (Indisponível) até conseguir escolher de novo.
    let loaded: PresenceStatus = 'unavailable';
    try {
      if (process.env.PRESENCE_TEST_DELAY_MS) await new Promise((r) => setTimeout(r, Number(process.env.PRESENCE_TEST_DELAY_MS))); // só nos testes: alarga a janela da corrida
      const [row] = await this.db.query<{ presence_status: string }>('select presence_status from users where id = $1', [user.id]);
      loaded = isPresenceStatus(row?.presence_status) ? row.presence_status : 'online';
    } catch {
      loaded = 'unavailable';
    }
    if (!socket.connected) return; // desistiu antes de terminar de entrar: nada foi registrado ainda
    const count = (this.online.get(user.id) ?? 0) + 1;
    if (count === 1) this.manualPresence.set(user.id, loaded);
    this.online.set(user.id, count);
    // presença vai para todos: amigos podem não ter nenhum servidor em comum (quem está invisível não anuncia chegada)
    if (count === 1 && this.shownPresence(user.id)) void this.broadcastPresence(user.id, false);

    // registrado já aqui (sem nenhum await entre contar a sessão e este ponto): se ela cair durante o resto da entrada, a contagem desce
    // 'disconnecting' (e não 'disconnect') porque aqui socket.rooms ainda está preenchido.
    socket.on('disconnecting', () => {
      // servidor desligando para atualizar: NÃO avisa que todo mundo saiu da call (os apps mantêm a
      // voz, que é direta entre os aparelhos, e voltam sozinhos para o servidor novo)
      if (this.shuttingDown) return;
      this.phoneCam.end(socket.id, 'closed');
      this.leaveVoice(socket.id);
      this.setActive(user.id, socket.id, false);
      const left = (this.online.get(user.id) ?? 1) - 1;
      if (left <= 0) {
        const wasShown = !!this.shownPresence(user.id);
        this.online.delete(user.id);
        this.manualPresence.delete(user.id);
        this.autoAway.delete(user.id);
        const t = this.autoAwayTimers.get(user.id);
        if (t) clearTimeout(t);
        this.autoAwayTimers.delete(user.id);
        // quem estava invisível não "sai": para os outros ela já estava desconectada
        const hadActivity = this.activities.delete(user.id);
        // calculado na hora de enviar: se a pessoa reconectou nesse meio-tempo, sai o estado verdadeiro e atual
        if (wasShown) void this.emitRelated(user.id, 'presence:update', () => this.presenceNow(user.id));
        if (hadActivity && wasShown) void this.emitRelated(user.id, 'activity:update', () => this.activityNow(user.id));
      } else {
        this.online.set(user.id, left);
      }
    });

    const dmRows = await this.db.query<{ channel_id: string }>('select channel_id from dm_members where user_id = $1', [user.id]);
    const dmIds = new Set(dmRows.map((r) => r.channel_id));
    const related = await this.relatedTo(user.id);
    const hiddenIds = new Set(await blockedEitherWay(this.db, user.id)); // falhou: a entrada falha e o app tenta de novo
    const visible = (id: string) => id === user.id || (related.ids.has(id) && !hiddenIds.has(id));
    // quem aparece para MIM: relacionado, sem bloqueio e não invisível (o próprio eu sai pelo selfPresence)
    const seenOnline = [...this.online.keys()].filter((id) => visible(id) && (id === user.id ? true : !!this.shownPresence(id)));
    const visibleVoice = [...this.voice.values()].filter((s) =>
      s.guildId ? guildIds.includes(s.guildId) && this.canSeeVoice(s, user.id) : dmIds.has(s.channelId),
    );
    socket.emit('ready', {
      socketId: socket.id,
      online: seenOnline,
      presence: this.shownDetails(seenOnline),
      selfPresence: { status: this.manualPresence.get(user.id) ?? 'online', auto: this.autoAway.has(user.id) },
      voiceStates: visibleVoice,
      djChannels: this.djChannelsFor(visibleVoice),
      maxVoicePeers: config.maxVoicePeers,
      activities: Object.fromEntries([...this.activities].filter(([id]) => visible(id) && (id === user.id || this.shownPresence(id)))),
    });
    for (const hook of this.connectHooks) void hook(user.id).catch((err) => console.warn('[realtime] hook de conexão', err));
    // ligação tocando para mim enquanto eu estava desconectado/recarregando
    for (const [channelId, ring] of this.rings) {
      if (ring.callee === user.id) socket.emit('call:ring', { channelId, from: ring.caller });
    }

    // a página avisa quando fica visível/escondida (para decidir se manda notificação no celular)
    this.setActive(user.id, socket.id, socket.handshake.auth?.visible !== false);
    socket.on('client:active', (payload: unknown) => this.setActive(user.id, socket.id, payload === true));

    socket.on('call:decline', (payload: unknown) => {
      const channelId = typeof (payload as { channelId?: unknown })?.channelId === 'string' ? (payload as { channelId: string }).channelId : null;
      const ring = channelId ? this.rings.get(channelId) : undefined;
      if (!channelId || !ring || ring.callee !== user.id) return;
      this.stopRing(channelId);
      this.io.to(ring.callerSocket).emit('call:declined', { channelId, by: user });
      this.emitUser(user.id, 'call:end-ring', { channelId });
    });

    socket.on('typing', async (payload: unknown) => {
      if (!allowed('typing', 6, 3000)) return; // "digitando…" não precisa de mais que isso (cada um consulta o banco)
      const p = z.object({ guildId: z.string().optional(), channelId: z.string() }).safeParse(payload);
      if (!p.success) return;
      const { guildId, channelId } = p.data;
      this.idle.activityOf(user.id);
      if (guildId) {
        if (!socket.rooms.has(`guild:${guildId}`)) return;
        // ninguém para avisar: nem consulta. Havendo alguém, a permissão é conferida no banco toda vez (sem cache: quem perdeu o
        // acesso ou foi bloqueado para de receber na hora)
        if (!this.othersInGuild(guildId, user.id)) return;
        const channel = await loadChannel(this.db, channelId).catch(() => null);
        if (!channel || channel.guildId !== guildId) return;
        const audience = await channelAudience(this.db, channel).catch((): string[] => []);
        if (audience === null) socket.to(`guild:${guildId}`).emit('typing', { channelId, userId: user.id });
        else if (audience.includes(user.id)) {
          for (const uid of audience) if (uid !== user.id) this.emitUser(uid, 'typing', { channelId, userId: user.id });
        }
        return;
      }
      // conversa direta: avisa só o outro participante
      if (!this.othersOnline(user.id)) return;
      const rows = await this.db
        .query<{ user_id: string }>('select user_id from dm_members where channel_id = $1', [channelId])
        .catch(() => []);
      if (!rows.some((r) => r.user_id === user.id)) return;
      const blocked = await blockedEitherWay(this.db, user.id).catch(() => null);
      if (!blocked) return; // sem conseguir ler os bloqueios, não avisa ninguém
      const hiddenTyping = new Set(blocked);
      for (const r of rows) if (r.user_id !== user.id && !hiddenTyping.has(r.user_id)) this.emitUser(r.user_id, 'typing', { channelId, userId: user.id });
    });

    socket.on('voice:join', (payload: unknown, ack?: Ack) => {
      if (!allowed('voice:join', 8, 10_000)) return ack?.({ ok: false, error: 'Calma! Muitas entradas seguidas em chamadas.' });
      this.onVoiceJoin(socket, payload)
        .then((res) => ack?.(res))
        .catch((err) => {
          console.error('[voice] join falhou', isDbUnavailable(err) ? (err as Error).message : err);
          // retry: falha passageira do servidor (e não uma recusa): quem está voltando para a call tenta de novo sem cair dela
          ack?.({ ok: false, error: 'Não foi possível entrar no canal de voz.', ...(isDbUnavailable(err) ? { retry: true } : {}) });
        });
    });

    socket.on('voice:leave', () => this.leaveVoice(socket.id));

    // Chamada abandonada: o app conta (no máximo 1 vez por minuto, e só com a proteção ligada) que a pessoa falou ou mexeu nele.
    // Não vai nenhum áudio nem o que foi digitado, só "tem alguém aqui".
    socket.on('voice:activity', () => {
      if (allowed('voice:activity', 10, 60_000)) this.idle.activity(socket.id);
    });
    socket.on('voice:idle-seen', (payload: unknown, ack?: Ack) => {
      const p = z.object({ id: z.number().int(), how: z.enum(['visible', 'alerted', 'none']) }).safeParse(payload);
      // retry: o aviso continua valendo, o app não pode fechá-lo por causa desta resposta
      const out = !allowed('voice:idle-seen', 20, 60_000) ? { ms: null, retry: true } : { ms: p.success ? this.idle.seen(socket.id, p.data.id, p.data.how) : null };
      if (typeof ack === 'function') ack(out);
    });
    socket.on('voice:idle-keep', (payload: unknown, ack?: Ack) => {
      const p = z.object({ id: z.number().int() }).safeParse(payload);
      const out = !allowed('voice:idle-keep', 20, 60_000) ? { ok: false, retry: true } : { ok: p.success && this.idle.keep(socket.id, p.data.id) };
      if (typeof ack === 'function') ack(out);
    });

    // moderação de voz: mover, desconectar, silenciar e ensurdecer (com permissão e hierarquia)
    socket.on('voice:mod', (payload: unknown, ack?: Ack) => {
      if (!allowed('voice:mod', 20, 10_000)) return ack?.({ ok: false, error: 'Calma! Muitas ações de moderação seguidas.' });
      this.onVoiceMod(socket, payload)
        .then((res) => ack?.(res))
        .catch((err) => {
          console.error('[voice] moderação falhou', err);
          ack?.({ ok: false, error: 'Não foi possível fazer isso agora.' });
        });
    });

    // Números anônimos de qualidade da call (1 vez por minuto). Vêm por aqui, e não por um pedido comum, porque a conexão já está
    // autenticada (e cai na hora se a sessão for encerrada): não custa uma consulta ao banco a cada envio.
    socket.on('telemetry:call-health', (payload: unknown) => {
      try {
        ingestHealth(user.id, payload);
      } catch {
        /* número desconhecido ou envios demais: ignora, como na rota */
      }
    });

    // "Jogando agora" / "Ouvindo agora": o app de desktop informa o jogo aberto ou a música do Spotify (ou null)
    socket.on('activity:set', (payload: unknown) => {
      if (!allowed('activity:set', 10, 10_000)) return;
      const p = z
        .object({
          name: z.string().trim().min(1).max(100).nullable(),
          kind: z.enum(['game', 'music']).optional(),
          details: z.string().trim().max(100).nullable().optional(),
        })
        .safeParse(payload);
      if (!p.success) return;
      const current = this.activities.get(user.id);
      if (!p.data.name) {
        if (!current) return;
        this.activities.delete(user.id);
        void this.emitRelated(user.id, 'activity:update', () => this.activityNow(user.id));
        return;
      }
      const kind = p.data.kind ?? 'game';
      const details = kind === 'music' ? p.data.details || null : null;
      if (current?.name === p.data.name && (current.kind ?? 'game') === kind && (current.details ?? null) === details) return;
      const activity: Activity = { name: p.data.name, startedAt: new Date().toISOString(), ...(kind === 'music' ? { kind, details } : {}) };
      this.activities.set(user.id, activity);
      // Indisponível (invisível) suprime a divulgação automática do jogo
      if (this.shownPresence(user.id)) void this.emitRelated(user.id, 'activity:update', () => this.activityNow(user.id));
    });

    socket.on('voice:update', (payload: unknown) => {
      const state = this.voice.get(socket.id);
      const p = z
        .object({
          muted: z.boolean().optional(),
          deafened: z.boolean().optional(),
          camera: z.boolean().optional(),
          screen: z.boolean().optional(),
          screenAudioOff: z.boolean().optional(),
          screenAudioMode: z.enum(['clean', 'system', 'tab', 'none']).optional(),
        })
        .safeParse(payload);
      if (!state || !p.success) return;
      const screenStarts = !!p.data.screen && !state.screen;
      if (screenStarts) bump('screen_share');
      if ((Object.keys(p.data) as (keyof typeof p.data)[]).some((k) => state[k] !== p.data[k])) this.idle.activity(socket.id);
      Object.assign(state, p.data);
      this.emitVoice(state, 'voice:state', state);
      // quem entra numa transmissão que começa agora recebe a confirmação POSITIVA de que pode assistir (o indicador só mostra tela com ela)
      if (screenStarts) void this.sendScreenAccess(socket.id);
    });

    // Assistir juntos (YouTube sincronizado): qualquer pessoa da call controla
    socket.on('together:get', (_p: unknown, ack?: Ack) => {
      const v = this.voice.get(socket.id);
      ack?.({ state: v ? (this.together.get(v.channelId) ?? null) : null, now: Date.now() });
    });
    // (calcula antes: com `ack?.(f())`, f nem roda quando o cliente não pede resposta)
    socket.on('together:action', (payload: unknown, ack?: Ack) => {
      const r = this.onTogether(socket, payload);
      ack?.(r);
    });
    socket.on('callchat:get', (_p: unknown, ack?: Ack) => {
      const v = this.voice.get(socket.id);
      ack?.({ channelId: v?.channelId ?? null, messages: v ? (this.callChat.get(v.channelId) ?? []) : [] });
    });
    socket.on('callchat:send', (payload: unknown, ack?: Ack) => {
      if (!allowed('callchat:send', 10, 10_000)) return ack?.({ ok: false, error: 'Calma! Muitas mensagens seguidas na chamada.' });
      this.onCallChat(socket, payload).then(
        (r) => ack?.(r),
        (err) => ack?.({ ok: false, error: err instanceof HttpError ? err.message : 'Não deu para mandar a mensagem.' }),
      );
    });
    socket.on('callchat:delete', (payload: unknown, ack?: Ack) => {
      const r = this.onCallChatDelete(socket, payload);
      ack?.(r);
    });

    // Soundboard: toca um som para todos da chamada (sons de qualquer servidor seu, como no Nitro)
    socket.on('soundboard:play', (payload: unknown, ack?: Ack) => {
      this.onSoundboard(socket, payload)
        .then((res) => ack?.(res))
        .catch((err) => {
          console.error('[soundboard]', err);
          ack?.({ ok: false, error: 'Não foi possível tocar o som.' });
        });
    });

    socket.on('rtc:signal', (payload: { to?: unknown; data?: RtcSignal }) => {
      const to = typeof payload?.to === 'string' ? payload.to : null;
      const from = this.voice.get(socket.id);
      const target = to ? this.voice.get(to) : undefined;
      if (!to || !from || !target || from.channelId !== target.channelId) return;
      // o conteúdo do sinal é só repassado, mas nunca lixo: precisa ser um objeto com "type" e caber em 64 KB (CALL-01/WS-04)
      const d = payload.data as unknown;
      if (!d || typeof d !== 'object' || typeof (d as { type?: unknown }).type !== 'string' || (d as { type: string }).type.length > 32) return;
      try {
        if (JSON.stringify(d).length > 64_000) return;
      } catch {
        return;
      }
      if (!allowed('rtc:signal', 900, 10_000)) return;
      // pedido para assistir uma transmissão restrita: só chega a quem transmite se a pessoa pode
      // (o app de quem transmite confere de novo antes de mandar qualquer imagem)
      if (payload.data?.type === 'watch' && payload.data.on && this.screenAudience.has(to)) {
        // conferir custa uma consulta (amigos): no máximo 20 pedidos a cada 10 s por pessoa
        if (!allow(`watch:${socket.id}`, 20, 10_000)) return;
        void this.canWatchScreen(to, from.userId)
          .catch(() => false) // não deu para conferir: não libera
          .then((ok) => {
            if (ok) this.io.to(to).emit('rtc:signal', { from: socket.id, data: payload.data });
            else this.io.to(socket.id).emit('screen:access', { socketId: to, allowed: false });
          });
        return;
      }
      this.io.to(to).emit('rtc:signal', { from: socket.id, data: payload.data });
    });

    // quem pode assistir a minha transmissão
    socket.on('screen:audience', (payload: unknown, ack?: Ack) => {
      const state = this.voice.get(socket.id);
      const p = z
        .object({ mode: z.enum(['all', 'friends', 'only', 'except']), userIds: z.array(z.string().max(64)).max(100) })
        .safeParse(payload);
      if (!state || !p.success) {
        ack?.({ ok: false });
        return;
      }
      // avisa cada pessoa da call a cada mudança: no máximo 10 mudanças a cada 10 s
      if (!allow(`audience:${socket.id}`, 10, 10_000)) {
        ack?.({ ok: false, error: 'Calma: muitas mudanças seguidas. Espere uns segundos.' });
        return;
      }
      if (p.data.mode === 'all') this.screenAudience.delete(socket.id);
      else this.screenAudience.set(socket.id, { mode: p.data.mode, userIds: [...new Set(p.data.userIds)] });
      void this.sendScreenAccess(socket.id);
      ack?.({ ok: true });
    });

  }


  private setActive(userId: string, socketId: string, active: boolean) {
    const set = this.activeSockets.get(userId) ?? new Set<string>();
    if (active) set.add(socketId);
    else set.delete(socketId);
    if (set.size) this.activeSockets.set(userId, set);
    else this.activeSockets.delete(userId);
    this.refreshAutoAway(userId);
  }

  /** As calls em que a pessoa está agora (normalmente uma). */
  voiceOfUser(userId: string): VoiceState[] {
    return [...this.voice.values()].filter((s) => s.userId === userId);
  }

  /** A pessoa pode assistir a transmissão de quem está no socket `streamerSid`? (mesma regra do P2P) */
  canWatch(streamerSid: string, viewerUserId: string) {
    return this.canWatchScreen(streamerSid, viewerUserId);
  }

  /** Agora: pessoas online, em call, calls abertas e transmissões (Painel da equipe → Saúde). */
  liveCounts() {
    const states = [...this.voice.values()];
    return {
      online: this.online.size,
      inVoice: states.length,
      calls: new Set(states.map((s) => s.channelId)).size,
      streaming: states.filter((s) => s.screen).length,
    };
  }

  /** A pessoa está com o Resenha aberto e visível em algum aparelho agora. */
  isActive(userId: string) {
    return this.activeSockets.has(userId);
  }

  // ---------- Voz ----------

  /** último som tocado por pessoa (evita "metralhadora" de sons) */
  private lastSound = new Map<string, number>();

  private async onSoundboard(socket: Socket, payload: unknown) {
    const user = socket.data.user as PublicUser;
    const p = z.object({ soundId: z.string() }).safeParse(payload);
    const state = this.voice.get(socket.id);
    if (!p.success || !state) return { ok: false, error: 'Entre numa chamada para usar o soundboard.' };
    if (state.guildId) {
      const access = await memberAccess(this.db, state.guildId, user.id);
      if (!access || !has(access.perms, Perm.USE_SOUNDBOARD)) return { ok: false, error: 'Seu cargo não pode usar o soundboard neste servidor.' };
      if (isTimedOut(access)) return { ok: false, error: 'Você está de castigo neste servidor.' };
    }
    const sound = await usableExpression(this.db, p.data.soundId, user.id, 'sound');
    if (!sound) return { ok: false, error: 'Som não encontrado.' };
    const now = Date.now();
    if (now - (this.lastSound.get(user.id) ?? 0) < 1500) return { ok: false, error: 'Calma! Espere um pouquinho entre um som e outro.' };
    this.lastSound.set(user.id, now);
    this.idle.activity(socket.id);
    this.io.to(`voice:${state.channelId}`).emit('soundboard:play', {
      socketId: socket.id,
      userId: user.id,
      soundId: sound.id,
      fileId: sound.fileId,
      name: sound.name,
      emoji: sound.emoji,
    });
    return { ok: true };
  }

  private async onVoiceJoin(socket: Socket, payload: unknown) {
    const user = socket.data.user as PublicUser;
    if ((await killState(this.db)).calls) return { ok: false, error: 'As chamadas de voz estão temporariamente desligadas pela equipe do Resenha.' };
    const p = z
      .object({ channelId: z.string(), muted: z.boolean().optional(), deafened: z.boolean().optional(), confirmBlocked: z.boolean().optional() })
      .safeParse(payload);
    if (!p.success) return { ok: false, error: 'Requisição inválida.' };

    // canal de voz de um servidor do qual é membro, ou conversa direta da qual participa
    const [channel] = await this.db.query<{ guild_id: string | null; type: string }>(
      `select c.guild_id, c.type from channels c
       where c.id = $1 and (
         exists (select 1 from members m where m.guild_id = c.guild_id and m.user_id = $2)
         or exists (select 1 from dm_members d where d.channel_id = c.id and d.user_id = $2)
       )`,
      [p.data.channelId, user.id],
    );
    if (!channel || (channel.type !== 'voice' && channel.type !== 'dm')) {
      return { ok: false, error: 'Canal de voz não encontrado.' };
    }
    if (channel.type === 'dm') {
      const members = await this.db.query<{ user_id: string }>('select user_id from dm_members where channel_id = $1', [
        p.data.channelId,
      ]);
      // bloqueio (nos dois sentidos): não liga nem entra na ligação
      for (const m of members) {
        if (m.user_id === user.id) continue;
        try {
          await assertNotBlocked(this.db, user.id, m.user_id, 'call');
        } catch (err) {
          return { ok: false, error: (err as Error).message };
        }
      }
      this.dmMembers.set(p.data.channelId, members.map((m) => m.user_id));
    } else {
      const full = await loadChannel(this.db, p.data.channelId);
      const access = full?.guildId ? await memberAccess(this.db, full.guildId, user.id) : null;
      if (!full || !access || !canSee(access, full)) return { ok: false, error: 'Canal de voz não encontrado.' };
      if (isTimedOut(access)) return { ok: false, error: 'Você está de castigo neste servidor e não pode entrar em voz agora.' };
      if (access.rulesPending) return { ok: false, error: 'Aceite as regras do servidor para entrar nas calls (o botão "Aceito" fica no topo do servidor).' };
      const inChannel = [...this.voice.values()].filter((s) => s.channelId === full.id && s.userId !== user.id).length;
      const ticket = this.moveTickets.get(socket.id);
      const moved = !!ticket && ticket.channelId === full.id && ticket.until > Date.now();
      this.moveTickets.delete(socket.id);
      if (full.userLimit > 0 && inChannel >= full.userLimit && !moved) {
        return { ok: false, error: `Canal cheio (limite de ${full.userLimit} pessoa${full.userLimit > 1 ? "s" : ""}).` };
      }
      this.voiceAudience.set(full.id, await channelAudience(this.db, full));
    }

    // Aviso de bloqueio: tem alguém que EU bloqueei nesta call? Mostro o @usuário (a pessoa pode ter trocado nome e foto)
    // e só entro se eu confirmar ("entrar mesmo assim").
    if (!p.data.confirmBlocked) {
      const mine = new Set(await blockedByMe(this.db, user.id).catch((): string[] => []));
      const present = [...new Set([...this.voice.values()].filter((s) => s.channelId === p.data.channelId && mine.has(s.userId)).map((s) => s.userId))];
      if (present.length) {
        const blocked = await this.db.query<{ id: string; username: string; displayName: string }>(
          'select id, username, display_name as "displayName" from users where id = any($1)',
          [present],
        );
        return { ok: false, needsConfirm: true, blocked, error: 'Uma pessoa que você bloqueou está nesta call.' };
      }
    }

    // Um usuário só pode estar em uma chamada por vez (desconecta outro dispositivo/aba).
    for (const [sid, s] of this.voice) {
      if (s.userId === user.id && sid !== socket.id) {
        this.kickFromVoice(sid, 'Você entrou na voz em outro dispositivo.');
      }
    }
    this.leaveVoice(socket.id);

    const peers = [...this.voice.values()].filter((s) => s.channelId === p.data.channelId);
    if (peers.length >= config.maxVoicePeers) {
      return { ok: false, error: `Canal cheio (máximo de ${config.maxVoicePeers} pessoas).` };
    }

    const state: VoiceState = {
      socketId: socket.id,
      userId: user.id,
      guildId: channel.guild_id ?? '',
      channelId: p.data.channelId,
      muted: p.data.muted ?? false,
      deafened: p.data.deafened ?? false,
      camera: false,
      screen: false,
    };
    const mod = state.guildId ? this.voiceMod.get(`${state.guildId}:${user.id}`) : undefined;
    if (mod?.mute) state.serverMuted = true;
    if (mod?.deaf) state.serverDeafened = true;
    this.voice.set(socket.id, state);
    bump('voice_join');
    this.idleClock();
    socket.join(`voice:${state.channelId}`);
    for (const peer of peers) {
      this.io.to(peer.socketId).emit('voice:peer-joined', { socketId: socket.id, userId: user.id });
    }
    // transmissões restritas já em andamento: conta a quem chegou se pode assistir
    // (também as abertas a todos: o indicador de tela só aparece com confirmação positiva do servidor)
    for (const v of this.voice.values()) {
      if (v.socketId !== socket.id && v.channelId === state.channelId && (v.screen || this.screenAudience.has(v.socketId))) void this.sendScreenAccess(v.socketId, [socket.id]);
    }
    this.emitVoice(state, 'voice:state', state);

    // quem já estava na call e bloqueou quem chegou recebe o aviso (com o @, porque o nome e a foto podem ser outros)
    if (peers.length) {
      const blockers = await this.db.query<{ blocker_id: string }>('select blocker_id from user_blocks where blocked_id = $1 and blocker_id = any($2)', [user.id, [...new Set(peers.map((x) => x.userId))]]);
      for (const b of blockers) this.emitUser(b.blocker_id, 'voice:blocked-joined', { channelId: state.channelId, user: { id: user.id, username: user.username, displayName: user.displayName } });
    }

    if (channel.type === 'dm') {
      if (peers.length > 0) {
        // atendeu: para de tocar (inclusive nos outros aparelhos de quem atendeu)
        this.stopRing(state.channelId);
        this.emitUser(user.id, 'call:end-ring', { channelId: state.channelId });
      } else {
        this.startRing(socket, user, state.channelId);
      }
    }
    return { ok: true, peers: peers.map((s) => ({ socketId: s.socketId, userId: s.userId })), idle: this.idle.mode !== 'off' };
  }

  /** Entrega eventos de voz: ao servidor inteiro, ou só aos dois participantes da DM. */
  private emitVoice(state: VoiceState, event: string, payload: unknown) {
    if (state.guildId) {
      const audience = this.voiceAudience.get(state.channelId);
      if (!audience) this.emitGuild(state.guildId, event, payload);
      else for (const uid of audience) this.emitUser(uid, event, payload);
      return;
    }
    for (const uid of this.dmMembers.get(state.channelId) ?? []) this.emitUser(uid, event, payload);
  }

  private startRing(socket: Socket, caller: PublicUser, channelId: string) {
    const callee = (this.dmMembers.get(channelId) ?? []).find((id) => id !== caller.id);
    if (!callee) return;
    // offline: toca mesmo assim. O celular dela recebe "fulano está te ligando" e, se abrir o Resenha
    // enquanto toca, a chamada aparece na hora (ver o 'connection': quem conecta recebe o call:ring).
    // invisível conta como "offline" para quem liga: o toque e o aviso no celular seguem iguais (não revela a diferença)
    const offline = !this.shownPresence(callee);
    this.stopRing(channelId);
    if (offline) {
      socket.emit('call:ringing-offline', { channelId, userId: callee });
      void import('./push.ts')
        .then(({ sendPush }) => sendPush(this.db, [callee], { title: `📞 ${caller.displayName} está te ligando`, body: 'Toque para abrir o Resenha e atender.', channelId, tag: `call-${channelId}`, essential: true }))
        .catch(() => {});
    }
    const timer = setTimeout(() => {
      this.rings.delete(channelId);
      this.emitUser(callee, 'call:end-ring', { channelId, missed: true, from: caller });
      this.io.to(socket.id).emit('call:missed', { channelId, userId: callee });
      if (!this.online.has(callee)) {
        void import('./push.ts')
          .then(({ sendPush }) => sendPush(this.db, [callee], { title: `Chamada perdida de ${caller.displayName}`, body: 'Toque para ver a conversa.', channelId, tag: `call-${channelId}`, essential: true }))
          .catch(() => {});
      }
    }, offline ? config.ringTimeoutMs + 15_000 : config.ringTimeoutMs);
    this.rings.set(channelId, { caller, callerSocket: socket.id, callee, timer });
    this.emitUser(callee, 'call:ring', { channelId, from: caller });
  }

  private stopRing(channelId: string) {
    const ring = this.rings.get(channelId);
    if (!ring) return;
    clearTimeout(ring.timer);
    this.rings.delete(channelId);
  }

  private leaveVoice(socketId: string) {
    this.phoneCam.end(socketId, 'left-call'); // saiu da call: a câmera do celular desliga junto
    const state = this.voice.get(socketId);
    if (!state) return;
    this.voice.delete(socketId);
    this.idleClock();
    this.screenAudience.delete(socketId);
    // call vazia: o "Assistir juntos" e o chat privado acabam
    if (![...this.voice.values()].some((v) => v.channelId === state.channelId)) {
      if (this.together.get(state.channelId)?.dj) this.emitVoice(state, 'voice:dj', { channelId: state.channelId, active: false });
      this.together.delete(state.channelId);
      this.clearDjTimer(state.channelId);
      this.callChat.delete(state.channelId);
    }
    this.io.in(socketId).socketsLeave(`voice:${state.channelId}`);
    this.io.to(`voice:${state.channelId}`).emit('voice:peer-left', { socketId });
    this.emitVoice(state, 'voice:state-remove', { socketId, guildId: state.guildId });
    // quem ligou desistiu antes de atenderem: vira "chamada perdida" para o outro
    const ring = this.rings.get(state.channelId);
    if (ring && ring.callerSocket === socketId) {
      this.stopRing(state.channelId);
      this.emitUser(ring.callee, 'call:end-ring', { channelId: state.channelId, missed: true, from: ring.caller });
    }
  }

  private onTogether(socket: Socket, payload: unknown) {
    const v = this.voice.get(socket.id);
    if (!v) return { ok: false, error: 'Entre na call primeiro.' };
    // ('ended' é o player avisando sozinho que o vídeo acabou: não prova que há alguém ali)
    if ((payload as { action?: unknown } | null)?.action !== 'ended') this.idle.activity(socket.id);
    return this.applyTogether(v.channelId, (socket.data.user as PublicUser).id, payload);
  }

  /**
   * DJ do bot: age no "Assistir juntos" da call em que a pessoa está (precisa ser num canal de voz do servidor `guildId`).
   * `perms`: permissões da pessoa no servidor (quem administra pode parar a música dos outros).
   */
  dj(userId: string, guildId: string, payload: unknown): { ok: boolean; error?: string; skipped?: boolean; votes?: number; needed?: number; state?: TogetherState | null } {
    const v = this.voiceOfUser(userId).find((s) => s.guildId === guildId);
    if (!v) return { ok: false, error: 'Entre num canal de voz deste servidor para usar o DJ.' };
    const r = this.applyTogether(v.channelId, userId, payload, 'dj');
    return { ...r, state: this.together.get(v.channelId) ?? null };
  }

  /** O que está tocando na call (ou null), para os comandos do DJ. */
  togetherOf(userId: string, guildId: string): { state: TogetherState | null; people: number; channelId: string } | null {
    const v = this.voiceOfUser(userId).find((s) => s.guildId === guildId);
    if (!v) return null;
    return { state: this.together.get(v.channelId) ?? null, people: this.callPeople(v.channelId).size, channelId: v.channelId };
  }

  /** quem está na mesma call que a pessoa (neste servidor), para /times e /procurando */
  callMembers(userId: string, guildId: string): { channelId: string; userIds: string[] } | null {
    const v = this.voiceOfUser(userId).find((s) => s.guildId === guildId);
    return v ? { channelId: v.channelId, userIds: [...this.callPeople(v.channelId)] } : null;
  }

  /** pessoas (contas) na call; quem entrou por dois aparelhos conta uma vez */
  private callPeople(channelId: string) {
    return new Set([...this.voice.values()].filter((s) => s.channelId === channelId).map((s) => s.userId));
  }

  /** votos para pular o vídeo atual, por call (zeram quando troca o vídeo) */
  private skipVotes = new Map<string, { videoId: string; voters: Set<string> }>();

  private applyTogether(channelId: string, user: string, payload: unknown, origin: 'user' | 'dj' = 'user'): { ok: boolean; error?: string; skipped?: boolean; votes?: number; needed?: number } {
    const id = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
    const pos = z.number().min(0).max(86_400);
    const parsed = z
      .discriminatedUnion('action', [
        z.object({ action: z.literal('play'), videoId: id, title: z.string().max(200).nullable().optional(), position: pos.optional() }),
        z.object({ action: z.literal('enqueue'), videoId: id, title: z.string().max(200).nullable().optional(), front: z.boolean().optional() }),
        z.object({ action: z.literal('voteskip') }),
        z.object({ action: z.literal('pause'), position: pos }),
        z.object({ action: z.literal('resume'), position: pos }),
        z.object({ action: z.literal('seek'), position: pos }),
        z.object({ action: z.literal('next') }),
        z.object({ action: z.literal('ended'), videoId: id, position: pos.optional(), duration: pos.optional() }),
        z.object({ action: z.literal('remove'), index: z.number().int().min(0).max(100) }),
        z.object({ action: z.literal('stop') }),
      ])
      .safeParse(payload);
    if (!parsed.success) return { ok: false, error: 'Pedido inválido.' };
    const a = parsed.data;
    const now = Date.now();
    const cur = this.together.get(channelId) ?? null;
    let next: TogetherState | null = cur;
    // dj: a música foi pedida ao Resenha Bot (toca só o áudio, como um participante da call); a fila avançando mantém o modo
    const start = (videoId: string, title: string | null, by: string, position = 0, queue = cur?.queue ?? [], dj = origin === 'dj'): TogetherState => ({
      videoId,
      title,
      playing: true,
      position,
      at: now,
      by,
      queue,
      ...(videoId === cur?.videoId && cur.live ? { live: true } : {}),
      ...(dj ? { dj: true } : {}),
    });
    switch (a.action) {
      case 'play':
        next = start(a.videoId, a.title ?? null, user, a.position ?? 0);
        break;
      case 'enqueue':
        if (!cur) next = start(a.videoId, a.title ?? null, user);
        else if (cur.queue.length >= 50) return { ok: false, error: 'A fila já tem 50 vídeos.' };
        else {
          const item = { videoId: a.videoId, title: a.title ?? null, by: user };
          next = { ...cur, queue: a.front ? [item, ...cur.queue] : [...cur.queue, item] };
        }
        break;
      case 'voteskip': {
        if (!cur) return { ok: false, error: 'Não tem nada tocando agora.' };
        const people = this.callPeople(channelId);
        const needed = Math.floor(people.size / 2) + 1; // maioria da call
        const prev = this.skipVotes.get(channelId);
        const entry = prev && prev.videoId === cur.videoId ? prev : { videoId: cur.videoId, voters: new Set<string>() };
        entry.voters.add(user);
        const votes = [...entry.voters].filter((u) => people.has(u)).length;
        // quem colocou o vídeo pode pular na hora; senão, maioria
        if (votes >= needed || cur.by === user) {
          this.skipVotes.delete(channelId);
          const q = cur.queue;
          next = q.length ? start(q[0].videoId, q[0].title, q[0].by, 0, q.slice(1), !!cur.dj) : null;
          this.togetherEmit(channelId, next, now, user, 'next');
          return { ok: true, skipped: true, votes, needed };
        }
        this.skipVotes.set(channelId, entry);
        next = { ...cur, skip: { votes, needed } };
        this.togetherEmit(channelId, next, now, user, 'voteskip');
        return { ok: true, skipped: false, votes, needed };
      }
      case 'pause':
      case 'resume':
      case 'seek':
        if (!cur) return { ok: false };
        next = { ...cur, playing: a.action === 'seek' ? cur.playing : a.action === 'resume', position: a.position, at: now };
        break;
      case 'ended':
        // várias pessoas avisam que acabou: só a primeira conta
        if (!cur || cur.videoId !== a.videoId || now - cur.at < 3000) return { ok: true };
        // só acaba quando a linha do tempo de TODOS chegou ao fim: um player com defeito (ou um PC que
        // dormiu) não encerra o vídeo dos outros
        {
          const shared = cur.playing ? cur.position + (now - cur.at) / 1000 : cur.position;
          if (!a.duration || shared < a.duration - 10) return { ok: true };
        }
      // eslint-disable-next-line no-fallthrough
      case 'next': {
        const q = cur?.queue ?? [];
        next = q.length ? start(q[0].videoId, q[0].title, q[0].by, 0, q.slice(1), !!cur?.dj) : null;
        break;
      }
      case 'remove':
        if (!cur) return { ok: false };
        next = { ...cur, queue: cur.queue.filter((_, i) => i !== a.index) };
        break;
      case 'stop':
        next = null;
        break;
    }
    // trocou o vídeo: os votos de pular do anterior não valem
    if (!next || next.videoId !== cur?.videoId) this.skipVotes.delete(channelId);
    if (next && next.videoId !== cur?.videoId && next.skip) next = { ...next, skip: null };
    // avisa no chat privado da call o que foi colocado para tocar
    if (a.action === 'play' || a.action === 'enqueue') this.pushCallChat(channelId, { userId: user, content: a.title?.trim() || 'um vídeo do YouTube', kind: 'together' });
    this.togetherEmit(channelId, next, now, user, a.action);
    return { ok: true };
  }

  private togetherEmit(channelId: string, next: TogetherState | null, now: number, by: string, action: string) {
    const previous = this.together.get(channelId);
    const wasDj = !!previous?.dj;
    if (next) this.together.set(channelId, next);
    else this.together.delete(channelId);
    this.io.to(`voice:${channelId}`).emit('together:state', { channelId, state: next, now, by, action });
    // o Resenha Bot (DJ) "entra" e "sai" da call para o servidor inteiro (aparece na lista do canal de voz)
    if (wasDj !== !!next?.dj) {
      const st = [...this.voice.values()].find((v) => v.channelId === channelId);
      if (st) this.emitVoice(st, 'voice:dj', { channelId, active: !!next?.dj });
    }
    this.scheduleDjEnd(channelId, next);
    if (next && !next.dj && next.videoId !== previous?.videoId) {
      const videoId = next.videoId;
      void youtubeVideoDetails(videoId).then((details) => {
        const current = this.together.get(channelId);
        if (!details?.live || !current || current.videoId !== videoId || current.live || current.dj) return;
        const state = { ...current, live: true };
        this.together.set(channelId, state);
        this.io.to(`voice:${channelId}`).emit('together:state', { channelId, state, now: Date.now(), by, action: 'metadata' });
      });
    }
  }

  /** fim da faixa do DJ quando ninguém está ouvindo: quem ouve avisa que acabou; se ninguém ouve, o servidor avança pela duração */
  private djTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private clearDjTimer(channelId: string) {
    const t = this.djTimers.get(channelId);
    if (t) clearTimeout(t);
    this.djTimers.delete(channelId);
  }
  private scheduleDjEnd(channelId: string, state: TogetherState | null) {
    this.clearDjTimer(channelId);
    if (!state?.dj || !state.playing) return;
    const { videoId, at, position } = state;
    void youtubeDuration(videoId).then((duration) => {
      const cur = this.together.get(channelId);
      if (!duration || !cur || !cur.dj || cur.videoId !== videoId || cur.at !== at) return; // mudou enquanto buscava
      const ms = Math.max(0, (duration - position) * 1000 - (Date.now() - at)) + 2500;
      const t = setTimeout(() => {
        this.djTimers.delete(channelId);
        const now = this.together.get(channelId);
        if (now && now.videoId === videoId && now.dj) this.applyTogether(channelId, now.by, { action: 'ended', videoId, duration }, 'dj');
      }, ms);
      t.unref?.();
      this.djTimers.set(channelId, t);
    });
  }

  /** canais de voz (visíveis para esta pessoa) com o DJ tocando, para a lista do canal */
  private djChannelsFor(voiceStates: VoiceState[]): string[] {
    return [...new Set(voiceStates.map((v) => v.channelId))].filter((id) => this.together.get(id)?.dj);
  }

  /** A pessoa (userId) pode assistir a transmissão de quem está no socket `streamerSid`? */
  private async canWatchScreen(streamerSid: string, viewerUserId: string) {
    const a = this.screenAudience.get(streamerSid);
    const st = this.voice.get(streamerSid);
    if (!a || !st || a.mode === 'all' || viewerUserId === st.userId) return true;
    if (a.mode === 'only') return a.userIds.includes(viewerUserId);
    if (a.mode === 'except') return !a.userIds.includes(viewerUserId);
    const rows = await this.db.query(
      `select 1 from friendships where status = 'accepted'
         and ((requester_id = $1 and addressee_id = $2) or (requester_id = $2 and addressee_id = $1)) limit 1`,
      [st.userId, viewerUserId],
    );
    return rows.length > 0;
  }

  /** Conta a cada pessoa da call (ou só a `only`) se ela pode assistir a transmissão de `streamerSid`. */
  private async sendScreenAccess(streamerSid: string, only?: string[]) {
    const st = this.voice.get(streamerSid);
    if (!st) return;
    const channelId = st.channelId;
    const audience = this.screenAudience.get(streamerSid);
    const targets = only ?? [...this.voice.values()].filter((v) => v.channelId === st.channelId && v.socketId !== streamerSid).map((v) => v.socketId);
    for (const sid of targets) {
      const v = this.voice.get(sid);
      if (!v || v.channelId !== channelId) continue;
      const allowed = await this.canWatchScreen(streamerSid, v.userId).catch(() => false);
      // Uma mudança de audiência inicia outra consulta. Descarte o resultado anterior mesmo se ele terminar depois.
      if (this.voice.get(streamerSid) !== st || this.screenAudience.get(streamerSid) !== audience) return;
      if (this.voice.get(sid) !== v || v.channelId !== channelId) continue;
      this.io.to(sid).emit('screen:access', { socketId: streamerSid, allowed });
    }
  }

  private pushCallChat(channelId: string, m: Omit<CallChatMessage, 'id' | 'at'>) {
    const msg: CallChatMessage = { id: randomUUID(), at: Date.now(), ...m };
    const list = this.callChat.get(channelId) ?? [];
    list.push(msg);
    if (list.length > 200) list.splice(0, list.length - 200);
    this.callChat.set(channelId, list);
    this.io.to(`voice:${channelId}`).emit('callchat:message', { channelId, message: msg });
    return msg;
  }

  /** Chat privado da call: só quem está nela manda e recebe; nada vai para o banco. */
  private async onCallChat(socket: Socket, payload: unknown) {
    const v = this.voice.get(socket.id);
    if (!v) return { ok: false, error: 'Entre na call para usar o chat dela.' };
    const p = z.object({ content: z.string().trim().min(1).max(CALL_MESSAGE_LIMIT) }).safeParse(payload);
    if (!p.success) return { ok: false, error: `Mensagem vazia ou longa demais (até ${CALL_MESSAGE_LIMIT} caracteres).` };
    const user = socket.data.user as PublicUser;
    const now = Date.now();
    const recent = (this.lastCallChat.get(user.id) ?? []).filter((t) => now - t < 10_000);
    if (recent.length >= 8) return { ok: false, error: 'Calma! Muitas mensagens seguidas. Espere uns segundos.' };
    if (v.guildId) {
      const access = await memberAccess(this.db, v.guildId, user.id);
      if (!access) return { ok: false, error: 'Você não está mais neste servidor.' };
      if (isTimedOut(access)) return { ok: false, error: 'Você está de castigo neste servidor.' };
      const [g] = await this.db.query<{ invite_code: string }>('select invite_code from guilds where id = $1', [v.guildId]);
      const [c] = await this.db.query<{ name: string }>('select name from channels where id = $1', [v.channelId]);
      await checkAutomod(this.db, {
        guildId: v.guildId,
        channelName: c?.name ?? 'call',
        access,
        userId: user.id,
        inviteCode: g?.invite_code ?? '',
        texts: [p.data.content],
      });
    }
    // saiu da call enquanto conferia
    if (this.voice.get(socket.id)?.channelId !== v.channelId) return { ok: false, error: 'Você saiu da call.' };
    this.lastCallChat.set(user.id, [...recent, now]);
    this.idle.activity(socket.id);
    if (this.lastCallChat.size > 5000) for (const k of [...this.lastCallChat.keys()].slice(0, 1000)) this.lastCallChat.delete(k);
    const message = this.pushCallChat(v.channelId, { userId: user.id, content: p.data.content, kind: 'text' });
    bump('messages');
    return { ok: true, message };
  }

  /** Apaga a própria mensagem do chat privado. */
  private onCallChatDelete(socket: Socket, payload: unknown) {
    const v = this.voice.get(socket.id);
    const p = z.object({ id: z.string().max(64) }).safeParse(payload);
    if (!v || !p.success) return { ok: false };
    const list = this.callChat.get(v.channelId) ?? [];
    const i = list.findIndex((m) => m.id === p.data.id);
    if (i < 0) return { ok: true };
    if (list[i].userId !== (socket.data.user as PublicUser).id) return { ok: false, error: 'Você só pode apagar as suas mensagens.' };
    list.splice(i, 1);
    this.io.to(`voice:${v.channelId}`).emit('callchat:delete', { channelId: v.channelId, id: p.data.id });
    return { ok: true };
  }

  private async onVoiceMod(socket: Socket, payload: unknown) {
    const actor = socket.data.user as PublicUser;
    const p = z
      .object({
        action: z.enum(['move', 'disconnect', 'mute', 'unmute', 'deafen', 'undeafen']),
        socketId: z.string(),
        channelId: z.string().optional(),
      })
      .safeParse(payload);
    if (!p.success) return { ok: false, error: 'Requisição inválida.' };
    const { action } = p.data;
    const target = this.voice.get(p.data.socketId);
    if (!target || !target.guildId) return { ok: false, error: 'Essa pessoa não está mais na call.' };
    const need = action === 'move' || action === 'disconnect' ? Perm.MOVE_MEMBERS : action === 'mute' || action === 'unmute' ? Perm.MUTE_MEMBERS : Perm.DEAFEN_MEMBERS;
    const [me, them] = await Promise.all([memberAccess(this.db, target.guildId, actor.id), memberAccess(this.db, target.guildId, target.userId)]);
    if (!me || !has(me.perms, need)) return { ok: false, error: 'Seu cargo não tem permissão para isso neste servidor.' };
    if (!them) return { ok: false, error: 'Essa pessoa não está mais no servidor.' };
    // ninguém mexe em quem está no mesmo nível ou acima (o dono só mexe em si mesmo... e em todos)
    if (target.userId !== actor.id && topRolePosition(me.ctx, actor.id, me.roleIds) <= topRolePosition(them.ctx, target.userId, them.roleIds)) {
      return { ok: false, error: 'Você só pode fazer isso com quem tem cargo abaixo do seu.' };
    }
    const actorName = (await this.db.query<{ name: string }>(
      `select coalesce(m.nick, u.display_name) as name from users u left join members m on m.user_id = u.id and m.guild_id = $2 where u.id = $1`,
      [actor.id, target.guildId],
    ))[0]?.name ?? actor.displayName;
    const targetLabel = (await this.db.query<{ name: string }>('select display_name as name from users where id = $1', [target.userId]))[0]?.name ?? 'alguém';
    const who = { type: 'user' as const, id: target.userId, label: targetLabel };
    const from = await loadChannel(this.db, target.channelId);

    if (action === 'move') {
      const dest = p.data.channelId ? await loadChannel(this.db, p.data.channelId) : null;
      if (!dest || dest.guildId !== target.guildId || dest.type !== 'voice') return { ok: false, error: 'Canal de voz não encontrado.' };
      if (dest.id === target.channelId) return { ok: true };
      if (!canSee(them, dest)) return { ok: false, error: 'Essa pessoa não tem acesso a esse canal.' };
      if ([...this.voice.values()].filter((v) => v.channelId === dest.id).length >= config.maxVoicePeers) {
        return { ok: false, error: `Esse canal está cheio (máximo de ${config.maxVoicePeers} pessoas).` };
      }
      this.moveTickets.set(target.socketId, { channelId: dest.id, until: Date.now() + 20_000 });
      this.io.to(target.socketId).emit('voice:move', { channelId: dest.id, by: actorName });
      await audit(this.db, target.guildId, actor.id, 'voice_move', who, { from: from?.name ?? '', to: dest.name });
      return { ok: true };
    }
    if (action === 'disconnect') {
      this.kickFromVoice(target.socketId, `${actorName} tirou você da call.`);
      await audit(this.db, target.guildId, actor.id, 'voice_disconnect', who, { from: from?.name ?? '' });
      return { ok: true };
    }
    const key = `${target.guildId}:${target.userId}`;
    const cur = this.voiceMod.get(key) ?? { mute: false, deaf: false };
    if (action === 'mute' || action === 'unmute') cur.mute = action === 'mute';
    else cur.deaf = action === 'deafen';
    if (cur.mute || cur.deaf) this.voiceMod.set(key, cur);
    else this.voiceMod.delete(key);
    // vale em qualquer aparelho dessa pessoa nesse servidor
    for (const v of this.voice.values()) {
      if (v.guildId !== target.guildId || v.userId !== target.userId) continue;
      v.serverMuted = cur.mute || undefined;
      v.serverDeafened = cur.deaf || undefined;
      this.emitVoice(v, 'voice:state', v);
      this.io.to(v.socketId).emit('voice:server-mod', { muted: cur.mute, deafened: cur.deaf, action, by: actorName });
    }
    await audit(this.db, target.guildId, actor.id, `voice_${action}` as 'voice_mute', who, { channel: from?.name ?? '' });
    return { ok: true };
  }

  private kickFromVoice(socketId: string, reason: string, code?: 'idle') {
    this.io.to(socketId).emit('voice:kicked', { reason, ...(code ? { code } : {}) });
    this.leaveVoice(socketId);
  }
}

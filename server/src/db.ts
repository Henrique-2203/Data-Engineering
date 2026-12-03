import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { config } from './config.ts';
import { DEFAULT_EVERYONE_PERMISSIONS, Perm } from '../../shared/permissions.ts';

export interface Db {
  query<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<T[]>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
  /** Lê tudo numa "foto" consistente do banco (usado pelo backup). */
  snapshot<T>(fn: (query: Db['query']) => Promise<T>): Promise<T>;
}

/**
 * Saúde do ARMAZENAMENTO do banco (N4.2.1). Erros da classe 58 do Postgres (58P01 arquivo/pasta não existe, 58P02 já existe, 58030 E/S)
 * significam que os arquivos do banco sumiram ou mudaram no disco POR FORA do servidor (no laboratório do Windows o banco embutido ficava
 * em %TEMP%, que o sistema ou o antivírus podem limpar). Nada é escondido: o erro continua subindo para quem chamou, e aqui fica o registro
 * (sem dados de pessoas) para o diagnóstico e um aviso claro no console, uma vez.
 */
export interface StorageFault {
  at: string;
  code: string;
  routine: string | null;
  /** pastas essenciais do banco embutido que não existem mais no disco (conferido na hora da falha) */
  missing: string[];
  count: number;
}
let storageFault: StorageFault | null = null;
export const dbStorageFault = () => storageFault;
const ESSENTIAL = ['PG_VERSION', 'base', 'global', 'pg_tblspc', 'pg_wal'];
function noteDbError(e: unknown, embeddedDir: string | null) {
  const code = String((e as { code?: string })?.code ?? '');
  if (!/^58/.test(code)) return;
  const missing = embeddedDir ? ESSENTIAL.filter((f) => !existsSync(path.join(embeddedDir, f))) : [];
  const first = !storageFault;
  storageFault = { at: new Date().toISOString(), code, routine: (e as { routine?: string })?.routine ?? null, missing, count: (storageFault?.count ?? 0) + 1 };
  if (first)
    console.error(
      `[db] ARMAZENAMENTO DO BANCO DANIFICADO (${code}): arquivos do banco sumiram ou mudaram no disco por fora do servidor` +
        (missing.length ? `; faltam: ${missing.join(', ')}` : '') +
        '. Os dados gravados depois disso não são confiáveis. No laboratório: pare e suba de novo (o banco do laboratório é descartável).',
    );
}

const SCHEMA = /* sql */ `
create table if not exists users (
  id text primary key,
  username text not null unique,
  display_name text not null,
  password_hash text not null,
  avatar_color text not null,
  created_at timestamptz not null default now()
);

create table if not exists sessions (
  token_hash text primary key,
  user_id text not null references users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists sessions_user_idx on sessions(user_id);

create table if not exists guilds (
  id text primary key,
  name text not null,
  owner_id text not null references users(id) on delete cascade,
  invite_code text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists members (
  guild_id text not null references guilds(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (guild_id, user_id)
);
create index if not exists members_user_idx on members(user_id);

create table if not exists channels (
  id text primary key,
  guild_id text not null references guilds(id) on delete cascade,
  name text not null,
  type text not null check (type in ('text', 'voice')),
  position integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists channels_guild_idx on channels(guild_id);

create table if not exists messages (
  id text primary key,
  channel_id text not null references channels(id) on delete cascade,
  author_id text not null references users(id) on delete cascade,
  content text not null,
  created_at timestamptz not null default clock_timestamp(),
  edited_at timestamptz
);
create index if not exists messages_channel_idx on messages(channel_id, created_at desc);

-- v2: mensagens diretas (canais sem servidor) e amizades
alter table channels alter column guild_id drop not null;
alter table channels drop constraint if exists channels_type_check;
alter table channels add constraint channels_type_check check (type in ('text', 'voice', 'dm'));

create table if not exists dm_members (
  channel_id text not null references channels(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  primary key (channel_id, user_id)
);
create index if not exists dm_members_user_idx on dm_members(user_id);

create table if not exists friendships (
  requester_id text not null references users(id) on delete cascade,
  addressee_id text not null references users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  primary key (requester_id, addressee_id)
);
create index if not exists friendships_addressee_idx on friendships(addressee_id);

create table if not exists user_blocks (
  blocker_id text not null references users(id) on delete cascade,
  blocked_id text not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id)
);
create index if not exists user_blocks_blocked_idx on user_blocks(blocked_id);

-- v3: respostas, reações e imagens
alter table messages add column if not exists reply_to_id text;

create table if not exists reactions (
  message_id text not null references messages(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  emoji text not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (message_id, user_id, emoji)
);

create table if not exists attachments (
  id text primary key,
  message_id text references messages(id) on delete cascade,
  uploader_id text not null references users(id) on delete cascade,
  filename text not null,
  mime text not null,
  size integer not null,
  width integer,
  height integer,
  data bytea not null,
  created_at timestamptz not null default now()
);
create index if not exists attachments_message_idx on attachments(message_id);

-- v4: cargos, permissões, categorias, moderação e personalização do servidor
alter table guilds add column if not exists description text not null default '';
alter table guilds add column if not exists icon_id text;
alter table guilds add column if not exists banner_id text;
alter table guilds add column if not exists everyone_permissions integer not null default ${DEFAULT_EVERYONE_PERMISSIONS};

create table if not exists roles (
  id text primary key,
  guild_id text not null references guilds(id) on delete cascade,
  name text not null,
  color text not null default '#99aab5',
  position integer not null default 0,
  permissions integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists roles_guild_idx on roles(guild_id);

create table if not exists member_roles (
  guild_id text not null,
  user_id text not null,
  role_id text not null references roles(id) on delete cascade,
  primary key (guild_id, user_id, role_id),
  foreign key (guild_id, user_id) references members(guild_id, user_id) on delete cascade
);

alter table members add column if not exists timeout_until timestamptz;

create table if not exists bans (
  guild_id text not null references guilds(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  reason text not null default '',
  banned_by text,
  created_at timestamptz not null default now(),
  primary key (guild_id, user_id)
);

create table if not exists categories (
  id text primary key,
  guild_id text not null references guilds(id) on delete cascade,
  name text not null,
  position integer not null default 0,
  created_at timestamptz not null default now()
);

alter table channels add column if not exists category_id text references categories(id) on delete set null;
alter table channels add column if not exists allowed_role_ids text[];
alter table channels add column if not exists bitrate integer not null default 128;
alter table channels add column if not exists user_limit integer not null default 0;

alter table messages add column if not exists mention_everyone boolean not null default false;

-- v5: perfil social
alter table users add column if not exists avatar_id text;
alter table users add column if not exists banner_id text;
alter table users add column if not exists bio text not null default '';
alter table users add column if not exists pronouns text not null default '';
alter table users add column if not exists links jsonb not null default '[]';
alter table users add column if not exists status_text text;
alter table users add column if not exists status_emoji text;
alter table users add column if not exists status_expires_at timestamptz;

-- v6: emojis, figurinhas, soundboard e perfil por servidor
create table if not exists expressions (
  id text primary key,
  guild_id text not null references guilds(id) on delete cascade,
  kind text not null check (kind in ('emoji', 'sticker', 'sound')),
  name text not null,
  file_id text not null,
  emoji text,
  created_by text references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists expressions_guild_idx on expressions(guild_id);
alter table messages add column if not exists sticker_id text;
alter table members add column if not exists nick text;
alter table members add column if not exists avatar_id text;
alter table guilds alter column everyone_permissions set default ${DEFAULT_EVERYONE_PERMISSIONS};

-- migrações que rodam uma vez só (ex.: dar as permissões novas ao @todos dos servidores que já existiam)
create table if not exists schema_flags (name text primary key);
with first_time as (insert into schema_flags (name) values ('v6_everyone_perms') on conflict do nothing returning 1)
update guilds set everyone_permissions = everyone_permissions | ${Perm.USE_SOUNDBOARD | Perm.CHANGE_NICKNAME}
where exists (select 1 from first_time);

-- v7: segurança e privacidade
alter table sessions add column if not exists device text not null default '';
alter table sessions add column if not exists last_seen_at timestamptz not null default now();
alter table users add column if not exists totp_secret text;
alter table users add column if not exists totp_enabled boolean not null default false;
alter table users add column if not exists totp_last_step bigint not null default 0;
alter table users add column if not exists terms_accepted_at timestamptz;
alter table users add column if not exists password_changed_at timestamptz;
create table if not exists recovery_codes (
  user_id text not null references users(id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (user_id, code_hash)
);

-- v8: denúncias e suspensão de contas
create table if not exists reports (
  id text primary key,
  reporter_id text references users(id) on delete set null,
  target_type text not null check (target_type in ('message', 'user', 'guild')),
  target_id text not null,
  target_user_id text references users(id) on delete set null,
  guild_id text,
  reason text not null,
  details text not null default '',
  snapshot jsonb not null default '{}',
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  resolution text,
  handled_by text references users(id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists reports_status_idx on reports(status, created_at desc);
alter table users add column if not exists suspended_at timestamptz;
alter table users add column if not exists suspended_reason text;

-- v9: lista de espera (página inicial)
create table if not exists waitlist (
  id text primary key,
  name text not null,
  email text not null unique,
  whatsapp text,
  platforms text[] not null default '{}',
  source text,
  consent_at timestamptz not null,
  invited_at timestamptz,
  created_at timestamptz not null default clock_timestamp()
);

-- v10: painel de números (só contadores somados por dia, sem identificar ninguém)
create table if not exists daily_stats (
  day date not null,
  metric text not null,
  key text not null default '',
  count integer not null default 0,
  primary key (day, metric, key)
);
alter table users add column if not exists last_active_on date;

-- imagens (ícone/banner do servidor, foto/banner de perfil): pequenas e substituídas, nunca acumuladas
create table if not exists images (
  id text primary key,
  uploader_id text references users(id) on delete set null,
  mime text not null,
  size integer not null,
  data bytea not null,
  created_at timestamptz not null default now()
);

-- v11: arquivos fora do banco (Cloudflare R2) ou na tabela blobs; lixeira de arquivos; cotas; backups
alter table attachments add column if not exists storage_key text;
alter table attachments alter column data drop not null;
alter table attachments add column if not exists kind text not null default 'image';
alter table attachments add column if not exists guild_id text;
alter table images add column if not exists storage_key text;
alter table images alter column data drop not null;
create index if not exists attachments_uploader_idx on attachments(uploader_id);
create index if not exists attachments_guild_idx on attachments(guild_id) where guild_id is not null;
create table if not exists blobs (
  key text primary key,
  data bytea not null
);
-- quando uma linha com arquivo some (mensagem apagada, conta excluída...), o arquivo vai para a lixeira
create table if not exists storage_trash (
  key text primary key,
  deleted_at timestamptz not null default now()
);
create or replace function resenha_trash_file() returns trigger language plpgsql as $$
begin
  if old.storage_key is not null then
    insert into storage_trash (key) values (old.storage_key) on conflict do nothing;
  end if;
  return old;
end $$;
drop trigger if exists attachments_trash on attachments;
create trigger attachments_trash after delete on attachments for each row execute function resenha_trash_file();
drop trigger if exists images_trash on images;
create trigger images_trash after delete on images for each row execute function resenha_trash_file();
create table if not exists server_secrets (
  name text primary key,
  value text not null
);
-- v12: e-mail confirmado, códigos por e-mail e histórico de segurança da conta
alter table users add column if not exists email text;
alter table users add column if not exists email_verified_at timestamptz;
alter table users add column if not exists password_checked_at timestamptz;
alter table users add column if not exists password_leaked boolean not null default false;
create unique index if not exists users_email_idx on users (lower(email)) where email is not null;
create table if not exists email_codes (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  purpose text not null,
  email text not null,
  code_hash text not null,
  attempts integer not null default 0,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists email_codes_user_idx on email_codes(user_id, purpose);
create table if not exists security_events (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  type text not null,
  device text,
  detail text,
  created_at timestamptz not null default now()
);
create index if not exists security_events_user_idx on security_events(user_id, created_at desc);
-- v13: cadastro com e-mail confirmado (a conta só nasce depois do código)
create table if not exists pending_signups (
  id text primary key,
  email text not null,
  username text not null,
  display_name text not null,
  password_hash text not null,
  password_checked boolean not null default false,
  terms boolean not null default false,
  code_hash text not null,
  attempts integer not null default 0,
  sends integer not null default 1,
  last_sent_at timestamptz not null default now(),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
-- v14: registro de auditoria dos servidores
create table if not exists audit_log (
  id text primary key,
  guild_id text not null references guilds(id) on delete cascade,
  actor_id text references users(id) on delete set null,
  action text not null,
  target_type text,
  target_id text,
  target_label text,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists audit_log_guild_idx on audit_log(guild_id, created_at desc);
-- v15: Etapa 4 (fixar, enquetes, modo lento, moderação automática, eventos e notificações no celular)
alter table messages add column if not exists pinned_at timestamptz;
alter table messages add column if not exists pinned_by text;
create index if not exists messages_pinned_idx on messages(channel_id, pinned_at) where pinned_at is not null;
create index if not exists messages_author_idx on messages(author_id, channel_id, created_at desc);
create table if not exists polls (
  message_id text primary key references messages(id) on delete cascade,
  question text not null,
  options jsonb not null,
  multi boolean not null default false,
  ends_at timestamptz not null
);
create table if not exists poll_votes (
  message_id text not null references polls(message_id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  option integer not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (message_id, user_id, option)
);
alter table channels add column if not exists slowmode integer not null default 0;
alter table guilds add column if not exists automod jsonb not null default '{}';
create table if not exists guild_events (
  id text primary key,
  guild_id text not null references guilds(id) on delete cascade,
  channel_id text references channels(id) on delete set null,
  creator_id text references users(id) on delete set null,
  title text not null,
  description text not null default '',
  starts_at timestamptz not null,
  ends_at timestamptz,
  notified boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists guild_events_guild_idx on guild_events(guild_id, starts_at);
create table if not exists guild_event_interest (
  event_id text not null references guild_events(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  primary key (event_id, user_id)
);
create table if not exists push_subscriptions (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  failures integer not null default 0,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on push_subscriptions(user_id);
with first_time as (insert into schema_flags (name) values ('v15_everyone_events') on conflict do nothing returning 1)
update guilds set everyone_permissions = everyone_permissions | ${Perm.CREATE_EVENTS}
where exists (select 1 from first_time);
-- v16: suporte (chamados) e novidades já vistas por conta
create table if not exists support_tickets (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  category text not null,
  subject text not null,
  status text not null default 'open' check (status in ('open', 'answered', 'closed')),
  user_unread boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists support_tickets_user_idx on support_tickets(user_id, updated_at desc);
create index if not exists support_tickets_status_idx on support_tickets(status, updated_at);
create table if not exists support_messages (
  id text primary key,
  ticket_id text not null references support_tickets(id) on delete cascade,
  from_team boolean not null default false,
  body text not null,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists support_messages_ticket_idx on support_messages(ticket_id, created_at);
alter table users add column if not exists changelog_seen text;
-- v17: banner da call ('preset:<tema>', 'upload' = imagem enviada, 'profile' = banner do perfil)
alter table users add column if not exists call_banner text;
alter table users add column if not exists call_banner_image text;
alter table users add column if not exists call_banner_pos smallint not null default 50;
-- v18: diagnóstico da call anexado ao chamado ("Relatar problema da call")
alter table support_tickets add column if not exists diagnostics jsonb;
-- v19: saúde das calls (só somas por dia, sem identificar ninguém) e erros do site agrupados
create table if not exists call_health (
  day date not null,
  metric text not null,
  sum double precision not null default 0,
  count integer not null default 0,
  primary key (day, metric)
);
create table if not exists client_errors (
  day date not null,
  hash text not null,
  message text not null,
  count integer not null default 0,
  version text,
  last_at timestamptz not null default now(),
  primary key (day, hash)
);
-- v40: códigos de convite pessoais (cada um com limite de contas e quem trouxe quem)
create table if not exists signup_codes (
  code text primary key,
  label text not null default '',
  owner_id text references users(id) on delete set null,
  max_uses integer,
  uses integer not null default 0,
  active boolean not null default true,
  is_general boolean not null default false,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists signup_codes_owner_idx on signup_codes(owner_id);
alter table users add column if not exists signup_code text;
alter table pending_signups add column if not exists signup_code text;
-- códigos anteriores ainda valem (e-mail atrasado, reenvio, cancelar e refazer)
alter table pending_signups add column if not exists prev_code_hashes text[] not null default '{}';
-- v41: convite pela lista de espera (o código vira da pessoa quando ela cria a conta)
alter table signup_codes add column if not exists waitlist_id text;
alter table waitlist add column if not exists invite_code text;
-- v42: convite automático da lista de espera (liga/desliga no painel)
alter table waitlist add column if not exists invited_by text;
create table if not exists app_settings (
  name text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
-- v49: anel de Fundador escolhido ('raiz' | 'aurora' | 'selo' | 'none'; null = o padrão, Raiz). Só aparece com apoio confirmado.
alter table users add column if not exists founder_ring text;
-- v48: suspensão da conta com prazo (null = até a equipe reativar)
alter table users add column if not exists suspended_until timestamptz;
alter table users add column if not exists suspended_by text;
-- v47: até onde cada pessoa leu cada canal (contador de mensagens não lidas)
create table if not exists channel_reads (
  user_id text not null references users(id) on delete cascade,
  channel_id text not null references channels(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (user_id, channel_id)
);
insert into app_settings (name, value) values ('unread_since', to_jsonb(now()::text)) on conflict (name) do nothing;
-- v46: boas-vindas do servidor (janela para quem chega + aviso "fulano chegou" num canal)
alter table guilds add column if not exists welcome_text text not null default '';
alter table guilds add column if not exists welcome_channel_id text;
alter table messages add column if not exists system text;
-- v45: servidores públicos (Explorar), tirados da lista pela equipe, e registro de quando a equipe vê o contexto de uma denúncia
alter table guilds add column if not exists public boolean not null default false;
alter table guilds add column if not exists category text not null default '';
alter table guilds add column if not exists unlisted boolean not null default false;
create table if not exists admin_access_log (
  id text primary key,
  admin_id text references users(id) on delete set null,
  report_id text,
  kind text not null,
  created_at timestamptz not null default now()
);
-- v44: servidor oficial (entrada automática uma vez), canal de avisos e regras com "Aceito"
alter table users add column if not exists official_auto_at timestamptz;
alter table channels add column if not exists announce boolean not null default false;
alter table guilds add column if not exists rules text not null default '';
alter table guilds add column if not exists rules_required boolean not null default false;
alter table members add column if not exists rules_accepted_at timestamptz;
-- v45: card de apoio (no máximo um por mês para cada pessoa)
alter table users add column if not exists apoio_card_month text;
-- v43: "Apoie o Resenha" (apoio voluntário por Pix; selo de Apoiador Fundador)
create table if not exists supporters (
  user_id text primary key references users(id) on delete cascade,
  code text unique not null,
  status text not null default 'none',
  claimed_at timestamptz,
  confirmed_at timestamptz,
  confirmed_by text,
  amount_cents integer,
  show_badge boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists backups (
  id text primary key,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  size bigint,
  tables integer,
  rows bigint,
  verified boolean,
  error text
);

-- v60: bots da casa (recurso em teste). O bot é um usuário especial (is_bot) que ninguém consegue usar para entrar.
alter table users add column if not exists is_bot boolean not null default false;
create table if not exists guild_bots (
  guild_id text not null references guilds(id) on delete cascade,
  bot_id text not null references users(id) on delete cascade,
  installed_by text references users(id) on delete set null,
  installed_at timestamptz not null default now(),
  disabled_commands text[] not null default '{}',
  primary key (guild_id, bot_id)
);
-- quem usou o comando (a mensagem do bot mostra "@fulano usou /dado") e o cartão da resposta
alter table messages add column if not exists interaction jsonb;
alter table messages add column if not exists embeds jsonb;
create table if not exists bot_reminders (
  id text primary key,
  guild_id text not null references guilds(id) on delete cascade,
  channel_id text not null references channels(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  text text not null,
  due_at timestamptz not null,
  sent_at timestamptz
);
create index if not exists bot_reminders_due_idx on bot_reminders(due_at) where sent_at is null;

-- v61: tickets de ajuda/suporte do servidor (o canal do ticket é privado: autor + dono + administradores + cargos escolhidos)
alter table channels add column if not exists allowed_user_ids text[];
alter table guild_bots add column if not exists config jsonb not null default '{}';
create table if not exists tickets (
  id text primary key,
  guild_id text not null references guilds(id) on delete cascade,
  channel_id text references channels(id) on delete set null,
  number integer not null,
  opener_id text not null references users(id) on delete cascade,
  subject text not null,
  status text not null default 'open',
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by text references users(id) on delete set null,
  unique (guild_id, number)
);
create index if not exists tickets_channel_idx on tickets(channel_id);

-- v62: bots de terceiros (recurso "botdev"). O bot é um usuário (is_bot) com token próprio; só o dono do bot gerencia.
-- O token NÃO fica guardado (só o hash). Os comandos que o bot registra aparecem no "/" dos servidores onde ele foi instalado.
create table if not exists bot_apps (
  user_id text primary key references users(id) on delete cascade,
  owner_id text not null references users(id) on delete cascade,
  description text not null default '',
  token_hash text not null,
  signing_secret text not null,
  interactions_url text,
  created_at timestamptz not null default now(),
  token_rotated_at timestamptz not null default now(),
  disabled_at timestamptz
);
create index if not exists bot_apps_owner_idx on bot_apps(owner_id);
create table if not exists bot_app_errors (
  id bigserial primary key,
  bot_id text not null references users(id) on delete cascade,
  at timestamptz not null default now(),
  command text not null,
  reason text not null
);
create index if not exists bot_app_errors_bot_idx on bot_app_errors(bot_id, at desc);

create table if not exists bot_app_commands (
  bot_id text not null references users(id) on delete cascade,
  name text not null,
  description text not null,
  usage text not null default '',
  primary key (bot_id, name)
);
-- v63: Notification Engine (fase N1). Fonte da verdade das notificações no servidor: evento -> notificação por conta -> fila de entrega.
-- Textos sempre genéricos (sem dados de terceiros). Incidentes administrativos NÃO ganham tabela aqui: chamados, denúncias e apoios
-- já têm o próprio estado de resolução (support_tickets.status, reports.status, supporters.status); duplicá-lo criaria dois "resolvidos".
create table if not exists notification_events (
  id text primary key,
  type text not null,
  category text not null,
  scope text not null check (scope in ('admin', 'personal')),
  priority smallint not null check (priority between 0 and 4),
  entity_type text,
  entity_id text,
  dedupe_key text not null unique,
  created_at timestamptz not null default now()
);
create index if not exists notification_events_created_idx on notification_events(created_at);
create table if not exists notifications (
  id text primary key,
  event_id text not null references notification_events(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  scope text not null check (scope in ('admin', 'personal')),
  category text not null,
  priority smallint not null check (priority between 0 and 4),
  title text not null,
  body text not null,
  target text not null,
  entity_id text,
  group_key text,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  unique (event_id, user_id)
);
create index if not exists notifications_user_idx on notifications(user_id, created_at desc, id desc);
create index if not exists notifications_unread_idx on notifications(user_id, created_at desc) where read_at is null;
create index if not exists notifications_group_idx on notifications(user_id, group_key, created_at desc) where group_key is not null;
create index if not exists notifications_expires_idx on notifications(expires_at) where expires_at is not null;
create table if not exists notification_preferences (
  user_id text not null references users(id) on delete cascade,
  category text not null,
  mode text not null check (mode in ('immediate', 'digest', 'center', 'off')),
  updated_at timestamptz not null default now(),
  primary key (user_id, category)
);
create table if not exists notification_outbox (
  id text primary key,
  notification_id text not null references notifications(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  channel text not null check (channel in ('socket', 'webpush')),
  -- reservado para a fase N4 (entrega por dispositivo); hoje o canal webpush atende todos os aparelhos inscritos da conta
  device_id text,
  status text not null default 'queued' check (status in ('queued', 'processing', 'retry', 'sent', 'failed', 'expired', 'suppressed')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  expires_at timestamptz not null,
  locked_until timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  unique (notification_id, channel)
);
create index if not exists notification_outbox_due_idx on notification_outbox(next_attempt_at) where status in ('queued', 'retry', 'processing');
create index if not exists notification_outbox_done_idx on notification_outbox(created_at) where status not in ('queued', 'retry', 'processing');
create table if not exists notification_deliveries (
  id bigserial primary key,
  outbox_id text not null,
  notification_id text not null,
  channel text not null,
  status text not null check (status in ('queued', 'processing', 'provider_accepted', 'temp_failed', 'failed', 'expired', 'client_confirmed', 'suppressed')),
  attempt integer not null default 0,
  detail text,
  at timestamptz not null default now()
);
create index if not exists notification_deliveries_at_idx on notification_deliveries(at);
create index if not exists notification_deliveries_notification_idx on notification_deliveries(notification_id);
-- v64: confiabilidade da N1 (revisão independente). Tudo idempotente: bancos que já têm as tabelas da N1 ganham só o que falta.
-- reserva da fila: o resultado só vale para quem ainda é o dono da reserva (lease) daquela tentativa
alter table notification_outbox add column if not exists lease text;
-- resultado agregado da entrega: total | partial | emitted | none (o estado em si continua em status)
alter table notification_outbox add column if not exists outcome text;
-- o MÍNIMO por inscrição de Web Push (não é o gerenciamento de dispositivos da N4): quais inscrições já aceitaram, quais falharam
-- (temporária/permanente) para uma entrega. Sem endpoint, chaves nem tokens: só o id interno da inscrição.
create table if not exists notification_push_attempts (
  outbox_id text not null references notification_outbox(id) on delete cascade,
  subscription_id text not null,
  status text not null check (status in ('accepted', 'temporary', 'permanent')),
  attempts integer not null default 0,
  last_error text,
  updated_at timestamptz not null default now(),
  primary key (outbox_id, subscription_id)
);
-- estados novos do histórico de entregas: emitted (Socket.IO), no_client (ninguém conectado) e partial (Web Push parcial)
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'notification_deliveries_status_v2') then
    alter table notification_deliveries drop constraint if exists notification_deliveries_status_check;
    alter table notification_deliveries add constraint notification_deliveries_status_v2
      check (status in ('queued', 'processing', 'provider_accepted', 'temp_failed', 'failed', 'expired', 'client_confirmed', 'suppressed', 'emitted', 'no_client', 'partial'));
  end if;
end $$;
-- a confirmação do cliente é idempotente: no máximo UMA por notificação e canal
create unique index if not exists notification_deliveries_confirmed_uniq on notification_deliveries(notification_id, channel) where status = 'client_confirmed';
-- sincronização do estado de leitura entre aparelhos (consulta por read_at)
create index if not exists notifications_read_idx on notifications(user_id, read_at, id) where read_at is not null;

-- v66: identidade das INSTALAÇÕES (N4.1). push_subscriptions continua sendo a tabela (nenhuma inscrição Web Push existente é invalidada;
-- as linhas antigas viram "web / webpush / permissão desconhecida"). Uma instalação = um navegador ou app autenticado, com id ALEATÓRIO
-- criado pelo próprio app (nunca hardware, IMEI ou IP). endpoint guarda a credencial do canal (endpoint Web Push; no futuro o token do FCM)
-- e NUNCA sai em API nem diagnóstico. A linha acompanha a SESSÃO: encerrar a sessão (sair, trocar senha, expirar) apaga a instalação.
alter table push_subscriptions alter column p256dh drop not null;
alter table push_subscriptions alter column auth drop not null;
alter table push_subscriptions add column if not exists install_id text;
alter table push_subscriptions add column if not exists platform text not null default 'web' check (platform in ('web', 'android', 'windows', 'ios', 'unknown'));
alter table push_subscriptions add column if not exists channel text not null default 'webpush' check (channel in ('webpush', 'fcm', 'electron'));
alter table push_subscriptions add column if not exists name text;
alter table push_subscriptions add column if not exists permission text not null default 'unknown' check (permission in ('granted', 'denied', 'default', 'unknown'));
alter table push_subscriptions add column if not exists state text not null default 'active' check (state in ('active', 'expired'));
alter table push_subscriptions add column if not exists session_hash text references sessions(token_hash) on delete cascade;
alter table push_subscriptions add column if not exists last_seen_at timestamptz not null default now();
alter table push_subscriptions add column if not exists last_attempt_at timestamptz;
alter table push_subscriptions add column if not exists last_result text check (last_result in ('accepted', 'temporary', 'permanent', 'skipped'));
alter table push_subscriptions add column if not exists last_detail text;
alter table push_subscriptions add column if not exists confirmed_at timestamptz;
alter table push_subscriptions add column if not exists test_rid text;
alter table push_subscriptions add column if not exists test_sent_at timestamptz;
alter table push_subscriptions add column if not exists expired_at timestamptz;
create unique index if not exists push_subscriptions_install_uniq on push_subscriptions(user_id, install_id) where install_id is not null;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'notification_push_attempts_status_v2') then
    alter table notification_push_attempts drop constraint if exists notification_push_attempts_status_check;
    alter table notification_push_attempts add constraint notification_push_attempts_status_v2 check (status in ('accepted', 'temporary', 'permanent', 'skipped'));
  end if;
end $$;
-- v67: Android nativo com FCM (N4.2). bind_id = identificador de ASSOCIAÇÃO revogável (instalação x conta x sessão): nasce a cada registro,
-- vai em toda mensagem FCM e o app só mostra o que traz a associação ATUAL dele (mensagem atrasada da conta anterior é descartada).
-- device_revocations: instalação revogada pelo dono não é recriada em silêncio pela MESMA sessão (só com novo login ou gesto explícito).
alter table push_subscriptions add column if not exists bind_id text;
alter table push_subscriptions add column if not exists app_version text;
-- reg_seq: contador crescente do próprio app; um registro ATRASADO (número menor) nunca desfaz um mais novo (troca de conta, rotação)
alter table push_subscriptions add column if not exists reg_seq bigint;
create table if not exists device_revocations (
  user_id text not null references users(id) on delete cascade,
  install_id text not null,
  session_hash text references sessions(token_hash) on delete cascade,
  revoked_at timestamptz not null default now(),
  primary key (user_id, install_id)
);
-- v65: suporte conversacional (N3.1): o chamado continua sendo support_tickets + support_messages. Acrescenta quem encerrou e quando
-- (encerramento efetivo x simples resposta), limite de reaberturas, tipo de cada mensagem (conversa x evento) e id do cliente (envio sem duplicar).
alter table support_tickets add column if not exists closed_by text check (closed_by in ('user', 'team'));
alter table support_tickets add column if not exists closed_at timestamptz;
alter table support_tickets add column if not exists reopen_count smallint not null default 0;
alter table support_messages add column if not exists kind text not null default 'message' check (kind in ('message', 'solved', 'still_needs_help', 'reopened', 'closed_by_team'));
alter table support_messages add column if not exists client_id text;
create unique index if not exists support_messages_client_uniq on support_messages(ticket_id, client_id) where client_id is not null;
-- v64: central de operações (N3). Ocorrência = problema operacional ATIVO (a notificação é só o aviso histórico).
-- Para chamados, denúncias e apoios a RESOLUÇÃO continua sendo da entidade real (aqui só o acompanhamento); incidentes técnicos
-- (e-mail, backup, capacidade) não têm entidade, então a ocorrência é o registro. O histórico é a trilha de auditoria (quem, quando, por quê).
create table if not exists ops_occurrences (
  id text primary key,
  key text not null,
  kind text not null,
  service text not null,
  category text not null,
  priority smallint not null check (priority between 0 and 4),
  entity_id text,
  state text not null default 'pending' check (state in ('pending', 'acknowledged', 'investigating', 'resolved')),
  confidence text not null default 'detected' check (confidence in ('detected', 'suspected')),
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  count integer not null default 0,
  reopen_count integer not null default 0,
  ack_at timestamptz,
  ack_by text references users(id) on delete set null,
  assignee text references users(id) on delete set null,
  investigating_at timestamptz,
  resolved_at timestamptz,
  resolved_by text references users(id) on delete set null,
  resolved_source text check (resolved_source in ('manual', 'entity', 'recovery')),
  resolution_reason text,
  updated_at timestamptz not null default now()
);
-- no máximo UMA ocorrência ATIVA por chave determinística (idempotência e proteção contra concorrência)
create unique index if not exists ops_occurrences_active_key on ops_occurrences(key) where state <> 'resolved';
create index if not exists ops_occurrences_state_idx on ops_occurrences(state, priority, last_at desc);
create index if not exists ops_occurrences_key_idx on ops_occurrences(key, resolved_at desc);
create table if not exists ops_occurrence_events (
  id bigserial primary key,
  occurrence_id text not null references ops_occurrences(id) on delete cascade,
  at timestamptz not null default now(),
  actor text references users(id) on delete set null,
  action text not null check (action in ('opened', 'failure', 'acknowledged', 'investigating', 'released', 'resolved', 'reopened', 'recovered', 'escalated')),
  from_state text,
  to_state text,
  reason text,
  evidence text
);
-- cada evidência (id de backup, hora de falha de e-mail, dia de limite...) conta UMA vez: contagem idempotente
create unique index if not exists ops_occurrence_events_evidence_uniq on ops_occurrence_events(occurrence_id, evidence) where evidence is not null;
create index if not exists ops_occurrence_events_occ_idx on ops_occurrence_events(occurrence_id, at desc);

`;

export async function createDb(): Promise<Db> {
  let db: Db;
  if (config.databaseUrl) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 5 });
    db = {
      query: async (sql, params) => {
        try {
          return (await pool.query(sql, params as any[])).rows;
        } catch (e) {
          noteDbError(e, null);
          throw e;
        }
      },
      exec: async (sql) => {
        await pool.query(sql);
      },
      close: () => pool.end(),
      snapshot: async (fn) => {
        const client = await pool.connect();
        try {
          await client.query('begin isolation level repeatable read read only');
          const out = await fn(async (sql, params) => (await client.query(sql, params as any[])).rows);
          await client.query('commit');
          return out;
        } catch (err) {
          await client.query('rollback').catch(() => {});
          throw err;
        } finally {
          client.release();
        }
      },
    };
    console.log('[db] usando Postgres via DATABASE_URL');
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    mkdirSync(config.dataDir, { recursive: true });
    const lite = await PGlite.create(config.dataDir);
    const dir = path.resolve(config.dataDir);
    const watch = async <T>(p: Promise<T>): Promise<T> => {
      try {
        return await p;
      } catch (e) {
        noteDbError(e, dir);
        throw e;
      }
    };
    db = {
      query: async (sql, params) => (await watch(lite.query<any>(sql, params as any[]))).rows,
      exec: async (sql) => {
        await watch(lite.exec(sql));
      },
      close: () => lite.close(),
      // o PGlite tem uma conexão só: uma transação longa travaria o app, então lê direto
      snapshot: (fn) => fn(async (sql, params) => (await lite.query<any>(sql, params as any[])).rows),
    };
    console.log(`[db] usando Postgres embutido (PGlite) em ${config.dataDir}`);
  }
  await db.exec(SCHEMA);
  return db;
}

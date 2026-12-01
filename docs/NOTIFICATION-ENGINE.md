# Notification Engine (fase N1)

Infraestrutura persistente de notificações do Resenha. **Desligada por padrão** (`NOTIFICATION_ENGINE_ENABLED=1` liga). Esta fase entrega o **núcleo**, a **API**, as **primeiras integrações administrativas** e os testes; a interface (Founder Center) é a fase N2.

Branch: `claude/notification-engine`, criada da produção (`02fed44`). Nada foi publicado.

## 1. O que a auditoria encontrou (revalidado no código atual)
| Ponto | Situação confirmada |
|---|---|
| Web Push com VAPID | Existe (`server/src/push.ts`); chaves em `server_secrets` ou `VAPID_*`; inscrições em `push_subscriptions`. |
| Electron | `pushSupported()` é falso no desktop (`!isDesktop`); o app tem `Notification` nativa e bandeja próprios. |
| Supressão por presença | `sendPush(..., { onlyAway })` pula quem está ativo em **qualquer** aparelho (`Realtime.isActive` é por pessoa, não por aparelho). **O motor não usa isso.** |
| Service worker | Calava qualquer push com janela visível e focada, de qualquer conversa. Para avisos do motor P0–P2 isso foi mudado (§7). |
| Painel administrativo | `AdminOverview` consulta a cada 30 s (inalterado nesta fase). |
| Android | `POST_NOTIFICATIONS` é pedido; **não há FCM** nos arquivos (conferido). Não alterado. |
| Eventos administrativos | Hoje só contadores via Socket.IO (`support:count`, `reports:count`, `apoio:count`) e e-mails (`alertUser`). Não havia histórico persistente. |
| Inscrição sem identificar aparelho | `push_subscriptions` não guarda dispositivo: o motor entrega a **todas** as inscrições da conta (limitação, §10). |

Reaproveitado, nada duplicado: chaves VAPID, inscrições, limpeza de inscrições mortas, limites de taxa, bloqueio de endpoints (SSRF). Os contadores e e-mails existentes continuam como estão.

## 2. Arquitetura
```
evento de negócio ─► notify(tipo, dedupeKey, entityId) ─► UMA instrução SQL ─► worker ─► adaptador ─► deliveries
 (suporte, denúncia,        (hub.ts: não faz nada           evento + notificações     lote       Socket.IO
  cadastro, backup...)       se a flag está desligada)       + fila (atômico)         limitado   Web Push existente
```
- **Fonte da verdade = banco.** O histórico existe com todos os aparelhos offline. O Socket.IO é só aviso em tempo real; após reconectar, o cliente usa a API (`after=<cursor>`).
- **Atômico e idempotente:** evento, notificações e fila nascem na **mesma instrução** (CTEs; vale em Postgres e PGlite). A `dedupeKey` é única.
- **Nunca bloqueia o negócio:** `notify()` não lança erro; nenhuma chamada de rede acontece na criação.
- **Entrega pelo menos uma vez** (pode repetir); **não** prometemos "exatamente uma vez". Deduplicação por `dedupeKey` e por `(notificação, canal)`.
- **Sem serviços novos:** nem Redis, nem Kafka, nem fila externa. Só o banco existente.
- **Inativo = zero consultas.** O worker é orientado a eventos: acorda ao publicar, usa um timer único para a próxima retentativa e tem uma rede de segurança a cada 30 min (alinhada aos outros relógios do banco, para o Neon poder dormir). Um intervalo menor (`NOTIFICATION_TICK_MS`) só é usado em testes.

Arquivos: `server/src/notifications/{catalog,engine,routes,hub}.ts`, `shared/notifications.ts` (contratos), `server/src/push.ts` (`sendToSubscriptions`, resultado por inscrição).

## 3. Modelo de dados (5 tabelas, criadas de forma idempotente no boot)
| Tabela | Papel | Índices |
|---|---|---|
| `notification_events` | o acontecimento (tipo, categoria, escopo, prioridade, entidade segura, `dedupe_key` única) | `dedupe_key` (única), `created_at` |
| `notifications` | uma por conta destinatária; texto genérico, destino fechado, `read_at`, `group_key`, `expires_at`; `unique(event_id, user_id)` | `(user_id, created_at desc, id desc)`, parcial de não lidas, `(user_id, group_key, created_at)`, `expires_at` |
| `notification_preferences` | modo por categoria e conta (`immediate`/`digest`/`center`/`off`) | PK `(user_id, category)` |
| `notification_outbox` | fila: canal (`socket`/`webpush`), estado, tentativas, `next_attempt_at`, `expires_at`, `locked_until`, último erro sanitizado; `unique(notification_id, channel)`; `device_id` reservado (N4) | parcial de vencidos (`next_attempt_at`), parcial de concluídos |
| `notification_deliveries` | histórico resumido: enfileirada, processando, **aceita pelo provedor**, falha temporária, falha definitiva, expirada, suprimida e **confirmada pelo cliente** (só com confirmação real) | `at`, `notification_id` |

**Por que não há `admin_incidents`:** chamados, denúncias e apoios já têm o próprio estado de resolução (`support_tickets.status`, `reports.status`, `supporters.status`). Uma tabela de incidentes criaria dois "resolvidos". O ciclo de vida dos incidentes (reconhecer, acompanhar) é a fase N3 e deve **apontar** para essas entidades, não copiá-las. Estados separados e que não se confundem: **prioridade**, **leitura** (`read_at`) e **estado operacional** (do chamado/denúncia/apoio). Ler não resolve; reconhecer não resolve.

## 4. Matriz de prioridades
| P | Nome | Significado e critério | Exemplos reais (hoje) | Entrega |
|---|---|---|---|---|
| **P0** | Crítico | Segurança, indisponibilidade relevante ou falha generalizada. | **Nenhum produtor automático ainda** (de propósito: um erro isolado nunca vira P0). | Imediata sempre; ignora preferências. |
| **P1** | Urgente | Exige atenção rápida. | Denúncia de motivo grave (menores, automutilação); falha de backup; envio de e-mail falhando repetidamente (3 em 30 min). | Imediata; aceita "só na central"; nunca vai a resumo nem é desligado. |
| **P2** | Pendência | Trabalho aguardando a equipe. | Novo chamado e resposta da pessoa; denúncia comum; apoio aguardando confirmação; limite do plano acima de 80%. | Configurável. |
| **P3** | Informativo | Crescimento e atividade. | Nova conta; novo nome na lista de espera. | Configurável; **agrupado** no push (primeiro da janela de 60 min; os demais ficam na central e em tempo real); suprimido no push se a pessoa está ativa. |
| **P4** | Concluído | Sem ação. | Backup concluído. | Só central/histórico (sem fila de entrega). |

Regras: uma **denúncia comum é P2**, nunca grave automaticamente; só os motivos que o próprio servidor já ordena como mais graves sobem para P1. O produtor só escolhe o **tipo**; o texto vem do catálogo fechado.

## 5. Preferências
Por administrador e categoria: **Segurança, Infraestrutura, Denúncias, Suporte, Apoios, Novas contas, Lista de espera, Saúde das transmissões, Backups, Resumo diário.**
- Modos: `immediate`, `digest` (sem aviso imediato; entra no Resenha Daily da N6), `center` (só na central), `off`.
- **Segurança e Infraestrutura são travadas:** só `immediate`.
- `off` vale de P2 para baixo e **na criação** (não cria); **P0/P1 nunca são descartados** pela preferência.
- As demais mudanças (central/resumo) são aplicadas **na entrega**, então mudar de ideia antes do envio vale.
- Preferências são individuais; usuário comum não tem categorias (as pessoais são da N5).

## 6. Confiabilidade
- **Retentativas:** backoff exponencial com jitter (30 s, 1 min, 2 min... teto de 1 h; metade a total). Até `NOTIFICATION_MAX_ATTEMPTS` (6). 5xx/429/rede = temporária; 404/410/recusa 4xx = definitiva.
- **Expiração:** da **entrega** por prioridade (P0/P1 24 h, P2 12 h, P3 6 h) e da **notificação** por categoria (segurança 90 d... conforme o catálogo). A entrega vencida não é enviada; a notificação continua na central.
- **Reinício:** linhas `processing` com reserva vencida (servidor caiu no meio) voltam a ser elegíveis; reserva válida de outro worker não é tomada. Recuperação roda no boot.
- **Concorrência:** reserva por `UPDATE ... for update skip locked` em lote limitado (20). Testado com dois workers: nenhuma linha perdida nem duplicada.
- **Limpeza** em lotes pequenos: notificações expiradas ou lidas há 90 dias; fila concluída e histórico com mais de 14 dias; eventos antigos órfãos.
- **Parada limpa:** `stop()` espera o lote em andamento (encerramento do servidor).
- **Erros** gravados sem URL, e-mail, IP nem tokens.

## 7. Segurança
- **Permissão no servidor, a cada requisição:** admin = `PLATFORM_ADMINS` conferido **agora** (`isPlatformAdmin`). Revogar corta leitura, escrita, preferências, diagnóstico e **novas entregas** (conferido de novo **na entrega**). Notificações **pessoais** continuam acessíveis (a revogação só corta as administrativas).
- **Isolamento:** cada consulta filtra `user_id` da sessão; ids de outras contas dão 404 (não confirmam existência). Marcar como lida só altera as da própria conta.
- **Payload mínimo:** título/descrição **fixos do catálogo**, sem assunto, detalhes de denúncia, nomes, e-mails, IPs, valores, tokens. Denúncia: "Uma nova ocorrência aguarda análise da equipe." Os detalhes só aparecem dentro do app, autenticado e autorizado.
- **Destinos:** lista fechada (`NOTIFICATION_TARGETS`); nunca URL. O service worker só aceita um **id** (`/^[\w-]{1,64}$/`) e monta `/app?n=<id>`.
- **Web Push:** mesmos controles anti-SSRF (`allowedPushEndpoint`); troca de conta no mesmo aparelho move a inscrição (comportamento existente) e o push administrativo **não** vai para a conta nova.
- **Service worker:** P0–P2 do motor não são calados por haver uma janela visível (poderia ser outro aparelho/aba).
- **Rotas de teste:** só com `NOTIFICATION_TEST_OUTBOX=1`, **ignorado em produção** (`NODE_ENV=production`), e só para a equipe.
- Sem segredos novos; VAPID não foi rotacionado; inscrições não foram invalidadas.

## 8. Feature flags
| Variável | Padrão | Efeito |
|---|---|---|
| `NOTIFICATION_ENGINE_ENABLED` | desligada | `1` liga o motor. Desligado: nada é gravado, rotas respondem 404 (menos `/notifications/status`). |
| `NOTIFICATION_TEST_OUTBOX` | desligada | `1` (fora de produção) guarda o que **seria** enviado e libera as rotas de teste. |
| `NOTIFICATION_TICK_MS` | 30 min | Rede de segurança do worker (testes usam valores menores). |
| `NOTIFICATION_MAX_ATTEMPTS` | 6 | Tentativas antes de falha definitiva. |

## 9. API (todas exigem login)
`GET /api/notifications/status` · `GET /api/notifications` (`limit` ≤ 50, `cursor`, `after`, `scope`, `category`, `priority`, `unread`) · `GET /api/notifications/unread-count` · `GET /api/notifications/:id` · `POST /api/notifications/:id/read` · `POST /api/notifications/read` (`{ids}` até 100, ou `{all, scope?, category?}`) · `GET|PUT /api/notifications/preferences` · `POST /api/notifications/:id/received` (confirmação real do cliente) · `GET /api/notifications/diagnostics` (equipe; sem ids de pessoas) · só testes: `GET|DELETE /api/notifications/test-outbox`, `POST /api/notifications/test-event` (vai só para quem pediu).
Contratos: `shared/notifications.ts`. A página devolve `nextCursor` (mais antigas) e `newestCursor` (guarde o maior; depois de reconectar, `?after=<newestCursor>` traz só o que faltou). Socket.IO: `notification:new` e `notification:read`.

## 10. Eventos integrados e pendentes
Integrados (sem criar produtor duplicado): `support_new`, `support_user_reply`, `report_new`, `apoio_pending`, `signup_new` (2 caminhos de cadastro), `waitlist_new`, `email_failing`, `backup_failed`, `backup_ok`, `capacity_warning`.

Pendentes (**sem origem confiável hoje**; não inventados): incidentes de segurança (P0), saúde das transmissões como alerta ativo (hoje só métricas por minuto), indisponibilidade do próprio servidor, resumo diário (N6). A **indisponibilidade total do servidor** exige monitoramento **externo**: o motor não consegue notificar a própria queda.

## 11. Limitações conhecidas
- Push por **conta**, não por aparelho (`push_subscriptions` não identifica o dispositivo): P3 com a pessoa ativa em qualquer aparelho não gera push; P0–P2 sempre geram. Evolução: N4 (`device_id`, presença por aparelho).
- Preferências "resumo" ainda não geram o resumo (N6).
- Sem interface (N2). O desktop recebe por Socket.IO; Android/iOS por Web Push onde o navegador permitir; **nada foi testado com app fechado, Windows encerrado ou celular bloqueado** (exige aparelhos reais, N7).
- Aceitação pelo provedor ≠ visualização: só `client_confirmed` indica que o cliente mostrou (nenhum cliente envia isso ainda).
- Um único processo (Render grátis): o fechamento do servidor interrompe o worker; a fila persiste e retoma no boot.

## 12. Próximas fases
N2 Founder Center responsivo · N3 central de operações e ciclo de vida dos incidentes (apontando para chamados/denúncias/apoios) · N4 entrega nativa (FCM, canais Android, Electron/bandeja, iOS, presença por aparelho) · N5 notificações pessoais (migrando os envios atuais de `sendPush` sem duplicar) · N6 Resenha Daily · N7 validação em dispositivos reais. Plano detalhado: `docs/VALIDACAO-NOTIFICATIONS.md` §6.

## 13. Estimativa de impacto
- **Armazenamento:** por evento com 3 administradores ≈ 5 KB (1 evento, 3 notificações, 6 linhas de fila, ~12 de histórico). A 50 eventos/dia ≈ 250 KB/dia; com retenção de 14–90 dias (fila/histórico 14) o estado estável fica em poucos MB (< 20 MB mesmo com 200 eventos/dia). O limite do plano é 450 MB.
- **Processamento:** orientado a eventos: **ocioso = 0 consultas** além da rede de segurança de 30 min e da limpeza horária. Por evento: 1 instrução de criação e ~1 lote de entrega.

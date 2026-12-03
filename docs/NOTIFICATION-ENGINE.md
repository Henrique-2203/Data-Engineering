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

## 3. Modelo de dados (6 tabelas, criadas de forma idempotente no boot)
| Tabela | Papel | Índices |
|---|---|---|
| `notification_events` | o acontecimento (tipo, categoria, escopo, prioridade, entidade segura, `dedupe_key` única) | `dedupe_key` (única), `created_at` |
| `notifications` | uma por conta destinatária; texto genérico, destino fechado, `read_at`, `group_key`, `expires_at`; `unique(event_id, user_id)` | `(user_id, created_at desc, id desc)`, parcial de não lidas, `(user_id, group_key, created_at)`, `expires_at` |
| `notification_preferences` | modo por categoria e conta (`immediate`/`digest`/`center`/`off`) | PK `(user_id, category)` |
| `notification_outbox` | fila: canal (`socket`/`webpush`), estado, tentativas, `next_attempt_at`, `expires_at`, `locked_until`, **`lease`** (dono da reserva), **`outcome`** (`total`/`partial`/`emitted`/`none`), último erro sanitizado; `unique(notification_id, channel)`; `device_id` reservado (N4) | parcial de vencidos (`next_attempt_at`), parcial de concluídos |
| `notification_push_attempts` | **N1.1:** estado mínimo por (fila, inscrição): `accepted`/`temporary`/`permanent`, tentativas, erro sanitizado. **Não guarda endpoint, chaves nem token** (só o id interno da inscrição, que nunca sai em API/diagnóstico). Some junto com a linha da fila. | PK `(outbox_id, subscription_id)` |
| `notification_deliveries` | histórico resumido com estados **honestos** (ver §6.4): enfileirada, processando, `emitted`, `no_client`, **aceita pelo provedor**, `partial`, falha temporária, falha definitiva, expirada, suprimida e **confirmada pelo cliente** (única por notificação e canal) | `at`, `notification_id`, única parcial de `client_confirmed` |

**Por que não há `admin_incidents`:** chamados, denúncias e apoios já têm o próprio estado de resolução (`support_tickets.status`, `reports.status`, `supporters.status`). Uma tabela de incidentes criaria dois "resolvidos". O ciclo de vida dos incidentes (reconhecer, acompanhar) é a fase N3 e deve **apontar** para essas entidades, não copiá-las. Estados separados e que não se confundem: **prioridade**, **leitura** (`read_at`) e **estado operacional** (do chamado/denúncia/apoio). Ler não resolve; reconhecer não resolve.

## 4. Matriz de prioridades
| P | Nome | Significado e critério | Exemplos reais (hoje) | Entrega |
|---|---|---|---|---|
| **P0** | Crítico | Segurança, indisponibilidade relevante ou falha generalizada. | **Nenhum produtor automático ainda** (de propósito: um erro isolado nunca vira P0). | Imediata sempre; ignora preferências. |
| **P1** | Urgente | Exige atenção rápida. | Denúncia de motivo grave (menores, automutilação); falha de backup; envio de e-mail falhando repetidamente (3 em 30 min). | Imediata; aceita "só na central"; nunca vai a resumo nem é desligado. |
| **P2** | Pendência | Trabalho aguardando a equipe. | Novo chamado e resposta da pessoa; denúncia comum; apoio aguardando confirmação; limite do plano acima de 80%. | Configurável. |
| **P3** | Informativo | Crescimento e atividade. | Nova conta; novo nome na lista de espera. | Configurável; **agrupado** no push (primeiro da janela de 60 min; os demais ficam na central e em tempo real); suprimido no push se a pessoa está ativa. |
| **P4** | Concluído | Sem ação. | Backup concluído. | Só central/histórico (sem fila de entrega). |

**Regra do P1, por categoria** (N1.1; antes ficava ambígua): o modo "só na central" é uma **preferência da categoria**, não do P1 em si.

| Evento P1 | Categoria | Pode ficar "só na central"? | Por quê |
|---|---|---|---|
| `report_new` (motivo grave) | Denúncias | **Sim** (a pessoa da equipe escolhe) | é a própria equipe de moderação quem decide o ruído que aceita; o aviso continua na central e em tempo real |
| `backup_failed` | Backups | **Sim** | idem; a falha continua visível na central e no Painel |
| `email_failing` | Infraestrutura (**travada**) | **Não: sempre imediata** | categoria de segurança/infra não aceita rebaixamento |
| (futuros) `security_*` | Segurança (**travada**) | **Não: sempre imediata** | idem |

Em todos os casos P1 **nunca** vai para resumo nem é desligado ("off" só vale a partir do P2).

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
- **Parada limpa:** `stop()` termina só o item em andamento (limitado pelo tempo máximo do adaptador) e **devolve à fila** os itens reservados que não começaram (sem contar tentativa).
- **Erros** gravados sem URL, e-mail, IP nem tokens.

### 6.1 Entrega parcial (vários dispositivos Web Push) — N1.1
Antes: com 2 inscrições, uma aceita e outra com falha temporária, a fila inteira virava `sent` (a pendente nunca era reenviada) ou, no outro extremo, a aceita seria reenviada. Agora o adaptador mantém o estado **por inscrição** (`notification_push_attempts`):
- `accepted` nunca é reenviada; só as `temporary` entram na retentativa (o backoff continua da fila); as `permanent` (404/410/4xx) encerram só aquela inscrição.
- Resultado agregado da fila: **`total`** (todas as inscrições ainda ativas aceitaram), **`partial`** (pelo menos uma aceita e outra encerrada em falha permanente, ou ainda temporária quando as tentativas/o prazo se esgotam), **retry** (há temporárias pendentes: a fila **não** fecha como enviada, mesmo com `accepted > 0`), **falha** (nenhuma aceita e nada mais a tentar) e **suprimido/`no_device`** (sem inscrição).
- A cada tentativa as inscrições são **relidas**: uma inscrição apagada ou **movida para outra conta** (troca de conta no aparelho) deixa de receber e não gera retentativa ("saiu da conta"); inscrição nova criada no meio entra normalmente. A revogação de privilégio continua sendo checada na hora da entrega.
- Diagnóstico público mostra só **contagens** (por canal/estado/resultado), nunca endpoint, chaves, token nem id de inscrição.

### 6.2 Reserva (lease) com dono — N1.1
- Cada lote reservado recebe um **token de lease**. Toda gravação de resultado é **condicional** (`... where id = $1 and lease = $2 and status = 'processing'`): um worker que perdeu a reserva (travou, demorou mais que o prazo) **não sobrescreve** o resultado do novo dono (contador `leaseLost` nos diagnósticos).
- Item cuja **entrega já venceu** não inicia nova entrega (vai a `expired`); a retentativa respeita o vencimento; reserva vencida com o limite de tentativas já gasto **não** volta para a fila (encerra como falha/expirada): o limite não é contornado por reservas vencidas.
- A reserva é renovada item a item e o adaptador tem tempo máximo (`adapterTimeoutMs`, padrão proporcional à reserva); depois dele o item volta para retentativa.
- **Duplicidade inevitável (documentada):** se o servidor cair **depois** de o provedor aceitar o push e **antes** de gravar o resultado, a entrega é repetida (não existe confirmação transacional com o provedor). Por isso toda notificação tem **id estável** (e `tag` no push): o cliente **deduplica por `id`** e o service worker substitui a notificação de mesma `tag`.

### 6.3 Sincronização depois de reconexão — contrato N1.1 (usar na N2)
O Socket.IO **nunca** é a fonte da verdade; a API é. Contrato (tipos em `shared/notifications.ts`):
1. **Carga inicial / abrir a central:** `GET /notifications?limit=N` → mais novas primeiro (`direction:'desc'`). Guarde `resumeCursor` e `readCursor` **dessa primeira página**.
2. **Rolar para o passado:** `nextCursor` (cursor composto `(created_at, id)`, estável com timestamps iguais).
3. **Reconectar:** `GET /notifications?after=<resumeCursor>&limit=N` → **ordem crescente** (`direction:'asc'`). Enquanto `hasMore`, repita com `after=<nextAfter>`. **Só na última página** (`hasMore=false`) vem um novo `resumeCursor`: adote-o **então** (no meio ele é `null`, de propósito: adotá-lo pularia itens). `newestCursor` **foi removido** (era o defeito: com 120 pendentes o cliente recuperava só 50).
4. **Sobreposição de 5 s:** o `resumeCursor` fica 5 s antes do item mais novo, para cobrir um registro gravado fora de ordem por pouco tempo. Consequência: itens já vistos **podem voltar**; o cliente **deduplica por `id`**. Eventos do Socket.IO (`notification:new`) seguem a mesma regra: duplicados e fora de ordem são normais; o `unread` do evento é só informativo (use `GET /unread-count` ou o `unread` da página).
5. **Leitura em outro aparelho:** `GET /notifications/read-changes?since=<readCursor>` → ordem crescente por `(read_at, id)`, `hasMore`/`next`; no fim guarde `readCursor`. Aplique por `id` (idempotente). `notification:read` do Socket.IO é aplicado do mesmo modo.
6. Testado: 120 pendentes em páginas de 50; 130 linhas com o **mesmo** timestamp; 40 que chegam **durante** a paginação; 4 reconexões seguidas; eventos duplicados e embaralhados; leitura entre dois aparelhos (`e2e/notifications-reliability.ts`).

### 6.4 Estados de entrega honestos — N1.1
| Estado (histórico) | Significado | NÃO significa |
|---|---|---|
| `queued` / `processing` | na fila / sendo processada | — |
| `emitted` (socket) | havia ≥ 1 conexão aberta e o evento foi emitido | que o cliente recebeu ou mostrou |
| `no_client` (socket) | nenhuma conexão aberta no momento; fica só persistida (aparece ao reconectar) | falha |
| `accepted` (Web Push) | **o provedor de push aceitou** (≥ 1 inscrição) | que o aparelho mostrou |
| `partial` | parte das inscrições aceita, parte encerrada em falha | — |
| `temp_failed` / `failed` / `expired` / `suppressed` | falha temporária / definitiva / venceu / suprimida (preferência, privilégio revogado, sem dispositivo) | — |
| `client_confirmed` | o **cliente** chamou `POST /:id/received` (idempotente: uma por notificação e canal; a resposta traz `first`) | que a pessoa **leu** |
Leitura é outro estado (`read_at`). Confirmar recebimento **não** marca como lida.

### 6.5 Consistência entre o fato de negócio e o aviso — N1.1
Auditoria das chamadas `notify()`: todas acontecem **depois** de gravar o fato (chamado, denúncia, conta, apoio, lista de espera, backup) e **fora** de transação (o banco não tem transação entre os dois passos). Riscos reais: (a) o processo cai entre os dois; (b) a publicação falha (banco indisponível). **Não é possível** publicar de forma verdadeiramente transacional com os produtores atuais sem reescrevê-los; a mitigação adotada, compatível com o que existe:
- **Reconciliação idempotente** (`reconcile.ts`): no boot (30 s depois) e a cada ~1 h na rede de segurança, procura nas últimas 48 h (e nunca antes de o motor ter sido ligado pela 1ª vez, para não inundar a equipe) fatos que deveriam ter aviso e **não têm** (anti-join pela chave de deduplicação) e publica o que faltou com **a mesma chave** do produtor. Cobre: chamado aberto, resposta da pessoa em chamado ainda aberto, denúncia aberta (grave = P1), apoio pendente (a chave passou a ser determinística: usuário + instante do "já fiz o Pix"), conta nova (não bot), lista de espera, falha de backup. Rodar de novo não duplica.
- **O estado de negócio manda:** chamado já respondido/fechado e denúncia resolvida **não** geram aviso atrasado.
- **Não cobre** (não ficam gravados no banco): `email_failing` (contagem em memória) e `capacity_warning` (leitura do momento; é reemitido pelo próprio relógio da capacidade); o aviso `backup_ok` (P4, informativo) também não é reconciliado.
- **Falhas não são escondidas:** `publish()` continua sem lançar (não pode quebrar o fluxo de negócio), mas conta e guarda as últimas falhas (tipo, hora, classe do erro **sem URL/e-mail/IP/ids longos**) e expõe em `GET /notifications/diagnostics` → `health.publishFailures`, `health.lastPublishFailures`, `health.reconcile`, `health.leaseLost`.
- Risco que permanece: um fato gravado e o processo caindo antes da próxima reconciliação atrasa o aviso em até ~1 h (a janela de 48 h garante que ele ainda será publicado).

### 6.6 Preferências não mudam o estado de negócio — N1.1
- As preferências controlam **só o aviso** (se, quando, por qual canal). Um chamado sem resposta **continua pendente** mesmo com as notificações de suporte desligadas; uma denúncia aberta **continua** na central de operações independentemente de a notificação estar lida, expirada ou desativada. A central de operações (N3) deve ler `support_tickets.status`, `reports.status`, `supporters.status`, **nunca** o estado da notificação.
- Ler, expirar ou limpar uma notificação não resolve, reconhece nem fecha nada; resolver o fato não apaga a notificação (ela expira pelo `keepDays` do catálogo).
- Testes: `e2e/notifications-engine.ts` (preferências/leitura) e `e2e/notifications-reliability.ts` (reconciliação respeita o estado de negócio).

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
| `FCM_ENABLED` + `FCM_PROJECT_ID` + `GOOGLE_APPLICATION_CREDENTIALS` | desligada | N4.2: FCM **real** só com as três (ver `docs/FCM-N4-2.md` §4). |

## 9. API (todas exigem login)
`GET /api/notifications/status` · `GET /api/notifications` (`limit` ≤ 50, `cursor`, `after`, `scope`, `category`, `priority`, `unread`) · `GET /api/notifications/unread-count` · `GET /api/notifications/:id` · `POST /api/notifications/:id/read` · `POST /api/notifications/read` (`{ids}` até 100, ou `{all, scope?, category?}`) · `GET|PUT /api/notifications/preferences` · `POST /api/notifications/:id/received` (confirmação real do cliente) · `GET /api/notifications/diagnostics` (equipe; sem ids de pessoas) · só testes: `GET|DELETE /api/notifications/test-outbox`, `POST /api/notifications/test-event` (vai só para quem pediu).
Também: `GET /api/notifications/read-changes` (`since`, `limit` ≤ 200). Contratos: `shared/notifications.ts`; **contrato de sincronização na §6.3** (`direction`, `nextCursor`, `nextAfter`, `hasMore`, `resumeCursor`, `readCursor`; `newestCursor` removido). `POST /:id/received` devolve `{ok, first}`. Socket.IO: `notification:new` e `notification:read` (informativos; deduplicar por `id`).

## 10. Eventos integrados e pendentes
Integrados (sem criar produtor duplicado): `support_new`, `support_user_reply`, `report_new`, `apoio_pending`, `signup_new` (2 caminhos de cadastro), `waitlist_new`, `email_failing`, `backup_failed`, `backup_ok`, `capacity_warning`.

Pendentes (**sem origem confiável hoje**; não inventados): incidentes de segurança (P0), saúde das transmissões como alerta ativo (hoje só métricas por minuto), indisponibilidade do próprio servidor, resumo diário (N6). A **indisponibilidade total do servidor** exige monitoramento **externo**: o motor não consegue notificar a própria queda.

## 11. Limitações conhecidas
- Push por **conta**, não por aparelho (`push_subscriptions` não identifica o dispositivo): P3 com a pessoa ativa em qualquer aparelho não gera push; P0–P2 sempre geram. Evolução: N4 (`device_id`, presença por aparelho).
- Preferências "resumo" ainda não geram o resumo (N6).
- Sem interface (N2). O desktop recebe por Socket.IO; Android/iOS por Web Push onde o navegador permitir; **nada foi testado com app fechado, Windows encerrado ou celular bloqueado** (exige aparelhos reais, N7).
- Aceitação pelo provedor ≠ visualização: só `client_confirmed` indica que o cliente mostrou (nenhum cliente envia isso ainda); `emitted` do Socket.IO também não prova recebimento.
- Duplicidade inevitável após queda entre "provedor aceitou" e "gravou o resultado" (§6.2): o cliente deduplica por `id`.
- `email_failing` e `capacity_warning` não são reconciliáveis (§6.5).
- Um único processo (Render grátis): o fechamento do servidor interrompe o worker; a fila persiste e retoma no boot.

## 12. Próximas fases
N2 Founder Center responsivo · N3 central de operações e ciclo de vida dos incidentes (apontando para chamados/denúncias/apoios) · N4 entrega nativa (FCM, canais Android, Electron/bandeja, iOS, presença por aparelho) · N5 notificações pessoais (migrando os envios atuais de `sendPush` sem duplicar) · N6 Resenha Daily · N7 validação em dispositivos reais. Plano detalhado: `docs/VALIDACAO-NOTIFICATIONS.md` §6.

## 13. Estimativa de impacto
- **Armazenamento:** por evento com 3 administradores ≈ 5 KB (1 evento, 3 notificações, 6 linhas de fila, ~12 de histórico). A 50 eventos/dia ≈ 250 KB/dia; com retenção de 14–90 dias (fila/histórico 14) o estado estável fica em poucos MB (< 20 MB mesmo com 200 eventos/dia). O limite do plano é 450 MB.
- **Processamento:** orientado a eventos: **ocioso = 0 consultas** além da rede de segurança de 30 min e da limpeza horária. Por evento: 1 instrução de criação e ~1 lote de entrega.

## 14. Contrato consumido pelo Founder Center (N2)
Extensões **mínimas** do servidor feitas na N2 (o resto da API é a da N1.1):
- `GET /notifications/status` → `{ enabled: true, staff: boolean }` quando o motor está ligado (`{ enabled: false }` desligado). `staff` = a conta é da equipe **agora**; serve só para a interface mostrar "permissão revogada" (a autorização real continua em cada rota).
- `GET /notifications?category=a,b` aceita **várias categorias** separadas por vírgula (até 10; cada uma `^[a-z_]{1,24}$`), filtrando no servidor junto da paginação. `priority` continua sendo um valor (0–4).
- Rotas de **teste** (`NOTIFICATION_TEST_OUTBOX=1`, fora de produção, só equipe): `POST /notifications/test-event` aceita `{ priority?: 0–4, count?: 1–200 }` (o tipo `test_event` ganhou `priorityRange [0,4]`; **só serve ao laboratório**: nenhum produtor real emite P0).
- O cliente (`client/src/store/notifications.ts`) segue a §6.3 à risca: recuperação por `after` até `hasMore=false`, `resumeCursor` adotado só na última página (e só a 1ª página da carga inicial guarda os cursores), dedupe por `id`, leitura que **nunca desfaz**, `read-changes`, `unread` de eventos/páginas ignorado (o sino usa `GET /unread-count` → `byScope.admin`), respostas atrasadas descartadas por **geração** (troca de conta/logout/revogação apaga tudo da memória; nada é gravado em disco). Sem polling: sincroniza ao abrir, ao (re)conectar, ao voltar para a aba depois de 1 min e (debounce de 350 ms) quando chega `notification:new`.
- A contagem "não lidas" **não** é incidente em aberto: os cartões da central de operações usam o estado real de chamados, denúncias, apoios, backup e e-mail (ver `FOUNDER-CENTER-DESIGN.md` §8.2).
- **N2.1:** `GET /notifications/unread-count` devolve também `byPriority: { admin: [P0..P4], personal: [P0..P4] }` (contagem **exata**, escopo a escopo; o `unread` e `byScope` continuam iguais). A paginação por prioridade da central de alertas usa `GET /notifications?priority=N&cursor=...` e **não** interfere nos cursores de sincronização (§6.3).

## 15. Central de operações (N3): ocorrências
**Ocorrência = problema operacional ATIVO; notificação = aviso histórico.** Ler uma notificação não reconhece nem resolve uma ocorrência (e reconhecer não marca nada como lido). Código: `server/src/notifications/ops.ts`, contratos e textos fechados em `shared/ops.ts`, rotas em `routes.ts`.

**Estrutura mínima:** `ops_occurrences` (chave determinística; no máximo **uma ativa por chave**, índice único parcial) e `ops_occurrence_events` (histórico = **trilha de auditoria**: ação, responsável, horário, motivo; evidências únicas por ocorrência, então a contagem é idempotente). Limpeza: resolvidas há mais de 90 dias.

**Estados:** `pending` (Pendente) → `acknowledged` (Reconhecido) → `investigating` (Em investigação, com responsável) → `resolved`. Ações (`POST /ops/occurrences/:id/acknowledge|investigate|release|resolve`, só equipe **agora**, 404 para os demais, limite de taxa, transições condicionais no SQL, idempotentes): reconhecer, assumir (também tira de outra pessoa; fica no histórico), devolver (só quem assumiu) e **resolver (só incidente técnico, com motivo de 3 a 200 caracteres)**. `GET /ops/occurrences?state=open|resolved[&fresh=1]` e `GET /ops/occurrences/:id` (com histórico). Socket.IO: `ops:changed` (sem payload) avisa os aparelhos da equipe; **sem polling**: a conferência das fontes é sob demanda (intervalo mínimo de 15 s; `fresh=1` do botão "Atualizar" a força), ao abrir a central.

**Fonte da verdade da resolução:** denúncia (`reports.status='open'`), chamado (`support_tickets.status='open'` = aguardando a equipe) e apoio (`supporters.status='pending'`) têm ocorrência por entidade (chaves `report:<id>`, `support:<id>`, `apoio:<uid>:<instante>`); **não existe segundo "resolvido"**: quando a entidade deixa de estar aberta a ocorrência vira "resolvida (entidade)" e a central **não oferece resolver** (só o link para o fluxo real). Se a entidade volta a abrir (nova resposta da pessoa), a mesma ocorrência **reabre** (`reopen_count`). Denúncia e chamado **nunca são P0** (denúncia grave = P1, as demais P2; chamado P2; apoio P2). Preferência de notificação desligada **não esconde** a pendência.

**Agrupamento de incidentes técnicos** (por serviço e tipo de problema, nunca por título): `email:failing`, `backup:failed`, `capacity:<limite>` (o banco de dados usa o tipo `storage`). Cada evidência conta UMA vez (hora da falha de e-mail, id do backup, dia do limite). Registra primeira/última ocorrência, quantidade, severidade, estado, serviço, responsável, histórico e ação recomendada (catálogo).
**Recorrência e cooldown:** depois de resolvida, nova falha em até **24 h reabre a mesma** ocorrência; depois disso abre **outra** (a antiga fica no histórico). A ocorrência **não cria avisos novos**: os produtores da N1 (e-mail, backup, capacidade) continuam únicos; só o P0 gera um aviso (`ops_critical`), **uma vez por geração** (`dedupeKey` = ocorrência + reaberturas), então reconferir não repete.

**Detectores (todos reaproveitam fontes existentes):**
| Detector | Regra | Estado |
|---|---|---|
| Denúncias, Suporte, Apoios | entidades abertas | ativo |
| Backups | P1 = backup mais recente falhou; **P0 = nenhum backup bem-sucedido em 48 h E ≥ 2 falhas nesse período**; recuperação = backup concluído e conferido | ativo (indisponível sem `BACKUP_KEY`) |
| E-mail | abre no limiar da N1 (3 falhas em 30 min); 1–2 falhas = **suspeita** (aparece na cobertura, não abre); recupera com envio bem-sucedido depois da última falha | ativo (indisponível sem provedor) |
| Limites do plano / banco | ≥ 80% = P2; **banco ≥ 90% P1, ≥ 95% P0**; arquivos ≥ 95% P1; recuperação abaixo de 75% (histerese) | ativo (indisponível com banco embutido) |
| Saúde das transmissões | **indisponível**: as métricas são somadas por dia, sem janela curta nem contagem de sessões distintas; nenhum alerta de FPS por amostra única | indisponível |
| Incidentes de segurança | sem fonte confiável | indisponível |
| Servidor fora do ar | exige monitoramento externo | fora do escopo |
**Cobertura honesta:** a resposta traz `coverage` (ok / detectado / suspeita / indisponível, com o motivo, sem URLs nem segredos) e `criticalCoverageComplete`. Fonte que falha vira **indisponível** e **nunca** resolve ou "recupera" nada. Com cobertura incompleta, "0 críticos" é mostrado como "—" (cobertura parcial), nunca como zero.

Rotas de laboratório (só `NOTIFICATION_TEST_OUTBOX=1`, fora de produção): `POST /notifications/test-ops {email:n}` injeta falhas de e-mail pelo caminho real do motor.

### 15.1 Suporte conversacional (N3.1)
O chamado continua sendo `support_tickets` + `support_messages` (nada de chat novo). **Causa do relato:** o servidor já aceitava mensagens, mas (1) a tela da pessoa escondia o campo de resposta quando o chamado estava **encerrado** ("abra um novo"), e a equipe tinha o botão **Encerrar** colado no **Responder**; (2) o encerramento não dizia quem encerrou nem avisava a conversa; (3) mensagem em chamado encerrado reabria o chamado em silêncio.
**Estados (reaproveitados):** `open` = aguardando a **equipe**; `answered` = a equipe respondeu, aguardando a **pessoa** (não é pendência da equipe); `closed` = encerrado (`closed_by` `user` = "Funcionou!" ou `team`, `closed_at`). Colunas novas: `closed_by`, `closed_at`, `reopen_count`; em mensagens `kind` (`message`, `still_needs_help`, `reopened`, `solved`, `closed_by_team`) e `client_id` (envio sem duplicar).
**Rotas:** `POST /support/:id/messages` (aceita `clientId`; em chamado encerrado = 409), `/need-help` (volta à fila da equipe, exige texto), `/resolve` ("Funcionou!": só o dono; idempotente), `/reopen` (só o dono, com explicação; no máximo 3 vezes e até 30 dias depois de encerrar; limite de taxa), `/close` (dono = Funcionou; equipe = encerra e registra), `GET /admin/support?status=open|answered|closed|all`, `GET /admin/support/:id`, `GET /admin/support/count` → `{open, answered}`. Cada escrita é **uma instrução SQL atômica** (mensagem + estado): envio, encerramento e reabertura simultâneos nunca gravam mensagem comum depois do encerramento.
**Operações:** a ocorrência de suporte vale enquanto o chamado está `open`. Quando a equipe responde ela sai da fila ("resolvida pela entidade", motivo **"aguardando a pessoa (ainda não está encerrado)"**); quando é encerrado, o motivo é **"resolução efetiva"**; nova mensagem da pessoa **reabre a mesma ocorrência**. Chamados aguardando a pessoa continuam consultáveis no Suporte e não entram na contagem de pendências.
**Notificações:** `support_new`/`support_user_reply` (N1) cobrem pessoa → equipe (inclusive "ainda preciso de ajuda" e reabertura, sem duplicar); equipe → pessoa mantém tempo real + push + e-mail, agora **sem assunto nem texto do chamado** nos avisos externos (push traz `sid`, e o service worker abre `/app?suporte=<id>` direto no chamado). Eventos Socket.IO: `support:update` (resposta da equipe), `support:sync` (a pessoa agiu em outro aparelho), `support:changed` e `support:count` (equipe).


## 16. Dispositivos e entrega multiplataforma (N4.1)
Fundação para receber avisos com o app fechado. **Só Web Push existe de verdade.** FCM (Android nativo), Electron e iOS **não estão implementados**; a interface não os mostra como disponíveis. Nenhuma notificação nativa foi testada em aparelho real.

**Modelo (migração v66, em `push_subscriptions`, reaproveitada; `notification_push_attempts` também).** Uma linha = uma *instalação*: `install_id` (aleatório, gerado no cliente, `localStorage resenha.install`; sem IMEI, impressão digital ou IP), `platform` (web/android/windows/ios/unknown), `channel` (webpush/fcm/electron), `name` editável (≤ 40), `permission` reportada pelo aparelho (granted/denied/default/unknown), `state` (active/expired), `last_seen_at`, `last_attempt_at`/`last_result`, `session_hash`. Linhas antigas viram web/webpush/permissão desconhecida/ativa: **nenhuma inscrição existente foi invalidada e a chave VAPID não muda.** O `endpoint` é a credencial do canal (endpoint Web Push; no futuro o token do FCM) e **nunca sai em API, log ou diagnóstico**. Índice único parcial por `(user_id, install_id)`.

**Ciclo de vida (a conta vem sempre da sessão, nunca de `userId` enviado pelo cliente).**
- *Entrar / inscrever:* `POST /push/subscribe` (com `installId`, `name`, `platform`, `permission`) liga a instalação à conta e à sessão atuais.
- *Sair, trocar senha, sessão expirada, conta suspensa:* `session_hash` tem FK `ON DELETE CASCADE` para a sessão; **qualquer caminho que apaga a sessão apaga a instalação** (não depende de lembrar de limpar).
- *Troca de conta no mesmo aparelho:* o **mesmo endpoint** passa para a conta logada (a anterior perde o aparelho e nada mais chega nele). O **mesmo `installId` em outra conta não toma** a instalação alheia: cria outra.
- *Renovação:* mesmo usuário + `installId` com endpoint novo mantém o `id` e o nome. *Expiração:* 404/410 do provedor vira `state='expired'` (visível, com orientação de renovar), não apaga; expiradas há mais de 30 dias são limpas. *Reinstalação:* novo `installId`, nova instalação; a antiga expira. *Privilégio de equipe revogado:* conferido **na hora da entrega**; nenhuma instalação recebe aviso administrativo.

**Contrato dos adaptadores (`server/src/notifications/adapters.ts`).** `DeviceAdapter.send(db, devices, msg)` devolve o resultado **de cada instalação**: `accepted` | `temporary` (retentativa independente) | `permanent` (`detail:'gone'` ⇒ expirada) | `skipped` ("não tentado": app em primeiro plano ou canal sem adaptador). Nenhum adaptador afirma sucesso sem executar a entrega.
| Canal | Estado | Observação |
|---|---|---|
| Web Push | **real** | `web-push` por instalação; parcial e retentativas por inscrição preservados (N1.1) |
| FCM | **real desde a N4.2, desligado por padrão** | `FcmAdapter` (HTTP v1) só com `FCM_ENABLED=1` + projeto + credenciais; sem isso continua "não implementado". `SimulatedFcmAdapter` segue para testes/laboratório. Ver §17 |
| Electron | não implementado | usaria a conexão Socket.IO ativa + `Notification` do Electron; hoje devolve `skipped` |
| Socket.IO | real (canal próprio da fila) | emite por usuário; não é por instalação |

**Presença e deduplicação (por aparelho).** O socket informa o `installId` no handshake; o servidor separa *usuário online*, *aparelho conectado*, *aplicativo em primeiro plano* (`client:context`) e *contexto visto*. O app em primeiro plano só poupa **aquele aparelho**, e **só para P3/P4** (já viu pelo Socket.IO); P0–P2 nunca são suprimidos; atividade no computador **não** cala o celular; aparelho sem `installId` (legado) conta como "desconhecido" e nunca é poupado. Mesmo id estável (`nid`) e mesma `tag n:<id>` em todos os canais: o sistema operacional substitui em vez de duplicar. **Não há promessa de exactly-once** (pode haver aviso repetido em casos raros; o `id` permite deduplicar).

**API (autenticada; motor desligado ⇒ 404).** `GET /devices` (próprios; `?installId=` marca o atual) · `PATCH /devices/:id` (renomear) · `DELETE /devices/:id` (revogar) · `POST /devices/report` (permissão reportada, só da própria conta) · `GET /devices/:id/delivery` (contagens de 7 dias por resultado, sem ids de notificação) · `POST /devices/:id/test` (teste pedido **pelo dono** para **uma** instalação; limite 3 / 10 min por instalação e 6 / 10 min por conta; `409` se expirada ou canal não implementado) · `POST /devices/:id/received` (recibo do aparelho, com `rid` do teste; idempotente). Evento Socket.IO `devices:changed` atualiza a tela sem polling.

**Estados exibidos (nunca fundidos):** inscrito · permissão reportada · **provedor aceitou** · **aparelho confirmou** (`client_confirmed`, só com o recibo do service worker) · falha temporária · falha permanente · expirado · desconhecido. "Provedor aceitou" **não** é apresentado como prova de que o aviso apareceu. Resultados de laboratório saem marcados **SIMULADO**.

**Interface.** Seção "Seus dispositivos" em Ajustes do Founder Center (design V2.1 mantido): lista, aparelho atual, renomear, revogar, teste e estado honesto; aviso fixo de que Android nativo e Windows ainda não recebem em segundo plano.

**Limitações.** Web Push em navegador/PWA depende do navegador e do sistema (economia de bateria, app encerrado à força); **não validado em aparelho real**. O recibo `client_confirmed` hoje só existe para o teste de instalação. Plataforma/permissão são **informadas pelo cliente** (diagnóstico, não autorização). Preparação da N4.2: `docs/FCM-N4-2.md`.

## 17. Android nativo com FCM (N4.2)
Adaptador FCM HTTP v1 real, registro do token por conta e sessão, **associação revogável** em cada mensagem (o app descarta avisos de outra
conta/sessão), ordem dos registros (`seq`, 412 para registro atrasado), bloqueio de recriação após revogação (409), Retry-After e prazo de
entrega (`ttl`), resposta do suporte pelo FCM, `health.fcm` no diagnóstico. Tudo **desligado por padrão** e **só testado por simulação**.
Arquitetura, segurança, variáveis, laboratório, APK LAB, primeira notificação real, testes e limitações: **`docs/FCM-N4-2.md`**.

**N4.2.1:** publicação que falha é tentada de novo (30 s → 30 min, idempotente, só com falha pendente) e termina como `recovered`,
`awaiting_reconcile` ou `unrecoverable` (`health.publishRecovery`); reconciliação isolada por fonte; dano no armazenamento do banco em
`health.storage`; capacidade "indisponível" no banco embutido; teste simulado separado de entrega real; "Este aparelho" por instalação + sessão;
limites de teste do laboratório. Detalhes e causa do incidente do laboratório: `docs/FCM-N4-2.md` §11.

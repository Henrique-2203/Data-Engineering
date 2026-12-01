# Resenha Founder Center — especificação visual (V2 aprovada)

**O design Founder Center V2 foi aprovado pelo proprietário. Não criar outra direção artística.** Esta fase (N1) só documenta a especificação e prepara os **contratos de dados** (`shared/notifications.ts` e a API em `docs/NOTIFICATION-ENGINE.md`). A interface é a fase **N2**.

**Princípio:** problemas operacionais têm prioridade visual sobre crescimento. A central de operações aparece **antes** dos indicadores de crescimento.

## 1. Identidade
- Nome: **Resenha Founder Center**. Tema escuro; componentes e tipografia compatíveis com o design existente do Resenha.
- Cores (já em `PRIORITY_COLOR` em `shared/notifications.ts`):

| Uso | Cor |
|---|---|
| Fundo principal | `#0b0d11` |
| Superfícies | `#191d25` |
| Verde principal | `#3ddc97` |
| Texto principal | `#e6e8ee` |
| Texto secundário | `#8994a5` |
| P0 crítico | `#f16a77` |
| P1 urgente | `#f4a259` |
| P2 atenção | `#e7be63` |
| P3 informativo | `#83a9ee` |
| P4 concluído | `#3ddc97` |

## 2. Hierarquia da página inicial (ordem obrigatória)
1. Cabeçalho: identidade **Resenha Founder Center**, sino e perfil.
2. Saudação e **status real** da plataforma.
3. Destaque de **incidentes críticos**, quando existirem.
4. **Central de operações:** contadores de críticos, urgentes e pendências.
5. Indicadores de **crescimento e engajamento**.
6. **Atividades recentes.**
7. Navegação.

### Contratos de dados para cada bloco
| Bloco | Fonte hoje | Observação |
|---|---|---|
| Sino / não lidas | `GET /notifications/unread-count` (`byScope`) e evento `notification:new` | **Não lidas ≠ incidentes em aberto**: são contadores separados. |
| Críticos/urgentes/pendências | `GET /notifications?priority=…&unread=1` agora; **N3** traz o estado operacional | Hoje conta **notificações**; incidentes em aberto vêm das entidades reais (chamados `open`, denúncias `open`, apoios `pending`) na N3. Não marcar nada como resolvido ao ler. |
| Atividades recentes | `GET /notifications` | Itens P3/P4 e demais. |
| Status real da plataforma | `GET /admin/call-health`, `GET /admin/capacity` (existentes) | Não inventar métricas. |
| Preferências | `GET/PUT /notifications/preferences` | 10 categorias do fundador. |

## 3. Indicadores
- **Novas contas** · **Pessoas ativas** · **Entradas em call** · **Apoios confirmados**.
- Preparar períodos **hoje, 7 dias e 30 dias**, mostrando só o que existe de fato.
- **Pessoas ativas** = usuários **únicos**, não sessões. **Apoios confirmados** = confirmados pela equipe, **nunca** pendentes, e nunca confundir pendência com valor recebido.

## 4. Navegação
- **Mobile:** barra inferior **Início · Alertas · Atividades · Ajustes**; uso com uma mão; **sem rolagem horizontal**.
- **Desktop:** menu lateral aproveitando o espaço.
- Preservar o acesso às páginas administrativas existentes (Denúncias, Suporte, Apoios, Saúde, Sistema...). Os destinos das notificações usam a lista fechada `NOTIFICATION_TARGETS` (`admin:support`, `admin:reports`, `admin:apoio`, `admin:waitlist`, `admin:users`, `admin:system`, `admin:health`, `admin:backups`, `center`).

## 5. Central de alertas (futura)
Cada alerta deve mostrar: **prioridade, categoria, título, descrição, horário, estado operacional, ação recomendada, destino para investigação e histórico da ocorrência.**
- Contadores de **não lidas** permanecem separados dos **incidentes em aberto**.
- **Não marcar automaticamente** uma denúncia como resolvida ao ler a notificação. Resolver continua sendo o fluxo real do chamado/denúncia/apoio.
- Mapeamento atual do item da API (`NotificationItem`): prioridade → `priority`; categoria → `category`; título/descrição → `title`/`body` (genéricos); horário → `createdAt`; leitura → `read`/`readAt`; destino → `target` + `entityId` (abrir o detalhe só depois de autenticar). **Estado operacional e ação recomendada** não existem ainda: virão da N3 a partir das entidades reais.

## 6. Preferências do fundador
Categorias: **Segurança, Infraestrutura, Denúncias, Suporte, Apoios, Novas contas, Lista de espera, Saúde das transmissões, Backups, Resumo diário.** Modos: imediato, resumo, só central, desligado (Segurança e Infraestrutura só imediato). Individuais por administrador.

## 7. Critérios de aceite da N2 (para a revisão independente)
- A ordem da §2 é respeitada e a central de operações precede o crescimento.
- Cores da §1; sem rolagem horizontal no celular; uma mão; sem `confirm()/alert()` nativos.
- Contadores corretos e separados (não lidas x incidentes em aberto); nenhuma notificação resolve um incidente ao ser lida.
- Nada de URL vinda do servidor: a navegação usa só os destinos fechados.

---

## 8. Implementação (fase N2) — a direção visual V2 **não mudou**
A §1–§7 continuam valendo sem alteração. Esta seção só registra **como** foi implementado.

### 8.1 Arquitetura do front-end (dentro do Resenha, sem segundo app)
O Founder Center é um **modal de tela cheia** (`{ kind: 'founder' }` em `client/src/store/app.ts`, aberto por `Modals.tsx`), como o painel da equipe atual, que **continua existindo** (botão "Painel da equipe completo"; os testes e fluxos antigos não mudaram). Paleta própria **fixa e escura** (`founder.css`, variáveis `--fc-*` e `--p0..--p4`), independente do tema do app.

| Arquivo | Papel |
|---|---|
| `client/src/components/founder/FounderCenter.tsx` | casca: menu lateral (computador), barra inferior (celular), cabeçalho, aviso de sincronização, detalhe |
| `FounderOverview.tsx` | Início: saudação/status → destaque crítico → central de operações → crescimento → atividades recentes |
| `FounderAlerts.tsx` / `FounderActivity.tsx` | Alertas (filtros por prioridade, não lidas, categoria) e Atividades (por dia, grupos de categorias) |
| `FounderPreferences.tsx` | Ajustes (GET/PUT `/notifications/preferences`) |
| `NotificationDetail.tsx` | painel (≥ 1100 px) ou folha (celular/tablet) |
| `NotificationBell.tsx` | sino administrativo global (cabeçalho do app e do Founder Center) |
| `NotificationList.tsx`, `EngineGate.tsx`, `meta.tsx`, `useNotificationList.ts` | lista, estados do motor, textos/ícones/destinos fechados, paginação com filtro no servidor |
| `client/src/store/notifications.ts` | store (zustand) do contrato de sincronização (§6.3 de `NOTIFICATION-ENGINE.md`), Socket.IO, deep link |
| `client/src/store/founderOps.ts` | indicadores operacionais e de crescimento (derivados puros e testados) |
| `client/src/lib/notificationsApi.ts` | cliente tipado da API |

Entradas: botão **Founder Center** (medidor) ao lado do botão de denúncias no rodapé do menu (computador e gaveta do celular) e **sino** (com o motor ligado) no cabeçalho de qualquer tela. Só aparecem para a equipe; **a autorização real continua no servidor**.

### 8.2 Origem de cada indicador (nada novo sobre ninguém; mesmas rotas do painel atual)
| Indicador | Fonte | Semântica |
|---|---|---|
| Sino / "não lidas" | `GET /notifications/unread-count` → `byScope.admin` | contador **real do servidor**, só do escopo administrativo; o `unread` de eventos e de páginas é ignorado (informativo) |
| **Críticos (P0)** | — | **indisponível**: não existe detecção automática de P0 (só chegará com a N3). Nunca "0 incidentes". Mostra à parte as notificações P0 **não lidas**. |
| **Urgentes (P1)** | `GET /admin/reports?status=open` (motivos graves: menores, automutilação), `GET /admin/system` (backup mais recente com falha; e-mail com erro depois do último sucesso) | estado **real** das entidades, não da notificação |
| **Pendências (P2)** | denúncias abertas **comuns** (a grave não conta duas vezes), `GET /admin/support/count`, `GET /admin/apoio` (`pending`), `GET /admin/capacity` (`warnings`) | idem; sem somar categorias sobrepostas |
| Não lidas por prioridade | `GET /notifications?scope=admin&unread=1&priority=N` | outro número, em outra "pílula": **ler não resolve** |
| Novas contas | `GET /admin/stats?days=30` → soma diária de `signup` | fuso de São Paulo, como o painel de números |
| Pessoas ativas | `active_user` do dia (hoje); `totals.active7` / `totals.active30` | **pessoas únicas**; nunca a soma de "ativos por dia" |
| Entradas em call | soma diária de `voice_join` | entradas em canal de voz (não é nº de calls nem de pessoas) |
| Apoios confirmados | `GET /admin/apoio` → `supporters[].confirmedAt` | só **confirmados** na janela; **sem valores** (pendente ≠ dinheiro recebido) |
| Sparklines | séries diárias reais (7/30 dias) | ocultas em "Hoje" ou se todo o período é zero |
| Status da plataforma | `GET /admin/capacity` + `GET /admin/system` | "Serviço acessível" só quer dizer: o servidor respondeu e o que foi consultado não indica problema. Estados: consultando, acessível, **problemas detectados**, **consulta incompleta**, **dados desatualizados** (> 10 min), **desconhecido**. Nunca verde sem dados. |

### 8.3 Estados (nunca "0" quando não deu para consultar)
Carregando (esqueleto) · vazio · **indisponível** (traço "—") · **parcial** (um dos números pode estar incompleto) · desatualizado · falha de conexão (com "Tentar de novo") · motor desativado (Início continua útil; Alertas/Atividades/Ajustes explicam) · permissão revogada · sessão expirada (o painel antigo e o login já tratam; o deep link é retomado) · salvando preferências. "**Tudo em dia**" só aparece se **todas** as fontes responderam e P1/P2 = 0.

### 8.4 Navegação, deep link e destinos
Os destinos são só os da lista fechada `NOTIFICATION_TARGETS` (nunca URL): `admin:support→Suporte`, `admin:reports→Denúncias`, `admin:apoio→Apoios`, `admin:waitlist→Lista de espera`, `admin:users→Novas contas`, `admin:system`/`admin:backups→Sistema`, `admin:health→Saúde`, `center→central de alertas`. O detalhe tem **uma** ação ("Abrir <seção>") e "Marcar como lida"; **não existem botões de resolver/investigar fictícios**. Toque numa notificação: `/app?n=ID` (o `?n=` sai da barra de endereço) ou `resenha:open-notification` do service worker → o cliente valida o id (`^[\w-]{1,64}$`), espera login, consulta `GET /notifications/:id` (o servidor autoriza; inexistente/expirada/de outra conta = "Notificação indisponível") e abre o detalhe, marcando como lida. Com sessão expirada só o **id** fica em `sessionStorage` e é apagado depois de usado.

### 8.5 Celular (prioridade) e computador
Barra inferior **Início · Alertas · Atividades · Ajustes** (alvos ≥ 44 px, área segura, compatível com teclado virtual via `interactive-widget=resizes-content`); chips quebram linha (nenhuma rolagem horizontal); detalhe em folha com botão Voltar. Computador: menu lateral, cartões lado a lado e painel de detalhes encaixado à direita (≥ 1100 px). Testado em 320/360/390/430/768 px e 1280×720/1366×768/1920×1080 (**viewport emulado, não é celular Android real**).

### 8.6 Limitações da N2 (reservadas para a N3)
Sem estado operacional por alerta (reconhecer/acompanhar/resolver), sem histórico de investigação, sem detecção automática de P0, sem notificações pessoais, sem Resenha Daily (a opção "Resumo" ainda não gera nada), sem FCM/Android/Electron nativos. Agrupamento visual: a página Atividades agrupa **por dia só o que já foi carregado**; "Carregar mais antigas" busca o resto no servidor; nunca esconde P0/P1 em agrupamentos informativos.

---

## 9. Refinamento visual (N2.1) — mesma direção, mais densidade
A paleta, a marca e a navegação (barra inferior / menu lateral) **não mudaram**. Mudanças, por tema:

### 9.1 Abertura sem transparência
**Reproduzido antes de corrigir:** a classe `.fc` animava `opacity` (`fade 0.12s`), então durante ~120 ms o **contêiner inteiro** ficava translúcido e a tela de amigos aparecia atrás (medido por quadro: opacidade 0 → 1). Era transitório (screenshots tiradas no meio da animação), não um problema de composição. **Correção:** o `.fc` tem fundo `#0b0d11` sólido e `opacity: 1` desde o primeiro quadro; só o **conteúdo interno** (`.fc-side`, `.fc-header`, `.fc-scroll`, `.fc-bottom`) entra com 160 ms, e `prefers-reduced-motion` desliga a animação. O teste mede todos os quadros (opacidade, cor e se os cantos/centro pertencem ao Founder Center) e as screenshots esperam a estabilização.

### 9.2 Central de operações compacta
Três cartões **na mesma linha em qualquer largura** (320 a 1920 px): nome + cor, número real (ou "—"), estado curto (`em aberto`, `indisponível`, `parcial`, `desatualizado`) e um chevron. Sem parágrafos. Tocar abre, **abaixo da grade**, o detalhamento **operacional** daquela prioridade: o que está em aberto (cada linha leva à seção do painel completo), explicação de fonte indisponível/desatualizada, e — separado — as notificações relacionadas (contagem exata de não lidas e botão "Ver alertas ..."). Recolhe pelo botão ou tocando de novo. Ler uma notificação nunca resolve a pendência (texto explícito no painel). No computador os cartões não herdam a altura do mais "explicado" (alinhados ao topo) e o crescimento sobe.

### 9.3 Status e destaque honestos
Status compacto: estado + indicador + "atualizado há ..." + atualizar + expandir (a explicação longa e a lista de problemas ficam na expansão). Estados: Serviço acessível, Problemas detectados, Consulta parcial, Dados desatualizados, Estado desconhecido. Sem jargão de desenvolvimento ("Monitoramento automático ainda indisponível" em vez de "chega com a N3").
Destaque do Início: **(1)** aviso P0 não lido → "**aviso recebido**" (não se pode confirmar que continua aberto); **(2)** P1 **realmente aberto agora**, vindo das entidades com consulta **atual** (denúncia grave aberta, backup mais recente com falha, e-mail com erro depois do último sucesso) → "em aberto agora"; **(3)** nada → nenhum destaque. Dado antigo (consulta que falhou) **nunca** vira "incidente ativo".

### 9.4 Alertas x Atividades
- **Alertas** (severidade): visão padrão **Atenção** (P0 e P1 primeiro, depois P2, em seções por severidade, **cada uma paginada por prioridade no servidor** — a ordem por prioridade vale para todo o histórico, não só para os 20 primeiros), **Todas** e **Não lidas** (lista cronológica). Filtros de prioridade e categoria num painel compacto; os **filtros ativos aparecem sempre** como etiquetas removíveis. A paginação por prioridade **não** é o cursor de sincronização (o `resumeCursor`/`readCursor` seguem a §6.3 e não andam por causa de filtros).
- **Atividades** (tempo): linha do tempo cronológica por dia, linhas leves (hora, ponto colorido, título, categoria), filtro de categoria + "Não lidas" numa **única linha** de controles.
- No computador largo (≥ 1100 px) o painel de detalhes fica **sempre encaixado** à direita (com um aviso quando nada está selecionado) em vez de deixar a largura vazia.

### 9.5 Linhas compactas e preferências
Linhas de ~56 px (faixa de prioridade, ícone, título, não lida, descrição de 1–2 linhas, prioridade · categoria · horário; o texto completo está no detalhe). Preferências em **linhas compactas agrupadas por finalidade** (Segurança e sistema · Comunidade e suporte · Crescimento · Resumos) com **seletor** dos modos de `allowed`; Segurança e Infraestrutura aparecem **travadas** ("Sempre ativo", cadeado, estado Imediato), sem botão. "Salvo" só depois da API; erro por categoria; o Resenha Daily é descrito como ainda não disponível. A política de entrega não mudou.

### 9.6 Confiabilidade dos indicadores (`founderOps.ts`)
| Ponto da revisão | Como ficou |
|---|---|
| Não lidas por prioridade com limite 50 e `capped` único | `GET /notifications/unread-count` agora devolve `byPriority` (contagem **exata** P0–P4 por escopo, uma consulta). O cartão mostra o número exato (testado com 52 e 55, acima de 50). |
| `okData()` sustentando dados antigos | Cada fonte tem visão `fresh` / `stale` (a última consulta falhou, existe dado antigo) / `missing` / `loading`. Só `fresh` sustenta "Tudo em dia" e "Serviço acessível"; `stale` vira cartão **desatualizado** (valor antigo marcado) e status **Dados desatualizados**. Contador de não lidas com falha = indisponível. Teste: sucesso seguido de falha. |
| Apoios confirmados dependendo das datas das estatísticas | A janela vem do **relógio** no fuso `America/Sao_Paulo` (`lastSpDays`), independente das estatísticas. Estatísticas fora do ar → apoios ainda calculados; apoios fora do ar → indisponível (nunca 0). Testado na virada 23:30/00:30 de SP. |
| Chamados "abertos" x "sem resposta" | **Verificado no servidor:** `/admin/support/count` conta `status = 'open'`; o chamado fica `open` quando a **pessoa** abre/responde e vira `answered` quando a equipe responde. Logo `open` = **aguardando a equipe**, e o rótulo passou a ser "Chamados aguardando a equipe". |
| Sparkline de pessoas ativas | O número é de **pessoas únicas** na janela; o gráfico é de **ativos por dia** (a soma do gráfico seria maior). O gráfico tem a nota "ativos por dia" (título/aria-label) para não induzir a somar. |

---

## 10. Central de operações (N3) — mesmo design V2.1
Sem redesenho. **Separação na interface:** *ocorrências em aberto* (problemas ativos, estado operacional real) · *notificações não lidas* (avisos) · *histórico de acontecimentos* (Atividades).
- **Início:** os três cartões (Críticos, Urgentes, Pendências) agora contam **ocorrências** (motor ligado; com o motor desligado continua o modo das entidades da N2). O painel expandido lista as ocorrências (cada uma com seu estado) e, em Críticos, **o que é monitorado e o que não é**; com cobertura incompleta, Críticos mostra "—"/"parcial", nunca "0". O destaque é o problema **ativo** mais grave detectado (P0, depois P1); um aviso P0 sem ocorrência continua "aviso recebido". "Tudo em dia" só se P0–P2 = 0 e as fontes de entidade estão monitoradas; o texto diz o que é e o que não é monitorado.
- **Alertas → Atenção** (padrão): ocorrências por severidade (P0 → P1 → P2) com chip de estado (Pendente · Reconhecido · Em investigação · Resolvido), serviço, nº de falhas agrupadas, responsável; subvisão "Em aberto | Resolvidas"; link "N notificações não lidas (separado das ocorrências)"; e "O que é monitorado" (cobertura). **Todas** e **Não lidas** continuam sendo visões de **notificações**.
- **Detalhe da ocorrência** (painel/folha): prioridade e estado, impacto, ação recomendada, primeira/última ocorrência, falhas relacionadas, responsável, histórico (ação · quem · quando · motivo) e links. Ações só quando aplicáveis: Reconhecer, Assumir investigação, Devolver e (só incidente técnico) Marcar como resolvida com motivo; denúncia/chamado/apoio mostram apenas "Abrir e resolver na seção" e a explicação.
- Outro aparelho da mesma conta atualiza por `ops:changed` (sem polling).


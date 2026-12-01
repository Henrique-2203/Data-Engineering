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

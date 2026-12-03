# Handoff — para continuar exatamente de onde paramos

Atualizado no fim da sessão de 27/11/2026. Regras permanentes: `CLAUDE.md`. Estado: `docs/PROJECT_STATUS.md`. Problemas: `docs/KNOWN_ISSUES.md`.

## Primeiros passos de uma nova sessão (5 minutos)
1. `git status` e `git log --oneline -10` na branch `claude/screen-sharing-app-w2m6ft` (a única de trabalho; `main` não é tocada sem pedido).
2. `npm ci && npm run typecheck && npm run build` para confirmar que está verde.
3. Rode `node e2e/smoke.mjs` e `npm run test:security` (sequencial). Se algo falhar sem você ter mexido, veja "Testes: instabilidades" em `docs/KNOWN_ISSUES.md` antes de supor bug.
4. Leia a seção "Aguardando o dono" abaixo e pergunte o que mudou antes de começar algo novo.

## Onde estamos
- **Último commit antes desta documentação:** tela "sem conexão" no app Android (hash na história do git, mensagem começa com "App Android: tela própria…").
- Todo o trabalho está **commitado e enviado** à branch de trabalho; o Render já publica a cada push.
- Última rodada de testes (segurança, bots, voz, câmera, moderação, avisos): **verde**. Regressão ampla foi rodada na auditoria de segurança; depois disso rodamos só as suítes dos assuntos tocados.
- Sequência recente de entregas (da mais antiga à mais nova): auditoria de segurança completa → chaves de emergência → bloqueio de pessoas → DJ só áudio com "Ouvir" → correções do relatório externo de bots (erros 424, DNS ao salvar, texto invisível, id por bot) → prazo total no cliente HTTP de bots → filtro de nomes com homóglifos → confirmações/avisos próprios (sem `confirm()` nativo) → câmera do celular (virar várias vezes) e volume até 200% → sites liberados na moderação automática → câmera direta no celular → tela "sem conexão" no Android.

## Notification Engine (fase N1, em auditoria independente)
- Branch **`claude/notification-engine`**, criada da produção (`02fed44`), **fora do deploy** e independente das branches de captura. Motor **desligado por padrão** (`NOTIFICATION_ENGINE_ENABLED=1`). Documentos: `docs/NOTIFICATION-ENGINE.md` (arquitetura, modelo, prioridades, permissões, limites), `docs/FOUNDER-CENTER-DESIGN.md` (design **V2 aprovado**), `docs/VALIDACAO-NOTIFICATIONS.md` (testes, validação sem envio real, plano N2–N7).
- Entregue: 5 tabelas, fila persistente com retentativas, preferências, API autenticada, Socket.IO e Web Push existente como adaptadores, integrações administrativas (chamados, denúncias, apoio pendente, contas novas, lista de espera, e-mail repetido, backup, limite do plano). **Interface = N2.**
- **Não testado:** app fechado, Windows encerrado, celular bloqueado, Android (não há FCM), Neon real. Decisão pendente: adotar ou não o Firebase (N4).
- **N1.1 (correções da revisão independente), na mesma branch:** entrega parcial por inscrição Web Push; reserva (lease) com dono; contrato de sincronização por páginas (`resumeCursor`/`nextAfter`/`hasMore`, `read-changes`; **`newestCursor` removido**); estados honestos (`emitted`, `no_client`, `partial`, `client_confirmed` idempotente); reconciliação idempotente + falhas de publicação visíveis nos diagnósticos; regra do P1 por categoria e "preferência não muda estado de negócio" documentadas. Detalhes: `docs/NOTIFICATION-ENGINE.md` §6.1–6.6; testes: `e2e/notifications-reliability.ts`.
- **Contrato novo para a N2:** ler `docs/NOTIFICATION-ENGINE.md` §6.3 antes de construir o cliente (deduplicar por `id`, adotar `resumeCursor` só na última página, `unread` do socket é informativo).
- **N2 (Founder Center) implementado na mesma branch**, ainda **fora do deploy** e com o motor **desligado por padrão**: Início, Alertas, Atividades, Ajustes, sino administrativo, detalhe, deep link `/app?n=ID`, camada de dados que segue a §6.3. Arquitetura, origem de cada indicador, estados e limites: `docs/FOUNDER-CENTER-DESIGN.md` §8; laboratório local e testes: `docs/VALIDACAO-NOTIFICATIONS.md` §7 (`npm run lab:notifications`). Entrada: botão "Founder Center" no rodapé do menu (equipe) e sino no cabeçalho (motor ligado); o painel antigo continua em "Painel da equipe completo".
- **Pendente (N3):** estado operacional por alerta, detecção automática de P0, histórico de investigação. **Não validado:** celular Android/iOS real, WebView, app fechado/bloqueado. A aprovação visual é do dono (screenshots em `e2e/screenshots/founder/`, geradas pelo laboratório).
- **N2.1 (refinamento visual) feita:** abertura sem transparência, central de operações compacta (3 cartões juntos até 320 px, detalhamento expansível), status compacto, destaque honesto (ativo x aviso recebido), Alertas por severidade ("Atenção") x Atividades em linha do tempo, filtros e preferências compactos, indicadores corrigidos (contagem exata por prioridade, dado antigo, apoios independentes das estatísticas). Detalhes: `docs/FOUNDER-CENTER-DESIGN.md` §9 e `docs/VALIDACAO-NOTIFICATIONS.md` §8.
- **N3 (central de operações) feita:** ocorrências com estados (Pendente/Reconhecido/Em investigação/Resolvido), histórico de auditoria, resolução vinculada às entidades reais, agrupamento de falhas técnicas (e-mail, backup, limites), P0 conservador, cobertura honesta, `Atenção` por ocorrências. Detalhes: `docs/NOTIFICATION-ENGINE.md` §15, `docs/FOUNDER-CENTER-DESIGN.md` §10, `docs/VALIDACAO-NOTIFICATIONS.md` §9.
- **N3.1 (suporte conversacional) feita:** conversa contínua no mesmo chamado (balões, "Funcionou!", "Ainda preciso de ajuda", reabrir com limites), estados `open`=aguardando equipe / `answered`=aguardando pessoa / `closed`, atendimento administrativo com filtros, rascunhos por chamado, tempo real e acesso direto. Detalhes: `docs/NOTIFICATION-ENGINE.md` §15.1 e `docs/VALIDACAO-NOTIFICATIONS.md` §10.
- **N4.1 (dispositivos e entrega multiplataforma) feita:** instalação identificada (`installId`), conta sempre da sessão, sessão apagada ⇒ instalação apagada, adaptadores por canal (só Web Push é real; FCM simulado em teste), presença por aparelho, `/devices` (listar, renomear, revogar, estado, teste do dono, recibo), "Seus dispositivos" no Founder Center. Detalhes: `docs/NOTIFICATION-ENGINE.md` §16; **requisitos objetivos da N4.2 (Firebase/Android): `docs/FCM-N4-2.md`**. Testes: `e2e/devices.ts`, `e2e/devices-ui.mjs`. **Nada nativo validado em aparelho real; N4.2 não iniciada.**
- **N4.2 (Android nativo com FCM) implementada na mesma branch**, fora do deploy, motor e FCM **desligados por padrão** (`FCM_ENABLED`, `FCM_PROJECT_ID`, `GOOGLE_APPLICATION_CREDENTIALS`). Adaptador HTTP v1 real, associação revogável por conta/sessão, APK de laboratório `br.com.resenhabr.app.lab`, `npm run lab:fcm`. **Testado só por simulação; APK não compilado aqui (Maven do Google bloqueado); nada validado em celular real.** Tudo em `docs/FCM-N4-2.md`.
- **N4.2.1 (confiabilidade) feita:** causa do incidente do laboratório reproduzida (arquivos do banco embutido removidos do disco com o servidor rodando; no Windows ficava em `%TEMP%`), laboratório agora em `.lab-data\`, recuperação automática de publicações, diagnóstico de armazenamento, modo simulado com teste, "Este aparelho" por sessão, limites de laboratório. APK não precisa ser recompilado. `docs/FCM-N4-2.md` §11.
- Próximo passo: revisão independente da N4.2/N4.2.1 e repetir no Windows o teste real de suporte (`docs/FCM-N4-2.md` §11); o dono registra `br.com.resenhabr.app.lab` no Firebase, compila o APK LAB no Windows e faz a primeira notificação real (`docs/FCM-N4-2.md` §5–§8). **Não iniciar a N4.3** sem pedido.

## Aguardando o dono (não dá para o Claude fazer)
- **Segurança de contas/infra:** MFA em GitHub/Render/Neon/Cloudflare/registrador/e-mail/Brevo; definir `SECRETS_KEY` e `ADMIN_REQUIRE_2FA=1`; secret scanning + push protection + proteção da `main`; senha nova no Neon; SPF/DKIM/DMARC; rodar Observatory/SSL Labs. (Passo a passo já foi entregue; ver `docs/ROADMAP.md` P0.)
- **Decisões:** liberar bots "Para todos"; reescrever histórico do git (nome de usuário antigo); convites com validade; "quem pode me chamar"; idade mínima/verificação (advogado); site de teste separado (custo).
- **Android 1.0.3:** aprovar e lançar (subir versão, apontar `android/release.json`); conferir segredo de assinatura no GitHub; **testar num aparelho real**.
- **Confirmações em uso real:** voz baixa com supressão desligada; virar câmera do celular; app Android após atualização.
- **Limpeza do teste externo de bots:** apagar o bot de teste, o projeto na Vercel e o repositório usados (o dono sabe quais).

## Próximas tarefas sugeridas (ordem)
1. Se o dono responder sobre voz baixa: analisar o "Relatar problema" recebido (`voice/diagnostics.ts`, `explain()`).
2. Preparar release Android 1.0.3 (só com aprovação).
3. Preparar a abertura dos bots: Termos/Privacidade, denúncia de bot, desligar bot que falha muito, cota por conta (`docs/ROADMAP.md` P1.2).
4. DM-02, convites com validade, alertas ativos, teste de concorrência (P1.3–P1.7).
5. Manter `SECURITY_AUDIT.md` e estes docs atualizados a cada mudança.

## Como o dono trabalha (preferências)
- Fala **português do Brasil**; quer explicações **simples, passo a passo**, sem presumir conhecimento técnico.
- Testa pelo celular e pelo PC, relata problemas de usuários reais (às vezes com capturas de tela). Responda dizendo **o que era, o que mudou, o que foi testado e o que não foi validado**.
- Pede **honestidade**: não prometa o que não foi verificado; deixe claro o que é hipótese.
- Entrega de arquivos para ele: use `SendUserFile` com caminhos dentro do repositório (ele só abre arquivos da pasta do projeto).
- Às vezes está ocupado: deixe tarefas dele em lista curta e guarde os passos detalhados para quando pedir.
- Nunca peça segredos no chat. Ele mascara senhas ao colar URLs ("SENHAOCULTA").

## Mapa rápido para achar coisas
| Quero… | Vá em… |
|---|---|
| Entender uma rota/regra do servidor | `server/src/<assunto>.ts` (`docs/ARCHITECTURE.md`) |
| Mexer em permissões | `server/src/access.ts`, `shared/permissions.ts`, teste `e2e/permissions.mjs` e `e2e/authz-matrix.mjs` |
| Chamada de voz/transmissão | `client/src/voice/engine.ts`, `peer.ts`; servidor `realtime.ts` |
| DJ / assistir juntos | `server/src/botDj.ts`, `realtime.ts` (together), `client/src/components/Together.tsx` |
| Bots de terceiros | `server/src/botApps.ts`, `safeFetch.ts`, `docs/BOTS-API.md`, `exemplos/bot-exemplo` |
| Segurança (status de cada item) | `SECURITY_AUDIT.md` (IDs do checklist) e `docs/INCIDENTES.md` |
| Janelas de confirmação/aviso | `client/src/lib/ask.tsx` |
| App Android / Windows | `android/` (Java, WebView) e `desktop/` (Electron); workflows em `.github/workflows/` |
| Limites e custos | `docs/CAPACIDADE.md`, `render.yaml` |
| Roteiro manual de testes | `docs/ETAPAS-E-TESTES.md` |

## Checklist antes de dar push
Typecheck verde · `npm run build` · testes dos assuntos tocados (sequencial) · `npm run security:scan` · sem nomes reais/e-mails/segredos nos arquivos · docs de estado atualizados · mensagem de commit com a atribuição do ambiente.

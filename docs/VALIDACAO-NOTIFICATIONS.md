# Validação do Notification Engine (N1)

Tudo abaixo roda **localmente, sem enviar nenhuma notificação real, sem credenciais de produção**. O Notification Engine **não** foi validado com app fechado, Windows encerrado ou celular bloqueado.

## 1. Rodar os testes (Windows ou Linux)
Pré-requisito: Node 22 e `npm ci` na raiz. No **PowerShell**, na pasta do projeto:
```
npm ci
npm run typecheck
npm run build
npm run security:scan
npm run test:notifications
```
`test:notifications` executa, em sequência:
1. `node --import tsx e2e/notifications-engine.ts`: núcleo em processo (PGlite temporário): idempotência, deduplicação, concorrência, retentativas, expiração, reinício, revogação, preferências, agrupamento, limpeza, parada limpa, ausência de dados sensíveis.
2. `node --import tsx e2e/notifications-api.ts`: API: paginação e filtros, isolamento entre contas, leitura, revogação, preferências, sincronização após reconexão, diagnóstico e rotas de teste.
3. `node --import tsx e2e/notifications-reliability.ts` (**N1.1**, revisão independente): entrega parcial entre inscrições Web Push (não reenvia o aceito, repete só o temporário, encerra o permanente, inscrição movida/apagada sem retentativa), reserva com dono (resultado tardio de worker que perdeu a reserva não sobrescreve; vencido não entrega; limite de tentativas; `stop()` devolve a fila), contrato de sincronização (120 pendentes em páginas, 130 com o mesmo timestamp, chegadas durante a paginação, reconexões repetidas, eventos duplicados/fora de ordem, leitura entre aparelhos), `received` idempotente, estados `emitted`/`no_client`, reconciliação e visibilidade das falhas de publicação (sem endpoint/chave/token).
4. `node e2e/notifications.mjs`: **servidor real** com os produtores existentes, Socket.IO, Web Push existente, troca de conta, preferências e a **flag desligada**.

Suíte completa de segurança (inclui as notificações): `npm run test:security`. Rode **sequencialmente** (testes em paralelo disputam CPU).

Cobertura dos 20 itens pedidos: 1 criação persistente · 2 idempotência · 3 deduplicação · 4 destinatários autorizados · 5 exclusão de usuário comum · 6 preferências · 7 leitura individual · 8 paginação e filtros · 9 sincronização após reconexão · 10 fila após reinício · 11 retentativas · 12 expiração · 13 falha definitiva · 14 concorrência sem perda · 15 revogação · 16 troca de conta/isolamento · 17 payloads sem dados sensíveis · 18 compatibilidade com o Web Push existente · 19 flag desligada · 20 regressões (cadastro, suporte, denúncias, lista de espera e push funcionam com o motor ligado e desligado; mensagens e chamadas nas suítes existentes).

## 2. Validar sem enviar notificações reais
Suba um servidor **local** (banco PGlite temporário) com o motor e a caixa de teste:
```
$env:NOTIFICATION_ENGINE_ENABLED = "1"
$env:NOTIFICATION_TEST_OUTBOX = "1"
$env:PLATFORM_ADMINS = "equipe"
$env:DATA_DIR = "$env:TEMP\resenha-notif-lab"
npm run dev
```
(ou `npm run build` e `npm start`). Use contas **de teste** (`equipe` = administrador). Depois:
1. Entre como `equipe` e como uma conta comum.
2. Gere um evento de teste: `POST /api/notifications/test-event` (só equipe; vai só para quem pediu).
3. Veja o que **seria** enviado: `GET /api/notifications/test-outbox` (itens `socket` e `webpush`, sem rede).
4. Veja o histórico: `GET /api/notifications` (e `unread-count`). A conta comum recebe `[]`.
5. Veja a saúde da fila: `GET /api/notifications/diagnostics`.
6. Provoque eventos reais de teste (abrir chamado, denunciar entre duas contas de teste, cadastrar conta) e confira que os textos são **genéricos**.
O endpoint de teste e a caixa **não existem** com `NODE_ENV=production` (como no Render) e exigem conta da equipe.

**Atenção ao banco do Resenha LAB:** use um `DATA_DIR` separado para estes testes. Não aponte para o banco do LAB nem para `DATABASE_URL` de produção. As tabelas novas são criadas sozinhas e de forma idempotente no boot (sem migração manual); com a flag desligada ficam vazias.

## 3. Checklist de aprovação (revisão independente)
- [ ] `npm run typecheck`, `build`, `security:scan` verdes.
- [ ] `npm run test:notifications` e `npm run test:security` verdes.
- [ ] Flag desligada: `/api/notifications/status` = `{enabled:false}`; demais rotas 404; cadastro, suporte, denúncias e push como antes.
- [ ] Nenhum texto de notificação contém assunto, detalhes, nomes, e-mails, IPs ou tokens.
- [ ] Usuário comum não consulta nem altera nada administrativo; revogação corta o acesso e as entregas futuras.
- [ ] Nenhum endpoint de teste acessível com `NODE_ENV=production`.
- [ ] Web Push existente (`/push/key`, `/push/subscribe`, `/push/test`) funciona; chaves VAPID e inscrições intactas.

## 3.1 Checklist N1.1 (confiabilidade)
- [ ] `node --import tsx e2e/notifications-reliability.ts` verde (cada cenário diz se o problema original foi reproduzido ✗ ou está corrigido ✓).
- [ ] `GET /api/notifications/diagnostics` (equipe) mostra `outcomes`, `deliveries` e `health` (falhas de publicação, `leaseLost`, reconciliação) **sem** ids de inscrição, endpoints, chaves, URLs ou tokens.
- [ ] Contrato de sincronização da `docs/NOTIFICATION-ENGINE.md` §6.3 seguido pelo cliente (N2): páginas até `hasMore=false`, `resumeCursor` só no fim, deduplicar por `id`.

## 4. Não testado / limites
- Entrega real por Web Push a um navegador/celular (somente caixa de teste e a lógica de resultado por inscrição); **nada com app fechado, Windows encerrado ou celular bloqueado**.
- Android (sem FCM), Electron (usa Socket.IO) e iOS: fases N4/N7.
- Carga: o estado estável foi estimado (docs/NOTIFICATION-ENGINE.md §13), não medido em produção.
- Duplicidade após queda entre "provedor aceitou" e "resultado gravado": documentada (§6.2), **não** simulável sem provedor real; o cliente deduplica por `id`.
- Reconciliação roda em **janelas** (boot + ~1 h): não foi medida em produção; `email_failing`/`capacity_warning` não são reconciliáveis.
- Banco Postgres real (Neon): o SQL é padrão e roda no PGlite; **não foi executado contra Neon** nesta fase.

## 5. Observações de operação
- Para ligar no ambiente de **teste** (staging), defina `NOTIFICATION_ENGINE_ENABLED=1` **só lá**. Para produção, só depois da auditoria e da autorização do dono. Desligar é só remover a variável (as tabelas ficam; nada é apagado).
- Conferir que `PLATFORM_ADMINS` lista exatamente a equipe: é ela que define quem recebe notificações administrativas.

## 6. Plano das próximas fases
| Fase | Entrega | Depende de |
|---|---|---|
| N2 | Founder Center responsivo (`docs/FOUNDER-CENTER-DESIGN.md`) consumindo esta API | N1 aprovada |
| N3 | Central de operações e ciclo de vida do incidente, **apontando** para chamado/denúncia/apoio (sem duplicar estados); estado operacional e ação recomendada | N2 |
| N4 | Entrega nativa: FCM no Android, canais de notificação, Electron/bandeja, Web Push/iOS, abertura direta da ocorrência, `device_id` e presença por aparelho | N1; decisão de usar Firebase (conta e política) |
| N5 | Notificações pessoais (mensagens, menções, chamadas, amizades, convites...) migrando `sendPush` sem duplicar | N4 |
| N6 | Resenha Daily (resumo diário, horário configurável, sem IA paga) | N1, preferências `digest` |
| N7 | Validação em aparelhos reais e publicação controlada | N2–N6 |
**Decisão arquitetural pendente (fora do escopo):** adotar Firebase Cloud Messaging (afeta Android, política de privacidade e chaves) ou manter só Web Push.

## 7. Founder Center (N2): laboratório local e testes
### 7.1 Laboratório local exclusivo de notificações (Windows, PowerShell)
Não usa produção, Neon, Render nem credenciais: banco temporário embutido (PGlite), caixa de TESTE (nada é enviado de verdade) e dados **sintéticos** criados pelas rotas reais. Pré-requisito: Node 22.
```
cd <pasta do projeto>
git fetch origin claude/notification-engine
git checkout claude/notification-engine
npm ci
npm run build
npm run lab:notifications
```
O terminal mostra o endereço (padrão `http://localhost:3300/app`) e as contas do laboratório: **`equipe`** ou **`fundador`** (equipe) e `ana`, `bia`, `caio`, `dani` (usuários comuns; **não** veem o Founder Center); senha impressa no terminal (só vale no laboratório). `Ctrl+C` encerra e o banco temporário some. Para começar sem dados: `$env:LAB_SEED="none"; npm run lab:notifications`; outra porta: `$env:LAB_PORT="3400"`.

**No computador:** entre como `equipe`, clique no botão do medidor (**Founder Center**) no rodapé do menu lateral (ao lado do escudo de denúncias). Com o motor ligado (o laboratório liga) aparece também o **sino** no cabeçalho.
**No celular (mesma rede Wi-Fi):** descubra o IP do computador (`ipconfig` → "Endereço IPv4"), permita o Node no **Firewall do Windows (rede privada)** quando perguntar e abra `http://<IP>:3300/app` no navegador do celular. Pelo celular o sino do cabeçalho abre o Founder Center. Atenção: fora de `localhost` o navegador não registra Web Push/service worker sem HTTPS — o laboratório valida a **interface**, não o push. Alternativa sem celular: DevTools (F12) → modo dispositivo → 390×844.
Para gerar mais avisos no laboratório (conta `equipe` logada, console do navegador): `fetch('/api/notifications/test-event',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({priority:0,count:5})})` (gera para a **própria** conta; P0 é só de teste).

### 7.2 Testes automatizados da N2
- `node --import tsx e2e/founder-store.mts` (camada de dados, API real em processo): 120 offline em páginas, chegadas durante a recuperação, reconexões repetidas, eventos duplicados/fora de ordem/parciais, leitura em outro aparelho, resposta atrasada que não desfaz leitura, troca de conta (nada sobra e respostas antigas são descartadas), revogação, motor desligado, e a **semântica dos indicadores** (P0 indisponível, não lidas ≠ pendências, pessoas únicas, apoio só confirmado, indisponível ≠ zero).
- `node e2e/founder-center.mjs` (navegador, `npm run build` antes): motor desligado, usuário comum, ordem do Início, contadores reais, filtros e paginação **no servidor** (120+), detalhe e destinos, preferências (sucesso e falha), reconexão offline com 120, leitura em outro aparelho, deep link (outra conta, inexistente, inválido, sessão expirada), larguras 320/360/390/430/768 e 1280/1366/1920 sem rolagem horizontal, alvos de toque. Gera as screenshots em `e2e/screenshots/founder/` (ignorada pelo git, **nunca** servida pelo app).
- Ambos fazem parte de `npm run test:notifications` (e portanto de `test:security`); só `founder-store` roda no CI (o de navegador exige o build e o Chromium).
**Não validado:** celular Android/iOS real, teclado virtual real, WebView Android, app fechado/bloqueado, Windows encerrado, Neon real.

## 8. Refinamento N2.1: o que os testes cobrem (e como gerar as imagens)
`node --import tsx e2e/founder-store.mts` (64 verificações) e `node e2e/founder-center.mjs` agora também cobrem:
- **Sem transparência:** opacidade, cor de fundo e cobertura dos cantos/centro em **todos os quadros** da abertura (computador e celular) e `prefers-reduced-motion` sem animação.
- **Três prioridades juntas** em 320, 360, 390 e 430 px: na mesma linha, inteiras acima da barra inferior **sem rolar**, alvos ≥ 44 px, nenhum texto cortado; detalhamento abre, troca de prioridade e recolhe.
- **Dado antigo após falha** (sucesso seguido de falha não sustenta "Tudo em dia" nem destaque de incidente), **apoios sem estatísticas** (e o contrário), fuso de São Paulo, **contagens acima de 50** exatas, destaque (ativo x aviso recebido), pessoas ativas únicas x série diária.
- **Ordem por prioridade com várias páginas** (Atenção: Urgentes tem 26 itens em 2 páginas e Pendências aparece mesmo assim), filtros compactos com etiquetas ativas, Atividades em linha do tempo com filtro em uma linha, preferências travadas sem botão, ausência de overflow horizontal em todas as larguras/resoluções da N2.
- Servidor: `unread-count.byPriority` exato e confere com a listagem filtrada.
**Imagens:** `e2e/screenshots/founder/avaliacao/` (cenário representativo: cadastros, chamados, denúncias de motivos diferentes, lista de espera, apoio pendente e confirmado e **backup real**, tudo pelos produtores reais; cenário `visual` do laboratório) e `e2e/screenshots/founder/carga/` (as 120+ notificações de teste, **separadas** das imagens de avaliação). Cada captura espera os esqueletos/animações terminarem. O laboratório local (`npm run lab:notifications`) continua igual (cenário `full`). **Viewport emulado: não é validação em Android real.**

## 9. N3: testes da central de operações
- `node --import tsx e2e/ops-engine.ts` (83 verificações, API real + PGlite): ocorrências independentes (mesmo motivo/assunto não agrupa), prioridades conservadoras (nenhum P0 de denúncia/chamado), **leitura ≠ reconhecimento** (nos dois sentidos), estados e histórico, resolução **vinculada à entidade** (e 409 ao tentar resolver pela central), reabertura da entidade, preferência desligada não esconde a pendência, agrupamento de falhas de e-mail (idempotente), suspeita, recuperação comprovada, recorrência em 24 h e depois de 24 h, backup (P1 x P0 objetivo, escalada na mesma ocorrência, **um único aviso P0**), capacidade (limiares, histerese, **fonte que falha não "recupera"** e não vaza segredo), cobertura incompleta, permissões (comum 404, sem login 401, revogação corta lista e ações, entradas inválidas), concorrência (conferências, reconhecimentos e aberturas simultâneos), **reinício** e limpeza.
- `founder-store.mts` (78) e `founder-center.mjs` cobrem cartões por ocorrência, P0 "—" com cobertura parcial, destaque, "Tudo em dia", Atenção por severidade, detalhe e ações, resolução manual com motivo, recorrência, outro aparelho por evento, layout em 320/390 px. Screenshots (só 4): `e2e/screenshots/founder/n3/` (ocorrência desktop, ocorrência mobile, central de operações, estado resolvido).
- Laboratório: o cenário `visual` agora também injeta falhas de e-mail (6) pelo caminho real. **Não validado:** celular real, provedor de e-mail real, backup falho real, Neon real (o comportamento de suspensão é respeitado por não haver timers).

## 11. N4.1: testes de dispositivos e entrega
`node --import tsx e2e/devices.ts` (servidor em processo, PGlite): dois aparelhos da mesma conta, troca de conta, installId alheio, sessão apagada, revogação, renovação, inscrição antiga, entrega parcial com retentativa só do que falhou, FCM **simulado** e canal não implementado ("não tentado"), presença por aparelho (P3 poupa só o aparelho em primeiro plano; P2 nunca), privilégio revogado, estados honestos, teste do dono + recibo + limites, ausência de segredos, motor desligado. `node e2e/devices-ui.mjs` (navegador, laboratório): lista, aparelho atual, renomear, teste simulado, revogar, sem segredos na tela, sem rolagem horizontal em 390 px; screenshot `e2e/screenshots/founder/n4-devices-390.png` (pasta ignorada pelo git). **Emulação não é validação em aparelho real.**

## 12. N4.2: FCM (Android nativo)
`node --import tsx e2e/fcm.ts`, `node --import tsx e2e/fcm-registrar.mts` e `node e2e/fcm-ui.mjs` (já em `npm run test:notifications`), mais `PushLogicTest` (JUnit, `gradle testLabUnitTest`). O que cada um cobre, resultados e o roteiro do teste real: `docs/FCM-N4-2.md` §8–§9. N4.2.1: `node --import tsx e2e/notifications-recovery.ts` (recuperação, leitura, aparelhos, simulado, limites, armazenamento); roteiro Windows em `docs/FCM-N4-2.md` §11.

## 10. N3.1: testes do suporte conversacional
- `node --import tsx e2e/support-chat.ts` (57 verificações, API real + PGlite): usuário abre → equipe responde → usuário responde no MESMO chamado → equipe responde → "Funcionou!" encerra → reabrir (explícito, preserva o histórico); "Ainda preciso de ajuda"; limites (3 reaberturas, 30 dias, taxa); contadores `open`/`answered`; ocorrência (respondido ≠ encerrado, reabre com nova mensagem); acesso indevido (terceiros e equipe agindo como a pessoa: 404); duplicidade (mesmo `clientId`: 1 mensagem e 1 aviso); concorrência (envio x encerramento x reabertura); push sem conteúdo privado.
- `node e2e/support-chat.mjs` (navegador, `npm run build` antes): balões por remetente, ações depois da resposta, duplo toque, rascunhos por chamado, resposta nova, tempo real e **segundo aparelho**, reabrir, encerrado pela equipe, acesso direto vindo do Founder Center, celular 390 px. Screenshots (2): `e2e/screenshots/founder/n31/`.
- **Reproduzido antes de corrigir** (`scratchpad`): respondido → campo de resposta existe, mas **encerrado → "abra um novo" sem campo**, embora a API aceitasse a mensagem. **Não validado:** push real em aparelho, e-mail real.


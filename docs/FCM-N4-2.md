# N4.2: notificações nativas no Android (Firebase Cloud Messaging)

**Estado:** implementado na branch `claude/notification-engine`, **fora do deploy**, motor e FCM **desligados por padrão**.
Os testes automáticos deste repositório são **simulados** (OAuth fictício, servidor HTTP local imitando o FCM, ponte Android simulada).
**Teste real relatado pelo dono (Windows + celular, 02/12/2026, não reexecutado aqui):** APK LAB compilado e instalado, OAuth e FCM HTTP v1
funcionando, avisos manuais recebidos com o app aberto, fechado, com o celular bloqueado e com economia de energia, recibo no Founder Center,
limite de testes funcionando (diagnóstico: 6 envios, 6 aceitos, 0 erros). Problemas encontrados nesse teste e corrigidos na N4.2.1: §11.

## 1. Arquitetura
```
evento ─► motor (fila, retentativas, prazos da N1/N4.1) ─► instalação android/fcm ─► FcmAdapter ─► FCM HTTP v1 ─► Google Play Services
                                                                       │ dados: título/texto genéricos, nid|sid, prio, bind, exp
app Android: FcmService.onMessageReceived ─► PushLogic.decide (associação atual? prazo? formato?) ─► Notifier (canal, tag, toque) ─► recibo
WebView (site): fcmRegistrar ─► GET /devices/fcm/config ─► token pela ponte ─► POST /devices/fcm/register ─► associação guardada no app
```
- **Servidor:** `server/src/notifications/fcm.ts` (adaptador, classificação de erros, autenticação), rotas em `devices.ts`
  (`/devices/fcm/config|register|status|unregister`), migração v67 em `db.ts` (`bind_id`, `reg_seq`, `app_version`, `device_revocations`).
  O motor, a fila persistente, as retentativas independentes por instalação e o Web Push da N4.1 foram **reaproveitados**, não duplicados.
- **Autenticação:** biblioteca oficial `google-auth-library` (Application Default Credentials, escopo `firebase.messaging`), carregada só
  quando o FCM está ligado. A interface `FcmAuth` é substituível (os testes usam um token fictício). Nenhum segredo no código.
- **Mensagens só de dados** (sem bloco `notification`): o app decide se mostra, com qual canal e qual destino. Prioridade **HIGH** só para
  P0/P1 e para o teste pedido pelo dono; o resto vai **NORMAL**. `android.ttl` = tempo restante do prazo de entrega do motor.
- **Resultados (cada um distinto):** aceito · token encerrado (`UNREGISTERED`/404 → instalação expira) · token inválido (`INVALID_ARGUMENT`
  apontando `message.token`; só expira após 3 seguidas) · **payload inválido** (`INVALID_ARGUMENT` sem apontar o token: **não mexe na
  inscrição**) · autenticação (401/403: temporária, para o lote, descarta o token OAuth) · limite (429/`QUOTA_EXCEEDED`: temporária) ·
  indisponível (5xx/rede/tempo: temporária). `Retry-After` é respeitado (nunca antes; teto de 1 h; o prazo de entrega continua valendo).
- **Respostas do suporte** (equipe → pessoa) também saem pelo FCM, só com o id do chamado (`sid`), pelo `deliverDirectFcm` (sem fila, como o
  envio Web Push que já existia). Mensagens diretas, menções e chamadas continuam só no Web Push (são da N5).
- **Diagnóstico:** `GET /notifications/diagnostics` → `health.fcm` (ligado/simulado e contagens por classe; nunca tokens nem ids).

## 2. Segurança entre contas (prioridade máxima)
- **Associação revogável (`bind_id`)**: nasce no registro, é única por instalação + conta + sessão e vai em **toda** mensagem. O app só mostra
  o aviso cuja associação é **igual** à que ele guarda (`PushLogic.decide`). Sair, trocar de conta, sessão expirada ou revogação apagam (ou
  trocam) a associação guardada: avisos atrasados da conta anterior são **descartados sem aparecer**.
- **Respostas atrasadas não restauram o vínculo anterior**, em três camadas: geração no cliente (logout/troca/registro novo invalidam o que
  estava em andamento), **época** no app nativo (a associação só é aceita se a época não mudou) e **ordem `seq`** no servidor (registro com
  número menor = `412`, nada muda, mesmo com a sessão antiga ainda válida).
- **Sessão:** a instalação tem FK para a sessão; sair, trocar senha, sessão expirada ou conta suspensa apagam a instalação no servidor.
- **Revogação remota:** `DELETE /devices/:id` grava um bloqueio (`device_revocations`) e a **mesma sessão** não recria a inscrição sozinha
  (`409`); só com gesto explícito ("Ativar notificações neste aparelho", `reauthorize`) ou com um novo login. O app confere a associação ao
  voltar para a tela e quando a lista de aparelhos muda; se não vale, limpa tudo.
- **Logout no aparelho:** limpa a associação, **só** os avisos do Resenha da bandeja (a notificação da call fica) e apaga o token no Firebase
  (`deleteToken`; o próximo login gera outro).
- **Token** só é gerado com a pessoa logada e o FCM ligado no servidor (`firebase_messaging_auto_init_enabled=false`); nunca vai para API,
  log, diagnóstico ou tela.
- **Conteúdo genérico:** só os textos do catálogo; nada de nomes, denúncias, valores ou mensagens de suporte. Na tela bloqueada aparece só
  "Você tem uma nova notificação." O toque abre `/app?n=<id>` ou `/app?suporte=<id>` montado **só com ids** `[\w-]{1,64}`; o site espera o
  login, valida o id, confere a permissão no servidor e só então busca os detalhes. Nenhuma URL vinda da mensagem é aceita.
- **Limites reais (não dá para prometer mais):** uma mensagem que **já chegou** ao aparelho antes do logout pode ter sido mostrada; o FCM
  **não permite cancelar** tudo o que já está em trânsito. O `deleteToken` e o filtro por associação reduzem isso, mas um aviso **já exibido**
  antes da saída só some com a limpeza da bandeja feita no logout (que depende de o app estar rodando nesse momento).

## 3. Integração Android (o que mudou)
- Gradle: plugin `com.google.gms.google-services` (versão em `android/gradle.properties`) aplicado **só se** existir `google-services.json`;
  BoM do Firebase com **só** `firebase-messaging` (sem Analytics, Firestore etc.); `android.useAndroidX=true` (exigência do Firebase).
  Sem o arquivo, o app compila e funciona como antes (o `assembleRelease` do GitHub não muda).
- `FcmService` (não é serviço permanente: o sistema o acorda quando chega mensagem), `PushLogic` (regras em Java puro, com testes JUnit),
  `Notifier` (canais `alertas` P0/P1 alta, `pendencias` P2, `informativos` P3/P4 baixa, `suporte`; o canal da call não é tocado),
  `FcmState` (associação, época, ordem). `MainActivity`, WebView, `CallService` e chamadas preservados: o toque com o app aberto abre o
  destino **sem recarregar a página** (não derruba a call).
- Permissão `POST_NOTIFICATIONS` (Android 13+): pedida na primeira abertura (como antes) e pelo botão "Ativar notificações neste aparelho";
  o estado (concedida/negada/não perguntada) vai para "Seus dispositivos". Primeiro plano: P3/P4 não viram notificação do sistema
  (o app aberto já mostra); P0–P2 sempre aparecem; a atividade no computador não cala o celular. Mesma `tag` (`n:<id>`) + lista curta de
  ids já mostrados = sem duplicata quando o provedor reentrega. Dentro do app com FCM o Web Push não é oferecido (um canal por aparelho).

## 4. Variáveis de ambiente (servidor)
| Variável | Padrão | Efeito |
|---|---|---|
| `NOTIFICATION_ENGINE_ENABLED` | desligada | `1` liga o motor (pré-requisito). |
| `FCM_ENABLED` | desligada | `1` liga o FCM **real** — só funciona junto das duas abaixo. |
| `FCM_PROJECT_ID` | — | `resenhabr-1a314`. |
| `GOOGLE_APPLICATION_CREDENTIALS` | — | **caminho** do JSON da conta de serviço (lido só pela biblioteca do Google). Arquivo inexistente = FCM desligado. |
| `FCM_SIMULATED` | desligada | `1` só no laboratório (com `NOTIFICATION_TEST_OUTBOX=1`, nunca em produção): canal simulado que aceita o token do app real **marcado como SIMULADO**; nada sai para o Google. Não use junto do modo real. |

## 5. Arquivos de configuração (nunca no git; o `.gitignore` já bloqueia)
- **JSON privado da conta de serviço:** guarde **fora** da pasta do projeto (ex.: `C:\Users\<você>\ResenhaSegredos\fcm-conta-servico.json`) e
  aponte só o caminho: `$env:GOOGLE_APPLICATION_CREDENTIALS = "C:\Users\<você>\ResenhaSegredos\fcm-conta-servico.json"`. Não abra, não cole
  no chat, não imprima. Se vazar: revogue a chave no Google Cloud e gere outra (`docs/INCIDENTES.md`).
- **`google-services.json` (configuração do app, não é a chave do servidor):**
  - app oficial (`br.com.resenhabr.app`): `android\app\google-services.json`
  - APK de laboratório (`br.com.resenhabr.app.lab`): `android\app\src\lab\google-services.json`
- **Pacote do laboratório a registrar:** o Firebase hoje só tem o oficial. Para o APK LAB receber FCM, o dono precisa, no **mesmo** projeto
  `resenhabr-1a314`: Configurações do projeto → Seus apps → Adicionar app → Android → pacote **`br.com.resenhabr.app.lab`** → baixar o novo
  `google-services.json` (ele traz os dois pacotes) e salvá-lo em `android\app\src\lab\google-services.json`. Sem isso o APK LAB compila,
  mas sai **sem** FCM. Nenhum projeto novo nem plano pago.

## 6. Laboratório no Windows (PowerShell, na pasta do projeto)
Banco **PGlite descartável** em `.lab-data\` **dentro da pasta do projeto** (ignorada pelo git; **não** mais em `%TEMP%`, ver §11);
`DATABASE_URL` é ignorada (nunca Neon/Render). O PC e o celular precisam estar na **mesma Wi-Fi**; o Windows pode pedir para liberar o Node
na rede **privada**. Se já houver um laboratório antigo na mesma porta, o novo **recusa** subir e avisa (feche o antigo antes).
```powershell
npm ci
npm run build
npm run lab:fcm
```
Isso sobe o modo **simulado** (nada sai para o Google) e mostra o endereço `http://<IP do PC>:3300/app`. Para o **teste real autorizado**:
```powershell
$env:FCM_PROJECT_ID = "resenhabr-1a314"
$env:GOOGLE_APPLICATION_CREDENTIALS = "C:\Users\<você>\ResenhaSegredos\fcm-conta-servico.json"
$env:LAB_FCM = "real"
npm run lab:fcm
```
Senha das contas do laboratório (`equipe`, `fundador`, `ana`…): impressa no terminal; só vale ali.

## 7. Gerar e instalar o APK experimental (LAB)
Requisitos: Android Studio instalado (traz o JDK e o Android SDK) e Gradle 8.10+ no PATH (o mesmo do GitHub Actions), ou abrir a pasta
`android` no Android Studio e escolher a variante **lab**. Troque o IP pelo que o `npm run lab:fcm` mostrou.
```powershell
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
cd android
gradle assembleLab -PlabUrl=http://192.168.0.20:3300/app
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" install -r app\build\outputs\apk\lab\app-lab.apk
cd ..
```
- Sem cabo: copie `android\app\build\outputs\apk\lab\app-lab.apk` para o celular e abra (permita "instalar apps desconhecidos").
- O APK LAB tem nome **"Resenha LAB"**, ícone laranja, pacote próprio (convive com o oficial), aceita HTTP **só** nele, não se atualiza sozinho.
- Testes unitários da lógica do app: `gradle testLabUnitTest` (ou `testDebugUnitTest`).
- Se o build falhar em `checkLabAarMetadata`/`checkReleaseAarMetadata` pedindo compileSdk ou AGP mais novos, as versões do console são novas
  demais para este projeto: rode com `-PfirebaseBomVersion=33.7.0 -PgmsPluginVersion=4.4.2` e avise para ajustarmos `gradle.properties`.

## 8. Primeira notificação real (teste autorizado)
1. Registrar `br.com.resenhabr.app.lab` no Firebase e salvar o `google-services.json` (§5); gerar e instalar o APK LAB (§7).
2. Subir `npm run lab:fcm` no modo **real** (§6).
3. No celular: abrir **Resenha LAB**, entrar como `equipe` e **permitir notificações**.
4. Founder Center → Ajustes → **Seus dispositivos**: o aparelho aparece como **Android (FCM)**, "Este aparelho". Tocar em **Enviar teste**.
5. Resultado esperado, nesta ordem: "O provedor aceitou o envio" (só isso **não prova** que apareceu) → a notificação aparece no celular →
   o estado vira **"Confirmado pelo aparelho"** (recibo). Repetir com o app em segundo plano, com a tela bloqueada e depois de sair da conta
   (não deve aparecer nada) e anotar o que aconteceu. Não declarar entrega com o app fechado sem esse teste.

## 9. Testes e resultados (deste ambiente)
| Teste | O que cobre | Resultado |
|---|---|---|
| `node --import tsx e2e/fcm.ts` | requisição HTTP v1 (caminho, `Bearer` fictício, só dados, prioridade, ttl), sucesso, parcial, Retry-After, token encerrado, token inválido (3×), payload inválido sem revogar, autenticação, sem credencial = zero chamadas, limite, rede, prazo vencido, registro/repetição/rotação, Web Push antigo substituído, troca de conta, registro atrasado (412), logout/sessão, reinstalação, revogação sem recriação + reautorização, teste do dono + recibo, suporte, flag desligada, motor desligado, sem segredos em respostas e logs | ✅ 88 verificações |
| `node --import tsx e2e/fcm-registrar.mts` | registrador do cliente contra a API real: inicial, repetição, rotação, **resposta atrasada após logout**, troca de conta no meio, concorrência, revogação remota, reautorização, sessão expirada, FCM desligado (nem pede token) | ✅ 22 verificações |
| `node e2e/fcm-ui.mjs` | navegador + servidor do laboratório + ponte Android **simulada**: registro, "Seus dispositivos", "Enviar teste" marcado SIMULADO, toque sem recarregar, um canal por aparelho, revogação, logout, outra conta | ✅ |
| `PushLogicTest` (JUnit, rodado com `javac` + JUnit do Maven Central) | associação, vencida/inválida, primeiro plano, canais, deep links, tags/deduplicação, permissão Android 13 | ✅ 7 testes |
| Compilação Java do app | todo o código Java contra o framework Android 35 (`android-all` do Robolectric) com **stubs** do Firebase | ✅ (só avisos de API obsoleta) |
| Build Gradle/APK, emulador, aparelho | — | ❌ **não executado**: `dl.google.com`/Maven do Google bloqueado aqui; sem emulador |

## 10. Limitações e riscos
- **Não validado em aparelho real:** segundo plano, tela bloqueada, Doze/economia de bateria, fabricantes que matam apps (Xiaomi, Huawei…),
  app **encerrado à força** (o FCM não entrega até abrir de novo), aparelhos **sem Google Play Services** (não recebem FCM), canais e
  permissão reais, recibo nativo (usa o cookie da sessão da WebView).
- **Build não executado aqui:** compatibilidade de `google-services 4.6.0` + BoM `35.2.0` com AGP 8.7.3/compileSdk 35 **não verificada**
  (alternativa na §7); assinaturas do Firebase conferidas só contra stubs.
- Mensagem já em trânsito ou já exibida antes do logout não pode ser garantidamente cancelada (§2).
- O bloqueio de recriação após revogação vale para o **FCM**; o Web Push mantém o comportamento da N4.1.
- A ponte `window.ResenhaAndroid` também é visível para iframes de terceiros (ex.: vídeos incorporados). Token e associação só são entregues à
  página principal; o pior que um iframe consegue é limpar as notificações do aparelho (incômodo, não vazamento).
- FCM não cobra por mensagem e o projeto segue no plano Spark; confirmar cotas atuais na documentação oficial antes de ampliar o uso.
- Produção (futuro, só com autorização): no Render, a chave iria como **Secret File** com `GOOGLE_APPLICATION_CREDENTIALS` apontando para ele,
  mais `FCM_ENABLED=1` e `FCM_PROJECT_ID`. Nada disso foi feito.

## 11. N4.2.1: confiabilidade e estabilidade do laboratório
**O que aconteceu no teste real:** um chamado aberto pela conta `ana` foi gravado, mas o aviso não nasceu (`publishFailures: 1`,
`could not create directory "base/5": File exists`); também apareceram `TablespaceCreateDbspace` (58P02), falhas ao marcar como lida e
`could not open directory "pg_tblspc": No such file or directory`.

**Causa (o que está comprovado e o que é hipótese):**
- **Comprovado (reproduzido aqui com PGlite 0.5.15, num banco descartável):** esses três erros aparecem exatamente quando arquivos/pastas
  do banco embutido **somem do disco com o servidor rodando**: sem a pasta vazia `pg_tblspc` → a leitura de tamanho do banco falha com
  `could not open directory "pg_tblspc"`; sem `base/5` → criar arquivos novos (tabela que cresce, marcar como lida, publicar) falha com
  `could not create directory "base/5": File exists` (58P02) e `could not open file "base/5/…"`. Consultas a dados já abertos continuam
  funcionando, por isso o resto do app "parecia normal".
- **Comprovado no código:** um único processo usa uma única instância do PGlite; nada no repositório apaga, move ou compartilha a pasta do
  banco; a consulta de capacidade (`pg_database_size`) funciona no PGlite saudável.
- **Hipótese (não confirmada):** no Windows, o banco do laboratório ficava em `%TEMP%\resenha-lab-*`; a limpeza de temporários
  (Sensor de Armazenamento / Limpeza de Disco), o antivírus ou outra ferramenta removeu arquivos e pastas dele durante o uso. Outra hipótese
  menor: um laboratório antigo ainda aberto na mesma porta (o script antigo não percebia). Um defeito do PGlite no Windows não foi
  descartado, mas os sintomas batem com remoção externa.

**Correções:**
- O laboratório manual (`lab:fcm`, `lab:notifications`) guarda o banco em `.lab-data\` dentro do projeto (fora do `%TEMP%`), mostra o
  caminho, **recusa** subir se a porta já responde e falha com mensagem clara se o servidor cair ao iniciar.
- O servidor **detecta** erros de armazenamento (classe 58) e mostra no diagnóstico (`health.storage`: código, rotina e quais pastas
  essenciais sumiram) e um aviso único no console. Nada é escondido: o erro continua chegando a quem chamou.
- **Publicação que falha é recuperada:** nova tentativa em 30 s, 2 min, 10 min e 30 min (idempotente pela chave; nunca duplica). Só há
  timer enquanto existir falha pendente (sem falhas = nenhuma consulta extra; o Neon continua podendo dormir). Depois disso o estado fica
  claro em `health.publishRecovery`: `recovered`, `awaiting_reconcile` (o fato está no banco; a reconciliação procura por 48 h) ou
  `unrecoverable` (fato só em memória: e-mail falhando, capacidade). Uma fonte da reconciliação com erro não impede as outras
  (`health.reconcile.sourceErrors`). A pessoa que abre o chamado nunca recebe erro por causa do aviso; a ocorrência continua ligada ao chamado.
- **Capacidade:** se o banco embutido não conseguir medir o tamanho, aparece **"Indisponível"** (nunca 0 nem alerta falso de limite). No
  Postgres de produção uma falha continua sendo erro.
- **Modo simulado:** "Seus dispositivos" separa `channelAvailable` (entrega real) de `testAvailable` + `simulated`. No laboratório
  simulado o botão aparece como **"Enviar teste SIMULADO"**, a tela diz "entrega SIMULADA" e nada é chamado no Firebase. Em produção um
  simulador nunca é apresentado como entrega real (e nem é registrado).
- **"Este aparelho":** só quando a instalação (`installId`) **e a sessão** são as do aparelho que está usando a tela; o id de reserva sem
  armazenamento local deixou de ser um texto fixo igual para todos. A causa exata do caso visto (celular marcado no computador) **não foi
  reproduzida**; a correção impede que uma coincidência de `installId` marque o aparelho errado.
- **Limites de teste:** produção continua 3 por aparelho e 6 por conta a cada 10 min. Laboratório manual (`RESENHA_LAB=1`, colocado só
  pelos scripts e ignorado com `NODE_ENV=production`): 30 e 60. Nada enviado pelo cliente muda isso.
- **Pendente da N5 (não implementado):** a menção `@todos` não gera aviso no Android (é notificação pessoal).

**Recompilar o APK? Não.** A N4.2.1 não mudou nada em `android/`; o site novo vem do servidor do laboratório.

**Atualizar e reiniciar o laboratório (PowerShell, na pasta do projeto):**
```powershell
# 1) feche o laboratório antigo: Ctrl+C na janela dele. Confira que a porta ficou livre (não deve listar nada):
Get-NetTCPConnection -LocalPort 3300 -State Listen -ErrorAction SilentlyContinue
# se listar, veja quem é e feche SÓ se for o node do laboratório:
Get-Process -Id (Get-NetTCPConnection -LocalPort 3300 -State Listen).OwningProcess
git fetch origin claude/notification-engine
git checkout claude/notification-engine
git pull --ff-only origin claude/notification-engine
npm ci
npm run build
$env:FCM_PROJECT_ID = "resenhabr-1a314"
$env:GOOGLE_APPLICATION_CREDENTIALS = "C:\Users\<você>\ResenhaSegredos\fcm-conta-servico.json"
$env:LAB_FCM = "real"
npm run lab:fcm
```

**Diagnóstico no Windows se o erro voltar (sem apagar nada do banco):**
1. Com o servidor rodando, abra no navegador do PC (logado como `equipe`) `http://localhost:3300/api/notifications/diagnostics` e anote
   `health.storage`, `health.publishFailures` e `health.publishRecovery`.
2. Na pasta mostrada em "Banco descartável", confira (`True` = existe): `Test-Path "<pasta>\pg_tblspc"`, `Test-Path "<pasta>\base\5"`,
   `Test-Path "<pasta>\PG_VERSION"`. `False` com o servidor rodando = algo de fora apagou (fato). Não crie nem apague nada lá.
3. Veja se havia outro servidor: `Get-Process node` e a porta (passo 1 acima).
4. Configurações → Sistema → Armazenamento → **Sensor de Armazenamento** (está ligado? limpa temporários?) e Segurança do Windows →
   Proteção contra vírus → **Histórico de proteção** (alguma ação na pasta do projeto ou em `%TEMP%\resenha-lab-*`?).
5. Validação: deixe o laboratório 2 h aberto, abra um chamado como `ana` a cada ~15 min; `publishFailures` deve ficar 0 e `storage` null.

**Roteiro curto do teste real de suporte (Android):**
1. Laboratório no modo real (acima); no celular, Resenha LAB logado como `equipe`; feche o app e bloqueie o celular.
2. No PC, numa janela anônima, entre como `ana` em `http://localhost:3300/app` → Suporte (boia) → abra um chamado.
3. Esperado: no celular, "Novo chamado de suporte"; ao tocar (e desbloquear), abre o aviso no Founder Center.
4. No Founder Center: o alerta aparece; em Seus dispositivos, "última tentativa" do celular atualizada.
5. Responda como `equipe` e depois responda de novo como `ana`: chega "Nova resposta em um chamado".
6. Confira o diagnóstico (passo 1 do diagnóstico): `publishFailures` 0, `storage` null, `fcm.stats.accepted` aumentou.

**Testes desta etapa (simulados, neste ambiente):** `node --import tsx e2e/notifications-recovery.ts` (43 verificações: cadeia chamado →
central → fila → FCM, resposta da pessoa, falha temporária + recuperação sem duplicar, falha persistente identificada, denúncia/cadastro/
apoio, preferências, leitura e sincronização, dois aparelhos e "Este aparelho", modo simulado, limites laboratório x produção, reinício,
pastas do banco apagadas por fora) e `e2e/fcm-ui.mjs` (botão "Enviar teste SIMULADO" na tela). Nenhum teste Windows/Android foi refeito aqui.


# Preparação da N4.2: Android nativo com Firebase Cloud Messaging (FCM)

**Nada disto foi implementado nem testado.** A N4.1 entrega só a fundação (identidade de instalação, contrato de adaptador, simulador). Não existe projeto Firebase, credencial ou dependência Android. Aqui está o que a N4.2 exigirá, para o dono decidir.

## Estado atual do app Android (fatos do código)
- `applicationId br.com.resenhabr.app`, `minSdk 24`, `targetSdk 34`, `compileSdk 35`. Sem Firebase nem Google Services no Gradle.
- `MainActivity` hospeda uma **WebView** (`launchMode singleTask`, links `https://resenhabr.com.br/app` e `/invite`). `CallService` é serviço em primeiro plano (microfone) com canal próprio "Call em andamento".
- Manifesto já declara `POST_NOTIFICATIONS`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MICROPHONE`, `WAKE_LOCK`, `INTERNET`.
- Dentro da WebView o service worker/Web Push **não é confiável** (por isso a necessidade do FCM nativo). Desktop (Electron) usa `Notification` apenas para avisos locais.

## O que o dono precisa fornecer (não peça nem cole no chat)
1. Uma conta Google e um **projeto Firebase** (plano Spark, gratuito) com o app Android `br.com.resenhabr.app`. Cobrar/ativar plano pago **não** é necessário para FCM.
2. O arquivo `google-services.json` (**não é segredo de servidor**, mas não commitar sem decidir: o repositório é público; avaliar injetá-lo no build do APK).
3. Uma **conta de serviço** do Firebase (chave privada JSON) para o servidor enviar pela API HTTP v1. **É segredo**: vai só em variável do Render (ex.: `FCM_SERVICE_ACCOUNT`), nunca em arquivo ou chat. Se vazar: rotacionar (`docs/INCIDENTES.md`).
4. A chave de assinatura continua a atual (`android/keystore.p12.enc`); o SHA-1/SHA-256 pode ser cadastrado no Firebase se algum recurso exigir.

## Trabalho técnico previsto
- **Dependências Android:** plugin `com.google.gms.google-services`, `firebase-bom` e `firebase-messaging` (somente FCM; sem Analytics). Verificar impacto no tamanho do APK e na política de privacidade.
- **Registro/renovação do token:** `FirebaseMessagingService.onNewToken` → enviar ao servidor `POST /push/subscribe` com `channel:'fcm'`, `platform:'android'`, o `installId` do app e a permissão reportada. **Hoje o servidor só aceita canal `webpush` vindo de clientes**: a N4.2 precisa abrir `fcm` com validação própria (formato do token) e conta sempre da sessão. Renovação = mesma instalação, token novo (regra já existente). Ponte WebView↔nativo para compartilhar o `installId` e a sessão.
- **Adaptador real:** `FcmAdapter` (API HTTP v1, OAuth da conta de serviço), mapeando `UNREGISTERED`/`INVALID_ARGUMENT` → `permanent/gone` (instalação expira), `UNAVAILABLE`/`QUOTA_EXCEEDED` → `temporary`. Mensagem **genérica** (mesmos textos do catálogo; nunca assunto, nomes ou dados), com `nid`/`sid` para o link. Preferir mensagem de **dados** (data message) tratada pelo app, para montar a notificação com canal e deep link próprios.
- **Canais de notificação Android (API 26+):** criar canais separados por prioridade (crítico P0/P1 com importância alta; pendências P2; informativo P3/P4 baixa; segurança/infra travados), sem reaproveitar o canal "Call em andamento". O usuário controla por canal nas configurações do sistema.
- **Permissão:** Android 13+ exige pedir `POST_NOTIFICATIONS` em tempo de execução (já declarada); reportar `granted/denied` via `POST /devices/report`. Sem permissão, o estado "negada" aparece em "Seus dispositivos".
- **Deep links:** `PendingIntent` para `MainActivity` com `https://resenhabr.com.br/app?n=<id>` ou `?suporte=<id>` (rotas que o service worker já usa), validando que o id é só `[\w-]{1,64}`.
- **Comportamento por situação (a confirmar em aparelho real):** primeiro plano (o app decide se mostra; alinhar com a regra P3/P4); segundo plano e tela bloqueada (FCM entrega com prioridade alta); **app encerrado à força pelo usuário não recebe FCM** até ser aberto de novo; economia de bateria/fabricantes (Xiaomi, Huawei...) podem atrasar ou barrar; modo Não perturbe segue o sistema.
- **Compatibilidade:** não alterar `CallService` (canal e tipo de serviço próprios); a WebView continua; evitar notificação duplicada com o Web Push da mesma conta (se o mesmo aparelho tiver os dois, escolher um canal por instalação, preferindo FCM; o `tag`/`nid` estável ajuda).
- **Presença:** o app Android reporta `client:context` (primeiro plano/contexto) como hoje, para P3/P4.

## Custos e limites a confirmar com a documentação oficial atual
- FCM não tem cobrança por mensagem; confirmar **cotas e limites de envio** da API HTTP v1 e as condições do plano gratuito do Firebase antes de assumir "custo zero".
- Dependência de serviços do Google no aparelho (Google Play Services); aparelhos sem eles (alguns chineses) não recebem FCM.
- Política de privacidade/Play: declarar o uso de FCM e o identificador de instalação.

## Critérios de pronto da N4.2 (propostos)
Teste em aparelho Android real com app aberto, em segundo plano, tela bloqueada e encerrado à força; troca de conta; reinstalação; token renovado; revogação; permissão negada; compatibilidade com chamada em andamento. Só então os textos deixam de dizer "ainda não recebem".

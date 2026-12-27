# Problemas conhecidos, hipóteses e pendências

Formato: **sintoma → o que se sabe → o que foi tentado → o que falta**. Atualize ao resolver ou descobrir algo novo.

## Aguardando confirmação em uso real
1. **Voz dos amigos baixa com a supressão de ruído desligada** (relatado por usuários, mesmo com volume no máximo).
   - Sabe-se: a voz remota toca num `<audio>` comum (sem processamento), e a supressão só altera o **microfone de quem fala/ouve**; não achamos no código nada que reduza o volume recebido.
   - Hipótese (não confirmada): o Windows abaixa outros sons durante chamadas (Som → Comunicações → "Não fazer nada"), ou o microfone de quem fala é baixo.
   - Feito: volume por pessoa até **200%** (amplificador com limitador) + dica na opção "Desligada". Testado só a lógica.
   - Falta: reproduzir; pedir "Relatar problema" (`voice/diagnostics.ts`) a quem reclamar, com sistema/navegador/microfone.
2. **Câmera do celular travando ao virar mais de uma vez.** Causa provável: abrir a 2ª câmera com a 1ª ainda aberta. Correção (libera a atual antes, tenta `exact`/`ideal`/livre, volta para a anterior se falhar, bloqueia toques repetidos) testada **só com câmera falsa**. Falta confirmar em celulares reais.
3. **App Android preso numa página com letras pretas** quando o site estava fora do ar/atualizando (WebView sem tratamento de erro; fundo escuro do app + página de erro do sistema). Correção: tela própria "sem conexão" com nova tentativa a cada 4 s (`MainActivity.java`). Compila (Java inteiro compilado contra o framework Android 15), **não testada em aparelho e não lançada** (APK 1.0.3 pendente). Causa raiz exata no aparelho do relato não foi vista.
4. **`confirm()`/`alert()` no Android:** substituídos por `askConfirm`/`askNotice` (testado em navegador). `onJsConfirm`/`onJsAlert` nativos adicionados como rede de segurança e **não testados em aparelho**.
5. **Usuário sem conseguir mandar link** num servidor: era a moderação automática ("bloquear links"). Liberação é por **cargo isento** ou, agora, por **sites liberados**. Se um admin disser que configurou e continua bloqueado, pedir nome do cargo e tela de Moderação automática (o mecanismo foi reproduzido e funciona).

## Limitações conhecidas (aceitas ou a tratar)
- **Render grátis dorme** e durante deploy/cold start responde 502 por até ~1 min: o site cai e a página de erro aparece (no Android já tem tela própria; no navegador não). Mitigação futura: plano pago ou ping de manutenção (custo/termos a avaliar).
- **Deploy a cada push** na branch de trabalho: não há site de teste separado (adiado por causa das 750 h).
- **Neon:** o app roda DDL no boot; não dá para usar role sem permissão de alterar o esquema sem antes separar migração.
- **Rate limit em memória** (uma instância). Se escalar para mais de uma, mover para Redis.
- **Mudo forçado por moderador** não é imposto no P2P (cliente adulterado pode ignorar); mover/desconectar funcionam.
- **Bloqueio:** mensagens do bloqueado em servidores comuns ficam recolhidas só no app; presença é escondida; o servidor não filtra a entrega.
- **Convite de servidor** é permanente (sem validade/limite) — roadmap P1.
- **Histórico do git** contém um nome de usuário real antigo (não é segredo). Reescrever é decisão do dono.
- **Mídia no mesmo domínio do app** (UPL-09 parcial); sem antivírus/CSAM (UPL-13/15).
- **DJ:** player do YouTube escondido (opacity 0) foge da recomendação do YouTube; risco de o YouTube limitar o embed. Plano B: voltar a mostrar o vídeo. Se ninguém ouve, o servidor avança a fila pela duração (precisa de `YOUTUBE_API_KEY`).
- **Formato do `user.id` enviado a bots mudou** (agora derivado por bot): bots antigos que guardavam o id interno precisam se adaptar.
- **Números de saúde das calls e estatísticas** ficam na memória até 1 h (saúde) ou 6 h (contadores) para não acordar o banco. Desligamento normal e deploy gravam antes; numa queda brusca do processo esse trecho se perde. Nada de mensagens, contas ou arquivos passa por aí.
- **Cota da Cloudflare (TURN + SFU) numa queda brusca:** protegida por uma reserva adiantada no banco (`server/src/cloudflareQuota.ts`): a conta erra para **mais** (até 0,4% do limite por queda, 2 GB no padrão; quedas repetidas somam), nunca para menos. Risco que sobra: (a) o que passou no último minuto e o aparelho ainda não informou (já era assim); (b) o primeiro uso de TURN antes de a reserva ser gravada, até ~15 s depois do primeiro informe (o SFU reserva antes de começar); (c) o banco fora **e** o processo morrer durante a mesma queda: perde o que passar da reserva; (d) quem desligou "Privacidade e dados" ou fecha o app de repente não informa o uso (já era assim). Por isso o limite padrão é metade da franquia grátis, e o painel da Cloudflare é a conta oficial.
- **Chamadas abandonadas:** o servidor só tira alguém se o aparelho confirmar que mostrou o aviso (na tela, ou som/notificação em segundo plano, com prazo de 10 min). Celular congelado, app antigo ou sons e notificações desligados com a janela atrás de outra: a pessoa **fica** na call. Conexão que cai e volta zera a contagem. O aviso só fecha quando o servidor confirma o "Continuar"; sem confirmação em 5 s, avisa e deixa tentar de novo (o servidor dá 5 s de folga no fim do prazo). Se o pedido demorar mais que isso, a pessoa sai e vê "Voltar para a call". O microfone aberto captando TV ou música conta como atividade. O registro é por conexão, numa instância só. Quem está sozinho não manda áudio a ninguém: o ganho é arrumação da lista, **não** economia do Neon.
- **Desligar "Chamadas abandonadas" com o banco fora:** pelo painel **não dá** (o login não pode ser conferido: responde 503 e o modo não muda). O caminho é `IDLE_CALL=off` no Render, que vence o painel e o que estiver gravado, em toda subida. Mudar variável reinicia o servidor, e a subida precisa do banco: com ele fora, o site só volta quando o banco voltar. Se só a gravação falhar, desliga na hora e avisa que um reinício traria o modo antigo.
- **Dois backups pedidos no mesmo segundo:** o segundo falha (o nome tem a hora em segundos); o anterior não é afetado. Já era assim.

## Testes: instabilidades conhecidas
- **Testes antigos que já falhavam antes de E1/E2:** `chat`, `social`, `dm-call`, `voice-features` e `desktop` cadastram contas sem aceitar os termos e com senha fraca; com o cadastro corrigido na hora de rodar, passam. `smoke` e `presence-ui` procuram botões que mudaram. `youtube` falha às vezes ("usa a posição local ao trocar"). Falta atualizar os arquivos.
- `smoke.mjs` e outros com vídeo falham sob **CPU ocupada** (rodar em paralelo). Rodar sequencial resolve.
- `security.mjs` já falhou uma vez em "mesmo código 2FA funcionou duas vezes" na virada da janela de 30 s do TOTP; passa na repetição.
- Limites reais atrapalham testes: recuperação de senha 6/15 min por conta; criar bot com limite por hora; mensagens 5 por 5 s por canal (use `sleep`).
- Testes de tela exigem `npm run build` antes (usam `client/dist`).
- `confirm()` nativo não existe mais: testes usam `autoConfirm` (`e2e/_ui.mjs`); `page.on('dialog')` só para detectar uso indevido.

## Tentativas anteriores que não funcionaram / foram descartadas
- Trocar a role do app no Neon por uma sem DDL → quebraria o boot (descartado; ver `docs/DECISIONS.md`).
- `confirm()` nativo para ações destrutivas → silencioso em Android/Electron/automação (substituído).
- Status 502 para falhas de bot → hospedagem troca por "Erro 502" genérico (usa 424).
- Prazo só de inatividade no cliente HTTP dos bots → bot que goteja 1 byte/s prendia a conexão (corrigido com prazo total de 3 s).
- Filtro de nome descartando letra desconhecida → deixava passar "Resenħa"/"Resenhα" (agora vira `?` e há mais homóglifos).
- Baixar SDK do Android no ambiente de desenvolvimento: `dl.google.com` é bloqueado aqui; só dá para compilar o Java contra o `android-all` do Maven Central (feito, sem R/BuildConfig reais).

## Pendências abertas
Ver `docs/ROADMAP.md` (P0 e P1) e `docs/HANDOFF.md` ("Aguardando o dono").

## Avatar & Presence 2.0 (branch `claude/avatar-presence-v2`, em revisão)
- Testado só no Chromium (Playwright). **Não validado** em Electron nem em aparelho Android real.
- `e2e/smoke.mjs`, `e2e/layout-novo.mjs`, `e2e/profile.mjs` e `e2e/mobile-audit.mjs` já falham na base `33405a5` (iguais com e sem esta branch).
- Selo de tela no avatar só aparece para quem está na mesma call e recebeu `screen:access` positivo; quem vê de fora (sidebar, lista) vê câmera/voz.
- Falha ao ler o status no banco ao conectar deixa a pessoa invisível (fail-closed) até ela escolher o status de novo.

## Correção de microfone/fone (branch `fix/audio-mute-2026-12-27`, preparada para produção)
- Corrige: fone pessoal não silencia mais o som da transmissão; o botão recupera microfone encerrado sem sair da call; atalho global segurado não alterna duas vezes; o diagnóstico passa a dizer se a captura local falhou (e por qual categoria de erro) em vez de "nada fora do normal".
- **Testado:** `e2e/voice-mute-regressions.mjs` (lógica real com peças simuladas), typecheck, build, `npm run test:security` e `security:scan`.
- **Não validado:** Windows real com dois computadores (mutar/desmutar em Turbo, desconectar o microfone, jogo aberto). A causa exata do chamado original **não está confirmada** (hipótese: captura do microfone não abriu).
- `e2e/voice-features.mjs` e `e2e/profile.mjs` falham antes do teste em si (registram sem `acceptTerms`/senha forte): defasados, não são regressão.

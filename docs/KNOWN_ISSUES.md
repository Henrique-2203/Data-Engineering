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

## Testes: instabilidades conhecidas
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

## Suporte conversacional (N3.1)
- Reabrir: no máximo 3 vezes por chamado e até 30 dias depois de encerrar; depois, só um chamado novo.
- Rascunhos ficam só na memória da aba (não sobrevivem a recarregar a página).
- A equipe só pode encerrar (não reabre pela pessoa); só a pessoa reabre. Notificação por push da resposta da equipe depende de a pessoa ter ligado as notificações (não validado em aparelho real).

## Central de operações (N3)
- Monitoramento de P0 **parcial**: só backups (48 h + ≥ 2 falhas) e banco ≥ 95%. Sem detector para segurança, saúde das transmissões (métricas diárias, sem janela curta) e queda do servidor (exige monitoramento externo): "0 críticos" nunca é afirmado.
- A conferência das fontes é sob demanda (≥ 15 s entre conferências); uma mudança numa entidade pelo fluxo real aparece na central na próxima abertura/atualização (o botão "Atualizar" força).
- O e-mail só vira ocorrência pelo limiar da N1 (3 falhas em 30 min); falhas isoladas ficam como "suspeita" na cobertura. A contagem de falhas de e-mail anteriores a um reinício do servidor não é recuperada (estado em memória).
- A lista de ocorrências em aberto é limitada a 200 e não pagina.

## Founder Center (N2)
- Críticos (P0) aparece como **indisponível**: não há detecção automática de incidentes críticos (N3). Só o laboratório gera P0 (evento de teste).
- Sem estado operacional por alerta (reconhecer/resolver) nem histórico de investigação (N3); o detalhe só leva à seção real do painel.
- "Resumo" nas preferências ainda não gera nenhum relatório (Resenha Daily, N6).
- Permissão revogada no meio do uso é detectada na próxima sincronização (o servidor já nega tudo na hora).
- Interface testada só em viewport emulado (Chromium); **não** em celular Android/iOS real nem WebView.

## Notification Engine (N1)
- ~~Push por conta, não por aparelho~~ **Resolvido na N4.1:** cada instalação tem identidade (`installId`), presença própria e estado de entrega; só o P3/P4 do aparelho em primeiro plano é poupado. Inscrições antigas (sem `installId`) continuam valendo e contam como "desconhecido" (nunca poupadas).
- A preferência "resumo" ainda não gera o resumo (N6). Eventos sem origem confiável ficaram pendentes (incidentes de segurança P0, saúde das transmissões como alerta ativo).
- O motor **não detecta a própria queda total**: isso exige monitoramento externo.
- Aceitação pelo provedor não é visualização: nenhum cliente envia ainda a confirmação (`client_confirmed`); `emitted` (Socket.IO) também não prova recebimento.
- Duplicidade inevitável se o servidor cair entre "provedor aceitou" e "resultado gravado": o cliente deduplica por `id` (§6.2 do doc do motor).
- A reconciliação (boot + ~1 h, janela de 48 h) não cobre `email_failing` nem `capacity_warning`; um aviso perdido pode atrasar até ~1 h.
- SQL padrão testado no PGlite; **não executado contra o Neon** nesta fase.
- **N4.1 (dispositivos):** só **Web Push** entrega de verdade. FCM existe apenas como **simulador de teste**; Electron e iOS não estão implementados (a tela diz isso). Nenhuma notificação nativa foi testada em aparelho real; Web Push com app fechado/celular bloqueado/economia de bateria também **não validado**. `client_confirmed` (recibo do aparelho) só existe no teste de instalação, não em todo aviso. Plataforma, nome e permissão são **informados pelo cliente** (diagnóstico, não autorização). Preparação da N4.2: `docs/FCM-N4-2.md`.
- **N4.2.1:** a causa do incidente do laboratório no Windows foi reproduzida como "arquivos do banco embutido removidos por fora"; QUEM removeu (limpeza de `%TEMP%`, antivírus, laboratório antigo) **não foi confirmado**. A recuperação de publicação vive na memória do servidor: se o processo cair, quem recupera é a reconciliação (até ~1 h, janela de 48 h). "Este aparelho" duplicado: causa exata não reproduzida (corrigido para exigir a mesma sessão). `@todos` não gera aviso no Android: **pendente da N5**.
- **N4.2 (FCM):** implementada; testes automáticos **simulados** e teste real relatado pelo dono (§ "Estado" de `docs/FCM-N4-2.md`); o APK não foi compilado neste ambiente (versões `google-services 4.6.0`/BoM `35.2.0` não verificadas com AGP 8.7.3; alternativa em `docs/FCM-N4-2.md` §7). Sem validação em aparelho: segundo plano, tela bloqueada, economia de bateria, app encerrado à força (FCM não entrega), aparelhos sem Google Play Services. Aviso já exibido ou em trânsito antes do logout não pode ser garantidamente cancelado. O bloqueio de recriação após revogação vale só para o FCM (Web Push como na N4.1). Iframes de terceiros enxergam a ponte nativa (no máximo limpam as notificações do aparelho).

# O que é grátis no Resenha (e o que não deve ser)

Documento de referência para decidir a loja. Baseado no código do repositório, na data desta revisão.
Não tem nome de pessoa, e-mail ou valor de apoiador: esses dados ficam só com a equipe.

## Regra de ouro

**Grátis = funções. Design e enfeite podem ser pagos. Custo de servidor nunca fica sem teto.**

- **Função** é o que faz o app funcionar: conversar, chamar, transmitir, convidar, moderar, avisar.
  Nenhuma função pode ficar atrás de pagamento.
- **Design** é como a pessoa se expressa: cor, banner, fundo, GIF, ícone. Pode ser vendido, desde que a versão grátis continue boa.
- **Custo** é o que cresce com o uso (banda, armazenamento, IA, cota de APIs de terceiros). Para isso, o
  correto é **limite grátis para todos**. Só depois disso faz sentido vender o excesso.

## 1. Grátis hoje (função) — manter grátis

| Área | O que é | Onde está no código |
|---|---|---|
| Conversa | Canais, mensagens, respostas, reações, fixadas, busca | `server/src/routes.ts`, `community.ts` |
| Amigos e DMs | Pedidos, mensagens privadas, bloqueio de pessoas | `social.ts`, `blocks.ts` |
| Calls | Voz e vídeo (até 10 pessoas por call) | `MAX_VOICE_PEERS` (`config.ts`) |
| Transmissão de tela | Turbo P2P, FPS, qualidade Auto/Original/720p/480p | `client/src/voice/` |
| Chat privado da call | Só quem está na call, não salvo | `realtime.ts` |
| Assistir juntos e música | YouTube sincronizado, Spotify no chat, DJ (só áudio) | `botDj.ts`, `ytDuration.ts` |
| Servidores | Até 20 por pessoa, 150 canais, 100 cargos, 50 cargos por servidor | `guilds.ts` |
| Explorar e convites | Servidores públicos, convites (com limite de tentativas) | `explore.ts`, `guilds.ts` |
| Bots de comando | `/dado`, `/moeda`, `/times`, `/8bola`, enquetes, lembretes, ajuda | `botGames.ts`, `bots.ts` |
| Segurança | 2FA, checagem de senha vazada, sair de todos os aparelhos, exportar dados | `security.ts`, `account.ts` |
| Notificações | Web push, avisos de evento | `push.ts`, `waitlist.ts` |
| Câmera do celular | QR Code, sem app de terceiro | `phoneCam.ts` |
| Suporte | Tickets e diagnóstico de call | `support.ts` |
| Perfil com **GIF na foto** | Foto animada (até 1,5 MB) | `profile.ts` (`MAX_AVATAR_BYTES`) |
| Emojis, figurinhas e sons do servidor | 200 emojis, 100 figurinhas, 100 sons por servidor | `expressions.ts` (`LIMITS`) |
| Design já liberado | Modo claro/escuro, cor de destaque, papéis de parede, banner de call com temas prontos e foto própria (PNG/JPG/WebP) | `profile.ts`, `shared/callBanners.ts` |
| Ícone e banner de servidor | Imagem estática (PNG/JPG/WebP) | `guilds.ts` |

## 2. Hoje bloqueado para todos (candidatos a loja)

Estes itens **já não são grátis hoje**: o servidor recusa. Ou seja, vender depois não tira nada de ninguém.

| Item | Como está hoje | Observação |
|---|---|---|
| **GIF no banner de perfil** | Recusado (415) | Candidato a item pago |
| **Banner animado (GIF) na call** | Recusado (415) | Candidato a item pago |
| **Banner de servidor animado** | Recusado (só PNG/JPG/WebP) | Candidato, mas cuidado com o custo (ver seção 4) |

Por que o GIF de banner é bloqueado: GIF animado pesa mais, e na call ele seria baixado por todos
os participantes o tempo todo. O bloqueio é técnico e de custo, não de regra de negócio. Por isso,
se virar item pago, a liberação precisa vir com um **limite de tamanho** e de **quadros**.

## 3. Pago hoje (ou só para quem apoia)

- **Selo "Apoiador Fundador" e anel de Fundador:** só para quem tem apoio confirmado pela equipe
  (`apoio.ts`). Não dá nenhuma função extra. Esse é o único "benefício" que existe hoje.
- **Bots e IA:** hoje restritos a contas liberadas (`app_settings 'beta'`). A IA dos bots está desligada por padrão (`BOTS_AI=1` liga).

## 4. Não deve ser grátis sem teto (custo cresce com o uso)

Esta é a parte que mais importa para o futuro. Cada item abaixo custa dinheiro quando cresce, e o
limite atual precisa continuar valendo para todos. Só o excesso pode virar pago.

| Recurso | Custo quando cresce | Teto atual | Sugestão |
|---|---|---|---|
| **Transmissão em 1080p60 via servidor de mídia (SFU) ou TURN** | Cada espectador consome ~2,7 GB por hora em 1080p60 (`docs/CAPACIDADE.md`). A franquia grátis da Cloudflare é de 1.000 GB por mês, somando TURN e SFU | Limite de segurança de 500 GB por mês; ao chegar, a relay pausa | **Não vender a qualidade** (viola a regra de função). Manter o teto mensal e a qualidade alta para todos até ele |
| **Mais de 10 pessoas na call** | O servidor de mídia repassa cada fluxo | 10 por call | Manter o teto. Aumentar só com medição |
| **Arquivos (cota por pessoa e por servidor)** | Armazenamento R2 acima de 10 GB grátis | 500 MB por pessoa, 2 GB por servidor, 25 MB por arquivo | Manter. Vender "mais espaço" é o que **menos** recomendo: a cota é a base do grátis |
| **Imagens servidas pelo nosso servidor** (avatar, banner, emojis) | Passam pelo Render, que cobra banda acima de 5 GB no plano grátis | Cache em memória (`files.ts`) | **Recomendado:** servir imagens públicas direto do R2, como já fazemos com arquivos. Assim a banda não passa pelo servidor. Isso é técnico e precisa ser testado antes |
| **IA dos bots** | Custo real por pedido (modelo pago) | US$ 3 por mês de teto, 20 pedidos por pessoa e 150 por servidor por dia (`ai.ts`) | Manter o teto. Pode virar pacote de uso extra, com a equipe decidindo o preço |
| **YouTube (busca e duração)** | Cota diária da API do Google | 10.000 unidades por dia | Monitorar; se estourar, o DJ pode pedir mais tarde |
| **E-mails** | Plano grátis do Brevo | 300 por dia | Monitorar cadastro e alertas |
| **Notificações push, mensagens, banco** | Banco cresce com o histórico | Banco de 0,5 GB no Neon grátis | Manter o limite de anexos e a retenção |

## 5. O que pode virar pago sem prejudicar o grátis

Itens de design e conveniência, que não mudam o que a pessoa consegue fazer:

1. **GIF no banner de perfil** (com limite de tamanho e de quadros).
2. **Banner animado na call** (mesmo limite; a versão estática continua grátis).
3. **Temas extras de banner e de fundo** (os temas atuais continuam grátis).
4. **Cores de nome e selos de perfil**, visíveis só no perfil.
5. **Variações de ícone do app**, que já existem como biblioteca.
6. **Pacote Fundador** (apoio por período, com selo, anel e temas extras).

## 6. O que **não** deve virar pago (nem limite escondido)

- Qualidade de transmissão, FPS e áudio (inclusive o teto de 510 kbps).
- Número de pessoas na call, de servidores ou de canais.
- Histórico de mensagens, busca e fixadas.
- Moderação, bloqueio, denúncia, suporte.
- Exportação de dados e segurança da conta (2FA, checagem de senha, sair de todos os aparelhos).
- Enfeite que já está liberado hoje (não tirar de quem já usa).

## 7. Ações sugeridas (para decidir)

1. **Mover imagens públicas para o R2 com link direto** (teste antes de mexer). É o maior ganho de custo sem tirar nada de ninguém.
2. **Documentar o teto de transmissão** no painel da equipe: quantos GB do mês já foram usados.
3. **Definir o que é "design extra"** antes de abrir a loja, para não criar uma função escondida como "design".
4. **Decidir o preço da IA extra** (se houver) com o custo real medido.
5. **Revisar os Termos e a página de Apoio** antes de vender qualquer coisa, com a ajuda do contador.

## Observação

Os limites citados vêm do código e de `docs/CAPACIDADE.md` nesta data. Se mudarem, este documento precisa ser atualizado junto com o código.

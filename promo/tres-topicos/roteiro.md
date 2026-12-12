# Roteiro: vídeo de 3 tópicos (grátis, Assistir juntos, senha)

Formato: barra de progresso no topo com os 3 tópicos. Cada tópico segue o mesmo ritmo do vídeo que bombou:
**pergunta → demonstração → resultado**. Duração total: cerca de 55 segundos.

Regras deste roteiro:
- Mostrar só capturas reais (tema escuro) ou gravação real. Sem "feito por IA".
- Contas de exemplo (`tel`, `bia`, `ana`). Nunca nome, foto ou senha real.
- Não dizer "grátis para sempre" nem "tudo grátis": só o que é verdade hoje (ver `docs/GRATIS-E-PAGO.md`).
- Não dizer que a conversa é criptografada de ponta a ponta. Só as chamadas são (DTLS-SRTP).

---

## 0:00 – 0:03 · Gancho

**Tela:** texto grande, fundo escuro: "3 coisas que o Resenha faz e você talvez não saiba."
**Narração:** "Três coisas que você talvez não saiba sobre o Resenha."
**Legenda:** palavra por palavra, com as palavras-chave em verde.

## 0:03 – 0:15 · Tópico 1: Grátis

**Barra de progresso:** `● Grátis` · `○ Assistir juntos` · `○ Sua senha`

**Tela:** tela de entrada do site, depois a lista de funções na tela de início:
chat, voz, vídeo, transmissão de tela, convites e servidores públicos. Cada função aparece com um
check verde ao ser falada.

**Narração:** "Primeiro: usar o Resenha é grátis. Chat, voz, vídeo, transmissão de tela e servidores
públicos. Sem anúncio e sem plano pago para liberar as funções."

**Tela de apoio (rápida, opcional):** o selo de apoio aparece só na última frase, como "e quem quer
apoiar pode fazer por Pix, sem obrigação".

> Cuidado: não mostrar a loja nem falar de itens pagos, porque ainda não existe.

## 0:15 – 0:32 · Tópico 2: Assistir juntos

**Barra de progresso:** `✓ Grátis` · `● Assistir juntos` · `○ Sua senha`

**Tela:** gravação real de uma call com 3 contas de exemplo. Uma pessoa cola o link do YouTube,
aparece o player, e todo mundo começa junto. Mostrar o botão de legendas e de fila.

**Narração:** "Segundo: assistir juntos. Você cola o link, todo mundo começa no mesmo momento e
ninguém precisa dar play de novo. Dá para montar uma fila e ouvir música também."

**Legenda na tela:** "todo mundo no mesmo momento" (em verde).

## 0:32 – 0:50 · Tópico 3: sua senha

**Barra de progresso:** `✓ Grátis` · `✓ Assistir juntos` · `● Sua senha`

**Tela:** cadastro com uma senha **comum de exemplo**, como `123456`. Aparece o aviso:
"Essa senha já apareceu em vazamentos de dados de outros sites. Escolha outra."

**Narração:** "Terceiro: a sua senha. Quando você cria ou entra na conta, o Resenha confere se a
senha já apareceu em vazamentos conhecidos de outros sites. Sua senha não sai do servidor: ele
consulta só um pedaço de um código numa lista pública. Se a senha já vazou, a gente avisa e pede outra."

**Legenda:** "Sua senha não sai do servidor" (em verde). Depois: "Troque também onde você já usou."

> Cuidado: não diga "protegemos você de todos os vazamentos". A checagem só acha senhas que já estão
> em listas públicas. E se a base estiver fora do ar, o login continua (não bloqueia).

## 0:50 – 0:55 · Final

**Tela:** logo do Resenha com o link.
**Narração:** "Grátis, sem anúncio. O link tá na bio."
**Legenda:** "O link tá na bio" (em verde).

---

## Textos de tela (resumo)

| Tópico | Texto na tela |
|---|---|
| Gancho | 3 coisas que o Resenha faz e você talvez não saiba |
| Grátis | Usar é grátis · Sem anúncio |
| Assistir juntos | Todo mundo no mesmo momento |
| Senha | Já apareceu em vazamentos · Sua senha não sai do servidor · Troque também onde usou |
| Final | Grátis, sem anúncio · O link tá na bio |

## Checklist antes de gravar

- [ ] Todas as telas são do tema escuro e do layout atual.
- [ ] A senha de exemplo é comum (`123456`), nunca uma senha real.
- [ ] Nenhum nome, foto ou e-mail real aparece na tela.
- [ ] Nada de "feito por IA", "servidor no Brasil" ou "criptografia de ponta a ponta" nos textos.
- [ ] A frase do tópico 3 bate com o que o código faz (ver `server/src/account.ts`).
- [ ] O tópico 1 não promete item pago nem "para sempre".
- [ ] Duração total entre 50 e 58 segundos.

## Próximo vídeo (sugestão)

Depois deste, um vídeo só sobre a senha, explicando com um desenho como a checagem funciona
(o que sai do servidor, o que fica, e o que a checagem não garante).

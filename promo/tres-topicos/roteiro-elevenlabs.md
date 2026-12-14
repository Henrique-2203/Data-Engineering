# Falas para o ElevenLabs: vídeo de 3 tópicos

Texto do vídeo `roteiro.md`, pronto para gerar. Cada bloco vai num arquivo de áudio separado.

## Configuração no ElevenLabs

- **Idioma:** Português (Brasil).
- **Modelo:** v3 (aceita as tags entre colchetes, como `[excited]`). Em modelos sem suporte, a tag pode ser lida em voz alta.
- **Voz:** **masculina**, jovem, de tom de conversa. Use **a mesma voz** em todos os blocos.
- **Estabilidade:** média. Baixa demais exagera as emoções; alta demais deixa a fala sem vida.
- **Velocidade:** normal. Se um bloco ficar apressado, gere de novo com estabilidade mais alta.

## Quem fala

| Quem | Voz | Gênero | Observação |
|---|---|---|---|
| Narrador (todo o vídeo) | ElevenLabs, português (Brasil) | **Masculina** | Recomendação para manter o padrão. A voz do vídeo anterior não está registrada nos arquivos; se quiser a mesma, use a mesma. |
| Você (opcional) | Sua voz, gravada | Não se aplica | Pode substituir o narrador no gancho e no final, como no vídeo anterior. |

Nenhum outro personagem fala. Tel, Bia e Ana aparecem só na tela.

## Como gerar

Gere **cada bloco separado** (são 6). Isso dá controle do tempo e permite refazer um trecho sem mexer no resto.
O ElevenLabs gera sem pausas entre frases, então coloque o silêncio na edição (0,3 a 0,5 s entre blocos).

---

## Bloco 1 · Gancho (0:00 – 0:03)

```
[curious] Três coisas que o Resenha faz... [pause] e você talvez não saiba.
```

*Leitura sem tags:* Três coisas que o Resenha faz e você talvez não saiba.

---

## Bloco 2 · Tópico 1, Grátis (0:03 – 0:15)

```
[confident] Primeiro: usar o Resenha é grátis. Chat, voz, vídeo, transmissão de tela e servidores públicos. [pause] Sem anúncio, e sem plano pago pra liberar as funções. [friendly] Quem quiser apoiar pode fazer por Pix, sem obrigação.
```

*Leitura sem tags:* Primeiro: usar o Resenha é grátis. Chat, voz, vídeo, transmissão de tela e servidores públicos. Sem anúncio, e sem plano pago pra liberar as funções. Quem quiser apoiar pode fazer por Pix, sem obrigação.

> A última frase fica para o fim do tópico 1 e pode ser cortada se a duração passar de 15 s.

---

## Bloco 3 · Tópico 2, Assistir juntos (0:15 – 0:32)

```
[excited] Segundo: assistir juntos! Você cola o link... e todo mundo começa no mesmo momento. [laughs] Ninguém precisa ficar dando play de novo. [sighs] Quem já passou dez minutos tentando sincronizar um vídeo com os amigos sabe como isso faz falta. Dá pra montar uma fila e ouvir música também.
```

*Leitura sem tags:* Segundo: assistir juntos! Você cola o link e todo mundo começa no mesmo momento. Ninguém precisa ficar dando play de novo. Quem já passou dez minutos tentando sincronizar um vídeo com os amigos sabe como isso faz falta. Dá pra montar uma fila e ouvir música também.

---

## Bloco 4 · Tópico 3, Sua senha (0:32 – 0:50)

```
[serious] Terceiro: a sua senha. [curious] Quando você cria ou entra na conta, o Resenha confere se a senha já apareceu em vazamentos conhecidos de outros sites. [pause] Sua senha não sai do servidor: ele consulta só um pedaço de um código, numa lista pública. [confident] Se ela já vazou, a gente avisa e pede outra. [whispers] E troca também onde você já usou.
```

*Leitura sem tags:* Terceiro: a sua senha. Quando você cria ou entra na conta, o Resenha confere se a senha já apareceu em vazamentos conhecidos de outros sites. Sua senha não sai do servidor: ele consulta só um pedaço de um código, numa lista pública. Se ela já vazou, a gente avisa e pede outra. E troca também onde você já usou.

> Não diga "protegemos você de todos os vazamentos". A checagem só acha senhas que já estão em listas públicas, e se a base estiver fora do ar, o login continua.

---

## Bloco 5 · Final (0:50 – 0:55)

```
[excited] Grátis, sem anúncio! [laughs] O link tá na bio.
```

*Leitura sem tags:* Grátis, sem anúncio! O link tá na bio.

---

## Tags usadas e como ajustar

| Tag | Onde | Efeito |
|---|---|---|
| `[curious]` | Gancho, tópico 3 | Dá a sensação de pergunta |
| `[confident]` | Tópico 1, tópico 3 | Fala firme, para afirmações |
| `[excited]` | Tópico 2, final | Energia alta |
| `[friendly]` | Tópico 1 | Tom leve, para o convite ao apoio |
| `[laughs]` | Tópico 2, final | Sorriso audível |
| `[sighs]` | Tópico 2 | Reação de "já passei por isso" |
| `[serious]` | Tópico 3 | Muda o tom para o assunto de segurança |
| `[whispers]` | Tópico 3 | Dá ênfase a um conselho |
| `[pause]` e `...` | Vários | Pausa curta, para o ritmo das telas |

Se alguma tag for lida em voz alta, tire ela do bloco e gere de novo. Teste um bloco antes de gerar tudo.

## Checagem antes de gerar

- [ ] Nenhum bloco fala de item pago ou diz "grátis para sempre".
- [ ] Nenhum bloco diz que a conversa é criptografada de ponta a ponta.
- [ ] Nenhum bloco diz "feito por IA", "servidor no Brasil" ou "protegemos de todos os vazamentos".
- [ ] A frase da senha bate com o código (`server/src/account.ts`).
- [ ] Duração total entre 50 e 58 s, com os silêncios entre os blocos.

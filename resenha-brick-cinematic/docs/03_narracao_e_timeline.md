# Narração e timeline

Arquivos centrais: `src/config/narration.json` (timestamps por frase) e `src/config/timeline.json` (cenas).

## Áudio recebido

`assets/audio/narration_original.mp3`: 42,031 s, MP3 mono 44,1 kHz 128 kb/s (ElevenLabs). Usado **sem alteração**: sem aceleração, corte ou nova voz.

## Método

O ambiente não tem modelo de reconhecimento de fala (hosts de modelos bloqueados). Os tempos foram **medidos no arquivo real** pela detecção de pausas do FFmpeg (`silencedetect`, −32 dB, 90 ms). As 33 pausas foram casadas, em ordem, com as 16 frases do roteiro. Todas as frases e sub-frases ("Trabalho, / faculdade, / responsabilidades.") têm pausas correspondentes, um forte indício de que a gravação segue o texto. **Confirmar de ouvido** é a primeira pendência.

| # | Início | Fim | Frase |
|---|---|---|---|
| p01 | 0,12 | 0,71 | Você lembra? |
| p02 | 1,45 | 4,07 | Quando a gente dizia que ia jogar só mais uma... |
| p03 | 5,13 | 7,96 | E, quando percebia, já estava amanhecendo. |
| p04 | 8,61 | 9,57 | As risadas. |
| p05 | 9,82 | 11,31 | As partidas impossíveis. |
| p06 | 11,58 | 14,02 | As conversas que não faziam o menor sentido. |
| p07 | 14,49 | 16,56 | Mas aí... a vida aconteceu. |
| p08 | 17,05 | 20,09 | Trabalho, faculdade, responsabilidades. |
| p09 | 20,47 | 24,80 | E aquele "amanhã a gente joga" foi ficando cada vez mais distante. |
| p10 | 25,39 | 28,37 | Mas talvez tudo o que faltava fosse uma mensagem. |
| p11 | 28,88 | 31,05 | "Ô, sumido... bora uma resenha?" |
| p12 | 31,46 | 33,49 | Porque algumas coisas nunca mudam. |
| p13 | 33,93 | 35,42 | O jogo é a desculpa. |
| p14 | 35,75 | 37,30 | A resenha é o motivo. |
| p15 | 37,70 | 38,71 | Resenha BR. |
| p16 | 38,97 | 41,88 | Sua tropa. Seu lugar. Suas histórias. |

## Timeline do filme (proposta)

Proposta: a voz entra em **1,0 s** de filme, para que a primeira peça caia em silêncio, como pede o storyboard. A assinatura fica ~5 s na tela depois da última palavra. **Duração: ~47,0 s.**

| Cena | Filme (s) | Frases | Observação |
|---|---|---|---|
| S01 A primeira peça | 0,0–6,0 | p01–p02 | Gancho de impacto em 0,4 s, antes da voz |
| S02 As melhores madrugadas | 6,0–15,3 | p03–p06 | |
| S03 A vida aconteceu | 15,3–26,1 | p07–p09 | A gravação real é mais longa que o storyboard (que previa até 22 s) |
| S04 Uma simples mensagem | 26,1–32,3 | p10–p11 | |
| S05 Reconstruindo a amizade | 32,3–36,6 | p12–p13 | Só ~4,3 s de narração. **Proposta:** a reconstrução das pontes começa já em "bora uma resenha?" (~30,9 s) e ganha ~6 s |
| S06 A resenha é o motivo | 36,6–47,0 | p14–p16 | Assinatura mantida até o fim |

Legendas: Inter Bold 58 px, texto `#E6E8EE`, palavras-chave em `#3DDC97` (só palavras de conexão; o trecho "trabalho, faculdade…" fica neutro), sombra suave, sem caixa. Ficam dentro da área segura do Reels (topo 220 px, base 420 px, direita 120 px).

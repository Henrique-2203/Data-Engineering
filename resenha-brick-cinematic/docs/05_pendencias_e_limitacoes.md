# Pendências e limitações (estado ao fim da Fase 03)

## O que preciso de você

1. **Logotipo oficial em vetor (SVG/PDF) e o nome escrito (wordmark), se houver.** Hoje uso uma reconstrução medida da captura de tela (99,88 % de concordância). Coloque o arquivo em `assets/brand/logo_official.png` (ou `.svg`): o código troca automaticamente. A versão final do filme deve usar o arquivo oficial.
2. **Capturas de tela reais do app** (canal de voz com participantes e indicador de fala; compartilhamento de tela; lista de canais). O site/app não é acessível deste ambiente. A tela de chamada nos monitores (`rbc/textures.py::resenha_call_ui`) é uma **representação provisória**: mostra apenas as funções que você listou (voz, compartilhamento de tela, comunidades, canais), com os tokens oficiais. Não reproduz a interface real e deve ser trocada antes da entrega.
3. **Confirmar de ouvido a narração.** Os tempos foram medidos no arquivo, mas sem transcrição automática (veja `docs/03_narracao_e_timeline.md`).
4. **Trilha musical e efeitos sonoros**: nenhum arquivo foi fornecido. A estrutura de três camadas (narração, trilha, efeitos) está prevista em `assets/audio/`. Na Fase 05, posso sintetizar efeitos originais (encaixes, quedas, notificação) a partir de geradores procedurais livres de direitos, se você aprovar. A trilha precisa ser original ou licenciada por você.
5. **Nomes dos personagens** (Léo, Tavinho, Rafa, Dudu, Biel) são provisórios.

## Decisões para aprovar

- **Offset da narração de 1,0 s** (abertura silenciosa com a peça caindo) e duração total de ~47 s.
- **S05 mais longa:** a reconstrução começa em "bora uma resenha?", porque a gravação real deixa só ~4,3 s para "Porque algumas coisas nunca mudam. O jogo é a desculpa."
- **Tons de pele variados** em vez do amarelo clássico de brinquedos de montar.
- **Cena 01 em "POV do monitor"**: o rosto do Léo iluminado pela tela, com o quarto e o vazio ao fundo. A mesa encostada na parede impede ver ao mesmo tempo o rosto e a tela num plano aberto. A tela aparece no plano de travessia (S02).

## Limitações técnicas

- **Tempo de render (crítico para a Fase 05).** Só CPU, 4 núcleos, sem GPU. Os frames finais levam minutos cada (ver `renders/concepts/render_log.txt`). O filme completo, de 1.410 quadros a 30 fps, levaria dezenas de horas neste ambiente. 60 fps dobraria esse tempo. Recomendo **30 fps**. Para o render final: (a) amostragem menor com denoise e cenas simplificadas fora de foco; ou (b) rodar os mesmos scripts num Blender com GPU (qualquer Blender ≥ 5.0: `blender -b --python blender/scenes/<cena>.py`); ou (c) dividir as cenas entre várias sessões.
- **Sem acesso ao site oficial** nem a modelos de reconhecimento de fala (rede do ambiente).
- **Personagens articulados por hierarquia rígida**, não por armature com deformação. É fiel a brinquedos reais, de partes rígidas, e ideal para o stop-motion. Dobras de tecido não existem, de propósito.
- Os frames conceituais são **stills compostos**: as poses e as peças voando foram posicionadas, não simuladas. A animação real (keyframes em 12 poses/s, câmera fluida) começa na Fase 04.
- Pequenas interpenetrações aceitas nesta fase: joelho/coxa em poses sentadas e antebraço/mesa em algumas poses de digitação. Serão revisadas no controle de qualidade da Fase 06.

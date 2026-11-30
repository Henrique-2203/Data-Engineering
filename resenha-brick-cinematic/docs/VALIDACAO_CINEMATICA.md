# Prévia cinematográfica da fase 05

A montagem tem 47 s a 30 fps e usa a locução original, com o mesmo deslocamento de 1 s.

| Tempo | Plano e ação |
| --- | --- |
| 00:06–00:09 | Léo para de digitar e olha para a janela. O céu e a luz do quarto passam gradualmente dos tons frios aos quentes. |
| 00:18–00:19 | Dudu trabalha no notebook em um escritório com colegas. |
| 00:19–00:21 | Biel assiste à aula em um auditório com fileiras elevadas e o professor no nível inferior. |
| 00:21–00:26 | O plano se aproxima da primeira ponte. As peças se soltam em sequência e perdem a emissão antes do plano geral. |
| 00:28–00:32 | Léo envia a mensagem no celular. A peça-envelope sai da tela e cruza o espaço até a ilha de Dudu. |
| 00:32–00:36 | O enquadramento começa junto à montagem da primeira ponte. Cada peça brilha no encaixe e o geral mostra o restante da reconstrução. |
| 00:39–00:47 | Assinatura com a URL resenhabr.com.br. |

## Validar no Windows com HIP

Com Blender 5.x, FFmpeg no PATH e os drivers AMD instalados, execute na pasta do projeto:

```powershell
.\tools\windows\RUN_FILM_DRAFT.bat -ValidateOnly
```

O teste exige HIP e renderiza 14 quadros, incluindo o início e o fim do amanhecer, etapas da quebra e reconstrução e o envio da mensagem. A pasta `renders/p05_validation_v3/comp` recebe os quadros com as legendas e a assinatura final. `PREVIA_LOG.txt` e `gpu_probe.json` ficam um nível acima.

Para avaliar o ritmo dos cortes, a continuidade do movimento e a sincronia da locução, execute o mesmo BAT sem argumentos em uma pasta curta como `C:\Resenha`. A prévia completa será gerada em `renders/p05draft_v3/PREVIA_COMPLETA.mp4`. Execute o mesmo comando novamente para retomar quadros que faltarem.

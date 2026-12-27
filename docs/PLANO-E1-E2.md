# Plano para publicar E1 e E2 (e voltar atrás)

Nada aqui foi executado. Cada passo precisa do ok do dono.

## Recomendação
Publicar **E1 junto com E2 travada em desligada**. O código da E2 fica no ar sem fazer nada, e assim só uma coisa muda de cada vez: a economia do
banco. (Publicar só a E1 também é possível, mas exigiria refazer e retestar a separação: a correção mexe nas duas.)

## Antes (dono)
1. Neon → projeto → uso: anotar as **CU-horas do mês** e o gasto dos **últimos 2 ou 3 dias**. Sem isso não há comparação.
2. Neon: conferir se há backup recente no Painel da equipe → Sistema.
3. Render → Environment: criar `IDLE_CALL` = `off`. Salvar já reinicia o servidor (na versão atual a variável não faz nada).
4. Escolher um horário sem gente em call.

## Publicar
Levar a branch de revisão para a de produção, sem force push. O Render publica sozinho. Não há mudança na estrutura do banco.

Logo depois (10 min): `/api/health` e `/api/ready` respondem ok; entrar, mandar mensagem, fazer uma call a dois; Painel → Saúde mostra
"Chamadas abandonadas: Desligada" e "Travada".

## Observar por 48 a 72 h
| O que olhar | Bom | Parar e avisar |
|---|---|---|
| CU-horas por dia no Neon | menor que antes; o plano grátis comporta ~3,3 por dia | igual ou maior que antes em dias de uso parecido |
| Gráfico do Neon de madrugada | períodos dormindo | acordado direto sem ninguém usando |
| `/api/ready` | ok | 503 por mais de alguns minutos |
| Registros do Render | sem reinício inesperado | reinícios repetidos, `[manutenção] … falhou` em sequência |
| Backup diário (Painel → Sistema) | um por dia | mais de 25 h sem backup |
| TURN no Painel × painel da Cloudflare | Painel igual ou um pouco maior | Painel bem menor que a Cloudflare |

Compare dias parecidos (fim de semana com fim de semana). Só aí dá para dizer quanto economizou de verdade.

## Depois, se estiver bom
1. Tirar `IDLE_CALL` do Render e escolher **Só observar** no painel, por 1 a 2 semanas.
2. Se quase ninguém "deu sinal de vida depois", testar **Ligada** com aparelhos reais (Windows, Android, iPhone com tela bloqueada).

## Voltar atrás
- **Só a E2:** painel → Desligada (na hora). Com o banco fora o painel não funciona: `IDLE_CALL=off` no Render.
- **Tudo:** Render → Events/Deploys → *Rollback* para a versão anterior (mais rápido), ou reverter os commits com `git revert` (sem force push).
  Atenção: o rollback do Render desliga o deploy automático; é preciso religar depois.
- **Ninguém perde conta, sessão, mensagem ou arquivo:** o formato do banco é o mesmo nos dois sentidos. O servidor reinicia (alguns segundos a
  ~1 min); as calls entre aparelhos continuam e o app reconecta.
- A versão antiga ignora a reserva da cota. O uso já gravado continua valendo.

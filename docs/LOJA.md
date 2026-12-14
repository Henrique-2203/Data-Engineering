# Loja e apoio do Resenha: ideias, objetivos e plano de pagamento

Documento de planejamento. **Nada disto está no ar.** Hoje existe só o apoio por Pix (ver seção 2).
Para quem vai ler: não há nome de pessoa, chave Pix ou valor de apoiador aqui. Isso fica só com a equipe.

---

## 1. Para que serve a loja

O Resenha é grátis, sem anúncios e sem vender dados. Os servidores (Render, banco, armazenamento,
TURN para chamadas) custam dinheiro todo mês, mesmo nos planos grátis, porque passam dos limites
quando o uso cresce. A loja existe para **pagar esses custos sem perder a promessa de grátis**.

Princípios que valem para qualquer item à venda:

1. **Nada que dê vantagem na call.** Qualidade de transmissão, limite de pessoas, banda, cotas de
   arquivo e moderação nunca ficam atrás de pagamento. Quem não paga usa o Resenha igual a quem paga.
2. **Vender enfeite, não poder.** Banners, temas, cores, ícones do app e selos são bem-vindos.
3. **Quem não compra não perde nada que já tinha.** Nenhuma função que existe hoje vira paga.
4. **Transparência.** A página pública mostra quanto foi arrecadado no mês e quanto custam os servidores.
   O total aparece sem nomes, como já acontece na barra de meta do apoio.
5. **Custo zero por padrão.** Serviço pago novo só entra com decisão explícita da equipe.

## 2. Estado atual (o que já existe no código)

- **Apoio por Pix manual** ("Apoie o Resenha"): valor livre, a partir de R$ 5, até uma data limite.
  A pessoa faz o Pix pelo QR Code com um código dela (RSN-XXXX), clica em "Já fiz o Pix" e a equipe
  confere no extrato do banco e confirma no painel.
- **Selo "Apoiador Fundador" e anéis de Fundador** para quem tem apoio confirmado. Não dão nenhuma função extra.
- **Barra de meta do mês** para todo mundo, com o total arrecadado (sem nomes).
- **Sem empresa de pagamento no meio.** O Pix cai direto numa chave aleatória configurada pela equipe.
  Isso evita expor CPF, telefone ou e-mail.
- **Sem cartão, sem webhook, sem assinatura.** Não existe nenhuma loja, carrinho ou pedido automático.

Esse modelo custa zero e não tem taxa, mas exige trabalho manual a cada apoio. Serve para um grupo
pequeno; para vender várias coisas por dia, não escala.

## 3. Ideias de itens para a loja

Todos são **cosméticos ou de conveniência**, nenhum muda a call.

| Item | Tipo | Observação |
|---|---|---|
| Banners de perfil e de call extras | Enfeite | Biblioteca de temas originais, sem marcas de terceiros |
| Temas de cor e papel de parede do chat | Enfeite | Já existem temas gratuitos; os pagos seriam mais variados |
| Variações de ícone do app | Enfeite | Já há uma biblioteca de ícones do logo |
| Selo ou cor de nome | Enfeite | Visível só no perfil; nunca some ou tira destaque de quem é gratuito |
| GIF no banner de perfil e banner animado na call | Enfeite (bloqueado hoje) | Já recusado para todos; precisa de limite de tamanho e quadros (ver `GRATIS-E-PAGO.md`) |
| Pacote "Fundador" anual | Assinatura de apoio | Reúne selo, anel e temas por um período; é apoio, não compra de função |
| Servidor com mais espaço de arquivo | **Não recomendado** | Cota grátis precisa continuar generosa; mexer nisso mistura o grátis com o pago |

Ideias que **não** entram: qualidade de transmissão paga, mais pessoas na call paga, anúncios,
venda de dados e "remover limite de mensagens".

**Importante:** o que já é grátis (foto com GIF, emojis e figurinhas com limite, temas e papéis de
parede) continua grátis. Veja o mapa completo em `docs/GRATIS-E-PAGO.md`.

## 4. Objetivos

**Curto prazo (até 3 meses depois de publicar):**
- Cobrir pelo menos o custo fixo mensal dos servidores só com apoios e itens cosméticos.
- Ter uma página pública simples com a meta do mês e o total arrecadado.
- Confirmar que pagamentos reais chegam, de forma conferida, sem nenhum erro de valor.

**Médio prazo (6 a 12 meses):**
- Pagamento automático (sem a equipe confirmar um a um).
- Pelo menos 3 itens cosméticos à venda.
- Sobra de caixa para uma reserva de 2 a 3 meses de custo.

**Métricas que a equipe acompanha** (todas já medidas ou fáceis de medir):
- custo mensal real (painel de capacidade);
- quantidade de apoiadores e valor médio;
- taxa de conversão de quem vê a página de apoio;
- pedidos pendentes, pagos, expirados e estornados.

> Os números de custo e meta ainda não foram definidos. Use o painel da equipe antes de fixar metas.

## 5. Formas de receber o pagamento

### Opção A: continuar com Pix manual (hoje)
- **Vantagem:** sem taxa de intermediário, sem cadastro de empresa, sem código de pagamento no servidor.
- **Desvantagem:** confirmação manual; não serve para venda automática de itens.
- **Quando usar:** enquanto o volume for baixo.

### Opção B: gateway de Pix com cobrança dinâmica (recomendada quando o volume crescer)
Um gateway gera um Pix **único por pedido** (com valor e prazo de expiração) e avisa o servidor
quando o dinheiro cai. Assim a liberação do item é automática.

- **Vantagem:** confirmação automática, pedido por item, estorno pelo painel, extrato organizado.
- **Desvantagem:** cobra taxa por transação; a maioria pede CNPJ ou MEI; o dinheiro passa pela empresa.
- **Como escolher:** compare a tabela atual de taxas, a exigência de CNPJ/MEI, a qualidade da
  documentação da API, se há sandbox (ambiente de teste) e se o webhook é assinado.
  *Não coloquei valores de taxa aqui porque mudam e não conferi a tabela de cada um agora.*

### Opção C: cartão e assinatura
Mais taxa e mais complexidade (recorrência, chargeback, nota fiscal). **Só depois** que a opção B
estiver estável e houver demanda real.

**Recomendação:** manter a Opção A enquanto o apoio for pequeno, planejar a Opção B agora, e
implementar quando o volume justificar. Cartão fica para o futuro.

## 6. Planejamento técnico da integração com gateway (Opção B)

### 6.1 Antes de codar (sem código)
1. **Definir quem recebe:** MEI ou CNPJ, conta bancária da pessoa ou do grupo.
2. **Consultar contador** sobre: apoio versus venda de produto, tributação, nota fiscal e
   reembolso. Isso muda o texto da loja e dos Termos. *Não é uma decisão técnica.*
3. **Escolher o gateway** pela comparação da seção 5.
4. **Criar conta de teste (sandbox)** no gateway escolhido. Nunca testar com dinheiro real.
5. **Guardar as chaves no Render** (variáveis de ambiente). Nunca no repositório, que é público.

### 6.2 Modelo de dados (novas tabelas)
- `store_items`: id, nome, preço em centavos, ativo, tipo (cosmético ou apoio), limite de estoque (opcional).
- `store_orders`: id, user_id, item_id, valor em centavos (copiado do preço no momento da compra),
  status (`pending`, `paid`, `expired`, `refunded`), id da cobrança no gateway, criado em, pago em.
- Liberação do item: tabela própria (`user_items`), criada só dentro da mesma transação que marca o pedido como pago.

Nenhum dado de cartão e nenhum CPF fica no nosso banco. Só o que o gateway devolve (id, status, valor).

### 6.3 Rotas (seguindo o padrão do projeto)
- `GET /store/items`: lista pública dos itens ativos (preço vem do servidor).
- `POST /store/orders`: exige login, valida o item com `zod`, aplica `limit()`, **calcula o preço no
  servidor** (nunca aceita valor do cliente), cria a cobrança Pix no gateway e devolve o QR e o código copia e cola.
- `GET /store/orders/:id`: só o dono do pedido vê (checagem no servidor, contra IDOR).
- `POST /webhooks/pix`: **sem login**, mas com:
  - validação da assinatura do gateway (recusa se não bater);
  - conferência de que o valor pago é igual ao valor do pedido;
  - **idempotência**: o mesmo aviso chegando duas vezes não libera o item duas vezes;
  - resposta rápida e registro do evento (sem dados pessoais).
- `POST /store/orders/:id/refund` (só equipe): estorno pelo painel, que também tira o item.
- Pedidos que passam do prazo viram `expired` por um timer, como já fazemos com os lembretes de eventos.

### 6.4 Telas
- Página "Loja" no app (por conta, com os itens) e na página pública.
- Tela de pagamento: QR Code, copia e cola, contagem regressiva e status ao vivo (pendente → pago).
- Painel da equipe: pedidos, conciliação com o gateway, estornos e total do mês.
- Texto claro de que é apoio ou compra, conforme a decisão do contador.

### 6.5 Testes obrigatórios (antes de qualquer push)
Seguindo as regras do projeto, cada item abaixo entra como teste que **falha sem a correção**:
- webhook sem assinatura válida é recusado;
- webhook com valor diferente do pedido é recusado;
- o mesmo webhook repetido não libera o item duas vezes;
- pedido de outra pessoa não é visto nem pago;
- preço enviado pelo cliente é ignorado;
- pedido expirado não libera nada;
- estorno tira o item;
- rota de compra exige login e tem limite de taxa;
- teste de ponta a ponta com o gateway em sandbox e com o banco de testes (PGlite).

Os testes de segurança entram em `npm run test:security` e no CI.

### 6.6 Privacidade e textos
- Atualizar **Termos de uso**, **Política de privacidade** e a página de segurança antes de abrir a loja.
- Dizer, com as palavras certas, que com gateway **o dinheiro passa pela empresa** (hoje o Pix cai direto na chave).
- Guardar só o mínimo: id do pedido, valor, status e data.
- Não afirmar nada sobre servidores no Brasil nem sobre criptografia que não esteja testada.

### 6.7 Ordem de entrega (um commit por etapa)
1. Tabelas e modelo de pedido, com testes.
2. Integração em sandbox: criar cobrança e ler status.
3. Webhook com assinatura, valor e idempotência, com os testes da seção 6.5.
4. Tela de pagamento e status ao vivo.
5. Liberação de itens e estorno.
6. Painel da equipe e conciliação.
7. Textos legais e página pública.
8. Teste em produção com valor mínimo, feito pelo dono, antes de divulgar.

## 7. Perguntas em aberto (a equipe decide)

1. Quem recebe: MEI, CNPJ ou conta de pessoa física? (muda tudo na seção 5 e 6.1)
2. Apoio é doação ou venda? A resposta do contador define o texto da loja.
3. Quais são os primeiros 3 itens? Sugestão: pacote Fundador anual, banner extra e tema extra.
4. Política de reembolso e de prazo do Pix.
5. Qual é o custo mensal real e qual a meta de cobertura?
6. Quando sai a Opção B? Sugestão: quando o apoio manual passar de algumas dezenas de pagamentos por mês.

## 8. Próximos passos (em ordem)

1. Decidir as perguntas da seção 7 (com o contador, se preciso).
2. Continuar com o apoio manual e acompanhar as métricas da seção 4.
3. Comparar gateways e abrir conta de teste.
4. Implementar a seção 6 em etapas, cada uma com seus testes.
5. Só então divulgar a loja.

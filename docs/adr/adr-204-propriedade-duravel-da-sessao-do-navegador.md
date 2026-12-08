# ADR-204 — A sessão do navegador pertence ao contexto durável

Status: aceita (2026-12-08, XUM-59) · Emenda a [ADR-190](adr-190-o-navegador-do-bot.md), a
[ADR-192](adr-192-tarefa-e-objetivo-thread-e-contexto-turno-e-execucao.md) e a
[ADR-202](adr-202-sessao-autoritativa-do-navegador.md).

## Contexto

O benchmark XUM-51 encontrou no T3 Code uma falha em que a aba pertence à sessão efêmera do provedor. Quando o turno
termina, a mensagem seguinte da mesma tarefa recebe outra sessão do provedor e perde o direito de usar ou fechar a aba.
Prender a propriedade ao turno teria a mesma falha no Nod.

O Nod já tem uma `BrowserSession` autoritativa por bot, mas o portão aceitava qualquer turno válido desse bot. Isso
preservava a aba entre turnos, porém não distinguia a tarefa ou conversa que abriu a sessão.

## Decisão

A identidade do dono é `workspace + tarefa/conversa + BrowserSession`:

- workspace é o tenant, conforme a ADR-201;
- quando há tarefa, o id durável dela é o recurso; sem tarefa, vale a conversa;
- o id do bot identifica a `BrowserSession` material;
- ids de turno, execução, harness e sessão do provedor são apenas metadados e nunca participam da propriedade.

O primeiro uso vincula a `BrowserSession`. Outro turno da mesma tarefa ou conversa continua nela, inclusive quando a
tarefa atravessa uma conversa técnica diferente, e cada uso renova um lease de 15 min (`LEASE_DONO_MS`). Outro
recurso recebe `sessao_de_outro_contexto` antes de qualquer chamada ao motor, sem trocar o turno do dono. Pausa, fim do
turno e queda do Chrome não liberam a propriedade; **Encerrar** ou apagar o perfil liberam na hora. Com o lease
vencido, o próximo contexto assume explicitamente: o dono muda e nasce uma geração nova, que invalida as refs antigas.
O lease evita que uma conversa abandonada prenda o navegador do bot para sempre.

O plano do turno passa a carregar `trabalhoId` quando existir. Isso não concede acesso: o portão continua conferindo
tenant, pessoa, bot, catálogo e turno, e então confere a identidade durável.

## Consequências

- uma troca de turno ou de provedor não cria aba órfã nem perde o owner;
- uma tarefa/conversa não toma a sessão de outra enquanto ela está em uso, e a troca depois do lease invalida as refs;
- o controle humano continua ligado ao bot e pode encerrar a sessão pela tela;
- múltiplas sessões simultâneas do mesmo bot continuam fora deste recorte; exigiriam inventário e UI próprios.

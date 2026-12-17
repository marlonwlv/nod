# ADR-204 — A sessão do navegador pertence ao contexto durável

Status: aceita (2026-12-08, XUM-59) · Emendada pela [ADR-210](adr-210-um-navegador-varias-conversas.md): o lease e a recusa a
outro contexto saíram; cada contexto ganha a sua aba no mesmo Chrome · Emenda a [ADR-190](adr-190-o-navegador-do-bot.md), a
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

A primeira chamada de navegador vincula a `BrowserSession`. Outro turno da mesma tarefa ou conversa continua nela,
inclusive quando a tarefa atravessa uma conversa técnica diferente, e cada uso renova um lease de 15 min
(`LEASE_DONO_MS`). Outro recurso recebe `sessao_de_outro_contexto` logo depois das conferências de tenant, catálogo e
turno, antes de decidir o lugar (que pode fechar o Chrome), de trocar o turno da vista ou de chamar o motor. Pausa, fim do
turno e queda do Chrome não liberam a propriedade; **Encerrar** ou apagar o perfil liberam na hora. Com o lease
vencido, o próximo contexto assume explicitamente: o dono muda e nasce uma geração nova, que invalida as refs antigas.
O lease evita que uma conversa abandonada prenda o navegador do bot para sempre.

Enquanto a sessão espera a pessoa — pedido ainda aberto (aprovação, login, ajuda), ela no controle ou gravando uma
tarefa — o lease não vence: nenhum turno renova o lease nesse meio tempo, e outro contexto herdaria o turno que a pessoa
retomaria. Respondido o pedido (ou devolvido o controle), o dono ganha um lease inteiro para a retomada — uma vez por
pedido ou devolução, para que tentativas de outro contexto não prendam a sessão para sempre.

A ação aprovada (`executarAprovado`) também passa pela propriedade, e mais estrita: roda só se a sessão é do contexto
que a pediu (ou está livre). Outro dono recusa mesmo com o lease dele vencido, porque um clique por pixel ou seletor
cairia na página de outra tarefa.

A tarefa sai do turno no banco, não só do plano. O turno da conversa promovido a tarefa no meio (ADR-187) segue com o
plano antigo; quando a conversa dona tem como último turno um turno que agora pertence à tarefa, a propriedade passa à
tarefa sem geração nova (é o mesmo trabalho na mesma aba). O id do último turno fica na sessão só como metadado para
esse reconhecimento e nunca entra na identidade.

O plano do turno passa a carregar `trabalhoId` quando existir. Isso não concede acesso: o portão continua conferindo
tenant, pessoa, bot, catálogo e turno, e então confere a identidade durável.

A propriedade é durável entre turnos, não entre processos: como o resto da `BrowserSession` (ADR-202), ela vive na
memória do servidor. Um reinício ou deploy perde o dono junto com a aba, o target e as refs, e a próxima chamada vincula
de novo, como depois de Encerrar. Persistir o dono só faria sentido junto com a aba, o que fica fora deste recorte.

## Consequências

- uma troca de turno ou de provedor não cria aba órfã nem perde o owner;
- uma tarefa/conversa não toma a sessão de outra enquanto ela está em uso, e a troca depois do lease invalida as refs;
- o controle humano continua ligado ao bot e pode encerrar a sessão pela tela; um pedido aberto e ainda sem resposta
  segura a sessão até ser respondido, vencer ou a pessoa usar Encerrar;
- múltiplas sessões simultâneas do mesmo bot continuam fora deste recorte; exigiriam inventário e UI próprios.

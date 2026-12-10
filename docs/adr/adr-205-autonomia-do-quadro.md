# ADR-205 — Autonomia do quadro: medir o que sai sem a pessoa antes de soltar

Status: proposta (2026-12-10, pedido do Marlon; desenho no Paper "nod · Workflows", páginas V11 e V12; plano em
[docs/planos/escada-de-autonomia.md](../planos/escada-de-autonomia.md)) · Usa a ADR-004 (trilha sem texto livre), a
ADR-140/142 (colunas e passagem), a ADR-162 (precisa de você) e a ADR-170 (flags remotas).

## Contexto

O quadro já tem etapas, responsáveis e travas, e as aprovações já têm modos e regras. Faltava a ligação entre os dois: o
quadro não sabia **quanto** do processo passa pela pessoa. Sem esse número não há como decidir, com dado, o que pode
andar sem ela. O plano completo (a escada de degraus por tipo de caso, os exemplos, a regra sugerida e o ensaio) tem
decisões de segurança e de retenção ainda abertas; a medição não depende de nenhuma delas.

O nome de trabalho era "Livro". O glossário já usa "livro do cartório" para a Trilha, então o nome na tela é
**Autonomia**, e o fechamento do período é o **balanço**.

## Decisão

1. **Fase 1 só mede e mostra.** Nada nesta ADR muda o que um bot pode fazer, pedir ou aprovar. A escada de degraus fica
   para uma ADR própria, depois das decisões abertas do plano.
2. **Um caso é uma tarefa que terminou depois de ter andado.** Entrou em Feito ou em Fechado vinda de uma coluna aberta
   e passou por alguma coluna em andamento. Tarefa criada pronta, ou fechada sem nunca ter começado, não é caso.
3. **O resultado sai do histórico, por código** (`src/domain/autonomia/caso.ts`, puro):
   - `sozinha`: chegou a Feito sem a pessoa tirar a tarefa de uma etapa em andamento, responder ou decidir;
   - `conferida`: chegou a Feito com a pessoa no caminho (tirou de uma etapa, a tarefa esperou por ela, ela decidiu um
     pedido ligado à tarefa);
   - `corrigida`: a pessoa devolveu a uma etapa anterior, cancelou, ou reabriu a tarefa depois de pronta (aí o caso que
     já estava contado muda de resultado);
   - `falhou`: foi fechada sem a pessoa (o bot, um freio, um laço).
   Pôr a tarefa para andar (de não iniciado para andamento) não conta como entrar no caminho.
4. **A escrita é na transação que move a tarefa** (`registrarHistoricoComTrilha`): uma linha em `autonomia_casos` e uma
   soma em `autonomia_periodos`. A leitura da faixa são duas linhas de período e uma página de casos: nenhuma tela
   agrega na leitura (a lição da saturação do banco em 2026-11). `autonomia_casos` não é particionada: tem no máximo uma
   linha por término de tarefa, a mesma ordem de grandeza de `quadro_tarefas`.
5. **O período é uma conta pura** sobre a cadência, o relógio e o fuso (`src/domain/autonomia/periodo.ts`): minutos,
   hora, dia, semana ou mês. Não há agendamento nem varredor por quadro. O padrão é toda semana, na sexta; a cadência
   fica em `quadros.cadencia` (jsonb).
6. **Só ids, enums e relógio** nas duas tabelas (ADR-004). O título da tarefa na lista vem de `quadro_tarefas` na
   leitura; a tarefa apagada aparece como "Tarefa apagada" e segue na conta.
7. **Flag remota `quadro.autonomia`**, desligada por padrão e avaliada para a dona do quadro. Desligada, nada é contado
   nem mostrado; desligar para de contar no pedido seguinte, sem deploy.
8. **Na tela**: a régua logo abaixo da barra do quadro (não é mais um item da pílula), o popover "Como funciona"
   enquanto está vazia, o painel lateral e a tela cheia. Quem participa de um quadro de outra pessoa vê a mesma conta.

## Consequências

- A conta começa no dia em que a flag liga para a pessoa: não há preenchimento retroativo.
- O sinal "respondeu" usa a resposta guardada na tarefa e a marca de espera no histórico; uma pergunta respondida numa
  volta anterior da mesma tarefa pode contar na volta seguinte. Aceito na fase 1; a fase de exemplos guarda o sinal por
  volta.
- Trocar a cadência (o menu da tela cheia no Paper) ainda não tem ação: entra pela ação `quadro.editar`, com caminho no
  chat (ADR-135), na próxima entrega.

## Gatilho de reversão

Se a contagem pesar na transação do quadro (p95 do lote subindo com a flag ligada) ou os números não baterem com uma
conferência manual de um quadro interno, a flag desliga e a escrita sai da transação para um consumidor de `events`.

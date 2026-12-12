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

## Emenda de 2026-12-10: a cadência muda pela tela e pelo chat

A decisão 8 deixou a troca da cadência para depois; ela entra agora, sem migração (a coluna `quadros.cadencia` é da 0204).

- **Um caminho só.** A cadência é um campo do `editar_quadro` (ação `quadro.editar`, ADR-135): a tela e o chat passam
  pelo mesmo lote, com Desfazer. O bot num turno de tarefa não a muda (é da dona, como a meta e o prazo).
- **A conta não zera.** Trocar a cadência muda os limites dos períodos; as linhas do período em curso e do anterior são
  refeitas na mesma transação, a partir dos casos gravados. O Desfazer devolve a cadência de antes e refaz de novo.
- **Sugestão por volume.** A leitura devolve a cadência que os últimos 30 dias sugerem (função pura, sem modelo); com
  menos de 5 casos não há sugestão.
- **Na tela.** O chip "Fecha…" da tela cheia abre o menu (Paper V12-e) e o "Personalizar o balanço" (V12-f e V12-g):
  intervalo de 5 minutos a 7 dias, hora do dia ou dia da semana, com a prévia de quando o próximo balanço fecha.
- **Fora.** "A cada N casos" (período por contagem, não por relógio) não entrou: pede outro modelo de período.


## Emenda de 2026-12-10 (2): ver o balanço de um período que já fechou

O chip do período na tela cheia passa a abrir "Ver o balanço de" (Paper V12-h): o período em curso e os cinco
anteriores, cada um com quantas tarefas terminaram e quantas saíram sem a pessoa.

- **Só leitura, sem rota nova.** A leitura que já existe aceita `?em=<instante>` (o período que contém aquele instante)
  e `?periodos=1` (a lista). Não é ação: nada muda.
- **O corte é o da cadência de agora.** Um período passado é contado direto dos casos, numa consulta só, e não das
  linhas de `autonomia_periodos` (que guardam os limites de quando o caso terminou). Trocar a cadência muda o corte dos
  períodos antigos sem perder nem duplicar caso.
- **A régua não muda.** O período passado vale só na tela cheia; a régua e o painel seguem no em curso, e sair da tela
  cheia volta a ele. A lista só é pedida quando o menu abre: o quadro aberto não paga por ela.

## Emenda de 2026-12-10 (3): o cartão "o balanço fechou"

Quando o período de um quadro fecha, a pessoa vê um cartão com a conta dele (Paper V12-c): o quadro, o período, quantas
tarefas saíram sem ela, a barra e "Abrir a Autonomia", que leva à tela cheia daquele período.

- **Derivado na leitura, sem varredor.** Nada "fecha" o período: a fila (`GET /sua-vez`, campo `balancos`) devolve, para
  cada quadro, a linha de `autonomia_periodos` que é exatamente o período anterior pela cadência de agora, se teve caso.
  Com a flag desligada não há consulta; ligada, é uma consulta a mais na fila e duas por cartão.
- **Tirar da tela é da pessoa.** O × e o "Abrir a Autonomia" marcam `autonomia_periodos.dispensado_em` (migração 0205,
  só adição). A ação é `autonomia.dispensar_balanco`, sem caminho no chat por ser estado da própria tela (como
  `preferencias.fechar_aviso`).
- **Onde aparece.** Em Sua vez e no topo de Tarefas (Abertas), que é onde a pessoa vê hoje o que espera por ela. Não
  conta como pedido: não entra no número da fila nem no selo.
- **Fora.** A mensagem do bot no chat ao fechar o período (pede um laço no servidor e é uma fala não pedida: fica para
  decisão) e a linha "para o próximo período" do desenho, que depende das regras sugeridas e dos degraus.

## Emenda de 2026-12-10 (4): o balanço que fecha a cada N tarefas

Processo de volume irregular não cabe em relógio: numa semana passam 3 tarefas, na outra 200. A cadência ganha um tipo
que não olha a hora, `{ tipo: "casos", n }` (de 5 a 1000): o balanço fecha quando a n-ésima tarefa do bloco termina
(Paper V12-g, estado "A cada · tarefas"; na tela é a terceira unidade do "A cada", ao lado de minutos e horas).

- **Derivado dos casos, sem linha de período.** Os blocos são contados desde o primeiro caso do quadro: com `total`
  casos, o bloco em curso tem `total % n` e cada bloco antes dele tem `n`. A leitura é uma contagem e uma página dos
  casos mais recentes (o resto mais um bloco; até cinco blocos na lista de períodos). `autonomia_periodos` não é
  escrita nesse modo, então não há contador para manter em dia quando um caso é corrigido.
- **Trocar não perde nada.** Ir para a contagem só grava a cadência. Voltar para o relógio refaz as linhas do período
  em curso e do anterior a partir dos casos, como em qualquer troca.
- **O nome do bloco é o intervalo dele.** Um bloco passado aparece pelo primeiro e pelo último caso ("29 nov – 5 dez";
  no mesmo dia, as horas). Dois casos no mesmo milissegundo na fronteira de dois blocos entram na contagem do bloco
  certo, mas a lista de tarefas do bloco pode trazer os dois; aceito, porque a conta é a que vale.
- **Fora.** O cartão "o balanço fechou" (emenda 3) não existe na contagem: ele parte de uma linha de período. A
  sugestão de cadência pelo volume também não, porque quem escolheu contar já respondeu a ela. Reabrir uma tarefa de
  um bloco fechado muda o resultado do caso, e a conta do bloco muda junto, na leitura seguinte.
- **Gatilho de reversão.** Se a leitura dos blocos pesar (quadro com n alto e a lista de períodos aberta), a contagem
  passa a gravar o fechamento de cada bloco numa linha, como o relógio faz.

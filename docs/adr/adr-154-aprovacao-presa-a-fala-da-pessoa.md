# ADR-154 — A aprovação presa à fala da pessoa

Status: aceita (2026-11-07, ADA-15) · Emenda a [ADR-047](adr-047-tarefa-delegada-carrega-o-pedido-da-pessoa.md)
(proveniência) e a [ADR-142](adr-142-passagem-por-coluna.md) (a passagem por fala da pessoa). Mantém a
[ADR-062](adr-062-aprovacoes-que-cumprem-o-que-prometem.md) (turno contaminado) para todo o resto.

## Contexto

Marlon escreveu "ADA-2 v2 aprovado" no chat com o Gil. O Gil leu o quadro (`gerir_quadro acoes: []`) e as três escritas
seguintes foram recusadas: o `responder` exige turno limpo, e ler um quadro real (quase sempre com alguma tarefa
importada do Linear, `deFora`) contamina o turno inteiro. A fala da pessoa, que estava ali, deixava de valer.

## Decisão

1. **A autorização fica presa à mensagem, não ao turno limpo.** Os passos `responder`, `mudar_tarefa` e `terminei` do
   `gerir_quadro` aceitam `pela_fala: true` (e `mensagem_id` opcional, para desambiguar). O servidor só os trata como da
   pessoa se achar a fala e ela passar nas seis condições:
   1. linha de `mensagens` com `autor_tipo = 'pessoa'`, `autor_id` = a pessoa do escopo, `sob_procuracao_de IS NULL`,
      `confianca = 'confiavel'`, `kind = 'texto'`, na conversa do turno;
   2. é a fala que abriu o turno (`turnos.mensagem_origem_id`) ou uma que entrou nele enquanto rodava (o turno
      absorvido, `absorvido_por = turno`, ADR-067/130);
   3. o turno é dela: conversa ou ligação, profundidade 0, sem procuração (`naConversa`). Rotina, tarefa, pedido de
      colega e retomada nunca têm fala;
   4. é posterior à pergunta do card (o último movimento que pôs a tarefa em Com você/Bloqueado);
   5. cita a tarefa: o código (`ADA-2`, sem caixa, com fronteira; `ADA-21` não casa `ADA-2`) ou o item do Linear. Sem
      citação, ou com duas falas que citam a tarefa e sem `mensagem_id`, recusa: o bot pergunta;
   6. responde uma vez: a tarefa precisa estar esperando e a fala ser posterior à pergunta; sob a trava do quadro, a
      segunda resposta (outro aparelho, retry) cai em "não está esperando resposta". E a fala vale um passo por
      tarefa: a que já está no `mensagem_id` do histórico da tarefa não autoriza outro passo nela, nem no mesmo turno
      nem num turno re-enfileirado com a mesma mensagem de origem (revisão do PR #696; "responder e seguir" é o
      `avancar` no mesmo passo).
2. **O passo com fala vale só para aquela tarefa.** Ele isenta as travas do bot sozinho (limite normal, se tomar,
   passagem a outro agente, `terminei` alheio), mas só muda status/resposta: título, descrição, pergunta, PR, responsável
   e excluir continuam recusados. Os outros passos do mesmo lote seguem o turno (sujo continua sujo).
3. **A resposta gravada é a fala literal.** O texto que o bot manda é ignorado; o card guarda
   `resposta_mensagem_id`, `resposta_conversa_id` e `resposta_agente_id` e mostra "Respondido no chat com <bot> · ver
   mensagem". O histórico da tarefa leva o `mensagem_id` do passo.
4. **`avancar`**: "aprovado" é responder e seguir. Com `avancar: true` a tarefa respondida vai à coluna seguinte à de
   volta da resposta, aplicando a passagem (ADR-142) a quem a coluna nomeia, sem reabrir o turno do responsável atual.
5. **Ler o quadro ou o Linear continua marcando o turno.** O quadro e o Linear trazem texto de outros (comentários,
   descrições importadas, falas de bots); desmarcar a leitura reabriria esse vetor em todos os pontos que dependem de
   turno limpo. A fala presa à mensagem atende "ler não anula a fala" sem afrouxar o resto.
6. **Qualquer bot da mesma dona**, em qualquer quadro dela. Bot de outro dono e o quadro de outra pessoa (a porta,
   NOD-443) não aceitam `pela_fala`.

## O que não vale (e por quê)

Página, e-mail ou arquivo dizendo "Marlon aprovou" (não é linha de `mensagens` da pessoa); comentário de card
(`quadro_comentarios`); outro bot repassando (turno de colega, profundidade > 0); `mensagem_id` de outra conversa ou de
outro turno; fala anterior à pergunta; rotina reaproveitando fala velha.

## Consequências

- O bot não vê ids de mensagem: `pela_fala: true` basta e o servidor procura entre as falas do turno a que cita a tarefa.
- O servidor não interpreta "aprovado"/"não aprovo": grava o literal; o Desfazer do lote cobre a leitura errada do bot.

## Gatilho de reversão

Um caso de aprovação aplicada sem a pessoa ter falado, ou bots usando `pela_fala` fora de aprovação/resposta.

## Emenda ADA-26 (2026-11-11): tarefa sem dono e recusas com caminho

Em 03/11 nenhum bot cancelou as ADA-17 a 20 (sem responsável) a pedido do Marlon: a recusa dizia "peça à pessoa na
conversa", e ela já estava pedindo.

1. **§2, tarefa sem dono.** Na tarefa sem responsável no começo do lote, o passo `mudar_tarefa` com `pela_fala` aceita
   também `agente` (qualquer bot do quadro, inclusive quem fala), e fica isento do "se tomar" só nela. Na tarefa com
   dono, o responsável continua fora da fala. Sem fala, nada muda.
2. **Recusa com caminho.** As recusas do limite e de pegar tarefa no `mudar_tarefa` e no `terminei` apontam o
   `pela_fala` (`CAMINHO_DA_FALA`) e não falam em turno limpo; as de passos sem `pela_fala` (colunas, quadro, criar ou
   trazer para si, excluir, devolver) apontam o quadro (`CAMINHO_SEM_FALA`). Toda recusa do `gerir_quadro` traz
   `para_pessoa`: uma frase sem regra interna, que só cita a tarefa do passo recusado pelo código (o título pode ter
   vindo de fora, ADR-047). Se a fala dela no turno já cita a tarefa, a frase não pede para citar de novo: aponta o quadro.
3. **Atividade.** Toda recusa do `gerir_quadro` grava uma linha na trilha (`negacao`, `alcance_insuficiente`,
   `regra:quadro_recusou`, só ids, ADR-004), que vira uma linha por dia em Bloqueios. Não passa pelo `registrarNegacao`:
   não interrompe o turno nem entra nas decisões de autorização (o motivo já fica fora delas, 0128). Sem migração.

Gatilho de reversão do item 1: um caso de atribuição indevida a partir de uma fala que citava a tarefa por acaso.

## Emenda NOD-516 (2026-12-02): o alvo pelo contexto da conversa

No print de 02/12 a Ada criou a ADA-338 e a ADA-339, listou as duas, e o Marlon disse "Quero que junte as duas tarefas
em uma só". Ela respondeu "preciso que você me peça citando os códigos". A fala exigia o código literal (§1), e as
recusas mandavam "pergunte a ela citando o código".

1. **Contexto da conversa.** A fala que não cita o código vale para a tarefa que está no contexto: as citadas (pelo
   código ou pelo item do Linear) nas últimas 8 falas da conversa, em até 6 h, só as da pessoa dona (sem procuração,
   confiáveis) e as do próprio bot (`contexto-da-conversa.ts`, `mensagens.falasRecentesDaConversa`). O foco é a última
   fala, antes da do turno, que cita tarefa. "Essa" (singular) com mais de uma no foco é ambígua: a recusa traz as opções
   (só códigos, ADR-047) e manda perguntar qual com `pedir_a_pessoa`. Tarefa fora do contexto: a recusa traz as candidatas.
   Revisão do PR #436: (a) a fala do turno tem de apontar tarefas sem citar ("essa", "dessa", "as duas", "a tarefa",
   "numa só"); "obrigado" ou "cancela a ADA-5" não autorizam outra tarefa da conversa; (b) o alvo pelo contexto é sempre
   do foco, nunca uma tarefa mais antiga da janela; (c) a fala do bot só entra se veio de um turno da pessoa, de primeira
   mão, sem conteúdo de fora além do próprio quadro, e fora de um turno de trabalho. O quadro lido no turno pode trazer
   descrição escrita de fora: sem (a) e (b), ela escolhia o alvo.
2. **Corte.** O contexto só vale no turno da conversa com a pessoa, de primeira mão, sem procuração, e sem conteúdo de
   fora além do próprio quadro dela (contaminação "nenhuma" ou "quadro"). Depois de ler uma página, um e-mail ou o
   quadro de outra pessoa ("outra"), só a fala que cita vale, como antes. Turno de colega, tarefa ou rotina: recusa.
3. **Juntar tarefas.** `juntar_tarefas {tarefa, juntar, pela_fala?}`: a que fica recebe título, descrição e comentários
   das outras no fim da descrição (texto que já estava no quadro, com a proveniência: o que era de fora deixa a que
   fica de fora); as outras vão para Cancelado com o motivo "juntada em X". Um lote, com Desfazer. Com `pela_fala`, a
   fala autoriza cada tarefa do passo.
4. **Trabalho da tarefa.** Repetir, cancelar e acordar num turno da pessoa que não é limpo valem se a fala dela pede a
   tarefa (citada, ou pelo contexto no corte do item 2). O recado não (revisão do PR #436): o texto é do bot e entra no
   trabalho como a fala da pessoa; num turno que leu algo, segue só no turno limpo, como antes.
5. **Excluir vira cartão.** No turno da pessoa, `mudar_tarefa {excluir: true}` (só passos de excluir na chamada) vira o
   card `tarefas_exclusao` (proposta + decisão, migração 0191) com a lista das tarefas: Excluir / Agora não. No
   automático/total o modo confirma na hora (`arriscada: true`) só no turno limpo, como o `quadro_exclusao`; num turno
   que leu algo (o quadro, uma página) é sempre o card (revisão do PR #436). Fora do turno dela, o limite normal recusa
   como antes.
6. **Recusas.** Nenhuma recusa manda a pessoa repetir citando o código: `CAMINHO_DA_FALA`, `ERROS_FALA.naoCita` e
   `fraseParaPessoa` dizem o que falta, perguntam qual (com opções) ou apontam o quadro.

Gatilho de reversão: um caso de passo aplicado na tarefa errada a partir do contexto (a pessoa falava de outra), ou de
conteúdo de fora que fez uma tarefa entrar no contexto sem a pessoa ver.

## Emenda XUM-33 (2026-12-02): aprovação coletiva por etapa

A fala confiável pode selecionar todas as tarefas de uma etapa nomeada, com exceções por código. O servidor resolve
contra o quadro padrão da conversa ou um quadro explicitamente nomeado, de nome único. Não usa a janela de menções,
texto de resposta do modelo, reply, descrições ou conteúdo externo. Só vale no turno da dona, sem procuração, com
contaminação no máximo do próprio quadro. Frase fora da gramática suportada, etapa ambígua, exceção desconhecida ou
seleção vazia recusam sem escrita; nunca caem na citação literal da tarefa excluída.

O agente envia um único lote `responder`, `pela_fala: true`, `avancar: false`, com o conjunto completo menos as
exceções. O servidor valida igualdade do conjunto antes de gravar. A aprovação guarda a fala e sua proveniência,
inclusive nas tarefas sem pergunta pendente, e mantém a etapa: não significa deploy nem Feito. Sem responsável,
apenas registra; com responsável, usa a retomada existente. Não altera rotas nem o registro de ações (ADR-135).

A foto é lida sob a trava existente do quadro. Qualquer atualização do quadro posterior à fala invalida a seleção
(inclusive saída, entrada, exclusão ou renomeação); pede-se uma nova fala após conferir. É conservador também com
edições sem mudança de etapa. A fala continua consumida por tarefa no histórico: retry não duplica respostas nem
retomadas. Nenhuma migração ou flag nova.

## Emenda XUM-41 (2026-12-03): a fala na tela da tarefa e a volta que continua o pedido

Na tela da tarefa, o Marlon pediu "aprovar xum 35,38 e 40" e o bot respondeu que dali o quadro não aceitava e pediu uma
frase pronta na conversa principal. O turno da tarefa nasce como retomada (ou delegação) com a procuração da própria
dona, e o §1.3 só aceitava conversa ou ligação de profundidade 0.

1. **§1.3, o turno que tem fala.** Além de `naConversa`, vale o turno do bot da própria dona, na conversa própria dele
   (nunca sala nem peer), sem procuração de outra pessoa, cuja fala de origem é texto dela pelas condições do §1.1: a
   que ela escreveu na tela da tarefa (`mensagem_origem_id` da retomada), a resposta dela à pergunta do bot
   (`resposta_a_pedido.turnoRetomadaId`), ou a do trecho de retomadas que o turno continua (`retoma_turno_id`, até o
   primeiro turno com mensagem de origem ou que não é retomada). A volta marcada (esperar_comando, me_chame_as, a cota, a
   queda) continua o pedido dela. Vale para tudo que pedia "turno em que ela falou" no `gerir_quadro` (colunas, labels,
   `pela_fala`, trabalho da tarefa), sempre com o corte de turno limpo de cada passo (ADR-062, a marca herdada).
2. **O trecho não atravessa outro bot.** A subida só passa por retomada do mesmo passe (profundidade igual): a
   continuação que soma um passe (a resposta de um colega, ADR-063, ou um gatilho de bot juntado) não herda a fala dela.
   Rotina, delegação de colega, procuração de quem participa e bot de outro dono seguem sem fala, como antes.
3. **Lista abreviada.** O código PREFIXO-NÚMERO vale sem o hífen (prefixo de 3 letras ou mais: "xum 35") e em lista
   ("xum 35,38 e 40", "XUM-35/38 & 40"); o §1.5 continua com fronteira.
4. **O card que o bot acabou de criar.** O card criado por este bot depois da fala do turno é alvo dela sem estar na
   conversa, no mesmo corte do contexto (§2 da emenda NOD-516) e só quando a fala aponta uma tarefa (§1(a) da emenda
   NOD-516: "põe ela em A fazer", "move essa"): depois de ler o quadro, a descrição de uma tarefa não escolhe criar e
   atribuir.
5. **Recusas.** Nenhuma recusa pede frase pronta ou manda a pessoa à conversa principal: dizem o bloqueio real.

Gatilho de reversão: um passo aplicado a partir de uma retomada cujo texto veio de outro bot ou de fora sem a pessoa ter
pedido aquilo, ou um card criado pelo bot sozinho que andou pela fala dela.

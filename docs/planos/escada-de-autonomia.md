# Escada de autonomia do quadro — plano técnico e de arquitetura

Data: 2026-12-10. Base: origin/main (7c652a09a). Status: **proposta**. A fase 1 (medir e mostrar) está na [ADR-205](../adr/adr-205-autonomia-do-quadro.md), com um
recorte mais simples do que a seção 5 descreve: o caso é a tarefa que terminou, classificada pelo histórico, sem ficha.
As demais fases seguem como proposta; as decisões de 2026-12-11 estão na seção 11 e na [ADR-206](../adr/adr-206-escada-de-autonomia.md). Desenho no Paper
"nod · Workflows", páginas V11 (escada), V12 (acesso), J2 e J3 (jornadas de demonstração).

Este plano não decide nada sozinho. Onde há escolha de produto, de segurança ou de custo, ela está na seção
"Decisões em aberto" com uma recomendação. O que vira regra ganha ADR antes do código.

## 1. O que estamos construindo

Hoje o quadro já tem etapas com responsável, instruções, travas e trabalhos (ADR-140, 142, 155, 163), e as aprovações
já têm modos, regras nomeadas e revisor (ADR-042, 059, 115, 166). O que falta é a ligação entre os dois: o quadro não
sabe **quanto** do processo passa pela pessoa, **por que** ela mexe no que o bot propõe, nem **quando** é seguro parar
de perguntar.

A proposta acrescenta quatro capacidades, nesta ordem de dependência:

1. **Medir.** Cada vez que uma tarefa passa pela etapa em que a pessoa confere, o sistema registra o que o bot propôs,
   o que saiu de fato e como a pessoa respondeu.
2. **Aprender com o ajuste.** Os casos em que a pessoa mexeu viram exemplos. Um padrão repetido vira uma regra
   sugerida.
3. **Provar antes de ligar.** A regra sugerida roda de novo sobre os exemplos guardados, sem efeito externo, e mostra
   o que melhora e o que muda.
4. **Soltar aos poucos.** Por tipo de caso, a etapa sobe de degrau só com uma sequência de acertos e por decisão da
   pessoa, e desce na hora quando ela corrige.

## 2. Nomes: revisão e recomendação

O nome "Livro" tem dois problemas. O glossário do produto já usa "livro do cartório" como analogia da **Trilha**
(o registro que não se apaga), então o mesmo objeto mental passaria a ter dois significados. E "Livro" não diz o que a
tela faz. "Caderno" repete a metáfora de papel e aumenta a confusão entre os dois.

| Nome de trabalho | Problema | Recomendação na tela | Nome no código |
|---|---|---|---|
| Livro | colide com a Trilha; não diz a função | **Autonomia** ("Autonomia · 21 de 40 saíram sem você") | `autonomia` |
| Fechamento do Livro | segue o nome de cima | **Balanço** do período ("Balanço da semana") | `balanco` |
| Caderno de casos | segunda metáfora de papel | **Exemplos** ("seu ajuste virou exemplo") | `exemplos` |
| Conserto | sugere defeito; o produto já fala em regra e sugestão (ADR-166) | **Regra sugerida** | `regra_sugerida` |
| Ensaio | bom: diz "roda sem valer" | **Ensaio** (manter) | `ensaio` |
| Estação / "Você revisa" | "revisor" já é o modelo que avalia ações (ADR-115) | **Você confere** (a coluna); o ponto é a **conferência** | `conferencia` |
| Assunto | vago; nas jornadas virou "tipo de cliente" e "tamanho" | **Tipo de caso** | `classe` |
| Passagem pela etapa | sem nome até aqui | **Caso** | uma linha de `conferencias` |
| Desfeita / Cancelada | muitos efeitos não se desfazem (nota emitida, e-mail enviado) | **Você corrigiu** | desfecho `contestada` |
| Rascunho / Pergunta sempre / Pergunta se incerta / Sozinha | "Sozinha" tem gênero; verbos desiguais | **Só rascunha / Sempre pergunta / Pergunta na dúvida / Faz sem você** | `degrau` 0 a 3 |
| "fica com você" | ok | **Sempre com você** | `trava` |
| Régua, pista | nomes internos de componente, não aparecem na tela | manter só no código | `faixa`, `pista` |

Os degraus têm correspondência direta com os níveis por ferramenta que já existem (ADR-166, item 4): "Sempre pergunta"
é o `sempre_pedir`, "Pergunta na dúvida" é o `revisor` e "Faz sem você" é o `sempre_permitir`. Só "Só rascunha" é
novo. Isso é um argumento para não criar um segundo vocabulário de permissão: a escada é a mesma ideia, aplicada a uma
etapa do quadro em vez de a uma ferramenta, e com um critério para mudar de nível.

"Escada" e "degrau" ficam: são claros e não colidem com nada.

## 3. O que já existe e é reaproveitado

| Necessidade | O que já existe | Como entra |
|---|---|---|
| Etapa com dono, instruções e saídas | `ColunaQuadro` (responsável, `instrucoes`, `proxima`/`volta`, `trava.soPessoa`) | a conferência é uma coluna da pessoa com um campo novo |
| Registro de efeito externo | `itens_aprovacao` + `decisoes` (ADR-042, claim 3) | todo caso que sai sem a pessoa continua tendo item, decidido por regra nomeada |
| "Aprovado por regra" | `DesfechoDecisao.decidida_por_regra` com regra e versão | regra nova `regra:degrau_da_etapa` |
| "Na dúvida, pergunta" | revisor no servidor (ADR-115) e regras em texto (ADR-166) | o degrau 2 usa o mesmo veredito libera/pede |
| "Devia ter perguntado" | contestação em `acoes_pelo_modo` | mesma frase e mesmo efeito para a amostra |
| Histórico auditável | `trilha` (só enums e ids, ADR-004) | subir, descer e travar degrau vão para a trilha |
| Aviso ao vivo | `events_outbox` + SSE | a faixa do quadro atualiza por evento |
| Execução sem efeito | `agentes.so_leitura` (ADR-166, item 5) | base do rascunho e do ensaio |
| Teto do time | `tetos_modo` | a escada nunca passa do teto |

O ponto que **não** existe, confirmado no código: o desfecho de uma decisão não separa "aprovada como estava" de
"aprovada com ajuste", e nada guarda a diferença entre o que o bot propôs e o que saiu. Sem isso não há escada. É a
primeira entrega.

## 4. A peça central: a ficha

Para comparar proposta e resultado em escala, a comparação precisa ser código, não um modelo lendo dois textos. Por
isso cada conferência declara uma **ficha**: a lista de campos que a pessoa confere naquela etapa (na emissão de nota:
tomador, valor, código de serviço; na proposta: quantidade, prazo, desconto). O bot entrega a ficha preenchida e,
quando há, o documento. A pessoa aprova ou muda campos.

Com a ficha, quatro coisas ficam determinísticas e baratas:

- **o ajuste** é a lista de campos que mudaram ("desconto: 12 → 15");
- **o tipo de caso** é um predicado sobre os campos ("quantidade > 50");
- **o padrão** é uma contagem ("desconto ajustado em 7 de 9");
- **a validação** antes de sair sozinho é uma checagem de faixa e de destino.

O documento livre continua existindo, mas entra só como anexo do caso: a comparação dele é por hash (igual ou
diferente) e, quando diferente, quem lê é a pessoa. Um avaliador por modelo para texto livre fica para depois e só com
calibragem contra a leitura humana.

Isso também responde ao teste "é trabalho de agente?": se um campo passa a ser sempre derivado de outro por uma regra
simples, ele deve virar **regra fixa executada pelo servidor**, e não mais uma frase no prompt.

## 5. Modelo de dados

Convenções do repositório aplicadas a todas as tabelas: identificador composto `(tenant_id, id)`, `owner_id` como
atributo, `nod_escopar_tabela` na migração, migração só aditiva, enums fechados com teste de conformidade, nada de
texto livre na trilha.

### 5.1 Configuração (pouca escrita)

**Conferência na coluna.** `ColunaQuadro` ganha um campo opcional `conferencia: { ficha: CampoDaFicha[], alvo: number,
amostra: number }`. Fica no JSON de `quadros.colunas`, como os outros campos da coluna, porque é lido junto com ela e
muda raramente. Coluna sem o campo se comporta como hoje.

**`classes_de_caso`** — os tipos de caso de uma conferência.
`quadro_id, coluna_id, nome, criterio (jsonb), ordem, trava, versao, ativo, origem (pessoa | sugerida)`.
O critério é um predicado fechado sobre os campos da ficha e as propriedades da tarefa, avaliado em domínio puro; a
primeira classe que casa, na ordem, vence, e há sempre uma classe "demais casos". Mudar o critério cria uma versão
nova e **zera a contagem**: a sequência de acertos só vale para a mesma população.

**`regras_de_etapa`** — as instruções versionadas de uma etapa, além do texto base da coluna.
`quadro_id, coluna_id, classe_id (nulo = todas), texto, versao, estado (rascunho | ensaiada | ligada | desligada),
origem (pessoa | sugerida), ensaio_id`. Teto de 20 por etapa, como as regras do revisor, para o prompt não crescer sem
limite. Só regra `ligada` vai para o turno.

**Cadência do balanço.** `quadros.cadencia (jsonb)`: `hora`, `dia`, `semana`, `mes`, `n_casos` ou `intervalo` em
minutos, mais o fuso. Nulo = semanal.

### 5.2 Fatos (muita escrita, só acrescenta)

**`conferencias`** — uma linha por caso. É a tabela que cresce.

| Coluna | Para quê |
|---|---|
| `quadro_id, coluna_id, tarefa_id, agente_id` | onde aconteceu |
| `sequencia` | a enésima vez que a tarefa entrou nesta etapa; `UNIQUE (tenant_id, tarefa_id, coluna_id, sequencia)` impede contar duas vezes numa retomada de turno |
| `classe_id, classe_versao` | o tipo de caso na hora |
| `degrau_na_hora, regras_versao` | sob que autonomia e que regras o bot trabalhou |
| `caminho` | `pessoa`, `sem_pessoa`, `amostra`, `rascunho` |
| `desfecho` | `como_estava`, `com_ajuste`, `recusada`, `contestada`, `falhou`, `expirou`, nulo enquanto aberta |
| `campos_ajustados (text[])` | nomes dos campos que mudaram, sem os valores |
| `proposta_hash, final_hash` | igualdade sem guardar conteúdo |
| `entrada_de_fora` | se o turno leu conteúdo não confiável |
| `decisao_id, turno_id, execucao_id` | ligações com o que já existe |
| `criado_em, decidido_em, contestada_em` | relógios |

Não tem texto livre. Fica particionada por mês em `criado_em`, com o mesmo mecanismo de partições que o boot já
prepara para `events`: os índices ficam limitados ao período, e a retenção de fatos antigos, se um dia existir, é
soltar partição. Índices: `(tenant_id, quadro_id, coluna_id, classe_id, decidido_em desc)` e um parcial para
`caminho = 'amostra' and desfecho is null`.

**`conferencia_conteudos`** — o conteúdo do caso, separado dos fatos.
`conferencia_id, entrada (jsonb), proposta (jsonb), final (jsonb), artefato_versao_id, expira_em`.
`entrada` é o que o bot tinha para trabalhar (descrição da tarefa, mensagens relevantes, linhas da planilha de
regras), necessário para repetir o caso num ensaio. Separar tem três efeitos: a tabela de fatos fica pequena e rápida,
a retenção do conteúdo é independente da contagem, e apagar um conteúdo a pedido não altera nenhum número. Corpo acima
de um teto (256 KB) vai como artefato, não na linha.

**`exemplos`** — os casos que entram no ensaio.
`quadro_id, coluna_id, classe_id, conferencia_id, papel (corrigido | bom), retirado_em, retirado_por`.
Todo caso `com_ajuste` ou `contestada` vira exemplo `corrigido`; dos `como_estava`, entra uma amostra limitada como
`bom`. Um exemplo vive enquanto o conteúdo dele vive.

### 5.3 Estado (uma linha por coisa, atualizada no lugar)

**`degraus`** — a escada. Uma linha por `(quadro, coluna, classe)`.
`degrau (0–3), seguidas, alvo, amostra, trava, regras_versao, pronto_para_subir, subiu_em, desceu_em`.
O histórico de quem subiu, desceu ou travou vai para a `trilha`, que é exatamente o registro de "quem decidiu e sob
que autoridade".

**`periodos_de_autonomia`** — o período aberto e os fechados de cada quadro.
`quadro_id, inicio, fim, fecha_em, fechado_em, totais (jsonb), por_classe (jsonb), mais_ajustado`.
`UNIQUE (tenant_id, quadro_id, inicio)`. A linha aberta é um contador que a escrita incrementa; ao fechar, ela congela
e vira o balanço.

### 5.4 Ensaio

**`ensaios`**: `regra_id, regra_versao, estado (fila | rodando | concluido | falhou | cancelado), totais, custo,
pedido_por`. **`ensaio_casos`**: `ensaio_id, exemplo_id, resultado (igual | corrigiu | mudou | erro), saida (jsonb),
turno_id`, com `UNIQUE (ensaio_id, exemplo_id)`.

## 6. Como o caso corre

1. A tarefa entra na coluna com conferência. O servidor abre a linha em `conferencias` com a próxima `sequencia`.
2. O turno do bot entrega a ficha. O servidor classifica o caso (domínio puro) e grava o conteúdo.
3. Uma função pura, `decidirConferencia`, escolhe o caminho a partir de: degrau, trava, validação da ficha, modo do
   bot, teto do time, só leitura, entrada de fora e o sorteio da amostra.
4. Conforme o caminho:
   - **Só rascunha**: nada sai. A proposta fica guardada e é comparada com o que a pessoa fizer.
   - **Sempre pergunta**: abre a decisão para a pessoa, como hoje.
   - **Pergunta na dúvida**: se a ficha passa na validação e o revisor libera, segue; senão, abre a decisão.
   - **Faz sem você**: segue, com item em `itens_aprovacao` decidido por `regra:degrau_da_etapa`.
5. Ao assentar, **na mesma transação**: grava o desfecho, atualiza a linha de `degraus` e incrementa o período aberto.

A ordem de precedência é fechada e vai para o ADR: credencial, bloqueio, só leitura e teto do time ganham de qualquer
degrau; a trava "Sempre com você" ganha do degrau; o degrau só **reduz** perguntas dentro do que o modo do bot já
permitiria. A escada nunca é um caminho para fazer mais do que o modo permite.

### Contagem

- `como_estava` soma um em `seguidas`. `com_ajuste` e `recusada` zeram. `contestada` zera e desce um degrau na hora.
- Com `seguidas >= alvo`, a linha marca `pronto_para_subir` e nasce **um** cartão para a pessoa. Subir é sempre
  decisão dela; nunca é automático.
- O critério é a sequência, não a média. Um bot que acerta 90% das vezes acerta 20 seguidas em cerca de 12% das
  tentativas; exigir a sequência é o que dá confiança de regularidade.
- A amostra do degrau 3 é escolhida por hash do id do caso, não por sorteio em tempo de execução: é reproduzível e
  testável. O caso amostrado não bloqueia; aparece para conferir depois.

## 7. Escala e desempenho

O banco de produção já passou por saturação de CPU, e a consulta mais pesada era justamente uma agregação sobre
execuções do quadro, refeita a cada leitura e a cada passada de varredor. O desenho parte dessa lição.

**Nenhuma tela agrega na leitura.** A faixa do quadro lê uma linha (o período aberto) e as poucas linhas de `degraus`
da etapa. O painel de Autonomia lê as mesmas linhas mais a lista paginada de casos por cursor. O custo da leitura não
cresce com o histórico.

**A escrita é de custo fixo.** Um caso são duas inserções e duas atualizações por chave, dentro da transação que já
existe para assentar. A trava de linha em `degraus` serializa só os casos da mesma classe, que é o que a contagem de
sequência exige.

**Nenhum varredor por quadro.** O período fecha de forma preguiçosa: a escrita que chega depois de `fecha_em` congela
a linha e abre a próxima. Um único varredor, por índice parcial em `fecha_em`, fecha os quadros que ficaram sem
movimento. Cadência por minuto ou por hora não cria um agendamento por quadro.

**Cadência curta não vira enxurrada de cartões.** O balanço só gera cartão quando há algo para decidir (regra
sugerida pronta, degrau pronto para subir). Sem isso, só atualiza a faixa. Há no máximo um cartão de balanço aberto
por quadro: o novo substitui o anterior.

**Conteúdo fora do caminho quente.** Os textos ficam em `conferencia_conteudos`; listagens e contagens nunca tocam
neles. A retenção apaga por `expira_em` em lotes pequenos.

**Ensaio com teto.** No máximo 50 exemplos por ensaio (todos os corrigidos recentes e uma amostra dos bons), com
limite de paralelismo, teto de custo, cancelamento e prioridade abaixo dos turnos da pessoa. É idempotente por
`(ensaio, exemplo)`: um ensaio interrompido retoma de onde parou.

**O padrão "o que mais pede ajuste"** é calculado uma vez, no fechamento do período, sobre os casos daquele período
(`campos_ajustados`), e fica gravado na linha do balanço.

**Faixa ao vivo.** A mudança sai pela caixa de saída e pelo SSE que já existem; a web não faz polling.

**Vários participantes.** Em quadro compartilhado, todos veem a Autonomia; só a dona do quadro sobe degrau, trava ou
liga regra. Isso é policy e trigger de colunas, no padrão das decisoras.

## 8. Segurança e privacidade

**Entrada de fora é o caso comum, não a exceção.** Nas duas jornadas de demonstração o insumo vem de fora: mensagem do
cliente, formulário do site. A regra atual diz que regra permanente da pessoa cai em turno com entrada não confiável
(ADR-042, claim 6). Aplicada sem cuidado, a escada nunca funcionaria nesses processos; ignorada, um texto de fora
poderia conduzir um envio. A saída proposta é que "Faz sem você" **não** libere o modelo a chamar ferramentas: libera
o **servidor** a executar a ação declarada da etapa com a ficha validada por código (destinatário igual ao contato da
tarefa, valores dentro da faixa, canal igual ao configurado). O que o texto de fora consegue influenciar fica restrito
aos campos da ficha, e esses passam pela validação. É a decisão de segurança mais importante do plano e precisa de ADR
próprio e de validação humana antes de qualquer código.

**Mudar autonomia é ato da pessoa.** Subir degrau, tirar trava, ligar regra e mudar amostra seguem a regra já
estabelecida (ADR-166, item 8): um bot não pode se dar alçada. No registro de ações, essas entram sem caminho de
execução pelo chat. O chat pode **abrir o cartão**; quem confirma é o clique. Os textos de exemplo no campo de
mensagem das telas do Paper ("deixa enviar, mas confere 1 em cada 5") precisam ser revistos à luz disso.

**Restaurar não devolve autonomia.** Excluir e restaurar um bot ou um quadro volta os degraus para "Sempre pergunta",
no mesmo princípio das concessões. Trocar o bot responsável da etapa também zera.

**Conteúdo dos exemplos.** `conferencia_conteudos` guarda conversa real com terceiros e pode conter dado pessoal. O
plano prevê prazo de expiração por linha, retirada manual de um exemplo, e a garantia de que apagar conteúdo não muda
contagem. O prazo padrão, a base legal e se precisa de cifragem por tenant são decisões que pedem validação jurídica;
até lá o plano assume o prazo mais curto que ainda permite ensaio (proposta: 90 dias).

**Repositório público.** Fixtures e testes usam fichas e nomes inventados; nenhum exemplo real entra no repositório.

## 9. Código: onde cada coisa mora

- `src/contracts/autonomia.ts`: tipos e enums (degrau, caminho, desfecho, cadência, DTOs da faixa e do painel).
- `src/domain/autonomia/`: `classificar.ts`, `decidir-conferencia.ts`, `contagem.ts`, `periodo.ts`, `ajuste.ts`
  (diferença entre fichas), `amostra.ts`. Tudo puro, testado por tabela.
- `src/repositories/`: `conferencias.repo.ts`, `degraus.repo.ts`, `periodos.repo.ts`, `exemplos.repo.ts`,
  `ensaios.repo.ts`.
- `src/use-cases/`: abrir e assentar conferência, subir e descer degrau, contestar, sugerir regra, rodar ensaio,
  fechar período.
- Ações no registro (`autonomia.*`), com `npm run paridade`; as que mudam alçada, sem caminho no chat.
- Web: a faixa e o painel como região React própria, só com tokens do design system.
- Testes: unidade no domínio; integração com Postgres real sob `withRollback`; conformidade (RLS, enums, paridade);
  concorrência para a contagem com dois casos assentando ao mesmo tempo e para o fechamento preguiçoso.
- Tudo atrás de uma flag remota, ligada por quadro.

## 10. Fases

Cada fase é entregável sozinha e só a seguinte depende dela. Nenhuma muda comportamento sem flag.

| Fase | Entrega | O que a pessoa ganha | Sai quando |
|---|---|---|---|
| 0 | ADRs (escada; execução pelo servidor com entrada de fora; conteúdo e retenção) e nomes fechados | nada na tela | as três decisões de base estão tomadas |
| 1 | Ficha, `conferencias`, períodos, faixa e painel só de leitura. Tudo em "Sempre pergunta" | vê quanto passa por ela e onde ajusta | os números batem com uma conferência manual de um quadro interno |
| 2 | Conteúdo, exemplos, diferença por campo, "mais ajustado", retenção | vê o que muda e por quê | retenção e retirada de exemplo testadas |
| 3 | `degraus`, cartão de subir, amostra, "você corrigiu", trilha | a primeira etapa que anda sem ela | um quadro interno roda duas semanas sem contestação não explicada |
| 4 | Ajustes sugeridos (seção 13): análise por balanço e proposta de ações, com ensaio quando cabe | a lista do que tiraria a próxima tarefa do caminho dela, com prova | o ensaio prevê o resultado real em pelo menos 4 de 5 ajustes ligados |
| 5 | Balanço por cadência, "Só rascunha", regra fixa por código | acompanhamento no ritmo do processo | cadências curtas sem aumento de carga no banco |

A fase 1 vale sozinha: dá a tela e, principalmente, dá os dados reais para escolher o alvo e a amostra em vez de
adivinhar.

## 11. Decisões em aberto

1. **Nomes.** Recomendação na seção 2 (Autonomia, Balanço, Exemplos, Regra sugerida, Você corrigiu).
2. **Execução pelo servidor no degrau "Faz sem você"** (seção 8). Recomendação: sim, com ficha validada; sem isso a
   escada não é segura em processo com entrada de fora. Pede validação.
3. **Onde o ensaio roda e quem paga.** Na máquina e na conta da pessoa, como os turnos, ou no servidor, como o
   revisor. Recomendação: mesma fila dos turnos, com prioridade baixa e teto de custo visível antes de rodar.
4. **Alvo e amostra padrão.** **Decidido em 2026-12-11:** 20 seguidas e 1 em 10.
5. **Retenção e proteção do conteúdo.** **Decidido em 2026-12-11:** 90 dias como ponto de partida do código; a
   retenção final ainda depende de validação jurídica.
6. **Quem define a ficha e os tipos de caso.** A pessoa, o bot propondo ao criar o quadro, ou os dois.
   Recomendação: o bot propõe no cartão de criação do quadro e a pessoa confirma.
7. **Chat.** Se uma fala da própria pessoa pode subir degrau (ADR-154 prende aprovação à fala) ou só o clique.
   Recomendação: só o clique, até haver motivo para abrir.
8. **Particionar `conferencias` desde o início.** Recomendação: sim, porque a chave de partição não se muda depois;
   confirmar contra a ADR-006.
9. **Fechamento do período.** **Decidido em 2026-12-11:** só o cartão (Sua vez e topo de Tarefas), sem mensagem do
   bot no chat.
10. **Ajustes sugeridos** (seção 13). **Decidido em 2026-12-11:** qualquer tipo de ajuste, sem lista fechada. Em
    aberto: unidade do ganho (tarefas por mês ou horas da pessoa); se tirar uma parada pode ligar antes das 20
    seguidas; por quanto tempo um ajuste dispensado não volta.
11. **Mais decisões de 2026-12-11:** a unidade do degrau é o tipo de caso, proposto pelo bot e confirmado pela
    pessoa (fecha a 6); o ensaio roda na fila dos turnos com teto de custo visível (fecha a 3; o teto pede validação
    financeira); o degrau "Sozinha" exige ficha validada no servidor (fecha a 2).

## 12. Riscos

- **A ficha vira burocracia.** Se definir campos for trabalhoso, ninguém cria conferência. Mitigação: o bot propõe a
  ficha a partir da primeira tarefa e ela começa com poucos campos.
- **Sequência longa demais em processo de pouco volume.** Vinte seguidas num processo de dez casos por mês leva dois
  meses. Mitigação: alvo por tipo de caso e o número visível na tela.
- **Ensaio não reproduz o mundo.** O site mudou, a planilha mudou. Mitigação: o ensaio usa a entrada guardada e diz na
  tela quantos casos não puderam ser repetidos; ele reduz risco, não garante.
- **Regras acumulam e se contradizem.** Mitigação: teto de 20, versão, e todo ensaio roda com o conjunto inteiro.
- **Confiança demais no número.** "Faz sem você" com amostra de 1 em 10 deixa nove sem olhar. Mitigação: trava por
  tipo de caso, descida imediata na correção e o balanço mostrando o que saiu sem conferência.

## 13. Ajustes sugeridos (acréscimo de 2026-12-11)

O plano tratava a sugestão como uma coisa só: a regra que nasce do ajuste repetido. Isso deixa de fora a maior parte
do que impede uma tarefa de sair sozinha. A pergunta certa é "por que esta tarefa passou pela pessoa?", e cada
resposta pede um ajuste diferente. Desenho no Paper: página **V13 · Ajustes sugeridos** (V13-a a lista na tela da
Autonomia, V13-b um ajuste que não é regra, com ensaio).

### 13.1 Qualquer tipo de ajuste (decidido em 2026-12-11)

Não há lista fechada de tipos. O que se pede é uma análise certeira do que precisa mudar para a próxima tarefa sair
sozinha, onde quer que a mudança esteja: instrução, rotina, quadro (colunas, paradas, tipos de caso), entrada do
pedido, acesso a um app, quem faz o quê, e o que mais existir no produto.

Para isso o ajuste não é um tipo, é uma **proposta de ações**: o diagnóstico (o motivo, as tarefas que o provam) mais
um lote das mesmas ações que o bot já executa pelo chat (o registro de ações da paridade tela × chat, ADR-135). Ligar
o ajuste aplica o lote, com a trilha e o Desfazer que cada ação já tem. Consequência: toda ação nova do produto passa
a poder ser sugerida sem código novo na Autonomia. O rótulo da linha na tela ("Instrução", "Rotina nova", "Quadro",
"Entrada do pedido"…) sai da frente a que a ação pertence.

Exemplos do desenho (V13-a), só para ilustrar:

| Onde mexe | O que a análise viu | O que ligar faz | Ensaio |
|---|---|---|---|
| Instrução | a pessoa faz o mesmo ajuste em várias tarefas | grava uma regra do bot (ADR-166) | refaz os exemplos com a regra |
| Quadro | a pessoa aprova como estava, seguidas vezes | tira a parada de revisão daquele tipo de caso | não precisa: a prova é a sequência |
| Entrada do pedido | o bot para e pergunta sempre a mesma coisa | acrescenta um campo à entrada | refaz os exemplos com o dado presente |
| Rotina nova | a pessoa faz à mão um passo repetido depois da tarefa | cria a rotina | mostra as tarefas em que teria rodado |

Limites: uma ação que hoje só a pessoa pode fazer (conectar um app, por exemplo) vira ajuste do tipo "você faz": o
bot explica e leva até a tela, não executa. E ação que apaga coisa não entra em ajuste.

### 13.2 De onde vem

Nada de coleta nova na fase 4: o resultado de cada caso (fase 1), a diferença por campo e o motivo do ajuste (fase 2),
a sequência por tipo de caso (fase 3) e as perguntas do bot à pessoa (`pedir_a_pessoa`, já no histórico). Um job por
período, não por tarefa, agrupa por motivo; só vira sugestão com 5 casos ou mais do mesmo motivo. O agrupamento por
motivo usa o modelo, então roda na mesma fila e com o mesmo teto de custo do ensaio (decisão 3).

### 13.3 Como aparece

- **Tela da Autonomia:** a seção "Para sair mais sem você", em ordem de ganho estimado. Cada linha tem o tipo, o que
  muda, a evidência ("7 de 9") e um botão só. Substitui a faixa única "o que mais pede seu ajuste".
- **Cartão "o balanço fechou":** a linha "para o próximo período" mostra o ajuste de maior ganho (era a linha que a
  emenda 3 da ADR-205 deixou de fora por depender disto).
- **Chat:** "o que falta para a Lia fazer mais sozinha?" devolve a mesma lista; ligar continua sendo clique (decisão 7).
- **Dispensar** tira da lista e guarda o motivo, para o mesmo ajuste não voltar a cada período.

### 13.4 Regras de segurança

Nada liga sozinho. Todo ajuste ligado tem Desfazer e entra na trilha. O ganho ("+6 por mês") é estimativa feita sobre
os exemplos guardados e a tela diz isso. "Parada que sobra" nunca passa por cima de um tipo de caso travado ("fica com
você"). "Acesso que falta" só propõe; quem conecta é a pessoa, pelo fluxo normal de apps. Os exemplos usados seguem a
retenção da decisão 5.

### 13.5 Modelo de dados (rascunho)

Uma tabela `autonomia_ajustes`: quadro, motivo (chave do agrupamento), evidência (ids dos casos), proposta
(o lote de ações, no formato do registro), ganho estimado, estado (`sugerido`, `ligado`, `dispensado`, `desfeito`), ensaio (id, quando houver).
Uma linha por motivo por quadro, atualizada no lugar; a trilha guarda as mudanças de estado.

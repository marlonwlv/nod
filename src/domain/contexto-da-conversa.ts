/**
 * NOD-516 (definido em 2026-12-02): o alvo do pedido da pessoa pelo contexto da conversa. Puro. A pessoa diz "junta as
 * duas em uma só" ou "cancela essa" logo depois de o bot criar ou citar as tarefas: ela não repete o código. O servidor
 * lê as últimas falas DESTA conversa (as da pessoa dona, sem procuração, e as do próprio bot — o que ela viu na tela) e
 * acha as tarefas citadas nelas pelo código. Conteúdo de fora (página, e-mail, outro bot, a descrição de uma tarefa)
 * nunca entra aqui: só o texto da conversa, que o repositório já filtrou.
 *
 * O contexto não troca a guarda da fala (ADR-154): a fala da pessoa no turno continua obrigatória. Ele só resolve QUAL
 * tarefa, quando a fala não cita o código: a tarefa tem de estar entre as citadas nas falas recentes. "Essa" (singular)
 * com várias tarefas na última fala é ambígua: o bot pergunta qual, com as opções, em vez de pedir o código.
 */

import { citaTarefa, escolherFala, type EscolhaDaFala, type Fala } from "./fala-da-pessoa.ts";

/** Uma fala recente da conversa: da pessoa ou deste bot (as de outros bots e as de sistema não entram). */
export type FalaDaConversa = { autor: "pessoa" | "bot"; texto: string; criadoEm: number };

/** O que identifica a tarefa na conversa: o código que a pessoa vê (ADA-12) e o item do Linear (NOD-7). */
export type TarefaCitavel = { id: string; codigo: string; linearId: string | null };

/** Quantas falas recentes contam, e até quão antigas (a conversa de agora, não a de ontem). */
export const JANELA_DO_CONTEXTO = { falas: 8, ms: 6 * 60 * 60 * 1000 } as const;

/** Quantas opções vão na pergunta "qual delas?". */
export const MAX_OPCOES_DO_CONTEXTO = 5;

/**
 * `tarefas`: as citadas na janela (a mais recente primeiro). `foco`: as da última fala que citou alguma tarefa (o "essa"
 * aponta para elas). `singular`: a fala mais recente da pessoa fala de uma tarefa só, sem dizer qual. `aponta`: a fala
 * mais recente da pessoa aponta tarefas sem citar ("essa", "as duas", "a tarefa", "numa só"); sem isso, o contexto não
 * vale (revisão do PR #436): "obrigado" ou "cancela a ADA-5" não autorizam outra tarefa da conversa, nem quando uma
 * descrição de tarefa lida no turno (contaminação "quadro") pede.
 */
export type ContextoDaConversa = { tarefas: readonly string[]; foco: readonly string[]; singular: boolean; aponta: boolean };

const citadasEm = (texto: string, tarefas: readonly TarefaCitavel[]): string[] =>
  tarefas.filter((t) => citaTarefa(texto, { codigo: t.codigo, linearId: t.linearId })).map((t) => t.id);

const normalizar = (texto: string) => ` ${texto.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")} `;
const CTA_RECOMENDACOES = "pode seguir com as recomendacoes";
const RECOMENDACAO_EXPLICITA = /[^a-z](recomendo|recomendamos|recomendacao|recomendacoes)[^a-z]/;

/**
 * XUM-47: a resposta curta que o próprio bot pediu confirma o lote descrito na fala imediatamente anterior. Ela não é
 * um apontador gramatical ("essas", "todas"), mas tem o mesmo efeito estritamente para aquela fala — nunca para uma
 * recomendação mais antiga da janela. A igualdade, em vez de um `includes`, impede texto adicional de ampliar o aceite.
 */
const confirmaRecomendacoes = (texto: string): boolean => normalizar(texto).trim() === CTA_RECOMENDACOES;
const ofereceLoteRecomendado = (texto: string): boolean => {
  const normalizado = normalizar(texto);
  return normalizado.includes(CTA_RECOMENDACOES) && RECOMENDACAO_EXPLICITA.test(normalizado);
};
// Com as contrações ("dessa", "nessa", "daquela", "delas"): "para o trabalho dessa" é singular.
const PLURAL = /[^a-z]([dn]?essas|[dn]?estas|[dn]?aquelas|[dn]?elas|as duas|as tres|os dois|ambas|todas|todos|[dn]?as tarefas|[dn]?os cards|as \d+|dois|duas|tres)[^a-z]/;
const SINGULAR = /[^a-z]([dn]?essa|[dn]?esta|[dn]?aquela|[dn]?ela|[dn]?esse|[dn]?este|[dn]?aquele|[dn]?isso|[dn]?isto|[dn]?a tarefa|[dn]?o card|[dn]?a ultima|[dn]?a primeira|[dn]?a segunda)[^a-z]/;
// Juntar é de várias: "junta numa só" aponta as tarefas da conversa sem demonstrativo.
const JUNTAR_NUMA = /[^a-z](n?uma so|em uma so)[^a-z]/;

/** A fala fala de várias tarefas: "as duas", "todas", "essas" ou "junta numa só". */
export function falaNoPlural(texto: string): boolean {
  const t = normalizar(texto);
  return PLURAL.test(t) || JUNTAR_NUMA.test(t);
}

/**
 * A fala pede uma tarefa só, sem dizer qual: "cancela essa", "move ela para QA", "exclui a tarefa". Plural ("as duas",
 * "todas", "essas") ou um número de tarefas não é singular. Sem demonstrativo, também não ("junta em uma só" não é).
 */
export function falaNoSingular(texto: string): boolean {
  const t = normalizar(texto);
  if (PLURAL.test(t)) return false;
  return SINGULAR.test(t);
}

/** A fala aponta tarefas sem citar o código: um demonstrativo ("essa", "as duas", "a tarefa") ou "numa só" (juntar). */
export function falaApontaTarefas(texto: string): boolean {
  const t = normalizar(texto);
  return PLURAL.test(t) || SINGULAR.test(t) || JUNTAR_NUMA.test(t);
}

/**
 * O contexto da conversa: das falas recentes (em ordem de criação), as tarefas citadas. `ate` = a fala mais recente da
 * pessoa no turno (as falas depois dela não contam) e o corte de tempo da janela vem dela.
 */
export function contextoDaConversa(falas: readonly FalaDaConversa[], tarefas: readonly TarefaCitavel[], ate: number): ContextoDaConversa {
  const janela = falas.filter((f) => f.criadoEm <= ate && f.criadoEm >= ate - JANELA_DO_CONTEXTO.ms).slice(-JANELA_DO_CONTEXTO.falas);
  const ordem: string[] = [];
  let foco: string[] = [];
  const ultimaDaPessoa = [...janela].reverse().find((f) => f.autor === "pessoa");
  const pediuConfirmacao = ultimaDaPessoa ? confirmaRecomendacoes(ultimaDaPessoa.texto) : false;
  const indiceDaPessoa = ultimaDaPessoa ? janela.lastIndexOf(ultimaDaPessoa) : -1;
  const falaImediatamenteAnterior = indiceDaPessoa > 0 ? janela[indiceDaPessoa - 1] : null;
  const confirmaLote = pediuConfirmacao && falaImediatamenteAnterior?.autor === "bot"
    && ofereceLoteRecomendado(falaImediatamenteAnterior.texto);
  for (const f of [...janela].reverse()) {
    const ids = citadasEm(f.texto, tarefas);
    // O foco vem de antes da fala do turno: "junta a ADA-12 com essa" aponta a citada antes (a ADA-12 vale pela citação).
    if (ids.length && !foco.length && f !== ultimaDaPessoa && !pediuConfirmacao) foco = ids;
    for (const id of ids) if (!ordem.includes(id)) ordem.push(id);
  }
  if (confirmaLote) foco = citadasEm(falaImediatamenteAnterior.texto, tarefas);
  const singular = ultimaDaPessoa ? falaNoSingular(ultimaDaPessoa.texto) && citadasEm(ultimaDaPessoa.texto, tarefas).length === 0 : false;
  const aponta = ultimaDaPessoa ? falaApontaTarefas(ultimaDaPessoa.texto) || confirmaLote : false;
  return { tarefas: ordem, foco, singular, aponta };
}

/** O que o contexto diz sobre um alvo: vale, ou o erro com as opções (os códigos) para o bot perguntar qual. */
export type AlvoPeloContexto = { ok: true } | { ok: false; erro: string; opcoes: readonly string[] };

const listar = (ids: readonly string[], codigos: ReadonlyMap<string, string>) =>
  ids.slice(0, MAX_OPCOES_DO_CONTEXTO).map((id) => codigos.get(id) ?? id);

/**
 * A tarefa que a fala não cita pelo código vale se está no contexto. Só o código entra no erro (o título pode ter vindo
 * de fora, ADR-047); o bot tem o título na própria conversa.
 */
export function alvoPeloContexto(tarefaId: string, ctx: ContextoDaConversa, codigos: ReadonlyMap<string, string>): AlvoPeloContexto {
  const pergunte = (opcoes: readonly string[]) => opcoes.length
    ? `pergunte a ela qual, com as opções (pedir_a_pessoa, uma opção por tarefa, com o código e o título): ${opcoes.join(", ")}`
    : "pergunte a ela qual tarefa, pelo título (pedir_a_pessoa); não peça o código";
  const codigo = codigos.get(tarefaId) ?? tarefaId;
  if (!ctx.tarefas.includes(tarefaId)) {
    const opcoes = listar(ctx.foco.length ? ctx.foco : ctx.tarefas, codigos);
    return { ok: false, opcoes, erro: `a fala da pessoa não cita ${codigo} e ${codigo} não está na conversa recente: ${pergunte(opcoes)}` };
  }
  // Revisão do PR #436: a fala tem de apontar tarefas ("essa", "as duas"); senão quem escolheu o alvo não foi ela.
  if (!ctx.aponta) {
    const opcoes = listar(ctx.foco.length ? ctx.foco : ctx.tarefas, codigos);
    return { ok: false, opcoes, erro: `a fala da pessoa não cita ${codigo} nem aponta uma tarefa da conversa ("essa", "as duas"): ${pergunte(opcoes)}` };
  }
  if (ctx.singular && ctx.foco.length > 1) {
    const opcoes = listar(ctx.foco, codigos);
    return { ok: false, opcoes, erro: `a pessoa falou de uma tarefa só e a última fala cita ${ctx.foco.length}: ${pergunte(opcoes)}` };
  }
  // Revisão do PR #436: "essa" e "as duas" apontam as da última fala que citou tarefas (o foco), não uma mais antiga da
  // janela: senão uma fala no plural autorizava qualquer tarefa citada nas últimas horas.
  if (!ctx.foco.includes(tarefaId)) {
    const opcoes = listar(ctx.foco.length ? [...ctx.foco, tarefaId] : [tarefaId], codigos);
    return { ok: false, opcoes, erro: `a pessoa apontou ${ctx.foco.map((id) => codigos.get(id) ?? id).join(", ") || "outra tarefa"}, a última citada na conversa, não ${codigo}: ${pergunte(opcoes)}` };
  }
  return { ok: true };
}

const UUID_DO_LINK = /nod-tarefa:[^\s:()\]]+:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;

/**
 * XUM-24: as tarefas que uma mensagem cita, pelo código (XUM-16), pelo item do Linear ou pelo link nod-tarefa:<bot>:<id>
 * (o texto inteiro, não o trecho de 120 letras do rótulo).
 */
export function tarefasDaMensagem(texto: string, tarefas: readonly TarefaCitavel[]): string[] {
  const dosLinks = new Set([...texto.matchAll(UUID_DO_LINK)].map((m) => m[1]!.toLowerCase()));
  return tarefas.filter((t) => dosLinks.has(t.id.toLowerCase()) || citaTarefa(texto, { codigo: t.codigo, linearId: t.linearId })).map((t) => t.id);
}

/**
 * XUM-24: a fala que responde a uma mensagem (o "Responder" da barra) aponta as tarefas daquela mensagem, com prioridade
 * sobre "a última citada na conversa". null = a fala não responde a nada, ou a mensagem citada não cita tarefa (aí vale o
 * contexto, como antes). Uma tarefa só na mensagem: é ela, com qualquer fala ("Aprovado", "pode mover", "cancela"). Várias:
 * a fala no plural ("as duas", "todas") vale para elas; senão, a pergunta "qual?" com as opções DA MENSAGEM citada.
 * A mensagem já vem filtrada do servidor (desta conversa, da pessoa ou deste bot num turno dela, sem nada de fora).
 */
export function alvoPelaResposta(tarefaId: string, fala: Fala, tarefas: readonly TarefaCitavel[], codigos: ReadonlyMap<string, string>): AlvoPeloContexto | null {
  if (!fala.respondeA) return null;
  const ids = tarefasDaMensagem(fala.respondeA.texto, tarefas);
  if (ids.length === 0) return null;
  const opcoes = listar(ids, codigos);
  const codigo = codigos.get(tarefaId) ?? tarefaId;
  if (!ids.includes(tarefaId)) {
    return { ok: false, opcoes, erro: ids.length === 1
      ? `a pessoa respondeu à mensagem que cita ${opcoes[0]}, não ${codigo}: o alvo é ${opcoes[0]}; mande o mesmo passo em ${opcoes[0]}, com pela_fala true, sem perguntar`
      : `a pessoa respondeu à mensagem que cita ${opcoes.join(", ")}, não ${codigo}: pergunte a ela qual, com essas opções (pedir_a_pessoa, uma opção por tarefa, com o código e o título)` };
  }
  if (ids.length > 1 && !falaNoPlural(fala.texto)) {
    return { ok: false, opcoes, erro: `a pessoa respondeu à mensagem que cita ${ids.length} tarefas (${opcoes.join(", ")}) e não disse qual: pergunte a ela qual, com essas opções (pedir_a_pessoa, uma opção por tarefa, com o código e o título)` };
  }
  return { ok: true };
}

/**
 * A fala do turno autoriza o passo nesta tarefa? Cita a tarefa, ou (com as falas da conversa) a tarefa está no contexto.
 * O mesmo corte do `pela_fala` do lote, para os caminhos fora dele (o trabalho da tarefa e o card de excluir).
 */
export function falaAutorizaTarefa(e: { falas: readonly Fala[]; alvo: TarefaCitavel; tarefas: readonly TarefaCitavel[]; falasDaConversa: readonly FalaDaConversa[] | null }): EscolhaDaFala {
  const ultima = e.falas.reduce((m, f) => Math.max(m, f.criadoEm), 0);
  const ctx = e.falasDaConversa && ultima ? contextoDaConversa(e.falasDaConversa, e.tarefas, ultima) : null;
  const codigos = new Map(e.tarefas.map((t) => [t.id, t.codigo]));
  return escolherFala({ falas: e.falas, citacoes: { codigo: e.alvo.codigo, linearId: e.alvo.linearId }, perguntaEm: null, peloContexto: ctx ? alvoPeloContexto(e.alvo.id, ctx, codigos) : null, pelaResposta: (f) => alvoPelaResposta(e.alvo.id, f, e.tarefas, codigos) });
}

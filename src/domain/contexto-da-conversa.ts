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
 * aponta para elas). `singular`: a fala mais recente da pessoa fala de uma tarefa só, sem dizer qual.
 */
export type ContextoDaConversa = { tarefas: readonly string[]; foco: readonly string[]; singular: boolean };

const citadasEm = (texto: string, tarefas: readonly TarefaCitavel[]): string[] =>
  tarefas.filter((t) => citaTarefa(texto, { codigo: t.codigo, linearId: t.linearId })).map((t) => t.id);

/**
 * A fala pede uma tarefa só, sem dizer qual: "cancela essa", "move ela para QA", "exclui a tarefa". Plural ("as duas",
 * "todas", "essas") ou um número de tarefas não é singular. Sem demonstrativo, também não ("junta em uma só" não é).
 */
export function falaNoSingular(texto: string): boolean {
  const t = ` ${texto.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")} `;
  const plural = /[^a-z](essas|estas|aquelas|elas|as duas|as tres|os dois|ambas|todas|todos|as tarefas|os cards|as \d+|dois|duas|tres)[^a-z]/;
  if (plural.test(t)) return false;
  return /[^a-z](essa|esta|aquela|ela|esse|este|aquele|isso|isto|a tarefa|o card|a ultima|a primeira|a segunda)[^a-z]/.test(t);
}

/**
 * O contexto da conversa: das falas recentes (em ordem de criação), as tarefas citadas. `ate` = a fala mais recente da
 * pessoa no turno (as falas depois dela não contam) e o corte de tempo da janela vem dela.
 */
export function contextoDaConversa(falas: readonly FalaDaConversa[], tarefas: readonly TarefaCitavel[], ate: number): ContextoDaConversa {
  const janela = falas.filter((f) => f.criadoEm <= ate && f.criadoEm >= ate - JANELA_DO_CONTEXTO.ms).slice(-JANELA_DO_CONTEXTO.falas);
  const ordem: string[] = [];
  let foco: string[] = [];
  for (const f of [...janela].reverse()) {
    const ids = citadasEm(f.texto, tarefas);
    if (ids.length && !foco.length) foco = ids;
    for (const id of ids) if (!ordem.includes(id)) ordem.push(id);
  }
  const ultimaDaPessoa = [...janela].reverse().find((f) => f.autor === "pessoa");
  const singular = ultimaDaPessoa ? falaNoSingular(ultimaDaPessoa.texto) && citadasEm(ultimaDaPessoa.texto, tarefas).length === 0 : false;
  return { tarefas: ordem, foco, singular };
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
  if (ctx.singular && ctx.foco.length > 1) {
    const opcoes = listar(ctx.foco, codigos);
    return { ok: false, opcoes, erro: `a pessoa falou de uma tarefa só e a última fala cita ${ctx.foco.length}: ${pergunte(opcoes)}` };
  }
  if (ctx.singular && ctx.foco.length === 1 && ctx.foco[0] !== tarefaId) {
    const opcoes = listar([ctx.foco[0]!, tarefaId], codigos);
    return { ok: false, opcoes, erro: `a pessoa falou de uma tarefa só e a última citada é ${codigos.get(ctx.foco[0]!) ?? ctx.foco[0]}, não ${codigo}: ${pergunte(opcoes)}` };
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
  return escolherFala({ falas: e.falas, citacoes: { codigo: e.alvo.codigo, linearId: e.alvo.linearId }, perguntaEm: null, peloContexto: ctx ? alvoPeloContexto(e.alvo.id, ctx, codigos) : null });
}

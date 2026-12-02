import type { Proposta } from "../../src/contracts/conversa.ts";
import type { PayloadPropostaQuadroExclusao, PayloadPropostaTarefasExclusao } from "../../src/contracts/quadro-exclusao.ts";
import { cardProposta } from "../lib/card-proposta.ts";
import { botao, esc } from "../lib/render.ts";

/**
 * NOD-430 (decisão da Ada): o único card do quadro pela conversa. Sutil: o que sai, o que fica, "Não dá para desfazer" e
 * "Excluir" (só o verbo em vermelho, o destrutivo do card-proposta) e "Agora não" em texto.
 * `aberto` = a proposta pendente com a decisão de mesmo id aberta (quem chama confere).
 */
export function renderCardQuadroExclusao(p: Pick<Proposta, "id" | "estado">, c: PayloadPropostaQuadroExclusao, aberto: boolean): string {
  const sai = [`${c.tarefas} ${c.tarefas === 1 ? "card" : "cards"}`, `${c.colunas} ${c.colunas === 1 ? "coluna" : "colunas"}`, ...(c.temMeta ? ["a meta"] : []), "o histórico"];
  const lista = `${sai.slice(0, -1).join(", ")} e ${sai.at(-1)}`;
  const linhas = [esc(`Sai: ${lista}`), esc(`Fica: a conversa e a memória de ${c.anfitriaoNome}`)];
  if (aberto) linhas.push("Não dá para desfazer.");
  const desfecho = p.estado === "confirmada" ? `<p class="cp-rodape">Quadro excluído. ${esc(c.anfitriaoNome)} voltou a ser um agente comum.</p>`
    : p.estado === "recusada" ? '<p class="cp-rodape">Quadro mantido.</p>' : "";
  return cardProposta({
    id: p.id,
    classe: "card-quadro-exclusao",
    // ADA-14: com N quadros, o título diz qual (o mesmo texto de tituloDaExclusaoDoQuadro, no domínio).
    titulo: c.quadroNome ? `Excluir o quadro "${c.quadroNome}" de ${c.anfitriaoNome}` : `Excluir o quadro de ${c.anfitriaoNome}`,
    linhas,
    acoes: aberto ? `${botao("decidir-proposta", "Excluir", { classe: "cp-sim cp-perigo", id: p.id })}${botao("recusar-decisao", "Agora não", { classe: "cp-nao", id: p.id })}` : "",
    rodape: desfecho,
  });
}

/**
 * NOD-516: o card de excluir tarefas pela conversa, no mesmo molde sutil: a lista do que sai (código e título, até 8),
 * "Não dá para desfazer", "Excluir" e "Agora não". Um clique.
 */
export function renderCardTarefasExclusao(p: Pick<Proposta, "id" | "estado">, c: PayloadPropostaTarefasExclusao, aberto: boolean): string {
  const n = c.tarefas.length;
  const linhas = c.tarefas.slice(0, 8).map((t) => esc(`${t.codigo} · ${t.titulo}`));
  if (n > 8) linhas.push(esc(`e mais ${n - 8}`));
  if (aberto) linhas.push("Não dá para desfazer.");
  const desfecho = p.estado === "confirmada" ? `<p class="cp-rodape">${n === 1 ? "Tarefa excluída." : `${n} tarefas excluídas.`}</p>`
    : p.estado === "recusada" ? `<p class="cp-rodape">${n === 1 ? "Tarefa mantida." : "Tarefas mantidas."}</p>` : "";
  const cods = c.tarefas.map((t) => t.codigo);
  const titulo = n === 1 ? `Excluir ${cods[0]}` : n <= 3 ? `Excluir ${cods.slice(0, -1).join(", ")} e ${cods.at(-1)}` : `Excluir ${n} tarefas`;
  return cardProposta({
    id: p.id,
    classe: "card-quadro-exclusao",
    titulo,
    linhas,
    acoes: aberto ? `${botao("decidir-proposta", "Excluir", { classe: "cp-sim cp-perigo", id: p.id })}${botao("recusar-decisao", "Agora não", { classe: "cp-nao", id: p.id })}` : "",
    rodape: desfecho,
  });
}

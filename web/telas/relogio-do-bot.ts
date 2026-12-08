import type { RelogioNoBot } from "../../src/contracts/cota.ts";
import type { TrabalhoDto } from "../../src/contracts/trabalho.ts";
import type { Estado } from "../estado/reducer.ts";
import { esc } from "../lib/render.ts";
import type { Mensagem } from "../../src/contracts/mensagem.ts";
import { ICONE_TROCA } from "../lib/recomeco.ts";
import { ateQuando, esperaDoProvedorDe, ICONE_RELOGIO, quandoVolta, seloDaEsperaDoProvedor } from "../lib/trabalhos.ts";

/**
 * XUM-79 (07/12, pedido do Marlon, opções 2 e 3; desenho do Gil no Paper "nod x Grok Bot", p-16-1): o aviso da cota mora
 * onde a espera está.
 * - A linha da tarefa (Tarefas e o topo da tarefa aberta): "Seguir com Claude desta vez" (só esta tarefa, uma vez; o bot
 *   segue fixo) e "Pôr Dante no Automático" (só com o bot em "Uma IA só").
 * - O bot fixo cujo provedor está todo no limite: o relógio de 22 px no canto de baixo do avatar (barra lateral) e o selo
 *   "ChatGPT até 19:21" na pílula do topo da conversa. O clique abre o mesmo popover: "Dante usa só ChatGPT", "No limite
 *   até 19:21 · as tarefas dele esperam até lá", com outro provedor livre, "Seguir com Claude desta vez" (as tarefas que
 *   esperam agora) e, por último, o principal "Pôr no Automático" (regra B5: o mais fraco primeiro).
 * Espera é neutra (cinza, o relógio): não é erro nem pede você. Passada a hora, tudo some sem aviso.
 */

type Bot = { id: string; nome: string };

/** O relógio do bot agora (null = sem relógio, ou a hora já passou). */
export function relogioDoBotNaTela(estado: Pick<Estado, "trabalhos" | "agora">, agenteId: string): RelogioNoBot | null {
  const r = estado.trabalhos?.relogios?.find((x) => x.agenteId === agenteId) ?? null;
  return r && r.voltaEm > estado.agora ? r : null;
}

/** As tarefas do bot que esperam o provedor dele agora (o "Seguir com <IA> desta vez" do popover leva estas). */
export function tarefasEsperandoOProvedor(estado: Pick<Estado, "trabalhos" | "agora">, agenteId: string): TrabalhoDto[] {
  return (estado.trabalhos?.trabalhos ?? []).filter((t) => t.agenteId === agenteId && esperaDoProvedorDe(t, estado.agora) !== null);
}

const idDoPop = (onde: "barra" | "conversa", agenteId: string): string => `relogio-pop-${onde}-${agenteId}`;

/** O popover do relógio (HTML `popover`, fecha ao clicar fora ou no Esc). */
function popoverDoRelogio(estado: Pick<Estado, "trabalhos" | "agora">, onde: "barra" | "conversa", a: Bot, r: RelogioNoBot): string {
  const seguir = r.seguirCom && tarefasEsperandoOProvedor(estado, a.id).length > 0
    ? `<button type="button" class="rp-link" data-act="bot-seguir-outra-ia" data-agente="${esc(a.id)}" data-ia="${esc(r.seguirCom.ia)}">Seguir com ${esc(r.seguirCom.nome)} desta vez</button>`
    : "";
  return `<div class="relogio-pop" id="${esc(idDoPop(onde, a.id))}" popover="auto" role="dialog" aria-label="${esc(`${a.nome} usa só ${r.nome}`)}">`
    + `<p class="rp-tit">${ICONE_RELOGIO}<b>${esc(a.nome)} usa só ${esc(r.nome)}</b></p>`
    + `<p class="rp-txt">No limite ${esc(ateQuando(r.voltaEm, estado.agora))} · as tarefas dele esperam até lá</p>`
    // Regra B5 (aprovado por Marlon, 07/12): o mais fraco primeiro — o link "desta vez" e, à direita, o principal, numa
    // linha só (desenho v2 do Gil: o popover tem 400 px).
    + `<div class="rp-acoes">${seguir}<button type="button" class="rp-pri" data-act="bot-no-automatico" data-agente="${esc(a.id)}">Pôr no Automático</button></div></div>`;
}

/** Barra lateral: o relógio no canto de baixo do avatar (irmão do botão do bot, que não aninha botão) e o popover. */
export function relogioNaBarra(estado: Pick<Estado, "trabalhos" | "agora">, a: Bot): string {
  const r = relogioDoBotNaTela(estado, a.id);
  if (!r) return "";
  const rotulo = `${a.nome} usa só ${r.nome}, no limite ${ateQuando(r.voltaEm, estado.agora)}`;
  return `<button type="button" class="relogio-bot" data-act="relogio-bot" data-pop="${esc(idDoPop("barra", a.id))}" aria-haspopup="dialog" aria-label="${esc(rotulo)}" title="${esc(rotulo)}">${ICONE_RELOGIO}</button>${popoverDoRelogio(estado, "barra", a, r)}`;
}

/** Topo da conversa: o selo "◷ ChatGPT até 19:21" na pílula, depois de um separador; o clique abre o mesmo popover. */
export function relogioNaPilula(estado: Pick<Estado, "trabalhos" | "agora">, a: Bot): string {
  const r = relogioDoBotNaTela(estado, a.id);
  if (!r) return "";
  const selo = seloDaEsperaDoProvedor(r, estado.agora);
  return `<button type="button" class="relogio-selo" data-act="relogio-bot" data-pop="${esc(idDoPop("conversa", a.id))}" aria-haspopup="dialog" aria-label="${esc(`${a.nome} usa só ${r.nome}, no limite ${ateQuando(r.voltaEm, estado.agora)}`)}">${ICONE_RELOGIO}<span>${esc(selo)}</span></button>${popoverDoRelogio(estado, "conversa", a, r)}`;
}

/**
 * A linha da tarefa que espera o provedor: as duas ações de texto, sem botão. A primeira leva só esta tarefa; a segunda
 * (só com o bot em "Uma IA só") muda o bot, por isso leva o nome dele. Sem saídas, nada.
 */
export function acoesDaEsperaDoProvedor(t: TrabalhoDto, estado: Pick<Estado, "agora">, nomeDoBot: string): string {
  const e = esperaDoProvedorDe(t, estado.agora);
  if (!e) return "";
  const seguir = e.seguirCom ? `<button type="button" class="ep-seguir" data-act="trabalho-seguir-outra-ia" data-id="${esc(t.id)}" data-ia="${esc(e.seguirCom.ia)}">Seguir com ${esc(e.seguirCom.nome)} desta vez</button>` : "";
  const auto = e.automatico ? `<button type="button" class="ep-auto" data-act="bot-no-automatico" data-agente="${esc(t.agenteId)}">Pôr ${esc(nomeDoBot)} no Automático</button>` : "";
  return seguir || auto ? `<p class="espera-provedor-acoes" role="group" aria-label="${esc(`Saídas: esperando o ${e.nome}`)}">${seguir}${auto}</p>` : "";
}

/**
 * Desenho do Gil (6b e 7): a linha de sistema da saída escolhida no aviso da cota — centrada, ↻, sem cor e sem botão. O
 * texto vem do servidor (`fraseDestaVez`, `fraseNoAutomatico`).
 */
export function linhaAvisoDaCota(m: Pick<Mensagem, "texto" | "payload">): string | null {
  if (m.payload?.kind !== "aviso_da_cota") return null;
  return `<div class="linha-centro-wrap linha-ia linha-aviso-cota"><span class="linha-centro estatica"><span class="linha-ic" aria-hidden="true">${ICONE_TROCA}</span><span>${esc(m.texto)}</span></span></div>`;
}

/**
 * Desenho do Gil (8): o pedido novo enquanto o bot fixo espera o provedor dele. A conversa não fica presa: a mensagem
 * sai, o bot não responde e quem fala é o nod, numa linha de sistema sob ela — "Na fila do Dante · ele responde às 19:21,
 * quando o ChatGPT voltar" — com "Responder com Claude desta vez" (o mesmo `contas_ia.responder_com_outra_ia` do cartão
 * do desvio: refaz esta fala uma vez noutra IA, o bot não muda). Sem relógio no bot (outra conta livre, Automático),
 * null: a nota de limite de sempre.
 */
export function linhaNaFilaDoBot(m: Pick<Mensagem, "conversaId" | "turnoId" | "payload">, estado: Pick<Estado, "trabalhos" | "agora">, bot: Bot | undefined): string | null {
  if (m.payload?.kind !== "limite_do_plano" || !bot) return null;
  const r = relogioDoBotNaTela(estado, bot.id);
  if (!r) return null;
  const texto = `Na fila do ${bot.nome} · ele responde ${quandoVolta(r.voltaEm, estado.agora)}, quando o ${r.nome} voltar`;
  const link = r.seguirCom && m.turnoId
    ? `<button type="button" class="linha-link" data-act="responder-com-outra-ia" data-conversa="${esc(m.conversaId)}" data-turno="${esc(m.turnoId)}" data-ia="${esc(r.seguirCom.ia)}">Responder com ${esc(r.seguirCom.nome)} desta vez</button>`
    : "";
  return `<div class="linha-centro-wrap linha-espera linha-na-fila" role="status" data-fica><span class="linha-centro estatica"><span class="linha-ic" aria-hidden="true">${ICONE_RELOGIO}</span><span>${esc(texto)}</span>${link}</span></div>`;
}

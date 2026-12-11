/**
 * P5 do Paper (07/12): o comportamento dos seletores das propriedades da tarefa aberta (web/telas/seletores-da-tarefa.ts)
 * no DOM, sem redesenhar: a busca filtra ali mesmo e o destaque vai para o primeiro que bate (o atual, sem busca); ↑ ↓
 * andam (dão a volta), Enter escolhe o destaque (com um resultado só, ele). Na Prioridade (sem busca), ↑ ↓ andam pelo
 * foco. Labels: a linha "Criar label "x"" aparece quando o nome não existe, com a cor fixa do nome (← → trocam a cor
 * quando ela tem o destaque). Prazo: o texto vira a data ao vivo no primeiro item.
 */
import type { CorLabel } from "../../src/contracts/quadro-labels.ts";
import { textoDaBusca } from "../telas/campos-da-tarefa.ts";
import { corPadraoDaLabel } from "../telas/seletores-da-tarefa.ts";
import { dataFalada, dataLonga, prazoFalado } from "./data-falada.ts";

/** Os itens da lista à vista (o "Tirar prazo" do pé fica fora: o Enter numa data que não se entende não apaga o prazo). */
const visiveis = (pop: ParentNode): HTMLButtonElement[] =>
  [...pop.querySelectorAll<HTMLButtonElement>(".ta-sel-lista .ta-sel-op")].filter((b) => !b.hidden && !b.closest("[hidden]"));

/** O item com o destaque (o do aria-activedescendant da busca). */
export function destaqueDoSeletor(pop: ParentNode): HTMLButtonElement | null {
  return pop.querySelector<HTMLButtonElement>(".ta-sel-op.ta-sel-destaque");
}

function destacar(pop: HTMLElement, alvo: HTMLButtonElement | null): void {
  for (const b of pop.querySelectorAll(".ta-sel-destaque")) b.classList.remove("ta-sel-destaque");
  const busca = pop.querySelector<HTMLInputElement>("#ta-sel-busca");
  if (!alvo) { busca?.removeAttribute("aria-activedescendant"); return; }
  alvo.classList.add("ta-sel-destaque");
  if (busca && alvo.id) busca.setAttribute("aria-activedescendant", alvo.id);
  alvo.scrollIntoView?.({ block: "nearest" });
}

/**
 * Aplica a busca do seletor aberto: esconde o que não bate (e o grupo vazio), mostra o "nada", monta a linha de criar
 * label ou a data digitada, e põe o destaque (no `preferido`, se ainda estiver à vista). Devolve o id do destaque.
 */
export function filtrarSeletor(busca: HTMLInputElement, preferido: string | null = null): string | null {
  const pop = busca.closest<HTMLElement>(".ta-sel-pop");
  if (!pop) return null;
  const qual = pop.dataset["sel"] ?? "";
  const texto = busca.value.trim();
  const termo = textoDaBusca(texto);
  const lista = pop.querySelector<HTMLElement>(".ta-sel-lista");
  // No prazo o texto não filtra o calendário: vira a data (e filtra só os atalhos pelo nome).
  for (const op of pop.querySelectorAll<HTMLButtonElement>(".ta-sel-lista .ta-sel-op[data-busca]")) op.hidden = !!termo && !(op.dataset["busca"] ?? "").includes(termo);
  for (const g of pop.querySelectorAll<HTMLElement>(".ta-sel-grupo")) g.hidden = !g.querySelector(".ta-sel-op:not([hidden])");
  let falada: string | null = null;
  if (qual === "prazo") {
    const hoje = pop.dataset["hoje"] ?? "";
    falada = texto && hoje ? dataFalada(texto, hoje) : null;
    const item = pop.querySelector<HTMLButtonElement>(".ta-sel-falada");
    if (item) {
      item.hidden = !falada;
      item.dataset["valor"] = falada ?? "";
      if (falada) {
        const nome = item.querySelector(".ta-sel-nome");
        const dir = item.querySelector(".ta-sel-dir");
        if (nome) nome.textContent = prazoFalado(falada, hoje).texto;
        if (dir) dir.textContent = dataLonga(falada);
      }
    }
  }
  if (qual === "labels") {
    const criar = pop.querySelector<HTMLButtonElement>(".ta-sel-criar");
    const cores = pop.querySelector<HTMLElement>(".ta-sel-cores");
    const existe = [...pop.querySelectorAll<HTMLElement>(".ta-sel-lista .ta-sel-op[data-busca]")].some((op) => op.dataset["busca"] === termo);
    const mostrar = !!termo && !existe;
    if (criar) {
      criar.hidden = !mostrar;
      criar.dataset["nome"] = texto;
      const n = criar.querySelector(".ta-sel-criar-nome");
      if (n) n.textContent = `“${texto}”`;
      // A cor de partida segue o nome (a mesma do servidor) até a pessoa escolher uma.
      if (!criar.dataset["escolhida"] && texto) marcarCor(pop, corPadraoDaLabel(texto), false);
    }
    if (cores) cores.hidden = !mostrar;
  }
  const vis = visiveis(pop);
  const nada = pop.querySelector<HTMLElement>(".ta-sel-nada");
  if (nada) {
    nada.hidden = vis.length > 0 || !texto;
    nada.textContent = qual === "prazo" ? `Não entendi “${texto}”. Tente 15/12 ou sexta.` : `Nada com “${texto}”`;
  }
  if (lista) lista.dataset["filtrada"] = termo ? "1" : "";
  const pref = preferido ? vis.find((b) => b.id === preferido) : undefined;
  const atual = vis.find((b) => b.getAttribute("aria-selected") === "true");
  const alvo = pref ?? (termo ? vis[0] : atual ?? vis[0]) ?? null;
  destacar(pop, alvo);
  return alvo?.id ?? null;
}

/** ↑ ↓ na busca: o destaque anda pelos itens à vista (e dá a volta). Devolve o id do novo destaque. */
export function andarNoSeletor(busca: HTMLInputElement, passo: 1 | -1): string | null {
  const pop = busca.closest<HTMLElement>(".ta-sel-pop");
  if (!pop) return null;
  const vis = visiveis(pop);
  if (!vis.length) return null;
  const i = vis.findIndex((b) => b.classList.contains("ta-sel-destaque"));
  const alvo = vis[i < 0 ? (passo > 0 ? 0 : vis.length - 1) : (i + passo + vis.length) % vis.length]!;
  destacar(pop, alvo);
  return alvo.id;
}

/** ↑ ↓ num seletor sem busca (Prioridade): o foco anda pelos itens. */
export function andarPeloFoco(atual: HTMLElement, passo: 1 | -1): void {
  const pop = atual.closest<HTMLElement>(".ta-sel-pop");
  if (!pop) return;
  const vis = visiveis(pop);
  const i = vis.indexOf(atual as HTMLButtonElement);
  vis[i < 0 ? 0 : (i + passo + vis.length) % vis.length]?.focus();
}

/** A cor da label nova: marca o radio e grava no botão de criar (`escolhida` = foi a pessoa, não o padrão do nome). */
export function marcarCor(pop: ParentNode, cor: CorLabel, escolhida = true): void {
  for (const r of pop.querySelectorAll<HTMLElement>(".ta-sel-cor")) r.setAttribute("aria-checked", String(r.dataset["cor"] === cor));
  const criar = pop.querySelector<HTMLElement>(".ta-sel-criar");
  if (criar) { criar.dataset["cor"] = cor; if (escolhida) criar.dataset["escolhida"] = "1"; }
}

/** ← → com o destaque em "Criar label": troca a cor (dá a volta). Devolve a cor nova (null = não era o caso). */
export function trocarCor(busca: HTMLInputElement, passo: 1 | -1): CorLabel | null {
  const pop = busca.closest<HTMLElement>(".ta-sel-pop");
  const criar = pop?.querySelector<HTMLElement>(".ta-sel-criar.ta-sel-destaque");
  if (!pop || !criar) return null;
  const cores = [...pop.querySelectorAll<HTMLElement>(".ta-sel-cor")].map((r) => r.dataset["cor"] as CorLabel);
  const i = cores.indexOf(criar.dataset["cor"] as CorLabel);
  const nova = cores[(i + passo + cores.length) % cores.length]!;
  marcarCor(pop, nova);
  return nova;
}

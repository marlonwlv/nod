import type { PedidoSecao } from "../estado/reducer.ts";
import { esc } from "../lib/render.ts";
import { ehCelular } from "../lib/celular.ts";
import type { AcaoGestao, BotGerido } from "./gestao.ts";
import type { LinhaDaFolha } from "../lib/atalhos.ts";
import { htmlFolhaDeAtalhos, htmlMenuConta, informacoesDaVersao, teclaDoMenuConta, type DadosMenuConta } from "./menu-conta.ts";

export type { AcaoGestao, BotGerido } from "./gestao.ts";
export { textoDuplicar } from "./gestao.ts";

/**
 * `fechar`: como o clique fora fecha (o menu da conta fecha com o movimento de 100 ms); ausente = seco.
 *
 * @deprecated Design system antigo (<dialog> nativo dos menus antigos; fora daqui só a volta ?dialogos-react=0). Use pedirConfirmacao (XUM-6) ou confirmarNoReact para confirmação; MenuAncorado / abrirMenuDeHtmlNoReact para menu. Import novo é erro de lint; ver docs/design-system/componentes.md.
 */
export function dialogo(html: string, menu = false, fechar?: (d: HTMLDialogElement) => void): HTMLDialogElement {
  document.getElementById("gestao-dialogo")?.remove();
  const d = document.createElement("dialog");
  d.id = "gestao-dialogo";
  d.className = menu ? "bot-menu" : "bot-dialogo";
  d.innerHTML = html;
  const titulo = d.querySelector("h2");
  if (titulo) { titulo.id = "gestao-dialogo-titulo"; d.setAttribute("aria-labelledby", titulo.id); }
  const focoAnterior = document.activeElement;
  d.addEventListener("click", (e) => { e.stopPropagation(); if (e.target === d) { if (fechar) fechar(d); else d.close(); } });
  // O foco só volta à origem se a ação do diálogo não o levou a outro lugar (Renomear foca o nome na gaveta).
  d.addEventListener("close", () => { const foi = document.activeElement; d.remove(); if (focoAnterior instanceof HTMLElement && focoAnterior.isConnected && (!foi || foi === document.body || d.contains(foi) || foi === focoAnterior)) focoAnterior.focus(); });
  document.body.append(d);
  d.showModal();
  return d;
}

/** Os desenhos dos itens do menu do bot (o `d` do `<path>`). */
export const CAMINHOS_DO_MENU: Record<AcaoGestao, string> = {
  fixar: "M16 3l5 5-4 1-4 4v4l-2 2-3-5-5-3 2-2h4l4-4z M8 16l-5 5",
  mover: "M3 5h6l2 3h10v12H3z",
  "nao-lido": "M18 8a6 6 0 00-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4",
  renomear: "M16 3l5 5-12 12-6 1 1-6z M13 6l5 5",
  perfil: "M4 21v-7 M4 10V3 M12 21v-9 M12 8V3 M20 21v-5 M20 12V3 M1 10h6 M9 12h6 M17 16h6",
  duplicar: "M8 8h13v13H8z M4 16H3V3h13v1",
  copiar: "M8 8h13v13H8z M4 16H3V3h13v1",
  "ver-perfil": "M12 12a4 4 0 100-8 4 4 0 000 8 M4 21c0-4 4-6 8-6s8 2 8 6",
  ocultar: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12 M3 3l18 18 M10 10a3 3 0 004 4",
  excluir: "M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7",
  restaurar: "M3 4v6h6 M3 10a9 9 0 119 11",
};

/** Uma linha do menu do bot: um item, um separador ou a nota do fim (o do Nod). O texto é cru (quem desenha escapa). */
export type LinhaDoMenu = { tipo: "item"; acao: AcaoGestao; texto: string; perigo: boolean } | { tipo: "hr" } | { tipo: "nota"; texto: string };

/**
 * As linhas do menu do bot. NOD-382: `celular` dá o menu curto (no máximo 5); fora dele, os 9 de sempre.
 */
export function linhasDoMenu(a: BotGerido, dona: boolean, celular: boolean): LinhaDoMenu[] {
  const item = (acao: AcaoGestao, texto: string, perigo = false): LinhaDoMenu => ({ tipo: "item", acao, texto, perigo });
  const hr: LinhaDoMenu = { tipo: "hr" };
  const time = `Time · ${a.secao?.trim() || "Sem time"}`;
  const naoLido = a.naoLido ? "Marcar como lido" : "Marcar como não lido";
  const rotulo: Partial<Record<AcaoGestao, [string, boolean?]>> = {
    fixar: [a.papel === "nod" ? (a.fixado ? "Deixar discreto" : "Voltar ao topo") : a.fixado ? "Desafixar" : "Fixar"],
    "nao-lido": [naoLido],
    mover: [time],
    "ver-perfil": ["Ver perfil"],
    ocultar: ["Mostrar na lista"],
    excluir: ["Excluir", true],
  };
  // NOD-382: no celular o menu tem no máximo 5 itens; o resto mora no perfil do bot. O desktop segue com os 9 de antes.
  // definido em 2026-10-07 (ADR-081): o Nod tem o menu dele — fixar vira "Voltar ao topo"/"Deixar discreto" (desafixado ele
  // mora na barra de cima da lateral) e não há mover, renomear, duplicar, ocultar nem excluir; a linha final diz por quê.
  if (celular) return itensDoMenuCelular(a, dona).map((acao) => { const [txt, perigo] = rotulo[acao]!; return item(acao, txt, perigo); });
  if (a.papel === "nod") {
    return [item("fixar", a.fixado ? "Deixar discreto" : "Voltar ao topo"), item("nao-lido", naoLido), hr, item("perfil", "Editar perfil"), item("copiar", "Copiar ID da conversa"), hr,
      { tipo: "nota", texto: "O Nod fica sempre com você: não dá para excluir, ocultar nem renomear." }];
  }
  return [
    ...(dona ? [item("fixar", a.fixado ? "Desafixar" : "Fixar"), item("mover", time), item("nao-lido", naoLido), hr, item("renomear", "Renomear bot"), item("perfil", "Editar perfil")] : []),
    item("duplicar", "Duplicar"), hr, item("copiar", "Copiar ID da conversa"),
    ...(dona ? [hr, item("ocultar", a.oculto ? "Mostrar na barra lateral" : "Ocultar da barra lateral"), item("excluir", "Excluir", true)] : []),
  ];
}

/** O corpo do menu do bot (os itens), em HTML: o desenho do `<dialog>` nativo. */
export function corpoDoMenu(a: BotGerido, dona: boolean, celular: boolean): string {
  return linhasDoMenu(a, dona, celular).map((l) => (l.tipo === "hr" ? "<hr>" : l.tipo === "nota" ? `<p class="menu-nota">${esc(l.texto)}</p>`
    : `<button type="button" role="menuitem" data-gestao="${l.acao}"${l.perigo ? ' class="danger"' : ""}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${CAMINHOS_DO_MENU[l.acao]}"/></svg>${esc(l.texto)}</button>`)).join("");
}

export function abrirMenu(a: BotGerido, dona: boolean, ancora: HTMLElement, executar: (acao: AcaoGestao) => void, ponto?: { x: number; y: number }): void {
  const corpo = corpoDoMenu(a, dona, ehCelular());
  const d = dialogo(`<div role="menu" aria-label="Ações de ${esc(a.nome)}"><p class="menu-nome">${esc(a.nome)}</p>${corpo}</div>`, true);
  // definido em 2026-09-30: no clique direito o menu nasce no cursor; sem ponto, ao lado do que o abriu.
  const r = ancora.getBoundingClientRect();
  const x = ponto ? ponto.x + 4 : r.right;
  const y = ponto ? ponto.y + 4 : r.top;
  d.style.left = `${Math.max(12, Math.min(x, window.innerWidth - d.offsetWidth - 12))}px`;
  d.style.top = `${Math.max(12, Math.min(y, window.innerHeight - d.offsetHeight - 12))}px`;
  d.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-gestao]");
    if (btn) { const acao = btn.dataset.gestao as AcaoGestao; d.close(); executar(acao); }
  });
  d.addEventListener("keydown", (e) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    // NOD-379: a cópia inerte do bot segurado (celular) mora no diálogo; as setas só andam pelos itens.
    const itens = [...d.querySelectorAll<HTMLButtonElement>("button:not([inert] button)")];
    const atual = itens.indexOf(document.activeElement as HTMLButtonElement);
    const proximo = e.key === "Home" ? 0 : e.key === "End" ? itens.length - 1 : (atual + (e.key === "ArrowDown" ? 1 : -1) + itens.length) % itens.length;
    itens[proximo]?.focus();
  });
}

/**
 * ADR-125 (NOD-349): o Compartilhar do topo da gaveta — o que já existia no menu do bot, num menu pequeno ancorado no
 * botão: Copiar ID da conversa e Duplicar bot (o Nod não se duplica, ADR-081).
 */
/** O HTML do Compartilhar da gaveta (o `<dialog>` nativo e o menu do Base UI leem o mesmo). */
export function htmlMenuCompartilhar(a: BotGerido): string {
  const item = (acao: "copiar" | "duplicar", texto: string) => `<button type="button" role="menuitem" data-gestao="${acao}"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 8h13v13H8z M4 16H3V3h13v1"/></svg>${texto}</button>`;
  return `<div role="menu" aria-label="Compartilhar ${esc(a.nome)}">${item("copiar", "Copiar ID da conversa")}${a.papel === "nod" ? "" : item("duplicar", "Duplicar bot")}</div>`;
}

export function abrirMenuCompartilhar(a: BotGerido, ancora: HTMLElement, executar: (acao: "copiar" | "duplicar") => void): void {
  const d = dialogo(htmlMenuCompartilhar(a), true);
  d.classList.add("menu-compartilhar");
  ancora.setAttribute("aria-expanded", "true");
  d.addEventListener("close", () => ancora.setAttribute("aria-expanded", "false"));
  const r = ancora.getBoundingClientRect();
  d.style.left = `${Math.max(12, Math.min(r.left, window.innerWidth - d.offsetWidth - 12))}px`;
  d.style.top = `${Math.max(12, Math.min(r.bottom + 6, window.innerHeight - d.offsetHeight - 12))}px`;
  d.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-gestao]");
    if (btn) { const acao = btn.dataset.gestao as "copiar" | "duplicar"; d.close(); executar(acao); }
  });
  d.addEventListener("keydown", (e) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const itens = [...d.querySelectorAll<HTMLButtonElement>("button")];
    const atual = itens.indexOf(document.activeElement as HTMLButtonElement);
    const proximo = e.key === "Home" ? 0 : e.key === "End" ? itens.length - 1 : (atual + (e.key === "ArrowDown" ? 1 : -1) + itens.length) % itens.length;
    itens[proximo]?.focus();
  });
  d.querySelector<HTMLButtonElement>("button")?.focus();
}

/**
 * NOD-370: `depois` roda logo depois de fechar, já fora do diálogo (ex.: pôr o foco na linha que ficou no lugar). Ele
 * recebe se o diálogo ainda estava aberto (a pessoa pode ter saído com Esc com o pedido em andamento); um erro nele não
 * vira o erro do salvar.
 *
 * @deprecated Design system antigo (diálogo de formulário com o botão cheio (.bt.pri) e o pé antigo). Use pedirConfirmacao (web/telas/gestao-agentes.ts, XUM-6: .dlg-ds, botão em pílula) ou confirmarNoReact (web/react/dialogos/confirmar.tsx). Import novo é erro de lint; ver docs/design-system/componentes.md.
 */
export function pedirGestao(titulo: string, corpo: string, confirmar: string, salvar: (dados: FormData) => Promise<void>, perigo = false, depois?: (dialogoAindaAberto: boolean) => void): void {
  const d = dialogo(`<form><h2>${esc(titulo)}</h2>${corpo}<p class="dialogo-erro" role="alert"></p><div class="acoes"><button class="bt" type="button" data-cancelar>Cancelar</button><button class="bt ${perigo ? "danger" : "pri"}" type="submit">${esc(confirmar)}</button></div></form>`);
  d.querySelector("[data-cancelar]")?.addEventListener("click", () => d.close());
  d.querySelector("form")!.addEventListener("submit", (e) => {
    e.preventDefault(); e.stopPropagation();
    const form = e.currentTarget as HTMLFormElement;
    const dados = new FormData(form);
    for (const b of form.querySelectorAll<HTMLButtonElement>("button")) b.disabled = true;
    void salvar(dados).then(() => {
      const aberto = d.open;
      d.close();
      // O erro do `depois` sobe à parte (window.onerror): a ação já foi feita e o diálogo não mostra falha.
      try { depois?.(aberto); } catch (erro) { queueMicrotask(() => { throw erro; }); }
    }, () => {
      d.querySelector(".dialogo-erro")!.textContent = "Não foi possível concluir. Confira o aviso da página e tente novamente.";
      for (const b of form.querySelectorAll<HTMLButtonElement>("button")) b.disabled = false;
    });
  });
  d.querySelector<HTMLInputElement>("input")?.select();
}

/**
 * XUM-6 (26/11): a confirmação no design system atual — o mesmo padrão do diálogo do Cofre (Paper C4): título 17/24 em 500
 * com o × à direita, o corpo em 13/18 cinza, o pé com "Cancelar" fantasma e o botão em pílula; `perigo` deixa o primário
 * vermelho (destrutivo). Esc, o × e o clique fora fecham sem fazer nada; o foco nasce no Cancelar (a ação que não destrói).
 */
export function pedirConfirmacao(o: { titulo: string; corpo: string; confirmar: string; perigo?: boolean; salvar: () => Promise<void> }): HTMLDialogElement {
  const fechar = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg>';
  const d = dialogo(`<form class="dlg-ds-form"><div class="dlg-ds-cab"><h2>${esc(o.titulo)}</h2><button type="button" class="dlg-ds-fechar" data-cancelar aria-label="Fechar">${fechar}</button></div>`
    + `<div class="dlg-ds-corpo">${o.corpo}</div><p class="dialogo-erro dlg-ds-erro" role="alert"></p>`
    + `<div class="dlg-ds-pe"><button class="bt dlg-ds-cancelar" type="button" data-cancelar>Cancelar</button><button class="bt dlg-ds-primario${o.perigo ? " perigo" : ""}" type="submit">${esc(o.confirmar)}</button></div></form>`);
  d.classList.add("dlg-ds");
  for (const b of d.querySelectorAll("[data-cancelar]")) b.addEventListener("click", () => d.close());
  d.querySelector("form")!.addEventListener("submit", (e) => {
    e.preventDefault(); e.stopPropagation();
    const form = e.currentTarget as HTMLFormElement;
    for (const b of form.querySelectorAll<HTMLButtonElement>("button")) b.disabled = true;
    void o.salvar().then(() => d.close(), () => {
      d.querySelector(".dialogo-erro")!.textContent = "Não foi possível concluir. Confira o aviso da página e tente novamente.";
      for (const b of form.querySelectorAll<HTMLButtonElement>("button")) b.disabled = false;
    });
  });
  d.querySelector<HTMLButtonElement>(".dlg-ds-cancelar")?.focus();
  return d;
}

/** Spec do item 2: abrir e fechar o menu em 100 ms; trocar de submenu, o anterior sai em 50 ms. */
export const MENU_CONTA_MS = 100;
export const SUBMENU_SAI_MS = 50;
const semMovimento = (): boolean => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

let contaAberta = false;
/** Se o menu da conta está aberto (o render do rodapé mantém o aria-expanded da pílula). */
export const menuContaAberto = (): boolean => contaAberta;

/** Fecha o menu com o movimento inverso da abertura (100 ms); com reduced-motion, seco. */
export function fecharComMovimento(d: HTMLDialogElement): void {
  if (!d.open || d.classList.contains("fechando")) return;
  if (semMovimento()) { d.close(); return; }
  d.classList.add("fechando");
  if (d.classList.contains("menu-conta")) document.documentElement.classList.remove("menu-conta-aberto");
  window.setTimeout(() => { if (d.open) d.close(); }, MENU_CONTA_MS);
}

/**
 * O menu da conta (web/telas/menu-conta.ts) sobre o mesmo diálogo dos menus do bot. NOD-367: cada item abre uma seção das
 * Configurações (`secao` recebe o pedido: "geral", "agentes", "feedback", "ajuda", "conexao"); Sair e o convite da conta
 * vão por `conta`; Atalhos de teclado e Sobre o nod, por `acao`. Spec do item 2 (2026-11-12): abre para cima, alinhado à
 * esquerda do gatilho e com a base 4 px acima dele; os submenus abrem à direita (x = 250) no hover, sem atraso, e pelo
 * teclado (teclaDoMenuConta); XUM-27: só o Suporte tem submenu, Provedores de IA abre a seção direto. No celular (`folha`)
 * segue a folha de baixo de antes, sem submenus.
 */
export function abrirMenuConta(ancora: HTMLElement, dados: DadosMenuConta, acoes: { secao(s: PedidoSecao): void; conta?(qual: string): void; acao?(qual: "atalhos" | "sobre"): void }, folha = false): void {
  const d = dialogo(htmlMenuConta(dados, folha), true, folha ? undefined : fecharComMovimento);
  d.classList.add("menu-conta");
  contaAberta = true;
  ancora.setAttribute("aria-expanded", "true");
  // Fase 5 da ADR-179: o estado vai no <html> (o CSS do rodapé lia `body:has(dialog.menu-conta[open])`).
  document.documentElement.classList.add("menu-conta-aberto");
  d.addEventListener("close", () => { contaAberta = false; ancora.setAttribute("aria-expanded", "false"); document.documentElement.classList.remove("menu-conta-aberto"); });
  // NOD-379: no celular o avatar fica no topo da inicial e o menu vira folha de baixo (o CSS a prende embaixo).
  if (folha) d.classList.add("folha");
  const r = ancora.getBoundingClientRect();
  d.style.left = `${Math.max(12, r.left)}px`;
  d.style.top = folha ? "auto" : `${Math.max(12, r.top - d.offsetHeight - 4)}px`;
  const fechar = () => (folha ? d.close() : fecharComMovimento(d));

  const menu = d.querySelector<HTMLElement>(".mc-menu");
  const itensDe = (m: Element | null) => (m ? [...m.querySelectorAll<HTMLButtonElement>(":scope > button[role='menuitem']")] : []);
  const subAberto = () => d.querySelector<HTMLElement>(".mc-sub:not([hidden]):not(.saindo)");
  const paiDe = (sub: HTMLElement) => d.querySelector<HTMLButtonElement>(`[data-sub="${sub.dataset.subDe}"]`);
  const fecharSub = (sub = subAberto()) => {
    if (!sub) return;
    const pai = paiDe(sub);
    pai?.setAttribute("aria-expanded", "false");
    if (semMovimento()) { sub.hidden = true; return; }
    sub.classList.add("saindo");
    window.setTimeout(() => { sub.classList.remove("saindo"); sub.hidden = true; }, SUBMENU_SAI_MS);
  };
  const abrirSub = (nome: string, focar: boolean) => {
    const sub = d.querySelector<HTMLElement>(`.mc-sub[data-sub-de="${nome}"]`);
    const pai = d.querySelector<HTMLButtonElement>(`[data-sub="${nome}"]`);
    if (!sub || !pai) return;
    const atual = subAberto();
    if (atual !== sub) {
      if (atual) fecharSub(atual);
      sub.classList.remove("saindo");
      sub.hidden = false;
      pai.setAttribute("aria-expanded", "true");
      // Colado à direita (x = 250 do menu), alinhado ao item (a primeira linha do submenu na altura dele).
      sub.style.left = "250px";
      sub.style.top = `${pai.offsetTop - 6}px`;
      const fundo = sub.getBoundingClientRect().bottom - (window.innerHeight - 12);
      if (fundo > 0) sub.style.top = `${pai.offsetTop - 6 - fundo}px`;
    }
    if (focar) itensDe(sub)[0]?.focus();
  };

  if (!folha) {
    // O realce acompanha o ponteiro (o item sob ele ganha o foco) e o submenu abre no hover, sem atraso.
    d.addEventListener("pointerover", (e) => {
      const item = (e.target as HTMLElement).closest<HTMLButtonElement>("button[role='menuitem']");
      if (!item || d.classList.contains("fechando")) return;
      item.focus({ preventScroll: true });
      if (item.parentElement !== menu) return;
      if (item.dataset.sub) abrirSub(item.dataset.sub, false);
      else fecharSub();
    });
  }
  d.addEventListener("click", (e) => {
    const alvo = e.target as HTMLElement;
    const sub = alvo.closest<HTMLElement>("[data-sub]")?.dataset.sub;
    // e.detail 0 = Enter/Espaço: o foco entra no submenu; no clique, ele só abre.
    if (sub) { abrirSub(sub, e.detail === 0); return; }
    const secao = alvo.closest<HTMLElement>("[data-secao]")?.dataset.secao as PedidoSecao | undefined;
    if (secao) { fechar(); acoes.secao(secao); return; }
    const acao = alvo.closest<HTMLElement>("[data-acao]")?.dataset.acao as "atalhos" | "sobre" | undefined;
    if (acao) { fechar(); acoes.acao?.(acao); return; }
    // NOD-345: Sair (e o convite do espaço provisório) saem da sessão ou abrem o cartão na conversa do Nod.
    const conta = alvo.closest<HTMLElement>("[data-conta]")?.dataset.conta;
    if (conta) { fechar(); acoes.conta?.(conta); }
  });
  let escTratado = false;
  d.addEventListener("keydown", (e) => {
    const ativo = document.activeElement as HTMLElement | null;
    const noSub = ativo?.closest<HTMLElement>(".mc-sub") ?? null;
    const itens = itensDe(noSub ?? menu);
    const acao = teclaDoMenuConta(e.key, { indice: itens.indexOf(ativo as HTMLButtonElement), total: itens.length, noSubmenu: !!noSub, temSubmenu: !!ativo?.dataset.sub });
    if (!acao) return;
    e.preventDefault();
    e.stopPropagation();
    if (acao.tipo === "focar") itens[acao.indice]?.focus();
    else if (acao.tipo === "abrir-submenu") abrirSub(ativo!.dataset.sub!, true);
    else if (acao.tipo === "fechar-submenu") { const pai = noSub ? paiDe(noSub) : null; fecharSub(noSub); pai?.focus(); escTratado = e.key === "Escape"; }
    else { escTratado = true; fechar(); }
  });
  // O Esc nativo do diálogo (cancel) vira o fechar com movimento; o Esc que o teclado já tratou não fecha de novo.
  d.addEventListener("cancel", (e) => {
    e.preventDefault();
    if (escTratado) { escTratado = false; return; }
    fechar();
  });
  // ↓ foca o 1º item: ao abrir, o foco fica no menu. No celular, no primeiro item (como antes).
  if (folha) d.querySelector<HTMLButtonElement>("[data-secao]:not(.mc-faixa [data-secao])")?.focus();
  else menu?.focus();
}

/** Sobre o nod: a versão e "Copiar informações da versão" (o que vai para um relato), na casca dos diálogos. */
export function abrirSobreONod(versao: string): void {
  const d = dialogo(`<div class="mc-sobre"><h2>Sobre o nod</h2><p>Versão ${esc(versao)}</p><p class="mc-sobre-status" role="status"></p><div class="acoes"><button class="bt" type="button" data-fechar>Fechar</button><button class="bt pri" type="button" data-copiar>Copiar informações da versão</button></div></div>`);
  d.classList.add("mc-sobre-dialogo");
  d.querySelector("[data-fechar]")?.addEventListener("click", () => d.close());
  d.querySelector("[data-copiar]")?.addEventListener("click", () => {
    const status = d.querySelector(".mc-sobre-status")!;
    const texto = informacoesDaVersao(versao, navigator.userAgent);
    void (navigator.clipboard?.writeText(texto) ?? Promise.reject(new Error("sem área de transferência"))).then(
      () => { status.textContent = "Informações copiadas."; },
      () => { status.textContent = "Não deu para copiar. Selecione o texto acima."; },
    );
  });
  d.querySelector<HTMLButtonElement>("[data-copiar]")?.focus();
}

/** COP-12: o diálogo "Atalhos de teclado" (Suporte › Atalhos, ⌘/, "?" e a paleta); Fechar ou Esc fecham. */
export function abrirFolhaDeAtalhos(linhas: readonly LinhaDaFolha[]): void {
  const d = dialogo(htmlFolhaDeAtalhos(linhas));
  d.classList.add("mc-atalhos-dialogo");
  d.querySelector("[data-fechar]")?.addEventListener("click", () => d.close());
  d.querySelector<HTMLButtonElement>("[data-fechar]")?.focus();
}

/**
 * NOD-382: os itens do menu do bot no celular (toque longo e ⋯), no máximo 5. Excluir só no bot da pessoa e nunca no Nod
 * (ADR-081); o bot de outra pessoa só abre o perfil.
 */
export function itensDoMenuCelular(a: Pick<BotGerido, "papel" | "oculto">, dona: boolean): AcaoGestao[] {
  if (a.papel === "nod") return ["fixar", "nao-lido", "ver-perfil"];
  if (!dona) return ["ver-perfil"];
  // O bot oculto não está na frota (o perfil não abre): em Configurações › Agentes › Ocultos, Mostrar na lista ou Excluir.
  if (a.oculto) return ["ocultar", "excluir"];
  return ["fixar", "nao-lido", "mover", "ver-perfil", "excluir"];
}

/**
 * NOD-382: Compartilhar do perfil no celular — a folha que sobe de baixo, com Copiar ID e Duplicar (linhas de 56). O Nod
 * não se duplica (ADR-081).
 */
export function abrirFolhaCompartilhar(a: BotGerido, executar: (acao: "copiar" | "duplicar") => void): void {
  const item = (acao: "copiar" | "duplicar", texto: string) => `<button type="button" role="menuitem" class="pfc-folha-linha" data-gestao="${acao}">${esc(texto)}</button>`;
  const d = dialogo(`<div role="menu" aria-label="Compartilhar ${esc(a.nome)}"><p class="pfc-folha-titulo">Compartilhar ${esc(a.nome)}</p>${item("copiar", "Copiar ID")}${a.papel === "nod" ? "" : item("duplicar", "Duplicar")}</div>`, true);
  d.classList.add("pfc-folha");
  d.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-gestao]");
    if (btn) { const acao = btn.dataset.gestao as "copiar" | "duplicar"; d.close(); executar(acao); }
  });
  d.querySelector<HTMLButtonElement>("button")?.focus();
}

/**
 * NOD-382: a confirmação do Excluir no celular — folha com "Excluir ‹nome›?" (17/600), a frase curta, o botão de contorno
 * vermelho e Cancelar, os dois com 44. Falhou: a folha fica e diz por quê.
 */
export function confirmarExclusaoNaFolha(a: BotGerido, excluir: () => Promise<void>, depois?: (dialogoAindaAberto: boolean) => void): void {
  const d = dialogo(`<form class="pfc-confirma"><h2>Excluir ${esc(a.nome)}?</h2><p>As rotinas pausam, os acessos são revogados e o que está rodando para. Dá para restaurar em Configurações › Agentes.</p><p class="dialogo-erro" role="alert"></p><button type="submit" class="pfc-contorno pfc-perigo">Excluir</button><button type="button" class="pfc-contorno pfc-cancelar" data-cancelar>Cancelar</button></form>`);
  d.classList.add("pfc-folha");
  d.querySelector("[data-cancelar]")?.addEventListener("click", () => d.close());
  d.querySelector("form")!.addEventListener("submit", (e) => {
    e.preventDefault(); e.stopPropagation();
    const form = e.currentTarget as HTMLFormElement;
    for (const b of form.querySelectorAll<HTMLButtonElement>("button")) b.disabled = true;
    void excluir().then(() => {
      const aberto = d.open;
      d.close();
      try { depois?.(aberto); } catch (erro) { queueMicrotask(() => { throw erro; }); }
    }, () => {
      d.querySelector(".dialogo-erro")!.textContent = "Não deu para excluir. Tente de novo.";
      for (const b of form.querySelectorAll<HTMLButtonElement>("button")) b.disabled = false;
    });
  });
  d.querySelector<HTMLButtonElement>("[data-cancelar]")?.focus();
}


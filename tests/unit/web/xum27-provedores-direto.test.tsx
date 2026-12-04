import { afterEach, describe, expect, it, vi } from "vitest";
import { abrirMenuConta } from "../../../web/telas/gestao-agentes.ts";
import type { DadosMenuConta } from "../../../web/telas/menu-conta.ts";

/**
 * Pedido do Marlon (02/12): no menu da conta, "Provedores de IA" abria um submenu com cada conta e só no fim "Gerenciar
 * provedores" — um clique a mais. Agora o item abre direto os Ajustes na seção IA (Provedores), fecha o menu e não tem
 * submenu nem seta; a meta "N% usado" continua. Vale para o clique, o Enter (clique de teclado, detail 0) e o hover (que
 * não abre mais nada à direita). O Suporte segue com o submenu dele.
 */
const dados: DadosMenuConta = {
  faixa: null,
  conexao: "Conectada",
  conta: { email: "ana@x.com", senha: true },
  provedores: { pct: 30 },
};

describe("XUM-27: Provedores de IA no menu da conta abre direto os Ajustes", () => {
  afterEach(() => { document.body.innerHTML = ""; vi.useRealTimers(); });

  const abrir = (folha = false) => {
    const ancora = document.createElement("button");
    document.body.append(ancora);
    const secao = vi.fn();
    abrirMenuConta(ancora, dados, { secao }, folha);
    const d = document.querySelector<HTMLDialogElement>("dialog.menu-conta")!;
    const item = [...d.querySelectorAll<HTMLButtonElement>(".mc-menu > button[role='menuitem']")].find((b) => b.textContent?.includes("Provedores de IA"))!;
    return { d, item, secao };
  };

  it("o item é uma ação comum: sem submenu, sem seta, com o 30% usado", () => {
    const { d, item } = abrir();
    expect(item.dataset.secao).toBe("conexao");
    expect(item.hasAttribute("data-sub")).toBe(false);
    expect(item.hasAttribute("aria-haspopup")).toBe(false);
    expect(item.querySelector(".mc-chevron")).toBeNull();
    expect(item.querySelector(".mc-meta")?.textContent).toBe("30% usado");
    expect(d.querySelector("#mc-sub-provedores")).toBeNull();
    expect(d.textContent).not.toContain("Gerenciar provedores");
    expect(d.textContent).not.toContain("Claude · Marlon");
  });

  it("clicar abre os Ajustes em IA (conexao) e fecha o menu", () => {
    vi.useFakeTimers();
    const { d, item, secao } = abrir();
    item.click();
    expect(secao).toHaveBeenCalledTimes(1);
    expect(secao).toHaveBeenCalledWith("conexao");
    vi.runAllTimers();
    expect(d.open).toBe(false);
  });

  it("Enter na linha (clique de teclado, detail 0) também abre os Ajustes, sem submenu", () => {
    vi.useFakeTimers();
    const { d, item, secao } = abrir();
    item.focus();
    item.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    expect(secao).toHaveBeenCalledWith("conexao");
    expect(d.querySelector(".mc-sub:not([hidden])")).toBeNull();
    vi.runAllTimers();
    expect(d.open).toBe(false);
  });

  it("→ na linha não abre submenu e o hover não abre nada à direita; o Suporte segue com o dele", () => {
    const { d, item } = abrir();
    item.focus();
    item.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    item.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(d.querySelector(".mc-sub:not([hidden])")).toBeNull();
    const suporte = d.querySelector<HTMLButtonElement>('[data-sub="suporte"]')!;
    suporte.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(d.querySelector<HTMLElement>("#mc-sub-suporte")!.hidden).toBe(false);
  });

  it("no celular (folha) continua abrindo a seção direto", () => {
    const { item, secao } = abrir(true);
    item.click();
    expect(secao).toHaveBeenCalledWith("conexao");
  });
});

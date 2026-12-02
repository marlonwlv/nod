// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SeletorDto } from "../../../../../src/contracts/workspace-time.ts";
import { ErroApi } from "../../../../../web/lib/erro-api.ts";
import { criarSeletorNaTela, ESPERA_DO_ENDERECO_MS } from "../../../../../web/lib/seletor-workspace-na-tela.ts";
import { criarWorkspaces } from "../../../../../web/lib/workspaces.ts";

/**
 * ADA-252: o seletor na tela (o menu no computador, a folha no celular) e o Criar workspace (249 J1-2..J1-5).
 */
const seletor: SeletorDto = {
  contas: [{ email: "m@exemplo.com", atual: true, expirada: false, workspaces: [{ tenantId: "t1", nome: "Leapy", pessoal: false, papel: "dono", atual: true, pedidos: 0 }, { tenantId: "t2", nome: "Pessoal", pessoal: true, papel: "dono", atual: false, pedidos: 0 }], convites: [] }],
  podeAdicionarConta: true,
};

function montar(o: { celular?: boolean; criar?: () => Promise<{ trocaApp: string | null }>; endereco?: (nome: string, e: string | null) => Promise<{ endereco: string; problema: "formato" | "reservado" | "em_uso" | null }> } = {}) {
  const agendados: (() => void)[] = [];
  const agendar = (fn: () => void) => { agendados.push(fn); return () => undefined; };
  const trocar = vi.fn(async () => ({ trocaApp: null }));
  const depois = vi.fn(async () => true);
  const ws = criarWorkspaces({
    api: () => ({ seletor: async () => seletor, trocar, aceitar: async () => ({ trocaApp: null, workspace: "" }), recusar: async () => ({ ok: true }), adicionarConta: async () => ({ ok: true }), sairDaConta: async () => ({ ok: true, saiu: 0 }) }),
    aoMudar: () => tela.redesenhar(),
    depoisDaTroca: depois,
    avisar: () => undefined,
    agendar,
    irParaEntrar: () => undefined,
    agora: () => 0,
  });
  const abrirSecao = vi.fn();
  const criar = vi.fn(o.criar ?? (async () => ({ trocaApp: null })));
  const tela = criarSeletorNaTela({
    doc: document, ws, celular: () => o.celular ?? false, agora: () => 0, abrirSecao,
    conferirEndereco: o.endereco ?? (async (_n, e) => ({ endereco: e ?? "", problema: null })),
    criar, depoisDaTroca: depois, agendar,
  });
  const topo = document.createElement("button");
  topo.className = "ws-topo";
  document.body.append(topo);
  return { ws, tela, topo, trocar, abrirSecao, criar, depois, agendados };
}

const clicar = (sel: string) => document.querySelector<HTMLElement>(sel)!.click();
const digitar = (sel: string, valor: string) => {
  const el = document.querySelector<HTMLInputElement>(sel)!;
  el.value = valor;
  el.dispatchEvent(new Event("input", { bubbles: true }));
};

afterEach(() => { document.body.innerHTML = ""; });

describe("o seletor na tela", () => {
  it("abre ancorado no nome, mostra a lista quando chega e troca no clique", async () => {
    const { ws, tela, topo, trocar } = montar();
    tela.abrir(topo);
    expect(topo.getAttribute("aria-expanded")).toBe("true");
    await ws.ler();
    expect(document.querySelector(".ws-menu")?.textContent).toContain("Pessoal");
    clicar('[data-ws="trocar"][data-tenant="t2"]');
    expect(document.querySelector(".ws-menu")).toBeNull();
    await vi.waitFor(() => expect(trocar).toHaveBeenCalledWith("t2", undefined));
  });

  it("Convidar pessoas abre Configurações › Pessoas com o foco no campo; Ajustes do Pessoal abre Geral", async () => {
    const { ws, tela, topo, abrirSecao } = montar();
    await ws.ler();
    tela.abrir(topo);
    clicar('[data-ws="convidar"]');
    expect(abrirSecao).toHaveBeenLastCalledWith("pessoas", true);
    tela.abrir(topo);
    clicar('[data-ws="ajustes"]');
    expect(abrirSecao).toHaveBeenLastCalledWith("workspace", false);
  });

  it("no celular, o mesmo conteúdo na folha de baixo", async () => {
    const { ws, tela, topo } = montar({ celular: true });
    await ws.ler();
    tela.abrir(topo);
    expect(document.querySelector(".qd-folha.ws-folha .ws-seletor")).not.toBeNull();
    expect(tela.aberto()).toBe(true);
  });
});

describe("Criar workspace (249)", () => {
  it("o nome sugere o endereço, que confere enquanto digita; Criar troca para o novo", async () => {
    const endereco = vi.fn(async (_n: string, e: string | null) => ({ endereco: e ?? "", problema: null }));
    const { tela, criar, depois, agendados } = montar({ endereco });
    tela.abrirCriar();
    digitar('[data-ws-campo="nome"]', "Leapy Brasil");
    expect(document.querySelector<HTMLInputElement>('[data-ws-campo="endereco"]')!.value).toBe("leapy-brasil");
    expect(ESPERA_DO_ENDERECO_MS).toBe(300);
    agendados.pop()?.();
    await vi.waitFor(() => expect(endereco).toHaveBeenCalledWith("Leapy Brasil", "leapy-brasil"));
    await vi.waitFor(() => expect(document.querySelector<HTMLButtonElement>('.ws-criar button[type="submit"]')!.disabled).toBe(false));
    document.querySelector<HTMLFormElement>(".ws-criar")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(criar).toHaveBeenCalledWith("Leapy Brasil", "leapy-brasil"));
    await vi.waitFor(() => expect(depois).toHaveBeenCalled());
  });

  it("endereço em uso: o erro fica na linha do endereço e o Criar trava (J1-3)", async () => {
    const { tela, agendados } = montar({ endereco: async (_n, e) => ({ endereco: e ?? "", problema: "em_uso" }) });
    tela.abrirCriar();
    digitar('[data-ws-campo="nome"]', "Leapy");
    agendados.pop()?.();
    await vi.waitFor(() => expect(document.querySelector("#ws-criar-endereco-erro")?.textContent).toBe("nodbot.ai/w/leapy já está em uso. Tente outro."));
    expect(document.querySelector<HTMLButtonElement>('.ws-criar button[type="submit"]')!.disabled).toBe(true);
    expect(document.querySelector('[data-ws-campo="endereco"]')?.getAttribute("aria-invalid")).toBe("true");
  });

  it("falhou: nada pela metade, a frase diz e o Criar volta (J1-5)", async () => {
    const { tela, depois } = montar({ criar: async () => { throw new ErroApi(500, "falha_interna", "x"); } });
    tela.abrirCriar();
    digitar('[data-ws-campo="nome"]', "Leapy");
    document.querySelector<HTMLFormElement>(".ws-criar")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    // O Paper põe a frase curta no pé, à esquerda dos botões, e o primário vira "Tentar de novo".
    await vi.waitFor(() => expect(document.querySelector(".ws-criar-pe .ws-criar-falhou")?.textContent).toBe("Não deu para criar."));
    expect(document.querySelector(".ws-criar-corpo .ws-erro")).toBeNull();
    expect(depois).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLButtonElement>('.ws-criar button[type="submit"]')!.textContent).toBe("Tentar de novo");
    // Mexeu no nome: a frase sai e o botão volta a ser Criar.
    digitar('[data-ws-campo="nome"]', "Leapy 2");
    expect(document.querySelector(".ws-criar-falhou")?.textContent).toBe("");
    expect(document.querySelector<HTMLButtonElement>('.ws-criar button[type="submit"]')!.textContent).toBe("Criar");
  });
});

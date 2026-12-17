import { act, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MSG_SEM_PREVIA } from "../../../../../web/lib/previa-html.ts";

vi.mock("../../../../../web/lib/previa-pdf.ts", () => ({ desenhar: vi.fn(async () => ({ contagem: "1 página" })) }));

// XUM-86 (10/12/2026, visto na MIL-37): a tela aberta antes de um deploy pedia o pedaço `previa-pdf-<hash>.js` do build dela, que o
// servidor novo já não tem. O `import()` dava 404 e a prévia caía no "Não dá para pré-visualizar" com um PDF perfeito.
const FALHA_DE_IMPORT = new TypeError("Failed to fetch dynamically imported module: https://app.nodbot.ai/assets/previa-pdf-B3CYJunt.js");
const desenharPdf = vi.mocked((await import("../../../../../web/lib/previa-pdf.ts")).desenhar);
const { abrirPreviaNoReact } = await import("../../../../../web/react/dialogos/previa-arquivo.tsx");
const { aoFalharImportDaPrevia, cardDaPreviaDepoisDaRecarga } = await import("../../../../../web/telas/previa-arquivo.ts");

const URL_DA_TAREFA = "/api/t/t1/agentes/b1/quadro/tarefas/k1/anexos/p1";
const card = (): HTMLElement => {
  document.body.innerHTML = `<button data-act="previa-arquivo" data-id="p1" data-url="${URL_DA_TAREFA}" data-nome="declaracao-DM.pdf" data-mime="application/pdf">pdf</button>`;
  return document.querySelector<HTMLElement>("button")!;
};
const pdf = () => vi.fn(async () => { await new Promise((r) => setTimeout(r, 50)); return new Response("%PDF-1.3", { status: 200, headers: { "content-length": "8" } }); });
afterEach(() => { vi.unstubAllGlobals(); aoFalharImportDaPrevia(null); desenharPdf.mockReset(); document.querySelector(".rx-prv-host")?.dispatchEvent(new CustomEvent("rx-fechar")); });

describe("prévia de PDF de uma tela de antes do deploy (XUM-86)", () => {
  it("o pedaço do PDF sumiu e o servidor tem versão nova: recarrega com o anexo guardado, sem o 'Não dá…'", async () => {
    vi.stubGlobal("fetch", pdf());
    desenharPdf.mockRejectedValue(FALHA_DE_IMPORT);
    const recarga = vi.fn(async () => true);
    aoFalharImportDaPrevia(recarga);
    act(() => { abrirPreviaNoReact(document, card()); });
    await waitFor(() => expect(recarga).toHaveBeenCalledTimes(1));
    expect(recarga).toHaveBeenCalledWith(FALHA_DE_IMPORT, { id: "p1", url: URL_DA_TAREFA, nome: "declaracao-DM.pdf", mime: "application/pdf" }, expect.any(Function));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(document.querySelector(".previa-erro")).toBeNull();
    expect(document.querySelector(".previa-carregando")?.textContent).toBe("Carregando…");
  });

  it("sem versão nova (a rede caiu, ou o mesmo build): a mensagem com Baixar, como antes", async () => {
    vi.stubGlobal("fetch", pdf());
    desenharPdf.mockRejectedValue(FALHA_DE_IMPORT);
    aoFalharImportDaPrevia(vi.fn(async () => false));
    act(() => { abrirPreviaNoReact(document, card()); });
    await waitFor(() => expect(document.querySelector(".previa-erro")?.textContent).toContain(MSG_SEM_PREVIA));
    expect(document.querySelector(".previa-erro a.bt")?.getAttribute("href")).toBe(URL_DA_TAREFA);
  });

  it("PDF inválido (o pdf.js lança) não recarrega: a mensagem com Baixar", async () => {
    vi.stubGlobal("fetch", pdf());
    desenharPdf.mockRejectedValue(new Error("Invalid PDF structure."));
    const recarga = vi.fn(async () => true);
    aoFalharImportDaPrevia(recarga);
    act(() => { abrirPreviaNoReact(document, card()); });
    await waitFor(() => expect(document.querySelector(".previa-erro a.bt")).toBeTruthy());
    expect(recarga).not.toHaveBeenCalled();
  });

  it("depois da recarga: usa o card da tela, se ele está lá; senão um card solto com os mesmos data-*", () => {
    const a = { id: "p1", url: URL_DA_TAREFA, nome: "declaracao-DM.pdf", mime: "application/pdf" };
    const naTela = card();
    expect(cardDaPreviaDepoisDaRecarga(document, a)).toBe(naTela);
    document.body.innerHTML = "";
    const solto = cardDaPreviaDepoisDaRecarga(document, a);
    expect(solto.isConnected).toBe(false);
    expect({ ...solto.dataset }).toEqual({ act: "previa-arquivo", id: "p1", url: URL_DA_TAREFA, nome: "declaracao-DM.pdf", mime: "application/pdf" });
  });
});

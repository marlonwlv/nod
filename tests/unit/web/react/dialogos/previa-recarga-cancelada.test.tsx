import { act, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { criarRecargaPorVersaoNova } from "../../../../../web/lib/versao-nova.ts";

vi.mock("../../../../../web/lib/previa-pdf.ts", () => ({ desenhar: vi.fn(async () => ({ contagem: "1 página" })) }));
const FALHA = new TypeError("Failed to fetch dynamically imported module: https://app.nodbot.ai/assets/previa-pdf-B3CYJunt.js");
const desenharPdf = vi.mocked((await import("../../../../../web/lib/previa-pdf.ts")).desenhar);
const { abrirPreviaNoReact } = await import("../../../../../web/react/dialogos/previa-arquivo.tsx");
const { aoFalharImportDaPrevia, abrirPreviaArquivo } = await import("../../../../../web/telas/previa-arquivo.ts");
const URL_A = "/api/t/t1/agentes/b1/quadro/tarefas/k1/anexos/p1";
const card = (): HTMLElement => { document.body.innerHTML = `<button data-act="previa-arquivo" data-id="p1" data-url="${URL_A}" data-nome="d.pdf" data-mime="application/pdf">pdf</button>`; return document.querySelector<HTMLElement>("button")!; };
const pdf = () => vi.fn(async () => { await new Promise((r) => setTimeout(r, 50)); return new Response("%PDF-1.3", { status: 200, headers: { "content-length": "8" } }); });
function mem() { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; }
afterEach(() => { vi.unstubAllGlobals(); aoFalharImportDaPrevia(null); desenharPdf.mockReset(); });

function ligar(atrasoIndex: number | "nunca") {
  const recarregar = vi.fn();
  let soltar: (() => void) | null = null;
  const rec = criarRecargaPorVersaoNova({
    buscarIndex: () => new Promise((res) => { soltar = () => res('<script type="module" src="/assets/index-NOVO.js"></script>'); if (atrasoIndex !== "nunca") setTimeout(soltar, atrasoIndex); }),
    scriptAtual: () => "/assets/index-VELHO.js", storage: mem(), recarregar, agora: () => Date.now(),
  });
  const chamou = vi.fn();
  aoFalharImportDaPrevia((e, anexo, cancelado) => { chamou(); return rec(e, { tipo: "previa", anexo }, cancelado); });
  return { recarregar, chamou };
}

describe("QA-481/482: recarga da prévia por versão nova", () => {
  it("React: pessoa fecha a prévia enquanto o servidor confere a versão → a página não recarrega", async () => {
    vi.stubGlobal("fetch", pdf());
    desenharPdf.mockRejectedValue(FALHA);
    const { recarregar, chamou } = ligar(300);
    act(() => { abrirPreviaNoReact(document, card()); });
    await waitFor(() => expect(chamou).toHaveBeenCalled());
    document.querySelector(".rx-prv-host")?.dispatchEvent(new CustomEvent("rx-fechar"));
    await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
    expect(recarregar).not.toHaveBeenCalled();
  });
  it("nativa: fecha durante a conferência → não recarrega", async () => {
    vi.stubGlobal("fetch", pdf());
    desenharPdf.mockRejectedValue(FALHA);
    const { recarregar } = ligar(300);
    const d = abrirPreviaArquivo(card())!;
    await new Promise((r) => setTimeout(r, 80));
    d.close(); d.remove();
    await new Promise((r) => setTimeout(r, 500));
    expect(recarregar).not.toHaveBeenCalled();
  });
  it("React: o index nunca responde → o Não dá… aparece no teto de 15 s", { timeout: 30_000 }, async () => {
    vi.stubGlobal("fetch", pdf());
    desenharPdf.mockRejectedValue(FALHA);
    const { chamou } = ligar("nunca");
    act(() => { abrirPreviaNoReact(document, card()); });
    await waitFor(() => expect(chamou).toHaveBeenCalled());
    await act(async () => { await new Promise((r) => setTimeout(r, 16_000)); });
    expect(document.querySelector(".previa-erro")).toBeTruthy();
  });
});

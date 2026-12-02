// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { sincronizarSugestoes, sugestoesDaMencao } from "../../../web/lib/composer.ts";
import { htmlComposer } from "../../../web/telas/conversa.ts";

/**
 * QA do PR 435 (NOD-515, medido em 2026-12-02 no Chrome): a tarefa reaberta pelo recarregar desenha o campo antes de a
 * frota chegar — a lista da menção @ vazia e sem a caixa `#autocomplete` — e o campo nunca é regravado na mesma tela; o "@"
 * não sugeria ninguém. `sincronizarSugestoes` acerta os nomes e a caixa no campo que já está na tela.
 */
describe("os nomes da menção @ num campo já desenhado", () => {
  it("a frota que chega depois põe os nomes e a caixa, sem regravar o campo", () => {
    document.body.innerHTML = `<div id="composer">${htmlComposer("Mande um recado para a tarefa…", [], { tarefa: "t1" })}</div>`;
    const ta = document.getElementById("composer-texto") as HTMLTextAreaElement;
    ta.value = "@El";
    expect(document.getElementById("autocomplete")).toBeNull();
    sincronizarSugestoes(ta, ["Elis", "Caio"]);
    expect(document.getElementById("composer-texto")).toBe(ta);
    expect(ta.value).toBe("@El");
    const caixa = document.getElementById("autocomplete")!;
    expect(caixa.hidden).toBe(true);
    expect(caixa.parentElement?.classList.contains("box")).toBe(true);
    expect(sugestoesDaMencao(ta.value, 3, JSON.parse(ta.dataset.sugestoes ?? "[]") as string[])).toEqual(["Elis"]);
    // De novo, com os mesmos nomes: nada muda (nem uma segunda caixa).
    sincronizarSugestoes(ta, ["Elis", "Caio"]);
    expect(document.querySelectorAll("#autocomplete")).toHaveLength(1);
    sincronizarSugestoes(ta, []);
    expect(ta.dataset.sugestoes).toBe("[]");
  });
});

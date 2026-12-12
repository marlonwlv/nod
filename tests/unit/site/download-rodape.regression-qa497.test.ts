import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// QA-497: o "Baixar o beta" do rodapé ficava fixo em /download/mac (com o logo da Apple), então quem visitava pelo
// Windows baixava o .dmg do Mac pelo rodapé, embora o topo e os botões principais já levassem ao .exe.
const html = readFileSync(join(import.meta.dirname, "../../../site/index.html"), "utf8");
const links = [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => ({ attrs: m[1]!, corpo: m[2]! }));
const texto = (corpo: string) => corpo.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, "").trim();

describe("QA-497: todo botão genérico de baixar segue o sistema de quem visita", () => {
  it("todo link 'Baixar…' para /download/* tem data-dl (a detecção troca o destino)", () => {
    const baixar = links.filter((l) => /href="\/download\//.test(l.attrs) && /^Baixar/.test(texto(l.corpo)));
    expect(baixar.length).toBeGreaterThanOrEqual(4);
    for (const l of baixar) expect(l.attrs, texto(l.corpo)).toMatch(/data-dl="(destino|rotulo)"/);
  });

  it("o 'Baixar o beta' do rodapé tem o ícone do Windows, que o CSS mostra no lugar da maçã", () => {
    const nav = /<nav aria-label="Links do rodapé">([\s\S]*?)<\/nav>/.exec(html)![1]!;
    const rodape = [...nav.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].find((m) => texto(m[2]!) === "Baixar o beta")!;
    expect(rodape[1]).toContain('data-dl="destino"');
    expect(rodape[2]).toContain('class="wnd"');
    expect(html).toContain(".dl-windows [data-dl] .apl{display:none}.dl-windows [data-dl] .wnd{display:block}");
  });
});

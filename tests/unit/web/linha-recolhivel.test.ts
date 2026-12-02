import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Mensagem } from "../../../src/contracts/mensagem.ts";
import { ICONE, resumoRecolhivel } from "../../../web/lib/icones.ts";
import { renderCardArtefato } from "../../../web/telas/card-artefato.ts";
import { rotuloDosVencidos } from "../../../web/telas/sua-vez.ts";

/**
 * 2026-12-02 (pedido do dono: "esse toggle 'Pedido vencido' não está no design system"): as linhas recolhíveis da conversa
 * usam a .ds-recolhivel do DS — rótulo cinza e o chevron de traço depois dele, que gira 90° ao abrir — no lugar do ▸ nativo
 * do navegador e do "· ver".
 */
const ds = readFileSync("web/ds.css", "utf8");
const regra = (seletor: string): string => {
  const i = ds.indexOf(`${seletor} {`);
  expect(i, seletor).toBeGreaterThanOrEqual(0);
  return ds.slice(i, ds.indexOf("}", i));
};

describe("linha recolhível do DS", () => {
  it("o resumo é o rótulo e o chevron do DS, escondido do leitor de tela", () => {
    const html = resumoRecolhivel("3 pedidos vencidos");
    expect(html).toBe(`<span class="ds-recolhivel-rotulo">3 pedidos vencidos</span><span class="ds-recolhivel-ic" aria-hidden="true">${ICONE.chevronRecolhivel}</span>`);
    expect(ICONE.chevronRecolhivel).toContain('stroke-width="1.7"');
    expect(ICONE.chevronRecolhivel).toContain('width="14"');
    expect(html).not.toMatch(/[▸▶›]/);
  });

  it("o rótulo dos vencidos não tem mais o '· ver'", () => {
    expect(rotuloDosVencidos(1)).toBe("1 pedido vencido");
    expect(rotuloDosVencidos(4)).toBe("4 pedidos vencidos");
  });

  it("o CSS tira o ▸ nativo, gira o chevron ao abrir, tem foco visível e só usa tokens", () => {
    expect(regra(".ds-recolhivel > summary")).toContain("list-style: none");
    expect(regra(".ds-recolhivel > summary::-webkit-details-marker")).toContain("display: none");
    expect(regra(".ds-recolhivel > summary::marker")).toContain('content: ""');
    expect(regra(".ds-recolhivel[open] > summary .ds-recolhivel-ic")).toContain("rotate(90deg)");
    expect(regra(".ds-recolhivel > summary:focus-visible")).toContain("var(--focus-ring)");
    expect(regra(".ds-recolhivel > summary")).toContain("color: var(--ink-3)");
    expect(regra(".ds-recolhivel > summary:hover")).toContain("color: var(--ink-2)");
  });

  it("a versão anterior do artefato usa a mesma linha", () => {
    const m = { tenantId: "t", id: "m1", conversaId: "c", turnoId: null, kind: "artefato", texto: "", payload: null, confianca: "confiavel", parcial: false, criadoEm: 0 } as unknown as Mensagem;
    const html = renderCardArtefato(m, { kind: "artefato", artefatoId: "a1", versao: 1, titulo: "Painel" } as Parameters<typeof renderCardArtefato>[1], 2);
    expect(html).toContain(`<details class="ds-recolhivel artefato-anterior" data-disclosure="artefato-m1"><summary>${resumoRecolhivel("Versão anterior · a atual é a v2")}</summary>`);
  });

  it("no cartão do artefato o anel de foco fica por dentro: o .artefato corta o que passa da borda (overflow: hidden)", () => {
    // Medido em 2026-12-02 no Chromium: com o outline-offset 0 da .ds-recolhivel, a linha encosta nas bordas do cartão e só
    // o traço de cima do anel aparecia (parecia a borda do cabeçalho). Por dentro, o anel inteiro aparece.
    const iface = readFileSync("web/interface.css", "utf8");
    expect(iface).toMatch(/\.artefato \{[^}]*overflow: hidden/);
    const i = iface.indexOf(".ds-recolhivel.artefato-anterior > summary:focus-visible {");
    expect(i).toBeGreaterThanOrEqual(0);
    expect(iface.slice(i, iface.indexOf("}", i))).toMatch(/outline-offset: -2px/);
  });
});

describe("linha recolhível no celular", () => {
  it("o toque pega 44 px sem empurrar a linha", () => {
    const cel = readFileSync("web/celular-base.css", "utf8");
    expect(cel).toContain(".ds-recolhivel > summary { position: relative; }");
    expect(cel).toMatch(/\.ds-recolhivel > summary::after \{ content: ""; position: absolute; inset: -10px -2px; \}/);
  });

  it("no artefato a linha cresce para 44 px em vez da área invisível: aberta, ela não come o topo da versão anterior", () => {
    // Revisão do PR #433 (2026-12-02): o summary do artefato não tem margem embaixo; com o ::after de -10 px, aberto, o
    // toque nos ~9 px de cima do iframe da versão anterior caía no <summary> e fechava o <details>.
    const cel = readFileSync("web/celular-base.css", "utf8");
    expect(cel).toMatch(/\.ds-recolhivel\.artefato-anterior > summary \{[^}]*min-height: var\(--cel-alvo\)/);
    expect(cel).toMatch(/\.ds-recolhivel\.artefato-anterior > summary::after \{[^}]*content: none/);
  });
});

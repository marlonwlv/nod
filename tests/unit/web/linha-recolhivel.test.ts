import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Mensagem } from "../../../src/contracts/mensagem.ts";
import { estadoInicial } from "../../../web/estado/reducer.ts";
import { renderMensagem } from "../../../web/telas/conversa.ts";
import { ICONE_RELOGIO_LINHA, resumoRecolhivel } from "../../../web/lib/icones.ts";
import { renderCardArtefato } from "../../../web/telas/card-artefato.ts";
import { resumoDosVencidos, rotuloDosVencidos } from "../../../web/telas/sua-vez.ts";

/**
 * 2026-12-02 (pedido do dono: "esse toggle 'Pedido vencido' não está no design system"; padrão do Gil): as linhas
 * recolhíveis da conversa usam a .ds-recolhivel do DS — o padrão da linha de ferramenta: rótulo cinza e a .pensar-seta "›"
 * depois dele, que gira 90° ao abrir — no lugar do ▸ nativo do navegador e do "· ver".
 */
const ds = readFileSync("web/ds.css", "utf8");
const regra = (seletor: string): string => {
  const i = ds.indexOf(`${seletor} {`);
  expect(i, seletor).toBeGreaterThanOrEqual(0);
  return ds.slice(i, ds.indexOf("}", i));
};

describe("linha recolhível do DS", () => {
  it("o resumo é o rótulo e a seta da linha de ferramenta (.pensar-seta), escondida do leitor de tela", () => {
    const html = resumoRecolhivel("3 avisos do sistema");
    expect(html).toBe('<span class="ds-recolhivel-rotulo">3 avisos do sistema</span><span class="pensar-seta" aria-hidden="true"></span>');
    expect(html).not.toMatch(/[▸▶›]/);
  });

  it("os vencidos levam o relógio de 16 px e traço 1.6 na frente (Gil), sem o '· ver'", () => {
    expect(resumoDosVencidos(2)).toBe(`${ICONE_RELOGIO_LINHA}<span class="ds-recolhivel-rotulo">2 pedidos vencidos</span><span class="pensar-seta" aria-hidden="true"></span>`);
    expect(ICONE_RELOGIO_LINHA).toContain('width="16"');
    expect(ICONE_RELOGIO_LINHA).toContain('stroke-width="1.6"');
    expect(ICONE_RELOGIO_LINHA).toContain('class="pensar-ferr-ic"');
    expect(ICONE_RELOGIO_LINHA).toContain('aria-hidden="true"');
  });

  it("o rótulo dos vencidos não tem mais o '· ver'", () => {
    expect(rotuloDosVencidos(1)).toBe("1 pedido vencido");
    expect(rotuloDosVencidos(4)).toBe("4 pedidos vencidos");
  });

  it("o CSS tira o ▸ nativo, gira o chevron ao abrir, tem foco visível e só usa tokens", () => {
    expect(regra(".ds-recolhivel > summary")).toContain("list-style: none");
    expect(regra(".ds-recolhivel > summary::-webkit-details-marker")).toContain("display: none");
    expect(regra(".ds-recolhivel > summary::marker")).toContain('content: ""');
    expect(regra(".ds-recolhivel > summary .pensar-seta::before")).toContain('content: "›"');
    expect(regra(".ds-recolhivel[open] > summary .pensar-seta")).toContain("rotate(90deg)");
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

describe("variante da linha de ferramenta e o Limpar vencidos (Gil)", () => {
  it("os vencidos têm o corpo da .pensar-ferr: 14 px e peso 500", () => {
    const r = regra(".ds-recolhivel.ds-recolhivel-ferr > summary");
    expect(r).toContain("font-size: var(--fs-corpo)");
    expect(r).toContain("font-weight: 500");
  });

  it("'Limpar vencidos' é ghost (ink-3, 13 px, sem borda nem fundo) e só aparece com a lista aberta", () => {
    const est = readFileSync("web/estilos.css", "utf8");
    const i = est.indexOf(".dec-vencidos > .bt.dec-limpar {");
    expect(i).toBeGreaterThanOrEqual(0);
    const r = est.slice(i, est.indexOf("}", i));
    for (const d of ["border-color: transparent", "background: none", "color: var(--ink-3)", "font-size: var(--fs-corpo-2)"]) expect(r, d).toContain(d);
    expect(est).toContain(".dec-vencidos:not(:has(> details[open])) > .dec-limpar { display: none; }");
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

  it("no registro de autorização aberto o texto começa depois da área de toque: tocar na primeira linha dele não fecha o <details>", () => {
    // Revisão do PR #433 (2026-12-02, medido no Chromium a 390 px): o texto vem colado no <summary> (sem margem), e o ::after
    // de -10 px comia a primeira linha do registro; o toque nela fechava o <details>. A margem de 10 px = a área invisível.
    const cel = readFileSync("web/celular-base.css", "utf8");
    expect(cel).toMatch(/\.msg-consentimento \.ds-recolhivel\[open\] > summary \{[^}]*margin-bottom: 10px/);
  });

  it("os pedidos vencidos na conversa: o rótulo e o 'Limpar vencidos' crescem para 44 px juntos, sem a área invisível por cima", () => {
    // Revisão do PR #433 (2026-12-02, medido a 390 px): em Sua vez o mobile.css já põe 44 nos dois; na conversa o rótulo
    // tinha 24 e o ghost 28 px (a área invisível do ::after chegava a 41 e esbarrava no × do cartão de baixo).
    const cel = readFileSync("web/celular-base.css", "utf8");
    expect(cel).toMatch(/\.dec-vencidos-lista > summary \{ min-height: var\(--cel-alvo\); \}/);
    expect(cel).toMatch(/\.dec-vencidos-lista > summary::after \{ content: none; \}/);
    expect(cel).toMatch(/\.dec-vencidos > \.dec-limpar \{ min-height: var\(--cel-alvo\); \}/);
  });
  it("em coluna estreita (320 e 360 px) o 'Limpar vencidos' sai de cima do rótulo: ganha a faixa de 44 px acima da linha", () => {
    // Achado da QA do PR #433 (2026-12-02, Chromium com toque): o Limpar é absoluto à direita e o rótulo (relógio + "13 pedidos
    // vencidos" + seta, ~179 px) não encolhe; a 360 px a seta encostava no botão e a 320 px o botão ficava POR CIMA do fim do
    // rótulo e da seta — tocar para fechar a lista dispensava todos os vencidos. A 375 px (gap de 14 px) e a 390 px segue
    // tudo na mesma linha; só abaixo disso o resumo desce uma faixa e o Limpar fica sozinho em cima, à direita.
    const cel = readFileSync("web/celular-base.css", "utf8");
    expect(cel).toMatch(/\.dec-vencidos \{ container-type: inline-size; \}/);
    const i = cel.indexOf("@container (max-width: 321px) {");
    expect(i).toBeGreaterThanOrEqual(0);
    const bloco = cel.slice(i, cel.indexOf("}", cel.indexOf("}", i) + 1) + 1);
    expect(bloco).toContain(".dec-vencidos-lista[open] { padding-top: var(--cel-alvo); }");
  });
});

describe("as outras linhas recolhíveis: registro de autorização, avisos e o respiro dos vencidos (QA do PR #433, 2026-12-02)", () => {
  it("o registro de autorização (consentimento sem cartão encolhido) é a .ds-recolhivel, com o rótulo e a seta do DS", () => {
    // Mutante achado na QA: tirar a classe `ds-recolhivel` do <details> do registro não derrubava nenhum teste e a linha
    // voltava ao ▸ nativo. Fora do "pessoa" (a aprovação automática) o consentimento não encolhe e cai nesta linha.
    const autoria = { autor_tipo: "agente", autor_id: "a", sob_procuracao_de: null, conta_de_execucao: "p", executor: "catcher", locality: "local", locality_reason: "tudo_local_nesta_rodada", machine_id: null, decidido_por: "regra:modo_automatico", regra_versao: 1 };
    const m = { tenantId: "t", id: "cs1", conversaId: "c", turnoId: null, autoria, kind: "consentimento", texto: "Concedido por regra.", payload: { kind: "consentimento", conectorId: "k", slug: "agenda", capacidades: ["ler eventos", "criar evento"], naoInclui: [] }, confianca: "confiavel", parcial: false, criadoEm: 1 } as unknown as Mensagem;
    const html = renderMensagem(m, { ...estadoInicial, conectores: [] }, true);
    expect(html).toContain(`<details class="ds-recolhivel" data-disclosure="consentimento-cs1"><summary>${resumoRecolhivel("Ver registro de autorização")}</summary>`);
    expect(html).not.toMatch(/[▸▶]/);
  });

  it("a linha dos avisos do sistema é centrada e leva o rótulo de 12; a do registro, centrada na conversa limpa", () => {
    const est = readFileSync("web/estilos.css", "utf8");
    const i = est.indexOf(".ds-recolhivel.avisos-sistema > summary {");
    expect(i).toBeGreaterThanOrEqual(0);
    const r = est.slice(i, est.indexOf("}", i));
    expect(r).toContain("font-size: var(--fs-rotulo)");
    expect(r).toContain("line-height: var(--lh-rotulo)");
    const iface = readFileSync("web/interface.css", "utf8");
    expect(iface).toContain(".msg-linha > .msg-consentimento .ds-recolhivel > summary { margin-inline: auto; }");
  });

  it("aberta, a lista dos vencidos desce 8 px do resumo até os cartões", () => {
    const est = readFileSync("web/estilos.css", "utf8");
    expect(est).toContain(".dec-vencidos-lista[open] > summary { margin-bottom: 8px; }");
  });
});

import { describe, expect, it } from "vitest";
import { estadoInicial, reduzir } from "../../../web/estado/reducer.ts";
import { renderEspaco, SECOES_ESPACO } from "../../../web/telas/espaco.ts";
import type { DadosConta } from "../../../web/telas/config-conta.ts";

/**
 * ADA-252, decisão do Marlon (03/12): abrir Pessoas ou Ajustes pelo seletor do workspace mostra as Configurações de
 * sempre, com Workspace e Pessoas no topo e todas as outras seções. A revisão de 02/12 tinha trocado isso por quatro
 * destinos (Geral, Pessoas, Aprovações, Apps) e as outras seções sumiam.
 */
const conta: DadosConta = { contas: false, minhaConta: false, nome: null, email: null, senha: false, legado: false };
const avisos = { onde: "mac" as const, situacao: "ligados" as const };
const volta = { rotulo: "Início", icone: "" };
const workspaceTime = { workspace: () => '<section class="wsp-secao">Workspace</section>', pessoas: () => '<section class="wsp-secao">Pessoas</section>' };
const secoes = (h: string) => [...h.matchAll(/data-act="secao-espaco" data-secao="([^"]+)"/g)].map((m) => m[1]);

describe("ADA-252: Ajustes do workspace dentro das Configurações de sempre", () => {
  it.each([false, true])("celular=%s: Workspace e Pessoas no topo e todas as seções de sempre", (celular) => {
    const e = reduzir(estadoInicial, { tipo: "espaco", secao: "pessoas", lista: true });
    const h = renderEspaco(e, avisos, volta, { conta, contaPagina: null, tema: "sistema" as const, workspaceTime }, celular);
    const ids = secoes(h);
    expect(ids).toContain("workspace");
    expect(ids).toContain("pessoas");
    for (const s of SECOES_ESPACO) expect(ids).toContain(s.id);
    expect(h).toContain('aria-label="Seções das Configurações"');
    expect(h).not.toContain("Seções dos ajustes do workspace");
    if (!celular) expect(h).toContain('id="busca-ajustes"');
  });

  it("a seção do workspace se chama Workspace, não Geral (Geral é a seção pessoal)", () => {
    const e = reduzir(estadoInicial, { tipo: "espaco", secao: "workspace" });
    const h = renderEspaco(e, avisos, volta, { conta, contaPagina: null, tema: "sistema" as const, workspaceTime }, false);
    const botao = h.match(/<button[^>]*data-secao="workspace"[\s\S]*?<\/button>/)?.[0] ?? "";
    expect(botao).toContain("<span>Workspace</span>");
  });

  it("sem a flag (ou no Pessoal) Workspace e Pessoas não aparecem", () => {
    const e = reduzir(estadoInicial, { tipo: "espaco", secao: "geral" });
    const ids = secoes(renderEspaco(e, avisos, volta, { conta, contaPagina: null, tema: "sistema" as const }, false));
    expect(ids).not.toContain("workspace");
    expect(ids).not.toContain("pessoas");
  });
});

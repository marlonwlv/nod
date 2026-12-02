import { describe, expect, it } from "vitest";
import type { FrotaDto } from "../../../src/contracts/api.ts";
import type { Proposta } from "../../../src/contracts/conversa.ts";
import { renderCardAcesso } from "../../../web/telas/card-acesso.ts";
import { linhasPrecisa } from "../../../web/telas/rotina-precisa.ts";
import type { Conector } from "../../../src/contracts/conector.ts";
import { estadoInicial, type Estado } from "../../../web/estado/reducer.ts";
import { nivelAjustes, renderNivel } from "../../../web/telas/detalhes.ts";

const bot: FrotaDto["agentes"][number] = { tenantId: "t", id: "bot", ownerId: "p", visibility: "privado", nome: "Bot de teste", titulo: "", descricao: "", dono: "pessoa", forma: "shape-square", cor: "c-purple", fixado: false, oculto: false, confirmado: true, modelo: "m", duplicadoDe: null, criadoEm: 0, conversaId: "c", descricaoEstado: "", computadorForaDoAr: null, ultimaMensagem: null };
const slugs = ["slack", "slack--trabalho", "notion--pessoal", "custom--pessoal"];
const conectores: Conector[] = slugs.map((slug) => ({ tenantId: "t", id: `c-${slug}`, ownerId: "p", visibility: "privado", nome: `Conta ${slug}`, slug, transporte: "http", comando: null, args: [], url: "https://example.org", env: {}, declaracao: "nao-toca", habilitado: true, catalogo: [{ nome: "ler", descricao: "Ler", schema: { type: "object" }, readOnlyHint: true }], sondadoEm: 1, ultimaFalha: null, criadoEm: 0 }));
const estado: Estado = { ...estadoInicial, sessao: { tenantId: "t", pessoaId: "p" }, conectores,
  marketplace: ["slack", "notion"].map((slug) => ({ slug, nome: slug, descricao: "", categoria: "", logo: `https://example.org/${slug}.svg` })),
  concessoes: { bot: conectores.map((c) => ({ tenantId: "t", id: `g-${c.slug}`, ownerId: "p", agenteId: "bot", conectorId: c.id, capacidade: "ler", mensagemId: "m", criadoEm: 0 })) },
};

describe("XUM-30: Ajustes e detalhe do acesso", () => {
  it.each([false, true])("Ajustes (celular=%s) mostra a marca mantendo a conta no destino", (celular) => {
    const html = nivelAjustes(estado, bot, true, celular).corpo;
    expect(html.match(/marketplace\/slack\/logo/g)).toHaveLength(2);
    expect(html).toContain("marketplace/notion/logo");
    for (const slug of slugs) {
      expect(html).toContain(`Conta ${slug}`);
      expect(html).toContain(`data-origem="acesso:${slug}"`);
    }
    expect(html).toContain('app-custom--pessoal" aria-hidden="true">C</span>');
  });
  it.each(slugs)("detalhe de %s mantém nome, concessão e nível", (slug) => {
    const detalhe = renderNivel(estado, bot, true, { tipo: "acesso", id: slug });
    const html = detalhe.corpo;
    expect(html).toContain(`Conta ${slug}`);
    expect(html).toContain("só leitura");
    expect(detalhe.rodape).toContain(`g-${slug}`);
    if (slug.startsWith("custom")) expect(html).not.toContain("<img");
    else expect(html).toContain(`marketplace/${slug.split("--")[0]}/logo`);
  });
});


it.each(slugs)("cartão de acesso e rotina preservam a conta %s", (slug) => {
  const p: Proposta = { tenantId: "t", id: "pr", conversaId: "c", agenteId: "bot", kind: "acesso", estado: "pendente", criadoEm: 0,
    payload: { kind: "acesso", conector: slug, conectar: true, nivel: "leitura", capacidades: [], naoPedido: [] } };
  const semConexao = { ...estado, conectores: [] };
  const acesso = renderCardAcesso(p, undefined, semConexao);
  expect(acesso).toContain(`data-id="${slug}"`);
  const rotina: Proposta = { ...p, kind: "rotina", payload: { kind: "rotina", cron: "0 8 * * *", fusoIana: "UTC", instrucao: "Ler", fonte: "App", entregavel: "Resumo", limitesAprovacao: "Leitura", politicaSemDado: "Avisar", proximaExecucao: 0, resumo: "Todo dia", acessos: [{ conector: slug, nivel: "leitura", capacidades: [], naoPedido: [] }] } };
  const precisa = linhasPrecisa(rotina, estado);
  expect(precisa).toContain(`data-app="${slug}"`);
  for (const html of [acesso, precisa]) {
    if (slug.startsWith("custom")) expect(html).not.toContain("<img");
    else expect(html).toContain(`marketplace/${slug.split("--")[0]}/logo`);
  }
});

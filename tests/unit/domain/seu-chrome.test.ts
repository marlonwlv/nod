import { describe, expect, it } from "vitest";
import { fraseDoLugar } from "../../../src/domain/navegador-lugar.ts";
import { NOME_SEU_CHROME, turnoUsaSeuChrome } from "../../../src/domain/seu-chrome.ts";

/** ADR-208: o bot só usa o Chrome da pessoa no turno que ela mesma abriu na conversa com ele. */
describe("quando o turno pode rodar no Chrome da pessoa", () => {
  const BOT = "bot-1";
  const daConversa = { agenteId: BOT, origem: "conversa", entradaConfianca: "confiavel", sobProcuracaoDe: null };

  it("o turno da conversa dela, com entrada confiável, pode", () => {
    expect(turnoUsaSeuChrome(daConversa, BOT)).toBe(true);
    expect(turnoUsaSeuChrome({ agenteId: BOT, origem: "conversa", entradaConfianca: "confiavel" }, BOT)).toBe(true);
  });

  it("rotina, sala, pedido de outro bot e ligação seguem no navegador do bot", () => {
    for (const origem of ["rotina", "sala", "pedido", "ligacao", "gatilho", "heartbeat"]) expect(turnoUsaSeuChrome({ ...daConversa, origem }, BOT)).toBe(false);
  });

  it("entrada de fora, procuração, turno de outro bot e turno nenhum não usam", () => {
    expect(turnoUsaSeuChrome({ ...daConversa, entradaConfianca: "nao_confiavel" }, BOT)).toBe(false);
    expect(turnoUsaSeuChrome({ ...daConversa, sobProcuracaoDe: "pessoa-2" }, BOT)).toBe(false);
    expect(turnoUsaSeuChrome(daConversa, "bot-2")).toBe(false);
    expect(turnoUsaSeuChrome(null, BOT)).toBe(false);
  });

  // QA-500: a continuação da fala dela (resposta a pedir_a_pessoa, aprovação, Retomar) chega como retomada.
  it("a retomada da fala dela segue no Chrome dela; a resposta de um colega e a retomada de rotina, não", () => {
    const retomada = { agenteId: BOT, origem: "retomada", entradaConfianca: "confiavel", sobProcuracaoDe: null, profundidade: 0 };
    expect(turnoUsaSeuChrome(retomada, BOT, daConversa)).toBe(true);
    expect(turnoUsaSeuChrome({ ...retomada, profundidade: 1 }, BOT, daConversa)).toBe(false);
    expect(turnoUsaSeuChrome(retomada, BOT, { ...daConversa, origem: "rotina" })).toBe(false);
    expect(turnoUsaSeuChrome(retomada, BOT, { ...daConversa, origem: "delegacao" })).toBe(false);
    expect(turnoUsaSeuChrome(retomada, BOT, null)).toBe(false);
    expect(turnoUsaSeuChrome({ ...retomada, entradaConfianca: "nao_confiavel" }, BOT, daConversa)).toBe(false);
    expect(turnoUsaSeuChrome({ ...retomada, sobProcuracaoDe: "pessoa-2" }, BOT, daConversa)).toBe(false);
    expect(turnoUsaSeuChrome(retomada, BOT, { ...daConversa, agenteId: "bot-2" })).toBe(false);
    expect(turnoUsaSeuChrome({ ...retomada, profundidade: undefined }, BOT, daConversa)).toBe(false);
  });

  it("o lugar aparece como \"no seu Chrome\"", () => {
    expect(fraseDoLugar({ tipo: "chrome", nome: NOME_SEU_CHROME })).toBe("no seu Chrome");
  });
});

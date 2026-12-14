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

  it("o lugar aparece como \"no seu Chrome\"", () => {
    expect(fraseDoLugar({ tipo: "chrome", nome: NOME_SEU_CHROME })).toBe("no seu Chrome");
  });
});

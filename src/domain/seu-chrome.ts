/**
 * O Chrome da pessoa como lugar do navegador do bot (ADR-208). Puro.
 *
 * definido em 2026-12-14: o bot só usa o Chrome da pessoa (com as contas dela abertas) no turno que ela mesma abriu
 * na conversa com ele. Rotina, sala, pedido de colega, ligação e turno sob procuração seguem no navegador do bot: ali
 * ninguém está olhando o Chrome, e o texto que chega de fora não pode levar o bot a agir com a conta dela (ADR-026).
 * É a mesma cerca do Builders Bot para canais ("os canais passam a usar o navegador do app"), estudada em 2026-12-14.
 */

/** Como o lugar aparece nas frases ("no seu Chrome"). */
export const NOME_SEU_CHROME = "seu Chrome";

type TurnoParaOLugar = { agenteId: string; origem: string; entradaConfianca: string; sobProcuracaoDe?: string | null };

/** O turno pode rodar no Chrome da pessoa: é do bot, nasceu da conversa dela e a entrada é confiável. */
export function turnoUsaSeuChrome(turno: TurnoParaOLugar | null, agenteId: string): boolean {
  if (!turno || turno.agenteId !== agenteId) return false;
  return turno.origem === "conversa" && turno.entradaConfianca === "confiavel" && !turno.sobProcuracaoDe;
}

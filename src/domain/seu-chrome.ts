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

type TurnoParaOLugar = { agenteId: string; origem: string; entradaConfianca: string; sobProcuracaoDe?: string | null; profundidade?: number };

/**
 * O turno pode rodar no Chrome da pessoa: é do bot, nasceu da conversa dela e a entrada é confiável.
 *
 * QA-500 (2026-12-14): a continuação da fala dela também pode. A resposta a `pedir_a_pessoa`, a aprovação decidida, o
 * "Retomar" depois de uma queda e a volta do login guardado chegam como `retomada` do turno da conversa; antes o bot
 * saía do Chrome dela no meio da tarefa e seguia no próprio navegador, sem as contas dela. `raiz` é o turno que
 * começou a cadeia (turnos.raizDaCadeia). A resposta de um colega também volta como `retomada`, mas com um passe a mais
 * (profundidade > 0, ADR-063): essa segue fora, como o pedido de outro bot.
 */
export function turnoUsaSeuChrome(turno: TurnoParaOLugar | null, agenteId: string, raiz: TurnoParaOLugar | null = null): boolean {
  if (!turno || turno.agenteId !== agenteId) return false;
  if (turno.entradaConfianca !== "confiavel" || turno.sobProcuracaoDe) return false;
  if (turno.origem === "conversa") return true;
  if (turno.origem !== "retomada" || (turno.profundidade ?? 1) !== 0 || !raiz || raiz.origem !== "conversa") return false;
  return raiz.agenteId === agenteId && raiz.entradaConfianca === "confiavel" && !raiz.sobProcuracaoDe;
}

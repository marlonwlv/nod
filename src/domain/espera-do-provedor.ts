import type { CotaDaIa, EsperaDoProvedor } from "../contracts/cota.ts";
import type { IdHarness } from "../contracts/harness.ts";
import { situacaoDaIa } from "./cota-da-ia.ts";
import { nomeDaIa } from "./espera-da-cota.ts";
import { harnessFixado } from "./harness.ts";

/**
 * XUM-79 (07/12, pedido do Marlon, opções 2 e 3): o aviso da cota sai de quem de fato espera. Puro.
 *
 * - Na tarefa: a que espera a cota com a IA do turno FIXA num provedor que segura (todas as contas dele no limite, ou na
 *   reserva para o fundo novo) diz qual provedor e quando ele volta, e as saídas: outro provedor conectado e livre ("Seguir
 *   com <IA> desta vez") e, com o bot em "Uma IA só", "Pôr o bot no Automático".
 * - No bot: o bot em "Uma IA só" cujo provedor está todo no limite ganha o relógio no avatar (`relogioDoBot`).
 *
 * O Automático não espera um provedor: com outro livre o plano vai por ele, e com todos no limite a pílula do topo diz.
 */

/** O primeiro provedor conectado, diferente de `ia`, que não segura nada agora (null = nenhum). */
export function outroProvedorLivre(cota: readonly CotaDaIa[], ia: string, conectadas: readonly string[]): IdHarness | null {
  return (conectadas.find((x) => x !== ia && situacaoDaIa(cota, x) === "livre") as IdHarness | undefined) ?? null;
}

/**
 * A espera do provedor na linha da task que já espera a cota (quem chama confere a espera: `esperaDaCotaNaTela` ou a
 * retomada marcada). A IA é a do turno pendente mais antigo (a que vai rodar); sem ele, a do bot. null = Automático, ou o
 * provedor não segura (a espera é de outra coisa).
 */
export function esperaDoProvedor(p: {
  pendente: { harness: string; modelo: string } | null | undefined;
  bot: { harness: string; modelo: string } | null;
  cota: readonly CotaDaIa[];
  conectadas: readonly string[];
}): EsperaDoProvedor | null {
  const turno = p.pendente ?? p.bot;
  const ia = turno ? harnessFixado(turno.harness, turno.modelo) : null;
  const segura = ia ? p.cota.find((c) => c.ia === ia) : undefined;
  if (!ia || !segura) return null;
  const outra = outroProvedorLivre(p.cota, ia, p.conectadas);
  return {
    ia,
    nome: nomeDaIa(ia),
    voltaEm: segura.voltaEm,
    seguirCom: outra ? { ia: outra, nome: nomeDaIa(outra) } : null,
    automatico: p.bot ? harnessFixado(p.bot.harness, p.bot.modelo) !== null : false,
  };
}

/** O relógio no avatar do bot: o provedor fixo dele e quando volta. */
export type RelogioDoBot = { ia: IdHarness; nome: string; voltaEm: number };

/**
 * O relógio só no bot em "Uma IA só" cujo provedor está todo no LIMITE (a reserva de 1% ainda deixa a conversa seguir, e
 * o relógio diria que o bot parou). O bot no Automático nunca: ou segue noutra IA livre, ou a pílula do topo cobre todos.
 */
export function relogioDoBot(bot: { harness?: string | null; modelo: string }, cota: readonly CotaDaIa[]): RelogioDoBot | null {
  const ia = harnessFixado(bot.harness ?? "auto", bot.modelo);
  const segura = ia ? cota.find((c) => c.ia === ia && c.situacao === "limite") : undefined;
  return ia && segura ? { ia, nome: nomeDaIa(ia), voltaEm: segura.voltaEm } : null;
}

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

/**
 * XUM-79, caso 5 do desenho do Gil: todas as IAs conectadas no limite (a pílula do topo diz). A linha da task diz só
 * "volta às 19:21", sem saídas (não há outra IA para seguir): a fixa volta com a IA dela; o Automático, com a primeira
 * conectada que renovar. null = nada segura a IA do turno.
 */
export function voltaDaCota(p: { pendente: { harness: string; modelo: string } | null | undefined; bot: { harness: string; modelo: string } | null; cota: readonly CotaDaIa[]; conectadas: readonly string[] }): number | null {
  const turno = p.pendente ?? p.bot;
  const ia = turno ? harnessFixado(turno.harness, turno.modelo) : null;
  const voltas = p.cota.filter((c) => (ia ? c.ia === ia : p.conectadas.length === 0 || p.conectadas.includes(c.ia))).map((c) => c.voltaEm);
  return voltas.length > 0 ? Math.min(...voltas) : null;
}

/** O relógio no avatar do bot: o provedor fixo dele, quando volta e o outro provedor livre ("Seguir com <IA> desta vez"). */
export type RelogioDoBot = { ia: IdHarness; nome: string; voltaEm: number; seguirCom: { ia: IdHarness; nome: string } | null };

/**
 * O relógio só no bot em "Uma IA só" cujo provedor está todo no LIMITE (a reserva de 1% ainda deixa a conversa seguir, e
 * o relógio diria que o bot parou). O bot no Automático nunca: ou segue noutra IA livre, ou a pílula do topo cobre todos.
 */
export function relogioDoBot(bot: { harness?: string | null; modelo: string }, cota: readonly CotaDaIa[], conectadas: readonly string[] = []): RelogioDoBot | null {
  const ia = harnessFixado(bot.harness ?? "auto", bot.modelo);
  const segura = ia ? cota.find((c) => c.ia === ia && c.situacao === "limite") : undefined;
  if (!ia || !segura) return null;
  const outra = outroProvedorLivre(cota, ia, conectadas);
  return { ia, nome: nomeDaIa(ia), voltaEm: segura.voltaEm, seguirCom: outra ? { ia: outra, nome: nomeDaIa(outra) } : null };
}

/** XUM-79 (6b): a nota na conversa da tarefa que seguiu noutra IA só desta vez. */
export function fraseDestaVez(p: { de: string; para: string; ate: string | null }): string {
  return `${p.de} no limite${p.ate ? ` ${p.ate}` : ""} → seguindo no ${p.para} só nesta tarefa · as próximas voltam ao ${p.de}`;
}

/** XUM-79 (7): a nota na conversa do bot que saiu de "Uma IA só" pelo aviso da cota. */
export function fraseNoAutomatico(p: { bot: string; para: string | null }): string {
  return `${p.bot} agora no Automático → ${p.para ? `seguindo no ${p.para} · ` : ""}usa a IA que tiver saldo`;
}

/**
 * XUM-79 (6): a tarefa aberta do bot fixo cuja IA está no limite roda (ou vai rodar) noutra IA só desta vez — o turno
 * pendente fixado noutra IA ou, sem pendente, a sessão da tarefa noutra IA com turno vivo. null = roda na IA do bot.
 */
export function destaVezNa(p: { bot: { harness: string; modelo: string } | null; pendente: { harness: string; modelo: string } | null | undefined; sessaoHarness: string | null; vivo: boolean; cota: readonly CotaDaIa[] }): { ia: IdHarness; nome: string } | null {
  const doBot = p.bot ? harnessFixado(p.bot.harness, p.bot.modelo) : null;
  if (!doBot || !p.cota.some((c) => c.ia === doBot)) return null;
  const agora = p.pendente ? harnessFixado(p.pendente.harness, p.pendente.modelo) : p.vivo ? (p.sessaoHarness as IdHarness | null) : null;
  return agora && agora !== doBot ? { ia: agora, nome: nomeDaIa(agora) } : null;
}

/**
 * ADR-200, Opção A (D1): quem fala com o bot no Slack e onde. Pessoas e canais do Slack ficam separados das pessoas do
 * nod. Puro.
 */
export type QuemFala = "time" | "escolhidas" | "so_eu";
export type OndeFala = "workspace" | "alguns_canais";
export type ModoResposta = "so_mencoes" | "seguir_thread";

export type RegrasDeAcesso = {
  quemFala: QuemFala;
  ondeFala: OndeFala;
  /** Ids do Slack (U…) liberados; vale em `escolhidas` e também para quem o dono liberou pelo card C2. */
  pessoasLiberadas: readonly string[];
  /** Ids de canal (C…/G…) liberados quando `ondeFala = alguns_canais`. DM não é canal: vale a regra de pessoa. */
  canaisLiberados: readonly string[];
  /** O usuário do Slack de quem instalou (o dono), que sempre fala. */
  slackDoDono: string | null;
};

export const ACESSO_PADRAO: Omit<RegrasDeAcesso, "slackDoDono"> = {
  quemFala: "so_eu",
  ondeFala: "workspace",
  pessoasLiberadas: [],
  canaisLiberados: [],
};

export type DecisaoDeAcesso =
  | { tipo: "pode" }
  /** A pessoa não tem acesso: C1 na thread e C2 no nod do dono. */
  | { tipo: "pedir_liberacao" }
  /** O canal não está liberado: o bot não responde nem pede nada (o dono escolheu onde ele fala). */
  | { tipo: "canal_fora" };

export function decidirAcesso(r: RegrasDeAcesso, quem: string, canal: { id: string; dm: boolean }): DecisaoDeAcesso {
  if (!canal.dm && r.ondeFala === "alguns_canais" && !r.canaisLiberados.includes(canal.id)) return { tipo: "canal_fora" };
  if (r.slackDoDono !== null && quem === r.slackDoDono) return { tipo: "pode" };
  if (r.quemFala === "time") return { tipo: "pode" };
  if (r.pessoasLiberadas.includes(quem)) return { tipo: "pode" };
  return { tipo: "pedir_liberacao" };
}

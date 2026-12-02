/** ADA-339: o repouso de cada forma, lido do motor da web (o mesmo quadro parado que o mascote pinta). */
import { BotEngine } from "../../web/vendor/bloub/engine.ts";
import { SHAPE_BY_ID } from "../../web/vendor/bloub/skins.ts";
import { expressaoMascote } from "../../web/lib/mascote-pose.ts";
import { FORMAS_BLOUB } from "../../web/lib/mascote-catalogo.ts";
import type { FormaAgente } from "../../src/contracts/agente.ts";
import type { FormaDoIcone } from "../../src/domain/slack/formas-do-icone.ts";

/** Bem depois do fundo mais longo do catálogo: o quadro de repouso assentado. */
const ASSENTADO_S = 10;

export function formasDoMotor(): Record<FormaAgente, FormaDoIcone> {
  const saida = {} as Record<FormaAgente, FormaDoIcone>;
  for (const [forma, id] of Object.entries(FORMAS_BLOUB) as [FormaAgente, string][]) {
    const f = new BotEngine(100, "idle", SHAPE_BY_ID.get(id as never)!.radii, expressaoMascote(null)).sample(ASSENTADO_S, false);
    saida[forma] = {
      corpo: f.bodyPath,
      olhos: f.eyes.filter((o) => o.alpha > 0).map((o) => ({ d: o.d, matriz: o.matrix.replace(/^matrix\(|\)$/g, "").split(",").map(Number) as FormaDoIcone["olhos"][number]["matriz"] })),
    };
  }
  return saida;
}

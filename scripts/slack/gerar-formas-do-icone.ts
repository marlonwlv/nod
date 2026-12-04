/**
 * ADA-341: gera src/domain/slack/formas-do-icone.ts, o personagem parado (repouso) de cada forma, para o servidor
 * desenhar o ícone do app do Slack sem o motor da web. Rode de novo quando o motor (web/vendor/bloub) ou a pose de
 * repouso (web/lib/mascote-pose.ts) mudarem: `node scripts/slack/gerar-formas-do-icone.ts`. O teste
 * tests/unit/domain/slack/icone.test.ts falha se o arquivo gerado divergir do motor.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { formasDoMotor } from "./formas-do-motor.ts";

const destino = fileURLToPath(new URL("../../src/domain/slack/formas-do-icone.ts", import.meta.url));
const formas = formasDoMotor();
const linhas = Object.entries(formas).map(([forma, f]) => `  "${forma}": ${JSON.stringify(f)},`);
writeFileSync(destino, `/**
 * GERADO por scripts/slack/gerar-formas-do-icone.ts (não edite à mão): o personagem do nod parado (repouso), por forma,
 * no espaço do motor (corpo de raio 100 em volta de 0,0). \`corpo\` é o path do corpo; \`olhos\`, os vazados, cada um com a
 * matriz SVG (a, b, c, d, e, f).
 */
import type { FormaAgente } from "../../contracts/agente.ts";

export type FormaDoIcone = { corpo: string; olhos: { d: string; matriz: [number, number, number, number, number, number] }[] };

export const FORMAS_DO_ICONE: Record<FormaAgente, FormaDoIcone> = {
${linhas.join("\n")}
};
`);
process.stdout.write(`gravado ${destino}\n`);

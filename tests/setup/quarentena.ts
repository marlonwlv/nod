import { relative } from "node:path";
import { beforeEach } from "vitest";
import { QUARENTENA } from "../quarentena.ts";
import { modoDaQuarentena, nomeCompleto, papelNaQuarentena } from "../helpers/quarentena.ts";

/**
 * Quarentena (tests/quarentena.ts). Na CI, nos passos obrigatórios, o teste da lista é pulado com a issue na nota; no
 * passo "Quarentena (não bloqueia)" (`NOD_QUARENTENA=so`) só ele roda. Fora da CI nada muda: quem mexe vê o teste.
 */
const modo = modoDaQuarentena(process.env);

if (modo !== "desligada") {
  beforeEach((ctx) => {
    const arquivo = relative(process.cwd(), ctx.task.file.filepath).split("\\").join("/");
    const papel = papelNaQuarentena(QUARENTENA, modo, arquivo, nomeCompleto(ctx.task));
    if (papel.pular) ctx.skip(papel.nota);
  });
}

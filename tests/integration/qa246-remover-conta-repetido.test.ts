import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import type { ContaAnunciada } from "../../src/contracts/contas-ia.ts";
import { removerConta } from "../../src/use-cases/contas-ia.ts";
import { depsSobre } from "../helpers/deps-l7.ts";
import { PESSOA_ANA, PESSOA_MARLON, TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

/**
 * QA-246: "Remover conta" em duas abas (ou o DELETE repetido pelo MCP) dava 404 na segunda, com a conta já removida; a
 * tela mostrava "Não deu para fazer isso agora. Tente de novo." Remover de novo é sucesso; a conta de outra pessoa
 * continua "não encontrada".
 */
const MARLON = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_MARLON };
const ANA = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_ANA };
const AGORA = Date.now();
const anuncio = (n: number): ContaAnunciada => ({ impressao: n.toString(16).padStart(64, "0"), ia: "claude-cli", estado: "pronta", plano: "Max", corporativa: false, logadaEm: AGORA - 60_000 });

describeIntegracao("QA-246: remover a mesma conta de IA de novo", () => {
  it("a segunda remoção é sucesso, guarda a primeira data e não devolve a conta à lista", async () => {
    await withRollback(MARLON, async (trx) => {
      const { deps: d } = depsSobre(trx, MARLON);
      await d.repos.contasIa.doAnuncio(randomUUID(), [anuncio(1), anuncio(2)], AGORA);
      const [, b] = (await d.repos.contasIa.listar()).contas;
      await removerConta(d, b!.id);
      await expect(removerConta(d, b!.id)).resolves.toBeUndefined();
      expect(await d.repos.contasIa.remover(b!.id, AGORA + 60_000)).toBe(true);
      const depois = (await d.repos.contasIa.listar()).contas.find((c) => c.id === b!.id);
      expect(depois?.removidaEm ?? null).not.toBeNull();
      expect((await d.repos.contasIa.listar()).contas.filter((c) => c.removidaEm === null)).toHaveLength(1);
    });
  });

  it("conta que não existe ou é de outra pessoa segue 404", async () => {
    await withRollback(MARLON, async (trx) => {
      const { deps: d } = depsSobre(trx, MARLON);
      await d.repos.contasIa.doAnuncio(randomUUID(), [anuncio(3)], AGORA);
      const [c] = (await d.repos.contasIa.listar()).contas;
      await expect(removerConta(d, randomUUID())).rejects.toMatchObject({ codigo: "nao_encontrado" });
      const { deps: daAna } = depsSobre(trx, ANA);
      await expect(removerConta(daAna, c!.id)).rejects.toMatchObject({ codigo: "nao_encontrado" });
    });
  });
});

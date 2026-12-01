import { createHash, randomBytes } from "node:crypto";
import { expect, it } from "vitest";
import { vincularEscopo } from "../../src/db/tx.ts";
import type { Tx } from "../../src/shared/types.ts";
import { depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { PESSOA_ANA, PESSOA_MARLON, TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

/**
 * ADR-200 (0189) no SQL: um app do Slack vivo por bot, a thread que vira conversa uma vez só, o dedupe dos reenvios
 * do Slack, os canais e as pessoas liberados. RLS: a Ana não vê o app do Marlon.
 */
const MARLON = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_MARLON };
const ANA = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_ANA };
const AGORA = Date.parse("2026-12-01T12:00:00Z");
const H = 3_600_000;

const hashNovo = () => createHash("sha256").update(randomBytes(32)).digest();

async function montar(trx: Tx) {
  const { agenteId, conversaId } = await agenteComConversa(trx, MARLON, { nome: "Elis" });
  const { repos } = depsSobre(trx, MARLON);
  const hash = hashNovo();
  const app = await repos.slack.criarApp({ agenteId, prefixo: "abcdefgh", hash }, AGORA);
  if (!app) throw new Error("app");
  return { repos, app, hash, agenteId, conversaId };
}

async function tenta(trx: Tx, sql: () => Promise<unknown>): Promise<string> {
  await trx`savepoint slack`;
  try {
    await sql();
    await trx`release savepoint slack`;
    return "gravou";
  } catch (e) {
    await trx`rollback to savepoint slack`;
    return (e as { constraint_name?: string }).constraint_name ?? String(e);
  }
}

describeIntegracao("bot no Slack: app, threads, eventos e acesso (ADR-200)", () => {
  it("um app vivo por bot; o hash acha o app; remover libera um novo", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      expect(m.app).toMatchObject({ agenteId: m.agenteId, estado: "criando", quemFala: "so_eu", ondeFala: "workspace", modoResposta: "so_mencoes" });
      expect(await tenta(trx, () => m.repos.slack.criarApp({ agenteId: m.agenteId, prefixo: "zzzzzzzz", hash: hashNovo() }, AGORA))).toBe("slack_apps_um_vivo");

      const achado = await m.repos.slack.appPorHash(m.hash, { travar: true });
      expect(achado?.id).toBe(m.app.id);
      expect(await m.repos.slack.appPorHash(hashNovo())).toBeNull();

      const mudado = await m.repos.slack.mudarApp(m.app.id, { estado: "conectado", teamId: "T1", botUserId: "UBOT", escopos: ["chat:write"], quemFala: "time" });
      expect(mudado).toMatchObject({ estado: "conectado", teamId: "T1", botUserId: "UBOT", escopos: ["chat:write"], quemFala: "time" });

      expect(await m.repos.slack.removerApp(m.app.id, AGORA)).toBe(true);
      expect(await m.repos.slack.removerApp(m.app.id, AGORA)).toBe(false);
      expect(await m.repos.slack.appVivoDoAgente(m.agenteId)).toBeNull();
      expect(await m.repos.slack.criarApp({ agenteId: m.agenteId, prefixo: "novo1234", hash: hashNovo() }, AGORA)).not.toBeNull();
    });
  });

  it("o banco recusa estado, modo e hash fora do formato", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      expect(await tenta(trx, () => trx`update slack_apps set estado = 'ligado' where id = ${m.app.id}`)).toBe("slack_apps_estado");
      expect(await tenta(trx, () => trx`update slack_apps set modo_resposta = 'tudo' where id = ${m.app.id}`)).toBe("slack_apps_modo");
      expect(await tenta(trx, () => trx`update slack_apps set hash = ${Buffer.from("curto")} where id = ${m.app.id}`)).toBe("slack_apps_hash_tamanho");
    });
  });

  it("a thread vira conversa uma vez só: o segundo ligar devolve null e a releitura acha a que ganhou", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const t = { appId: m.app.id, canalId: "C1", chaveThread: "100.1", conversaId: m.conversaId, dm: false, canalNome: "produto" };
      const primeira = await m.repos.slack.ligarThread(t);
      expect(primeira).toMatchObject({ canalId: "C1", chaveThread: "100.1", canalNome: "produto" });
      expect(await m.repos.slack.ligarThread(t)).toBeNull();
      expect((await m.repos.slack.thread(m.app.id, "C1", "100.1"))?.id).toBe(primeira?.id);
      expect((await m.repos.slack.threadDaConversa(m.conversaId))?.id).toBe(primeira?.id);
      expect(await m.repos.slack.thread(m.app.id, "C1", "999.9")).toBeNull();
    });
  });

  it("o dedupe dos reenvios: o mesmo event_id grava uma vez; a poda tira os de mais de 72 h", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      expect(await m.repos.slack.registrarEvento(m.app.id, "Ev1", "rodou", AGORA - 80 * H)).toBe(true);
      expect(await m.repos.slack.registrarEvento(m.app.id, "Ev1", "rodou", AGORA)).toBe(false);
      expect(await m.repos.slack.registrarEvento(m.app.id, "Ev2", "ignorado", AGORA)).toBe(true);
      expect(await m.repos.slack.podarEventos(m.app.id, AGORA)).toBe(1);
      expect(await m.repos.slack.registrarEvento(m.app.id, "Ev2", "rodou", AGORA)).toBe(false);
      expect(await m.repos.slack.registrarEvento(m.app.id, "Ev1", "rodou", AGORA)).toBe(true);
    });
  });

  it("canais trocam a lista inteira; pessoas liberadas são idempotentes", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      await m.repos.slack.definirCanais(m.app.id, [{ canalId: "C1", nome: "produto", privado: false }, { canalId: "G2", nome: "diretoria", privado: true }]);
      expect((await m.repos.slack.canais(m.app.id)).map((c) => c.canalId).sort()).toEqual(["C1", "G2"]);
      await m.repos.slack.definirCanais(m.app.id, [{ canalId: "C1", nome: "produto-novo", privado: false }]);
      expect(await m.repos.slack.canais(m.app.id)).toEqual([{ canalId: "C1", nome: "produto-novo", privado: false }]);

      await m.repos.slack.liberarPessoa(m.app.id, { slackUserId: "UDANIEL", nome: "Daniel" }, AGORA);
      await m.repos.slack.liberarPessoa(m.app.id, { slackUserId: "UDANIEL", nome: "Daniel S." }, AGORA);
      expect(await m.repos.slack.pessoas(m.app.id)).toMatchObject([{ slackUserId: "UDANIEL", nome: "Daniel S." }]);
      expect(await m.repos.slack.tirarPessoa(m.app.id, "UDANIEL")).toBe(true);
      expect(await m.repos.slack.pessoas(m.app.id)).toEqual([]);
    });
  });

  it("RLS: a Ana não vê nem acha pelo hash o app do Marlon", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      await vincularEscopo(trx, ANA);
      const { repos } = depsSobre(trx, ANA);
      expect(await repos.slack.appPorHash(m.hash)).toBeNull();
      expect(await repos.slack.appVivoDoAgente(m.agenteId)).toBeNull();
      expect(await repos.slack.appsVivos()).toEqual([]);
    });
  });
});

import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { vincularEscopo } from "../../src/db/tx.ts";
import type { Escopo, Tx } from "../../src/shared/types.ts";
import { gerirCanvas } from "../../src/use-cases/gerir-canvas.ts";
import { db } from "../helpers/db.ts";
import { dbDono } from "../helpers/db-dono.ts";
import { depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

/**
 * QA r424 (QA-352): o bot repete a mesma chamada do gerir_canvas (chamadas paralelas do modelo, retry depois de timeout),
 * cada uma na própria transação. Antes: publicar sem issue criava um canvas por chamada, com issue gravava uma versão igual
 * (e a terceira voltava "já existe… corrija"), comentar empilhava pinos iguais e listar {mostrar} um card por chamada.
 */
const PESSOA: Escopo = { tenantId: TENANT_PADRAO, pessoaId: randomUUID() };
const ids = { agentes: [] as string[], conversas: [] as string[] };

async function tx<T>(fn: (trx: Tx) => Promise<T>): Promise<T> {
  const caixa: { valor?: T } = {};
  await db.begin(async (trx) => {
    await vincularEscopo(trx, PESSOA);
    await trx`set local lock_timeout = '10s'`;
    caixa.valor = await fn(trx);
  });
  return caixa.valor as T;
}

const CONTEUDO = { titulo: "Onboarding", jornadas: [{ titulo: "Entrar", telas: [{ id: "J1-1", titulo: "Login", html: "<p>login</p>" }, { id: "J1-2", titulo: "Senha", html: "<p>senha</p>" }] }] };
type Ctx = { turnoId: string; agenteId: string; conversaId: string };

async function preparar(): Promise<Ctx> {
  return tx(async (trx) => {
    const { deps: d } = depsSobre(trx, PESSOA);
    const bot = await agenteComConversa(trx, PESSOA, { nome: "Gil" });
    ids.agentes.push(bot.agenteId);
    ids.conversas.push(bot.conversaId);
    await d.repos.canvas.instalar();
    await d.repos.canvas.definirNivel(bot.agenteId, "criar_publicar");
    const turno = await d.repos.turnos.enfileirar({ executor: "catcher", conversaId: bot.conversaId, agenteId: bot.agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "pedido", entradaConfianca: "confiavel", modelo: "auto" });
    if (!turno) throw new Error("turno");
    return { turnoId: turno.id, agenteId: bot.agenteId, conversaId: bot.conversaId };
  });
}
const chamar = (ctx: Ctx, args: Record<string, unknown>) =>
  tx(async (trx) => (await gerirCanvas(depsSobre(trx, PESSOA).deps, { ...ctx, ...args } as Parameters<typeof gerirCanvas>[1])).data as { ok: boolean; erro?: string });
const juntas = (n: number, ctx: Ctx, args: Record<string, unknown>) => Promise.all(Array.from({ length: n }, () => chamar(ctx, args)));
const contar = (ctx: Ctx) =>
  tx(async (trx) => {
    const [a] = await trx<{ n: number; v: number }[]>`select count(*)::int n, coalesce(max(versao_atual), 0)::int v from canvas where agente_id = ${ctx.agenteId}`;
    const [b] = await trx<{ n: number }[]>`select count(*)::int n from canvas_comentarios k join canvas c on c.id = k.canvas_id where c.agente_id = ${ctx.agenteId}`;
    const [m] = await trx<{ n: number }[]>`select count(*)::int n from mensagens where conversa_id = ${ctx.conversaId} and kind = 'sistema'`;
    return { canvas: a!.n, versao: a!.v, comentarios: b!.n, cards: m!.n };
  });

describeIntegracao("QA r424: gerir_canvas repetido", () => {
  afterEach(async () => {
    await tx((trx) => trx`delete from canvas where owner_id = ${PESSOA.pessoaId}`);
    await limparPessoaE2E(db, dbDono, PESSOA, ids);
  });

  it("publicar sem issue três vezes juntas e mais uma depois: um canvas, uma versão, um card", async () => {
    const ctx = await preparar();
    const rs = [...(await juntas(3, ctx, { op: "publicar", conteudo: CONTEUDO })), await chamar(ctx, { op: "publicar", conteudo: CONTEUDO })];
    expect(rs.every((r) => r.ok)).toBe(true);
    expect(await contar(ctx)).toMatchObject({ canvas: 1, versao: 1, cards: 1 });
  });

  it("publicar com issue nova três vezes juntas: todas ok, um canvas na v1", async () => {
    const ctx = await preparar();
    const rs = await juntas(3, ctx, { op: "publicar", conteudo: { ...CONTEUDO, issue: "QA-424" } });
    expect(rs.map((r) => r.ok)).toEqual([true, true, true]);
    expect(await contar(ctx)).toMatchObject({ canvas: 1, versao: 1, cards: 1 });
  });

  it("conteúdo diferente segue criando versão nova", async () => {
    const ctx = await preparar();
    await chamar(ctx, { op: "publicar", conteudo: { ...CONTEUDO, issue: "QA-424" } });
    await chamar(ctx, { op: "publicar", canvas: "QA-424", conteudo: { ...CONTEUDO, jornadas: [{ ...CONTEUDO.jornadas[0]!, titulo: "Entrar (v2)" }] } });
    expect(await contar(ctx)).toMatchObject({ canvas: 1, versao: 2, cards: 2 });
  });

  it("o mesmo comentário três vezes juntas e mais uma depois: um pino só; texto diferente entra", async () => {
    const ctx = await preparar();
    await chamar(ctx, { op: "publicar", conteudo: { ...CONTEUDO, issue: "QA-424" } });
    const pino = { op: "comentar", canvas: "QA-424", endereco: "#J1-1", tipo: "pino", x: 0.5, y: 0.5, texto: "ajustei o botão" };
    const rs = [...(await juntas(3, ctx, pino)), await chamar(ctx, pino)];
    expect(rs.every((r) => r.ok)).toBe(true);
    expect((await contar(ctx)).comentarios).toBe(1);
    await chamar(ctx, { ...pino, texto: "e o rodapé" });
    expect((await contar(ctx)).comentarios).toBe(2);
  });

  it("listar {mostrar} três vezes juntas e mais uma depois no mesmo turno: um card de lista", async () => {
    const ctx = await preparar();
    await chamar(ctx, { op: "publicar", conteudo: { ...CONTEUDO, issue: "QA-424" } });
    const antes = (await contar(ctx)).cards;
    const rs = [...(await juntas(3, ctx, { op: "listar", mostrar: true })), await chamar(ctx, { op: "listar", mostrar: true })];
    expect(rs.every((r) => r.ok)).toBe(true);
    expect((await contar(ctx)).cards - antes).toBe(1);
  });
});

import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { vincularEscopo } from "../../src/db/tx.ts";
import type { Tx } from "../../src/shared/types.ts";
import { criarSala } from "../../src/use-cases/criar-sala.ts";
import { passar } from "../../src/use-cases/passar.ts";
import { postarNaSala } from "../../src/use-cases/postar-na-sala.ts";
import { db } from "../helpers/db.ts";
import { dbDono } from "../helpers/db-dono.ts";
import { contexto, depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";

/**
 * QA-379 (r451): o mesmo `passar` repetido no turno (retry depois de timeout, ou chamadas iguais em paralelo).
 * Antes, cada chamada gravava outro "⏭ Vera passou a vez" na sala, e em paralelo, sendo o último passe da rodada,
 * cada chamada via a rodada aberta e escrevia de novo "A rodada assentou". Linhas COMMITADAS de uma pessoa nova.
 */
const PESSOA = { tenantId: TENANT_PADRAO, pessoaId: randomUUID() };
const AGORA = Date.parse("2026-12-08T18:00:00Z");

async function escopado<T>(fn: (trx: Tx) => Promise<T>): Promise<T> {
  const caixa: { valor?: T } = {};
  await db.begin(async (trx) => {
    await vincularEscopo(trx, PESSOA);
    await trx`set local lock_timeout = '10s'`;
    caixa.valor = await fn(trx);
  });
  return caixa.valor as T;
}

afterEach(async () => {
  const pessoaId = PESSOA.pessoaId;
  PESSOA.pessoaId = randomUUID();
  for (const t of ["nativas_idempotencia", "eventos", "vez_na_sala", "mensagens", "turnos", "sala_membros", "salas", "conversas", "agentes"]) {
    await dbDono`delete from ${dbDono(t)} where tenant_id = ${PESSOA.tenantId} and owner_id = ${pessoaId}`.catch(() => undefined);
  }
});

async function salaComDois() {
  return escopado(async (trx) => {
    const vera = await agenteComConversa(trx, PESSOA, { nome: "Vera" });
    const tuca = await agenteComConversa(trx, PESSOA, { nome: "Tuca" });
    const { deps } = depsSobre(trx, PESSOA, { agora: () => AGORA });
    const s = await criarSala(deps, { nome: "r451", agenteIds: [vera.agenteId, tuca.agenteId] });
    const post = await postarNaSala(deps, { salaId: s.data.sala.id, texto: "@Vera @Tuca alguém tem algo?" });
    const turnoDe = (id: string) => post.data.turnos.find((t) => t.agenteId === id)?.id ?? "";
    return { conversaId: s.data.conversa.id, vera: vera.agenteId, tuca: tuca.agenteId, turnoVera: turnoDe(vera.agenteId), turnoTuca: turnoDe(tuca.agenteId) };
  });
}

type Fx = Awaited<ReturnType<typeof salaComDois>>;
const chamar = (fx: Fx, agenteId: string, turnoId: string) =>
  escopado((trx) => passar(depsSobre(trx, PESSOA, { agora: () => AGORA }).deps, { ...contexto(agenteId, fx.conversaId, turnoId), motivo: "passei_sem_nada_a_dizer" }));

const estado = (fx: Fx) =>
  escopado(async (trx) => {
    const ms = await depsSobre(trx, PESSOA).repos.mensagens.listarDaConversa(fx.conversaId, 500);
    return {
      passesVera: ms.filter((m) => m.kind === "passe" && m.autoria.autor_id === fx.vera).length,
      assentou: ms.filter((m) => m.kind === "sistema" && m.texto.startsWith("A rodada assentou")).length,
    };
  });

describeIntegracao("QA r451: passar repetido no mesmo turno (conexões reais)", () => {
  it("Tuca passa; Vera repete o passe 3× em série: um passe dela e um 'assentou'", async () => {
    const fx = await salaComDois();
    await chamar(fx, fx.tuca, fx.turnoTuca);
    for (let i = 0; i < 3; i++) await chamar(fx, fx.vera, fx.turnoVera);
    expect(await estado(fx)).toEqual({ passesVera: 1, assentou: 1 });
  });

  it("Tuca passa; Vera repete o passe 3× em paralelo: um passe dela e um 'assentou'", async () => {
    const fx = await salaComDois();
    await chamar(fx, fx.tuca, fx.turnoTuca);
    await Promise.all([1, 2, 3].map(() => chamar(fx, fx.vera, fx.turnoVera)));
    expect(await estado(fx)).toEqual({ passesVera: 1, assentou: 1 });
  });

  it("outro motivo no mesmo turno ainda grava outro passe", async () => {
    const fx = await salaComDois();
    await chamar(fx, fx.vera, fx.turnoVera);
    await escopado((trx) => passar(depsSobre(trx, PESSOA, { agora: () => AGORA }).deps, { ...contexto(fx.vera, fx.conversaId, fx.turnoVera), motivo: "cota_esgotada" }));
    expect((await estado(fx)).passesVera).toBe(2);
  });
});

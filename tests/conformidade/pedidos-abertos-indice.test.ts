import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, expect, it } from "vitest";
import { migrar } from "../../src/db/migrar.ts";
import { pedidosDeColegaRepo } from "../../src/repositories/pedidos-de-colega.repo.ts";
import { describeIntegracao } from "../helpers/integracao.ts";

/**
 * NOD-362, provado num banco NOVO (XUM-45, CI do PR #505 de 2026-12-10, run 48466680143; a mesma falha caiu na main em
 * 2026-12-03, run 47044845074): `pedidosDeColega.abertos` confere se a task do pedido acabou buscando `trabalhos` pela PK
 * (tenant_id, id), com o id na Index Cond, e não varre o tenant.
 *
 * O teste de integração roda como nod_app, que não é dono da tabela: o ANALYZE só avisa e pula. Sem estatísticas o
 * planejador estima 1 linha em `trabalhos` e o anti join não usa o id: varre o tenant pelo índice que começa por
 * tenant_id e parecer mais barato, e qual é depende só da altura de cada btree (a PK de uuid aleatório incha com os
 * rollbacks em paralelo). Reproduzido em 2026-12-10: com a PK inchada e `trabalhos_por_conversa` reconstruído, ele usa
 * `trabalhos_por_conversa` sempre. Nem o volume na transação resolve: depois que o autovacuum grava reltuples = 0 com
 * páginas mortas, a densidade é zero e as linhas da transação não aparecem para o planejador.
 *
 * Aqui o banco é próprio, criado e migrado como nod_dono (o mesmo mecanismo de mudou-de-quadro-indice), semeado com o
 * histórico de um tenant em produção (milhares de tasks e turnos, falas comuns) e o dono roda o ANALYZE. A consulta é a
 * do repositório, de verdade, contada pelos scans da própria transação. O banco é apagado no afterAll.
 */
type Sql = postgres.Sql;

const DIR = fileURLToPath(new URL("../../src/db/migrations/", import.meta.url));
const BANCO = `nod_abertos_${process.pid}_${randomBytes(4).toString("hex")}`;
const HORA = 3_600_000;

describeIntegracao("NOD-362: abertos busca trabalhos pela PK com o id na condição (banco novo, com ANALYZE do dono)", () => {
  let admin: Sql | undefined;
  let sql: Sql | undefined;

  beforeAll(async () => {
    const urlDono = process.env.DATABASE_URL_DONO;
    if (!urlDono) throw new Error("DATABASE_URL_DONO ausente: o teste cria um banco descartável como nod_dono");
    admin = postgres(urlDono, { prepare: false, max: 1, onnotice: () => {} });
    // Nome gerado aqui (só [a-z0-9_]): CREATE DATABASE não aceita parâmetro.
    await admin.unsafe(`create database ${BANCO}`);
    const url = new URL(urlDono);
    url.pathname = `/${BANCO}`;
    await migrar(url.toString(), DIR);
    sql = postgres(url.toString(), { prepare: false, max: 1, onnotice: () => {} });
  }, 180_000);

  afterAll(async () => {
    await sql?.end({ timeout: 2 });
    await admin?.unsafe(`drop database if exists ${BANCO} with (force)`);
    await admin?.end({ timeout: 2 });
  }, 60_000);

  it("com e sem `de`: trabalhos_pkey lê só o trabalho do pedido (não o tenant), pelos índices da 0115, sem varrer turnos nem trabalhos", async () => {
    if (!sql) throw new Error("banco descartável não foi criado");
    // O banco é descartável: o dono semeia direto, sem FORCE RLS, sem as FKs de escopo e sem os gatilhos de turno/mensagem.
    for (const t of ["mensagens", "turnos", "trabalhos"]) {
      await sql.unsafe(`alter table ${t} no force row level security`);
      await sql.unsafe(`alter table ${t} disable trigger user`);
      for (const fk of await sql<{ conname: string }[]>`select conname from pg_constraint where conrelid = ${t}::regclass and contype = 'f'`) {
        await sql.unsafe(`alter table ${t} drop constraint ${fk.conname}`);
      }
    }
    const tenant = randomUUID();
    const dono = randomUUID();
    const agora = Date.now();
    const de = randomUUID();
    const para = randomUUID();
    const conversa = randomUUID();

    // Histórico: 20 mil tasks (quase todas acabadas) em 200 conversas e 20 mil turnos concluídos ligados a elas.
    await sql`
      insert into trabalhos (tenant_id, owner_id, visibility, agente_id, conversa_id, titulo, origem, estado, terminado_em, criado_em)
      select ${tenant}::uuid, ${dono}::uuid, 'privado', a.id, c.id, 'task', 'pessoa',
             case when i % 20 = 0 then 'na_fila' else 'terminado' end, case when i % 20 = 0 then null else now() end,
             now() - make_interval(mins => i)
        from generate_series(1, 20000) i
        cross join lateral (select ('00000000-0000-4000-8000-' || lpad(to_hex(i % 20), 12, '0'))::uuid as id) a
        cross join lateral (select ('00000000-0000-4000-9000-' || lpad(to_hex(i % 200), 12, '0'))::uuid as id) c`;
    await sql`
      insert into turnos (tenant_id, owner_id, visibility, conversa_id, agente_id, origem, prazo_em, entrada_texto, entrada_confianca, modelo, estado, trabalho_id, criado_em)
      select w.tenant_id, w.owner_id, 'privado', w.conversa_id, w.agente_id, 'conversa', now(), 'x', 'confiavel', 'm', 'concluido', w.id, w.criado_em
        from trabalhos w where w.tenant_id = ${tenant}`;
    // Falas comuns (o grosso de `mensagens`), respostas de colegas e pedidos sem resposta de 2 a 101 h (sem task).
    const mensagem = (kind: string, payload: string, criado: string) => sql!.unsafe(`
      insert into mensagens (tenant_id, owner_id, visibility, conversa_id, autor_tipo, autor_id, conta_de_execucao, executor, locality,
        locality_reason, decidido_por, regra_versao, kind, texto, confianca, payload, criado_em)
      select $1::uuid, $2::uuid, 'privado', ('00000000-0000-4000-9000-' || lpad(to_hex(i % 200), 12, '0'))::uuid, 'agente', $3::uuid, $3::uuid,
        'catcher', 'nuvem', 'tudo_local_nesta_rodada', 'regra', 1, '${kind}', 'fala', 'confiavel', ${payload}, ${criado}
        from generate_series(1, $4::int) i`, [tenant, dono, de, kind === "texto" ? 30000 : 300]);
    await mensagem("texto", `'{}'::jsonb`, `now() - make_interval(mins => i)`);
    await mensagem("peer_ask", `jsonb_build_object('tarefaId', md5(i::text))`, `now() - make_interval(mins => i)`);
    await mensagem("handoff", `jsonb_build_object('de', $3::text, 'para', '${para}', 'tarefaId', md5('h' || i), 'motivo', 'pedido')`,
      `now() - make_interval(hours => 2 + i % 100)`);
    // O pedido que a consulta precisa acompanhar: 30 h, com a task do colega aberta e o turno da tarefa pendente
    // (passa pela cadeia de retomadas e chega ao anti join de `trabalhos`).
    const [aberta] = await sql<{ id: string }[]>`select id from trabalhos where tenant_id = ${tenant} and estado = 'na_fila' limit 1`;
    const [tarefa] = await sql<{ id: string }[]>`
      insert into turnos (tenant_id, owner_id, visibility, conversa_id, agente_id, origem, prazo_em, entrada_texto, entrada_confianca, modelo)
      values (${tenant}, ${dono}, 'privado', ${conversa}, ${de}, 'delegacao', now() + interval '1 hour', 'x', 'confiavel', 'm') returning id`;
    await sql`
      insert into mensagens (tenant_id, owner_id, visibility, conversa_id, autor_tipo, autor_id, conta_de_execucao, executor, locality,
        locality_reason, decidido_por, regra_versao, kind, texto, confianca, payload, criado_em)
      values (${tenant}, ${dono}, 'privado', ${conversa}, 'agente', ${de}, ${de}, 'catcher', 'nuvem', 'tudo_local_nesta_rodada', 'regra', 1,
        'handoff', 'fala', 'confiavel', ${sql.json({ de, para, tarefaId: tarefa!.id, trabalhoId: aberta!.id, motivo: "o pedido" })},
        ${new Date(agora - 30 * HORA)})`;
    await sql`analyze trabalhos`;
    await sql`analyze turnos`;
    await sql`analyze mensagens`;

    const indices = ["mensagens_handoffs_por_tempo", "mensagens_peer_ask_por_conversa", "trabalhos_pkey"];
    await sql.begin(async (trx) => {
      // O scan de worker não entra em pg_stat_get_xact_*: sem plano paralelo, tudo é contado nesta transação.
      await trx`set local max_parallel_workers_per_gather = 0`;
      const scans = async () => {
        const [l] = await trx<{ scans: Record<string, number>; lidas_pkey: number; seq_turnos: number; seq_trabalhos: number }[]>`
          select (select jsonb_object_agg(n, pg_stat_get_xact_numscans(n::regclass)) from unnest(${indices}::text[]) n) as scans,
            pg_stat_get_xact_tuples_returned('trabalhos_pkey'::regclass)::int as lidas_pkey,
            (select seq_scan from pg_stat_xact_user_tables where relname = 'turnos')::int as seq_turnos,
            (select seq_scan from pg_stat_xact_user_tables where relname = 'trabalhos')::int as seq_trabalhos`;
        return l!;
      };
      const repo = pedidosDeColegaRepo(trx, { tenantId: tenant, pessoaId: dono });
      for (const filtro of [{}, { de }]) {
        const antes = await scans();
        const abertos = await repo.abertos(agora - 24 * HORA, filtro);
        const depois = await scans();
        // O pedido de 30 h segue aberto (task do colega na fila, turno da tarefa pendente): a consulta passou pelo anti join.
        expect(abertos.map((p) => p.tarefaId)).toContain(tarefa!.id);
        for (const i of indices) expect({ filtro, i, usou: depois.scans[i]! > antes.scans[i]! }).toEqual({ filtro, i, usou: true });
        // Pelo id: cada busca lê no máximo o trabalho do pedido; varrer o tenant pela PK leria as 20 mil tasks.
        expect({ filtro, lidas: depois.lidas_pkey - antes.lidas_pkey <= 10 }).toEqual({ filtro, lidas: true });
        expect(depois.seq_turnos).toBe(antes.seq_turnos);
        expect(depois.seq_trabalhos).toBe(antes.seq_trabalhos);
      }
    });
  }, 120_000);
});

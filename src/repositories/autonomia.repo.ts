/**
 * ADR-205 (fase 1; 0204): os casos e os períodos da Autonomia do quadro. A escrita acontece na transação que termina a
 * tarefa (src/use-cases/autonomia.ts); a leitura da faixa são duas linhas de período e uma página de casos.
 */
import type { Cadencia, ResultadoDoCaso, TotaisDeAutonomia } from "../contracts/autonomia.ts";
import type { Conn, Escopo } from "../shared/types.ts";
import { jsonb } from "./conversao.ts";

export type CasoDeAutonomia = { id: string; quadroId: string; tarefaId: string; sequencia: number; resultado: ResultadoDoCaso; agenteId: string | null; periodoInicio: number; terminadoEm: number; corrigidoEm: number | null };
type LinhaCaso = { id: string; quadro_id: string; tarefa_id: string; sequencia: number; resultado: ResultadoDoCaso; agente_id: string | null; periodo_inicio: Date; terminado_em: Date; corrigido_em: Date | null };
type LinhaPeriodo = { inicio: Date; fim: Date; sozinhas: number; conferidas: number; corrigidas: number; falharam: number };

const paraCaso = (l: LinhaCaso): CasoDeAutonomia => ({
  id: l.id, quadroId: l.quadro_id, tarefaId: l.tarefa_id, sequencia: l.sequencia, resultado: l.resultado, agenteId: l.agente_id,
  periodoInicio: l.periodo_inicio.getTime(), terminadoEm: l.terminado_em.getTime(), corrigidoEm: l.corrigido_em ? l.corrigido_em.getTime() : null,
});
/** A coluna de contador de cada resultado (lista fechada: o nome entra no SQL). */
const CONTADOR: Readonly<Record<ResultadoDoCaso, "sozinhas" | "conferidas" | "corrigidas" | "falharam">> = { sozinha: "sozinhas", conferida: "conferidas", corrigida: "corrigidas", falhou: "falharam" };

export function autonomiaRepo(conn: Conn, escopo: Escopo) {
  const dona = () => conn`tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId}`;
  return {
    /** A cadência guardada do quadro (jsonb cru; quem lê valida). */
    async cadencia(quadroId: string): Promise<unknown> {
      const [l] = await conn<{ cadencia: unknown }[]>`select cadencia from quadros where ${dona()} and id = ${quadroId}`;
      return l?.cadencia ?? null;
    },
    /** Guarda a cadência do quadro (null = volta ao padrão). */
    async definirCadencia(quadroId: string, c: Cadencia | null): Promise<void> {
      await conn`update quadros set cadencia = ${c === null ? null : jsonb(conn, c)}::jsonb, atualizado_em = clock_timestamp() where ${dona()} and id = ${quadroId}`;
    },
    /**
     * Refaz a linha do período a partir dos casos gravados (a cadência mudou e os períodos passaram a ter outros limites).
     * A linha passa a dizer exatamente o que os casos de [inicio, fim) dizem.
     */
    async recontar(quadroId: string, p: { inicio: number; fim: number }): Promise<void> {
      await conn`
        insert into autonomia_periodos as p (tenant_id, owner_id, quadro_id, inicio, fim, sozinhas, conferidas, corrigidas, falharam)
        select ${escopo.tenantId}, ${escopo.pessoaId}, ${quadroId}, ${new Date(p.inicio)}, ${new Date(p.fim)},
          count(*) filter (where resultado = 'sozinha')::int, count(*) filter (where resultado = 'conferida')::int,
          count(*) filter (where resultado = 'corrigida')::int, count(*) filter (where resultado = 'falhou')::int
        from autonomia_casos where ${dona()} and quadro_id = ${quadroId} and terminado_em >= ${new Date(p.inicio)} and terminado_em < ${new Date(p.fim)}
        on conflict (tenant_id, quadro_id, inicio) do update set fim = excluded.fim, sozinhas = excluded.sozinhas, conferidas = excluded.conferidas, corrigidas = excluded.corrigidas, falharam = excluded.falharam`;
      await conn`update autonomia_casos set periodo_inicio = ${new Date(p.inicio)}
        where ${dona()} and quadro_id = ${quadroId} and terminado_em >= ${new Date(p.inicio)} and terminado_em < ${new Date(p.fim)} and periodo_inicio <> ${new Date(p.inicio)}`;
    },
    /** Quantos casos o quadro teve desde `desde` (a base da sugestão de cadência). */
    async contarDesde(quadroId: string, desde: number): Promise<number> {
      const [l] = await conn<{ n: number }[]>`select count(*)::int as n from autonomia_casos where ${dona()} and quadro_id = ${quadroId} and terminado_em >= ${new Date(desde)}`;
      return l?.n ?? 0;
    },
    /**
     * As contagens de cada intervalo [inicio, fim), direto dos casos e na ordem pedida (uma consulta para a lista toda).
     * É a leitura dos períodos passados: os limites saem da cadência de agora, e as linhas de `autonomia_periodos`
     * guardam os de quando o caso terminou.
     */
    async totaisEntre(quadroId: string, ps: readonly { inicio: number; fim: number }[]): Promise<TotaisDeAutonomia[]> {
      if (ps.length === 0) return [];
      const ls = await conn<{ i: number; sozinhas: number; conferidas: number; corrigidas: number; falharam: number }[]>`
        select b.i::int as i,
          count(c.id) filter (where c.resultado = 'sozinha')::int as sozinhas, count(c.id) filter (where c.resultado = 'conferida')::int as conferidas,
          count(c.id) filter (where c.resultado = 'corrigida')::int as corrigidas, count(c.id) filter (where c.resultado = 'falhou')::int as falharam
        from unnest(${conn.array(ps.map((p) => new Date(p.inicio).toISOString()))}::timestamptz[], ${conn.array(ps.map((p) => new Date(p.fim).toISOString()))}::timestamptz[]) with ordinality as b(inicio, fim, i)
        left join autonomia_casos c on c.tenant_id = ${escopo.tenantId} and c.owner_id = ${escopo.pessoaId} and c.quadro_id = ${quadroId} and c.terminado_em >= b.inicio and c.terminado_em < b.fim
        group by b.i order by b.i`;
      return ls.map((l) => ({ sozinha: l.sozinhas, conferida: l.conferidas, corrigida: l.corrigidas, falhou: l.falharam }));
    },
    /** Os casos mais recentes do quadro, do mais novo ao mais antigo, só com o que a conta por blocos precisa. */
    async ultimosResultados(quadroId: string, limite: number): Promise<{ resultado: ResultadoDoCaso; terminadoEm: number }[]> {
      if (limite <= 0) return [];
      const ls = await conn<{ resultado: ResultadoDoCaso; terminado_em: Date }[]>`select resultado, terminado_em from autonomia_casos
        where ${dona()} and quadro_id = ${quadroId} order by terminado_em desc, id desc limit ${limite}`;
      return ls.map((l) => ({ resultado: l.resultado, terminadoEm: l.terminado_em.getTime() }));
    },
    /**
     * Os casos de um bloco da cadência por contagem, pela posição na mesma ordem de `ultimosResultados` (pular `pular`,
     * pegar `limite`). Pelo horário não dá: um lote termina várias tarefas no mesmo instante, e o bloco vizinho entraria junto.
     */
    async casosNaPosicao(quadroId: string, pular: number, limite: number): Promise<(CasoDeAutonomia & { titulo: string | null; numero: number | null })[]> {
      if (limite <= 0) return [];
      const ls = await conn<(LinhaCaso & { titulo: string | null; numero: number | null })[]>`
        select c.id, c.quadro_id, c.tarefa_id, c.sequencia, c.resultado, c.agente_id, c.periodo_inicio, c.terminado_em, c.corrigido_em, t.titulo, t.numero
        from autonomia_casos c
        left join quadro_tarefas t on t.tenant_id = c.tenant_id and t.id = c.tarefa_id
        where c.tenant_id = ${escopo.tenantId} and c.owner_id = ${escopo.pessoaId} and c.quadro_id = ${quadroId}
        order by c.terminado_em desc, c.id desc offset ${Math.max(pular, 0)} limit ${limite}`;
      return ls.map((l) => ({ ...paraCaso(l), titulo: l.titulo, numero: l.numero }));
    },
    /** Quantas vezes a tarefa já terminou (a próxima sequência é esta + 1). */
    async ultimoDaTarefa(tarefaId: string): Promise<CasoDeAutonomia | null> {
      const [l] = await conn<LinhaCaso[]>`select id, quadro_id, tarefa_id, sequencia, resultado, agente_id, periodo_inicio, terminado_em, corrigido_em
        from autonomia_casos where ${dona()} and tarefa_id = ${tarefaId} order by sequencia desc limit 1`;
      return l ? paraCaso(l) : null;
    },
    /** Grava o caso. Devolve null quando a sequência já existe (a mesma terminação contada de novo): nada muda. */
    async registrar(c: { quadroId: string; tarefaId: string; sequencia: number; resultado: ResultadoDoCaso; agenteId: string | null; periodoInicio: number; terminadoEm: number }): Promise<CasoDeAutonomia | null> {
      const [l] = await conn<LinhaCaso[]>`
        insert into autonomia_casos (tenant_id, owner_id, quadro_id, tarefa_id, sequencia, resultado, agente_id, periodo_inicio, terminado_em)
        values (${escopo.tenantId}, ${escopo.pessoaId}, ${c.quadroId}, ${c.tarefaId}, ${c.sequencia}, ${c.resultado}, ${c.agenteId}, ${new Date(c.periodoInicio)}, ${new Date(c.terminadoEm)})
        on conflict (tenant_id, tarefa_id, sequencia) do nothing
        returning id, quadro_id, tarefa_id, sequencia, resultado, agente_id, periodo_inicio, terminado_em, corrigido_em`;
      return l ? paraCaso(l) : null;
    },
    /** A pessoa reabriu a tarefa: o caso vira `corrigida`. False = já estava corrigido (ou não existe). */
    async corrigir(id: string, agora: number): Promise<boolean> {
      const ls = await conn`update autonomia_casos set resultado = 'corrigida', corrigido_em = ${new Date(agora)}
        where ${dona()} and id = ${id} and resultado <> 'corrigida' returning id`;
      return ls.length > 0;
    },
    /** Soma `delta` no contador do resultado, no período do quadro que começa em `inicio` (cria a linha se não há). */
    async somar(quadroId: string, p: { inicio: number; fim: number }, resultado: ResultadoDoCaso, delta: 1 | -1): Promise<void> {
      const col = conn.unsafe(CONTADOR[resultado]);
      await conn`
        insert into autonomia_periodos as p (tenant_id, owner_id, quadro_id, inicio, fim, ${col})
        values (${escopo.tenantId}, ${escopo.pessoaId}, ${quadroId}, ${new Date(p.inicio)}, ${new Date(p.fim)}, ${Math.max(delta, 0)})
        on conflict (tenant_id, quadro_id, inicio) do update set ${col} = greatest(p.${col} + ${delta}, 0)`;
    },
    /** O período do quadro que começa em `inicio` (o fim guardado é o de quando a linha nasceu). */
    async periodo(quadroId: string, inicio: number): Promise<{ inicio: number; fim: number; totais: TotaisDeAutonomia } | null> {
      const [l] = await conn<LinhaPeriodo[]>`select inicio, fim, sozinhas, conferidas, corrigidas, falharam from autonomia_periodos
        where ${dona()} and quadro_id = ${quadroId} and inicio = ${new Date(inicio)}`;
      return l ? { inicio: l.inicio.getTime(), fim: l.fim.getTime(), totais: { sozinha: l.sozinhas, conferida: l.conferidas, corrigida: l.corrigidas, falhou: l.falharam } } : null;
    },
    /**
     * Os quadros com algum período fechado desde `desde`, com caso e sem dispensa: os candidatos ao cartão de balanço.
     * Um por quadro (QA-492): um quadro de cadência curta, com centenas de linhas fechadas, não empurra os outros para fora.
     */
    async quadrosComFechadoAVista(agora: number, desde: number): Promise<string[]> {
      const ls = await conn<{ quadro_id: string }[]>`select distinct quadro_id from autonomia_periodos
        where ${dona()} and fim <= ${new Date(agora)} and fim > ${new Date(desde)} and dispensado_em is null and sozinhas + conferidas + corrigidas + falharam > 0`;
      return ls.map((l) => l.quadro_id);
    },
    /** A linha exata de um período fechado, se teve caso e não foi dispensada (o cartão de balanço daquele quadro). */
    async fechadoAVista(quadroId: string, p: { inicio: number; fim: number }): Promise<{ id: string; inicio: number; fim: number; totais: TotaisDeAutonomia } | null> {
      const [l] = await conn<(LinhaPeriodo & { id: string })[]>`select id, inicio, fim, sozinhas, conferidas, corrigidas, falharam from autonomia_periodos
        where ${dona()} and quadro_id = ${quadroId} and inicio = ${new Date(p.inicio)} and fim = ${new Date(p.fim)} and dispensado_em is null and sozinhas + conferidas + corrigidas + falharam > 0`;
      return l ? { id: l.id, inicio: l.inicio.getTime(), fim: l.fim.getTime(), totais: { sozinha: l.sozinhas, conferida: l.conferidas, corrigida: l.corrigidas, falhou: l.falharam } } : null;
    },
    /** A pessoa tirou o cartão de balanço da tela. False = não é dela, não existe ou já estava dispensado. */
    async dispensarBalanco(id: string, agora: number): Promise<boolean> {
      const ls = await conn`update autonomia_periodos set dispensado_em = ${new Date(agora)} where ${dona()} and id = ${id} and dispensado_em is null returning id`;
      return ls.length > 0;
    },
    /** O período de um caso já gravado (para desfazer a contagem dele ao corrigir). */
    async periodoQueComecaEm(quadroId: string, inicio: number): Promise<{ inicio: number; fim: number } | null> {
      const [l] = await conn<{ inicio: Date; fim: Date }[]>`select inicio, fim from autonomia_periodos where ${dona()} and quadro_id = ${quadroId} and inicio = ${new Date(inicio)}`;
      return l ? { inicio: l.inicio.getTime(), fim: l.fim.getTime() } : null;
    },
    /** Os casos do quadro em [desde, ate), do mais novo ao mais antigo, com o título e o número da tarefa (nulos se ela foi apagada). */
    async casos(quadroId: string, desde: number, limite = 50, ate: number | null = null): Promise<(CasoDeAutonomia & { titulo: string | null; numero: number | null })[]> {
      const ls = await conn<(LinhaCaso & { titulo: string | null; numero: number | null })[]>`
        select c.id, c.quadro_id, c.tarefa_id, c.sequencia, c.resultado, c.agente_id, c.periodo_inicio, c.terminado_em, c.corrigido_em, t.titulo, t.numero
        from autonomia_casos c
        left join quadro_tarefas t on t.tenant_id = c.tenant_id and t.id = c.tarefa_id
        where c.tenant_id = ${escopo.tenantId} and c.owner_id = ${escopo.pessoaId} and c.quadro_id = ${quadroId} and c.terminado_em >= ${new Date(desde)}
          ${ate === null ? conn`` : conn`and c.terminado_em < ${new Date(ate)}`}
        order by c.terminado_em desc limit ${limite}`;
      return ls.map((l) => ({ ...paraCaso(l), titulo: l.titulo, numero: l.numero }));
    },
    /** A pessoa decidiu (ela mesma, não uma regra) algum pedido ligado à tarefa desde `desde`. */
    async decidiuNaTarefa(tarefaId: string, desde: number): Promise<boolean> {
      const [l] = await conn<{ n: number }[]>`select count(*)::int as n from decisoes
        where tenant_id = ${escopo.tenantId} and tarefa_id = ${tarefaId} and estado = 'decidida' and desfecho->>'tipo' = 'decidida' and criado_em >= ${new Date(desde)}`;
      return (l?.n ?? 0) > 0;
    },
  };
}

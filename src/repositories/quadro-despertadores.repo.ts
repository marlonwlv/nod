/**
 * ADR-202 (regra 1, fase 2; 0199): os despertadores da tarefa. O laço (src/adapters/fundo/despertadores.ts) lê os que
 * venceram e grava cada disparo; a tela e o gerir_quadro criam, pausam e retomam.
 */
import type { Conn, Escopo } from "../shared/types.ts";

export type Despertador = {
  id: string; tarefaId: string; agenteId: string; tipo: "horario" | "repeticao" | "condicao"; pedido: string;
  /** 0200: a condição, o vale, o que o prazo faz ao vencer e o valor da condição na volta anterior. */
  condicao: string | null; vale: "uma_vez" | "sempre"; aoVencer: "acorda" | "encerra"; ultimo: boolean;
  aCadaMin: number | null; ate: number | null; teto: number | null; proximoEm: number; disparos: number;
  recentes: number[]; pausado: string | null; criadoPor: string | null; criadoEm: number;
};
type Linha = { condicao: string | null; vale: Despertador["vale"]; ao_vencer: Despertador["aoVencer"]; ultimo: boolean; id: string; tarefa_id: string; agente_id: string; tipo: Despertador["tipo"]; pedido: string; a_cada_min: number | null; ate: Date | null; teto: number | null; proximo_em: Date; disparos: number; recentes: Date[] | null; pausado: string | null; criado_por: string | null; criado_em: Date };
const COLUNAS = "d.id, d.tarefa_id, d.agente_id, d.tipo, d.pedido, d.a_cada_min, d.ate, d.teto, d.proximo_em, d.disparos, d.recentes, d.pausado, d.criado_por, d.criado_em, d.condicao, d.vale, d.ao_vencer, d.ultimo";
const paraDespertador = (l: Linha): Despertador => ({
  id: l.id, tarefaId: l.tarefa_id, agenteId: l.agente_id, tipo: l.tipo, pedido: l.pedido, aCadaMin: l.a_cada_min, ate: l.ate ? l.ate.getTime() : null,
  teto: l.teto, proximoEm: l.proximo_em.getTime(), disparos: l.disparos, recentes: (l.recentes ?? []).map((d) => d.getTime()), pausado: l.pausado,
  criadoPor: l.criado_por, criadoEm: l.criado_em.getTime(), condicao: l.condicao, vale: l.vale, aoVencer: l.ao_vencer, ultimo: l.ultimo,
});

export function quadroDespertadoresRepo(conn: Conn, escopo: Escopo) {
  const dona = () => conn`d.tenant_id = ${escopo.tenantId} and d.owner_id = ${escopo.pessoaId}`;
  return {
    async criar(d: Pick<Despertador, "tarefaId" | "agenteId" | "tipo" | "pedido" | "aCadaMin" | "ate" | "teto" | "proximoEm" | "criadoPor"> & Partial<Pick<Despertador, "condicao" | "vale" | "aoVencer" | "ultimo">>): Promise<Despertador> {
      const [l] = await conn<Linha[]>`
        insert into quadro_despertadores as d (tenant_id, owner_id, tarefa_id, agente_id, tipo, pedido, a_cada_min, ate, teto, proximo_em, criado_por, condicao, vale, ao_vencer, ultimo)
        values (${escopo.tenantId}, ${escopo.pessoaId}, ${d.tarefaId}, ${d.agenteId}, ${d.tipo}, ${d.pedido}, ${d.aCadaMin}, ${d.ate === null ? null : new Date(d.ate)}, ${d.teto}, ${new Date(d.proximoEm)}, ${d.criadoPor},
          ${d.condicao ?? null}, ${d.vale ?? "uma_vez"}, ${d.aoVencer ?? "encerra"}, ${d.ultimo ?? false})
        returning ${conn.unsafe(COLUNAS)}`;
      return paraDespertador(l!);
    },
    async daTarefa(tarefaId: string): Promise<Despertador[]> {
      const ls = await conn<Linha[]>`select ${conn.unsafe(COLUNAS)} from quadro_despertadores d where ${dona()} and d.tarefa_id = ${tarefaId} order by d.proximo_em`;
      return ls.map(paraDespertador);
    },
    async buscar(id: string): Promise<Despertador | null> {
      const [l] = await conn<Linha[]>`select ${conn.unsafe(COLUNAS)} from quadro_despertadores d where ${dona()} and d.id = ${id}`;
      return l ? paraDespertador(l) : null;
    },
    /** Os que venceram e não estão pausados (o laço trava cada um: dois processos não disparam o mesmo). */
    async vencidos(agora: number, limite = 20): Promise<Despertador[]> {
      const ls = await conn<Linha[]>`select ${conn.unsafe(COLUNAS)} from quadro_despertadores d where ${dona()} and d.pausado is null and d.proximo_em <= ${new Date(agora)}
        order by d.proximo_em limit ${limite} for update skip locked`;
      return ls.map(paraDespertador);
    },
    /** Grava o disparo: a próxima vez (null apaga: acabou), os disparos, os recentes e a pausa (o teto, o laço). */
    async disparou(id: string, d: { proximoEm: number | null; disparos: number; recentes: readonly number[]; pausado: string | null }): Promise<void> {
      if (d.proximoEm === null) { await conn`delete from quadro_despertadores d where ${dona()} and d.id = ${id}`; return; }
      await conn`update quadro_despertadores d set proximo_em = ${new Date(d.proximoEm)}, disparos = ${d.disparos}, recentes = ${conn.array(d.recentes.map((r) => new Date(r).toISOString()))}::timestamptz[], pausado = ${d.pausado} where ${dona()} and d.id = ${id}`;
    },
    /** 0200: a volta do despertador por condição (o valor visto, a próxima olhada e os disparos). */
    async conferiu(id: string, d: { ultimo: boolean; proximoEm: number; disparos: number }): Promise<void> {
      await conn`update quadro_despertadores d set ultimo = ${d.ultimo}, proximo_em = ${new Date(d.proximoEm)}, disparos = ${d.disparos} where ${dona()} and d.id = ${id}`;
    },
    async pausar(id: string, motivo: string | null, proximoEm?: number): Promise<boolean> {
      const ls = await conn`update quadro_despertadores d set pausado = ${motivo}, recentes = case when ${motivo}::text is null then '{}' else d.recentes end,
        proximo_em = ${proximoEm === undefined ? conn`d.proximo_em` : conn`${new Date(proximoEm)}`} where ${dona()} and d.id = ${id} returning d.id`;
      return ls.length > 0;
    },
    async apagar(id: string): Promise<boolean> {
      const ls = await conn`delete from quadro_despertadores d where ${dona()} and d.id = ${id} returning d.id`;
      return ls.length > 0;
    },
  };
}

import { PREFIXOS_DA_VOLTA_DO_FUNDO } from "../domain/cota-da-ia.ts";
import type { EstadoVigia, MudancaVigia, VigiaAte } from "../domain/pr-vigiado.ts";
import type { Conn, Escopo } from "../shared/types.ts";
import { data, ms, msOuNull } from "./conversao.ts";

/**
 * 0203 (XUM-45, definido em 2026-12-09): os PRs que os bots vigiam (o modelo do T3 Code). Uma linha ativa por PR em cada
 * cadeia de voltas; o laço de fundo lê as ativas da pessoa, grava a leitura e acorda o último turno da cadeia.
 */
export type PrVigiado = {
  id: string;
  agenteId: string;
  conversaId: string;
  trabalhoId: string | null;
  turnoRaizId: string;
  url: string;
  repo: string;
  numero: number;
  motivo: string;
  vigia: EstadoVigia;
  segura: boolean;
  novidades: MudancaVigia[] | null;
  criadoEm: number;
  lidoEm: number | null;
  mudouEm: number;
};

/** De quem é a vigia: a task ou, sem task, a conversa do bot. */
export type AlvoVigia = { agenteId: string; trabalhoId: string | null; conversaId: string };

export type MotivoFimVigia = "parada" | "mergeado" | "fechado" | "esgotou" | "prazo" | "task_parada" | "sem_acesso" | "desligada";
export type NovaVigia = { agenteId: string; conversaId: string; trabalhoId: string | null; turnoRaizId: string; url: string; repo: string; numero: number; ate: VigiaAte; motivo: string };

interface Linha {
  id: string;
  agente_id: string;
  conversa_id: string;
  trabalho_id: string | null;
  turno_raiz_id: string;
  url: string;
  repo: string;
  numero: number;
  ate: VigiaAte;
  motivo: string;
  linha_base: boolean;
  estado: EstadoVigia["estado"];
  head_sha: string | null;
  conflito: boolean | null;
  checks_pendentes: boolean;
  ci_contada: boolean;
  falhados: string[];
  observacoes_ate: Date | null;
  observacoes_ids: string[];
  so_comentario: number;
  segura: boolean;
  novidades: MudancaVigia[] | null;
  criado_em: Date;
  lido_em: Date | null;
  mudou_em: Date;
}

const COLUNAS =
  "id, agente_id, conversa_id, trabalho_id, turno_raiz_id, url, repo, numero, ate, motivo, linha_base, estado, head_sha, conflito, checks_pendentes, ci_contada, falhados, observacoes_ate, observacoes_ids, so_comentario, segura, novidades, criado_em, lido_em, mudou_em";

const paraVigia = (l: Linha): PrVigiado => ({
  id: l.id,
  agenteId: l.agente_id,
  conversaId: l.conversa_id,
  trabalhoId: l.trabalho_id,
  turnoRaizId: l.turno_raiz_id,
  url: l.url,
  repo: l.repo,
  numero: l.numero,
  motivo: l.motivo,
  vigia: {
    linhaBase: l.linha_base,
    estado: l.estado,
    headSha: l.head_sha,
    conflito: l.conflito,
    checksPendentes: l.checks_pendentes,
    ciContada: l.ci_contada,
    falhados: l.falhados,
    observacoesAte: msOuNull(l.observacoes_ate),
    observacoesIds: l.observacoes_ids,
    soComentario: l.so_comentario,
    ate: l.ate,
  },
  segura: l.segura,
  novidades: l.novidades,
  criadoEm: ms(l.criado_em),
  lidoEm: msOuNull(l.lido_em),
  mudouEm: ms(l.mudou_em),
});

export function prsVigiadosRepo(conn: Conn, escopo: Escopo) {
  const dona = () => conn`tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId}`;
  const doAlvo = (a: AlvoVigia) => (a.trabalhoId ? conn`agente_id = ${a.agenteId} and trabalho_id = ${a.trabalhoId}` : conn`agente_id = ${a.agenteId} and conversa_id = ${a.conversaId} and trabalho_id is null`);
  return {
    /**
     * Vigiar: cria a linha ou, se o PR já é vigiado nesta cadeia, atualiza o motivo e o `ate` (sem perder a leitura).
     * `nova` = criou agora.
     */
    async vigiar(n: NovaVigia, agora: number): Promise<{ vigia: PrVigiado; nova: boolean }> {
      const [l] = await conn<(Linha & { nova: boolean })[]>`
        insert into prs_vigiados (tenant_id, owner_id, agente_id, conversa_id, trabalho_id, turno_raiz_id, url, repo, numero, ate, motivo, segura, criado_em, mudou_em)
        values (${escopo.tenantId}, ${escopo.pessoaId}, ${n.agenteId}, ${n.conversaId}, ${n.trabalhoId}, ${n.turnoRaizId}, ${n.url}, ${n.repo}, ${n.numero}, ${n.ate}, ${n.motivo}, true, ${data(agora)}, ${data(agora)})
        on conflict (tenant_id, agente_id, (coalesce(trabalho_id, conversa_id)), (lower(repo)), numero) where encerrado_em is null
        do update set motivo = excluded.motivo, ate = excluded.ate, mudou_em = excluded.mudou_em, turno_raiz_id = excluded.turno_raiz_id
        returning ${conn.unsafe(COLUNAS)}, (xmax = 0) as nova`;
      return { vigia: paraVigia(l!), nova: l!.nova };
    },

    /** As vigias ativas da task (ou da conversa do bot, sem task): todas, ou só a do PR. */
    async ativasDoAlvo(a: AlvoVigia, pr?: { repo: string; numero: number }): Promise<PrVigiado[]> {
      const linhas = await conn<Linha[]>`select ${conn.unsafe(COLUNAS)} from prs_vigiados where ${dona()} and ${doAlvo(a)} and encerrado_em is null
        ${pr ? conn`and lower(repo) = lower(${pr.repo}) and numero = ${pr.numero}` : conn``} order by criado_em`;
      return linhas.map(paraVigia);
    },

    /** Revisão do PR #505: a vigia deste PR, nesta task (ou conversa), acabou `sem_acesso` desde `desde`. */
    async semAcessoDesde(a: AlvoVigia, pr: { repo: string; numero: number }, desde: number): Promise<boolean> {
      const [l] = await conn<{ id: string }[]>`select id from prs_vigiados where ${dona()} and ${doAlvo(a)} and motivo_fim = 'sem_acesso'
        and lower(repo) = lower(${pr.repo}) and numero = ${pr.numero} and encerrado_em >= ${data(desde)} limit 1`;
      return l !== undefined;
    },

    /** As vigias ativas da pessoa (o laço). */
    async ativas(): Promise<PrVigiado[]> {
      const linhas = await conn<Linha[]>`select ${conn.unsafe(COLUNAS)} from prs_vigiados where ${dona()} and encerrado_em is null order by criado_em`;
      return linhas.map(paraVigia);
    },

    async buscarTravado(id: string): Promise<PrVigiado | null> {
      const [l] = await conn<Linha[]>`select ${conn.unsafe(COLUNAS)} from prs_vigiados where ${dona()} and id = ${id} and encerrado_em is null for update`;
      return l ? paraVigia(l) : null;
    },

    /** Grava a leitura avaliada. `mudou`: houve mudança (o prazo de 7 dias recomeça). */
    async gravarLeitura(id: string, p: { vigia: EstadoVigia; segura: boolean; novidades: MudancaVigia[] | null; agora: number; mudou: boolean }): Promise<void> {
      const v = p.vigia;
      await conn`update prs_vigiados set linha_base = ${v.linhaBase}, estado = ${v.estado}, head_sha = ${v.headSha}, conflito = ${v.conflito},
          checks_pendentes = ${v.checksPendentes}, ci_contada = ${v.ciContada}, falhados = ${conn.array([...v.falhados])}::text[],
          observacoes_ate = ${v.observacoesAte === null ? null : data(v.observacoesAte)}, observacoes_ids = ${conn.array([...v.observacoesIds])}::text[],
          so_comentario = ${v.soComentario}, segura = ${p.segura}, novidades = ${p.novidades === null ? null : conn.json(p.novidades as never)},
          lido_em = ${data(p.agora)} ${p.mudou ? conn`, mudou_em = ${data(p.agora)}` : conn``}
        where ${dona()} and id = ${id} and encerrado_em is null`;
    },

    /** Guarda o que mudou e ainda não foi entregue (havia turno vivo na cadeia), ou limpa (null); `soComentario`: a conta do freio depois da entrega. */
    async definirNovidades(id: string, novidades: MudancaVigia[] | null, soComentario?: number): Promise<void> {
      await conn`update prs_vigiados set novidades = ${novidades === null ? null : conn.json(novidades as never)} ${soComentario === undefined ? conn`` : conn`, so_comentario = ${soComentario}`} where ${dona()} and id = ${id}`;
    },

    async encerrar(id: string, motivo: MotivoFimVigia, agora: number): Promise<boolean> {
      const r = await conn`update prs_vigiados set encerrado_em = ${data(agora)}, motivo_fim = ${motivo}, segura = false where ${dona()} and id = ${id} and encerrado_em is null returning id`;
      return r.length > 0;
    },

    /** `parar_de_vigiar_pr`: as da task ou da conversa (todas, ou só a do PR). Devolve as encerradas. */
    async pararDoAlvo(a: AlvoVigia, agora: number, pr?: { repo: string; numero: number }): Promise<PrVigiado[]> {
      const linhas = await conn<Linha[]>`update prs_vigiados set encerrado_em = ${data(agora)}, motivo_fim = 'parada', segura = false
        where ${dona()} and ${doAlvo(a)} and encerrado_em is null ${pr ? conn`and lower(repo) = lower(${pr.repo}) and numero = ${pr.numero}` : conn``}
        returning ${conn.unsafe(COLUNAS)}`;
      return linhas.map(paraVigia);
    },

    /**
     * O turno que a vigia acorda: o último da task (qualquer estado) ou, sem task, o último do bot na conversa fora de
     * task. null = nenhum (a conversa foi apagada).
     */
    async ultimoTurno(a: AlvoVigia): Promise<string | null> {
      const [l] = await conn<{ id: string }[]>`select id from turnos where tenant_id = ${escopo.tenantId} and agente_id = ${a.agenteId}
        and ${a.trabalhoId ? conn`trabalho_id = ${a.trabalhoId}` : conn`conversa_id = ${a.conversaId} and trabalho_id is null`}
        order by criado_em desc, id desc limit 1`;
      return l?.id ?? null;
    },

    /**
     * A volta que já dorme na cadeia (me_chame_as): leva o que mudou na frente da entrada dela e acorda agora, pelo fato
     * (não conta no alarme de voltas sem novidade). false = não estava mais dormindo.
     */
    async acordarVoltaComTexto(turnoId: string, texto: string, agora: number): Promise<boolean> {
      const r = await conn`update turnos set entrada_texto = ${texto} || E'\n\n' || entrada_texto, acordar_em = ${data(agora)}, acordou_por_fato_em = ${data(agora)}
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and id = ${turnoId} and estado = 'pendente' and acordar_em > ${data(agora)}
          and origem = 'retomada' and not exists (select 1 from unnest(${[...PREFIXOS_DA_VOLTA_DO_FUNDO]}::text[]) p where starts_with(entrada_texto, p)) returning id`;
      return r.length > 0;
    },

    /**
     * Revisão do PR #505: o Parar encerra as vigias como cancela as esperas (ADR-099, parte 2): sem conversa, todas da
     * pessoa; na conversa, só as do chat (sem task; NOD-311: as tasks seguem, cada uma se para por dentro).
     */
    async encerrarPeloParar(alvo: { todas: true } | { conversaId: string }, agora: number): Promise<number> {
      const r = await conn`update prs_vigiados set encerrado_em = ${data(agora)}, motivo_fim = 'parada', segura = false
        where ${dona()} and encerrado_em is null ${"conversaId" in alvo ? conn`and conversa_id = ${alvo.conversaId} and trabalho_id is null` : conn``} returning id`;
      return r.length;
    },

    /** A task parada pela pessoa leva as vigias dela junto. */
    async encerrarDoTrabalho(trabalhoId: string, agora: number): Promise<number> {
      const r = await conn`update prs_vigiados set encerrado_em = ${data(agora)}, motivo_fim = 'task_parada', segura = false where ${dona()} and trabalho_id = ${trabalhoId} and encerrado_em is null returning id`;
      return r.length;
    },
  };
}

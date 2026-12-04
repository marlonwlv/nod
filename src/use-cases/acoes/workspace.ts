import type { EscopoDoWorkspace, ServicoWorkspaceDoTime } from "../../contracts/ferramentas-workspace-time.ts";
import type { IdAcao } from "../../domain/acoes/index.ts";

/**
 * Os executores únicos do workspace do time (definido em 2026-12-01, ADA-252, ADR-135). O executor é o método do serviço
 * da tela (src/use-cases/workspaces-time.ts), que a rota de Ajustes › Pessoas (src/adapters/http/rotas/workspaces-time.ts)
 * chama direto e o gerir_workspace de QUALQUER bot chama por esta tabela; o teste de contrato
 * (tests/integration/paridade-workspace.test.ts) leva os dois ao mesmo estado no banco.
 *
 * Diferente das outras tabelas, a entrada não é um caso de uso sobre os Deps: o serviço abre a PRÓPRIA transação (como na
 * rota), então quem chama está fora da tx do turno (o efeito do gerir_workspace, NOD-263). O escopo é sempre o da pessoa
 * dona do turno (o da sessão, na rota); o alvo (convite, pessoa) já chega resolvido em id.
 */
export type ExecutorWorkspace<I, O> = (s: ServicoWorkspaceDoTime, escopo: EscopoDoWorkspace, input: I) => Promise<O>;

const ajustar: ExecutorWorkspace<{ nome?: string; endereco?: string }, Awaited<ReturnType<ServicoWorkspaceDoTime["ajustar"]>>> = (s, e, i) => s.ajustar(e, { nome: i.nome, endereco: i.endereco });
const convidar: ExecutorWorkspace<{ emails: readonly string[]; papel?: string }, Awaited<ReturnType<ServicoWorkspaceDoTime["convidar"]>>> = (s, e, i) => s.convidar(e, { emails: i.emails, papel: i.papel });
const reenviar: ExecutorWorkspace<{ conviteId: string }, Awaited<ReturnType<ServicoWorkspaceDoTime["reenviar"]>>> = (s, e, i) => s.reenviar(e, i.conviteId);
const cancelar: ExecutorWorkspace<{ conviteId: string; desfazer: boolean }, { ok: true }> = (s, e, i) => s.cancelar(e, i.conviteId, i.desfazer);
const criarLink: ExecutorWorkspace<{ dias?: number; limite?: number; papel?: string }, Awaited<ReturnType<ServicoWorkspaceDoTime["criarLink"]>>> = (s, e, i) => s.criarLink(e, { dias: i.dias, limite: i.limite, papel: i.papel });
const desligarLink: ExecutorWorkspace<Record<string, never>, { ok: true }> = (s, e) => s.desligarLink(e);
const mudarPapel: ExecutorWorkspace<{ pessoaId: string; papel: string }, { ok: true }> = (s, e, i) => s.mudarPapel(e, i.pessoaId, { papel: i.papel });

/** A tabela id → executor do workspace; o registro (src/domain/acoes/workspace.ts) aponta para ela por `casoDeUso`. */
export const EXECUTORES_WORKSPACE = {
  "workspace.ajustar": ajustar,
  "workspace.convidar": convidar,
  "workspace.reenviar_convite": reenviar,
  "workspace.cancelar_convite": cancelar,
  "workspace.criar_link": criarLink,
  "workspace.desligar_link": desligarLink,
  "workspace.mudar_papel": mudarPapel,
} as const satisfies Partial<Record<IdAcao, ExecutorWorkspace<never, unknown>>>;

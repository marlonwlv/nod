import type { DefinicaoAcao } from "../../contracts/acoes.ts";
import { PROPRIEDADES_WORKSPACE_TIME as P } from "../../contracts/ferramentas-workspace-time.ts";
import type { JsonSchema } from "../../contracts/json-schema.ts";

/**
 * As ações do workspace do time (ADA-252, ADR-200). As de Ajustes › Pessoas têm rota de pessoa
 * (`/api/t/:tenant/workspace/*`); as que trocam a sessão deste aparelho (trocar, criar, entrar pelo convite, recusar,
 * sair, excluir) moram em `/api/conta/*`, públicas no roteador como as da conta (ADR-124).
 *
 * No chat (definido em 2026-12-01, ADR-135): as de risco "muda" de Ajustes › Pessoas são `vivo` pelo gerir_workspace de
 * QUALQUER bot (com NOD_WORKSPACES=1). A rota da tela (src/adapters/http/rotas/workspaces-time.ts) e a ferramenta chamam o
 * mesmo método do serviço (src/use-cases/workspaces-time.ts), pela tabela src/use-cases/acoes/workspace.ts, e o teste de
 * contrato (tests/integration/paridade-workspace.test.ts) leva as duas ao mesmo estado no banco. Como as dos times, "muda"
 * roda direto em todo modo, só a pedido direto da pessoa (turno limpo, de primeira mão).
 *
 * Ficam `falta`: as que trocam o cookie deste aparelho (o bot não troca a sessão de ninguém) e as de cartão (remover,
 * posse, domínio: `arriscada` e `pessoa_confirma`). O cartão delas seria o lote do gerir_bots, como o excluir_time do
 * gerir_times, e o lote pede o tipo novo também no card da web (web/telas/card-lote.ts, `VERBO_DO_LOTE`): fica para o
 * passo que liga a web junto.
 */
const ROTA = "troca o cookie deste aparelho: mora em /api/conta (rota pública), como a conta (ADR-124)";
const falta = { estado: "falta", onda: "NOD-395" } as const;
const objeto = (properties: Record<string, JsonSchema>, required: readonly string[]): JsonSchema => ({ type: "object", properties, required, additionalProperties: false });
const vivo = { estado: "vivo", via: { ferramenta: "gerir_workspace" }, contrato: "tests/integration/paridade-workspace.test.ts" } as const;

export const ACOES_WORKSPACE = [
  { id: "workspace.trocar", titulo: "Trocar de workspace", risco: "muda", cartaoNoChat: false, chat: falta, semRotaDePessoa: ROTA },
  { id: "workspace.criar", titulo: "Criar um workspace", risco: "muda", cartaoNoChat: false, chat: falta, semRotaDePessoa: ROTA },
  { id: "workspace.entrar", titulo: "Entrar num workspace pelo convite ou pelo domínio", risco: "muda", cartaoNoChat: false, chat: falta, semRotaDePessoa: ROTA },
  { id: "workspace.recusar_convite", titulo: "Recusar um convite", risco: "muda", cartaoNoChat: false, chat: falta, semRotaDePessoa: ROTA },
  { id: "workspace.sair", titulo: "Sair do workspace levando os próprios bots", risco: "arriscada", cartaoNoChat: true, chat: falta, semRotaDePessoa: ROTA },
  { id: "workspace.excluir", titulo: "Excluir o workspace", risco: "pessoa_confirma", cartaoNoChat: true, chat: falta, semRotaDePessoa: ROTA },
  { id: "workspace.ajustar", titulo: "Renomear o workspace ou mudar o endereço", schema: objeto({ nome: P.nome, endereco: P.endereco }, []), risco: "muda", cartaoNoChat: false, chat: vivo, casoDeUso: "workspace.ajustar" },
  { id: "workspace.convidar", titulo: "Convidar pessoas por e-mail", schema: objeto({ emails: P.emails, papel: P.papel }, ["emails"]), risco: "muda", cartaoNoChat: false, chat: vivo, casoDeUso: "workspace.convidar" },
  { id: "workspace.reenviar_convite", titulo: "Reenviar um convite", schema: objeto({ convite: P.convite }, ["convite"]), risco: "muda", cartaoNoChat: false, chat: vivo, casoDeUso: "workspace.reenviar_convite" },
  { id: "workspace.cancelar_convite", titulo: "Cancelar um convite (ou desfazer)", schema: objeto({ convite: P.convite, desfazer: P.desfazer }, ["convite"]), risco: "muda", cartaoNoChat: false, chat: vivo, casoDeUso: "workspace.cancelar_convite" },
  { id: "workspace.criar_link", titulo: "Criar o link de convite", schema: objeto({ dias: P.dias, limite: P.limite, papel: P.papel }, []), risco: "muda", cartaoNoChat: false, chat: vivo, casoDeUso: "workspace.criar_link" },
  { id: "workspace.desligar_link", titulo: "Desligar o link de convite", schema: objeto({}, []), risco: "muda", cartaoNoChat: false, chat: vivo, casoDeUso: "workspace.desligar_link" },
  { id: "workspace.mudar_papel", titulo: "Trocar o papel de alguém", schema: objeto({ pessoa: P.pessoa, papel: P.papel }, ["pessoa", "papel"]), risco: "muda", cartaoNoChat: false, chat: vivo, casoDeUso: "workspace.mudar_papel" },
  { id: "workspace.passar_posse", titulo: "Passar ou assumir a posse do workspace", risco: "pessoa_confirma", cartaoNoChat: true, chat: falta },
  { id: "workspace.remover_membro", titulo: "Remover alguém do workspace", risco: "arriscada", cartaoNoChat: true, chat: falta },
  { id: "workspace.dominio", titulo: "Ligar ou desligar a entrada pelo domínio da empresa", risco: "arriscada", cartaoNoChat: true, chat: falta },
] as const satisfies readonly DefinicaoAcao[];

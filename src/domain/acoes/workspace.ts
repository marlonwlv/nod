import type { DefinicaoAcao } from "../../contracts/acoes.ts";

/**
 * As ações do workspace do time (ADA-252, ADR-200). As de Ajustes › Pessoas têm rota de pessoa
 * (`/api/t/:tenant/workspace/*`); as que trocam a sessão deste aparelho (trocar, criar, entrar pelo convite, recusar,
 * sair, excluir) moram em `/api/conta/*`, públicas no roteador como as da conta (ADR-124).
 */
const ROTA = "troca o cookie deste aparelho: mora em /api/conta (rota pública), como a conta (ADR-124)";
const falta = { estado: "falta", onda: "NOD-395" } as const;

export const ACOES_WORKSPACE = [
  { id: "workspace.trocar", titulo: "Trocar de workspace", risco: "muda", cartaoNoChat: false, chat: falta, semRotaDePessoa: ROTA },
  { id: "workspace.criar", titulo: "Criar um workspace", risco: "muda", cartaoNoChat: false, chat: falta, semRotaDePessoa: ROTA },
  { id: "workspace.entrar", titulo: "Entrar num workspace pelo convite ou pelo domínio", risco: "muda", cartaoNoChat: false, chat: falta, semRotaDePessoa: ROTA },
  { id: "workspace.recusar_convite", titulo: "Recusar um convite", risco: "muda", cartaoNoChat: false, chat: falta, semRotaDePessoa: ROTA },
  { id: "workspace.sair", titulo: "Sair do workspace levando os próprios bots", risco: "arriscada", cartaoNoChat: true, chat: falta, semRotaDePessoa: ROTA },
  { id: "workspace.excluir", titulo: "Excluir o workspace", risco: "pessoa_confirma", cartaoNoChat: true, chat: falta, semRotaDePessoa: ROTA },
  { id: "workspace.ajustar", titulo: "Renomear o workspace ou mudar o endereço", risco: "muda", cartaoNoChat: false, chat: falta },
  { id: "workspace.convidar", titulo: "Convidar pessoas por e-mail", risco: "muda", cartaoNoChat: false, chat: falta },
  { id: "workspace.reenviar_convite", titulo: "Reenviar um convite", risco: "muda", cartaoNoChat: false, chat: falta },
  { id: "workspace.cancelar_convite", titulo: "Cancelar um convite (ou desfazer)", risco: "muda", cartaoNoChat: false, chat: falta },
  { id: "workspace.criar_link", titulo: "Criar o link de convite", risco: "muda", cartaoNoChat: false, chat: falta },
  { id: "workspace.desligar_link", titulo: "Desligar o link de convite", risco: "muda", cartaoNoChat: false, chat: falta },
  { id: "workspace.mudar_papel", titulo: "Trocar o papel de alguém", risco: "muda", cartaoNoChat: false, chat: falta },
  { id: "workspace.passar_posse", titulo: "Passar ou assumir a posse do workspace", risco: "pessoa_confirma", cartaoNoChat: true, chat: falta },
  { id: "workspace.remover_membro", titulo: "Remover alguém do workspace", risco: "arriscada", cartaoNoChat: true, chat: falta },
  { id: "workspace.dominio", titulo: "Ligar ou desligar a entrada pelo domínio da empresa", risco: "arriscada", cartaoNoChat: true, chat: falta },
] as const satisfies readonly DefinicaoAcao[];

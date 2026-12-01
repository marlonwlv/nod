/**
 * Declaração TypeScript do que a 0191 cria (ADA-252, ADR-201), com nomes IDÊNTICOS aos do banco.
 * tests/conformidade/workspaces.test.ts compara isto com o catálogo: um GRANT a mais vira teste vermelho.
 */
export const WORKSPACES = {
  /** Os privilégios EXATOS do nod_app em cada tabela global da 0191 (sem RLS, exceção em gate-rls.ts). */
  privilegios: {
    membros: ["SELECT"],
    convites: ["INSERT", "SELECT"],
    eventos_workspace: ["INSERT", "SELECT"],
  } as Readonly<Record<string, readonly string[]>>,
  /** UPDATE só de coluna: o estado do convite, o lembrete, o reenvio (token e validade novos) e o pedido de outro. */
  colunasAtualizaveis: {
    convites: ["estado", "expira_em", "lembrete_em", "pedido_em", "reenviado_em", "resolvido_em", "token_hash"],
    membros: [],
    eventos_workspace: [],
  } as Readonly<Record<string, readonly string[]>>,
  /** As funções do dono que o nod_app executa (SECURITY DEFINER, search_path fixo). */
  funcoes: [
    "nod_papel_no_workspace(uuid, uuid)",
    "nod_criar_workspace(uuid, text, text, text, text, boolean)",
    "nod_aceitar_convite(bytea, uuid, text, text)",
    "nod_workspaces_do_dominio(uuid)",
    "nod_entrar_por_dominio(uuid, uuid, text, text)",
    "nod_mudar_papel(uuid, uuid, uuid, text)",
    "nod_passar_posse(uuid, uuid, uuid)",
    "nod_desligar_membro(uuid, uuid, uuid, uuid)",
    "nod_ajustar_workspace(uuid, uuid, text, text)",
    "nod_excluir_workspace(uuid, uuid, text)",
    "nod_ligar_dominio(uuid, uuid, boolean)",
    "nod_dominio_do_workspace(uuid)",
  ],
  /** Só as funções acima chamam esta (sem GRANT para o nod_app). */
  interna: "nod_ligar_conta_ao_workspace(uuid, uuid, text, text, text)",
  todos: ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"],
} as const;

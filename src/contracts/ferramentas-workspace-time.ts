import type { JsonSchema } from "./json-schema.ts";
import type { ConviteDto, EnvioDeConviteDto, EventoDto, LinkDto, WorkspaceAtualDto } from "./workspace-time.ts";

/**
 * gerir_workspace (definido em 2026-12-01, ADA-252, ADR-200, ADR-135): QUALQUER bot faz pela conversa o que a pessoa faz
 * em Ajustes › Workspace e Ajustes › Pessoas — ver quem está no workspace, o histórico, convidar por e-mail, reenviar e
 * cancelar convite, criar e desligar o link, trocar o papel de alguém e renomear ou mudar o endereço. Cada ação passa pelo
 * MESMO serviço da tela (src/use-cases/workspaces-time.ts), no escopo da pessoa dona do turno. Só existe com
 * NOD_WORKSPACES=1 (o serviço nasce nas contas). Remover alguém, passar a posse e o domínio da empresa (risco arriscada e
 * pessoa_confirma) esperam o cartão no chat e ficam na tela por ora (src/domain/acoes/workspace.ts).
 *
 * Não confundir com ferramentas-workspace.ts (as workspace_* das pastas do computador, outra coisa). Mora fora de
 * ferramentas-nod.ts pelo gatilho de 200 linhas da EMENDA 26 e é espalhada em FERRAMENTAS_NOD.
 */

export const ACOES_GERIR_WORKSPACE = ["ver", "historico", "convidar", "reenviar_convite", "cancelar_convite", "criar_link", "desligar_link", "mudar_papel", "ajustar"] as const;
export type AcaoGerirWorkspace = (typeof ACOES_GERIR_WORKSPACE)[number];
/** As que só leem (risco leitura: não mudam nada e não pedem turno limpo). */
export const LEITURAS_DO_WORKSPACE: readonly AcaoGerirWorkspace[] = ["ver", "historico"];

/** As propriedades de cada ação; o registro (src/domain/acoes/workspace.ts) reusa as mesmas. */
export const PROPRIEDADES_WORKSPACE_TIME = {
  emails: { type: "array", items: { type: "string", minLength: 3, maxLength: 254 }, minItems: 1, maxItems: 50, description: "convidar: os e-mails das pessoas (até 50)." },
  papel: { type: "string", enum: ["membro", "admin"], description: "convidar, criar_link e mudar_papel: membro (usa os próprios bots e vê quem está) ou admin (também convida, muda papéis e remove). Sem ele, membro." },
  convite: { type: "string", minLength: 1, maxLength: 254, description: "reenviar_convite e cancelar_convite: o e-mail do convite (como aparece em ver) ou o id." },
  desfazer: { type: "boolean", description: "Só em cancelar_convite: true reabre o convite cancelado agora há pouco." },
  pessoa: { type: "string", minLength: 1, maxLength: 254, description: "mudar_papel: a pessoa, pelo nome, pelo e-mail ou pelo id (como aparece em ver)." },
  dias: { type: "integer", description: "criar_link: quantos dias o link vale, 1, 7 ou 30 (sem ele, 7)." },
  limite: { type: "integer", description: "criar_link: quantas pessoas entram pelo link, de 1 a 500 (sem ele, 10)." },
  nome: { type: "string", minLength: 1, maxLength: 60, description: "ajustar: o nome novo do workspace." },
  endereco: { type: "string", minLength: 1, maxLength: 60, description: "ajustar: o endereço novo (letras minúsculas, números e hífen)." },
} as const satisfies Record<string, JsonSchema>;

export const FERRAMENTAS_WORKSPACE_TIME = {
  gerir_workspace: {
    type: "object",
    description:
      "O workspace do time em que a pessoa está (as pessoas que dividem este nod, Ajustes › Pessoas; não são as pastas do computador). Ações: ver (nome, endereço, quem está e com que papel, os convites abertos e o link, e o papel de quem pede), historico (quem fez o quê), convidar {emails, papel?}, reenviar_convite {convite}, cancelar_convite {convite, desfazer?}, criar_link {dias?, limite?, papel?} (devolve a URL para a pessoa copiar), desligar_link, mudar_papel {pessoa, papel} e ajustar {nome?, endereco?}. Use quando a pessoa pedir; uma ação por chamada. Só dono e admin convidam e mudam papéis: a recusa volta explicada, conte em uma frase. Remover alguém, passar a posse e a entrada pelo domínio da empresa ainda são pela tela (Ajustes › Pessoas): diga isso. Nome ambíguo ou desconhecido volta com as opções: pergunte antes de chamar de novo.",
    properties: {
      acao: { type: "string", enum: [...ACOES_GERIR_WORKSPACE] },
      ...PROPRIEDADES_WORKSPACE_TIME,
    },
    required: ["acao"],
    additionalProperties: false,
  },
} as const satisfies Record<string, JsonSchema>;

export type ArgsGerirWorkspace = {
  acao: AcaoGerirWorkspace;
  emails?: string[];
  papel?: "membro" | "admin";
  convite?: string;
  desfazer?: boolean;
  pessoa?: string;
  dias?: number;
  limite?: number;
  nome?: string;
  endereco?: string;
};

/** O workspace do jeito que o bot o recebe: sem ids de convite e datas em dia (AAAA-MM-DD). `link.url` só para quem gere e em turno limpo. */
export type WorkspaceParaBot = {
  nome: string;
  endereco: string | null;
  pessoal: boolean;
  seu_papel: "dono" | "admin" | "membro";
  sem_dono: boolean;
  dominio: string | null;
  membros: { nome: string; email: string | null; papel: "dono" | "admin" | "membro"; voce: boolean }[];
  convites: { email: string; papel: "admin" | "membro"; vale_ate: string; vencido: boolean; pediu_outro: boolean }[];
  link: { url?: string; papel: "admin" | "membro"; vale_ate: string; limite: number; usos: number; vencido: boolean } | null;
};

export type ErroGerirWorkspace = "fora_da_conversa" | "indisponivel" | "entrada_invalida" | "nao_permitido" | "nao_encontrado" | "nome_ambiguo" | "recusado";

export type ResultadoGerirWorkspace =
  | { ok: true; acao: "ver"; workspace: WorkspaceParaBot; instrucao: string }
  | { ok: true; acao: "historico"; eventos: { dia: string; frase: string }[]; instrucao: string }
  | {
    ok: true;
    acao: Exclude<AcaoGerirWorkspace, "ver" | "historico">;
    feito: string;
    envios?: { email: string; resultado: EnvioDeConviteDto["resultado"] }[];
    invalidos?: string[];
    link?: { url: string; papel: "admin" | "membro"; vale_ate: string; limite: number };
    instrucao: string;
  }
  | { ok: false; erro: ErroGerirWorkspace; instrucao: string; opcoes?: string[] };

export type ContratoFerramentasWorkspaceTime = { gerir_workspace: { args: ArgsGerirWorkspace; resultado: ResultadoGerirWorkspace } };

export type EscopoDoWorkspace = { tenantId: string; pessoaId: string };

/**
 * O serviço da tela que o chat chama (o `ServicoWorkspaces` de src/use-cases/workspaces-time.ts satisfaz este recorte).
 * Abre a PRÓPRIA transação: por isso o chat o chama como efeito, fora da transação do turno (NOD-263, NOD-266).
 */
export interface ServicoWorkspaceDoTime {
  estado(escopo: EscopoDoWorkspace): Promise<WorkspaceAtualDto>;
  historico(escopo: EscopoDoWorkspace): Promise<EventoDto[]>;
  convidar(escopo: EscopoDoWorkspace, e: { emails: unknown; papel?: unknown }): Promise<{ envios: EnvioDeConviteDto[]; invalidos: string[] }>;
  reenviar(escopo: EscopoDoWorkspace, conviteId: string): Promise<ConviteDto>;
  cancelar(escopo: EscopoDoWorkspace, conviteId: string, desfazer?: boolean): Promise<{ ok: true }>;
  criarLink(escopo: EscopoDoWorkspace, e: { dias?: unknown; limite?: unknown; papel?: unknown }): Promise<LinkDto>;
  desligarLink(escopo: EscopoDoWorkspace): Promise<{ ok: true }>;
  mudarPapel(escopo: EscopoDoWorkspace, alvo: string, e: { papel: unknown }): Promise<{ ok: true }>;
  ajustar(escopo: EscopoDoWorkspace, e: { nome?: unknown; endereco?: unknown }): Promise<{ nome: string; endereco: string | null }>;
}

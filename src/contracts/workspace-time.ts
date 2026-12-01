/**
 * O workspace do time na tela (ADA-252, ADR-200). Só tipos: a web importa com `import type`.
 * `/api/conta/workspaces/*` (o seletor, a troca e o convite) e `/api/t/:tenant/workspace/*` (Ajustes › Workspace e Pessoas).
 */

export type PapelDto = "dono" | "admin" | "membro";

/** Um workspace no seletor (Paper 01 · seletor). */
export type WorkspaceNoSeletorDto = { tenantId: string; nome: string; pessoal: boolean; papel: PapelDto; atual: boolean; pedidos: number };

/** "Convite para Leapy · Entrar / Recusar" no seletor (decisão (a) do Marlon, 01/12). `dominio`: entra pelo domínio da empresa. */
export type ConviteNoSeletorDto = { id: string; tenantId: string; workspace: string; papel: "admin" | "membro"; quem: string | null; expiraEm: number | null; origem: "convite" | "dominio" };

/** Uma conta do navegador com os workspaces dela (D5: os dois "Pessoal" se distinguem pelo e-mail). */
export type ContaNoSeletorDto = {
  email: string;
  /** A conta da sessão desta aba. */
  atual: boolean;
  /** A sessão guardada desta conta caiu: só a linha dela fica cinza, com "Entrar de novo" (Paper 255 J5-1). */
  expirada: boolean;
  workspaces: WorkspaceNoSeletorDto[];
  convites: ConviteNoSeletorDto[];
};

export type SeletorDto = { contas: ContaNoSeletorDto[]; podeAdicionarConta: boolean };

export type MembroDto = { pessoaId: string; nome: string; iniciais: string; email: string | null; papel: PapelDto; entrouEm: number; voce: boolean };
export type ConviteDto = { id: string; email: string; papel: "admin" | "membro"; criadoEm: number; expiraEm: number; vencido: boolean; pedido: boolean; reenviadoEm: number | null };
export type LinkDto = { id: string; url: string; papel: "admin" | "membro"; expiraEm: number; limite: number; usos: number; vencido: boolean };

/** Ajustes › Workspace e Ajustes › Pessoas. */
export type WorkspaceAtualDto = {
  tenantId: string;
  nome: string;
  endereco: string | null;
  pessoal: boolean;
  papel: PapelDto;
  dominio: string | null;
  /** Domínio do e-mail de quem vê (o que dá para ligar). */
  meuDominio: string | null;
  /** Os times de antes do ADA-252 nasceram sem dono: um admin assume a posse. */
  semDono: boolean;
  membros: MembroDto[];
  /** Só para dono e admin. */
  convites: ConviteDto[];
  link: LinkDto | null;
  pedidos: number;
};

export type EventoDto = { em: number; frase: string };

/** O que a página do convite (`/c/:token`) mostra antes de entrar. Nunca diz se o workspace existe quando não vale. */
export type PreviaConviteDto =
  | { estado: "aberto" | "vencido" | "esgotado"; workspace: string; quem: string; papel: "admin" | "membro"; expiraEm: number; tipo: "email" | "link"; pedido: boolean }
  | { estado: "invalido" };

/** Resultado do convite por e-mail, um por endereço (Paper 250 J4-1/J4-2: o erro fica na própria linha). */
export type EnvioDeConviteDto = { email: string; resultado: "enviado" | "ja_convidado" | "ja_membro" | "invalido" | "nao_saiu" };

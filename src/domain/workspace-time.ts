import { normalizarEmail } from "./conta.ts";

/**
 * O workspace do time (ADA-252, ADR-201): o workspace é o tenant. Aqui ficam as regras puras: papéis, endereço, a lista
 * de e-mails colada no convite, a validade dos convites e os textos que o Nod manda no chat. Sem banco, sem relógio
 * (`agora` por parâmetro).
 */

export type Papel = "dono" | "admin" | "membro";
export type PapelDeConvite = Exclude<Papel, "dono">;
export const PAPEIS_DE_CONVITE: readonly PapelDeConvite[] = ["membro", "admin"];

/** Dono e admin gerem pessoas, convites e o workspace (D4: o admin mexe em outro admin, nunca no dono). */
export const gere = (p: Papel | null | undefined): boolean => p === "dono" || p === "admin";

/** definido em 2026-12-01 (Paper 250 J1-1): 7 dias para o convite por e-mail; o link escolhe 1, 7 ou 30. */
export const DIA_MS = 86_400_000;
export const VALIDADE_CONVITE_MS = 7 * DIA_MS;
export const DIAS_DO_LINK = [1, 7, 30] as const;
export const LIMITES_DO_LINK = [1, 5, 10, 25, 50, 100] as const;
/** definido em 2026-12-01 (escopo do Marlon): o lembrete do convite pendente sai uma vez, 3 dias depois. */
export const LEMBRETE_MS = 3 * DIA_MS;
/** Quantos e-mails um envio leva (Paper 250 J4-4: colou uma lista de 20). */
export const MAX_EMAILS_POR_ENVIO = 50;
/**
 * definido em 2026-12-01 (revisão do PR #427): convites por conta em 24 h, somando todos os workspaces dela. O e-mail
 * sai do remetente do nod com nomes que quem convida escolhe: sem teto, uma conta nova virava canal de spam.
 */
export const MAX_CONVITES_POR_DIA = 200;
/** Quantas sessões de outras contas o navegador guarda (ADR-201 §9). */
export const MAX_OUTRAS_CONTAS = 4;

export const NOME_MAX = 60;

/**
 * Endereços que não podem ser de um workspace: os caminhos do próprio app e nomes que se passariam pelo nod.
 * definido em 2026-12-01 (Paper 249 J1-4).
 */
export const ENDERECOS_RESERVADOS: ReadonlySet<string> = new Set([
  "admin", "api", "app", "ajuda", "backoffice", "blog", "conta", "contas", "convite", "convites", "docs", "entrar", "help",
  "login", "logout", "mcp", "nod", "nodbot", "nod-bot", "oficial", "pessoal", "sair", "seguranca", "site", "status", "suporte",
  "support", "www", "workspace", "workspaces",
]);

/** O nome que a pessoa digitou, aparado; null = vazio ou longo demais. */
export function nomeDoWorkspace(bruto: unknown): string | null {
  if (typeof bruto !== "string") return null;
  const n = bruto.trim().replace(/\s+/g, " ");
  return n.length >= 1 && n.length <= NOME_MAX ? n : null;
}

/** Sugestão de endereço a partir do nome: minúsculas, sem acento, hífen no lugar dos espaços (Paper 249 J1-2). */
export function enderecoSugerido(nome: string): string {
  const base = nome
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return base.length >= 3 ? base : base.padEnd(3, "0");
}

export type ProblemaEndereco = "formato" | "reservado";

/** O endereço como o banco aceita (CHECK tenants_endereco_formato): 3 a 40, minúsculas, dígitos e hífen no meio. */
export function problemaDoEndereco(e: string): ProblemaEndereco | null {
  if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(e)) return "formato";
  if (ENDERECOS_RESERVADOS.has(e)) return "reservado";
  return null;
}

/** O endereço que veio da tela ou do chat; null = vazio (o servidor sugere pelo nome). */
export function lerEndereco(bruto: unknown): string | null {
  if (typeof bruto !== "string") return null;
  const e = bruto.trim().toLowerCase().replace(/^.*\/w\//, "");
  return e === "" ? null : e;
}

/**
 * A lista que a pessoa colou ou digitou (Paper 250 J4-1, J4-4): separa por vírgula, ponto e vírgula, espaço ou linha,
 * aceita "Nome <email>", tira repetidos e devolve os que não são e-mail para a tela mostrar na própria linha.
 */
export function lerListaDeEmails(bruto: unknown): { validos: string[]; invalidos: string[] } {
  const partes = (Array.isArray(bruto) ? bruto.filter((x): x is string => typeof x === "string").join("\n") : typeof bruto === "string" ? bruto : "")
    .split(/[\n,;]+/)
    .flatMap((p) => {
      const m = /<([^>]+)>/.exec(p);
      return m ? [m[1] ?? ""] : p.split(/\s+/);
    })
    .map((p) => p.trim())
    .filter(Boolean);
  const validos: string[] = [];
  const invalidos: string[] = [];
  for (const p of partes) {
    const e = normalizarEmail(p);
    if (!e) {
      if (!invalidos.includes(p)) invalidos.push(p);
    } else if (!validos.includes(e)) validos.push(e);
  }
  return { validos, invalidos };
}

export function lerPapelDeConvite(bruto: unknown): PapelDeConvite | null {
  return bruto === "admin" || bruto === "membro" ? bruto : null;
}

export function lerDiasDoLink(bruto: unknown): (typeof DIAS_DO_LINK)[number] | null {
  return DIAS_DO_LINK.find((d) => d === bruto) ?? null;
}

export function lerLimiteDoLink(bruto: unknown): number | null {
  return typeof bruto === "number" && Number.isInteger(bruto) && bruto >= 1 && bruto <= 500 ? bruto : null;
}

/** Iniciais de um nome (até 3 letras): "Rafa Lima" → "RL", "Marlon" → "MA". */
export function iniciaisDe(nome: string): string {
  const palavras = nome.trim().split(/\s+/).filter(Boolean);
  const i = palavras.length > 1 ? `${palavras[0]?.[0] ?? ""}${palavras[palavras.length - 1]?.[0] ?? ""}` : (palavras[0] ?? "").slice(0, 2);
  return ([...i.toUpperCase()].slice(0, 3).join("") || "VC");
}

/** "8 de dezembro" (Paper 250: "vale até 8 de dezembro"). Fuso de Brasília, a do produto. */
export function dataCurta(ms: number): string {
  return new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "long", timeZone: "America/Sao_Paulo" }).format(new Date(ms));
}

export const ROTULO_PAPEL: Record<Papel, string> = { dono: "Dono", admin: "Admin", membro: "Membro" };

/** O que cada papel pode, numa linha (Paper 250 J1-3). */
export const O_QUE_O_PAPEL_PODE: Record<PapelDeConvite, string> = {
  membro: "Usa os próprios bots e vê quem está no workspace.",
  admin: "Também convida, muda papéis e remove pessoas.",
};

// ------------------------------------------------------------------------------------------- textos do Nod no chat

/**
 * ADA-252 (A01 da auditoria de 02/12): como uma pessoa aparece para as outras nos textos do Nod e no seletor. "Você" é
 * o nome provisório de quem ainda não disse o nome (o espaço provisório nasce assim) e, dito por outra pessoa, vira
 * "Você convidou você": nesse caso vale a parte do e-mail antes do @, com a inicial maiúscula.
 */
export function nomeParaOsOutros(nome: string | null | undefined, email: string | null | undefined): string {
  const n = (nome ?? "").trim();
  if (n && !/^voc[eê]$/i.test(n)) return n;
  const local = (email ?? "").split("@")[0]?.trim() ?? "";
  return local ? local[0]!.toUpperCase() + local.slice(1) : "Alguém";
}

/** Paper 251 J1-1: "Marlon Wanderllich convidou você para o Leapy." + linha de detalhe. */
export function textoDoConviteNoChat(c: { quem: string; workspace: string; papel: PapelDeConvite; expiraEm: number }): string {
  return `${c.quem} convidou você para o ${c.workspace}.\nVocê entra como ${c.papel === "admin" ? "admin" : "membro"} · vale até ${dataCurta(c.expiraEm)}`;
}

export function textoDeQuemEntrou(c: { quem: string; workspace: string }): string {
  return `${c.quem} entrou no ${c.workspace}`;
}

/**
 * A primeira linha do Nod no workspace que acabou de abrir para a pessoa (Paper 249 J1-6 e 251 J1-2): quem criou lê que
 * ele nasce vazio; quem entrou pelo convite lê como e por quem. Ela também faz o app abrir na conversa do Nod.
 */
export function textoDeBoasVindas(c: { workspace: string } & ({ criou: true } | { criou: false; papel: Papel; quem: string | null })): string {
  if (c.criou) return `Pronto, o ${c.workspace} é seu. Ele nasce vazio, só comigo.`;
  return `Você entrou no ${c.workspace} como ${c.papel}${c.quem ? ` · convite de ${c.quem}` : ""}`;
}

// As linhas do Nod sobre o que mudou (Paper 254 J2-3, J2-6, J1-6, J3-7, J4-5): uma frase com " · ", sem ponto no fim,
// como as linhas de sistema da conversa.
export function textoDoPapelNovo(c: { workspace: string; papel: PapelDeConvite; quem: string }): string {
  return c.papel === "admin"
    ? `${c.quem} fez você admin do ${c.workspace} · agora você convida, muda papéis e remove pessoas`
    : `${c.quem} fez você membro do ${c.workspace} · convidar, mudar papéis e remover pessoas fica com o dono e os admins`;
}

export function textoDaPosse(c: { workspace: string; quem: string }): string {
  return `${c.quem} passou o ${c.workspace} para você · agora o ${c.workspace} é seu`;
}

export function textoDeQuemSaiu(c: { workspace: string; removida: boolean; bots: number }): string {
  const bots = c.bots === 0 ? "" : c.bots === 1 ? " · o seu bot veio com você" : ` · os seus ${c.bots} bots vieram com você`;
  return c.removida ? `Você não faz mais parte do ${c.workspace}${bots}` : `Você saiu do ${c.workspace}${bots}`;
}

export function textoDaExclusao(c: { workspace: string; quem: string }): string {
  return `${c.quem} excluiu o ${c.workspace} · ninguém mais entra nele`;
}

// ------------------------------------------------------------------------------------------- e-mails

export type EmailDeConvite = { para: string; assunto: string; texto: string; html: string; tipo: "convite" };

const escapar = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

/** Paper 250 J1-5: o e-mail de quem ainda não tem conta (ou não está logado). */
export function emailDeConvite(c: { para: string; quem: string; workspace: string; link: string; expiraEm: number; lembrete?: boolean }): EmailDeConvite {
  const assunto = c.lembrete ? `Lembrete: ${c.quem} convidou você para o ${c.workspace} no nod` : `${c.quem} convidou você para o ${c.workspace} no nod`;
  const vale = `O convite vale até ${dataCurta(c.expiraEm)}.`;
  return {
    para: c.para,
    tipo: "convite",
    assunto,
    texto: `${c.quem} convidou você para o ${c.workspace} no nod.\n\nPara entrar, abra este link:\n${c.link}\n\n${vale} Se não esperava este convite, ignore este e-mail.`,
    html: `<p>${escapar(c.quem)} convidou você para o <b>${escapar(c.workspace)}</b> no nod.</p><p><a href="${escapar(c.link)}">Entrar no ${escapar(c.workspace)}</a></p><p>${escapar(vale)} Se não esperava este convite, ignore este e-mail.</p>`,
  };
}

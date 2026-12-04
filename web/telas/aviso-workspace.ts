import type { PayloadMensagem } from "../../src/contracts/mensagem.ts";
import { esc } from "../lib/render.ts";

/**
 * ADA-252 (ADR-201 §5, Paper 251 J1-1/J1-8/J1-9): o que o Nod escreve no chat quando algo acontece num workspace. O convite
 * vira um cartão ("<quem> convidou você para o <ws>." + "Você entra como … · vale até …" + Recusar / Entrar no <ws>);
 * depois de recusar, entrar ou vencer, o balão fica e os botões viram uma linha de estado. Os outros tipos são uma linha só, com o texto do
 * servidor. Os cliques vão por `data-act` (`ws-convite-entrar`, `ws-convite-recusar`, `ws-abrir`).
 */

export type PayloadDoWorkspace = Extract<PayloadMensagem, { kind: "workspace" }>;

export type SituacaoDoConvite = {
  agora: number;
  /** O que esta tela já fez com o convite. */
  resolvido: "recusado" | "entrou" | null;
  /** A pessoa já está no workspace (o seletor diz): o convite não pede mais nada. */
  jaEsta: boolean;
  /** O workspace aberto agora é o do convite. */
  atual: boolean;
  ocupado: boolean;
};

/** "8 de dezembro" (o mesmo de config-pessoas.ts; aqui sem importar a tela de Pessoas, que o servidor não compila). */
const diaPorExtenso = (ms: number): string => new Date(ms).toLocaleDateString("pt-BR", { day: "numeric", month: "long" });

const linha = (texto: string, extra = ""): string => `<p class="ws-aviso-linha">${esc(texto)}${extra}</p>`;

export function htmlAvisoDoWorkspace(p: PayloadDoWorkspace, texto: string, s: SituacaoDoConvite): string {
  if (p.tipo !== "convite") return linha(texto.trim() || `Algo mudou no ${p.workspace}.`);
  // 251 J1-8/J1-9: o balão do convite fica; só o que vem embaixo dele muda (os botões viram uma linha de estado).
  const [titulo, ...resto] = texto.split("\n");
  const detalhe = resto.join(" ").trim();
  const balao = `<div class="ws-convite-balao"><p>${esc(titulo?.trim() || `Você foi convidado para o ${p.workspace}.`)}</p>${detalhe ? `<small>${esc(detalhe)}</small>` : ""}</div>`;
  const cartao = (embaixo: string): string => `<div class="ws-convite-msg" role="group" aria-label="Convite para o ${esc(p.workspace)}">${balao}${embaixo}</div>`;
  const abrir = s.atual ? "" : ` <button type="button" class="ws-link" data-act="ws-abrir" data-tenant="${esc(p.tenantId)}" data-nome="${esc(p.workspace)}">Abrir o ${esc(p.workspace)}</button>`;
  if (s.resolvido === "recusado") return cartao(linha(`Você recusou o convite para o ${p.workspace}.`));
  if (s.resolvido === "entrou" || s.jaEsta) return cartao(linha(`Você está no ${p.workspace}.`, abrir));
  if (p.expiraEm !== undefined && p.expiraEm <= s.agora) return cartao(linha(`Este convite venceu em ${diaPorExtenso(p.expiraEm)}. Peça outro a quem convidou.`));
  const ocupado = s.ocupado ? " disabled" : "";
  const recusar = p.conviteId ? `<button type="button" class="bt sm fantasma" data-act="ws-convite-recusar" data-convite="${esc(p.conviteId)}"${ocupado}>Recusar</button>` : "";
  const entrar = p.conviteId ? `<button type="button" class="bt sm" data-act="ws-convite-entrar" data-convite="${esc(p.conviteId)}" data-nome="${esc(p.workspace)}"${ocupado}>Entrar no ${esc(p.workspace)}</button>` : "";
  return cartao(`<div class="ws-convite-acoes">${recusar}${entrar}</div>`);
}

/**
 * Quem desenha a conversa (web/telas/conversa.ts) só tem o `estado` do reducer; o que esta tela sabe do convite (recusado
 * agora, já está no workspace) mora no controlador dos workspaces, e o main o liga aqui. Sem ligação (flag desligada),
 * o convite aparece como chegou.
 */
let situacaoDe: ((p: PayloadDoWorkspace) => Omit<SituacaoDoConvite, "agora">) | null = null;
export function lerSituacaoDosConvites(fn: ((p: PayloadDoWorkspace) => Omit<SituacaoDoConvite, "agora">) | null): void {
  situacaoDe = fn;
}
export function situacaoDoConvite(p: PayloadDoWorkspace, agora: number): SituacaoDoConvite {
  return { agora, ...(situacaoDe?.(p) ?? { resolvido: null, jaEsta: false, atual: false, ocupado: false }) };
}

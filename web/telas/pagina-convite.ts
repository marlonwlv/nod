import type { PreviaConviteDto } from "../../src/contracts/workspace-time.ts";
import { esc } from "../lib/render.ts";
import { diaPorExtenso } from "./config-pessoas.ts";

/**
 * ADA-252 (Paper 251 J4–J5, telas 23–29): a página do convite (`/c/<token>`), um cartão no meio da tela. Aberto: Entrar no
 * <ws>; vencido: Pedir um convite novo / Agora não; esgotado; inválido — a mesma resposta para o que não existe e o que a
 * pessoa não pode ver (J5-2). Os cliques vão por `data-wsc`.
 */

export type PaginaDoConvite = {
  previa: PreviaConviteDto | null;
  /** A sessão desta aba: conta de verdade ("conta") ou o espaço provisório, que ainda precisa entrar ("provisoria"). */
  sessao: "conta" | "provisoria";
  ocupado: boolean;
  /** Pediu um convite novo agora (J4-2). */
  pedido: boolean;
  /** O aceite voltou dizendo que o convite é de outro e-mail (J3-1). */
  outroEmail: boolean;
  erro: string | null;
};

/** A marca do nod (a mesma do topo da barra), maior. */
const LOGO_NOD = '<svg class="logo-nod" width="56" height="56" viewBox="0 0 32 32" aria-hidden="true"><rect class="logo-fundo" width="32" height="32" rx="7.5"/><g class="logo-olhos" transform="rotate(14 16 16)"><rect x="8.6" y="8.5" width="5.6" height="15" rx="2.8"/><rect x="17.8" y="8.5" width="5.6" height="15" rx="2.8"/></g></svg>';

const bt = (wsc: string, rotulo: string, classe: string, ocupado = false): string => `<button type="button" class="bt ${classe}" data-wsc="${wsc}"${ocupado ? " disabled" : ""}>${esc(rotulo)}</button>`;

function cartao(titulo: string, texto: string, botoes: string, erro: string | null = null): string {
  return `<div class="wsc-cartao"><span class="wsc-logo" aria-hidden="true">${LOGO_NOD}</span><h1 id="wsc-titulo">${esc(titulo)}</h1><p>${esc(texto)}</p>${erro ? `<p class="ws-erro" role="alert">${esc(erro)}</p>` : ""}<div class="wsc-botoes">${botoes}</div></div>`;
}

export function htmlPaginaDoConvite(p: PaginaDoConvite): string {
  const v = p.previa;
  if (!v && p.erro) return cartao("Não deu para abrir o convite", p.erro, `${bt("reler", "Tentar de novo", "pri wsc-largo")}${bt("fechar", "Agora não", "fantasma")}`);
  if (!v) return `<div class="wsc-cartao"><span class="wsc-logo" aria-hidden="true">${LOGO_NOD}</span><p role="status">Abrindo o convite…</p></div>`;
  const irAoNod = bt("fechar", "Ir para o nod", "wsc-largo");
  if (v.estado === "invalido") return cartao("Não encontramos este convite", "O link está errado ou você não tem acesso. Se alguém convidou você, use o link do e-mail.", irAoNod);
  const quem = v.quem;
  const ws = v.workspace;
  if (p.outroEmail) return cartao("Este convite é para outro e-mail", `O convite de ${quem} para o ${ws} foi para outro endereço. Entre com a conta desse e-mail para aceitar.`, `${bt("adicionar-conta", "Entrar com outra conta", "pri wsc-largo", p.ocupado)}${bt("fechar", "Agora não", "fantasma")}`);
  if (v.estado === "esgotado") return cartao("Este link já foi usado", `O link de ${quem} para o ${ws} já chegou ao limite de pessoas. Peça um link novo a ${quem}.`, irAoNod);
  if (v.estado === "vencido") {
    if (v.tipo === "link") return cartao("Este link venceu", `O link de ${quem} para o ${ws} valia até ${diaPorExtenso(v.expiraEm)}. Peça um link novo a ${quem}.`, irAoNod);
    if (p.pedido || v.pedido) return cartao("Pedido enviado", `Avisamos ${quem}. O convite novo para o ${ws} chega no seu e-mail.`, irAoNod);
    return cartao("Este convite venceu", `O convite de ${quem} para o ${ws} valia até ${diaPorExtenso(v.expiraEm)}. Peça outro: o convite novo chega no seu e-mail.`, `${bt("pedir-outro", "Pedir um convite novo", "pri wsc-largo", p.ocupado)}${bt("fechar", "Agora não", "fantasma")}`, p.erro);
  }
  const papel = v.papel === "admin" ? "admin" : "membro";
  const texto = `${quem} convidou você para o ${ws}. Você entra como ${papel} · vale até ${diaPorExtenso(v.expiraEm)}.`;
  if (p.sessao === "provisoria") return cartao(`Entrar no ${ws}`, `${texto} Para entrar, use a sua conta: Google ou um código no e-mail.`, `${bt("entrar-na-conta", "Entrar com a minha conta", "pri wsc-largo", p.ocupado)}${bt("fechar", "Agora não", "fantasma")}`, p.erro);
  return cartao(`Entrar no ${ws}`, texto, `${bt("aceitar", p.ocupado ? "Entrando…" : `Entrar no ${ws}`, "pri wsc-largo", p.ocupado)}${bt("fechar", "Agora não", "fantasma")}`, p.erro);
}

import type { PreviaConviteDto } from "../../src/contracts/workspace-time.ts";
import { htmlPaginaDoConvite, type PaginaDoConvite } from "../telas/pagina-convite.ts";
import { ErroApi } from "./erro-api.ts";
import { fraseDoErroDoWorkspace } from "./workspaces.ts";

/**
 * ADA-252 (Paper 251 J2, J4, J5): o link do convite (`/c/<token>`). O servidor serve o index.html nesse caminho; o boot
 * guarda o token (localStorage, sobrevive ao login que recarrega a página) e tira o caminho da URL. Com sessão de conta,
 * o cartão "Entrar no <ws>"; sem sessão, a tela de entrar de sempre, e depois do login o aceite continua sozinho.
 */

export const CHAVE_CONVITE = "nod.convite";
type Guardado = { token: string; viaLogin: boolean };
type Armazem = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const TOKEN = /^[A-Za-z0-9_-]{20,100}$/;

/** O token de `/c/<token>` (com ou sem a barra no fim); null fora desse caminho. */
export function tokenDoCaminho(caminho: string): string | null {
  const m = /^\/c\/([^/]+)\/?$/.exec(caminho);
  return m?.[1] && TOKEN.test(m[1]) ? m[1] : null;
}

export function guardarConvite(s: Armazem, token: string, viaLogin: boolean): void {
  try { s.setItem(CHAVE_CONVITE, JSON.stringify({ token, viaLogin } satisfies Guardado)); } catch { /* sem storage: o link vale só nesta visita */ }
}

export function conviteGuardado(s: Armazem): Guardado | null {
  try {
    const v = JSON.parse(s.getItem(CHAVE_CONVITE) ?? "null") as unknown;
    if (typeof v !== "object" || v === null) return null;
    const { token, viaLogin } = v as Record<string, unknown>;
    return typeof token === "string" && TOKEN.test(token) ? { token, viaLogin: viaLogin === true } : null;
  } catch {
    return null;
  }
}

export function esquecerConvite(s: Armazem): void {
  try { s.removeItem(CHAVE_CONVITE); } catch { /* sem storage */ }
}

export type DepsDaPaginaDoConvite = {
  doc: Document;
  armazem: Armazem;
  token: string;
  sessao: "conta" | "provisoria";
  /** Veio da tela de entrar com o convite guardado: com o convite aberto, entra sem pedir o clique de novo. */
  automatico: boolean;
  api: {
    previa(token: string): Promise<PreviaConviteDto>;
    aceitar(o: { token: string }): Promise<{ trocaApp: string | null }>;
    pedirOutro(token: string): Promise<{ ok: true }>;
  };
  depoisDaTroca: (trocaApp: string | null) => Promise<boolean>;
  /** O espaço provisório: abre o "Criar conta ou entrar" de sempre; o convite fica guardado para depois. */
  entrarNaConta: () => void;
  /** O convite é de outro e-mail: guarda esta conta e vai para a tela de entrar. */
  adicionarConta: () => void;
};

/** Abre o cartão do convite por cima do app. Devolve o fechar (para testes e para o main). */
export function abrirPaginaDoConvite(d: DepsDaPaginaDoConvite): () => void {
  let p: PaginaDoConvite = { previa: null, sessao: d.sessao, ocupado: false, pedido: false, outroEmail: false, erro: null };
  const fundo = d.doc.createElement("div");
  fundo.className = "wsc-pagina";
  fundo.setAttribute("role", "dialog");
  fundo.setAttribute("aria-modal", "true");
  fundo.setAttribute("aria-labelledby", "wsc-titulo");
  d.doc.body.append(fundo);
  const desenhar = (): void => {
    fundo.innerHTML = htmlPaginaDoConvite(p);
    fundo.querySelector<HTMLElement>(".wsc-botoes .bt:not([disabled])")?.focus({ preventScroll: true });
  };
  const mudar = (x: Partial<PaginaDoConvite>): void => { p = { ...p, ...x }; desenhar(); };
  const fechar = (): void => { esquecerConvite(d.armazem); fundo.remove(); };

  async function aceitar(): Promise<void> {
    if (p.ocupado) return;
    mudar({ ocupado: true, erro: null });
    try {
      const r = await d.api.aceitar({ token: d.token });
      esquecerConvite(d.armazem);
      if (await d.depoisDaTroca(r.trocaApp)) return;
      mudar({ ocupado: false, erro: "Você entrou, mas o app não conseguiu abrir o workspace. Feche e abra o nod." });
    } catch (e) {
      if (e instanceof ErroApi && e.codigo === "nao_permitido") return mudar({ ocupado: false, outroEmail: true });
      // Venceu ou esgotou entre a prévia e o clique (ou não vale mais): a prévia nova diz qual.
      if (e instanceof ErroApi && (e.codigo === "estado_invalido" || e.codigo === "nao_encontrado")) {
        const previa = await d.api.previa(d.token).catch(() => ({ estado: "invalido" as const }));
        return mudar({ ocupado: false, previa });
      }
      mudar({ ocupado: false, erro: fraseDoErroDoWorkspace(e) });
    }
  }

  fundo.addEventListener("click", (ev) => {
    const el = (ev.target as Element | null)?.closest?.<HTMLElement>("[data-wsc]");
    if (!el || (el as HTMLButtonElement).disabled) return;
    switch (el.dataset.wsc) {
      case "aceitar": void aceitar(); return;
      case "fechar": fechar(); return;
      case "reler": mudar({ erro: null }); ler(); return;
      case "entrar-na-conta": guardarConvite(d.armazem, d.token, true); fundo.remove(); d.entrarNaConta(); return;
      case "adicionar-conta": guardarConvite(d.armazem, d.token, true); fundo.remove(); d.adicionarConta(); return;
      case "pedir-outro":
        mudar({ ocupado: true, erro: null });
        void d.api.pedirOutro(d.token).then(() => mudar({ ocupado: false, pedido: true }), (e: unknown) => mudar({ ocupado: false, erro: fraseDoErroDoWorkspace(e, { nao_encontrado: "Este convite não vale mais." }) }));
        return;
      default:
    }
  });
  fundo.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && !p.ocupado) { ev.preventDefault(); fechar(); } });
  const ler = (): void => {
    void d.api.previa(d.token).then(
      (previa) => {
        mudar({ previa, erro: null });
        if (previa.estado === "aberto" && d.automatico && d.sessao === "conta") void aceitar();
      },
      (e: unknown) => mudar({ erro: fraseDoErroDoWorkspace(e) }),
    );
  };
  desenhar();
  ler();
  return fechar;
}

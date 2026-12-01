import type { IncomingMessage } from "node:http";
import { MAX_OUTRAS_CONTAS } from "../../../domain/workspace-time.ts";
import { ErroDeDominio } from "../../../domain/erro.ts";
import type { Escopo } from "../../../shared/types.ts";
import type { Quem, SessaoNova } from "../../../use-cases/conta.ts";
import type { ServicoWorkspaces } from "../../../use-cases/workspaces-time.ts";
import type { Ctx, CtxPublico, Metodo, Rota } from "../roteador.ts";
import { assinar, cabecalhoCookieSessao, COOKIE_SESSAO, lerAssinado, PERMANENCIA_SESSAO_S } from "../sessao-cookie.ts";
import type { GuardaSessao } from "../sessao-revogavel.ts";
import { TABELA_ERROS } from "../erros.ts";
import { lerCookies } from "../util.ts";
import { origemAceita, quemDaSessao } from "./conta.ts";

/**
 * O workspace do time na web (ADA-252, ADR-200). Só existem com NOD_WORKSPACES=1 (compor.ts), que exige NOD_CONTAS.
 *
 *  - `/api/conta/workspaces/*` e `/api/conta/convite/*`: públicas no roteador (a sessão é lida aqui, com o sid, como as
 *    da conta), porque trocam o cookie deste aparelho: o seletor, trocar, criar, entrar pelo convite, sair, excluir e as
 *    outras contas do navegador (ADR-200 §9). Mesmo Origin e no-store, como as da conta.
 *  - `/api/t/:tenant/workspace/*`: Ajustes › Workspace e Pessoas, no escopo da sessão, cada uma com a sua ação no
 *    registro (src/domain/acoes/workspace.ts).
 */
export type DepsRotasWorkspaces = {
  servico: ServicoWorkspaces;
  guarda: GuardaSessao;
  segredo: string;
  seguro: boolean;
  /** O e-mail da conta da sessão (para o seletor nomear a conta guardada que caiu). */
  emailDaSessao(escopo: Escopo): Promise<string | null>;
};

/** O cookie das outras contas deste navegador (ADR-200 §9): a lista assinada de sessões guardadas, só no servidor. */
export const COOKIE_OUTRAS = "nod_outras";
type Guardada = { tn: string; p: string; s: string; e: string };

function lerOutras(req: IncomingMessage, segredo: string): Guardada[] {
  const payload = lerAssinado(lerCookies(req)[COOKIE_OUTRAS], segredo);
  if (!payload) return [];
  try {
    const lista = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as unknown;
    if (!Array.isArray(lista)) return [];
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    return lista
      .filter((g): g is Guardada => typeof g === "object" && g !== null && uuid.test(String(g.tn)) && uuid.test(String(g.p)) && uuid.test(String(g.s)) && typeof g.e === "string" && g.e.length <= 254)
      .slice(0, MAX_OUTRAS_CONTAS);
  } catch {
    return [];
  }
}

function cabecalhoOutras(lista: Guardada[], segredo: string, seguro: boolean): string {
  if (lista.length === 0) return `${COOKIE_OUTRAS}=; Max-Age=0; HttpOnly; SameSite=Strict; Path=/${seguro ? "; Secure" : ""}`;
  const payload = Buffer.from(JSON.stringify(lista.slice(0, MAX_OUTRAS_CONTAS)), "utf8").toString("base64url");
  return `${COOKIE_OUTRAS}=${payload}.${assinar(payload, segredo)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${PERMANENCIA_SESSAO_S}${seguro ? "; Secure" : ""}`;
}

/**
 * As causas que a tela do workspace precisa distinguir (Paper 249, 250, 251, 254, 274). Só estas saem no corpo, como
 * `motivo`; qualquer outra causa continua só no log (como as da Minha conta, rotas/conta.ts).
 */
export const MOTIVOS_WORKSPACE = new Set([
  "endereco_em_uso", "endereco_reservado", "endereco_formato", "vencido", "esgotado", "outro_email", "sozinho", "precisa_sucessor",
  "nome_diferente", "convites por dia", "dominio_em_uso", "dominio_publico", "nome", "papel", "emails", "emails: muitos", "pessoal", "conta guardada expirou",
]);

/** O erro de domínio com um motivo conhecido sai com `motivo`; o resto segue para o tratador geral. */
async function comMotivo(ctx: { json(status: number, corpo: unknown): void }, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (erro) {
    const causa = erro instanceof ErroDeDominio && typeof erro.cause === "string" ? erro.cause : null;
    if (!(erro instanceof ErroDeDominio) || !causa || !MOTIVOS_WORKSPACE.has(causa)) throw erro;
    const { status, mensagem } = TABELA_ERROS[erro.codigo];
    ctx.json(status, { codigo: erro.codigo, mensagem, motivo: causa.replace(/[^a-z_]+/g, "_") });
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function rotasWorkspacesDaConta(d: DepsRotasWorkspaces): Rota[] {
  const quem = quemDaSessao(d);
  const cookie = (s: SessaoNova) => cabecalhoCookieSessao(s.escopo, d.segredo, d.seguro, PERMANENCIA_SESSAO_S, s.sid);
  const rota = (metodo: Metodo, caminho: string, fn: (ctx: CtxPublico, q: Quem, b: Record<string, unknown>) => Promise<void>): Rota => ({
    metodo,
    padrao: new RegExp(`^/conta${caminho}$`),
    publica: true,
    async handler(ctx) {
      if (metodo !== "GET" && !origemAceita(ctx.req)) throw new ErroDeDominio("nao_permitido", { cause: "Origin de outro host" });
      ctx.res.setHeader("cache-control", "no-store");
      const corpo = metodo === "GET" ? {} : await ctx.corpo();
      const q = await quem(ctx);
      await comMotivo(ctx, () => fn(ctx, q, typeof corpo === "object" && corpo !== null && !Array.isArray(corpo) ? (corpo as Record<string, unknown>) : {}));
    },
  });
  /**
   * Responde trocando a sessão deste aparelho (e, se veio, a lista das outras contas). O serviço revogou a sessão de antes
   * no banco; a guarda esquece o cache dela aqui, senão o cookie de antes valeria até CACHE_MS depois (QA do PR #427).
   */
  const comSessao = (ctx: CtxPublico, q: Quem, r: { sessao: SessaoNova; trocaApp: string | null }, extra: Record<string, unknown>, outras?: Guardada[]) => {
    if (q.escopo) d.guarda.esquecer?.(q.escopo);
    ctx.res.setHeader("set-cookie", outras ? [cookie(r.sessao), cabecalhoOutras(outras, d.segredo, d.seguro)] : cookie(r.sessao));
    ctx.json(200, { ...extra, trocaApp: r.trocaApp });
  };
  /**
   * A sessão com que esta aba passa a ser a conta guardada `g`, já no tenant pedido. No navegador e no mesmo tenant, é a
   * própria sessão guardada. Outro tenant, ou o app (o desafio pede o código de troca para a chave da máquina seguir o
   * workspace aberto, ADR-200 §10), passa pela troca do serviço, que confere a conta e revoga a guardada.
   */
  const sessaoDaGuardada = async (q: Quem, g: Guardada, tenantId: string): Promise<{ tenantId: string; sessao: SessaoNova; trocaApp: string | null }> => {
    const daOutra: Quem = { ...q, escopo: { tenantId: g.tn, pessoaId: g.p }, sid: g.s, revogada: null };
    if (tenantId === g.tn && !q.desafioApp) return { tenantId, sessao: { escopo: daOutra.escopo!, sid: g.s }, trocaApp: null };
    return d.servico.trocar(daOutra, { tenantId });
  };
  /** As outras contas guardadas, conferidas (a revogada fica, como "expirada", para a linha cinza da 255 J5-1). */
  const outrasConferidas = async (req: IncomingMessage, atual: Escopo | null) =>
    Promise.all(
      lerOutras(req, d.segredo)
        .filter((g) => !atual || g.tn !== atual.tenantId || g.p !== atual.pessoaId)
        .map(async (g) => {
          const escopo = { tenantId: g.tn, pessoaId: g.p };
          return { g, escopo, viva: await d.guarda.conferir(escopo, g.s).catch(() => false) };
        }),
    );

  return [
    rota("GET", "/workspaces", async (ctx, q) => {
      const outras = await outrasConferidas(ctx.req, q.escopo);
      ctx.json(200, await d.servico.seletor(q, outras.map((o) => ({ escopo: o.escopo, viva: o.viva, email: o.g.e }))));
    }),
    rota("POST", "/workspaces/endereco", async (ctx, q, b) => {
      if (!q.escopo) throw new ErroDeDominio("nao_permitido", { cause: "sem sessão" });
      ctx.json(200, await d.servico.conferirEndereco({ nome: b.nome, endereco: b.endereco }));
    }),
    rota("POST", "/workspaces/criar", async (ctx, q, b) => {
      const r = await d.servico.criar(q, { nome: b.nome, endereco: b.endereco });
      comSessao(ctx, q, r, { tenantId: r.tenantId, nome: r.nome, endereco: r.endereco });
    }),
    /**
     * Trocar de workspace. `conta` (o e-mail) aponta uma das outras contas do navegador: a sessão dela vira a desta aba
     * e a de agora vai para a lista (Paper 255 J2-2).
     */
    rota("POST", "/workspaces/trocar", async (ctx, q, b) => {
      const alvoEmail = typeof b.conta === "string" ? b.conta.trim().toLowerCase() : null;
      const atualEmail = q.escopo ? await d.emailDaSessao(q.escopo) : null;
      if (!alvoEmail || alvoEmail === atualEmail) {
        const r = await d.servico.trocar(q, { tenantId: b.tenantId });
        return comSessao(ctx, q, r, { tenantId: r.tenantId });
      }
      const lista = lerOutras(ctx.req, d.segredo);
      const g = lista.find((x) => x.e === alvoEmail);
      if (!g || !(await d.guarda.conferir({ tenantId: g.tn, pessoaId: g.p }, g.s))) throw new ErroDeDominio("nao_permitido", { cause: "conta guardada expirou" });
      const resto = lista.filter((x) => x !== g);
      // A troca vem ANTES de mexer na sessão desta aba (revisão do PR #427): se o workspace da outra conta sumiu, o erro
      // volta sem derrubar ninguém. Outro tenant ou o app (o desafio pede o código de troca da máquina, ADR-200 §10)
      // passam pelo serviço; o mesmo tenant no navegador só usa a sessão guardada.
      const r = await sessaoDaGuardada(q, g, typeof b.tenantId === "string" ? b.tenantId : g.tn);
      // A sessão desta aba vira uma guardada nova (a troca dentro da outra conta revoga só a dela).
      if (q.escopo && q.sid && atualEmail) {
        const sid = await d.guarda.criar(q.escopo, "web", q.aparelho);
        resto.unshift({ tn: q.escopo.tenantId, p: q.escopo.pessoaId, s: sid, e: atualEmail });
        await d.guarda.revogar(q.escopo, q.sid);
      }
      comSessao(ctx, q, r, { tenantId: r.tenantId }, resto);
    }),
    /**
     * Adicionar conta (255 J1): a conta desta aba fica guardada numa sessão NOVA (o login da outra revoga só a de agora),
     * e esta aba sai para a tela de entrar.
     */
    rota("POST", "/workspaces/adicionar-conta", async (ctx, q) => {
      if (!q.escopo || !q.sid) throw new ErroDeDominio("nao_permitido", { cause: "sem sessão" });
      const email = await d.emailDaSessao(q.escopo);
      if (!email) throw new ErroDeDominio("estado_invalido", { cause: "sem conta" });
      const lista = lerOutras(ctx.req, d.segredo).filter((g) => g.e !== email);
      if (lista.length >= MAX_OUTRAS_CONTAS) throw new ErroDeDominio("limite_atingido", { cause: "contas no navegador" });
      const sid = await d.guarda.criar(q.escopo, "web", q.aparelho);
      lista.unshift({ tn: q.escopo.tenantId, p: q.escopo.pessoaId, s: sid, e: email });
      await d.guarda.revogar(q.escopo, q.sid);
      ctx.res.setHeader("set-cookie", [`${COOKIE_SESSAO}=; Max-Age=0; HttpOnly; SameSite=Strict; Path=/${d.seguro ? "; Secure" : ""}`, cabecalhoOutras(lista, d.segredo, d.seguro)]);
      ctx.json(200, { ok: true });
    }),
    /** A tela de entrar mostra "Voltar para <e-mail>" quando há conta guardada (255 J1-2: a primeira conta continua). */
    rota("GET", "/workspaces/guardadas", async (ctx, q) => {
      const outras = await outrasConferidas(ctx.req, q.escopo);
      ctx.json(200, { contas: outras.filter((o) => o.viva).map((o) => o.g.e) });
    }),
    rota("POST", "/workspaces/voltar", async (ctx, q, b) => {
      const email = typeof b.conta === "string" ? b.conta.trim().toLowerCase() : "";
      const lista = lerOutras(ctx.req, d.segredo);
      const g = lista.find((x) => x.e === email);
      if (!g || !(await d.guarda.conferir({ tenantId: g.tn, pessoaId: g.p }, g.s))) throw new ErroDeDominio("nao_encontrado", { cause: "conta guardada" });
      const resto = lista.filter((x) => x !== g);
      const r = await sessaoDaGuardada(q, g, g.tn);
      if (q.escopo && q.sid) {
        const atual = await d.emailDaSessao(q.escopo);
        if (atual && !resto.some((x) => x.e === atual)) {
          const sid = await d.guarda.criar(q.escopo, "web", q.aparelho);
          resto.unshift({ tn: q.escopo.tenantId, p: q.escopo.pessoaId, s: sid, e: atual });
        }
        await d.guarda.revogar(q.escopo, q.sid);
      }
      comSessao(ctx, q, r, { ok: true }, resto);
    }),
    /** Sair de uma conta guardada (255 J3) ou de todas as guardadas; a desta aba sai pelo "Sair" de sempre. */
    rota("POST", "/workspaces/sair-da-conta", async (ctx, _q, b) => {
      const lista = lerOutras(ctx.req, d.segredo);
      const todas = b.todas === true;
      const email = typeof b.conta === "string" ? b.conta.trim().toLowerCase() : "";
      const saem = todas ? lista : lista.filter((g) => g.e === email);
      for (const g of saem) await d.guarda.revogar({ tenantId: g.tn, pessoaId: g.p }, g.s).catch(() => false);
      ctx.res.setHeader("set-cookie", cabecalhoOutras(lista.filter((g) => !saem.includes(g)), d.segredo, d.seguro));
      ctx.json(200, { ok: true, saiu: saem.length });
    }),
    rota("POST", "/workspaces/sair", async (ctx, q, b) => {
      const r = await d.servico.sair(q, { sucessor: b.sucessor });
      comSessao(ctx, q, r, { bots: r.bots });
    }),
    rota("POST", "/workspaces/excluir", async (ctx, q, b) => {
      const r = await d.servico.excluir(q, { confirmacao: b.confirmacao });
      comSessao(ctx, q, r, { ok: true });
    }),
    // ------------------------------------------------------------------------------------------ convite
    rota("GET", "/convite", async (ctx) => {
      const t = new URL(ctx.req.url ?? "/", "http://x").searchParams.get("t");
      ctx.json(200, await d.servico.previa(t));
    }),
    rota("POST", "/convite/aceitar", async (ctx, q, b) => {
      const r = await d.servico.aceitar(q, { token: b.token, conviteId: b.conviteId });
      comSessao(ctx, q, r, { tenantId: r.tenantId, workspace: r.workspace, novo: r.novo });
    }),
    rota("POST", "/convite/recusar", async (ctx, q, b) => ctx.json(200, await d.servico.recusar(q, { conviteId: b.conviteId }))),
    rota("POST", "/convite/pedir-outro", async (ctx, _q, b) => ctx.json(200, await d.servico.pedirOutro(b.token))),
  ];
}

/** Ajustes › Workspace e Pessoas, no escopo da sessão (`/api/t/:tenant/workspace/*`). */
export function rotasWorkspaceAtual(s: ServicoWorkspaces): Rota[] {
  const corpo = async (c: Ctx): Promise<Record<string, unknown>> => {
    const b = await c.corpo();
    return typeof b === "object" && b !== null && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
  };
  const pid = (c: Ctx) => {
    const id = c.params.pid ?? "";
    if (!UUID.test(id)) throw new ErroDeDominio("nao_encontrado", { cause: "pessoa" });
    return id;
  };
  const rotas: Rota[] = [
    { metodo: "GET", padrao: /^\/workspace$/, async handler(c) { c.json(200, await s.estado(c.escopo)); } },
    { metodo: "GET", padrao: /^\/workspace\/historico$/, async handler(c) { c.json(200, { eventos: await s.historico(c.escopo) }); } },
    { metodo: "POST", acao: "workspace.ajustar", padrao: /^\/workspace$/, async handler(c) { const b = await corpo(c); c.json(200, await s.ajustar(c.escopo, { nome: b.nome, endereco: b.endereco })); } },
    { metodo: "POST", acao: "workspace.convidar", padrao: /^\/workspace\/convites$/, async handler(c) { const b = await corpo(c); c.json(200, await s.convidar(c.escopo, { emails: b.emails, papel: b.papel })); } },
    { metodo: "POST", acao: "workspace.reenviar_convite", padrao: /^\/workspace\/convites\/(?<id>[^/]+)\/reenviar$/, async handler(c) { c.json(200, await s.reenviar(c.escopo, c.params.id!)); } },
    { metodo: "POST", acao: "workspace.cancelar_convite", padrao: /^\/workspace\/convites\/(?<id>[^/]+)\/cancelar$/, async handler(c) { const b = await corpo(c); c.json(200, await s.cancelar(c.escopo, c.params.id!, b.desfazer === true)); } },
    { metodo: "POST", acao: "workspace.criar_link", padrao: /^\/workspace\/link$/, async handler(c) { const b = await corpo(c); c.json(200, await s.criarLink(c.escopo, { dias: b.dias, limite: b.limite, papel: b.papel })); } },
    { metodo: "POST", acao: "workspace.desligar_link", padrao: /^\/workspace\/link\/desligar$/, async handler(c) { c.json(200, await s.desligarLink(c.escopo)); } },
    { metodo: "POST", acao: "workspace.mudar_papel", padrao: /^\/workspace\/membros\/(?<pid>[^/]+)\/papel$/, async handler(c) { const b = await corpo(c); c.json(200, await s.mudarPapel(c.escopo, pid(c), { papel: b.papel })); } },
    { metodo: "POST", acao: "workspace.passar_posse", padrao: /^\/workspace\/membros\/(?<pid>[^/]+)\/posse$/, async handler(c) { c.json(200, await s.passarPosse(c.escopo, pid(c))); } },
    { metodo: "POST", acao: "workspace.remover_membro", padrao: /^\/workspace\/membros\/(?<pid>[^/]+)\/remover$/, async handler(c) { c.json(200, await s.remover(c.escopo, pid(c))); } },
    { metodo: "POST", acao: "workspace.dominio", padrao: /^\/workspace\/dominio$/, async handler(c) { const b = await corpo(c); c.json(200, await s.dominio(c.escopo, { ligar: b.ligar })); } },
  ];
  return rotas.map((r) => (r.publica ? r : { ...r, handler: (c: Ctx) => comMotivo(c, () => r.handler(c)) }));
}

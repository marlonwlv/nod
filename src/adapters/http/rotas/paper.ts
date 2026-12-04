import { createHash, randomBytes } from "node:crypto";
import { LIMITE_CONTAS_POR_APP, nomeDaConta, separarChave } from "../../../domain/contas-do-app.ts";
import { ErroDeDominio } from "../../../domain/erro.ts";
import type { Escopo } from "../../../shared/types.ts";
import { aoConectarApp } from "../../../use-cases/ao-conectar-app.ts";
import { sondarConector } from "../../../use-cases/sondar-conector.ts";
import { COMANDO_PAPER_NATIVO } from "../../../contracts/paper.ts";
import { criarOAuthPaper, PAPER_ISSUER, PAPER_MCP, type CredencialPaper } from "../../integracoes/paper.ts";
import type { Rota } from "../roteador.ts";
import { lerCookies } from "../util.ts";
import { executar, type DentroDeTx } from "./dentro-de-tx.ts";

type Opcoes = { dentro: DentroDeTx; cifrar: (s: string) => string; urlPublica?: string; fetchImpl?: typeof fetch; agora?: () => number };
type Pendente = { escopo: Escopo; slug: string; state: string; verificador: string; clientId: string; expira: number; login?: string; recebido?: boolean; falhou?: boolean; credencial?: CredencialPaper };
const COOKIE = "nod_paper_oauth";
const VALIDADE = 10 * 60_000;

/** OAuth próprio: nenhuma chave Composio, binário Desktop ou URL fornecida pelo modelo. */
export function rotasPaper(op: Opcoes): Rota[] {
  const agora = op.agora ?? Date.now;
  const oauth = criarOAuthPaper(op.fetchImpl, agora);
  const pendentes = new Map<string, Pendente>();
  const chave = (e: Escopo, slug: string) => `${e.tenantId}:${e.pessoaId}:${slug}`;
  const base = op.urlPublica?.replace(/\/$/, "");
  let url: URL | null = null;
  try { url = base ? new URL(base) : null; } catch { /* configuração inválida mantém a integração desligada */ }
  const valido = url && !url.username && !url.password && !url.search && !url.hash && url.pathname === "/" && (url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1"));
  const redirectUri = valido ? `${base}/api/marketplace/paper/callback` : null;
  const atributos = `Path=/api/marketplace/paper/callback; HttpOnly; SameSite=Lax${url?.protocol === "https:" ? "; Secure" : ""}`;
  const limpar = () => { for (const [k, p] of pendentes) if (p.expira <= agora()) pendentes.delete(k); };
  const responderLogin = (ctx: Parameters<Rota["handler"]>[0], p: Pendente) => {
    if (!p.login) throw new ErroDeDominio("estado_invalido");
    ctx.res.setHeader("set-cookie", `${COOKIE}=${p.state}; Max-Age=600; ${atributos}`);
    ctx.json(200, { url: p.login });
  };
  return [
    { metodo: "POST", acao: "apps.conectar", padrao: /^\/marketplace\/(?<slug>paper(?:--[a-z0-9-]+)?)\/conectar$/, async handler(ctx) {
      if (!redirectUri) { ctx.json(200, { conectado: false, frase: "O Paper remoto ainda não foi habilitado neste servidor. A conexão usa login no Paper e não precisa do aplicativo Desktop." }); return; }
      const slug = ctx.params.slug ?? "";
      const partes = separarChave(slug);
      if (!partes || slug.length > 64) throw new ErroDeDominio("entrada_invalida");
      const contasAtuais = await op.dentro(ctx.escopo, async (d) => {
        const c = await d.repos.conectores.buscarPorSlug(slug);
        if (c && (c.ownerId !== ctx.escopo.pessoaId || c.comando !== COMANDO_PAPER_NATIVO)) throw new ErroDeDominio("estado_invalido");
        if (partes.conta) {
          const primeira = await d.repos.conectores.buscarPorSlug("paper");
          if (!primeira?.habilitado || primeira.ownerId !== ctx.escopo.pessoaId || primeira.comando !== COMANDO_PAPER_NATIVO) throw new ErroDeDominio("estado_invalido");
        }
        return (await d.repos.conectores.listar()).filter((x) => x.ownerId === ctx.escopo.pessoaId && x.comando === COMANDO_PAPER_NATIVO && !x.removidoEm).length;
      });
      limpar();
      const k = chave(ctx.escopo, slug);
      const existente = pendentes.get(k);
      // Repetir o clique reutiliza a mesma autorização: não registra clientes sem limite no provedor.
      if (existente && !existente.recebido && !existente.falhou) { responderLogin(ctx, existente); return; }
      const pendentesDaPessoa = [...pendentes.values()].filter((x) => x.escopo.tenantId === ctx.escopo.tenantId && x.escopo.pessoaId === ctx.escopo.pessoaId && !x.recebido && !x.falhou).length;
      if (contasAtuais + pendentesDaPessoa >= LIMITE_CONTAS_POR_APP && !existente) throw new ErroDeDominio("limite_atingido");
      if (pendentes.size >= 1000) throw new ErroDeDominio("limite_atingido");
      const p: Pendente = { escopo: ctx.escopo, slug, state: randomBytes(32).toString("base64url"), verificador: randomBytes(32).toString("base64url"), clientId: "", expira: agora() + VALIDADE };
      pendentes.set(k, p);
      try { p.clientId = await oauth.registrar(redirectUri); } catch { p.falhou = true; throw new ErroDeDominio("integracao_autenticacao"); }
      const login = new URL(`${PAPER_ISSUER}/oauth2/authorize`);
      login.search = new URLSearchParams({ client_id: p.clientId, response_type: "code", redirect_uri: redirectUri, scope: "openid profile email offline_access", resource: PAPER_MCP, state: p.state, code_challenge_method: "S256", code_challenge: createHash("sha256").update(p.verificador).digest("base64url") }).toString();
      p.login = login.toString();
      responderLogin(ctx, p);
    } },
    { metodo: "GET", publica: true, padrao: /^\/marketplace\/paper\/callback$/, async handler(ctx) {
      limpar();
      const q = new URL(ctx.req.url ?? "/", "http://127.0.0.1").searchParams;
      const state = q.get("state");
      const p = [...pendentes.values()].find((x) => x.state === state);
      if (!redirectUri || !p || p.recebido || lerCookies(ctx.req)[COOKIE] !== state) { ctx.json(400, { codigo: "integracao_autenticacao" }); return; }
      p.recebido = true;
      ctx.res.setHeader("set-cookie", `${COOKIE}=; Max-Age=0; ${atributos}`);
      const code = q.get("code");
      if (!code || code.length > 16_384 || q.has("error") || q.get("iss") !== PAPER_ISSUER) p.falhou = true;
      else {
        try { p.credencial = await oauth.trocar(p.clientId, code, redirectUri, p.verificador); }
        catch { p.falhou = true; }
      }
      // O callback não grava conexão: só o verificar da mesma sessão de pessoa a conclui.
      ctx.res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'" });
      ctx.res.end(p.falhou ? "Não foi possível conectar ao Paper. Volte ao Nod e tente novamente." : "Login recebido. Volte ao Nod para concluir a conexão com o Paper.");
    } },
    { metodo: "POST", acao: "apps.verificar", padrao: /^\/marketplace\/(?<slug>paper(?:--[a-z0-9-]+)?)\/verificar$/, async handler(ctx) {
      limpar();
      const slug = ctx.params.slug ?? "";
      const k = chave(ctx.escopo, slug);
      const p = pendentes.get(k);
      if (!p || p.falhou) { ctx.json(200, { conectado: false, falhou: true, causa: "app" }); return; }
      if (!p.credencial) { ctx.json(200, { conectado: false }); return; }
      // Consumir antes do await evita duas verificações gravarem a mesma autorização.
      pendentes.delete(k);
      const salvo = await op.dentro(ctx.escopo, async (d) => {
        await d.repos.composio.travarApp("paper");
        if (pendentes.has(k)) throw new ErroDeDominio("estado_invalido");
        const atual = await d.repos.conectores.buscarPorSlug(slug);
        if (atual && (atual.ownerId !== ctx.escopo.pessoaId || atual.comando !== COMANDO_PAPER_NATIVO)) throw new ErroDeDominio("estado_invalido");
        const contas = (await d.repos.conectores.listar()).filter((c) => c.ownerId === ctx.escopo.pessoaId && c.comando === COMANDO_PAPER_NATIVO && !c.removidoEm && c.slug !== slug);
        if (contas.length >= LIMITE_CONTAS_POR_APP) throw new ErroDeDominio("estado_invalido");
        const conta = separarChave(slug)?.conta;
        if (conta && !contas.some((c) => c.slug === "paper" && c.habilitado)) throw new ErroDeDominio("estado_invalido");
        const envCifrado = op.cifrar(JSON.stringify(p.credencial));
        if (atual) {
          // Trocar de conta OAuth nunca herda as permissões de quem estava conectado antes.
          await d.repos.conectores.limparAcessos(atual.id, slug, agora());
          await d.repos.conectores.atualizarEnv(atual.id, { envCifrado, envChaves: ["OAuth"] });
          if (atual.removidoEm) await d.repos.conectores.restaurar(atual.id);
          await d.repos.conectores.habilitar(atual.id, false);
          return atual.id;
        }
        const c = await d.repos.conectores.criar({ nome: conta ? nomeDaConta("Paper", conta) : "Paper", slug, transporte: "http", comando: COMANDO_PAPER_NATIVO, url: PAPER_MCP, envCifrado, envChaves: ["OAuth"], declaracao: "toca" });
        if (!c) throw new ErroDeDominio("estado_invalido");
        return c.id;
      });
      const r = await op.dentro(ctx.escopo, async (d) => {
        const s = await executar(d, sondarConector, { conectorId: salvo });
        if (s.ok) await executar(d, aoConectarApp, { slug });
        return s;
      });
      ctx.json(200, { conectado: r.ok, conectorId: salvo, ...(r.ok ? {} : { falhou: true, causa: "app" }) });
    } },
  ];
}

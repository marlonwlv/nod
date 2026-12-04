import { ErroSlack } from "./erro.ts";
import type { ClienteSlack, InfoCanal, Instalacao, MensagemDaThread } from "../../contracts/cliente-slack.ts";

/**
 * ADR-200: o cliente HTTP da Web API do Slack. `base` muda só nos testes (um servidor local que imita o Slack).
 * Cada chamada tem prazo de 10 s; um 429 vira `ErroSlack("ratelimited", Retry-After)` e quem chamou decide se tenta de
 * novo. Os tokens vão só no cabeçalho Authorization ou no corpo do POST, nunca na URL.
 */
const PRAZO_MS = 10_000;
/** Teto de páginas de 200 ao ler uma thread (1.000 respostas): o contexto é o fim dela, e o turno espera esta leitura. */
const PAGINAS_DA_THREAD = 5;

type Resposta = Record<string, unknown> & { ok?: boolean; error?: string };

export function criarClienteSlack(opcoes: { base?: string; fetch?: typeof fetch } = {}): ClienteSlack {
  const base = (opcoes.base ?? "https://slack.com/api").replace(/\/$/, "");
  const buscar = opcoes.fetch ?? fetch;

  async function chamar(metodo: string, corpo: Record<string, unknown> | FormData, token?: string, forma: "json" | "form" | "multipart" = "json"): Promise<Resposta> {
    const cabecalhos: Record<string, string> = {};
    if (token) cabecalhos.authorization = `Bearer ${token}`;
    let body: string | FormData;
    if (corpo instanceof FormData) {
      // O fetch põe o content-type com o boundary.
      body = corpo;
    } else if (forma === "form") {
      cabecalhos["content-type"] = "application/x-www-form-urlencoded";
      body = new URLSearchParams(Object.entries(corpo).map(([k, v]): [string, string] => [k, String(v)])).toString();
    } else {
      cabecalhos["content-type"] = "application/json; charset=utf-8";
      body = JSON.stringify(corpo);
    }
    let r: Response;
    try {
      r = await buscar(`${base}/${metodo}`, { method: "POST", headers: cabecalhos, body, signal: AbortSignal.timeout(PRAZO_MS) });
    } catch (e) {
      throw new ErroSlack((e as Error).name === "TimeoutError" ? "timeout" : "rede", null);
    }
    if (r.status === 429) {
      const depois = Number(r.headers.get("retry-after"));
      throw new ErroSlack("ratelimited", Number.isFinite(depois) && depois > 0 ? depois : 1);
    }
    let json: Resposta;
    try {
      json = (await r.json()) as Resposta;
    } catch {
      throw new ErroSlack(`http_${r.status}`);
    }
    if (!json.ok) throw new ErroSlack(typeof json.error === "string" ? json.error : `http_${r.status}`);
    return json;
  }

  const texto = (v: unknown): string => (typeof v === "string" ? v : "");

  return {
    async criarApp(tokenConfig, manifesto) {
      const r = await chamar("apps.manifest.create", { manifest: JSON.stringify(manifesto) }, tokenConfig);
      const c = (r.credentials ?? {}) as Record<string, unknown>;
      return {
        appId: texto(r.app_id),
        credenciais: { clientId: texto(c.client_id), clientSecret: texto(c.client_secret), signingSecret: texto(c.signing_secret) },
        urlInstalacao: typeof r.oauth_authorize_url === "string" ? r.oauth_authorize_url : null,
      };
    },
    async atualizarApp(tokenConfig, appId, manifesto) {
      await chamar("apps.manifest.update", { app_id: appId, manifest: JSON.stringify(manifesto) }, tokenConfig);
    },
    async exportarManifesto(tokenConfig, appId) {
      const r = await chamar("apps.manifest.export", { app_id: appId }, tokenConfig);
      const m = r.manifest;
      if (!m || typeof m !== "object" || Array.isArray(m)) throw new ErroSlack("manifesto_vazio");
      return m as Record<string, unknown>;
    },
    async apagarApp(tokenConfig, appId) {
      await chamar("apps.manifest.delete", { app_id: appId }, tokenConfig);
    },
    async definirIcone(tokenConfig, appId, png) {
      const corpo = new FormData();
      corpo.set("app_id", appId);
      corpo.set("file", new Blob([png], { type: "image/png" }), "icone.png");
      await chamar("apps.icon.set", corpo, tokenConfig, "multipart");
    },
    async rotacionarTokenDeConfiguracao(refreshToken, agora) {
      const r = await chamar("tooling.tokens.rotate", { refresh_token: refreshToken }, undefined, "form");
      const exp = Number(r.exp);
      return { token: texto(r.token), refreshToken: texto(r.refresh_token), expiraEm: Number.isFinite(exp) && exp > 0 ? exp * 1000 : agora + 12 * 3_600_000 };
    },
    async trocarCodigoOAuth(e): Promise<Instalacao> {
      const r = await chamar("oauth.v2.access", { client_id: e.clientId, client_secret: e.clientSecret, code: e.code, redirect_uri: e.redirectUri }, undefined, "form");
      const team = (r.team ?? {}) as Record<string, unknown>;
      const autor = (r.authed_user ?? {}) as Record<string, unknown>;
      return {
        botToken: texto(r.access_token),
        appId: texto(r.app_id),
        teamId: texto(team.id),
        teamNome: texto(team.name),
        botUserId: texto(r.bot_user_id),
        escopos: texto(r.scope).split(",").map((s) => s.trim()).filter(Boolean),
        instaladoPor: texto(autor.id),
      };
    },
    async postarMensagem(botToken, m) {
      const r = await chamar("chat.postMessage", { channel: m.canal, text: m.texto, ...(m.threadTs ? { thread_ts: m.threadTs } : {}), unfurl_links: false }, botToken);
      return { ts: texto(r.ts) };
    },
    async mensagensDaThread(botToken, canal, threadTs, limite): Promise<MensagemDaThread[]> {
      // O `conversations.replies` devolve do mais antigo ao mais novo, por páginas: numa thread longa, a primeira página é
      // o começo dela, não o que veio antes do pedido. Segue as páginas (até um teto) e fica com o fim.
      let msgs: Record<string, unknown>[] = [];
      let cursor = "";
      for (let pagina = 0; pagina < PAGINAS_DA_THREAD; pagina++) {
        const r = await chamar("conversations.replies", { channel: canal, ts: threadTs, limit: 200, ...(cursor ? { cursor } : {}) }, botToken, "form");
        msgs = [...msgs, ...(Array.isArray(r.messages) ? (r.messages as Record<string, unknown>[]) : [])].slice(-limite);
        cursor = texto((r.response_metadata as Record<string, unknown> | undefined)?.next_cursor);
        if (!cursor) break;
      }
      return msgs.map((m) => ({
        user: typeof m.user === "string" ? m.user : null,
        botId: typeof m.bot_id === "string" ? m.bot_id : null,
        texto: texto(m.text),
        ts: texto(m.ts),
      }));
    },
    async nomeDoUsuario(botToken, userId) {
      const r = await chamar("users.info", { user: userId }, botToken, "form");
      const u = (r.user ?? {}) as Record<string, unknown>;
      const perfil = (u.profile ?? {}) as Record<string, unknown>;
      return texto(perfil.display_name) || texto(perfil.real_name) || texto(u.name) || userId;
    },
    async infoDoCanal(botToken, canalId): Promise<InfoCanal> {
      const r = await chamar("conversations.info", { channel: canalId }, botToken, "form");
      const c = (r.channel ?? {}) as Record<string, unknown>;
      const valor = (x: unknown) => texto((x as Record<string, unknown> | undefined)?.value);
      return { nome: texto(c.name), proposito: valor(c.purpose), topico: valor(c.topic), privado: c.is_private === true };
    },
    async listarCanais(botToken) {
      const saida: { id: string; nome: string; privado: boolean }[] = [];
      let cursor = "";
      for (let pagina = 0; pagina < 10; pagina++) {
        const r = await chamar("conversations.list", { types: "public_channel,private_channel", exclude_archived: true, limit: 200, ...(cursor ? { cursor } : {}) }, botToken, "form");
        for (const c of Array.isArray(r.channels) ? (r.channels as Record<string, unknown>[]) : []) {
          saida.push({ id: texto(c.id), nome: texto(c.name), privado: c.is_private === true });
        }
        cursor = texto((r.response_metadata as Record<string, unknown> | undefined)?.next_cursor);
        if (!cursor) break;
      }
      return saida;
    },
    async definirPromptsSugeridos(botToken, p) {
      await chamar("assistant.threads.setSuggestedPrompts", { channel_id: p.canal, thread_ts: p.threadTs, prompts: p.prompts.slice(0, 4) }, botToken);
    },
    async definirStatus(botToken, p) {
      await chamar("assistant.threads.setStatus", { channel_id: p.canal, thread_ts: p.threadTs, status: p.status.slice(0, 50) }, botToken);
    },
  };
}

import { randomBytes } from "node:crypto";
import type { ClienteSlack } from "../../contracts/cliente-slack.ts";
import { ErroSlack } from "./erro.ts";

/**
 * ADR-200: um Slack de mentira para os testes e o e2e (custo zero, sem rede). Guarda os apps criados, as mensagens
 * postadas e as chamadas; `falhar` faz a próxima chamada de um método recusar com o código pedido (ex.: "ratelimited").
 */
export type SlackFalso = ClienteSlack & {
  apps: Map<string, { manifesto: Record<string, unknown>; signingSecret: string; clientId: string; clientSecret: string }>;
  postadas: { botToken: string; canal: string; texto: string; threadTs: string | null; ts: string }[];
  /** ADA-338: as chamadas do painel de agente (prompts e status), na ordem. */
  doAgente: { tipo: "prompts" | "status"; canal: string; threadTs: string; valor: string }[];
  chamadas: string[];
  /** ADA-341: o último ícone de cada app (`apps.icon.set`). */
  icones: Map<string, Uint8Array>;
  usuarios: Map<string, string>;
  canais: Map<string, { nome: string; proposito: string; topico: string; privado: boolean }>;
  threads: Map<string, { user: string | null; botId: string | null; texto: string; ts: string }[]>;
  falhar(metodo: keyof ClienteSlack, codigo: string, tentarDepoisS?: number): void;
  /** O próximo oauth.v2.access devolve esta instalação (padrão: team T0001, bot U0BOT, instalado por U0DONO). */
  proximaInstalacao: Partial<{ teamId: string; teamNome: string; botUserId: string; instaladoPor: string; escopos: string[] }>;
};

export function criarSlackFalso(): SlackFalso {
  let seq = 0;
  const falhas = new Map<string, { codigo: string; tentarDepoisS: number | null }>();
  const s: SlackFalso = {
    apps: new Map(),
    postadas: [],
    doAgente: [],
    chamadas: [],
    icones: new Map(),
    usuarios: new Map(),
    canais: new Map(),
    threads: new Map(),
    proximaInstalacao: {},
    falhar(metodo, codigo, tentarDepoisS) {
      falhas.set(metodo, { codigo, tentarDepoisS: tentarDepoisS ?? null });
    },

    async criarApp(_tokenConfig, manifesto) {
      registrar("criarApp");
      const appId = `A${String(++seq).padStart(5, "0")}`;
      const cred = { clientId: `cid-${appId}`, clientSecret: randomBytes(8).toString("hex"), signingSecret: randomBytes(16).toString("hex") };
      s.apps.set(appId, { manifesto, ...cred });
      return { appId, credenciais: cred, urlInstalacao: `https://slack.falso/oauth?client_id=${cred.clientId}` };
    },
    async atualizarApp(_t, appId, manifesto) {
      registrar("atualizarApp");
      const a = s.apps.get(appId);
      if (!a) throw new ErroSlack("app_not_found");
      a.manifesto = manifesto;
    },
    async exportarManifesto(_t, appId) {
      registrar("exportarManifesto");
      const a = s.apps.get(appId);
      if (!a) throw new ErroSlack("app_not_found");
      return structuredClone(a.manifesto);
    },
    async apagarApp(_t, appId) {
      registrar("apagarApp");
      if (!s.apps.delete(appId)) throw new ErroSlack("app_not_found");
    },
    async definirIcone(_t, appId, png) {
      registrar("definirIcone");
      if (!s.apps.has(appId)) throw new ErroSlack("invalid_app_id");
      s.icones.set(appId, png);
    },
    async rotacionarTokenDeConfiguracao(_refresh, agora) {
      registrar("rotacionarTokenDeConfiguracao");
      return { token: `xoxe.xoxp-${++seq}`, refreshToken: `xoxe-${seq}`, expiraEm: agora + 12 * 3_600_000 };
    },
    async trocarCodigoOAuth(e) {
      registrar("trocarCodigoOAuth");
      const app = [...s.apps.entries()].find(([, a]) => a.clientId === e.clientId);
      if (!app || app[1].clientSecret !== e.clientSecret || !e.code) throw new ErroSlack("invalid_code");
      const p = s.proximaInstalacao;
      return {
        botToken: `xoxb-falso-${app[0]}`, appId: app[0], teamId: p.teamId ?? "T0001", teamNome: p.teamNome ?? "Time de teste",
        botUserId: p.botUserId ?? "U0BOT", escopos: p.escopos ?? ["app_mentions:read", "chat:write"], instaladoPor: p.instaladoPor ?? "U0DONO",
      };
    },
    async postarMensagem(botToken, m) {
      registrar("postarMensagem");
      const ts = `${1_700_000_000 + ++seq}.000100`;
      s.postadas.push({ botToken, ...m, ts });
      return { ts };
    },
    async mensagensDaThread(_b, canal, threadTs, limite) {
      registrar("mensagensDaThread");
      return (s.threads.get(`${canal}:${threadTs}`) ?? []).slice(-limite);
    },
    async nomeDoUsuario(_b, userId) {
      registrar("nomeDoUsuario");
      return s.usuarios.get(userId) ?? userId;
    },
    async infoDoCanal(_b, canalId) {
      registrar("infoDoCanal");
      const c = s.canais.get(canalId);
      if (!c) throw new ErroSlack("channel_not_found");
      return c;
    },
    async listarCanais() {
      registrar("listarCanais");
      return [...s.canais.entries()].map(([id, c]) => ({ id, nome: c.nome, privado: c.privado }));
    },
    async definirPromptsSugeridos(_b, p) {
      registrar("definirPromptsSugeridos");
      s.doAgente.push({ tipo: "prompts", canal: p.canal, threadTs: p.threadTs, valor: p.prompts.map((x) => x.title).join("|") });
    },
    async definirStatus(_b, p) {
      registrar("definirStatus");
      s.doAgente.push({ tipo: "status", canal: p.canal, threadTs: p.threadTs, valor: p.status });
    },
  };

  function registrar(metodo: string) {
    s.chamadas.push(metodo);
    const f = falhas.get(metodo);
    if (f) {
      falhas.delete(metodo);
      throw new ErroSlack(f.codigo, f.tentarDepoisS);
    }
  }
  return s;
}

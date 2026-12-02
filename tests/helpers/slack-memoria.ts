import { randomUUID } from "node:crypto";
import type { AppSlack, CanalSlack, DesfechoEventoSlack, PessoaSlack, ThreadSlack } from "../../src/contracts/slack.ts";
import type { Repos } from "../../src/repositories/tipos.ts";
import type { AppSlackComHash } from "../../src/repositories/slack.repo.ts";
import type { Escopo } from "../../src/shared/types.ts";

/**
 * ADR-200: o repositório do Slack num banco de mentira, com as mesmas regras que o Postgres trava (0189): um app vivo
 * por bot, uma conversa por thread, o dedupe por event_id e a poda de 72 h. Separado por dona, como a RLS.
 */
type Dono = { tenantId: string; ownerId: string };
type Banco = {
  apps: (AppSlackComHash & Dono & { removidoEm: number | null })[];
  canais: (CanalSlack & Dono & { appId: string })[];
  pessoas: (PessoaSlack & Dono & { appId: string })[];
  threads: (ThreadSlack & Dono)[];
  eventos: (Dono & { appId: string; eventId: string; desfecho: DesfechoEventoSlack; em: number; turnoId: string | null; quem?: string | null })[];
  /** ADA-338 (0191): os states de uso único e o código do loopback do app. */
  estados: (Dono & { id: string; appId: string; nonceHash: Buffer; modo: "web" | "app"; desafio: string | null; expiraEm: number; usadoEm: number | null;
    codigoHash: Buffer | null; codeCifrado: string | null; codigoExpiraEm: number | null; trocadoEm: number | null })[];
};

const BANCOS = new WeakMap<object, Banco>();
const RETENCAO_EVENTOS_MS = 72 * 3_600_000;

export function slackEmMemoria(b: object, escopo: Escopo): Repos["slack"] {
  const banco = BANCOS.get(b) ?? { apps: [], canais: [], pessoas: [], threads: [], eventos: [], estados: [] };
  BANCOS.set(b, banco);
  const daDona = <T extends Dono>(xs: T[]) => xs.filter((x) => x.tenantId === escopo.tenantId && x.ownerId === escopo.pessoaId);
  const semHash = ({ hash: _h, tenantId: _t, ownerId: _o, removidoEm: _r, ...app }: Banco["apps"][number]): AppSlack => ({ ...app, escopos: [...app.escopos] });
  const vivo = (id: string) => daDona(banco.apps).find((a) => a.id === id && a.removidoEm === null);
  const dono: Dono = { tenantId: escopo.tenantId, ownerId: escopo.pessoaId };

  return {
    // Sem concorrência no banco de mentira: a trava do Postgres não tem o que fazer aqui.
    async travarConfiguracao() {},
    async criarApp(e, agora) {
      if (daDona(banco.apps).some((a) => a.agenteId === e.agenteId && a.removidoEm === null)) throw Object.assign(new Error("dup"), { constraint_name: "slack_apps_um_vivo" });
      const app: Banco["apps"][number] = {
        ...dono, id: e.id ?? randomUUID(), agenteId: e.agenteId, estado: "criando", hash: e.hash, prefixo: e.prefixo, appId: null, teamId: null,
        teamNome: null, botUserId: null, clientId: null, instaladoPor: null, escopos: [], quemFala: "so_eu", ondeFala: "workspace",
        modoResposta: "so_mencoes", pedidoAdminEm: null, ultimoEventoEm: null, criadoEm: agora, removidoEm: null,
      };
      banco.apps.push(app);
      return semHash(app);
    },
    async appVivoDoAgente(agenteId) {
      const a = daDona(banco.apps).find((x) => x.agenteId === agenteId && x.removidoEm === null);
      return a ? semHash(a) : null;
    },
    async appsVivos() {
      return daDona(banco.apps).filter((a) => a.removidoEm === null).map(semHash);
    },
    async appPorHash(hash) {
      const a = daDona(banco.apps).find((x) => x.removidoEm === null && x.hash.equals(hash));
      if (!a) return null;
      const { tenantId: _t, ownerId: _o, removidoEm: _r, ...resto } = a;
      return { ...resto };
    },
    async mudarApp(id, m) {
      const a = vivo(id);
      if (!a) return null;
      for (const [k, v] of Object.entries(m)) if (v !== undefined) (a as Record<string, unknown>)[k] = Array.isArray(v) ? [...v] : v;
      return semHash(a);
    },
    async appVivoPorId(id) {
      const a = vivo(id);
      return a ? semHash(a) : null;
    },
    async removerApp(id, agora) {
      const a = vivo(id);
      if (!a) return false;
      a.removidoEm = agora;
      return true;
    },
    async marcarEvento(id, agora) {
      const a = daDona(banco.apps).find((x) => x.id === id);
      if (a) a.ultimoEventoEm = agora;
    },
    async canais(appId) {
      return daDona(banco.canais).filter((c) => c.appId === appId).map(({ canalId, nome, privado }) => ({ canalId, nome, privado })).sort((x, y) => x.nome.localeCompare(y.nome));
    },
    async definirCanais(appId, canais) {
      banco.canais = banco.canais.filter((c) => !(c.tenantId === dono.tenantId && c.ownerId === dono.ownerId && c.appId === appId));
      for (const c of canais) banco.canais.push({ ...dono, appId, ...c });
    },
    async pessoas(appId) {
      return daDona(banco.pessoas).filter((p) => p.appId === appId).map(({ slackUserId, nome, pessoaNodId, liberadaEm }) => ({ slackUserId, nome, pessoaNodId, liberadaEm }));
    },
    async liberarPessoa(appId, p, agora) {
      const atual = daDona(banco.pessoas).find((x) => x.appId === appId && x.slackUserId === p.slackUserId);
      if (atual) atual.nome = p.nome;
      else banco.pessoas.push({ ...dono, appId, slackUserId: p.slackUserId, nome: p.nome, pessoaNodId: null, liberadaEm: agora });
    },
    async tirarPessoa(appId, slackUserId) {
      const antes = banco.pessoas.length;
      banco.pessoas = banco.pessoas.filter((x) => !(x.tenantId === dono.tenantId && x.ownerId === dono.ownerId && x.appId === appId && x.slackUserId === slackUserId));
      return banco.pessoas.length < antes;
    },
    async thread(appId, canalId, chaveThread) {
      const t = daDona(banco.threads).find((x) => x.appId === appId && x.canalId === canalId && x.chaveThread === chaveThread);
      return t ? limparThread(t) : null;
    },
    async threadDaConversa(conversaId) {
      const t = daDona(banco.threads).find((x) => x.conversaId === conversaId);
      return t ? limparThread(t) : null;
    },
    async threadsDoApp(appId) {
      return daDona(banco.threads).filter((x) => x.appId === appId).map(limparThread).reverse();
    },
    async ligarThread(t) {
      if (daDona(banco.threads).some((x) => x.appId === t.appId && x.canalId === t.canalId && x.chaveThread === t.chaveThread)) return null;
      const nova = { ...dono, id: randomUUID(), ...t };
      banco.threads.push(nova);
      return limparThread(nova);
    },
    async registrarEvento(appId, eventId, desfecho, agora, turnoId = null) {
      if (daDona(banco.eventos).some((e) => e.appId === appId && e.eventId === eventId)) return false;
      banco.eventos.push({ ...dono, appId, eventId, desfecho, em: agora, turnoId });
      return true;
    },
    async mudarDesfechoDoEvento(appId, eventId, desfecho, turnoId, quem = null) {
      const e = daDona(banco.eventos).find((x) => x.appId === appId && x.eventId === eventId);
      if (e) Object.assign(e, { desfecho, turnoId, quem });
    },
    async pedidosDeLiberacao(appId) {
      const liberadas = new Set(daDona(banco.pessoas).filter((p) => p.appId === appId).map((p) => p.slackUserId));
      const ultimo = new Map<string, number>();
      for (const e of daDona(banco.eventos)) {
        if (e.appId !== appId || e.desfecho !== "pedir_liberacao" || !e.quem || liberadas.has(e.quem)) continue;
        ultimo.set(e.quem, Math.max(ultimo.get(e.quem) ?? 0, e.em));
      }
      return [...ultimo].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([slackUserId, em]) => ({ slackUserId, em }));
    },
    async registrarEstadoOAuth(e) {
      banco.estados.push({ ...dono, id: randomUUID(), appId: e.appId, nonceHash: e.nonceHash, modo: e.modo, desafio: e.desafio, expiraEm: e.expiraEm, usadoEm: null, codigoHash: null, codeCifrado: null, codigoExpiraEm: null, trocadoEm: null });
    },
    async consumirEstadoOAuth(appId, nonceHash, agora) {
      const l = daDona(banco.estados).find((x) => x.appId === appId && x.nonceHash.equals(nonceHash) && x.usadoEm === null && x.expiraEm > agora);
      if (!l) return null;
      l.usadoEm = agora;
      return { id: l.id, modo: l.modo, desafio: l.desafio };
    },
    async guardarCodigoDoApp(estadoId, e) {
      const l = daDona(banco.estados).find((x) => x.id === estadoId && x.modo === "app" && x.codigoHash === null);
      if (l) Object.assign(l, { codigoHash: e.codigoHash, codeCifrado: e.codeCifrado, codigoExpiraEm: e.expiraEm });
    },
    async consumirCodigoDoApp(codigoHash, agora) {
      const l = daDona(banco.estados).find((x) => x.codigoHash?.equals(codigoHash) && x.trocadoEm === null && (x.codigoExpiraEm ?? 0) > agora && x.codeCifrado !== null);
      if (!l || !l.desafio || !l.codeCifrado) return null;
      const code = l.codeCifrado;
      Object.assign(l, { trocadoEm: agora, codeCifrado: null });
      return { appId: l.appId, desafio: l.desafio, codeCifrado: code };
    },
    async podarEventos(appId, agora) {
      const antes = banco.eventos.length;
      banco.eventos = banco.eventos.filter((e) => !(e.tenantId === dono.tenantId && e.ownerId === dono.ownerId && e.appId === appId && e.em < agora - RETENCAO_EVENTOS_MS));
      return antes - banco.eventos.length;
    },
  };
}

function limparThread({ tenantId: _t, ownerId: _o, ...t }: ThreadSlack & Dono): ThreadSlack {
  return t;
}

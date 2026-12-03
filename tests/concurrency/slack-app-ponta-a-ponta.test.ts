import { createHash, randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { criarSlackNoApp } from "../../desktop/slack-no-app.ts";
import { STATUS_PENSANDO } from "../../src/adapters/http/rotas/slack.ts";
import { criarSlackFalso } from "../../src/adapters/slack/falso.ts";
import type { Agente } from "../../src/contracts/agente.ts";
import type { Conversa } from "../../src/contracts/conversa.ts";
import { CAPACIDADES_HARNESS } from "../../src/contracts/harness.ts";
import type { PonteSlackNoApp } from "../../src/contracts/desktop-conta-app.ts";
import type { PlanoTurno } from "../../src/contracts/plano-turno.ts";
import type { Entrega } from "../../src/contracts/ponte.ts";
import { vincularEscopo } from "../../src/db/tx.ts";
import { ESCOPOS_MINIMOS, escoposDoApp, PROMPTS_SUGERIDOS } from "../../src/domain/slack/manifesto.ts";
import { assinarSlackV0 } from "../../src/services/token-slack.ts";
import { ErroApi } from "../../web/lib/erro-api.ts";
import { registrarSlack, telaDoSlack, type ApiSlack, type VistaSlackDto } from "../../web/lib/slack.ts";
import { TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { servidorCompleto, type ServidorCompleto } from "../helpers/servidor-completo.ts";
import { limparPessoaE2E, varrerSobrasDaPessoa } from "./limpeza-e2e.ts";

/**
 * ADA-338, QA do PR: Levar/Instalar/Atualizar no Slack pelo app do Mac/Windows de ponta a ponta, sem nenhuma peça falsa
 * no caminho do nod: o servidor COMPLETO (compor.ts + boot.ts, modo compartilhado, flag remota), o controlador da seção
 * (web/lib/slack.ts) falando REST com ele, o processo principal do app (desktop/slack-no-app.ts) com o loopback de
 * verdade em 127.0.0.1 e um "navegador do sistema" que faz o papel do Slack aprovando e segue o 302 do retorno até o
 * loopback. O nod fica atrás de um endereço público (`https://nod.exemplo`), como em produção: o navegador e o app chegam
 * nele pelo "proxy" (a troca de origem para a porta local do servidor). Só o Slack é o falso.
 * Também o painel de agente no servidor completo: prompts sugeridos, "pensando…" e a resposta voltando na thread do painel.
 */
const DONA = randomUUID();
const URL_PUBLICA = "https://nod.exemplo";

describeIntegracao("ADA-338: Slack pelo app do Mac/Windows no servidor completo (QA)", () => {
  let srv: ServidorCompleto | null = null;
  let chaveDoTenantCriada = false;
  const criados = { agentes: [] as string[], conversas: [] as string[] };

  afterAll(async () => {
    if (!srv) return;
    const s = srv;
    await s.fechar();
    await s.db.begin(async (tx) => { await vincularEscopo(tx, s.pessoa); await tx`delete from maquina_tokens where owner_id = ${DONA}`; });
    await limparPessoaE2E(s.db, s.dbDono, s.pessoa, criados);
    await varrerSobrasDaPessoa(s.db, s.dbDono, s.pessoa);
    if (chaveDoTenantCriada) {
      await s.dbDono.begin(async (trx) => {
        await trx`select set_config('nod.purga_tenant', ${TENANT_PADRAO}, true)`;
        await trx`delete from cofre_chaves_tenant where tenant_id = ${TENANT_PADRAO} and owner_id = ${DONA}`;
      });
    }
    await s.desligar();
  });

  it("Levar, pedido ao admin + Instalar, Atualizar pelo app terminam em '<bot> está no Slack'; o painel responde na thread", async () => {
    const slack = criarSlackFalso();
    srv = await servidorCompleto({
      pessoaId: DONA, clienteSlack: slack,
      env: { NOD_MODO: "compartilhado", NOD_LONGPOLL_MS: "50", NOD_URL_PUBLICA: URL_PUBLICA, NOD_FLAGS: JSON.stringify([{ flag: "canal.slack", valor: true, pessoas: [DONA] }]) },
    });
    const s = srv;
    const [antes] = await s.dbDono.begin(async (trx) => {
      await trx`select set_config('nod.purga_tenant', ${TENANT_PADRAO}, true)`;
      return trx<{ n: number }[]>`select count(*)::int as n from cofre_chaves_tenant where tenant_id = ${TENANT_PADRAO}`;
    });
    chaveDoTenantCriada = (antes?.n ?? 0) === 0;
    const proxy = (u: string) => u.replace(URL_PUBLICA, s.url);

    // A API da web (web/lib/api.ts) em miniatura: REST com o cookie da sessão; erro vira ErroApi como lá.
    const pedir = async <T>(metodo: string, caminho: string, corpo?: unknown, cabecalhos: Record<string, string> = {}): Promise<T> => {
      const r = await fetch(`${s.url}/api/t/${s.pessoa.tenantId}/${caminho}`, {
        method: metodo, headers: { ...cabecalhos, cookie: s.pessoa.cookie, "content-type": "application/json" },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
      });
      const texto = await r.text();
      if (!r.ok) {
        const e = JSON.parse(texto || "{}") as { codigo?: string; mensagem?: string };
        throw new ErroApi(r.status, e.codigo ?? "erro", e.mensagem ?? "");
      }
      return JSON.parse(texto) as T;
    };
    const comApp = (caminho: string, app?: { porta: number; estado: string; desafio: string }) => app
      ? pedir<never>("POST", caminho, { app: { porta: app.porta, estado: app.estado } }, { "x-nod-app-desafio": app.desafio })
      : pedir<never>("POST", caminho, {});
    const api: ApiSlack = {
      slackConfiguracao: () => pedir("GET", "slack/configuracao"),
      guardarConfiguracaoSlack: (refreshToken) => pedir("POST", "slack/configuracao", { refreshToken }),
      slackDoBot: (id) => pedir("GET", `slack/bots/${id}`),
      levarAoSlack: (id, app) => comApp(`slack/bots/${id}/levar`, app),
      pedirAoAdminDoSlack: (id, app) => comApp(`slack/bots/${id}/pedido-admin`, app),
      atualizarNoSlack: (id, app) => comApp(`slack/bots/${id}/atualizar`, app),
      canaisDoSlack: (id) => pedir("GET", `slack/bots/${id}/canais`),
      mudarAcessoSlack: (id, m) => pedir("PATCH", `slack/bots/${id}/acesso`, m),
      mudarModoSlack: (id, modo) => pedir("PATCH", `slack/bots/${id}/modo`, { modo }),
      liberarNoSlack: (id, l) => pedir("POST", `slack/bots/${id}/liberar`, l),
      tirarDoSlack: (id) => pedir("DELETE", `slack/bots/${id}`),
    };

    // O "navegador do sistema": abre o link que o processo principal mandou. `aprovar`: o Slack volta ao retorno do nod
    // (sem o cookie do app: é outro navegador) e o navegador segue o 302 até o loopback. `pedido`: o Slack só registra
    // o pedido ao admin e não volta (a página fica lá).
    type Passo = "aprovar" | "pedido";
    const passos: Passo[] = [];
    const abertas: string[] = [];
    const paginas: { status: number; corpo: string }[] = [];
    const navegador = async (url: string) => {
      abertas.push(url);
      const passo = passos.shift();
      if (passo !== "aprovar") return;
      const u = new URL(url);
      const volta = new URL(u.searchParams.get("redirect_uri") ?? "");
      volta.searchParams.set("code", `code-do-slack-${abertas.length}`);
      volta.searchParams.set("state", u.searchParams.get("state") ?? "");
      const r = await fetch(proxy(volta.toString()), { redirect: "manual" });
      expect(r.status).toBe(302);
      const loopback = new URL(r.headers.get("location") ?? "");
      expect(loopback.hostname).toBe("127.0.0.1");
      const pagina = await fetch(loopback);
      paginas.push({ status: pagina.status, corpo: await pagina.text() });
    };
    const principal = criarSlackNoApp({
      servidor: () => URL_PUBLICA,
      abrirExterno: navegador,
      fetchImpl: ((u: URL | string, init?: RequestInit) => fetch(proxy(String(u)), init)) as typeof fetch,
      prazoMs: 20_000,
    });
    // A ponte do preload (ipcRenderer.invoke devolve promessa em todas).
    const ponte: PonteSlackNoApp = { abrir: () => principal.abrir(), ir: (url) => principal.ir(url), cancelar: async () => principal.cancelar() };
    const avisos: string[] = [];
    const erros: unknown[] = [];
    const nomes = new Map<string, string>();
    const ctl = registrarSlack({
      api: () => api, render: () => {}, avisar: (t) => avisos.push(t), aoErro: (e) => erros.push(e),
      abrirJanela: () => { throw new Error("no app, a aba do navegador não é reservada"); },
      confirmar: (_o, fazer) => void fazer(), nomeDoBot: (id) => nomes.get(id) ?? null, noApp: () => ponte,
    });
    const novoBot = async (nome: string) => {
      const { agente, conversa } = await pedir<{ agente: Agente; conversa: Conversa }>("POST", "agentes", { dono: "pessoa", nome });
      criados.agentes.push(agente.id);
      criados.conversas.push(conversa.id);
      nomes.set(agente.id, nome);
      return agente.id;
    };
    const vista = (id: string) => pedir<VistaSlackDto>("GET", `slack/bots/${id}`);

    // 1. Levar ao Slack pelo app (com o token de configuração colado antes): cria o app, abre o Slack, volta conectado.
    await api.guardarConfiguracaoSlack("xoxe-1-colado-pela-dona");
    const elis = await novoBot("Elis");
    await ctl.reler(elis);
    slack.proximaInstalacao = { escopos: escoposDoApp() };
    passos.push("aprovar");
    await ctl.levar(elis);
    expect(erros).toEqual([]);
    expect(avisos).toEqual(["Elis está no Slack"]);
    expect(paginas.at(-1)).toMatchObject({ status: 200 });
    expect(paginas.at(-1)?.corpo).toContain("Pronto");
    expect(await vista(elis)).toMatchObject({ app: { estado: "conectado", teamId: "T0001" }, precisaAtualizar: false });
    expect(telaDoSlack(elis)?.vista?.app?.estado).toBe("conectado");
    // O link que o app abriu é o consentimento do Slack voltando ao endereço público (nunca ao loopback direto).
    expect(new URL(abertas[0] ?? "").searchParams.get("redirect_uri")).toBe(`${URL_PUBLICA}/api/slack/instalar/retorno`);

    // 2. Pedido ao admin pelo app (o Slack não volta) e, aprovado, "Instalar no Slack": termina conectado.
    const tuca = await novoBot("Tuca");
    await api.levarAoSlack(tuca); // o app nasce e espera instalação (a 1ª ida foi pela web; a aba nunca voltou)
    await ctl.reler(tuca);
    passos.push("pedido");
    const pedidoAoAdmin = ctl.pedirAoAdmin(tuca);
    await s.esperar(async () => abertas.length === 2, { nome: "o Slack abriu o pedido ao admin" });
    expect((await vista(tuca)).app?.estado).toBe("pendente_admin");
    passos.push("aprovar");
    await ctl.levar(tuca);
    await pedidoAoAdmin; // o loopback do pedido fechou quando a pessoa clicou de novo: sem_resposta, sem aviso
    expect(avisos).toEqual(["Elis está no Slack", "Tuca está no Slack"]);
    expect((await vista(tuca)).app?.estado).toBe("conectado");

    // 2b. Com transações de verdade (aqui o erro desfaz a tx): a prova errada QUEIMA o código do loopback, e a certa,
    // depois, não instala. Quem viu o link e o código não ganha uma segunda chance de adivinhar.
    const vera = await novoBot("Vera");
    const prova = "p".repeat(43);
    const desafio = createHash("sha256").update(prova).digest("base64url");
    const link = await comApp(`slack/bots/${vera}/levar`, { porta: 51234, estado: "estado-do-loopback-0001", desafio }) as { ids: { url: string } };
    const volta = await fetch(proxy(`${URL_PUBLICA}/api/slack/instalar/retorno?code=x&state=${encodeURIComponent(new URL(link.ids.url).searchParams.get("state") ?? "")}`), { redirect: "manual" });
    const codigo = new URL(volta.headers.get("location") ?? "").searchParams.get("codigo") ?? "";
    const trocar = (p: string) => fetch(`${s.url}/api/slack/instalar/trocar`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ codigo, prova: p }) });
    expect((await trocar("q".repeat(43))).status).toBe(403);
    expect((await trocar(prova)).status).toBe(403);
    expect((await vista(vera)).app?.estado).toBe("aguardando_instalacao");

    // 3. O app de antes do agente de IA (manifesto e escopos antigos) recebe o convite; Atualizar pelo app resolve.
    const [, appElis] = [...slack.apps.entries()][0]!;
    const m = appElis.manifesto as { features: Record<string, unknown>; oauth_config: { scopes: { bot: string[] } }; settings: { event_subscriptions: { request_url: string; bot_events: string[] } } };
    const urlEventos = m.settings.event_subscriptions.request_url;
    delete m.features.assistant_view;
    m.oauth_config.scopes.bot = m.oauth_config.scopes.bot.filter((e) => e !== "assistant:write");
    m.settings.event_subscriptions.bot_events = m.settings.event_subscriptions.bot_events.filter((e) => !e.startsWith("assistant_"));
    const antigos = ESCOPOS_MINIMOS.filter((e) => e !== "assistant:write");
    await s.db.begin(async (tx) => {
      await vincularEscopo(tx, s.pessoa);
      await tx`update slack_apps set escopos = ${antigos as unknown as string[]} where agente_id = ${elis} and owner_id = ${DONA}`;
    });
    await ctl.reler(elis);
    expect(telaDoSlack(elis)?.vista?.precisaAtualizar).toBe(true);
    passos.push("aprovar");
    await ctl.atualizar(elis);
    expect(avisos.at(-1)).toBe("Elis está no Slack");
    expect(m).not.toBe(appElis.manifesto);
    const novo = appElis.manifesto as typeof m;
    expect(novo.features.assistant_view).toBeTruthy();
    expect(novo.settings.event_subscriptions.request_url).toBe(urlEventos);
    expect(await vista(elis)).toMatchObject({ app: { estado: "conectado" }, precisaAtualizar: false });
    expect(telaDoSlack(elis)?.vista?.precisaAtualizar).toBe(false);
    expect(erros).toEqual([]);

    // 4. O painel de agente no servidor completo: prompts ao abrir, "pensando…" no turno e a resposta NA thread do painel.
    expect((await pedir<{ ok: boolean }>("POST", `slack/bots/${elis}/liberar`, { para: "time" })).ok).toBe(true);
    const post = (corpo: unknown) => {
      const cru = Buffer.from(JSON.stringify(corpo));
      const ts = String(Math.floor(Date.now() / 1000));
      return fetch(proxy(urlEventos), {
        method: "POST", headers: { "content-type": "application/json", "x-slack-request-timestamp": ts, "x-slack-signature": assinarSlackV0(appElis.signingSecret, ts, cru) }, body: cru,
      });
    };
    const fio = { channel_id: "D0PAINEL", thread_ts: "1700000000.000100" };
    expect((await post({ type: "event_callback", team_id: "T0001", event_id: "EvPainel1", event: { type: "assistant_thread_started", assistant_thread: { user_id: "UDANIEL", ...fio, context: { channel_id: "C1" } } } })).status).toBe(200);
    await s.esperar(async () => slack.doAgente.find((x) => x.tipo === "prompts"), { nome: "prompts sugeridos" });
    expect(slack.doAgente[0]).toEqual({ tipo: "prompts", canal: "D0PAINEL", threadTs: fio.thread_ts, valor: PROMPTS_SUGERIDOS.map((p) => p.title).join("|") });

    const { chave, dados } = await pedir<{ chave: string; dados: { id: string } }>("POST", "maquinas/chaves", { nome: "Mac" });
    const maquina = (nome: string, body: unknown = {}) => fetch(`${s.url}/api/maquina/${nome}`, {
      method: "POST", headers: { authorization: `Bearer ${chave}`, "content-type": "application/json", "x-nod-versao": "0.4.0-rc.14" }, body: JSON.stringify(body),
    });
    const pronto = { estado: "pronto", versao: "fake-sem-custo", em: 0 };
    expect((await maquina("conectar", { nome: "Mac", plataforma: "darwin", versaoContrato: 1, inventario: pronto, harnesses: { "claude-cli": pronto }, capacidades: { "claude-cli": CAPACIDADES_HARNESS["claude-cli"] } })).status).toBe(200);
    const msg = { type: "message", channel_type: "im", user: "UDANIEL", channel: "D0PAINEL", ts: "1700000001.000200", thread_ts: fio.thread_ts, text: "o que você faz?" };
    expect(await (await post({ type: "event_callback", team_id: "T0001", event_id: "EvPainel2", event: msg })).json()).toEqual({ codigo: "aceito" });
    await s.esperar(async () => slack.doAgente.find((x) => x.tipo === "status"), { nome: "pensando no painel" });
    expect(slack.doAgente.find((x) => x.tipo === "status")).toEqual({ tipo: "status", canal: "D0PAINEL", threadTs: fio.thread_ts, valor: STATUS_PENSANDO });
    const plano = await s.esperar(async () => {
      const r = await maquina("puxar");
      if (r.status !== 200) return null;
      return ((await r.json()) as { plano?: PlanoTurno }).plano ?? null;
    }, { nome: "turno do painel puxado pela máquina" });
    criados.conversas.push(plano.conversaId);
    const fala = "Eu ajudo o time.";
    const sinais = { attempted: true, rejected: false, promptSubmitted: true, producedOutput: true };
    const entrega: Entrega = {
      turnoId: plano.turnoId, machineId: dados.id, seqLocal: 1, fala: { tipo: "texto", texto: fala },
      resultado: { desfecho: "sucesso", texto: fala, sessaoCli: null, sinais, custoUsd: 0, tokens: { entrada: 0, saida: 0, cacheLeitura: 0, cacheCriacao: 0 }, ferramentasChamadas: [], negacoesPermissao: [] },
    };
    expect((await maquina("entregar", entrega)).status).toBe(200);
    const resposta = await s.esperar(async () => slack.postadas.find((x) => x.threadTs === fio.thread_ts), { nome: "a resposta na thread do painel" });
    expect(resposta).toMatchObject({ canal: "D0PAINEL", texto: fala });
  }, 90_000);
});

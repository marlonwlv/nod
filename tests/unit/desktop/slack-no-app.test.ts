import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { criarSlackNoApp, urlDoSlackApp } from "../../../desktop/slack-no-app.ts";

/**
 * ADA-338 (ADR-200 "OAuth no app"): Levar ao Slack pelo app, lado do processo principal. O "navegador" do teste chama o
 * loopback como o servidor redirecionaria; o servidor é um fetch falso que confere a prova.
 */
const SERVIDOR = "https://nod.acme.com.br";
const sha = (prova: string) => createHash("sha256").update(prova).digest("base64url");
const consentimento = (o: { volta?: string; extra?: string; host?: string } = {}) => {
  const u = new URL(`https://${o.host ?? "slack.com"}/oauth/v2/authorize`);
  u.searchParams.set("client_id", "123.456");
  u.searchParams.set("scope", "chat:write,assistant:write");
  u.searchParams.set("redirect_uri", o.volta ?? `${SERVIDOR}/api/slack/instalar/retorno`);
  u.searchParams.set("state", "corpo.assinatura");
  if (o.extra) u.searchParams.set(o.extra, "x");
  return u.toString();
};

describe("urlDoSlackApp: só abre o consentimento do Slack voltando ao servidor conectado", () => {
  it("aceita o link que o servidor monta", () => {
    expect(urlDoSlackApp(SERVIDOR, consentimento())).toBe(consentimento());
  });
  it.each([
    ["outro host", consentimento({ host: "slack.com.evil.io" })],
    ["volta para outro servidor", consentimento({ volta: "https://evil.io/api/slack/instalar/retorno" })],
    ["volta para outro caminho", consentimento({ volta: `${SERVIDOR}/api/conta/google` })],
    ["parâmetro a mais", consentimento({ extra: "redirect_to" })],
    ["parâmetro repetido (dois redirect_uri, sem scope)", consentimento().replace(/scope=[^&]+/, `redirect_uri=${encodeURIComponent("https://evil.io/x")}`)],
    ["http", consentimento().replace("https://", "http://")],
    ["não é texto", 42],
    // QA do PR (mutantes): cada conferência de urlDoSlackApp tem a sua linha.
    ["parâmetro repetido com o certo primeiro (o Slack poderia ler o segundo)", (() => {
      const u = new URL("https://slack.com/oauth/v2/authorize");
      u.search = new URLSearchParams([["client_id", "123.456"], ["redirect_uri", `${SERVIDOR}/api/slack/instalar/retorno`], ["redirect_uri", "https://evil.io/x"], ["state", "corpo.assinatura"]]).toString();
      return u.toString();
    })()],
    ["outro caminho no slack.com", consentimento().replace("/oauth/v2/authorize", "/oauth/authorize")],
    ["volta com consulta", consentimento({ volta: `${SERVIDOR}/api/slack/instalar/retorno?para=evil` })],
    ["usuário no link", consentimento().replace("https://slack.com", "https://x@slack.com")],
    ["fragmento no link", `${consentimento()}#x`],
  ])("recusa %s", (_n, url) => {
    expect(urlDoSlackApp(SERVIDOR, url)).toBeNull();
  });
});

function servidorFalso(resposta: (corpo: { codigo: string; prova: string }) => Response) {
  const pedidos: { url: string; corpo: { codigo: string; prova: string }; origem: string | null }[] = [];
  const fetchImpl = (async (url: URL, init: RequestInit) => {
    const corpo = JSON.parse(String(init.body)) as { codigo: string; prova: string };
    pedidos.push({ url: String(url), corpo, origem: new Headers(init.headers).get("origin") });
    return resposta(corpo);
  }) as typeof fetch;
  return { pedidos, fetchImpl };
}

function navegador(volta: (estado: string) => string) {
  let alvo: { porta: number; estado: string } | null = null;
  const abertas: string[] = [];
  return {
    abertas,
    definir: (a: { porta: number; estado: string }) => { alvo = a; },
    abrirExterno: async (url: string) => {
      abertas.push(url);
      const r = await fetch(`http://127.0.0.1:${alvo!.porta}/retorno?${volta(alvo!.estado)}`);
      await r.arrayBuffer();
    },
  };
}

describe("criarSlackNoApp", () => {
  it("abre o Slack no navegador do sistema, recebe o código no loopback e troca com a PROVA (sem Origin)", async () => {
    let desafio = "";
    const srv = servidorFalso((c) => (sha(c.prova) === desafio ? Response.json({ resultado: "conectado", agenteId: "a" }) : new Response("{}", { status: 403 })));
    const nav = navegador((estado) => `estado=${estado}&codigo=sa_codigo`);
    const ponte = criarSlackNoApp({ servidor: () => SERVIDOR, abrirExterno: nav.abrirExterno, fetchImpl: srv.fetchImpl, prazoMs: 5_000 });
    const loop = await ponte.abrir();
    desafio = loop!.desafio;
    nav.definir(loop!);
    expect(await ponte.ir(consentimento())).toEqual({ resultado: "conectado" });
    expect(nav.abertas).toEqual([consentimento()]);
    expect(srv.pedidos).toEqual([{ url: `${SERVIDOR}/api/slack/instalar/trocar`, corpo: { codigo: "sa_codigo", prova: expect.any(String) }, origem: null }]);
    // A prova só sai na troca; a página e o state só viram o desafio.
    expect(sha(srv.pedidos[0]!.corpo.prova)).toBe(desafio);
  });

  it("o retorno com erro (cancelado no Slack) não chama a troca", async () => {
    const srv = servidorFalso(() => Response.json({}));
    const nav = navegador((estado) => `estado=${estado}&erro=cancelado`);
    const ponte = criarSlackNoApp({ servidor: () => SERVIDOR, abrirExterno: nav.abrirExterno, fetchImpl: srv.fetchImpl, prazoMs: 5_000 });
    nav.definir((await ponte.abrir())!);
    expect(await ponte.ir(consentimento())).toEqual({ resultado: "cancelado" });
    expect(srv.pedidos).toEqual([]);
  });

  it("link de fora do Slack não abre nada; sem loopback, falha; a troca recusada vira 'recusado'", async () => {
    const srv = servidorFalso(() => new Response("{}", { status: 403 }));
    const nav = navegador((estado) => `estado=${estado}&codigo=sa_x`);
    const ponte = criarSlackNoApp({ servidor: () => SERVIDOR, abrirExterno: nav.abrirExterno, fetchImpl: srv.fetchImpl, prazoMs: 5_000 });
    expect(await ponte.ir(consentimento())).toEqual({ resultado: "falhou" });
    nav.definir((await ponte.abrir())!);
    expect(await ponte.ir("https://evil.io/oauth")).toEqual({ resultado: "falhou" });
    expect(nav.abertas).toEqual([]);
    nav.definir((await ponte.abrir())!);
    expect(await ponte.ir(consentimento())).toEqual({ resultado: "recusado" });
  });

  it("revisão (/codex): cada pedido tem um desafio novo; a prova de um pedido não serve ao seguinte", async () => {
    const ponte = criarSlackNoApp({ servidor: () => SERVIDOR, abrirExterno: async () => {}, prazoMs: 5_000 });
    const a = await ponte.abrir();
    const b = await ponte.abrir();
    ponte.cancelar();
    expect(a!.desafio).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(b!.desafio).not.toBe(a!.desafio);
  });

  it("cancelar (segundo clique) fecha o loopback que esperava: a primeira espera termina sem resposta", async () => {
    const ponte = criarSlackNoApp({ servidor: () => SERVIDOR, abrirExterno: async () => {}, prazoMs: 5_000 });
    await ponte.abrir();
    const espera = ponte.ir(consentimento());
    ponte.cancelar();
    expect(await espera).toEqual({ resultado: "sem_resposta" });
  });
});

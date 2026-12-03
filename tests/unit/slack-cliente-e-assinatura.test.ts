import { describe, expect, it } from "vitest";
import { ErroSlack } from "../../src/adapters/slack/erro.ts";
import { criarClienteSlack } from "../../src/adapters/slack/cliente.ts";
import { criarSlackFalso } from "../../src/adapters/slack/falso.ts";
import { hashDoToken } from "../../src/services/token-gatilho.ts";
import {
  assinarEstadoOAuth, assinarSlackV0, cifrarCodeOAuth, codigoDoAppAlegado, conferirAssinaturaSlack, conferirEstadoOAuth, cunharCodigoDoApp, cunharTokenSlack,
  decifrarCodeOAuth, estadoOAuthAlegado, loopbackValido, provaConfere, tokenSlackAlegado,
} from "../../src/services/token-slack.ts";
import { createHash } from "node:crypto";

const ESCOPO = { tenantId: "11111111-0000-4000-8000-000000000001", pessoaId: "22222222-0000-4000-8000-000000000002" };
const APP = "33333333-0000-4000-8000-000000000003";

describe("ADR-200 · token sk_ do endereço de eventos", () => {
  it("alega o escopo e o app; o hash é o do token inteiro; o prefixo tem 8", () => {
    const c = cunharTokenSlack(ESCOPO, APP);
    expect(c.token.startsWith("sk_")).toBe(true);
    expect(tokenSlackAlegado(c.token)).toEqual({ escopo: ESCOPO, slackAppId: APP });
    expect(c.hash.equals(hashDoToken(c.token))).toBe(true);
    expect(c.prefixo).toHaveLength(8);
    expect(cunharTokenSlack(ESCOPO, APP).token).not.toBe(c.token);
  });

  it("recusa token de outro tipo, malformado ou com id que não é uuid", () => {
    expect(tokenSlackAlegado("gt_abc.def")).toBeNull();
    expect(tokenSlackAlegado("sk_sem-ponto")).toBeNull();
    const ruim = `sk_${Buffer.from(JSON.stringify({ t: "x", p: ESCOPO.pessoaId, a: APP })).toString("base64url")}.seg`;
    expect(tokenSlackAlegado(ruim)).toBeNull();
    expect(tokenSlackAlegado(42)).toBeNull();
    expect(tokenSlackAlegado(`sk_${"a".repeat(600)}`)).toBeNull();
  });
});

describe("ADR-200 · assinatura v0 do Slack", () => {
  // Vetor do exemplo público da documentação do Slack ("Verifying requests from Slack").
  const SEGREDO = "8f742231b10e8888abcd99yyyzzz85a5";
  const TS = "1531420618";
  const CORPO = Buffer.from("token=xyzz0WbapA4vBCDEFasx0q6G&team_id=T1DC2JH3J&team_domain=testteamnow&channel_id=G8PSS9T3V&channel_name=foobar&user_id=U2CERLKJA&user_name=roadrunner&command=%2Fwebhook-collect&text=&response_url=https%3A%2F%2Fhooks.slack.com%2Fcommands%2FT1DC2JH3J%2F397700885554%2F96rGlfmibIGlgcZRskXaIFfN&trigger_id=398738663015.47445629121.803a0bc887a14d10d2c447fce8b6703c");
  const ESPERADA = "v0=a2114d57b48eac39b9ad189dd8316235a7b4a8d21a10bd27519666489c69b503";
  const NA_HORA = Number(TS) * 1000;

  it("bate com o vetor da documentação", () => {
    expect(assinarSlackV0(SEGREDO, TS, CORPO)).toBe(ESPERADA);
    expect(conferirAssinaturaSlack(SEGREDO, { timestamp: TS, assinatura: ESPERADA }, CORPO, NA_HORA)).toBe("ok");
  });

  it("corpo alterado, segredo errado ou cabeçalho faltando é inválido", () => {
    expect(conferirAssinaturaSlack(SEGREDO, { timestamp: TS, assinatura: ESPERADA }, Buffer.concat([CORPO, Buffer.from("x")]), NA_HORA)).toBe("invalida");
    expect(conferirAssinaturaSlack("outro", { timestamp: TS, assinatura: ESPERADA }, CORPO, NA_HORA)).toBe("invalida");
    expect(conferirAssinaturaSlack(SEGREDO, { timestamp: undefined, assinatura: ESPERADA }, CORPO, NA_HORA)).toBe("invalida");
    expect(conferirAssinaturaSlack(SEGREDO, { timestamp: "abc", assinatura: ESPERADA }, CORPO, NA_HORA)).toBe("invalida");
    expect(conferirAssinaturaSlack(SEGREDO, { timestamp: TS, assinatura: "v0=00" }, CORPO, NA_HORA)).toBe("invalida");
  });

  it("fora da janela de 5 min é vencida, mesmo com a assinatura certa (replay)", () => {
    expect(conferirAssinaturaSlack(SEGREDO, { timestamp: TS, assinatura: ESPERADA }, CORPO, NA_HORA + 301_000)).toBe("vencida");
    expect(conferirAssinaturaSlack(SEGREDO, { timestamp: TS, assinatura: ESPERADA }, CORPO, NA_HORA - 301_000)).toBe("vencida");
    expect(conferirAssinaturaSlack(SEGREDO, { timestamp: TS, assinatura: ESPERADA }, CORPO, NA_HORA + 299_000)).toBe("ok");
  });
});

describe("ADR-200 · cliente HTTP do Slack", () => {
  type Pedido = { url: string; headers: Record<string, string>; body: string };
  const fetchFalso = (respostas: Record<string, { status?: number; json?: unknown; headers?: Record<string, string> }>, pedidos: Pedido[]) =>
    (async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      pedidos.push({ url: u, headers: init?.headers as Record<string, string>, body: String(init?.body) });
      const metodo = u.split("/").pop() ?? "";
      const r = respostas[metodo] ?? { json: { ok: false, error: "unknown_method" } };
      return new Response(JSON.stringify(r.json ?? {}), { status: r.status ?? 200, headers: r.headers });
    }) as typeof fetch;

  it("cria o app pelo manifesto com o token de configuração no cabeçalho e lê as credenciais", async () => {
    const pedidos: Pedido[] = [];
    const cli = criarClienteSlack({ base: "http://slack.teste/api", fetch: fetchFalso({ "apps.manifest.create": { json: { ok: true, app_id: "A1", credentials: { client_id: "c", client_secret: "s", signing_secret: "g" }, oauth_authorize_url: "https://x" } } }, pedidos) });
    const r = await cli.criarApp("xoxe.xoxp-1", { display_information: { name: "Elis" } });
    expect(r).toEqual({ appId: "A1", credenciais: { clientId: "c", clientSecret: "s", signingSecret: "g" }, urlInstalacao: "https://x" });
    expect(pedidos[0]?.url).toBe("http://slack.teste/api/apps.manifest.create");
    expect(pedidos[0]?.headers.authorization).toBe("Bearer xoxe.xoxp-1");
    expect(pedidos[0]?.url).not.toContain("xoxe");
  });

  it("troca o código do OAuth e lê time, bot, escopos e quem instalou", async () => {
    const cli = criarClienteSlack({ fetch: fetchFalso({ "oauth.v2.access": { json: { ok: true, access_token: "xoxb-1", app_id: "A1", team: { id: "T1", name: "Time de teste" }, bot_user_id: "UB", scope: "chat:write,app_mentions:read", authed_user: { id: "UD" } } } }, []) });
    expect(await cli.trocarCodigoOAuth({ clientId: "c", clientSecret: "s", code: "k", redirectUri: "https://r" })).toEqual({
      botToken: "xoxb-1", appId: "A1", teamId: "T1", teamNome: "Time de teste", botUserId: "UB", escopos: ["chat:write", "app_mentions:read"], instaladoPor: "UD",
    });
  });

  it("posta na thread e devolve o ts", async () => {
    const pedidos: Pedido[] = [];
    const cli = criarClienteSlack({ fetch: fetchFalso({ "chat.postMessage": { json: { ok: true, ts: "200.2" } } }, pedidos) });
    expect(await cli.postarMensagem("xoxb-1", { canal: "C1", texto: "oi", threadTs: "100.1" })).toEqual({ ts: "200.2" });
    expect(JSON.parse(pedidos[0]?.body ?? "{}")).toMatchObject({ channel: "C1", text: "oi", thread_ts: "100.1" });
  });

  it("revisão: a thread longa segue as páginas e devolve o FIM dela (o que veio antes do pedido), não o começo", async () => {
    const msg = (i: number) => ({ user: `U${i}`, text: `m${i}`, ts: `${100 + i}.0` });
    const paginas = [
      { ok: true, messages: Array.from({ length: 200 }, (_, i) => msg(i)), has_more: true, response_metadata: { next_cursor: "c1" } },
      { ok: true, messages: Array.from({ length: 50 }, (_, i) => msg(200 + i)), has_more: false, response_metadata: { next_cursor: "" } },
    ];
    const pedidos: string[] = [];
    const cli = criarClienteSlack({
      fetch: (async (_u: string | URL, init?: RequestInit) => {
        const corpo = new URLSearchParams(String(init?.body));
        pedidos.push(corpo.get("cursor") ?? "");
        return new Response(JSON.stringify(corpo.get("cursor") === "c1" ? paginas[1] : paginas[0]), { status: 200 });
      }) as typeof fetch,
    });
    const msgs = await cli.mensagensDaThread("xoxb-x", "C1", "100.0", 31);
    expect(pedidos).toEqual(["", "c1"]);
    expect(msgs).toHaveLength(31);
    expect(msgs[0]?.texto).toBe("m219");
    expect(msgs.at(-1)?.texto).toBe("m249");
  });

  it("429 vira ratelimited com Retry-After; ok:false vira o código do Slack", async () => {
    const cli = criarClienteSlack({ fetch: fetchFalso({ "chat.postMessage": { status: 429, json: {}, headers: { "retry-after": "7" } }, "users.info": { json: { ok: false, error: "user_not_found" } } }, []) });
    await expect(cli.postarMensagem("x", { canal: "C", texto: "t", threadTs: null })).rejects.toMatchObject({ codigo: "ratelimited", tentarDepoisS: 7 });
    await expect(cli.nomeDoUsuario("x", "U")).rejects.toBeInstanceOf(ErroSlack);
    await expect(cli.nomeDoUsuario("x", "U")).rejects.toMatchObject({ codigo: "user_not_found" });
  });
});

describe("ADR-200 · Slack falso", () => {
  it("cria app, instala com as credenciais certas, posta e falha sob pedido", async () => {
    const s = criarSlackFalso();
    const app = await s.criarApp("cfg", { x: 1 });
    const inst = await s.trocarCodigoOAuth({ clientId: app.credenciais.clientId, clientSecret: app.credenciais.clientSecret, code: "k", redirectUri: "r" });
    expect(inst).toMatchObject({ appId: app.appId, botUserId: "U0BOT", instaladoPor: "U0DONO" });
    await expect(s.trocarCodigoOAuth({ clientId: app.credenciais.clientId, clientSecret: "errado", code: "k", redirectUri: "r" })).rejects.toMatchObject({ codigo: "invalid_code" });
    await s.postarMensagem(inst.botToken, { canal: "C1", texto: "oi", threadTs: "1.1" });
    expect(s.postadas).toMatchObject([{ canal: "C1", texto: "oi", threadTs: "1.1" }]);
    s.falhar("postarMensagem", "ratelimited", 2);
    await expect(s.postarMensagem(inst.botToken, { canal: "C1", texto: "de novo", threadTs: null })).rejects.toMatchObject({ codigo: "ratelimited", tentarDepoisS: 2 });
    await expect(s.postarMensagem(inst.botToken, { canal: "C1", texto: "agora vai", threadTs: null })).resolves.toHaveProperty("ts");
  });
});

describe("state do OAuth (ADR-200)", () => {
  const ESC = { tenantId: "11111111-1111-4111-8111-111111111111", pessoaId: "22222222-2222-4222-8222-222222222222" };
  const APP = "33333333-3333-4333-8333-333333333333";
  const NONCE = "nonce-de-teste-1234567890";
  const st = (expira: number, chave = "cs") => assinarEstadoOAuth(chave, { escopo: ESC, slackAppId: APP, nonce: NONCE, expira });

  it("vale com a chave, o nonce do cookie e dentro da validade", () => {
    expect(conferirEstadoOAuth("cs", st(2_000), NONCE, 1_000)).toMatchObject({ escopo: ESC, slackAppId: APP });
  });
  it("recusa vencido, outra chave, nonce trocado ou ausente, e lixo", () => {
    expect(conferirEstadoOAuth("cs", st(999), NONCE, 1_000)).toBeNull();
    expect(conferirEstadoOAuth("cs", st(2_000, "outra"), NONCE, 1_000)).toBeNull();
    expect(conferirEstadoOAuth("cs", st(2_000), "nonce-de-teste-1234567891", 1_000)).toBeNull();
    expect(conferirEstadoOAuth("cs", st(2_000), undefined, 1_000)).toBeNull();
    expect(estadoOAuthAlegado("a.b.c")).toBeNull();
    expect(estadoOAuthAlegado(42)).toBeNull();
  });
});

describe("ADA-338 · state do OAuth pelo app (loopback + prova)", () => {
  const ESC = { tenantId: "11111111-1111-4111-8111-111111111111", pessoaId: "22222222-2222-4222-8222-222222222222" };
  const APP = "33333333-3333-4333-8333-333333333333";
  const NONCE = "nonce-de-teste-1234567890";
  const PROVA = "p".repeat(43);
  const DESAFIO = createHash("sha256").update(PROVA).digest("base64url");
  const app = { porta: 51234, estado: "estado-do-loopback-0001", desafio: DESAFIO };

  it("o state do app vale sem cookie (o navegador do sistema não o tem) e leva o loopback assinado", () => {
    const st = assinarEstadoOAuth("cs", { escopo: ESC, slackAppId: APP, nonce: NONCE, expira: 2_000, app });
    expect(conferirEstadoOAuth("cs", st, undefined, 1_000)).toMatchObject({ app });
  });
  it("forjado: trocar a porta do state quebra a assinatura; o state da web continua exigindo o cookie", () => {
    const st = assinarEstadoOAuth("cs", { escopo: ESC, slackAppId: APP, nonce: NONCE, expira: 2_000, app });
    const [corpo, sig] = st.split(".");
    const o = JSON.parse(Buffer.from(corpo!, "base64url").toString("utf8")) as { l: { p: number } };
    o.l.p = 40000;
    expect(conferirEstadoOAuth("cs", `${Buffer.from(JSON.stringify(o)).toString("base64url")}.${sig}`, undefined, 1_000)).toBeNull();
    const web = assinarEstadoOAuth("cs", { escopo: ESC, slackAppId: APP, nonce: NONCE, expira: 2_000 });
    expect(conferirEstadoOAuth("cs", web, undefined, 1_000)).toBeNull();
  });
  it("loopback só em porta alta, estado e desafio no formato", () => {
    expect(loopbackValido(51234, "estado-do-loopback-0001", DESAFIO)).toEqual(app);
    expect(loopbackValido(80, "estado-do-loopback-0001", DESAFIO)).toBeNull();
    expect(loopbackValido(51234.5, "estado-do-loopback-0001", DESAFIO)).toBeNull();
    expect(loopbackValido(51234, "curto", DESAFIO)).toBeNull();
    expect(loopbackValido(51234, "estado-do-loopback-0001", "x")).toBeNull();
  });
  it("o código do loopback alega o escopo; a prova confere com o desafio; o code do Slack cifrado só abre com o mesmo segredo", () => {
    const c = cunharCodigoDoApp(ESC);
    expect(codigoDoAppAlegado(c.codigo)).toEqual(ESC);
    expect(codigoDoAppAlegado("sa_lixo")).toBeNull();
    expect(provaConfere(DESAFIO, PROVA)).toBe(true);
    expect(provaConfere(DESAFIO, "q".repeat(43))).toBe(false);
    const cifrado = cifrarCodeOAuth("cs", "codigo-do-slack");
    expect(cifrado).not.toContain("codigo-do-slack");
    expect(decifrarCodeOAuth("cs", cifrado)).toBe("codigo-do-slack");
    expect(decifrarCodeOAuth("outro", cifrado)).toBeNull();
  });
});

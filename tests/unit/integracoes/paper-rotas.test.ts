import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { rotasMarketplace } from "../../../src/adapters/http/rotas/marketplace.ts";
import { rotasConectores } from "../../../src/adapters/http/rotas/conectores.ts";
import { PAPER_ISSUER, PAPER_MCP } from "../../../src/adapters/integracoes/paper.ts";
import { chaveDe, cifrar, decifrar } from "../../../src/db/cifra.ts";
import { dentroEmMemoria, servicosDeTeste } from "../../helpers/l5.ts";
import { servidorDeTeste } from "../../helpers/servidor-de-teste.ts";

async function montar(ligado = true, sondaOk = true) {
  let agora = 1000;
  let desafio = "";
  let trocas = 0;
  let registros = 0;
  const descartados: string[] = [];
  const chave = chaveDe("paper-falso-local");
  const memoria = dentroEmMemoria({ services: servicosDeTeste({ sonda: () => sondaOk ? { ok: true, ferramentas: [{ nome: "get_tree", descricao: "Ler design", readOnlyHint: true, schema: { type: "object" } }] } : { ok: false, motivo: "conector_indisponivel" } }) });
  const f: typeof fetch = async (url, init) => {
    expect(init?.redirect).toBe("error");
    if (String(url) === `${PAPER_ISSUER}/oauth2/register`) {
      registros++;
      expect(JSON.parse(String(init?.body))).toMatchObject({ token_endpoint_auth_method: "none" });
      return Response.json({ client_id: "client-falso", token_endpoint_auth_method: "none" });
    }
    expect(String(url)).toBe(`${PAPER_ISSUER}/oauth2/token`);
    const params = new URLSearchParams(String(init?.body));
    expect(params.get("resource")).toBe(PAPER_MCP);
    expect(createHash("sha256").update(params.get("code_verifier") ?? "").digest("base64url")).toBe(desafio);
    trocas++;
    return Response.json({ access_token: "segredo-acesso-falso", refresh_token: "segredo-renovacao-falso", token_type: "Bearer", expires_in: 3600 });
  };
  const op = { dentro: memoria.dentro, cifrar: (s: string) => cifrar(s, chave), decifrar: (s: string) => decifrar(s, chave), fetchImpl: f, agora: () => agora, aoMudarConector: (id: string) => { descartados.push(id); }, ...(ligado ? { paperUrlPublica: "https://nod.example" } : {}) };
  const srv = await servidorDeTeste([...rotasMarketplace(op), ...rotasConectores(op)]);
  const sessao = await srv.entrar("ana");
  async function iniciar(slug = "paper") {
    const r = await srv.chamar(sessao, "POST", `marketplace/${slug}/conectar`);
    expect(r.status).toBe(200);
    const login = new URL((await r.json() as { url: string }).url);
    desafio = login.searchParams.get("code_challenge") ?? "";
    expect(login.origin).toBe(PAPER_ISSUER);
    expect(login.searchParams.get("code_challenge_method")).toBe("S256");
    expect(login.searchParams.get("redirect_uri")).toBe("https://nod.example/api/marketplace/paper/callback");
    return { state: login.searchParams.get("state")!, cookie: r.headers.get("set-cookie")!.split(";")[0]! };
  }
  const callback = (p: { state: string; cookie: string }, cookie = p.cookie, iss = PAPER_ISSUER) => fetch(`${srv.url}/api/marketplace/paper/callback?${new URLSearchParams({ state: p.state, code: "codigo-falso", iss })}`, { headers: { cookie } });
  return { srv, sessao, memoria, iniciar, callback, op, descartados, trocas: () => trocas, registros: () => registros, vencer: () => { agora += 600_001; } };
}

it("flag desligada explica o bloqueio e não inventa login ou conexão", async () => {
  const t = await montar(false);
  try {
    const r = await t.srv.chamar(t.sessao, "POST", "marketplace/paper/conectar");
    expect(await r.json()).toMatchObject({ conectado: false, frase: expect.stringContaining("não foi habilitado") });
    expect(t.memoria.banco.conectores).toHaveLength(0);
  } finally { await t.srv.close(); }
});

it("URL pública inválida mantém Paper desligado e repetição do clique não registra outro cliente", async () => {
  const memoria = dentroEmMemoria({ services: servicosDeTeste() });
  const invalido = await servidorDeTeste(rotasMarketplace({ dentro: memoria.dentro, cifrar: String, decifrar: String, paperUrlPublica: "não é URL" }));
  try {
    const sessao = await invalido.entrar("ana");
    expect(await (await invalido.chamar(sessao, "POST", "marketplace/paper/conectar")).json()).toMatchObject({ conectado: false });
  } finally { await invalido.close(); }

  const t = await montar();
  try {
    const a = await t.iniciar();
    const b = await t.iniciar();
    expect(b.state).toBe(a.state);
    expect(t.registros()).toBe(1);
  } finally { await t.srv.close(); }
});

it("OAuth liga sessão, cookie, PKCE e emissor; sonda habilita, cifra tokens e não concede acesso", async () => {
  const t = await montar();
  try {
    const p = await t.iniciar();
    expect((await t.callback(p, "")).status).toBe(400);
    expect(t.trocas()).toBe(0);
    expect((await t.callback(p)).status).toBe(200);
    expect((await t.callback(p)).status).toBe(400);
    expect(t.trocas()).toBe(1);
    expect(t.memoria.banco.conectores).toHaveLength(0);
    const outra = await t.srv.entrar("marlon");
    expect(await (await t.srv.chamar(outra, "POST", "marketplace/paper/verificar")).json()).toMatchObject({ conectado: false });
    const r = await t.srv.chamar(t.sessao, "POST", "marketplace/paper/verificar");
    expect(await r.json()).toMatchObject({ conectado: true });
    const c = t.memoria.banco.conectores[0]!;
    expect(c).toMatchObject({ comando: "nod:paper", url: PAPER_MCP, habilitado: true, ownerId: t.sessao.pessoaId });
    expect(c.envCifrado).not.toContain("segredo");
    expect(t.op.decifrar(c.envCifrado!)).toContain("segredo-renovacao-falso");
    expect(t.memoria.banco.concessoes).toHaveLength(0);
    const publico = await (await t.srv.chamar(t.sessao, "GET", "conectores")).text();
    expect(publico).not.toContain("segredo");
    expect(publico).not.toContain("envCifrado");
  } finally { await t.srv.close(); }
});

it("emissor errado e pedido expirado não trocam código", async () => {
  const t = await montar();
  try {
    const p = await t.iniciar();
    await t.callback(p, p.cookie, "https://outro.example");
    expect(t.trocas()).toBe(0);
    expect(await (await t.srv.chamar(t.sessao, "POST", "marketplace/paper/verificar")).json()).toMatchObject({ falhou: true });
    const novo = await t.iniciar(); t.vencer();
    expect((await t.callback(novo)).status).toBe(400);
    expect(t.trocas()).toBe(0);
  } finally { await t.srv.close(); }
});

it("login sem ferramentas não aparece conectado", async () => {
  const t = await montar(true, false);
  try {
    await t.callback(await t.iniciar());
    expect(await (await t.srv.chamar(t.sessao, "POST", "marketplace/paper/verificar")).json()).toMatchObject({ conectado: false, falhou: true });
    expect(t.memoria.banco.conectores[0]?.habilitado).toBe(false);
  } finally { await t.srv.close(); }
});

it("desligar Paper apaga o OAuth e exige novo login para religar", async () => {
  const t = await montar();
  try {
    await t.callback(await t.iniciar());
    const ligado = await (await t.srv.chamar(t.sessao, "POST", "marketplace/paper/verificar")).json() as { conectorId: string };
    expect((await t.srv.chamar(t.sessao, "POST", `conectores/${ligado.conectorId}/desabilitar`)).status).toBe(200);
    expect(t.memoria.banco.conectores.find((c) => c.id === ligado.conectorId)).toMatchObject({ habilitado: false, envCifrado: null, env: {} });
    expect((await t.srv.chamar(t.sessao, "POST", `conectores/${ligado.conectorId}/habilitar`)).status).toBe(409);
  } finally { await t.srv.close(); }
});

it("conta adicional exige primeira conectada, isola credenciais e pode ser removida", async () => {
  const t = await montar();
  try {
    expect((await t.srv.chamar(t.sessao, "POST", "marketplace/paper--trabalho/conectar")).status).toBe(409);
    await t.callback(await t.iniciar());
    await t.srv.chamar(t.sessao, "POST", "marketplace/paper/verificar");
    await t.callback(await t.iniciar("paper--trabalho"));
    expect(await (await t.srv.chamar(t.sessao, "POST", "marketplace/paper--trabalho/verificar")).json()).toMatchObject({ conectado: true });
    expect(t.memoria.banco.conectores).toHaveLength(2);
    const extra = t.memoria.banco.conectores.find((c) => c.slug === "paper--trabalho")!;
    expect((await t.srv.chamar(t.sessao, "DELETE", `marketplace/contas/${extra.id}`)).status).toBe(200);
    expect(t.memoria.banco.conectores.find((c) => c.slug === "paper")?.habilitado).toBe(true);
    expect(t.memoria.banco.conectores.find((c) => c.slug === "paper--trabalho")).toMatchObject({ removidoEm: expect.any(Number), envCifrado: null, env: {} });
    expect(t.descartados).toContain(extra.id);
  } finally { await t.srv.close(); }
});

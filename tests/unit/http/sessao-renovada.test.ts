import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listen } from "../../../src/adapters/http/server.ts";
import { cunharCookie, PERMANENCIA_SESSAO_S } from "../../../src/adapters/http/sessao-cookie.ts";
import { CABECALHO_ABERTURA } from "../../../src/contracts/sessao-abertura.ts";
import type { GuardaSessao } from "../../../src/adapters/http/sessao-revogavel.ts";
import type { OrigemSessao } from "../../../src/repositories/contas.repo.ts";
import type { Escopo } from "../../../src/shared/types.ts";

/**
 * NOD-511: o `Max-Age` de 30 dias saía só no login, e o celular apagava o cookie 30 dias depois de entrar mesmo com uso
 * diário (a sessão no banco seguia viva). O GET /api/sessao da abertura do app (o boot, com CABECALHO_ABERTURA) devolve o
 * MESMO cookie da sessão web com o prazo cheio; as outras leituras, a sessão da máquina (app do Mac/PC) e o cookie sem sid
 * não mudam nada. Servidor real em porta 0, guarda falsa.
 */
const SEGREDO = "segredo-de-teste-da-sessao-renovada-32+";
const ANA: Escopo = { tenantId: "00000000-0000-4000-8000-0000000000a1", pessoaId: "00000000-0000-4000-8000-0000000000b1" };

function guardaFalsa(comOrigem = true) {
  const vivas = new Map<string, OrigemSessao>();
  const guarda: GuardaSessao = {
    conferir: async (_e, sid) => (sid === null ? true : vivas.has(sid)),
    criar: async (_e, origem) => { const s = crypto.randomUUID(); vivas.set(s, origem); return s; },
    revogar: async (_e, sid) => vivas.delete(sid),
    revogarOutras: async () => 0,
    ...(comOrigem ? { origem: async (_e: Escopo, sid: string) => vivas.get(sid) ?? null } : {}),
  };
  return { guarda, vivas };
}

const valorDoCookie = (setCookie: string | null) => /^nod_sessao=([^;]*)/.exec(setCookie ?? "")?.[1];
const atributos = (setCookie: string | null) => (setCookie ?? "").split(";").slice(1).map((a) => a.trim()).sort();

describe("NOD-511: GET /api/sessao renova o prazo do cookie da sessão web", () => {
  const { guarda } = guardaFalsa();
  let base: string;
  let close: () => Promise<void>;
  beforeAll(async () => {
    const srv = await listen(0, "127.0.0.1", { segredoSessao: SEGREDO, contas: { guarda, google: false, bootstrap: false } });
    base = `http://127.0.0.1:${srv.port}`;
    close = srv.close;
  });
  afterAll(async () => close());

  /** A leitura da abertura do app (o boot): a única que renova. */
  const sessao = (cookie: string) => fetch(`${base}/api/sessao`, { headers: { cookie: `nod_sessao=${cookie}`, [CABECALHO_ABERTURA]: "1" } });

  it("leitura sem o cabeçalho da abertura (sonda da rede, conferência quando o canal cai): 200 e nenhum cookie", async () => {
    // Revisão do PR #430: essas leituras podem estar em voo enquanto um login troca o cookie; com Set-Cookie, a resposta
    // atrasada devolveria o cookie anterior ao aparelho (de volta à conta antiga, ou a uma sessão já revogada).
    const sid = await guarda.criar(ANA, "web", "iOS · Safari");
    const r = await fetch(`${base}/api/sessao`, { headers: { cookie: `nod_sessao=${cunharCookie(ANA, SEGREDO, sid)}` } });
    expect(r.status).toBe(200);
    expect(r.headers.get("set-cookie")).toBeNull();
  });

  it("sessão web: devolve o mesmo cookie com Max-Age de 30 dias e os atributos do login", async () => {
    const sid = await guarda.criar(ANA, "web", "iOS · Safari");
    const cookie = cunharCookie(ANA, SEGREDO, sid);
    const r = await sessao(cookie);
    expect(r.status).toBe(200);
    const sc = r.headers.get("set-cookie");
    expect(valorDoCookie(sc)).toBe(cookie);
    expect(atributos(sc)).toEqual(["HttpOnly", `Max-Age=${PERMANENCIA_SESSAO_S}`, "Path=/", "SameSite=Strict"].sort());
  });

  it("sessão da máquina (app do Mac/PC): nada de cookie novo, o do app continua sem Max-Age", async () => {
    const sid = await guarda.criar(ANA, "maquina", "MacBook");
    const r = await sessao(cunharCookie(ANA, SEGREDO, sid));
    expect(r.status).toBe(200);
    expect(r.headers.get("set-cookie")).toBeNull();
  });

  it("cookie sem sid (o de antes das contas): vale, mas não é renovado", async () => {
    const r = await sessao(cunharCookie(ANA, SEGREDO));
    expect(r.status).toBe(200);
    expect(r.headers.get("set-cookie")).toBeNull();
  });

  it("depois do Sair a sessão não volta: 401 e nenhum cookie novo", async () => {
    const sid = await guarda.criar(ANA, "web", "iOS · Safari");
    const cookie = cunharCookie(ANA, SEGREDO, sid);
    const sair = await fetch(`${base}/api/sessao/sair`, { method: "POST", headers: { cookie: `nod_sessao=${cookie}` } });
    expect(sair.status).toBe(200);
    expect(sair.headers.get("set-cookie")).toMatch(/^nod_sessao=; Max-Age=0; HttpOnly; SameSite=Strict; Path=\//);
    const r = await sessao(cookie);
    expect(r.status).toBe(401);
    expect(r.headers.get("set-cookie")).toBeNull();
  });

  it("cookie adulterado: 401 e nenhum cookie", async () => {
    const sid = await guarda.criar(ANA, "web", "x");
    const r = await sessao(`${cunharCookie(ANA, SEGREDO, sid)}x`);
    expect(r.status).toBe(401);
    expect(r.headers.get("set-cookie")).toBeNull();
  });
});

describe("NOD-511: limites da renovação", () => {
  /** A leitura da abertura do app, num servidor em `porta`. */
  const abrir = (porta: number, cookie: string) => fetch(`http://127.0.0.1:${porta}/api/sessao`, { headers: { cookie: `nod_sessao=${cookie}`, [CABECALHO_ABERTURA]: "1" } });

  it("login Google em https: o cookie renovado sai com Secure", async () => {
    const { guarda } = guardaFalsa();
    const srv = await listen(0, "127.0.0.1", {
      segredoSessao: SEGREDO,
      sessao: { modo: "google", google: { clientId: "id", clientSecret: "s", redirectUri: "https://nod.exemplo/api/sessao/google/callback", pessoaPorEmail: async () => null } },
      contas: { guarda, google: false, bootstrap: false },
    });
    try {
      const sid = await guarda.criar(ANA, "web", "x");
      const r = await abrir(srv.port, cunharCookie(ANA, SEGREDO, sid));
      expect(atributos(r.headers.get("set-cookie"))).toEqual(["HttpOnly", `Max-Age=${PERMANENCIA_SESSAO_S}`, "Path=/", "SameSite=Strict", "Secure"].sort());
    } finally {
      await srv.close();
    }
  });

  it("modo google com redirect http (localhost): o cookie renovado sai com Secure, como o do login da conta", async () => {
    // Revisão do PR #430: o login da conta (rotas/conta.ts, compor-contas.ts) põe Secure em todo o modo google; a
    // renovação seguia só o redirect https do Google e trocava o cookie Secure da conta por um sem Secure.
    const { guarda } = guardaFalsa();
    const srv = await listen(0, "127.0.0.1", {
      segredoSessao: SEGREDO,
      sessao: { modo: "google", google: { clientId: "id", clientSecret: "s", redirectUri: "http://localhost:8888/api/sessao/google/callback", pessoaPorEmail: async () => null } },
      contas: { guarda, google: false, bootstrap: false },
    });
    try {
      const sid = await guarda.criar(ANA, "web", "x");
      const r = await abrir(srv.port, cunharCookie(ANA, SEGREDO, sid));
      expect(atributos(r.headers.get("set-cookie"))).toContain("Secure");
    } finally {
      await srv.close();
    }
  });

  it("a guarda que falha ao dizer a origem não derruba a sessão: 200 sem cookie novo", async () => {
    const { guarda } = guardaFalsa();
    const comFalha: GuardaSessao = { ...guarda, origem: async () => { throw new Error("banco fora"); } };
    const srv = await listen(0, "127.0.0.1", { segredoSessao: SEGREDO, contas: { guarda: comFalha, google: false, bootstrap: false } });
    try {
      const sid = await guarda.criar(ANA, "web", "x");
      const r = await abrir(srv.port, cunharCookie(ANA, SEGREDO, sid));
      expect(r.status).toBe(200);
      expect(r.headers.get("set-cookie")).toBeNull();
    } finally {
      await srv.close();
    }
  });

  it("sem contas (NOD_CONTAS desligada) nada muda: sem cookie novo", async () => {
    const srv = await listen(0, "127.0.0.1", { segredoSessao: SEGREDO });
    try {
      const r = await abrir(srv.port, cunharCookie(ANA, SEGREDO));
      expect(r.status).toBe(200);
      expect(r.headers.get("set-cookie")).toBeNull();
    } finally {
      await srv.close();
    }
  });
});

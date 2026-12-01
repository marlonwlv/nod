import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { COOKIE_OUTRAS, rotasWorkspacesDaConta } from "../../../src/adapters/http/rotas/workspaces-time.ts";
import { cunharCookie } from "../../../src/adapters/http/sessao-cookie.ts";
import type { GuardaSessao } from "../../../src/adapters/http/sessao-revogavel.ts";
import { ErroDeDominio } from "../../../src/domain/erro.ts";
import type { Escopo } from "../../../src/shared/types.ts";
import type { Quem } from "../../../src/use-cases/conta.ts";
import type { ServicoWorkspaces } from "../../../src/use-cases/workspaces-time.ts";
import { servidorDeTeste, type ServidorDeTeste } from "../../helpers/servidor-de-teste.ts";

/**
 * ADA-252 (ADR-200 §9): as rotas públicas do workspace e o cookie das outras contas do navegador, sobre o roteador real
 * com um serviço e uma guarda de mentira. O que se prova aqui é o adaptador: quem é a sessão, que cookie sai, o Origin.
 */
const SEGREDO = "segredo-de-teste";
const e = (): Escopo => ({ tenantId: randomUUID(), pessoaId: randomUUID() });

function guardaFalsa() {
  const vivas = new Set<string>();
  const g: GuardaSessao & { vivas: Set<string> } = {
    vivas,
    async conferir(_escopo, sid) { return sid !== null && vivas.has(sid); },
    async criar() { const s = randomUUID(); vivas.add(s); return s; },
    async revogar(_escopo, sid) { return vivas.delete(sid); },
    async revogarOutras() { return 0; },
  };
  return g;
}

let srv: ServidorDeTeste | null = null;
afterEach(async () => { await srv?.close(); srv = null; });

async function subir(servico: Partial<ServicoWorkspaces>, emails: Map<string, string>, guarda = guardaFalsa()) {
  const rotas = rotasWorkspacesDaConta({
    servico: servico as ServicoWorkspaces,
    guarda,
    segredo: SEGREDO,
    seguro: false,
    emailDaSessao: async (x) => emails.get(x.pessoaId) ?? null,
  });
  srv = await servidorDeTeste(rotas);
  return { url: srv.url, guarda };
}

const cookieDe = (x: Escopo, sid: string) => `nod_sessao=${cunharCookie(x, SEGREDO, sid)}`;
const setCookies = (r: Response) => r.headers.getSetCookie();
const valor = (lista: string[], nome: string) => lista.find((c) => c.startsWith(`${nome}=`))?.split(";")[0] ?? null;

describe("rotas do workspace (ADA-252)", () => {
  it("adicionar conta: guarda a conta atual numa sessão NOVA, revoga a de agora e tira o cookie desta aba", async () => {
    const a = e();
    const emails = new Map([[a.pessoaId, "a@empresa.com"]]);
    const { url, guarda } = await subir({}, emails);
    const sid = await guarda.criar(a, "web", "x");
    const r = await fetch(`${url}/api/conta/workspaces/adicionar-conta`, { method: "POST", headers: { cookie: cookieDe(a, sid), "content-type": "application/json" }, body: "{}" });
    expect(r.status).toBe(200);
    const cs = setCookies(r);
    expect(valor(cs, "nod_sessao")).toBe("nod_sessao=");
    expect(valor(cs, COOKIE_OUTRAS)).toMatch(new RegExp(`^${COOKIE_OUTRAS}=.+\\..+`));
    expect(guarda.vivas.has(sid)).toBe(false);
    expect(guarda.vivas.size).toBe(1);
    // A tela de entrar oferece voltar para ela.
    const g = await fetch(`${url}/api/conta/workspaces/guardadas`, { headers: { cookie: valor(cs, COOKIE_OUTRAS)! } });
    expect(await g.json()).toEqual({ contas: ["a@empresa.com"] });
    // Voltar troca o cookie para a guardada e esvazia a lista.
    const v = await fetch(`${url}/api/conta/workspaces/voltar`, { method: "POST", headers: { cookie: valor(cs, COOKIE_OUTRAS)!, "content-type": "application/json" }, body: JSON.stringify({ conta: "a@empresa.com" }) });
    expect(v.status).toBe(200);
    expect(valor(setCookies(v), "nod_sessao")).not.toBe("nod_sessao=");
    expect(valor(setCookies(v), COOKIE_OUTRAS)).toBe(`${COOKIE_OUTRAS}=`);
  });

  it("trocar para um workspace de OUTRA conta: a guardada vira a desta aba e a atual vai para a lista", async () => {
    const a = e();
    const b = e();
    const emails = new Map([[a.pessoaId, "a@empresa.com"], [b.pessoaId, "b@outra.com"]]);
    const trocas: Quem[] = [];
    const { url, guarda } = await subir({ async trocar(q: Quem, x: { tenantId: unknown }) { trocas.push(q); return { tenantId: String(x.tenantId), sessao: { escopo: { tenantId: String(x.tenantId), pessoaId: q.escopo!.pessoaId }, sid: randomUUID() }, trocaApp: null }; } }, emails);
    const sidA = await guarda.criar(a, "web", "x");
    const sidB = await guarda.criar(b, "web", "x");
    // A lista com a conta B guardada, como a rota de adicionar a grava.
    const ad = await fetch(`${url}/api/conta/workspaces/adicionar-conta`, { method: "POST", headers: { cookie: cookieDe(b, sidB), "content-type": "application/json" }, body: "{}" });
    const outras = valor(setCookies(ad), COOKIE_OUTRAS)!;
    const r = await fetch(`${url}/api/conta/workspaces/trocar`, { method: "POST", headers: { cookie: `${cookieDe(a, sidA)}; ${outras}`, "content-type": "application/json" }, body: JSON.stringify({ tenantId: b.tenantId, conta: "b@outra.com" }) });
    expect(r.status).toBe(200);
    expect(guarda.vivas.has(sidA)).toBe(false);
    const nova = valor(setCookies(r), COOKIE_OUTRAS)!;
    const g = await fetch(`${url}/api/conta/workspaces/guardadas`, { headers: { cookie: nova } });
    expect(await g.json()).toEqual({ contas: ["a@empresa.com"] });
    // O mesmo tenant da guardada não precisa de troca no serviço.
    expect(trocas).toHaveLength(0);
  });

  it("conta guardada revogada não troca; POST de outro Origin é recusado", async () => {
    const a = e();
    const b = e();
    const emails = new Map([[a.pessoaId, "a@empresa.com"], [b.pessoaId, "b@outra.com"]]);
    const { url, guarda } = await subir({}, emails);
    const sidA = await guarda.criar(a, "web", "x");
    const sidB = await guarda.criar(b, "web", "x");
    const ad = await fetch(`${url}/api/conta/workspaces/adicionar-conta`, { method: "POST", headers: { cookie: cookieDe(b, sidB), "content-type": "application/json" }, body: "{}" });
    const outras = valor(setCookies(ad), COOKIE_OUTRAS)!;
    guarda.vivas.clear();
    guarda.vivas.add(sidA);
    const r = await fetch(`${url}/api/conta/workspaces/trocar`, { method: "POST", headers: { cookie: `${cookieDe(a, sidA)}; ${outras}`, "content-type": "application/json" }, body: JSON.stringify({ tenantId: b.tenantId, conta: "b@outra.com" }) });
    expect(r.status).toBe(403);
    expect(await r.json()).toMatchObject({ codigo: "nao_permitido", motivo: "conta_guardada_expirou" });
    const o = await fetch(`${url}/api/conta/workspaces/adicionar-conta`, { method: "POST", headers: { cookie: cookieDe(a, sidA), origin: "https://mal.exemplo", "content-type": "application/json" }, body: "{}" });
    expect(o.status).toBe(403);
    expect(guarda.vivas.has(sidA)).toBe(true);
  });

  it("revisão: a troca para a outra conta que falha (workspace sumiu) não derruba a sessão desta aba", async () => {
    const a = e();
    const b = e();
    const emails = new Map([[a.pessoaId, "a@empresa.com"], [b.pessoaId, "b@outra.com"]]);
    const { url, guarda } = await subir({ async trocar() { throw new ErroDeDominio("nao_encontrado", { cause: "workspace" }); } }, emails);
    const sidA = await guarda.criar(a, "web", "x");
    const sidB = await guarda.criar(b, "web", "x");
    const ad = await fetch(`${url}/api/conta/workspaces/adicionar-conta`, { method: "POST", headers: { cookie: cookieDe(b, sidB), "content-type": "application/json" }, body: "{}" });
    const outras = valor(setCookies(ad), COOKIE_OUTRAS)!;
    const vivasAntes = guarda.vivas.size;
    const r = await fetch(`${url}/api/conta/workspaces/trocar`, { method: "POST", headers: { cookie: `${cookieDe(a, sidA)}; ${outras}`, "content-type": "application/json" }, body: JSON.stringify({ tenantId: randomUUID(), conta: "b@outra.com" }) });
    expect(r.status).toBe(404);
    expect(guarda.vivas.has(sidA)).toBe(true);
    // Nenhuma sessão órfã nasceu para a conta desta aba.
    expect(guarda.vivas.size).toBe(vivasAntes);
  });

  it("revisão: no app (desafio), voltar ou trocar para a conta guardada passa pelo serviço e devolve o código de troca da máquina", async () => {
    const a = e();
    const b = e();
    const emails = new Map([[a.pessoaId, "a@empresa.com"], [b.pessoaId, "b@outra.com"]]);
    const trocas: Quem[] = [];
    const { url, guarda } = await subir({ async trocar(q: Quem, x: { tenantId: unknown }) { trocas.push(q); return { tenantId: String(x.tenantId), sessao: { escopo: { tenantId: String(x.tenantId), pessoaId: q.escopo!.pessoaId }, sid: randomUUID() }, trocaApp: "codigo-de-troca" }; } }, emails);
    const sidA = await guarda.criar(a, "web", "x");
    const sidB = await guarda.criar(b, "web", "x");
    const ad = await fetch(`${url}/api/conta/workspaces/adicionar-conta`, { method: "POST", headers: { cookie: cookieDe(b, sidB), "content-type": "application/json" }, body: "{}" });
    const outras = valor(setCookies(ad), COOKIE_OUTRAS)!;
    const app = { "x-nod-app-desafio": "d".repeat(43), "content-type": "application/json" };
    const r = await fetch(`${url}/api/conta/workspaces/trocar`, { method: "POST", headers: { ...app, cookie: `${cookieDe(a, sidA)}; ${outras}` }, body: JSON.stringify({ tenantId: b.tenantId, conta: "b@outra.com" }) });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ tenantId: b.tenantId, trocaApp: "codigo-de-troca" });
    expect(trocas.map((q) => q.escopo)).toEqual([b]);
    const nova = valor(setCookies(r), COOKIE_OUTRAS)!;
    const v = await fetch(`${url}/api/conta/workspaces/voltar`, { method: "POST", headers: { ...app, cookie: nova }, body: JSON.stringify({ conta: "a@empresa.com" }) });
    expect(v.status).toBe(200);
    expect(await v.json()).toMatchObject({ trocaApp: "codigo-de-troca" });
    expect(trocas.map((q) => q.escopo)).toEqual([b, a]);
  });

  // Regression: QA do PR #427 (2026-12-01) — a guarda de verdade guarda o "viva" por 3 s (CACHE_MS); a troca revogava a
  // sessão de antes no banco sem esquecer o cache, e o cookie de antes seguia valendo até 3 s depois de trocar ou criar.
  it("QA: trocar ou criar workspace derruba na hora a sessão de antes, mesmo com ela no cache da guarda", async () => {
    const a = e();
    const base = guardaFalsa();
    const cache = new Map<string, boolean>();
    const guarda: GuardaSessao & { vivas: Set<string> } = {
      ...base,
      async conferir(x, sid) {
        const k = `${x.tenantId}:${x.pessoaId}:${sid}`;
        if (!cache.has(k)) cache.set(k, await base.conferir(x, sid));
        return cache.get(k)!;
      },
      async revogar(x, sid) { cache.delete(`${x.tenantId}:${x.pessoaId}:${sid}`); return base.revogar(x, sid); },
      esquecer(x) { for (const k of [...cache.keys()]) if (k.startsWith(`${x.tenantId}:${x.pessoaId}:`)) cache.delete(k); },
    };
    // O serviço revoga a sessão de antes no banco (trocarSessao), sem passar pela guarda.
    const trocarNoBanco = (q: Quem, tenantId: string) => {
      base.vivas.delete(q.sid!);
      const sid = randomUUID();
      base.vivas.add(sid);
      return { tenantId, sessao: { escopo: { tenantId, pessoaId: randomUUID() }, sid }, trocaApp: null };
    };
    const servico: Partial<ServicoWorkspaces> = {
      async seletor(q: Quem) { if (!q.escopo) throw new ErroDeDominio("nao_permitido", { cause: "sem sessão" }); return { contas: [], podeAdicionarConta: true }; },
      async trocar(q: Quem, x: { tenantId: unknown }) { return trocarNoBanco(q, String(x.tenantId)); },
      async criar(q: Quem) { return { ...trocarNoBanco(q, randomUUID()), nome: "Leapy", endereco: "leapy" }; },
    };
    const { url } = await subir(servico, new Map([[a.pessoaId, "a@empresa.com"]]), guarda);
    for (const [caminho, corpo] of [["trocar", { tenantId: randomUUID() }], ["criar", { nome: "Leapy" }]] as const) {
      const sid = await guarda.criar(a, "web", "x");
      const antes = { cookie: cookieDe(a, sid) };
      expect((await fetch(`${url}/api/conta/workspaces`, { headers: antes })).status).toBe(200);
      const r = await fetch(`${url}/api/conta/workspaces/${caminho}`, { method: "POST", headers: { ...antes, "content-type": "application/json" }, body: JSON.stringify(corpo) });
      expect(r.status).toBe(200);
      expect((await fetch(`${url}/api/conta/workspaces`, { headers: antes })).status).toBe(403);
    }
  });

  it("cookie das outras contas adulterado é ignorado", async () => {
    const a = e();
    const { url, guarda } = await subir({}, new Map([[a.pessoaId, "a@empresa.com"]]));
    const sid = await guarda.criar(a, "web", "x");
    const forjado = `${COOKIE_OUTRAS}=${Buffer.from(JSON.stringify([{ tn: a.tenantId, p: a.pessoaId, s: sid, e: "x@y.com" }])).toString("base64url")}.assinatura-falsa`;
    const g = await fetch(`${url}/api/conta/workspaces/guardadas`, { headers: { cookie: forjado } });
    expect(await g.json()).toEqual({ contas: [] });
  });
});

import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { Navegadores } from "../../../src/adapters/fundo/navegadores.ts";
import { FalhaNavegador } from "../../../src/adapters/navegador/motor-agent-browser.ts";
import { rotasNavegador } from "../../../src/adapters/http/rotas/navegador.ts";
import { ErroDeDominio } from "../../../src/domain/erro.ts";

/**
 * XUM-58: GET /agentes/:id/navegador/arquivos/:aid num servidor HTTP de verdade (o corpo sai em fatias). O portão é de
 * mentira: a ACL e a validade são provadas em tests/unit/adapters/navegadores.test.ts.
 */
const ESCOPO = { tenantId: "00000000-0000-4000-8000-000000000001", pessoaId: "00000000-0000-4000-8000-000000000002" };
const BOT = "00000000-0000-4000-8000-0000000000b1";
const ID = "3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

let servidor: Server | null = null;
afterEach(async () => { await new Promise<void>((ok) => (servidor ? servidor.close(() => ok()) : ok())); servidor = null; });

async function subir(abrirArquivo: Navegadores["abrirArquivo"]): Promise<{ url: string; erros: unknown[] }> {
  const erros: unknown[] = [];
  const rota = rotasNavegador({ abrirArquivo } as never as Navegadores).find((r) => r.metodo === "GET" && r.padrao.test(`/agentes/${BOT}/navegador/arquivos/${ID}`))!;
  expect(rota.acao).toBeUndefined();
  servidor = createServer((req, res) => {
    const params = rota.padrao.exec(req.url!)!.groups!;
    rota.handler({ req, res, escopo: ESCOPO, params, corpo: async () => ({}), json: (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body)); } } as never)
      .catch((e: unknown) => { erros.push(e); if (!res.headersSent) res.writeHead(e instanceof ErroDeDominio && e.codigo === "nao_encontrado" ? 404 : 500).end(); });
  });
  await new Promise<void>((ok) => servidor!.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${(servidor!.address() as AddressInfo).port}/agentes/${BOT}/navegador/arquivos/${ID}`, erros };
}

/** O portão falso: o recurso e as fatias (até `fatia` bytes); `trocar` corrompe a última. */
function portao(conteudo: Buffer, o: { fatia?: number; trocar?: boolean; nome?: string; mime?: string } = {}): Navegadores["abrirArquivo"] {
  const fatia = o.fatia ?? 4;
  const recurso = { id: ID, nome: o.nome ?? "fatura de dezembro.pdf", mime: o.mime ?? "application/pdf", bytes: conteudo.byteLength, sha256: sha(conteudo), expiraEm: Date.now() + 60_000, origem: "download" as const };
  return async () => ({
    recurso,
    lerFatia: async (inicio: number) => {
      let b = conteudo.subarray(inicio, inicio + fatia);
      if (o.trocar && inicio + fatia >= conteudo.byteLength) b = Buffer.from(b.toString().toUpperCase());
      return { total: conteudo.byteLength, sha256: recurso.sha256, base64: b.toString("base64") };
    },
  });
}

describe("GET do arquivo do navegador (XUM-58)", () => {
  it("devolve os bytes em fatias, sempre como anexo, com nosniff, sandbox, sem cache e o hash no ETag", async () => {
    const conteudo = Buffer.from("%PDF-1.4 fatura de dezembro, 3 fatias");
    const { url } = await subir(portao(conteudo, { fatia: 16 }));
    const r = await fetch(url);
    expect(r.status).toBe(200);
    expect(Buffer.from(await r.arrayBuffer())).toEqual(conteudo);
    expect(r.headers.get("content-type")).toBe("application/pdf");
    expect(r.headers.get("content-disposition")).toBe("attachment; filename*=UTF-8''fatura%20de%20dezembro.pdf");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(r.headers.get("etag")).toBe(`"${sha(conteudo)}"`);
  });

  it("HTML baixado sai como bytes crus (nunca text/html na origem do nod)", async () => {
    const { url } = await subir(portao(Buffer.from("<script>alert(1)</script>"), { nome: "x.html", mime: "text/html" }));
    const r = await fetch(url);
    expect(r.headers.get("content-type")).toBe("application/octet-stream");
    expect(r.headers.get("content-disposition")).toMatch(/^attachment;/);
  });

  it("o hash que não confere derruba a conexão antes da última fatia (o download fica incompleto, não trocado)", async () => {
    const conteudo = Buffer.from("conteudo original de doze fatias");
    const { url } = await subir(portao(conteudo, { fatia: 8, trocar: true }));
    // A conexão cai: o fetch falha (ou o corpo chega curto). Nunca o arquivo inteiro com o conteúdo trocado.
    const corpo = await fetch(url).then((r) => r.arrayBuffer()).then((b) => Buffer.from(b)).catch(() => null);
    expect(corpo === null || corpo.byteLength < conteudo.byteLength).toBe(true);
  });

  // Regression: QA XUM-58 — o manifesto do disco (lido pelo motor) tem de bater com o recurso que o portão guardou.
  // Found by /qa on 2026-12-07
  it("o manifesto no disco com outro hash (recurso substituído) é 404, sem corpo", async () => {
    const conteudo = Buffer.from("conteudo de quem baixou");
    const certo = portao(conteudo, { fatia: 64 });
    const { url } = await subir(async (...a) => {
      const r = await certo(...a);
      return { ...r, lerFatia: async (i: number) => ({ ...(await r.lerFatia(i)), sha256: "b".repeat(64) }) };
    });
    const r = await fetch(url);
    expect(r.status).toBe(404);
    expect((await r.arrayBuffer()).byteLength).toBe(0);
  });

  // Regression: QA XUM-58 — o arquivo que mudou de tamanho no disco respondia 409 ("não pode fazer isso agora").
  // Found by /qa on 2026-12-07
  it("o arquivo que mudou no disco (o motor recusa) é 404, como o vencido: não existe mais", async () => {
    const { url } = await subir(async () => ({ recurso: { id: ID, nome: "a", mime: "text/plain", bytes: 1, sha256: "a".repeat(64), expiraEm: Date.now() + 60_000, origem: "download" }, lerFatia: async () => { throw new FalhaNavegador("recusado", "o arquivo mudou depois do download; baixe de novo"); } }));
    expect((await fetch(url)).status).toBe(404);
  });

  it("recurso que não existe (ou venceu) é 404; o lugar fora do ar é 409 com a causa", async () => {
    const naoExiste = await subir(async () => { throw new ErroDeDominio("nao_encontrado"); });
    expect((await fetch(naoExiste.url)).status).toBe(404);
    await new Promise<void>((ok) => servidor!.close(() => ok())); servidor = null;
    const sumiu = await subir(async () => ({ recurso: { id: ID, nome: "a", mime: "text/plain", bytes: 1, sha256: "a".repeat(64), expiraEm: 1, origem: "download" }, lerFatia: async () => { throw new FalhaNavegador("alvo_invalido", "o arquivo não existe mais"); } }));
    expect((await fetch(sumiu.url)).status).toBe(404);
    await new Promise<void>((ok) => servidor!.close(() => ok())); servidor = null;
    const fora = await subir(async () => ({ recurso: { id: ID, nome: "a", mime: "text/plain", bytes: 1, sha256: "a".repeat(64), expiraEm: 1, origem: "download" }, lerFatia: async () => { throw new FalhaNavegador("indisponivel", "máquina fora do ar"); } }));
    const r = await fetch(fora.url);
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ motivo: "indisponivel" });
  });
});

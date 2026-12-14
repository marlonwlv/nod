import { describe, expect, it } from "vitest";
import { criarSeuChrome } from "../../../src/adapters/navegador/seu-chrome.ts";
import type { CtxPublico } from "../../../src/adapters/http/roteador.ts";
import { rotasSeuChrome } from "../../../src/adapters/http/rotas/seu-chrome.ts";
import type { Db } from "../../../src/shared/types.ts";

/**
 * QA-499 (r610): o teto de dez códigos errados por minuto em `POST /api/extensao/parear` contava pelo PRIMEIRO salto do
 * X-Forwarded-For, que quem pede escreve. Atrás do Caddy, trocar o cabeçalho a cada tentativa zerava o teto. O IP certo
 * é o de `ipDe` (o último salto, posto pelo proxy confiável), como no login, no Slack e no webhook.
 */
function parear(xff: string) {
  let status = 0;
  const ctx = {
    req: { headers: { "x-forwarded-for": xff }, socket: { remoteAddress: "172.18.0.5" } },
    res: { destroyed: false, headersSent: false },
    escopo: null,
    params: {},
    corpo: async () => ({ codigo: "AAAA-AAAA", nome: "Chrome", plataforma: "linux", versao: "1.0.0" }),
    json: (s: number) => { status = s; },
  } as unknown as CtxPublico;
  return { ctx, status: () => status };
}

describe("parear da extensão: o teto de erros não se contorna pelo X-Forwarded-For (QA-499)", () => {
  it("o 11º código errado do mesmo cliente recebe 429, mesmo com o primeiro salto trocado a cada vez", async () => {
    let agora = 1_000_000;
    const portao = criarSeuChrome({ db: {} as Db, agora: () => agora });
    const rota = rotasSeuChrome({ portao, dentro: async () => { throw new Error("não usa"); }, agora: () => agora }).find((r) => r.padrao.test("/extensao/parear"))!;
    const vistos: number[] = [];
    for (let n = 0; n < 11; n++) {
      const p = parear(`10.0.${n}.${n + 1}, 203.0.113.7`);
      await (rota.handler as (c: CtxPublico) => Promise<void>)(p.ctx);
      vistos.push(p.status());
      agora += 100;
    }
    expect(vistos.slice(0, 10)).toEqual(Array(10).fill(404));
    expect(vistos[10]).toBe(429);
  });
});

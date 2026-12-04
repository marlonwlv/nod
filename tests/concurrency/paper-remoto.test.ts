import { expect, it, vi } from "vitest";
import { PAPER_ISSUER, PAPER_MCP } from "../../src/adapters/integracoes/paper.ts";
import { abrirTxEscopada, exigirForaDaTx } from "../../src/db/tx.ts";
import { cifrar, decifrar, chaveDe } from "../../src/db/cifra.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { CHAVE_DE_TESTE, servidorCompleto } from "../helpers/servidor-completo.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

describeIntegracao("Paper com servidor completo e banco real", () => {
  it("OAuth, sonda MCP, chamada e refresh concorrente sem enviar o refresh ao MCP", async () => {
    const real = globalThis.fetch;
    let renovacoes = 0;
    let chamadas = 0;
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u === `${PAPER_ISSUER}/oauth2/register`) return Response.json({ client_id: "client-falso", token_endpoint_auth_method: "none" });
      if (u === `${PAPER_ISSUER}/oauth2/token`) {
        const p = new URLSearchParams(String(init?.body));
        if (p.get("grant_type") === "refresh_token") {
          exigirForaDaTx({ conector_id: "paper-teste", ferramenta: "oauth_refresh" });
          renovacoes++;
          expect(p.get("refresh_token")).toBe("refresh-falso");
        }
        return Response.json({ access_token: `acesso-falso-${renovacoes}`, refresh_token: renovacoes ? "refresh-novo-falso" : "refresh-falso", token_type: "bearer", expires_in: 3600 });
      }
      if (u === PAPER_MCP) {
        const headers = new Headers(init?.headers);
        expect(headers.get("authorization")).toBe(`Bearer acesso-falso-${renovacoes}`);
        expect(JSON.stringify([...headers])).not.toContain("refresh");
        const q = JSON.parse(String(init?.body)) as { id?: number; method: string };
        if (q.id === undefined) return new Response(null, { status: 202 });
        let result: unknown;
        if (q.method === "initialize") result = { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "paper-falso", version: "1" } };
        else if (q.method === "tools/list") result = { tools: [{ name: "get_tree", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] };
        else { chamadas++; result = { content: [{ type: "text", text: "arquivo de teste" }] }; }
        return Response.json({ jsonrpc: "2.0", id: q.id, result });
      }
      return real(url, init);
    });
    const srv = await servidorCompleto({ env: { NOD_PAPER_REMOTO: "1", NOD_URL_PUBLICA: "https://nod.example" } });
    try {
      const inicio = await srv.chamar("POST", "marketplace/paper/conectar");
      expect(inicio.status).toBe(200);
      const login = new URL((await inicio.json() as { url: string }).url);
      const callback = `${srv.url}/api/marketplace/paper/callback?${new URLSearchParams({ state: login.searchParams.get("state")!, iss: PAPER_ISSUER, code: "codigo-falso" })}`;
      expect((await real(callback, { headers: { cookie: inicio.headers.get("set-cookie")!.split(";")[0]! } })).status).toBe(200);
      const verificado = await srv.json<{ conectado: boolean; conectorId: string }>("POST", "marketplace/paper/verificar");
      expect(verificado.conectado).toBe(true);
      const id = verificado.conectorId;
      expect(await srv.app.services.conectores.chamar(id, "get_tree", {}, { rotina: false, somenteLeitura: true })).toMatchObject({ conteudo: "arquivo de teste", isError: false });
      const tx = abrirTxEscopada(srv.db, srv.pessoa);
      await tx(async (conn) => {
        const [c] = await conn<{ env_cifrado: string }[]>`select env_cifrado from conectores where id = ${id}`;
        const token = JSON.parse(decifrar(c!.env_cifrado, chaveDe(CHAVE_DE_TESTE))) as Record<string, unknown>;
        token.expiraEm = 0;
        await conn`update conectores set env_cifrado = ${cifrar(JSON.stringify(token), chaveDe(CHAVE_DE_TESTE))} where id = ${id}`;
      });
      await srv.app.services.conectores.descartar?.(id);
      await Promise.all([
        srv.app.services.conectores.chamar(id, "get_tree", {}, { rotina: false, somenteLeitura: true }),
        srv.app.services.conectores.chamar(id, "get_tree", {}, { rotina: true, somenteLeitura: true }),
      ]);
      expect(renovacoes).toBe(1);
      expect(chamadas).toBe(3);
      const publica = await (await srv.chamar("GET", "conectores")).text();
      expect(publica).not.toContain("acesso-falso");
      expect(publica).not.toContain("refresh-falso");
    } finally {
      await srv.fechar();
      await limparPessoaE2E(srv.db, srv.dbDono, srv.pessoa, { agentes: [], conversas: [] });
      await srv.desligar();
      vi.unstubAllGlobals();
    }
  }, 120_000);
});

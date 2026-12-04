import { expect, it } from "vitest";
import { criarOAuthPaper, PAPER_ISSUER, PAPER_MCP } from "../../../src/adapters/integracoes/paper.ts";

it("refresh usa só o emissor oficial, vincula o recurso e preserva refresh quando não gira", async () => {
  const f: typeof fetch = async (url, init) => {
    expect(String(url)).toBe(`${PAPER_ISSUER}/oauth2/token`);
    expect(init?.redirect).toBe("error");
    expect(new URLSearchParams(String(init?.body)).get("resource")).toBe(PAPER_MCP);
    expect(new URLSearchParams(String(init?.body)).get("refresh_token")).toBe("refresh-falso");
    return Response.json({ access_token: "novo-falso", token_type: "Bearer", expires_in: 3600 });
  };
  expect(await criarOAuthPaper(f, () => 1000).renovar({ clientId: "client-falso", accessToken: "velho-falso", refreshToken: "refresh-falso", expiraEm: 0 })).toEqual({ clientId: "client-falso", accessToken: "novo-falso", refreshToken: "refresh-falso", expiraEm: 3_571_000 });
});

it("token recusado ou sem validade não vira credencial e não expõe resposta", async () => {
  for (const r of [Response.json({ erro: "segredo-fornecedor" }, { status: 401 }), Response.json({ access_token: "segredo-fornecedor", token_type: "Bearer" })]) {
    const o = criarOAuthPaper(async () => r);
    await expect(o.trocar("cliente", "code", "https://nod.example/callback", "verificador")).rejects.toThrow("integracao_autenticacao");
  }
});

import { ErroDeDominio } from "../../domain/erro.ts";

/** Conferidos em 2026-12-02: paper.design/docs/mcp e metadados OAuth do recurso e do emissor. */
export const PAPER_MCP = "https://mcp.paper.design";
export const PAPER_ISSUER = "https://login.paper.design";
export const PAPER_COMANDO = "nod:paper";
export type CredencialPaper = { clientId: string; accessToken: string; refreshToken?: string; expiraEm: number };

export function criarOAuthPaper(fetchImpl: typeof fetch = fetch, agora = Date.now) {
  async function pedir(caminho: string, body: string, tipo: string): Promise<Record<string, unknown>> {
    const r = await fetchImpl(`${PAPER_ISSUER}/oauth2/${caminho}`, {
      method: "POST", headers: { "content-type": tipo }, body,
      redirect: "error", signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) throw new ErroDeDominio("integracao_autenticacao");
    const texto = await r.text();
    if (texto.length > 32_768) throw new ErroDeDominio("integracao_autenticacao");
    const o: unknown = JSON.parse(texto);
    if (!o || typeof o !== "object" || Array.isArray(o)) throw new ErroDeDominio("integracao_autenticacao");
    return o as Record<string, unknown>;
  }
  const segredo = (s: unknown): s is string => typeof s === "string" && s.length > 0 && s.length <= 16_384 && !/[\r\n]/.test(s);
  async function token(clientId: string, params: Record<string, string>, anterior?: CredencialPaper): Promise<CredencialPaper> {
    const r = await pedir("token", new URLSearchParams({ ...params, client_id: clientId, resource: PAPER_MCP }).toString(), "application/x-www-form-urlencoded");
    if (!segredo(r.access_token) || (typeof r.token_type !== "string" || r.token_type.toLowerCase() !== "bearer") || typeof r.expires_in !== "number" || !Number.isFinite(r.expires_in) || r.expires_in <= 30) throw new ErroDeDominio("integracao_autenticacao");
    if (r.refresh_token !== undefined && !segredo(r.refresh_token)) throw new ErroDeDominio("integracao_autenticacao");
    const refreshToken = typeof r.refresh_token === "string" ? r.refresh_token : anterior?.refreshToken;
    return { clientId, accessToken: r.access_token, ...(refreshToken ? { refreshToken } : {}), expiraEm: agora() + r.expires_in * 1000 - 30_000 };
  }
  return {
    async registrar(redirectUri: string): Promise<string> {
      const r = await pedir("register", JSON.stringify({ client_name: "Nod", redirect_uris: [redirectUri], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }), "application/json");
      if (!segredo(r.client_id) || r.token_endpoint_auth_method !== "none") throw new ErroDeDominio("integracao_autenticacao");
      return r.client_id;
    },
    trocar(clientId: string, code: string, redirectUri: string, verificador: string) {
      return token(clientId, { grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verificador });
    },
    renovar(c: CredencialPaper) {
      if (!c.refreshToken) throw new ErroDeDominio("integracao_autenticacao");
      return token(c.clientId, { grant_type: "refresh_token", refresh_token: c.refreshToken }, c);
    },
  };
}

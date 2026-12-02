import { afterEach, describe, expect, it, vi } from "vitest";
import { CABECALHO_ABERTURA } from "../../../src/contracts/sessao-abertura.ts";

/**
 * NOD-511 (revisão do PR #430): só a leitura da abertura do app pede a renovação do cookie. A sonda da rede e a
 * conferência quando o canal cai usam `atual`, sem o cabeçalho: podem estar em voo enquanto um login troca o cookie.
 */
type Sessao = { atual(): Promise<unknown>; abertura(): Promise<unknown> };
const { sessao } = await vi.importActual<{ sessao: Sessao }>("../../../web/lib/api.ts");

afterEach(() => { vi.unstubAllGlobals(); });

function fetchQueGuarda(): Headers[] {
  const vistos: Headers[] = [];
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => {
    vistos.push(new Headers(init.headers));
    return Promise.resolve(new Response(JSON.stringify({ tenantId: "t1", pessoaId: "p1" }), { status: 200, headers: { "content-type": "application/json" } }));
  }));
  return vistos;
}

describe("NOD-511: o GET /api/sessao da abertura", () => {
  it("abertura() manda o cabeçalho da abertura", async () => {
    const vistos = fetchQueGuarda();
    expect(await sessao.abertura()).toEqual({ tenantId: "t1", pessoaId: "p1" });
    expect(vistos).toHaveLength(1);
    expect(vistos[0]!.get(CABECALHO_ABERTURA)).toBe("1");
  });

  it("atual() (sonda, conferência do canal) não manda o cabeçalho", async () => {
    const vistos = fetchQueGuarda();
    await sessao.atual();
    expect(vistos).toHaveLength(1);
    expect(vistos[0]!.get(CABECALHO_ABERTURA)).toBeNull();
  });
});

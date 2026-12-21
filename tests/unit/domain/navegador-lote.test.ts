import { describe, expect, it } from "vitest";
import { FERRAMENTAS_NAVEGADOR } from "../../../src/contracts/ferramentas-navegador.ts";
import { LIMITES_DO_LOTE, nivelDaFerramenta, nomesNoSandbox, permitidaNoLote } from "../../../src/domain/navegador-lote.ts";

describe("XUM-73: política de efeitos do lote", () => {
  it("firma os quatro limites de aceite do sandbox", () => {
    expect(LIMITES_DO_LOTE).toMatchObject({
      cpuMs: 2_000,
      prazoMs: 150_000,
      chamadasMax: 60,
      memoriaBytes: 16 * 1024 * 1024,
    });
  });

  it("leitura só lê a página aberta; navegar também muda de página; acoes também mexe no site", () => {
    expect(permitidaNoLote("navegador_texto", "leitura", "codigo")).toEqual({ ok: true });
    expect(permitidaNoLote("navegador_avaliar", "leitura", "codigo")).toEqual({ ok: true });
    expect(permitidaNoLote("navegador_abrir", "leitura", "codigo")).toMatchObject({ ok: false, erro: "fora_dos_efeitos", motivo: expect.stringContaining("navegar") });
    expect(permitidaNoLote("navegador_abrir", "navegar", "codigo")).toEqual({ ok: true });
    expect(permitidaNoLote("navegador_clicar", "navegar", "codigo")).toMatchObject({ ok: false, erro: "fora_dos_efeitos" });
    expect(permitidaNoLote("navegador_clicar", "acoes", "codigo")).toEqual({ ok: true });
  });

  it("toda ferramenta que muda o site exige acoes (o que não está nas listas é ação)", () => {
    for (const f of ["navegador_preencher", "navegador_tecla", "navegador_digitar", "navegador_selecionar", "navegador_marcar", "navegador_arrastar", "navegador_pixel", "navegador_dialogo", "navegador_baixar", "navegador_enviar_arquivo", "navegador_pdf", "navegador_procurar", "navegador_passar_mouse"]) {
      expect(nivelDaFerramenta(f)).toBe("acoes");
    }
  });

  it("o que pede a pessoa ou é lote não roda num lote; o print não roda no código", () => {
    for (const f of ["navegador_rodar_script", "navegador_entrar", "navegador_pedir_ajuda", "navegador_usar", "navegador_buscar", "navegador_combinar", "navegador_tarefa_ensinada"]) {
      expect(permitidaNoLote(f, "acoes", "passos")).toMatchObject({ ok: false, erro: "fora_do_lote" });
    }
    expect(permitidaNoLote("navegador_ver", "leitura", "passos")).toEqual({ ok: true });
    expect(permitidaNoLote("navegador_ver", "acoes", "codigo")).toMatchObject({ ok: false, erro: "fora_do_lote" });
  });

  it("o nav do sandbox tem o nome curto de cada ferramenta de lote, inclusive as acima dos efeitos", () => {
    const nomes = nomesNoSandbox(Object.keys(FERRAMENTAS_NAVEGADOR));
    expect(nomes).toMatchObject({ ler: "navegador_ler", clicar: "navegador_clicar", abrir: "navegador_abrir", avaliar: "navegador_avaliar" });
    expect(nomes).not.toHaveProperty("rodar_script");
    expect(nomes).not.toHaveProperty("entrar");
    expect(nomes).not.toHaveProperty("ver");
  });
});

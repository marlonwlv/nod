import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COPIADO_MS, copiarTexto, mostrarCopia, ROTULO_COPIADO, VIVO, type RelogioDoCopiar } from "../../../web/lib/copiar.ts";
import { botao } from "../../../web/lib/render.ts";

/** NOD-8 (definido em 2026-10-22): todo "Copiar" mostra "✓ Copiado" por 2 s e volta; o botão é aria-live. */
describe("mostrarCopia (NOD-8)", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const relogio = (): RelogioDoCopiar => ({ agendar: (fn, ms) => setTimeout(fn, ms) as unknown as number, cancelar: (id) => clearTimeout(id), timers: new WeakMap() });
  const btn = (texto = "Copiar") => ({ textContent: texto as string | null, dataset: {} as Record<string, string | undefined> });

  it("mostra '✓ Copiado' por 2 s e volta ao rótulo de repouso", () => {
    const el = btn();
    mostrarCopia(el, true, relogio());
    expect(el.textContent).toBe("✓ Copiado");
    expect(ROTULO_COPIADO).toBe("✓ Copiado");
    expect(COPIADO_MS).toBe(2_000);
    vi.advanceTimersByTime(1_999);
    expect(el.textContent).toBe("✓ Copiado");
    vi.advanceTimersByTime(1);
    expect(el.textContent).toBe("Copiar");
  });

  it("a área de transferência recusa: 'Não copiou' e volta", () => {
    const el = btn("Copiar comando");
    mostrarCopia(el, false, relogio());
    expect(el.textContent).toBe("Não copiou");
    vi.advanceTimersByTime(2_000);
    expect(el.textContent).toBe("Copiar comando");
  });

  it("o 2º clique no meio do aviso não vira repouso e reinicia os 2 s", () => {
    const el = btn();
    const r = relogio();
    mostrarCopia(el, true, r);
    vi.advanceTimersByTime(1_500);
    mostrarCopia(el, true, r);
    vi.advanceTimersByTime(1_000);
    expect(el.textContent).toBe("✓ Copiado");
    vi.advanceTimersByTime(1_000);
    expect(el.textContent).toBe("Copiar");
  });

  it("o botão de copiar já nasce como região viva (aria-live='polite')", () => {
    expect(VIVO).toBe('aria-live="polite"');
    expect(botao("copiar-texto", "Copiar", { dados: { texto: "x" }, vivo: true })).toContain(' aria-live="polite"');
    expect(botao("copiar-texto", "Copiar", { dados: { texto: "x" } })).not.toContain("aria-live");
  });

  it("botão só-ícone troca o copiar pelo check, anuncia e volta sem destruir o SVG", () => {
    const classes = new Set<string>();
    const status = { textContent: "" as string | null };
    const atributos = new Map([["aria-label", "Copiar a ação"]]);
    const el = {
      textContent: "ícones",
      dataset: { copiaIcone: "1" } as Record<string, string | undefined>,
      classList: {
        toggle: (nome: string, forcar?: boolean) => { if (forcar) classes.add(nome); else classes.delete(nome); return classes.has(nome); },
        remove: (...nomes: string[]) => nomes.forEach((nome) => classes.delete(nome)),
      },
      querySelector: () => status,
      getAttribute: (nome: string) => atributos.get(nome) ?? null,
      setAttribute: (nome: string, valor: string) => void atributos.set(nome, valor),
    };
    mostrarCopia(el, true, relogio());
    expect(el.textContent).toBe("ícones");
    expect(classes.has("copiado")).toBe(true);
    expect(status.textContent).toBe("Copiado");
    expect(atributos.get("aria-label")).toBe("Copiado");
    vi.advanceTimersByTime(COPIADO_MS);
    expect(classes.has("copiado")).toBe(false);
    expect(status.textContent).toBe("");
    expect(atributos.get("aria-label")).toBe("Copiar a ação");
  });

  it("os botões de copiar do HTML (onboarding, contas, cartão da IA, bloco de código) levam o aria-live", () => {
    const ler = (f: string) => readFileSync(new URL(`../../../web/${f}`, import.meta.url), "utf8");
    // ADR-179 (fase 5): no onboarding o Copiar é o BotaoCopiar do React, que nasce com a região viva.
    expect(ler("react/onboarding/cartao-ia.tsx")).toMatch(/className=\{`\$\{classe\} rx-copiar`\} aria-live="polite"/);
    expect(ler("telas/cartao-ia.ts")).toMatch(/data-act="ia-copiar-codigo"[^>]*\$\{VIVO\}>/);
    // NOD-8 passo 11: o terceiro é o comando do terminal no preparo_falhou.
    expect(ler("telas/contas-lista.ts").match(/data-act="copiar-texto"[^>]*\$\{VIVO\}>/g)).toHaveLength(3);
    expect(ler("lib/texto-formatado.ts")).toMatch(/data-act="copiar-codigo" aria-label="Copiar código"[^>]*\$\{VIVO\}>/);
  });
});

describe("copiarTexto", () => {
  it("QA-244: nenhum Copiar do main.ts chama a Clipboard API direto (só o webhook, que tem plano B próprio)", () => {
    const main = readFileSync(new URL("../../../web/main.ts", import.meta.url), "utf8");
    const diretos = main.split("\n").filter((l) => /navigator\.clipboard\??\.write(Text)?\(/.test(l));
    expect(diretos).toEqual([expect.stringContaining("navigator.clipboard.write([new ClipboardItem"), expect.stringContaining("await navigator.clipboard.writeText(await valor(id))")]);
  });


  const documento = (resultado: boolean) => ({
    createElement: () => ({ value: "", style: { position: "", left: "", opacity: "" }, setAttribute: () => undefined, select: () => undefined, remove: () => undefined }),
    body: { appendChild: () => undefined },
    execCommand: () => resultado,
  });

  it("usa a Clipboard API quando ela funciona", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    await expect(copiarTexto("frase", { clipboard: { writeText }, documento: documento(false) })).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("frase");
  });

  it("usa seleção segura quando a API não existe ou recusa", async () => {
    await expect(copiarTexto("sem api", { clipboard: null, documento: documento(true) })).resolves.toBe(true);
    await expect(copiarTexto("recusado", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("negado")) }, documento: documento(true) })).resolves.toBe(true);
  });

  it("só informa falha quando API e fallback falham", async () => {
    await expect(copiarTexto("x", { clipboard: null, documento: documento(false) })).resolves.toBe(false);
    await expect(copiarTexto("x", { clipboard: null, documento: { ...documento(false), createElement: () => { throw new Error("sem documento"); } } })).resolves.toBe(false);
  });
});

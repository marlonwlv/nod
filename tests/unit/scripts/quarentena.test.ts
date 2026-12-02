import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { arquivosDoPasso } from "../../../scripts/ci/quarentena.ts";
import { arquivosEmQuarentena, modoDaQuarentena, nomeCompleto, papelNaQuarentena } from "../../helpers/quarentena.ts";
import { QUARENTENA, type EmQuarentena } from "../../quarentena.ts";

const raiz = fileURLToPath(new URL("../../..", import.meta.url));
const item: EmQuarentena = { arquivo: "tests/x/a.test.ts", teste: "grupo > instável", issue: "NOD-1", desde: "2026-12-02", motivo: "m" };

describe("quarentena de testes instáveis", () => {
  it("o modo: fora da CI desligada; na CI pula; no passo da quarentena só ela", () => {
    expect(modoDaQuarentena({})).toBe("desligada");
    expect(modoDaQuarentena({ CI: "true" })).toBe("pula");
    expect(modoDaQuarentena({ CI: "true", NOD_QUARENTENA: "so" })).toBe("so");
    expect(modoDaQuarentena({ NOD_QUARENTENA: "so" })).toBe("so");
  });

  it("pula o da lista nos passos obrigatórios (com a issue na nota) e só roda ele no passo da quarentena", () => {
    expect(papelNaQuarentena([item], "pula", item.arquivo, item.teste)).toEqual({ pular: true, nota: "quarentena NOD-1" });
    expect(papelNaQuarentena([item], "pula", item.arquivo, "grupo > estável")).toEqual({ pular: false });
    // o mesmo nome noutro arquivo não está em quarentena
    expect(papelNaQuarentena([item], "pula", "tests/x/b.test.ts", item.teste)).toEqual({ pular: false });
    expect(papelNaQuarentena([item], "so", item.arquivo, item.teste)).toEqual({ pular: false });
    expect(papelNaQuarentena([item], "so", item.arquivo, "grupo > estável").pular).toBe(true);
    expect(papelNaQuarentena([item], "desligada", item.arquivo, item.teste)).toEqual({ pular: false });
  });

  it("o nome completo junta os describe e o it com ' > ', como o vitest mostra", () => {
    expect(nomeCompleto({ name: "t", suite: { name: "sub", suite: { name: "grupo" } } })).toBe("grupo > sub > t");
    expect(nomeCompleto({ name: "topo" })).toBe("topo");
  });

  it("cada entrada aponta um teste que existe, tem issue NOD e motivo, sem repetir", () => {
    expect(new Set(QUARENTENA.map((q) => `${q.arquivo}\n${q.teste}`)).size).toBe(QUARENTENA.length);
    for (const q of QUARENTENA) {
      expect(existsSync(`${raiz}/${q.arquivo}`), q.arquivo).toBe(true);
      // O título do it está no arquivo (o teste não foi renomeado sem atualizar a lista) e os describe também.
      const fonte = readFileSync(`${raiz}/${q.arquivo}`, "utf8");
      for (const parte of q.teste.split(" > ")) expect(fonte, parte).toContain(parte);
      // Só pastas que têm o passo "Quarentena (não bloqueia)" na CI: noutra (conformidade, .tsx) o teste seria pulado e
      // nunca rodaria.
      expect(q.arquivo, q.arquivo).toMatch(/^tests\/(unit|integration|concurrency|windows)\/.+\.test\.ts$/);
      expect(q.issue).toMatch(/^NOD-\d+$/);
      expect(q.desde).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(q.motivo.length).toBeGreaterThan(20);
    }
  });

  it("os arquivos do passo saem por pasta e pelo filtro de navegador, sem repetir", () => {
    const lista: EmQuarentena[] = [item, { ...item, teste: "outro" }, { ...item, arquivo: "tests/concurrency/z-chrome.test.ts" }, { ...item, arquivo: "tests/concurrency/y.test.ts" }];
    expect(arquivosEmQuarentena(lista, "tests/x")).toEqual(["tests/x/a.test.ts"]);
    expect(arquivosEmQuarentena(lista, "tests/concurrency", (a) => a.endsWith("-chrome.test.ts"))).toEqual(["tests/concurrency/z-chrome.test.ts"]);
    expect(arquivosEmQuarentena(lista, "tests/vazio")).toEqual([]);
    expect(arquivosDoPasso("tests/windows")).toEqual(["tests/windows/atualizacao-windows.test.ts"]);
    expect(arquivosDoPasso("tests/concurrency", "navegador")).toEqual(["tests/concurrency/rotina-no-chat-chrome.test.ts"]);
    expect(arquivosDoPasso("tests/concurrency", "sem-navegador")).toEqual([]);
    expect(() => arquivosDoPasso("tests/concurrency", "outro")).toThrow(/filtro inválido/);
  });

  it("a CI roda a quarentena num passo que não bloqueia, em cada job com teste em quarentena", () => {
    const ci = readFileSync(`${raiz}/.github/workflows/ci.yml`, "utf8");
    const passos = [...ci.matchAll(/- name: Quarentena \(não bloqueia\)\n((?: {8}.*\n)+)/g)].map((m) => m[1]!);
    expect(passos.length).toBeGreaterThanOrEqual(3);
    for (const p of passos) {
      expect(p).toContain("continue-on-error: true");
      expect(p).toContain("NOD_QUARENTENA: so");
      expect(p).toContain("scripts/ci/quarentena.ts");
    }
    expect(passos.some((p) => p.includes("tests/windows"))).toBe(true);
    expect(passos.some((p) => p.includes("tests/concurrency navegador"))).toBe(true);
  });
});

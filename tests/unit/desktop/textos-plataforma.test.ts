import { describe, expect, it } from "vitest";
import { avisoDeChaveiro, SEM_CHAVEIRO_NO_LINUX, textoDaPlataforma } from "../../../desktop/textos-plataforma.ts";

/** App do Linux (2026-12-12): os textos do processo principal do Mac, fora do macOS, falam em computador. */
describe("textoDaPlataforma", () => {
  it("no Mac o texto não muda", () => {
    const t = "Não consegui ler a conexão guardada neste Mac (Keychain). Entre de novo.";
    expect(textoDaPlataforma(t, "darwin")).toBe(t);
  });

  it("no Linux, Mac vira computador e o Keychain vira o chaveiro do sistema", () => {
    expect(textoDaPlataforma("Não consegui ler a conexão guardada neste Mac (Keychain). Entre de novo.", "linux"))
      .toBe("Não consegui ler a conexão guardada neste computador (chaveiro do sistema). Entre de novo.");
    expect(textoDaPlataforma("Este Mac saiu da sua conta.", "linux")).toBe("Este computador saiu da sua conta.");
    expect(textoDaPlataforma("Avisos no Mac", "linux")).toBe("Avisos no computador");
  });

  it("não mexe em palavras que só começam com Mac", () => {
    expect(textoDaPlataforma("este MacBook e o macOS", "linux")).toBe("este MacBook e o macOS");
  });
});

describe("avisoDeChaveiro", () => {
  it("só no Linux sem cifra disponível (sem GNOME Keyring nem KWallet)", () => {
    expect(avisoDeChaveiro("linux", false)).toBe(SEM_CHAVEIRO_NO_LINUX);
    expect(avisoDeChaveiro("linux", true)).toBeNull();
    expect(avisoDeChaveiro("darwin", false)).toBeNull();
    expect(avisoDeChaveiro("win32", false)).toBeNull();
    expect(SEM_CHAVEIRO_NO_LINUX).toContain("gnome-keyring");
  });
});

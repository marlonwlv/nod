import { describe, expect, it } from "vitest";
import { nomeDoApp } from "../../../web/telas/app-acesso.ts";

/** NOD-505: o card de Conectar de uma conta a mais que ainda não existe diz "Notion (pessoal)", não o slug cru. */
describe("nome do app no card de uma conta a mais", () => {
  const ctx = { marketplace: [{ slug: "notion", nome: "Notion" }], conectores: [{ slug: "gmail--trabalho", nome: "Gmail (Trabalho)" }] } as unknown as Parameters<typeof nomeDoApp>[0];
  it("conta nova: o nome do app com o nome da conta", () => expect(nomeDoApp(ctx, "notion--pessoal")).toBe("Notion (pessoal)"));
  it("conta já conectada: o nome dela", () => expect(nomeDoApp(ctx, "gmail--trabalho")).toBe("Gmail (Trabalho)"));
  it("app desconhecido: o slug, como antes", () => expect(nomeDoApp(ctx, "xyz--a")).toBe("xyz--a"));
});

import { expect, it } from "vitest";
import { catalogoDoPiso, mesclarCatalogo } from "../../../src/domain/catalogo-marketplace.ts";

it("Paper remoto aparece sem depender do Composio, inclusive no piso offline", () => {
  for (const apps of [catalogoDoPiso(), mesclarCatalogo([])]) {
    expect(apps.find((a) => a.slug === "paper")).toMatchObject({ nome: "Paper", categoria: "Design e mídia" });
  }
});

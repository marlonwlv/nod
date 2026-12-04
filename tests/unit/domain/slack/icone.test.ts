import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { CORES_AGENTE, FORMAS_AGENTE } from "../../../../src/contracts/agente.ts";
import { FORMAS_DO_ICONE } from "../../../../src/domain/slack/formas-do-icone.ts";
import { COR_DO_AGENTE, fundoDoIcone, LADO_PADRAO_ICONE, pixelsDoIcone } from "../../../../src/domain/slack/icone.ts";
import { aparenciaNoSlack, manifestoComAparencia, montarManifesto } from "../../../../src/domain/slack/manifesto.ts";
import { codificarPng } from "../../../../src/services/png.ts";
import { formasDoMotor } from "../../../../scripts/slack/formas-do-motor.ts";

/** ADA-341: o ícone do app do Slack sai do personagem do bot (forma e cor) e a descrição sai do título e da descrição. */
const hex = (px: Uint8Array, lado: number, x: number, y: number) => {
  const i = (y * lado + x) * 4;
  return `#${[px[i], px[i + 1], px[i + 2]].map((c) => c!.toString(16).padStart(2, "0")).join("")}`;
};

describe("ADA-341 · ícone do app do Slack", () => {
  it("o arquivo gerado é o repouso de agora do motor do personagem (rode scripts/slack/gerar-formas-do-icone.ts)", () => {
    expect(FORMAS_DO_ICONE).toEqual(formasDoMotor());
  });

  it("quadrado de 512 px, opaco: fundo chapado nos cantos e a cor do agente no corpo, sem gradiente", () => {
    for (const forma of FORMAS_AGENTE) {
      const px = pixelsDoIcone({ forma, cor: "c-blue" });
      expect(px.length).toBe(LADO_PADRAO_ICONE * LADO_PADRAO_ICONE * 4);
      expect(hex(px, 512, 2, 2)).toBe(fundoDoIcone("c-blue"));
      expect(hex(px, 512, 509, 509)).toBe(fundoDoIcone("c-blue"));
      // Abaixo do centro (os olhos ficam acima): o corpo de qualquer forma passa por ali.
      expect(hex(px, 512, 256, 330), forma).toBe(COR_DO_AGENTE["c-blue"]);
      for (let i = 3; i < px.length; i += 4) if (px[i] !== 255) throw new Error("pixel transparente");
      // Só o fundo, a cor do agente e a borda antisserrilhada entre eles: nenhuma terceira cor.
      const cores = new Set<string>();
      for (let y = 0; y < 512; y += 7) for (let x = 0; x < 512; x += 7) cores.add(hex(px, 512, x, y));
      expect(cores.has(fundoDoIcone("c-blue")) && cores.has(COR_DO_AGENTE["c-blue"])).toBe(true);
    }
  });

  it("os olhos são vazados (mostram o fundo) e cada cor do agente pinta o corpo", () => {
    const px = pixelsDoIcone({ forma: "shape-circle", cor: "c-red" });
    const olho = FORMAS_DO_ICONE["shape-circle"].olhos[0]!.matriz;
    const escala = (512 * 0.66) / 200;
    expect(hex(px, 512, Math.round(256 + olho[4] * escala), Math.round(256 + olho[5] * escala))).toBe(fundoDoIcone("c-red"));
    for (const cor of CORES_AGENTE) expect(hex(pixelsDoIcone({ forma: "shape-square", cor }), 512, 256, 330)).toBe(COR_DO_AGENTE[cor]);
  });

  it("o bot creme vai no grafite (no fundo claro ele sumiria)", () => {
    expect(fundoDoIcone("c-cream")).toBe("#1c1c1c");
    expect(hex(pixelsDoIcone({ forma: "shape-cloud", cor: "c-cream" }), 512, 2, 2)).toBe("#1c1c1c");
  });

  it("fora de 512..2000 px recusa (o Slack devolveria invalid_icon_size)", () => {
    expect(() => pixelsDoIcone({ forma: "shape-square", cor: "c-red" }, 511)).toThrow(RangeError);
    expect(() => pixelsDoIcone({ forma: "shape-square", cor: "c-red" }, 2001)).toThrow(RangeError);
    expect(pixelsDoIcone({ forma: "shape-square", cor: "c-red" }, 600).length).toBe(600 * 600 * 4);
  });

  it("o PNG tem assinatura, IHDR 512x512 RGBA 8 bits e as linhas de volta ao inflar", () => {
    const px = pixelsDoIcone({ forma: "shape-heart", cor: "c-amber" });
    const png = Buffer.from(codificarPng(px, 512, 512));
    expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(png.toString("ascii", 12, 16)).toBe("IHDR");
    expect([png.readUInt32BE(16), png.readUInt32BE(20), png[24], png[25]]).toEqual([512, 512, 8, 6]);
    const idat = png.indexOf("IDAT");
    const cru = inflateSync(png.subarray(idat + 4, idat + 4 + png.readUInt32BE(idat - 4)));
    expect(cru.length).toBe((512 * 4 + 1) * 512);
    expect(cru.subarray(1, 1 + 512 * 4)).toEqual(Buffer.from(px.subarray(0, 512 * 4)));
    expect(png.length).toBeLessThan(200_000);
  });
});

describe("ADA-341 · descrição do app no Slack", () => {
  const descricao = "Sou a PM do projeto Nod do Marlon. Transformo ideias e pedidos em issues claras: título objetivo, contexto, critérios de aceite e prioridade. Respondo sempre em português do Brasil, de forma curta e direta.";

  it("curta = título; frase do agente = a descrição (frases inteiras até 300); longa só com 175 ou mais", () => {
    const a = aparenciaNoSlack({ nome: "Ada", titulo: "Product Builder", descricao });
    expect(a.descricao).toBe("Product Builder");
    expect(a.frase).toBe(descricao);
    expect(a.longa).toBe(descricao);
    const curta = aparenciaNoSlack({ nome: "Ada", titulo: "PM", descricao: "Cuida do produto." });
    expect(curta).toEqual({ nome: "Ada", descricao: "PM", frase: "Cuida do produto.", longa: null });
    const longa = aparenciaNoSlack({ nome: "Ada", titulo: "PM", descricao: `${descricao} ${descricao}` });
    expect(longa.frase.length).toBeLessThanOrEqual(300);
    expect(longa.frase).toMatch(/\.$/);
    expect(longa.frase.startsWith("Sou a PM do projeto Nod do Marlon.")).toBe(true);
  });

  it("sem descrição a frase vem do título; sem nada, o padrão de antes", () => {
    expect(aparenciaNoSlack({ nome: "Ada", titulo: "PM", descricao: "" }).frase).toBe("Ada, PM.");
    expect(aparenciaNoSlack({ nome: "Ada", titulo: "", descricao: "" })).toEqual({ nome: "Ada", descricao: "Ada, um bot do nod.", frase: "Ada, um bot do nod.", longa: null });
  });

  it("título comprido corta em 140 sem partir palavra", () => {
    const a = aparenciaNoSlack({ nome: "Ada", titulo: "palavra ".repeat(40), descricao: "" });
    expect(a.descricao.length).toBeLessThanOrEqual(140);
    expect(a.descricao).toMatch(/palavra…$/);
  });

  it("o manifesto novo leva título, frase e longa", () => {
    const m = montarManifesto({ nome: "Ada", titulo: "Product Builder", descricao, urlEventos: "https://n/e", urlRetornoOAuth: "https://n/r" }) as { display_information: Record<string, string>; features: { assistant_view: { assistant_description: string } } };
    expect(m.display_information.description).toBe("Product Builder");
    expect(m.display_information.long_description).toBe(descricao);
    expect(m.features.assistant_view.assistant_description).toBe(descricao);
  });

  it("o manifesto de um app que existe troca só nome, textos e frase; o resto fica", () => {
    const antigo = {
      display_information: { name: "Ada", description: "PM", long_description: "x".repeat(200), background_color: "#123456" },
      features: { bot_user: { display_name: "Ada", always_online: true }, assistant_view: { assistant_description: "PM", suggested_prompts: [{ title: "t", message: "m" }] } },
      oauth_config: { redirect_urls: ["r"], scopes: { bot: ["chat:write"] } },
      settings: { event_subscriptions: { request_url: "https://nod/api/slack/eventos/sk_x", bot_events: ["app_mention"] } },
    };
    const m = manifestoComAparencia(antigo, aparenciaNoSlack({ nome: "Ada Lovelace", titulo: "Product Builder", descricao: "Cuida do produto." })) as typeof antigo;
    expect(m.display_information).toEqual({ name: "Ada Lovelace", description: "Product Builder", background_color: "#123456" });
    expect(m.features.bot_user).toEqual({ display_name: "Ada Lovelace", always_online: true });
    expect(m.features.assistant_view).toEqual({ assistant_description: "Cuida do produto.", suggested_prompts: [{ title: "t", message: "m" }] });
    expect(m.settings).toEqual(antigo.settings);
    expect(m.oauth_config).toEqual(antigo.oauth_config);
    // Sem painel de agente (app de antes da ADA-338), não liga: isso pede reinstalação.
    const semPainel = manifestoComAparencia({ display_information: { name: "A" }, features: {} }, aparenciaNoSlack({ nome: "A", titulo: "T" })) as { features: Record<string, unknown> };
    expect(semPainel.features.assistant_view).toBeUndefined();
  });
});

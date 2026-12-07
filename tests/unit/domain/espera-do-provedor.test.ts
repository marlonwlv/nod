import { describe, expect, it } from "vitest";
import type { CotaDaIa } from "../../../src/contracts/cota.ts";
import { destaVezNa, esperaDoProvedor, fraseDestaVez, fraseNoAutomatico, outroProvedorLivre, relogioDoBot, voltaDaCota } from "../../../src/domain/espera-do-provedor.ts";

/** XUM-79 (07/12): o aviso da cota sai de quem de fato espera — a task do bot fixo e o avatar dele. */
const VOLTA = Date.UTC(2026, 11, 7, 22, 21);
const chatGptNoLimite: CotaDaIa[] = [{ ia: "codex-cli", situacao: "limite", voltaEm: VOLTA }];
const FIXO_CHATGPT = { harness: "codex-cli", modelo: "auto" };
const AUTO = { harness: "auto", modelo: "auto" };
const AS_DUAS = ["claude-cli", "codex-cli"];

describe("esperaDoProvedor (a linha da task)", () => {
  it("bot fixo no ChatGPT esperando: o provedor, a hora, seguir com o Claude e pôr no Automático", () => {
    expect(esperaDoProvedor({ pendente: null, bot: FIXO_CHATGPT, cota: chatGptNoLimite, conectadas: AS_DUAS })).toEqual({
      ia: "codex-cli", nome: "ChatGPT", voltaEm: VOLTA, seguirCom: { ia: "claude-cli", nome: "Claude" }, automatico: true,
    });
  });

  it("sem outro provedor livre, sem \"Seguir com\"; o Automático continua oferecido", () => {
    const todos: CotaDaIa[] = [...chatGptNoLimite, { ia: "claude-cli", situacao: "limite", voltaEm: VOLTA + 1 }];
    expect(esperaDoProvedor({ pendente: null, bot: FIXO_CHATGPT, cota: todos, conectadas: AS_DUAS })).toMatchObject({ seguirCom: null, automatico: true });
    expect(esperaDoProvedor({ pendente: null, bot: FIXO_CHATGPT, cota: chatGptNoLimite, conectadas: ["codex-cli"] })?.seguirCom).toBeNull();
  });

  it("o turno pendente fixo manda (a cota fixou a task no ChatGPT); com o bot no Automático, sem \"Pôr no Automático\"", () => {
    expect(esperaDoProvedor({ pendente: FIXO_CHATGPT, bot: AUTO, cota: chatGptNoLimite, conectadas: AS_DUAS })).toMatchObject({ ia: "codex-cli", automatico: false });
  });

  it("bot no Automático não espera um provedor; nem o provedor que não segura", () => {
    expect(esperaDoProvedor({ pendente: null, bot: AUTO, cota: chatGptNoLimite, conectadas: AS_DUAS })).toBeNull();
    expect(esperaDoProvedor({ pendente: null, bot: { harness: "claude-cli", modelo: "auto" }, cota: chatGptNoLimite, conectadas: AS_DUAS })).toBeNull();
    expect(esperaDoProvedor({ pendente: null, bot: null, cota: chatGptNoLimite, conectadas: AS_DUAS })).toBeNull();
  });

  it("outroProvedorLivre: o primeiro conectado que não segura, nunca o próprio nem o da reserva", () => {
    expect(outroProvedorLivre(chatGptNoLimite, "codex-cli", AS_DUAS)).toBe("claude-cli");
    expect(outroProvedorLivre([...chatGptNoLimite, { ia: "claude-cli", situacao: "reserva", voltaEm: VOLTA }], "codex-cli", AS_DUAS)).toBeNull();
  });
});

describe("relogioDoBot (o avatar)", () => {
  it("só no bot em \"Uma IA só\" com o provedor todo no limite", () => {
    expect(relogioDoBot(FIXO_CHATGPT, chatGptNoLimite, AS_DUAS)).toEqual({ ia: "codex-cli", nome: "ChatGPT", voltaEm: VOLTA, seguirCom: { ia: "claude-cli", nome: "Claude" } });
    expect(relogioDoBot(FIXO_CHATGPT, chatGptNoLimite, ["codex-cli"])?.seguirCom).toBeNull();
    expect(relogioDoBot(AUTO, chatGptNoLimite)).toBeNull();
    expect(relogioDoBot({ harness: null, modelo: "auto" }, chatGptNoLimite)).toBeNull();
    expect(relogioDoBot({ harness: "claude-cli", modelo: "auto" }, chatGptNoLimite)).toBeNull();
  });

  it("a reserva de 1% não põe o relógio (a conversa ainda segue)", () => {
    expect(relogioDoBot(FIXO_CHATGPT, [{ ia: "codex-cli", situacao: "reserva", voltaEm: VOLTA }])).toBeNull();
  });
});

describe("voltaDaCota (caso 5: todas no limite)", () => {
  const todas: CotaDaIa[] = [...chatGptNoLimite, { ia: "claude-cli", situacao: "limite", voltaEm: VOLTA - 60_000 }];
  it("a fixa volta com a IA dela; o Automático com a primeira conectada que renovar", () => {
    expect(voltaDaCota({ pendente: null, bot: FIXO_CHATGPT, cota: todas, conectadas: AS_DUAS })).toBe(VOLTA);
    expect(voltaDaCota({ pendente: null, bot: AUTO, cota: todas, conectadas: AS_DUAS })).toBe(VOLTA - 60_000);
    expect(voltaDaCota({ pendente: null, bot: AUTO, cota: todas, conectadas: ["codex-cli"] })).toBe(VOLTA);
    expect(voltaDaCota({ pendente: null, bot: { harness: "gemini-cli", modelo: "auto" }, cota: todas, conectadas: AS_DUAS })).toBeNull();
  });
});

describe("XUM-79 v2 (telas 6, 6b e 7)", () => {
  it("destaVezNa: a tarefa do bot fixo no ChatGPT no limite que roda (ou vai rodar) no Claude", () => {
    const claude = { harness: "claude-cli", modelo: "auto" };
    expect(destaVezNa({ bot: FIXO_CHATGPT, pendente: claude, sessaoHarness: null, vivo: false, cota: chatGptNoLimite })).toEqual({ ia: "claude-cli", nome: "Claude" });
    expect(destaVezNa({ bot: FIXO_CHATGPT, pendente: null, sessaoHarness: "claude-cli", vivo: true, cota: chatGptNoLimite })).toEqual({ ia: "claude-cli", nome: "Claude" });
    // Na IA do bot, sem turno vivo, bot no Automático ou o ChatGPT de volta: nada.
    expect(destaVezNa({ bot: FIXO_CHATGPT, pendente: FIXO_CHATGPT, sessaoHarness: "claude-cli", vivo: false, cota: chatGptNoLimite })).toBeNull();
    expect(destaVezNa({ bot: FIXO_CHATGPT, pendente: null, sessaoHarness: "claude-cli", vivo: false, cota: chatGptNoLimite })).toBeNull();
    expect(destaVezNa({ bot: AUTO, pendente: claude, sessaoHarness: null, vivo: false, cota: chatGptNoLimite })).toBeNull();
    expect(destaVezNa({ bot: FIXO_CHATGPT, pendente: claude, sessaoHarness: null, vivo: false, cota: [] })).toBeNull();
  });

  it("as frases das notas, como no desenho", () => {
    expect(fraseDestaVez({ de: "ChatGPT", para: "Claude", ate: "até 19:21" })).toBe("ChatGPT no limite até 19:21 → seguindo no Claude só nesta tarefa · as próximas voltam ao ChatGPT");
    expect(fraseNoAutomatico({ bot: "Dante", para: "Claude" })).toBe("Dante agora no Automático → seguindo no Claude · usa a IA que tiver saldo");
  });
});

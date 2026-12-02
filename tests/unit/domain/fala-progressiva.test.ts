import { eventosDaLinhaStreamJson } from "../../../src/domain/stream-json.ts";
import { interpretarLinhaAppServer } from "../../../src/domain/codex-app-server.ts";
import { expect, it } from "vitest";
import { criarFalaPorBloco } from "../../../src/domain/fala-por-bloco.ts";
import { criarFalaDoMeio } from "../../../src/domain/mensagem-no-meio.ts";

it("publica cada comunicação fechada antes de qualquer próximo evento", () => {
  const meio = criarFalaDoMeio();
  const fala = criarFalaPorBloco(meio);
  const primeira = { tipo: "texto_bloco", texto: "Encontrei duas opções." } as const;
  expect(fala.avaliar(primeira)).toBe(primeira.texto);
  expect(meio.falados.has(primeira)).toBe(true);
  expect(fala.avaliar({ tipo: "fase", fase: "pensando" })).toBeNull();
  const segunda = { tipo: "texto_bloco", texto: "A segunda tem entrega amanhã." } as const;
  expect(fala.avaliar(segunda)).toBe(segunda.texto);
  expect(fala.avaliar(segunda)).toBeNull();
});

it("só o texto público do Claude vira fala; pensamento e subagentes não entram", () => {
  const meio = criarFalaDoMeio();
  const publicar = criarFalaPorBloco(meio);
  const mensagem = { type: "assistant", message: { content: [{ type: "thinking", thinking: "Raciocínio privado" }, { type: "text", text: "Opção encontrada." }] } };
  const falas = eventosDaLinhaStreamJson(JSON.stringify(mensagem)).map((e) => publicar.avaliar(e)).filter(Boolean);
  expect(falas).toEqual(["Opção encontrada."]);
  expect(eventosDaLinhaStreamJson(JSON.stringify({ ...mensagem, parent_tool_use_id: "sub" })).map((e) => publicar.avaliar(e)).filter(Boolean)).toEqual([]);
});

it("raciocínio do GPT não é convertido em texto público", () => {
  const ev = interpretarLinhaAppServer(JSON.stringify({ method: "item/completed", params: { threadId: "t", turnId: "v", item: { id: "r", type: "reasoning", text: "Raciocínio privado", summary: ["Resumo privado"] } } }));
  expect(ev).toMatchObject({ tipo: "item", texto: null });
});

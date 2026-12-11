import { describe, expect, it } from "vitest";
import { aplicarNoDaemon, dimensoesDoQuadro, lerPerfilDaFonte, PERFIL_DO_AMBIENTE, pararDaemon, prepararDaemon } from "../../../src/adapters/navegador/qualidade-stream.ts";

/** XUM-71: o daemon falso responde a cada comando como o teste mandar (true = `success`). */
function daemon(respostas: Record<string, boolean[]> = {}) {
  const comandos: Record<string, unknown>[] = [];
  const noStream: Record<string, unknown>[] = [];
  return {
    comandos,
    noStream,
    relay: async (c: Readonly<Record<string, unknown>>) => { comandos.push({ ...c }); const fila = respostas[String(c.action)]; return fila?.length ? fila.shift()! : true; },
    stream: { enviar: (m: Readonly<Record<string, unknown>>) => { noStream.push({ ...m }); } },
  };
}

const LEVE = { jpeg: 45, maxWidth: 768, maxHeight: 432, fps: 3 };

describe("XUM-71: perfil da imagem no daemon do agent-browser", () => {
  it("preparar = screencast explícito no perfil do ambiente; parar = stop; falha do relay não estoura", async () => {
    const d = daemon();
    expect(await prepararDaemon(d.relay)).toBe(true);
    await pararDaemon(d.relay);
    expect(d.comandos).toEqual([{ action: "screencast_start", format: "jpeg", quality: 95, maxWidth: 1440, maxHeight: 2400 }, { action: "screencast_stop" }]);
    const quebrado = async () => { throw new Error("ECONNREFUSED"); };
    expect(await prepararDaemon(quebrado)).toBe(false);
    await expect(pararDaemon(quebrado)).resolves.toBeUndefined();
  });

  it("troca JPEG e tamanho com stop e depois start; o fps vai ao stream por `config`", async () => {
    const d = daemon();
    expect(await aplicarNoDaemon(d.relay, d.stream, PERFIL_DO_AMBIENTE, LEVE)).toBe(true);
    expect(d.comandos).toEqual([{ action: "screencast_stop" }, { action: "screencast_start", format: "jpeg", quality: 45, maxWidth: 768, maxHeight: 432 }]);
    expect(d.noStream).toEqual([{ type: "config", maxFps: 3 }]);
  });

  it("só o fps mudou: só o `config`, sem stop/start (não perde quadro)", async () => {
    const d = daemon();
    expect(await aplicarNoDaemon(d.relay, d.stream, LEVE, { ...LEVE, fps: 6 })).toBe(true);
    expect(d.comandos).toEqual([]);
    expect(d.noStream).toEqual([{ type: "config", maxFps: 6 }]);
  });

  it("stop recusado (daemon sem preparo, o screencast é do stream): não tenta o start e diz que não trocou", async () => {
    const d = daemon({ screencast_stop: [false] });
    expect(await aplicarNoDaemon(d.relay, d.stream, PERFIL_DO_AMBIENTE, LEVE)).toBe(false);
    expect(d.comandos).toEqual([{ action: "screencast_stop" }]);
  });

  it("start recusado depois do stop: volta ao perfil do ambiente para a vista não apagar", async () => {
    const d = daemon({ screencast_start: [false, true] });
    expect(await aplicarNoDaemon(d.relay, d.stream, PERFIL_DO_AMBIENTE, LEVE)).toBe(false);
    expect(d.comandos.at(-1)).toEqual({ action: "screencast_start", format: "jpeg", quality: 95, maxWidth: 1440, maxHeight: 2400 });
  });

  it("o perfil que chega à máquina só passa com números no intervalo; nada além dos quatro campos sai", () => {
    expect(lerPerfilDaFonte(LEVE)).toEqual(LEVE);
    expect(lerPerfilDaFonte({ ...LEVE, action: "eval", script: "x" })).toEqual(LEVE);
    for (const ruim of [null, [], "x", { ...LEVE, jpeg: 5 }, { ...LEVE, jpeg: 101 }, { ...LEVE, fps: 0 }, { ...LEVE, fps: 31 }, { ...LEVE, maxWidth: 10 }, { ...LEVE, maxHeight: 9000 }, { ...LEVE, jpeg: 45.5 }, { ...LEVE, fps: "3" }]) {
      expect(lerPerfilDaFonte(ruim)).toBeNull();
    }
  });

  it("o tamanho do JPEG do quadro sai do começo do base64", () => {
    const b64 = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xb0, 0x03, 0x00, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]).toString("base64");
    expect(dimensoesDoQuadro(b64)).toEqual({ w: 768, h: 432 });
    expect(dimensoesDoQuadro("nao-e-jpeg")).toBeNull();
  });
});

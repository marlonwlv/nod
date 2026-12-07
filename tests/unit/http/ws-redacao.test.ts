import { describe, expect, it } from "vitest";
import type { WebSocket } from "ws";
import { canalDeSocket, canalRedigido } from "../../../src/adapters/voz/ws.ts";

function socketFalso(enviadas: string[]): WebSocket {
  return { OPEN: 1, CONNECTING: 0, readyState: 1, bufferedAmount: 0, send: (v: string) => enviadas.push(v), on: () => undefined, close: () => undefined } as unknown as WebSocket;
}

describe("redação na borda WebSocket (XUM-55)", () => {
  it("a vista ao vivo do navegador não leva userinfo, código OAuth, header, cookie nem JWT crus", () => {
    const enviadas: string[] = [];
    const canal = canalRedigido(canalDeSocket(socketFalso(enviadas)));
    const jwt = `eyJ${"a".repeat(10)}.${"b".repeat(10)}.${"c".repeat(10)}`;
    canal.enviarJson({
      t: "vista",
      vista: { abas: [{ url: "https://u:p@exemplo.test/cb?code=abc123&q=gatos#access_token=tok999", titulo: "Login" }] },
      headers: { authorization: "Bearer abcdefghijklmnop", cookie: "sid=curto" },
      jwt,
    });
    canal.enviarJson({ t: "quadro", seq: 1, jpeg: "/9j/AAAA", w: 1, h: 1 });
    expect(enviadas).toHaveLength(2);
    for (const proibido of ["abc123", "tok999", "u:p@", "sid=curto", jwt]) expect(enviadas[0]).not.toContain(proibido);
    expect(JSON.parse(enviadas[0]!).vista.abas[0].url).toContain("q=gatos");
    expect(JSON.parse(enviadas[1]!)).toEqual({ t: "quadro", seq: 1, jpeg: "/9j/AAAA", w: 1, h: 1 });
  });

  it("voz, ditado, cérebro e máquina seguem sem reescrita (o texto é o dado de trabalho)", () => {
    const enviadas: string[] = [];
    const msg = { t: "final", texto: "abre https://exemplo.test/cb?code=abc123 e token=abcdefghijk" };
    canalDeSocket(socketFalso(enviadas)).enviarJson(msg);
    expect(JSON.parse(enviadas[0]!)).toEqual(msg);
  });
});

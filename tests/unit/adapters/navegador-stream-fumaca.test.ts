import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { criarMotorAgentBrowser } from "../../../src/adapters/navegador/motor-agent-browser.ts";
import { conectarStreamGlobal, lerQuadroDoStream, type StreamDoNavegador } from "../../../src/adapters/navegador/stream-local.ts";

// Chrome real, perfil descartável, página local sem login nem rede. Roda explicitamente na bancada.
it.skipIf(process.env.NOD_NAVEGADOR_FUMACA !== "1")("XUM-29: stream iniciado depois do resize mantém geometria e clique reais", async () => {
  const dados = await mkdtemp(join(tmpdir(), "x29-"));
  const motor = criarMotorAgentBrowser({ dados, dirSocket: join(dados, "s"), segredo: Buffer.alloc(32, 7), chrome: process.env.NOD_NAVEGADOR_CHROME });
  const sessao = { agenteId: "xum29-stream" };
  let stream: StreamDoNavegador | null = null;
  try {
    await motor.abrir(sessao, "about:blank");
    await motor.tamanho(sessao, 1280, 1500);
    await motor.avaliar(sessao, `document.body.innerHTML='<button style="position:absolute;left:500px;top:500px;width:200px;height:200px">Renovar QR</button>'; document.querySelector('button').onclick=()=>document.querySelector('button').textContent='Renovado'; 'ok'`);
    const porta = await motor.portaDoStream(sessao);
    expect(porta).not.toBeNull();
    stream = await conectarStreamGlobal(porta!);
    let quadro: { jpeg: string; w: number; h: number } | null = null;
    stream.aoMensagem((texto) => { const m = JSON.parse(texto) as Record<string, unknown>; if (m.type === "frame") quadro = lerQuadroDoStream(m); });
    await expect.poll(() => quadro, { timeout: 10_000 }).not.toBeNull();
    expect(quadro).toMatchObject({ w: 1280, h: 1500 });
    for (const eventType of ["mousePressed", "mouseReleased"]) stream.enviar({ type: "input_mouse", eventType, x: 600, y: 600, button: "left", clickCount: 1, deltaX: 0, deltaY: 0, modifiers: 0 });
    await expect.poll(() => motor.avaliar(sessao, "document.querySelector('button').textContent"), { timeout: 5_000 }).toBe("Renovado");
  } finally {
    stream?.fechar();
    await motor.fechar(sessao);
    await rm(dados, { recursive: true, force: true });
  }
}, 60_000);

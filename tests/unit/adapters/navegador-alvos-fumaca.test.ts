import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { jsAlvoNoPonto, jsAlvosDaBusca, jsAlvosDoSeletor, lerAlvos } from "../../../src/adapters/navegador/alvo-na-pagina.ts";
import { criarMotorAgentBrowser, type MotorNavegador } from "../../../src/adapters/navegador/motor-agent-browser.ts";
import { alvoMaisGrave, classificarAlvo } from "../../../src/domain/navegador-aprovacao.ts";

/**
 * XUM-57: o JS de alvos (seletor, busca, pixel) num Chrome de verdade, pelo `avaliar` do motor, sobre uma página local
 * com as armadilhas do benchmark: input de envio sem texto, vários botões no mesmo seletor, quadro do mesmo site e de
 * outro site sob o pixel. Pulado sem NOD_NAVEGADOR_FUMACA=1 (sobe Chrome); NOD_NAVEGADOR_CHROME aponta o binário.
 */
vi.setConfig({ testTimeout: 120_000 });

const LIGADO = process.env.NOD_NAVEGADOR_FUMACA === "1";
const s = { agenteId: "00000000-0000-4000-8000-0000000000f7" };
let servidor: Server | null = null;
let porta = 0;
let dados: string | null = null;
let m: MotorNavegador | null = null;

const PAGINA = (outra: string) => `<!doctype html><meta charset="utf-8"><body style="margin:0;font:16px sans-serif">
<form><input id="comprar" type="submit" value="Finalizar compra" style="position:absolute;left:0;top:0;width:200px;height:40px"></form>
<div class="acoes" style="position:absolute;left:0;top:60px"><button class="b">Ver mais</button><button class="b">Excluir conta</button></div>
<div onclick="void 0" style="position:absolute;left:0;top:120px;width:200px;height:40px"><span>Pagar R$ 50,00</span></div>
<iframe id="mesmo" src="/quadro" style="position:absolute;left:0;top:200px;width:300px;height:100px;border:0"></iframe>
<iframe id="outro" src="${outra}/quadro" style="position:absolute;left:0;top:320px;width:300px;height:100px;border:0"></iframe>
<canvas style="position:absolute;left:400px;top:0;width:200px;height:200px"></canvas>
</body>`;
const QUADRO = `<!doctype html><meta charset="utf-8"><body style="margin:0"><button style="width:300px;height:100px">Pagar com carteira</button></body>`;

beforeAll(async () => {
  if (!LIGADO) return;
  servidor = createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(req.url === "/quadro" ? QUADRO : PAGINA(`http://localhost:${porta}`));
  });
  await new Promise<void>((ok) => servidor!.listen(0, "127.0.0.1", ok));
  porta = (servidor.address() as { port: number }).port;
  dados = await mkdtemp(join(tmpdir(), "nod-navegador-alvos-"));
  m = criarMotorAgentBrowser({ dados, segredo: Buffer.alloc(32, 7), chrome: process.env.NOD_NAVEGADOR_CHROME ?? null, ociosoMs: 60_000 });
  await m.abrir(s, `http://127.0.0.1:${porta}/`);
  await m.esperar(s, { ms: 500 });
});

afterAll(async () => {
  await m?.fechar(s).catch(() => undefined);
  if (dados) await rm(dados, { recursive: true, force: true });
  servidor?.close();
});

const naPagina = async (js: string) => lerAlvos(await m!.avaliar(s, js));
const classe = (r: Awaited<ReturnType<typeof naPagina>>) => {
  if (!r || "invalido" in r) throw new Error(`sem alvos: ${JSON.stringify(r)}`);
  return r.opaco ? "opaco" : classificarAlvo(alvoMaisGrave(r.alvos.map((a) => ({ papel: "button", nome: a.nome, host: "x" }))));
};

it.skipIf(!LIGADO)("seletor: input de envio pelo value e vários botões pelo mais grave; seletor que não é CSS avisa", async () => {
  expect(await naPagina(jsAlvosDoSeletor("#comprar"))).toMatchObject({ alvos: [{ papel: "button", nome: "Finalizar compra" }] });
  expect(classe(await naPagina(jsAlvosDoSeletor("#comprar")))).toBe("pagar");
  expect(classe(await naPagina(jsAlvosDoSeletor(".acoes .b")))).toBe("apagar");
  expect(await naPagina(jsAlvosDoSeletor("text=Pagar"))).toEqual({ invalido: true });
});

it.skipIf(!LIGADO)("pixel: div clicável, quadro do mesmo site (desce), quadro de outro site (opaco), canvas e vazio", async () => {
  expect(classe(await naPagina(jsAlvoNoPonto(50, 140)))).toBe("pagar");
  expect(await naPagina(jsAlvoNoPonto(50, 250))).toMatchObject({ alvos: [{ nome: "Pagar com carteira" }], opaco: false });
  expect(await naPagina(jsAlvoNoPonto(50, 370))).toMatchObject({ alvos: [], opaco: true });
  expect(classe(await naPagina(jsAlvoNoPonto(500, 100)))).toBe("livre");
  expect(classe(await naPagina(jsAlvoNoPonto(900, 700)))).toBe("livre");
});

it.skipIf(!LIGADO)("busca: por papel sem nome traz todos os botões; por texto acha o rótulo", async () => {
  const papel = await naPagina(jsAlvosDaBusca("papel", "button", null));
  expect(papel && !("invalido" in papel) ? papel.alvos.map((a) => a.nome) : []).toEqual(expect.arrayContaining(["Finalizar compra", "Ver mais", "Excluir conta"]));
  expect(classe(papel)).toBe("pagar");
  expect(classe(await naPagina(jsAlvosDaBusca("texto", "excluir", null)))).toBe("apagar");
  expect(classe(await naPagina(jsAlvosDaBusca("papel", "button", "ver mais")))).toBe("livre");
});

import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { criarMotorAgentBrowser } from "../../../src/adapters/navegador/motor-agent-browser.ts";
import { comProntidao, sondarProntidao } from "../../../src/adapters/navegador/prontidao.ts";

/**
 * XUM-68, fumaça da sonda com o agent-browser e o Chrome de verdade: o Chrome bom passa nas quatro etapas; um "Chrome"
 * que não sobe (o binário existe, mas sai com erro, como uma biblioteca faltando) para em `lancar` e a ação do bot é
 * recusada antes de rodar. Pulado sem NOD_NAVEGADOR_FUMACA=1 (sobe Chrome); rode sozinho, nunca junto da suíte.
 */
vi.setConfig({ testTimeout: 120_000 });

const LIGADO = process.env.NOD_NAVEGADOR_FUMACA === "1";
const chrome = process.env.NOD_NAVEGADOR_CHROME ?? null;
const pastas: string[] = [];
afterAll(async () => { await Promise.all(pastas.map((p) => rm(p, { recursive: true, force: true }))); });
const pasta = async () => { const p = await mkdtemp(join(tmpdir(), "nod-xum68-")); pastas.push(p); return p; };

it.skipIf(!LIGADO)("Chrome bom: a sonda abre, carrega, lê o botão da marca e captura um JPEG", async () => {
  const dados = await pasta();
  const m = criarMotorAgentBrowser({ dados, segredo: Buffer.alloc(32, 1), chrome, ociosoMs: 60_000 });
  const r = await sondarProntidao(m);
  expect(r).toMatchObject({ pronto: true });
  const p = comProntidao(m);
  const s = { agenteId: "00000000-0000-4000-8000-0000000000f8" };
  await p.motor.abrir(s, "about:blank");
  expect(p.fase()).toBe("pronto");
  await p.motor.fechar(s);
});

it.skipIf(!LIGADO || !chrome)("Chrome que some depois do pronto: a ação cai, a próxima sonda de novo e é recusada com a etapa", async () => {
  const dados = await pasta();
  const ponte = join(dados, "chrome-ponte");
  await writeFile(ponte, `#!/bin/sh\nexec "${chrome}" "$@"\n`);
  await chmod(ponte, 0o755);
  const m = criarMotorAgentBrowser({ dados, segredo: Buffer.alloc(32, 1), chrome: ponte, ociosoMs: 60_000 });
  const p = comProntidao(m);
  const s = { agenteId: "00000000-0000-4000-8000-0000000000fa" };
  await p.motor.abrir(s, "about:blank");
  expect(p.fase()).toBe("pronto");
  await p.motor.fechar(s);
  await rm(ponte);
  await expect(p.motor.abrir(s, "about:blank")).rejects.toMatchObject({ motivo: "acao_falhou" });
  expect(p.fase()).toBe("nao_verificado");
  await expect(p.motor.abrir(s, "about:blank")).rejects.toMatchObject({ motivo: "indisponivel", detalhe: expect.stringMatching(/^o navegador não ficou pronto: o Chrome não abriu \(/) });
});

it.skipIf(!LIGADO)("Chrome que não sobe: a sonda para em lancar e a ação do bot é recusada com a etapa", async () => {
  const dados = await pasta();
  const falso = join(dados, "chrome-quebrado");
  await writeFile(falso, "#!/bin/sh\necho 'error while loading shared libraries: libnss3.so: cannot open shared object file' >&2\nexit 127\n");
  await chmod(falso, 0o755);
  const m = criarMotorAgentBrowser({ dados, segredo: Buffer.alloc(32, 1), chrome: falso, ociosoMs: 60_000 });
  const p = comProntidao(m);
  const e = await p.motor.abrir({ agenteId: "00000000-0000-4000-8000-0000000000f9" }, "https://example.com").catch((x: unknown) => x);
  expect(e).toMatchObject({ motivo: "indisponivel", detalhe: expect.stringMatching(/^o navegador não ficou pronto: o Chrome não abriu \(/) });
  expect(p.ultimo()).toMatchObject({ pronto: false, etapa: "lancar" });
  expect(p.disponivel()).toBe(false);
});

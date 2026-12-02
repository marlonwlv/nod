import { portao } from "../../helpers/portao.ts";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { criarClaudeCliDriver } from "../../../src/adapters/executor/drivers/claude-cli.ts";
import { criarCodexCliDriver } from "../../../src/adapters/executor/drivers/codex-cli.ts";
import { planoHarness } from "../../helpers/plano-harness.ts";
import { PRAZO_TESTE_FALSO_MS, prazoSondaDoTeste } from "../../helpers/prazo-falso.ts";

for (const modo of ["claude-cli", "codex-cli", "codex-exec"] as const) {
  const harness = modo === "codex-exec" ? "codex-cli" : modo;
  for (const fim of ["sucesso", "erro", "parar"] as const) {
  it(`${modo} (${fim}): primeira e segunda falas chegam antes de liberar conclusão`, async () => {
    const dir = await mkdtemp(join(tmpdir(), "nod-progressivo-"));
    const bin = join(dir, "ia");
    const fixture = new URL(`../../fixtures/${harness === "claude-cli" ? "claude" : "codex"}-falso.mjs`, import.meta.url).href;
    await writeFile(bin, `#!${process.execPath}\nprocess.env.NOD_FALSO_CENARIO="falas-progressivas";\nprocess.env.NOD_FALSO_HELP="--input-format --output-format";\nawait import(${JSON.stringify(fixture)});\n`);
    await chmod(bin, 0o700);
    const lig = { urlNod: "http://127.0.0.1:8888", proxyPath: fileURLToPath(new URL("../../../src/adapters/mcp-proxy/proxy.ts", import.meta.url)), prazoSondaMs: prazoSondaDoTeste() };
    const driver = harness === "claude-cli" ? criarClaudeCliDriver(lig) : criarCodexCliDriver(lig);
    const instance = await driver.create({ bin, bins: { [harness]: bin }, env: { HOME: dir, PATH: process.env.PATH ?? "", TESTE_NOD_FALAS: dir, TESTE_NOD_FALHAR: fim === "erro" ? "1" : "", ...(modo === "codex-exec" ? { TESTE_NOD_SEM_APP_SERVER: "1" } : {}) }, cwdBase: join(dir, "turnos") });
    const adapter = instance.adapter(planoHarness({ texto: "[[falas-progressivas]]", modelo: harness === "claude-cli" ? "sonnet" : "gpt-5.6-sol" }));
    const portas = [portao(), portao()];
    const falas: string[] = [];
    let terminou = false;
    const rodada = adapter.rodarTurno({
      sinal: async () => {}, delta: () => {},
      falaIntermediaria: (texto) => falas.push(texto),
      evento: (e) => {
        if (e.tipo === "tool_use") {
          if (e.id === "pausa-0" || e.nome.endsWith("pausa-0")) portas[0]!.resolve();
          if (e.id === "pausa-1" || e.nome.endsWith("pausa-1")) portas[1]!.resolve();
        }
      },
    }).then((r) => { terminou = true; return r; });
    try {
      await Promise.race([portas[0]!.promise, rodada.then(() => { throw new Error("encerrou antes da primeira barreira"); })]);
      expect(terminou).toBe(false);
      expect(falas).toEqual(["Encontrei duas opções."]);
      await writeFile(join(dir, "0"), "");
      await Promise.race([portas[1]!.promise, rodada.then(() => { throw new Error("encerrou antes da segunda barreira"); })]);
      expect(terminou).toBe(false);
      expect(falas).toEqual(["Encontrei duas opções.", "A segunda chega amanhã."]);
      if (fim === "parar") await adapter.interromper();
      else await writeFile(join(dir, "1"), "");
      const resultado = await rodada;
      expect(resultado.desfecho).toBe(fim === "sucesso" ? "sucesso" : fim === "erro" ? "falha" : "interrompido");
      expect(falas).toEqual(["Encontrei duas opções.", "A segunda chega amanhã.", ...(fim === "sucesso" ? ["Consulta concluída."] : [])]);
      expect(resultado.texto).toBe("");
    } finally {
      await adapter.interromper();
      await rodada;
      await rm(dir, { recursive: true, force: true });
    }
  }, PRAZO_TESTE_FALSO_MS);
}

}

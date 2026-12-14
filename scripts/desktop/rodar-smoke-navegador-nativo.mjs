// ADR-209 (definido em 2026-12-14): empacota o teste de fumaça do navegador nativo e roda no Electron do projeto.
// Fica fora do `npm run check` porque precisa de tela (macOS, ou Linux com xvfb) e do binário do agent-browser.
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";

// Dentro do projeto: o bundle acha o binário do agent-browser pelo node_modules daqui.
const pasta = join(process.cwd(), "dist", "smoke-navegador-nativo");
mkdirSync(pasta, { recursive: true });
const saida = join(pasta, "smoke.mjs");
await build({
  entryPoints: ["scripts/desktop/smoke-navegador-nativo.ts"], outfile: saida, bundle: true, platform: "node", target: "node24", format: "esm", external: ["electron", "@agent-browser/*"], logLevel: "warning",
  banner: { js: 'import { createRequire as __nodCriarRequire } from "node:module"; const require = __nodCriarRequire(import.meta.url);' },
});
const electron = createRequire(import.meta.url)("electron");
const r = spawnSync(electron, [saida], { stdio: "inherit", cwd: process.cwd(), timeout: 280_000 });
rmSync(pasta, { recursive: true, force: true });
process.exit(r.status ?? 1);

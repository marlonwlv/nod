import { build } from "esbuild";
import { mkdir, copyFile } from "node:fs/promises";
import { FORMATO_SERVIDOR_PADRAO } from "./servidor-padrao.mjs";
await mkdir("dist/desktop", { recursive: true });
// ADR-179 (fase 1 do React): o esbuild do desktop entende .tsx no runtime automático do React 19, como o Vite da web.
// Nenhuma tela do desktop usa React ainda; a opção só evita que o primeiro .tsx quebre o build.
const JSX = { jsx: "automatic", jsxImportSource: "react", loader: { ".tsx": "tsx" } };
// definido em 2026-12-12: dependência CommonJS dentro do bundle ESM (o `ws` que o cdp-do-perfil.ts trouxe no #527) chama
// `require("events")`, e o shim do esbuild só aceita isso se existir um `require` no módulo. Sem ele o processo principal
// caía ao abrir ("Dynamic require of \"events\" is not supported"), medido no app do Linux montado da main. O banner dá
// ao bundle o require do próprio Node, com outro nome local para não colidir com imports de createRequire.
const REQUIRE_NO_ESM = { banner: { js: 'import { createRequire as __nodCriarRequire } from "node:module"; const require = __nodCriarRequire(import.meta.url);' } };
// definido em 2026-10-03 (ADR-069): NOD_SERVIDOR_PADRAO embute o endereço do servidor no app; vazio, a pessoa informa na primeira abertura.
const servidorPadrao = process.env.NOD_SERVIDOR_PADRAO ?? "";
if (servidorPadrao && !FORMATO_SERVIDOR_PADRAO.test(servidorPadrao)) throw new Error(`NOD_SERVIDOR_PADRAO precisa ser https://host, sem caminho: ${servidorPadrao}`);
// ADA-229 (ADR-152): `--windows` troca o processo principal pelo do Windows (desktop/windows/main.ts) no mesmo
// dist/desktop/main.mjs; o build do Mac não muda.
const windows = process.argv.includes("--windows");
if (windows) {
  const win = await build({ ...JSX, ...REQUIRE_NO_ESM, metafile: true, entryPoints: { main: "desktop/windows/main.ts" }, outdir: "dist/desktop", outExtension: { ".js": ".mjs" }, bundle: true, platform: "node", target: "node24", format: "esm", external: ["electron"], logLevel: "warning", define: { __NOD_SERVIDOR_PADRAO__: JSON.stringify(servidorPadrao) } });
  for (const arquivo of Object.keys(win.metafile.inputs)) {
    if (/src\/(db|repositories|use-cases)\/|src\/adapters\/(http|fundo)\//.test(arquivo)) throw new Error(`Servidor não pode entrar no app desktop: ${arquivo}`);
  }
  await build({ ...JSX, entryPoints: ["desktop/windows/preload-windows.ts"], outfile: "dist/desktop/preload-windows.cjs", bundle: true, platform: "node", format: "cjs", external: ["electron"], logLevel: "warning" });
  // 5/11: a ponte mínima da janela web do Windows (só contratos, como o preload-web do Mac).
  const webWin = await build({ ...JSX, metafile: true, entryPoints: ["desktop/windows/preload-web-windows.ts"], outfile: "dist/desktop/preload-web-windows.cjs", bundle: true, platform: "node", format: "cjs", external: ["electron"], logLevel: "warning" });
  for (const arquivo of Object.keys(webWin.metafile.inputs)) {
    if (!/^(desktop\/windows\/preload-web-windows\.ts|src\/contracts\/[a-z-]+\.ts)$/.test(arquivo)) throw new Error(`O preload da janela web do Windows só leva contratos: ${arquivo}`);
  }
  for (const nome of ["setup-windows.html", "setup-windows.css", "setup-windows.js"]) await copyFile(`desktop/windows/${nome}`, `dist/desktop/${nome}`);
  await copyFile("desktop/setup.css", "dist/desktop/setup.css");
  await copyFile("desktop/resources/icon.png", "dist/desktop/icon.png");
  process.exit(0);
}
const compilado = await build({ ...JSX, ...REQUIRE_NO_ESM, metafile: true, entryPoints: ["desktop/main.ts", "desktop/proxy.ts", "desktop/hook-nativas.ts"], outdir: "dist/desktop", outExtension: { ".js": ".mjs" }, bundle: true, platform: "node", target: "node24", format: "esm", external: ["electron"], logLevel: "warning", define: { __NOD_SERVIDOR_PADRAO__: JSON.stringify(servidorPadrao) } });
for (const arquivo of Object.keys(compilado.metafile.inputs)) {
  if (/src\/(db|repositories|use-cases)\/|src\/adapters\/(http|fundo)\//.test(arquivo)) throw new Error(`Servidor não pode entrar no app desktop: ${arquivo}`);
}
await build({ ...JSX, entryPoints: ["desktop/preload.ts"], outfile: "dist/desktop/preload.cjs", bundle: true, platform: "node", format: "cjs", external: ["electron"], logLevel: "warning" });
// definido em 2026-09-24 ("aviso no Mac"): o preload da janela web (só `nodDesktop`), separado do da tela de conexão.
const web = await build({ ...JSX, metafile: true, entryPoints: ["desktop/preload-web.ts"], outfile: "dist/desktop/preload-web.cjs", bundle: true, platform: "node", format: "cjs", external: ["electron"], logLevel: "warning" });
for (const arquivo of Object.keys(web.metafile.inputs)) {
  if (!/^(desktop\/preload-web\.ts|src\/contracts\/[a-z-]+\.ts)$/.test(arquivo)) throw new Error(`O preload da janela web só leva contratos: ${arquivo}`);
}
for (const nome of ["setup.html", "setup.css", "setup.js"]) await copyFile(`desktop/${nome}`, `dist/desktop/${nome}`);
// ADR-190: o binário do agent-browser de cada arquitetura do Mac, para o extraResources (falta de rede não derruba o build).
// Linux (definido em 2026-12-12): `--linux` usa o mesmo processo principal do Mac (as partes do macOS já se desligam
// por process.platform) e leva só o agent-browser linux-x64; o script lê o `--linux` do próprio argv.
await import("./agent-browser-binario.mjs");
// ADR-197: o cua-driver (o computador da pessoa), universal, com o sha256 fixado (falta de rede não derruba o build).
if (process.platform === "darwin") await import("./cua-driver-binario.mjs");

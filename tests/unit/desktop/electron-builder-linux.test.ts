import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * App do Linux (definido em 2026-12-12): a config do electron-builder para o Ubuntu (.deb e AppImage, x64). Texto, sem
 * parser de YAML: o que importa é o que já quebrou ou o que o workflow e a doc esperam.
 */
const RAIZ = join(import.meta.dirname, "../../..");
const config = readFileSync(join(RAIZ, "electron-builder-linux.yml"), "utf8");
const pacote = JSON.parse(readFileSync(join(RAIZ, "package.json"), "utf8")) as { scripts: Record<string, string> };

describe("electron-builder-linux.yml", () => {
  it("sai .deb e AppImage x64 com `linux-x64` no nome (o que o job linux e a doc procuram)", () => {
    expect(config).toMatch(/^ {2}artifactName: nod-\$\{version\}-linux-x64\.\$\{ext\}$/m);
    expect(config).toMatch(/- target: deb\n {6}arch: \[x64\]/);
    expect(config).toMatch(/- target: AppImage\n {6}arch: \[x64\]/);
  });

  it("o .desktop do AppImage não força --no-sandbox: o AppRun decide pelo user namespace (QA-498)", () => {
    expect(config).toMatch(/^appImage:\n {2}executableArgs: \[\]$/m);
  });

  it("registra o nod:// (vira MimeType=x-scheme-handler/nod no .desktop)", () => {
    expect(config).toMatch(/protocols:\n {4}- name: nod\n {6}schemes: \[nod\]/);
  });

  it("nas dependências do .deb a variante t64 vem primeiro (no 24.04 o libasound2 virtual caía no liboss4 e o app não abria)", () => {
    for (const lib of ["libasound2", "libgtk-3-0", "libatspi2.0-0"]) {
      expect(config).toContain(`- ${lib}t64 | ${lib}\n`);
      expect(config).not.toContain(`- ${lib} | ${lib}t64`);
    }
    expect(config).toContain("- libsecret-1-0\n");
  });

  it("não leva o que só existe no Mac (VM local, cua-driver) e leva o npm das IAs e o agent-browser", () => {
    expect(config).not.toMatch(/from: dist\/(vm-local|cua-driver)/);
    expect(config).toContain("from: node_modules/npm\n");
    expect(config).toContain("from: dist/agent-browser/${arch}");
  });

  it("o desktop:linux monta com --linux e esta config, sem publicar", () => {
    expect(pacote.scripts["desktop:linux"]).toBe("npm run desktop:build -- --linux && electron-builder --linux deb AppImage --x64 --publish never --config electron-builder-linux.yml");
  });
});

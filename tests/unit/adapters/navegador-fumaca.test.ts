import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { criarMotorAgentBrowser } from "../../../src/adapters/navegador/motor-agent-browser.ts";

/**
 * Fumaça do motor de verdade (ADR-190): sobe o agent-browser, abre example.com, lê, clica e fecha. Pulado sem
 * NOD_NAVEGADOR_FUMACA=1 (sobe Chrome e precisa de rede); rode sozinho, nunca junto da suíte.
 * Chrome: NOD_NAVEGADOR_CHROME, ou o Chrome for Testing do Playwright no Mac, ou o que o agent-browser achar.
 */
// medido em 2026-11-20: 3,6 s no Mac (o teste inteiro, Chrome for Testing 156 frio); o prazo cobre o Mac sob carga.
vi.setConfig({ testTimeout: 120_000 });

const LIGADO = process.env.NOD_NAVEGADOR_FUMACA === "1";
const PLAYWRIGHT = join(homedir(), "Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");
const chrome = process.env.NOD_NAVEGADOR_CHROME ?? (existsSync(PLAYWRIGHT) ? PLAYWRIGHT : null);
const s = { agenteId: "00000000-0000-4000-8000-0000000000f1" };
let dados: string | null = null;
let fechar: (() => Promise<void>) | null = null;

afterAll(async () => {
  await fechar?.();
  if (dados) await rm(dados, { recursive: true, force: true });
});

it.skipIf(!LIGADO)("abre example.com, lê, clica no link e fecha o Chrome", async () => {
  dados = await mkdtemp(join(tmpdir(), "nod-navegador-fumaca-"));
  const m = criarMotorAgentBrowser({ dados, segredo: Buffer.alloc(32, 1), chrome, ociosoMs: 60_000 });
  fechar = () => m.fechar(s);
  const aberto = await m.abrir(s, "https://example.com");
  expect(aberto.titulo).toBe("Example Domain");
  const l = await m.snapshot(s);
  const link = Object.entries(l.refs).find(([, r]) => r.papel === "link");
  expect(link?.[1].nome).toMatch(/more/i);
  expect(l).toMatchObject({ navigationGeneration: 1, url: "https://example.com/", viewport: { w: expect.any(Number), h: expect.any(Number) }, dialogos: [] });
  expect(l.snapshotId).toMatch(/^[0-9a-f-]{36}$/);
  expect(Buffer.from(l.jpeg, "base64").subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
  expect(await m.portaDoStream(s)).toEqual(expect.any(Number));
  await m.clicar(s, link![0]);
  await m.esperar(s, { ms: 500 });
  expect(await m.url(s)).not.toBe("https://example.com/");
  expect((await m.abas(s)).length).toBeGreaterThanOrEqual(1);
  await m.fechar(s);
  fechar = null;
});

// XUM-66: o incógnito de verdade. O cookie do perfil guardado não aparece no incógnito, o do incógnito some quando ele
// fecha (o próximo nasce vazio) e não vaza para o guardado, que segue com o dele depois de fechar e abrir.
it.skipIf(!LIGADO)("perfil incógnito: começa vazio, não vê o guardado e nada dele sobra depois de fechar", async () => {
  const pasta = await mkdtemp(join(tmpdir(), "nod-navegador-fumaca-perfis-"));
  const guardado = { agenteId: "00000000-0000-4000-8000-0000000000f2" };
  const incognito = { ...guardado, perfil: "incognito" as const };
  const m = criarMotorAgentBrowser({ dados: pasta, segredo: Buffer.alloc(32, 2), chrome, ociosoMs: 60_000 });
  const cookies = async (x: typeof guardado) => String(await m.avaliar(x, "document.cookie"));
  try {
    await m.abrir(guardado, "https://example.com");
    await m.avaliar(guardado, "document.cookie = 'guardado=1; max-age=86400; path=/'");
    expect(await cookies(guardado)).toContain("guardado=1");
    await m.fechar(guardado);

    await m.abrir(incognito, "https://example.com");
    expect(await cookies(incognito)).not.toContain("guardado=1");
    await m.avaliar(incognito, "document.cookie = 'incognito=1; max-age=86400; path=/'");
    expect(await cookies(incognito)).toContain("incognito=1");
    await m.fechar(incognito);

    await m.abrir(incognito, "https://example.com");
    expect(await cookies(incognito)).toBe("");
    await m.fechar(incognito);

    await m.abrir(guardado, "https://example.com");
    const doGuardado = await cookies(guardado);
    expect(doGuardado).toContain("guardado=1");
    expect(doGuardado).not.toContain("incognito=1");
    await m.fechar(guardado);
  } finally {
    await m.fechar(incognito).catch(() => undefined);
    await m.fechar(guardado).catch(() => undefined);
    await rm(pasta, { recursive: true, force: true });
  }
});

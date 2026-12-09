import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { criarCdpDoPerfil, enderecoDoPerfil, leitorProcPadrao, type ConexaoCdp, type LeitorProc } from "../../../src/adapters/navegador/cdp-do-perfil.ts";

/** XUM-67: o CDP do perfil com uma conexão falsa (nunca abre Chrome) e um /proc falso. */
let dir: string;
let perfil: string;
let enviados: { metodo: string; params: Record<string, unknown>; sessao?: string }[];
let urlConectada: string | null;
let fechadas: number;
let argsDoBrowser: string[] | null;
let pss: Record<number, number | null>;

const PROCESSOS = [{ type: "browser", id: 100, cpuTime: 1.5 }, { type: "renderer", id: 101, cpuTime: 4 }, { type: "GPU", id: 102, cpuTime: 0.5 }];
const ALVOS = [{ targetId: "A", type: "page" }, { targetId: "B", type: "page", openerId: "A" }, { targetId: "W", type: "service_worker" }];

const conexao = async (url: string): Promise<ConexaoCdp> => {
  urlConectada = url;
  return {
    enviar: async <T>(metodo: string, params: Record<string, unknown> = {}, sessao?: string) => {
      enviados.push({ metodo, params, ...(sessao ? { sessao } : {}) });
      if (metodo === "SystemInfo.getProcessInfo") return { processInfo: PROCESSOS } as T;
      if (metodo === "Target.getTargets") return { targetInfos: ALVOS } as T;
      if (metodo === "Target.attachToTarget") return { sessionId: "S1" } as T;
      return {} as T;
    },
    fechar: () => { fechadas++; },
  };
};
const proc: LeitorProc = { argumentos: async (pid) => (pid === 100 ? argsDoBrowser : null), pss: async (pid) => pss[pid] ?? null };

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nod-cdp-"));
  perfil = join(dir, "perfil");
  await mkdir(perfil);
  await writeFile(join(perfil, "DevToolsActivePort"), "36339\n/devtools/browser/cde015e1-417e-4539-819a-268d3ffffaae\n");
  enviados = [];
  urlConectada = null;
  fechadas = 0;
  argsDoBrowser = ["/chrome", "--remote-debugging-port=0", `--user-data-dir=${perfil}`];
  pss = { 100: 1000, 101: 2000, 102: 500 };
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const cdp = () => criarCdpDoPerfil({ perfil, proc, conectar: conexao });

describe("enderecoDoPerfil (XUM-67)", () => {
  it("lê a porta e o caminho do DevToolsActivePort; recusa arquivo ausente ou estranho", async () => {
    expect(await enderecoDoPerfil(perfil)).toBe("ws://127.0.0.1:36339/devtools/browser/cde015e1-417e-4539-819a-268d3ffffaae");
    expect(await enderecoDoPerfil(join(dir, "nada"))).toBeNull();
    for (const bruto of ["99999\n/devtools/browser/x\n", "123\n/outra/coisa\n", "abc\n/devtools/browser/x\n", "123\n/devtools/browser/x?y=1\n", ""]) {
      await writeFile(join(perfil, "DevToolsActivePort"), bruto);
      expect(await enderecoDoPerfil(perfil)).toBeNull();
    }
  });
});

describe("criarCdpDoPerfil (XUM-67)", () => {
  it("mede a CPU somada, o PSS somado e os alvos com o opener", async () => {
    expect(await cdp().recursos()).toEqual({ cpuSeg: 6, memoriaBytes: 3500, alvos: [{ targetId: "A", tipo: "page", openerId: null }, { targetId: "B", tipo: "page", openerId: "A" }, { targetId: "W", tipo: "service_worker", openerId: null }] });
    expect(urlConectada).toBe("ws://127.0.0.1:36339/devtools/browser/cde015e1-417e-4539-819a-268d3ffffaae");
    expect(fechadas).toBe(1);
  });

  it("um processo sem PSS legível deixa a memória desconhecida (não um número menor)", async () => {
    pss[101] = null;
    expect((await cdp().recursos())?.memoriaBytes).toBeNull();
  });

  it("a porta que agora é de outro Chrome (outro perfil) não recebe comando nenhum", async () => {
    argsDoBrowser = ["/chrome", "--user-data-dir=/outro/perfil"];
    expect(await cdp().recursos()).toBeNull();
    expect(await cdp().ciclo("A", "frozen")).toBe(false);
    expect(await cdp().descarregar("A")).toBe(false);
    expect(enviados.map((e) => e.metodo)).toEqual(["SystemInfo.getProcessInfo", "SystemInfo.getProcessInfo", "SystemInfo.getProcessInfo"]);
    expect(fechadas).toBe(3);
  });

  it("o perfil que só é prefixo do caminho de outro não casa", async () => {
    argsDoBrowser = ["/chrome", `--user-data-dir=${perfil}-2`];
    expect(await cdp().recursos()).toBeNull();
  });

  it("sem o arquivo, ou sem conectar, nada roda", async () => {
    await rm(join(perfil, "DevToolsActivePort"));
    expect(await cdp().recursos()).toBeNull();
    expect(urlConectada).toBeNull();
    await writeFile(join(perfil, "DevToolsActivePort"), "1\n/devtools/browser/x\n");
    expect(await criarCdpDoPerfil({ perfil, proc, conectar: async () => { throw new Error("ECONNREFUSED"); } }).recursos()).toBeNull();
  });

  it("congelar e acordar: anexa ao alvo, muda o ciclo de vida e solta", async () => {
    expect(await cdp().ciclo("B", "frozen")).toBe(true);
    expect(enviados.slice(1)).toEqual([
      { metodo: "Target.attachToTarget", params: { targetId: "B", flatten: true } },
      { metodo: "Page.setWebLifecycleState", params: { state: "frozen" }, sessao: "S1" },
      { metodo: "Target.detachFromTarget", params: { sessionId: "S1" } },
    ]);
  });

  it("descarregar acorda a página e a troca por about:blank, sem trazê-la para frente", async () => {
    expect(await cdp().descarregar("B")).toBe(true);
    expect(enviados.slice(2, 4)).toEqual([
      { metodo: "Page.setWebLifecycleState", params: { state: "active" }, sessao: "S1" },
      { metodo: "Page.navigate", params: { url: "about:blank" }, sessao: "S1" },
    ]);
    expect(enviados.map((e) => e.metodo)).not.toContain("Target.activateTarget");
  });
});

describe("leitorProcPadrao (XUM-67)", () => {
  it("lê os argumentos do cmdline e o PSS do smaps_rollup", async () => {
    await mkdir(join(dir, "proc", "42"), { recursive: true });
    await writeFile(join(dir, "proc", "42", "cmdline"), "/chrome\0--user-data-dir=/x\0");
    await writeFile(join(dir, "proc", "42", "smaps_rollup"), "Rss:   121060 kB\nPss:    26987 kB\n");
    const p = leitorProcPadrao(join(dir, "proc"));
    expect(await p.argumentos(42)).toEqual(["/chrome", "--user-data-dir=/x"]);
    expect(await p.pss(42)).toBe(26987 * 1024);
    expect(await p.argumentos(43)).toBeNull();
    expect(await p.pss(43)).toBeNull();
  });
});

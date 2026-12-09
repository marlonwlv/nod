import { readFile } from "node:fs/promises";
import { join } from "node:path";
import WebSocket from "ws";

/**
 * XUM-67: o CDP do Chrome de um bot, para o zelador de recursos (congelar e descarregar abas, medir CPU e memória).
 *
 * - O endereço sai do `DevToolsActivePort` que o Chrome grava no perfil (o agent-browser o sobe com
 *   `--remote-debugging-port=0`). Nunca roda um comando do agent-browser: um `get cdp-url` com o Chrome pausado o
 *   religaria, e o zelador só olha Chromes vivos.
 * - O arquivo fica para trás quando o Chrome morre, e a porta pode ser de outro Chrome agora. Antes de qualquer comando,
 *   o processo `browser` que responde tem de ter `--user-data-dir=<este perfil>` na linha de comando (lida no /proc).
 *   Sem /proc (macOS, Windows) ou sem casar, nada roda: falha fechada, o zelador não mexe.
 * - Medido em 2026-12-09 (agent-browser 0.43.0, Chromium 1255): `SystemInfo.getProcessInfo` lista todos os processos do
 *   Chrome com a CPU acumulada; a memória é o PSS de cada um (`smaps_rollup`), que não conta duas vezes o que é dividido.
 */

export type ProcessoChrome = { pid: number; tipo: string; cpuSeg: number };
export type AlvoChrome = { targetId: string; tipo: string; openerId: string | null };
export type RecursosDoChrome = { cpuSeg: number; memoriaBytes: number | null; alvos: AlvoChrome[] };

/** O que o CDP do perfil lê do sistema (o teste troca por um falso). */
export type LeitorProc = {
  /** Os argumentos do processo (null = não existe ou não dá para ler). */
  argumentos(pid: number): Promise<string[] | null>;
  /** O PSS do processo em bytes (null = não deu para ler). */
  pss(pid: number): Promise<number | null>;
};

export function leitorProcPadrao(raiz = "/proc"): LeitorProc {
  return {
    async argumentos(pid) {
      const bruto = await readFile(join(raiz, String(pid), "cmdline"), "utf8").catch(() => null);
      return bruto === null ? null : bruto.split("\0").filter(Boolean);
    },
    async pss(pid) {
      const bruto = await readFile(join(raiz, String(pid), "smaps_rollup"), "utf8").catch(() => null);
      const m = bruto ? /^Pss:\s+(\d+)\s+kB/mu.exec(bruto) : null;
      return m ? Number(m[1]) * 1024 : null;
    },
  };
}

export type ConexaoCdp = {
  enviar<T = Record<string, unknown>>(metodo: string, params?: Record<string, unknown>, sessionId?: string): Promise<T>;
  fechar(): void;
};

/** definido em 2026-12-09: cada ida ao CDP do zelador espera no máximo isto (o varredor passa a cada minuto). */
export const PRAZO_CDP_MS = 5_000;
const MENSAGEM_MAX_BYTES = 4 * 1024 * 1024;

/** Uma conexão curta com o endpoint do browser; toda resposta tem prazo. */
export function conectarCdp(url: string, prazoMs = PRAZO_CDP_MS): Promise<ConexaoCdp> {
  return new Promise((ok, erro) => {
    const ws = new WebSocket(url, { perMessageDeflate: false, maxPayload: MENSAGEM_MAX_BYTES, followRedirects: false, handshakeTimeout: prazoMs });
    let seq = 0;
    const pendentes = new Map<number, { ok: (v: unknown) => void; erro: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
    const falharTodos = (e: Error) => { for (const p of pendentes.values()) { clearTimeout(p.timer); p.erro(e); } pendentes.clear(); };
    ws.on("message", (dado) => {
      let m: { id?: number; result?: unknown; error?: { message?: string } };
      try { m = JSON.parse(String(dado)) as typeof m; } catch { return; }
      if (m.id === undefined) return;
      const p = pendentes.get(m.id);
      if (!p) return;
      pendentes.delete(m.id);
      clearTimeout(p.timer);
      if (m.error) p.erro(new Error(`cdp: ${m.error.message ?? "erro"}`));
      else p.ok(m.result ?? {});
    });
    ws.on("close", () => falharTodos(new Error("cdp: conexão fechada")));
    ws.on("error", (e) => { falharTodos(e); erro(e); });
    ws.on("open", () => ok({
      enviar: <T>(metodo: string, params: Record<string, unknown> = {}, sessionId?: string) => new Promise<T>((resolver, rejeitar) => {
        const id = ++seq;
        const timer = setTimeout(() => { pendentes.delete(id); rejeitar(new Error(`cdp: ${metodo} sem resposta`)); }, prazoMs);
        pendentes.set(id, { ok: resolver as (v: unknown) => void, erro: rejeitar, timer });
        ws.send(JSON.stringify({ id, method: metodo, params, ...(sessionId ? { sessionId } : {}) }));
      }),
      fechar: () => { falharTodos(new Error("cdp: fechada")); ws.terminate(); },
    }));
  });
}

/** O endereço do browser pelo `DevToolsActivePort` do perfil (porta na 1ª linha, caminho na 2ª); null sem arquivo válido. */
export async function enderecoDoPerfil(perfil: string): Promise<string | null> {
  const bruto = await readFile(join(perfil, "DevToolsActivePort"), "utf8").catch(() => null);
  if (!bruto) return null;
  const [porta, caminho] = bruto.split("\n").map((l) => l.trim());
  if (!porta || !/^\d{1,5}$/u.test(porta) || Number(porta) < 1 || Number(porta) > 65_535) return null;
  if (!caminho || !/^\/devtools\/browser\/[\w-]{1,80}$/u.test(caminho)) return null;
  return `ws://127.0.0.1:${porta}${caminho}`;
}

export type OpcoesCdpDoPerfil = {
  perfil: string;
  proc?: LeitorProc;
  conectar?: (url: string) => Promise<ConexaoCdp>;
};

export type CdpDoPerfil = {
  /** null = sem Chrome vivo deste perfil (ou sem como provar que é dele). */
  recursos(): Promise<RecursosDoChrome | null>;
  /** Congela ou acorda a página (Page.setWebLifecycleState). false = não achou o Chrome do perfil. */
  ciclo(targetId: string, estado: "frozen" | "active"): Promise<boolean>;
  /** Troca a página por about:blank sem trazê-la para frente. false = não achou o Chrome do perfil. */
  descarregar(targetId: string): Promise<boolean>;
};

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const texto = (v: unknown): string => (typeof v === "string" ? v : "");

export function criarCdpDoPerfil(o: OpcoesCdpDoPerfil): CdpDoPerfil {
  const proc = o.proc ?? leitorProcPadrao();
  const conectar = o.conectar ?? ((url: string) => conectarCdp(url));
  const marca = `--user-data-dir=${o.perfil}`;

  /** Abre, prova que o Chrome é deste perfil e roda `f`; null quando não dá para provar. */
  async function comChromeDoPerfil<T>(f: (c: ConexaoCdp, processos: ProcessoChrome[]) => Promise<T>): Promise<T | null> {
    const url = await enderecoDoPerfil(o.perfil);
    if (!url) return null;
    const c = await conectar(url).catch(() => null);
    if (!c) return null;
    try {
      const info = await c.enviar<{ processInfo?: unknown[] }>("SystemInfo.getProcessInfo");
      const processos: ProcessoChrome[] = (Array.isArray(info.processInfo) ? info.processInfo : []).map((p) => {
        const r = (p ?? {}) as Record<string, unknown>;
        return { pid: num(r.id), tipo: texto(r.type), cpuSeg: num(r.cpuTime) };
      }).filter((p) => Number.isInteger(p.pid) && p.pid > 0);
      const browser = processos.find((p) => p.tipo === "browser");
      const args = browser ? await proc.argumentos(browser.pid) : null;
      if (!args?.includes(marca)) return null;
      return await f(c, processos);
    } finally {
      c.fechar();
    }
  }

  async function naPagina(c: ConexaoCdp, targetId: string, f: (sessao: string) => Promise<unknown>): Promise<void> {
    const { sessionId } = await c.enviar<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
    try { await f(sessionId); } finally { await c.enviar("Target.detachFromTarget", { sessionId }).catch(() => undefined); }
  }

  return {
    recursos: () => comChromeDoPerfil(async (c, processos) => {
      const alvos = await c.enviar<{ targetInfos?: unknown[] }>("Target.getTargets");
      let memoria: number | null = 0;
      for (const p of processos) {
        const pss = await proc.pss(p.pid);
        if (pss === null) { memoria = null; break; }
        memoria += pss;
      }
      return {
        cpuSeg: processos.reduce((s, p) => s + p.cpuSeg, 0),
        memoriaBytes: memoria,
        alvos: (Array.isArray(alvos.targetInfos) ? alvos.targetInfos : []).map((t) => {
          const r = (t ?? {}) as Record<string, unknown>;
          // QA do PR #527 (Chromium 1255): a aba de um link target=_blank (noopener) traz openerId com canAccessOpener
          // false; sem acesso à janela de origem não há nada a perder, e as duas abas podem dormir.
          return { targetId: texto(r.targetId), tipo: texto(r.type), openerId: r.canAccessOpener === false ? null : texto(r.openerId) || null };
        }).filter((t) => t.targetId),
      };
    }),
    ciclo: async (targetId, estado) => (await comChromeDoPerfil(async (c) => {
      await naPagina(c, targetId, (s) => c.enviar("Page.setWebLifecycleState", { state: estado }, s));
      return true;
    })) ?? false,
    descarregar: async (targetId) => (await comChromeDoPerfil(async (c) => {
      // Acorda antes: a página congelada não processa a navegação.
      await naPagina(c, targetId, async (s) => {
        await c.enviar("Page.setWebLifecycleState", { state: "active" }, s).catch(() => undefined);
        await c.enviar("Page.navigate", { url: "about:blank" }, s);
      });
      return true;
    })) ?? false,
  };
}

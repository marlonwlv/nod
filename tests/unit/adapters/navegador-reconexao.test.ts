import { afterEach, describe, expect, it } from "vitest";
import { ESPERA_PUXADA_MAX_MS, PUXADA_VAZIA_MINIMA_MS, ESPERA_SEM_ROTA_MAX_MS, esperaDaPuxada, iniciarNavegadorDaMaquina, type CanalNavegadorDaMaquina, type FalhaPuxadaNavegador, type NavegadorDaMaquina } from "../../../src/adapters/executor/navegador.ts";
import { criarPonteHttp } from "../../../src/adapters/executor/ponte-http.ts";
import { criarCanalNavegador, PRESENCA_MS } from "../../../src/adapters/navegador/canal-maquina.ts";
import { RECONEXAO_MS } from "../../../src/domain/navegador-lugar.ts";
import type { MotorNavegador } from "../../../src/adapters/navegador/motor-agent-browser.ts";
import { definirDestinoDoLog } from "../../../src/obs/log.ts";

/**
 * NOD-502: o navegador do Mac (e do motor do Windows, o mesmo laço) que tropeça por alguns segundos volta sozinho. O laço
 * tenta de novo em segundos com backoff limitado (nada de 10 min depois de um 404), o log diz o código com amostragem, e
 * o servidor espera o aparelho voltar antes de dizer "não deu".
 */
const ESCOPO = { tenantId: "00000000-0000-4000-8000-0000000000a1", pessoaId: "00000000-0000-4000-8000-0000000000b1" };
const OUTRA = { tenantId: ESCOPO.tenantId, pessoaId: "00000000-0000-4000-8000-0000000000b2" };
const MAQ = "00000000-0000-4000-8000-0000000000c1";
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function ate(fn: () => boolean, ms = 3_000): Promise<void> {
  const fim = Date.now() + ms;
  while (!fn()) { if (Date.now() > fim) throw new Error("não aconteceu a tempo"); await esperar(2); }
}
const motor = new Proxy({} as MotorNavegador, { get: (_t, op: string) => (op === "then" ? undefined : async () => undefined) });

let lacos: NavegadorDaMaquina[] = [];
let linhas: Record<string, unknown>[] = [];
afterEach(() => { for (const l of lacos) l.parar(); lacos = []; definirDestinoDoLog(null); linhas = []; });
function ouvirLog(): void { definirDestinoDoLog((l) => { linhas.push(JSON.parse(l) as Record<string, unknown>); }); }
const eventos = (nome: string) => linhas.filter((l) => l.evento === nome);

describe("a espera depois de uma puxada que falhou (NOD-502)", () => {
  it("começa em 1 s, dobra a cada falha seguida e para no teto (30 s; 60 s para o 404); nunca 10 min", () => {
    const sem = () => 0;
    expect([1, 2, 3, 4, 5, 6, 7, 50].map((n) => esperaDaPuxada(n, "servidor_fora", sem))).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
    expect([1, 6, 7, 8, 500].map((n) => esperaDaPuxada(n, "sem_rota", sem))).toEqual([1_000, 32_000, 60_000, 60_000, 60_000]);
    // O espalhamento (até 20%) nunca passa do teto.
    expect(esperaDaPuxada(1, "servidor_fora", () => 1)).toBe(1_200);
    expect(esperaDaPuxada(40, "servidor_fora", () => 1)).toBe(ESPERA_PUXADA_MAX_MS);
    expect(esperaDaPuxada(40, "sem_rota", () => 1)).toBe(ESPERA_SEM_ROTA_MAX_MS);
    expect(Math.max(...Array.from({ length: 100 }, (_, i) => esperaDaPuxada(i + 1, "sem_rota")))).toBeLessThan(10 * 60_000);
  });
});

describe("o laço do navegador na máquina (NOD-502)", () => {
  it("404 transitório: tenta de novo em segundos, não em 10 min", async () => {
    const sonos: number[] = [];
    const canal: CanalNavegadorDaMaquina = { puxar: async () => "sem_rota", resultado: async () => true, vivo: async () => null };
    lacos.push(iniciarNavegadorDaMaquina({ canal, motor: async () => motor, aleatorio: () => 0, dormir: async (ms) => { sonos.push(ms); await esperar(2); } }));
    await ate(() => sonos.length >= 3);
    expect(sonos.slice(0, 3)).toEqual([1_000, 2_000, 4_000]);
  });

  it("cada falha vai ao log com o código, amostrada (a primeira e no máximo uma por minuto), e a volta também", async () => {
    ouvirLog();
    let agora = 0;
    let falhar = true;
    let puxadas = 0;
    const canal: CanalNavegadorDaMaquina = {
      // QA do PR #421: a puxada vazia cede o laço de eventos, como a de verdade (sem o intervalo mínimo, travaria o teste).
      puxar: async (): Promise<unknown[] | FalhaPuxadaNavegador> => { puxadas++; if (falhar) return { falha: "servidor_fora" }; await esperar(0); return []; },
      resultado: async () => true, vivo: async () => null,
    };
    lacos.push(iniciarNavegadorDaMaquina({ canal, motor: async () => motor, agora: () => agora, aleatorio: () => 0, dormir: async (ms) => { agora += ms; await esperar(1); } }));
    // 30 falhas: 1+2+4+8+16 s e depois 30 s cada = ~12 min de relógio falso.
    await ate(() => puxadas >= 30);
    falhar = false;
    await ate(() => eventos("navegador_puxar_voltou").length === 1);
    const falhas = eventos("navegador_puxar_falhou");
    expect(falhas[0]).toMatchObject({ nivel: "aviso", codigo: "servidor_fora", seguidas: 1, espera_ms: 1_000 });
    // Uma linha por minuto de relógio, não uma por falha.
    expect(falhas.length).toBeGreaterThan(5);
    expect(falhas.length).toBeLessThan(20);
    expect(falhas.at(-1)).toMatchObject({ codigo: "servidor_fora", sem_log: expect.any(Number) });
    expect(eventos("navegador_puxar_voltou")[0]).toMatchObject({ seguidas: expect.any(Number), fora_ms: expect.any(Number) });
    // Uma exceção do canal também vira código (não some num catch mudo).
    linhas = [];
    const quebra: CanalNavegadorDaMaquina = { puxar: async () => { throw new Error("x"); }, resultado: async () => true, vivo: async () => null };
    lacos.push(iniciarNavegadorDaMaquina({ canal: quebra, motor: async () => motor, dormir: async () => { await esperar(2); } }));
    await ate(() => eventos("navegador_puxar_falhou").some((l) => l.codigo === "excecao"));
  });

  it("puxada vazia que volta na hora (servidor drenando): espera o intervalo mínimo, sem laço quente", async () => {
    const sonos: number[] = [];
    let puxadas = 0;
    // QA do PR #421: a puxada cede o laço de eventos (como a de verdade). Sem isso, um laço sem o intervalo mínimo girava só
    // em microtarefas e o teste travava em vez de falhar.
    const canal: CanalNavegadorDaMaquina = { puxar: async () => { puxadas++; await esperar(0); return []; }, resultado: async () => true, vivo: async () => null };
    lacos.push(iniciarNavegadorDaMaquina({ canal, motor: async () => motor, agora: () => 0, dormir: async (ms) => { sonos.push(ms); await esperar(2); } }));
    await ate(() => puxadas >= 3);
    expect(sonos.slice(0, 2)).toEqual([PUXADA_VAZIA_MINIMA_MS, PUXADA_VAZIA_MINIMA_MS]);
  });

  // Regression: QA do PR #421 (2026-12-01) — pela ponte HTTP real, a rede caída e o 5xx viravam só `servidor_fora`: o log
  // não dizia se era DNS, conexão recusada, TLS ou o proxy respondendo 502.
  it("pela ponte HTTP real, o log da falha leva o detalhe (o código do sistema ou o status HTTP), nunca a mensagem", async () => {
    ouvirLog();
    for (const [falhar, detalhe] of [
      [async () => { throw new TypeError("fetch failed", { cause: Object.assign(new Error("getaddrinfo ENOTFOUND nod.exemplo.com"), { code: "ENOTFOUND" }) }); }, "ENOTFOUND"],
      [async () => new Response("bad gateway", { status: 502 }), "http_502"],
    ] as const) {
      linhas = [];
      const cliente = criarPonteHttp({ url: "https://nod.exemplo.com", chave: "k", versao: "1.0.0-rc.16", fetchImpl: falhar as typeof fetch });
      const laco = iniciarNavegadorDaMaquina({ canal: cliente.navegador, motor: async () => motor, aleatorio: () => 0, dormir: async () => { await esperar(2); } });
      lacos.push(laco);
      await ate(() => eventos("navegador_puxar_falhou").length > 0);
      laco.parar();
      expect(eventos("navegador_puxar_falhou")[0]).toMatchObject({ codigo: "servidor_fora", detalhe });
      expect(JSON.stringify(linhas)).not.toContain("getaddrinfo");
    }
  });

  for (const plataforma of ["darwin", "win32"] as const) {
    it(`long-poll interrompido (${plataforma}): sai da presença por menos de ~1 min, o servidor espera e o vê voltar`, async () => {
      let agora = 1_000_000;
      const servidor = criarCanalNavegador({ agora: () => agora });
      let interrompido = false;
      let tentativas = 0;
      const canal: CanalNavegadorDaMaquina = {
        puxar: async () => {
          // Revisão do PR #421: os dois códigos alternados, sem sorteio (o teste não pode mudar de caminho a cada rodada).
          if (interrompido) return ++tentativas % 2 ? "sem_rota" : { falha: "servidor_fora" };
          servidor.presenca(ESCOPO, MAQ, { plataforma, nome: plataforma === "win32" ? "PC" : "Mac" });
          await esperar(1);
          return servidor.puxar(ESCOPO, MAQ);
        },
        resultado: async () => true, vivo: async () => null,
      };
      // O relógio só anda quando o teste solta o sono do laço: cada passo é uma tentativa, sem corrida com o relógio real.
      let sono: { ms: number; soltar: () => void } | null = null;
      const dormir = (ms: number) => new Promise<void>((soltar) => { agora += ms; sono = { ms, soltar }; });
      const soltarSono = async (): Promise<void> => { await ate(() => sono !== null); const s = sono!; sono = null; s.soltar(); };
      const laco = iniciarNavegadorDaMaquina({ canal, motor: async () => motor, agora: () => agora, aleatorio: () => 0, dormir });
      lacos.push(laco);
      try {
        await ate(() => servidor.ligada(ESCOPO, MAQ) && sono !== null);
        const caiuEm = agora;
        interrompido = true;
        // Revisão do PR #421: fora tempo bastante para sair da presença (45 s), mas menos de ~1 min de tentativas (1 + 2 + 4
        // + 8 + 16 + 30 s). Antes o teste parava em ~5 s, com o aparelho ainda "ligado", e a espera do servidor voltava na
        // hora sem nunca acordar pela presença.
        for (;;) {
          await ate(() => sono !== null);
          if (agora - caiuEm >= PRESENCA_MS) break;
          await soltarSono();
        }
        expect(servidor.ligada(ESCOPO, MAQ)).toBe(false);
        // Saiu da presença há pouco: o lugar o lê como reconectando (recentes), não como desligado nem app velho.
        expect(servidor.recentes(ESCOPO, PRESENCA_MS + RECONEXAO_MS).map((m) => m.plataforma)).toEqual([plataforma]);
        // O servidor espera o aparelho: nada resolve enquanto ele não puxar de novo.
        let voltou: boolean | null = null;
        const espera = servidor.esperarAparelho(ESCOPO, 30_000).then((v) => { voltou = v; return v; });
        await esperar(5);
        expect(voltou).toBeNull();
        interrompido = false;
        await soltarSono();
        expect(await espera).toBe(true);
        // A volta veio na tentativa seguinte, dentro da janela de reconexão (antes, o 404 dormia 10 min e o servidor dizia
        // "atualize o app").
        expect(agora - caiuEm).toBeLessThan(PRESENCA_MS + RECONEXAO_MS);
        expect(servidor.ligadas(ESCOPO).map((m) => m.plataforma)).toEqual([plataforma]);
      } finally {
        laco.parar();
        (sono as { soltar: () => void } | null)?.soltar();
      }
    });
  }
});

describe("o canal espera o aparelho voltar (NOD-502)", () => {
  it("acorda na presença do Mac/PC da pessoa; máquina sempre ligada (Linux) ou outra pessoa não acordam; o prazo devolve false", async () => {
    let agora = 0;
    const canal = criarCanalNavegador({ agora: () => agora });
    // Ninguém puxou: espera; a VM (linux) e o Mac de outra pessoa não contam.
    const esperando = canal.esperarAparelho(ESCOPO, 5_000);
    let voltou: boolean | null = null;
    void esperando.then((v) => { voltou = v; });
    canal.presenca(ESCOPO, "vm", { plataforma: "linux", nome: "vm-sp" });
    canal.presenca(OUTRA, "mac-outra", { plataforma: "darwin", nome: "Mac" });
    await esperar(5);
    expect(voltou).toBeNull();
    canal.presenca(ESCOPO, MAQ, { plataforma: "win32", nome: "PC" });
    expect(await esperando).toBe(true);
    // Já ligado: na hora.
    expect(await canal.esperarAparelho(ESCOPO, 5_000)).toBe(true);
    // Fora da presença e ninguém volta: o prazo devolve false.
    agora += PRESENCA_MS + 1;
    expect(await canal.esperarAparelho(ESCOPO, 10)).toBe(false);
    expect(await canal.esperarAparelho(ESCOPO, 0)).toBe(false);
  });

  it("recentes: quem puxou dentro da janela, ligado ou não; fora dela, não", () => {
    let agora = 0;
    const canal = criarCanalNavegador({ agora: () => agora });
    canal.presenca(ESCOPO, MAQ, { plataforma: "darwin", nome: "Mac" });
    agora += PRESENCA_MS + 10_000;
    expect(canal.ligadas(ESCOPO)).toEqual([]);
    expect(canal.recentes(ESCOPO, PRESENCA_MS + 60_000).map((m) => m.maquinaId)).toEqual([MAQ]);
    expect(canal.recentes(OUTRA, PRESENCA_MS + 60_000)).toEqual([]);
    agora += 60_000;
    expect(canal.recentes(ESCOPO, PRESENCA_MS + 60_000)).toEqual([]);
  });
});

/**
 * Host do sandbox de lote. O QuickJS vive num `worker_threads` descartável: código síncrono (inclusive operações
 * nativas do WASM, como conversão de BigInt) nunca ocupa a thread HTTP. O host encerra o worker pelo uso ativo da
 * thread e pelo prazo de parede, portanto o teto continua firme mesmo quando o interrupt handler do QuickJS não roda.
 */
import { Worker } from "node:worker_threads";
import type { LimitesDoLote } from "../../domain/navegador-lote.ts";
import type { ParadaDoSandbox, RespostaDaChamada, ResultadoDoSandbox } from "./sandbox-lote-core.ts";

export type { ParadaDoSandbox, RespostaDaChamada, ResultadoDoSandbox } from "./sandbox-lote-core.ts";

export type EntradaDoSandbox = {
  codigo: string;
  nomes: Readonly<Record<string, string>>;
  chamar: (ferramenta: string, args: Record<string, unknown>) => Promise<RespostaDaChamada>;
  limites: LimitesDoLote;
  agora?: () => number;
};

type MensagemDoWorker =
  | { tipo: "executando" }
  | { tipo: "chamar"; id: number; ferramenta: string; args: Record<string, unknown> }
  | { tipo: "resultado"; resultado: ResultadoDoSandbox }
  | { tipo: "falha"; erro: { nome?: string; mensagem: string } };

const INTERVALO_CPU_MS = 5;

export async function rodarNoSandbox(e: EntradaDoSandbox): Promise<ResultadoDoSandbox> {
  const agora = e.agora ?? Date.now;
  let prazoEm = Number.POSITIVE_INFINITY;
  const worker = new Worker(new URL("./sandbox-lote-worker.ts", import.meta.url), {
    workerData: { codigo: e.codigo, nomes: e.nomes, limites: e.limites },
    resourceLimits: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8, stackSizeMb: 2 },
  });

  let terminou = false;
  let executando = false;
  let cpuInicial = 0;
  let cpuMs = 0;
  let chamadas = 0;
  let chamadaEmCurso: Promise<void> | null = null;
  let prazo: NodeJS.Timeout | null = null;
  let resolver!: (resultado: ResultadoDoSandbox) => void;
  let rejeitar!: (erro: unknown) => void;
  const resultado = new Promise<ResultadoDoSandbox>((resolve, reject) => { resolver = resolve; rejeitar = reject; });

  const falha = (parada: ParadaDoSandbox, mensagem: string): ResultadoDoSandbox => ({
    ok: false,
    parada,
    mensagem,
    logs: [],
    cpuMs: Math.round(cpuMs),
    chamadas,
  });

  const encerrar = async (r: ResultadoDoSandbox): Promise<void> => {
    if (terminou) return;
    terminou = true;
    if (prazo) clearTimeout(prazo);
    clearInterval(vigiaCpu);
    await worker.terminate();
    // Uma ação já entregue ao portão termina antes de o lote responder; assim a próxima ferramenta não corre junto.
    if (chamadaEmCurso) await chamadaEmCurso;
    resolver(r);
  };

  const pararPorPrazo = () => {
    void encerrar(falha("limite", `o lote passou de ${Math.round(e.limites.prazoMs / 1000)} s`));
  };
  const vigiaCpu = setInterval(() => {
    if (!executando || terminou) return;
    cpuMs = Math.max(0, worker.performance.eventLoopUtilization().active - cpuInicial);
    if (cpuMs >= e.limites.cpuMs) {
      cpuMs = Math.max(cpuMs, e.limites.cpuMs);
      void encerrar(falha("limite", `o código passou de ${e.limites.cpuMs} ms de CPU (laço sem fim?)`));
    }
  }, INTERVALO_CPU_MS);
  vigiaCpu.unref();

  worker.on("message", (mensagem: MensagemDoWorker) => {
    if (terminou) return;
    if (mensagem.tipo === "executando") {
      cpuInicial = worker.performance.eventLoopUtilization().active;
      executando = true;
      prazoEm = agora() + e.limites.prazoMs;
      // O relógio injetado serve às conferências na borda das chamadas, mas nunca substitui o timer real: o portão
      // passa `agora` também em produção, e um `await new Promise(() => {})` não volta a cruzar nenhuma borda.
      prazo = setTimeout(pararPorPrazo, Math.max(0, e.limites.prazoMs));
      return;
    }
    if (mensagem.tipo === "chamar") {
      if (agora() >= prazoEm) { pararPorPrazo(); return; }
      chamadas++;
      const chamada = e.chamar(mensagem.ferramenta, mensagem.args).then((resposta) => {
        if (terminou) return;
        if (agora() >= prazoEm) { pararPorPrazo(); return; }
        worker.postMessage({ tipo: "resposta", id: mensagem.id, resposta });
      });
      chamadaEmCurso = chamada.then(() => undefined, () => undefined);
      chamada.catch((erro: unknown) => {
        if (terminou) return;
        terminou = true;
        if (prazo) clearTimeout(prazo);
        clearInterval(vigiaCpu);
        void worker.terminate().finally(() => rejeitar(erro));
      });
      return;
    }
    if (mensagem.tipo === "resultado") {
      cpuMs = mensagem.resultado.cpuMs;
      void encerrar(mensagem.resultado);
      return;
    }
    const erro = new Error(mensagem.erro.mensagem);
    erro.name = mensagem.erro.nome ?? "Error";
    terminou = true;
    if (prazo) clearTimeout(prazo);
    clearInterval(vigiaCpu);
    void worker.terminate().finally(() => rejeitar(erro));
  });
  worker.on("error", (erro) => {
    if (terminou) return;
    terminou = true;
    if (prazo) clearTimeout(prazo);
    clearInterval(vigiaCpu);
    rejeitar(erro);
  });
  worker.on("exit", (codigo) => {
    if (terminou) return;
    terminou = true;
    if (prazo) clearTimeout(prazo);
    clearInterval(vigiaCpu);
    rejeitar(new Error(`sandbox_worker_saiu_${codigo}`));
  });

  return resultado;
}

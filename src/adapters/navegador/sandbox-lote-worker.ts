import { parentPort, workerData } from "node:worker_threads";
import {
  rodarNoSandboxNaThread,
  type EntradaDoSandboxNaThread,
  type RespostaDaChamada,
} from "./sandbox-lote-core.ts";

type Dados = Pick<EntradaDoSandboxNaThread, "codigo" | "nomes" | "limites">;
type MensagemDoHost = { tipo: "resposta"; id: number; resposta: RespostaDaChamada };

const porta = parentPort;
if (!porta) throw new Error("sandbox_sem_porta");

let proximoId = 1;
const pendentes = new Map<number, (resposta: RespostaDaChamada) => void>();

porta.on("message", (mensagem: MensagemDoHost) => {
  if (mensagem.tipo !== "resposta") return;
  const resolver = pendentes.get(mensagem.id);
  if (!resolver) return;
  pendentes.delete(mensagem.id);
  resolver(mensagem.resposta);
});

const chamar = (ferramenta: string, args: Record<string, unknown>): Promise<RespostaDaChamada> => {
  const id = proximoId++;
  return new Promise((resolve) => {
    pendentes.set(id, resolve);
    porta.postMessage({ tipo: "chamar", id, ferramenta, args });
  });
};

const dados = workerData as Dados;
try {
  const resultado = await rodarNoSandboxNaThread({
    ...dados,
    chamar,
    prazoExterno: true,
    aoExecutar: () => porta.postMessage({ tipo: "executando" }),
  });
  porta.postMessage({ tipo: "resultado", resultado });
} catch (erro) {
  porta.postMessage({
    tipo: "falha",
    erro: erro instanceof Error ? { nome: erro.name, mensagem: erro.message } : { mensagem: String(erro) },
  });
}

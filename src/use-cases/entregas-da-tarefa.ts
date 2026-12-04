import { ErroDeDominio } from "../domain/erro.ts";
import type { AnexoGuardado } from "../repositories/anexos.repo.ts";
import type { FaixaDoAnexo } from "./anexos.ts";
import { ehUuid } from "./apoio-l7.ts";
import { experimentoLigado } from "./quadro.ts";
import type { CasoDeUso, Deps } from "./tipos.ts";

/**
 * XUM-40: os bytes de um arquivo que o bot entregou num card (as Entregas da tarefa aberta). A mesma conferência da leitura
 * dos comentários (verComentarios): o quadro ligado, a tarefa num quadro deste bot e da pessoa (RLS), e o anexo preso a
 * ESTA tarefa — o id sozinho não basta, e o anexo de outra conversa, de outra tarefa ou de outra pessoa é nao_encontrado.
 * O que passou do limite (sem bytes) ficou na máquina: não há o que servir.
 */
type Alvo = { agenteId: string; tarefaId: string; anexoId: string };

async function conferirTarefa(deps: Deps, a: Alvo): Promise<void> {
  if (!(await experimentoLigado(deps))) throw new ErroDeDominio("nao_permitido", { cause: "experimento quadro desligado" });
  const t = ehUuid(a.tarefaId) ? await deps.repos.quadros.tarefa(a.tarefaId) : null;
  const q = t ? await deps.repos.quadros.doBot(a.agenteId, t.quadroId) : null;
  if (!q || !(await deps.repos.quadros.tarefas(q.id)).some((x) => x.id === a.tarefaId)) throw new ErroDeDominio("nao_encontrado", { cause: "tarefa fora do quadro" });
}

const daTarefa = (m: AnexoGuardado | null | undefined, a: Alvo): m is AnexoGuardado => !!m && m.quadroTarefaId === a.tarefaId && !m.semBytes;

export const lerEntregaDaTarefa: CasoDeUso<Alvo, { meta: AnexoGuardado; bytes: Buffer }> = async (deps, input) => {
  if (!ehUuid(input.anexoId)) throw new ErroDeDominio("nao_encontrado", { cause: "anexo" });
  await conferirTarefa(deps, input);
  const r = await deps.repos.anexos.conteudo(input.anexoId);
  if (!r || !daTarefa(r.meta, input)) throw new ErroDeDominio("nao_encontrado", { cause: "anexo" });
  return { data: r };
};

/** O Range do player de vídeo (a mesma regra de `lerFaixaDoAnexo`): a fatia, "invalida" (416) ou null (o arquivo inteiro). */
export const lerFaixaDaEntrega: CasoDeUso<
  Alvo & { faixa: (total: number) => { inicio: number; fim: number } | "invalida" | null },
  FaixaDoAnexo | { invalida: number } | null
> = async (deps, input) => {
  if (!ehUuid(input.anexoId)) throw new ErroDeDominio("nao_encontrado", { cause: "anexo" });
  await conferirTarefa(deps, input);
  const meta = await deps.repos.anexos.buscar(input.anexoId);
  if (!daTarefa(meta, input)) throw new ErroDeDominio("nao_encontrado", { cause: "anexo" });
  const f = input.faixa(meta.tamanho);
  if (f === null) return { data: null };
  if (f === "invalida") return { data: { invalida: meta.tamanho } };
  const pedaco = await deps.repos.anexos.faixa(meta.id, f.inicio, f.fim);
  if (!pedaco) throw new ErroDeDominio("nao_encontrado", { cause: "anexo" });
  return { data: { meta, bytes: pedaco, faixa: { ...f, total: meta.tamanho } } };
};

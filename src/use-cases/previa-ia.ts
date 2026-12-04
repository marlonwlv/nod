import type { IdHarness } from "../contracts/harness.ts";
import type { IasDaPessoa } from "../contracts/inteligencia.ts";
import { ErroDeDominio } from "../domain/erro.ts";
import { resolverHarness } from "../domain/harness.ts";
import { iasNoLimite, inteligenciaDoAgente, ordemCompleta, ordemEfetiva } from "../domain/inteligencia.ts";
import { contasDaMaquinaDe, escolherContaDoTurno, lerContas } from "./contas-do-turno.ts";
import type { Deps } from "./tipos.ts";

/** Definido em 2026-12-02: sem alvo, só há prévia se todas as máquinas elegíveis concordarem. */
export async function previasIa(deps: Deps, prontos: Readonly<Record<string, readonly IdHarness[]>>, preferido?: IdHarness | null, maquinaLocal?: string | null): Promise<NonNullable<IasDaPessoa["previas"]>> {
  const [agentes, preferencias, contas] = await Promise.all([deps.repos.agentes.listar(), deps.repos.preferencias.buscar(), lerContas(deps)]);
  const agora = deps.agora();
  const resultado: NonNullable<IasDaPessoa["previas"]> = {};
  for (const agente of agentes) {
    if (agente.ownerId !== deps.escopo.pessoaId) continue;
    const i = inteligenciaDoAgente(agente);
    const alvo = [agente.maquinaId, preferencias.maquinaPadraoId].find((id) => id && contas.chaves.some((c) => c.id === id && c.revogadaEm === null && c.papel !== "computador"));
    const maquinas = alvo ? [alvo] : maquinaLocal ? [maquinaLocal] : Object.keys(prontos);
    const escolhas = maquinas.map((maquina) => {
      const visao = contasDaMaquinaDe(contas, maquina, agora);
      const fila = escolherContaDoTurno(visao, i.ordem, agora);
      const noLimite = [...(fila?.iasSemConta ?? []), ...iasNoLimite(preferencias.iasNoLimite, agora).filter((ia) => !fila || !(ia in fila.porIa))];
      try {
        const escolha = resolverHarness({ harness: agente.harness, modelo: agente.modelo, escolhas: i.escolhas, prontos: prontos[maquina] ?? [],
          ordem: fila ? ordemCompleta([...(preferido ? [preferido] : []), ...fila.ordemIas, ...ordemEfetiva({ doBot: i.ordem, daPessoa: preferencias.ordemIas ?? null })])
            : ordemEfetiva({ doBot: i.ordem, daPessoa: preferencias.ordemIas ?? null, preferido }),
          noLimite,
        });
        return noLimite.includes(escolha.harness) ? null : escolha;
      } catch (e) {
        if (e instanceof ErroDeDominio && e.codigo === "executor_indisponivel") return null;
        throw e;
      }
    });
    const primeira = escolhas[0] ?? null;
    resultado[agente.id] = {
      configuracao: JSON.stringify([agente.harness, agente.modelo, agente.inteligencia, agente.maquinaId]),
      escolha: primeira && escolhas.every((e) => e?.harness === primeira.harness && e.modelo === primeira.modelo) ? primeira : null,
    };
  }
  return resultado;
}

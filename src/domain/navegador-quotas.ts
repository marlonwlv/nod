/**
 * XUM-61: quotas do navegador remoto. A decisão é pura: o portão mantém o ciclo de vida e entrega apenas os Chromes vivos.
 * A mesma sessão pode continuar em outro turno sem consumir outra vaga; tarefa significa o trabalho do quadro/frente
 * quando existe e, fora dele, o próprio turno.
 *
 * O Mac e a máquina sempre ligada da pessoa (`daPessoa`) são dela: não entram nas cotas de pessoa nem de host, que
 * protegem o host que o nod divide (o servidor). A cota da tarefa vale em qualquer lugar.
 */
export type UsoNavegador = {
  agenteId: string;
  pessoaId: string;
  tarefaId: string | null;
  host: string;
  daPessoa: boolean;
};

export type LimitesNavegador = {
  porPessoa: number;
  porTarefa: number;
  porHost: number;
};

export type CotaNavegadorExcedida = "pessoa" | "tarefa" | "host";

const contar = (usos: readonly UsoNavegador[], predicado: (uso: UsoNavegador) => boolean): number => usos.reduce((n, uso) => n + Number(predicado(uso)), 0);

/** Devolve a primeira dimensão cheia, da mais específica para a capacidade física do host. */
export function cotaNavegadorExcedida(usos: readonly UsoNavegador[], candidato: UsoNavegador, limites: LimitesNavegador): CotaNavegadorExcedida | null {
  const outros = usos.filter((uso) => uso.agenteId !== candidato.agenteId);
  if (candidato.tarefaId && contar(outros, (uso) => uso.tarefaId === candidato.tarefaId) >= limites.porTarefa) return "tarefa";
  if (candidato.daPessoa) return null;
  if (contar(outros, (uso) => !uso.daPessoa && uso.pessoaId === candidato.pessoaId) >= limites.porPessoa) return "pessoa";
  if (contar(outros, (uso) => uso.host === candidato.host) >= limites.porHost) return "host";
  return null;
}

/** A resposta ao bot sem vaga: diz qual cota encheu, para ele não repetir em laço nem dizer que o navegador quebrou. */
export function respostaNaFila(cota: CotaNavegadorExcedida): { estado: "na_fila"; cota: CotaNavegadorExcedida; instrucao: string } {
  const porque = cota === "tarefa"
    ? "Esta tarefa já tem um navegador em uso por outro bot."
    : cota === "pessoa"
      ? "A pessoa já está no limite de navegadores abertos ao mesmo tempo."
      : "Os navegadores deste host estão todos em uso agora.";
  return { estado: "na_fila", cota, instrucao: `${porque} Nada foi executado. Siga com o que dá sem o navegador e tente de novo em 30 s; não diga que o navegador quebrou.` };
}

/** XUM-61: o que a pessoa lê na faixa do painel enquanto o bot espera a vaga (o bot lê `respostaNaFila`). */
export function avisoDaFila(cota: CotaNavegadorExcedida, limites: LimitesNavegador): string {
  if (cota === "tarefa") return "Outro bot desta tarefa já está usando um navegador. Este espera a vez e segue sozinho quando ele terminar.";
  if (cota === "pessoa") {
    return limites.porPessoa === 1
      ? "Você já tem um navegador aberto no nod. Este espera ele terminar ou pausar."
      : `Você já tem ${limites.porPessoa} navegadores abertos no nod ao mesmo tempo. Este espera um terminar ou pausar.`;
  }
  return limites.porHost === 1 ? "O navegador do nod está em uso agora. Este espera a vaga." : `Os ${limites.porHost} navegadores do nod estão em uso agora. Este espera uma vaga.`;
}

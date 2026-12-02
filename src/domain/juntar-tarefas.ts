/**
 * NOD-516 (definido em 2026-12-02): juntar tarefas. Puro. A que fica recebe, no fim da descrição, o título, a descrição e
 * os comentários de cada uma que entra nela; as outras são canceladas com o motivo "juntada em <código>". É texto que já
 * estava no quadro (nada novo do bot), e a proveniência anda com ele: se algo era de fora, a que fica passa a ser.
 */

/** O que entra na tarefa que fica, de cada uma que é juntada. */
export type TarefaQueEntra = {
  codigo: string;
  titulo: string;
  descricao: string;
  comentarios: readonly { autor: string | null; texto: string }[];
};

/** Quantos comentários de cada tarefa entram (os mais recentes) e o tamanho de cada um. */
export const LIMITES_DA_JUNCAO = { comentarios: 20, comentario: 600 } as const;

const cortar = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, Math.max(0, max - 1)).trimEnd()}…`);

/** O motivo do cancelamento de cada tarefa juntada (o histórico e o card mostram). */
export const motivoDaJuncao = (codigoQueFica: string) => `juntada em ${codigoQueFica}`;

/**
 * A descrição da tarefa que fica, com as juntadas no fim. `max` é o teto da descrição (LIMITES_QUADRO.descricao): o que
 * passar dele é cortado com "…", sem perder a descrição original (ela vem primeiro).
 */
export function descricaoJuntada(principal: string, outras: readonly TarefaQueEntra[], max: number): string {
  const blocos = outras.map((o) => {
    // Texto puro: a descrição da tarefa é texto na tela (contenteditable plaintext), o "**" do markdown aparecia literal.
    const linhas = [`Juntada de ${o.codigo}: ${o.titulo}`];
    if (o.descricao.trim()) linhas.push("", o.descricao.trim());
    const coms = o.comentarios.filter((c) => c.texto.trim()).slice(-LIMITES_DA_JUNCAO.comentarios);
    if (coms.length) {
      linhas.push("", `Comentários de ${o.codigo}:`);
      for (const c of coms) linhas.push(`- ${c.autor ? `${c.autor}: ` : ""}${cortar(c.texto.trim().replace(/\s*\n\s*/g, " "), LIMITES_DA_JUNCAO.comentario)}`);
    }
    return linhas.join("\n");
  });
  const base = principal.trimEnd();
  return cortar([base, ...blocos].filter(Boolean).join("\n\n---\n"), max);
}

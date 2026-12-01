/**
 * ADR-200, ponto D8 (decisão do Marlon, isolada aqui): o que um turno que nasceu no Slack pode usar. Quem escreve no
 * canal não é o dono; sem esta tabela, um colega pediria "resume o e-mail do Marlon" e a resposta sairia no canal.
 * Trocar a regra é mudar esta tabela e o teste dela (tests/unit/domain/slack-perfil-do-turno.test.ts).
 */
export type RecursoDoTurno = "conectores_pessoais" | "cofre" | "computador" | "navegador_logado";

export const PERFIL_TURNO_SLACK: Readonly<Record<RecursoDoTurno, { liberado: boolean; motivo: string }>> = {
  conectores_pessoais: { liberado: false, motivo: "os apps do dono (Gmail, Drive…) mostrariam dado pessoal num canal" },
  cofre: { liberado: false, motivo: "as chaves e logins do dono não servem a quem escreve no Slack" },
  computador: { liberado: false, motivo: "o computador do bot guarda logins do dono" },
  navegador_logado: { liberado: false, motivo: "o navegador do bot guarda logins do dono" },
};

export function recursoLiberadoNoSlack(recurso: RecursoDoTurno): boolean {
  return PERFIL_TURNO_SLACK[recurso].liberado;
}

/** O aviso da tela "Levar ao Slack", antes de confirmar: o dono sabe o que o bot NÃO faz no canal. */
export function avisoDoPerfilSlack(nomeDoBot: string): string {
  const bloqueados = (Object.keys(PERFIL_TURNO_SLACK) as RecursoDoTurno[]).filter((r) => !recursoLiberadoNoSlack(r));
  if (bloqueados.length === 0) return `No Slack, ${nomeDoBot} usa as mesmas ferramentas que usa com você.`;
  return `No Slack, ${nomeDoBot} responde com o que sabe e pesquisa na web, sem usar os seus apps (Gmail, Drive…), ` +
    "o cofre nem o computador, para nada seu aparecer num canal.";
}

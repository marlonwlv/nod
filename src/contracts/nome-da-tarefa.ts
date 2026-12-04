/**
 * A regra do nome de uma tarefa, a mesma para o modelo (descrição do `abrir_frentes`, do `criar_tarefa` do quadro e o
 * prompt do sistema) e para o servidor (`nomeDaTarefa` em src/domain/trabalho.ts, que corta o que o modelo mandar fora
 * dela). definido em 2026-12-02 (pedido com o print da tela Tarefas): os nomes saíam longos, com prefixo e
 * parênteses, ou eram o começo da fala da pessoa ("Você poderia investigar"), e ninguém achava a tarefa na lista.
 */
export const REGRA_NOME_DA_TAREFA =
  "Nome curto que diz o resultado, como a pessoa procuraria na lista: 2 a 6 palavras, até 40 caracteres (bons: \"Anexos no chat da tarefa\", \"Login expira no celular\", \"Bot do Slack como agente\"). Sem prefixo (\"Épico 1:\", \"Bug:\", o código ADA-12), parênteses, aspas, saudação ou \"você poderia\", e sem copiar o começo da fala da pessoa (ruins: \"Você poderia investigar\", \"É, tem uma tarefa para você\", \"Slack: bot do nod aparece como agente de IA (em Todos os agentes)\"). O servidor corta o que passar disso.";

/**
 * ADR-200, ponto D2 (decisão do Marlon, isolada aqui para trocar sem retrabalho): o Slack só recebe eventos num
 * servidor com endereço público, o modo compartilhado. No servidor do Mac, "Levar ao Slack" recusa e diz o que fazer.
 */
export type ModoServidor = "compartilhado" | "local";

export function slackDisponivel(modo: ModoServidor): boolean {
  return modo === "compartilhado";
}

/** O que a pessoa lê quando o Slack não está disponível aqui: o motivo e o caminho, não só o "não dá". */
export const TEXTO_SLACK_SO_COMPARTILHADO =
  "O Slack precisa de um endereço público para receber as mensagens. Use o nod pelo navegador, onde o seu bot fica " +
  "sempre ligado, ou conecte este Mac a ele em Ajustes › Servidor.";

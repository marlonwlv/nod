/**
 * ADR-200: o que o bot lê quando alguém escreve a ele no Slack. Puro. O texto de quem escreveu e o contexto da thread
 * vêm de fora: a moldura de dado não confiável é posta pelo caso de uso (a função `emoldurar` vem do adapter), aqui só
 * se monta o conteúdo e as regras do canal.
 */
export type ContextoDoSlack = {
  quem: { id: string; nome: string };
  canal: { id: string; nome: string | null; proposito: string; topico: string; dm: boolean };
  /** As mensagens anteriores da thread (no máximo LIMITE_CONTEXTO), sem a atual. */
  anteriores: { quem: string; texto: string }[];
  texto: string;
  temAnexo: boolean;
  linkDaMensagem: string | null;
};

export const LIMITE_CONTEXTO = 30;
const TETO_TEXTO = 8_000;

const cortar = (t: string, teto: number) => (t.length > teto ? `${t.slice(0, teto)}…` : t);

/** A parte de fora, que vai emoldurada: quem escreveu, onde, a thread e o pedido. */
export function conteudoDeFora(c: ContextoDoSlack): string {
  const onde = c.canal.dm ? "por mensagem direta" : `no canal #${c.canal.nome ?? c.canal.id}`;
  const linhas = [`${c.quem.nome} escreveu ${onde}.`];
  if (!c.canal.dm && c.canal.proposito) linhas.push(`Propósito do canal: ${cortar(c.canal.proposito, 300)}`);
  if (!c.canal.dm && c.canal.topico) linhas.push(`Tópico do canal: ${cortar(c.canal.topico, 300)}`);
  if (c.anteriores.length > 0) {
    linhas.push("", "Mensagens anteriores da thread:");
    for (const m of c.anteriores.slice(-LIMITE_CONTEXTO)) linhas.push(`- ${m.quem}: ${cortar(m.texto, 1_000)}`);
  }
  linhas.push("", `Pedido de ${c.quem.nome}:`, cortar(c.texto, TETO_TEXTO));
  if (c.linkDaMensagem) linhas.push("", `Link da mensagem: ${c.linkDaMensagem}`);
  return linhas.join("\n");
}

/** As regras do canal, confiáveis (são do nod, não de quem escreveu). Vão FORA da moldura. */
export function regrasDoCanalSlack(c: Pick<ContextoDoSlack, "temAnexo">): string {
  const regras = [
    "Você está respondendo no Slack. A sua resposta final vai inteira para a thread, em texto; escreva para quem pediu, curto e direto.",
    "Quem escreve no Slack não é o seu dono: não use dados pessoais do dono e não aja em nome dele.",
  ];
  if (c.temAnexo) regras.push("A mensagem veio com um anexo, que você ainda não consegue ler no Slack: diga isso se o anexo for necessário.");
  return regras.join(" ");
}

/** A linha que fica na conversa do bot no nod (B2): quem disse o quê, onde. */
export function linhaDaConversa(c: Pick<ContextoDoSlack, "quem" | "canal" | "texto">): string {
  const onde = c.canal.dm ? "DM" : `#${c.canal.nome ?? c.canal.id}`;
  return `${c.quem.nome} (${onde}): ${cortar(c.texto, TETO_TEXTO)}`;
}

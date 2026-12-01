/**
 * ADR-200: a resposta do bot (markdown) no formato do Slack (mrkdwn), dividida em partes que cabem numa mensagem.
 * Puro. Cobre o que a conversa do nod produz: negrito, itálico, tachado, link, título, lista e bloco de código.
 */
const LIMITE_PARTE = 3500;

function converterLinha(linha: string): string {
  return linha
    // título vira negrito
    .replace(/^#{1,6}\s+(.+)$/, "\uE000$1\uE000")
    // lista com * vira •
    .replace(/^(\s*)[*-]\s+/, "$1• ")
    // link [texto](url) vira <url|texto>
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, "<$2|$1>")
    // negrito **x** ou __x__ vira *x* (marca provisória para não confundir com o itálico)
    .replace(/\*\*([^*]+)\*\*/g, "\uE000$1\uE000")
    .replace(/__([^_]+)__/g, "\uE000$1\uE000")
    // itálico *x* vira _x_
    .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, "$1_$2_")
    // tachado ~~x~~ vira ~x~
    .replace(/~~([^~]+)~~/g, "~$1~")
    .replace(/\uE000/g, "*");
}

/** Escapa &, < e > do texto da pessoa, como o Slack pede; roda ANTES da conversão, que monta os links com < e >. */
function escapar(texto: string): string {
  return texto.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function paraMrkdwn(markdown: string): string {
  const saida: string[] = [];
  let emCodigo = false;
  for (const linha of markdown.replace(/\r\n/g, "\n").split("\n")) {
    if (/^\s*```/.test(linha)) {
      emCodigo = !emCodigo;
      saida.push("```");
      continue;
    }
    if (emCodigo) {
      saida.push(escapar(linha));
      continue;
    }
    // código em linha fica como está (o Slack também usa crase), mas escapado como o bloco: o Slack lê `<!channel>` e
    // `<url|texto>` dentro da crase também, e a fala do bot pode vir de um pedido de fora.
    const partes = linha.split(/(`[^`]+`)/g);
    saida.push(partes.map((p) => (p.startsWith("`") && p.endsWith("`") && p.length > 1 ? escapar(p) : converterLinha(escapar(p)))).join(""));
  }
  return saida.join("\n").trim();
}

/** Divide em partes de até LIMITE_PARTE, preferindo quebrar em parágrafo, depois em linha, sem partir um bloco de código. */
export function dividirEmPartes(texto: string, limite = LIMITE_PARTE): string[] {
  const partes: string[] = [];
  let resto = texto.trim();
  while (resto.length > limite) {
    let corte = resto.lastIndexOf("\n\n", limite);
    if (corte < limite / 2) corte = resto.lastIndexOf("\n", limite);
    if (corte < limite / 2) corte = resto.lastIndexOf(" ", limite);
    if (corte <= 0) corte = limite;
    let parte = resto.slice(0, corte).trimEnd();
    // um bloco de código aberto nesta parte fecha aqui e reabre na próxima
    const cercas = (parte.match(/^```/gm) ?? []).length;
    let reabrir = false;
    if (cercas % 2 === 1) {
      parte += "\n```";
      reabrir = true;
    }
    partes.push(parte);
    resto = (reabrir ? "```\n" : "") + resto.slice(corte).trimStart();
  }
  if (resto.length > 0) partes.push(resto);
  return partes;
}

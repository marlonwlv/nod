/**
 * XUM-40: os arquivos que o bot entregou numa tarefa do quadro, guardados pelo nod (a tabela `anexos`, presa ao card) — e
 * não um link para o branch do GitHub. Dois lugares, o mesmo desenho: as Entregas da lateral (do mais novo ao mais antigo)
 * e o comentário em que o bot entregou (na ordem em que ele listou).
 *
 * - vídeo: o player ali mesmo (`<video controls>`, Range na rota do card) e "Tela cheia";
 * - imagem e gif: a miniatura que abre a tela cheia (a mesma luz do chat, com setas entre as mídias do grupo);
 * - markdown e PDF: o cartão que abre a prévia (o markdown pelo formatador do chat, que escapa tudo; nada de HTML cru);
 * - zip e o resto: o cartão com Baixar;
 * - o que passou do limite (os bytes ficaram na máquina): o cartão "grande demais", sem nada servido.
 *
 * HTML puro; todo texto de fora passa por `esc`. A URL é a da rota do card (confere a tarefa a cada leitura).
 */
import type { AnexoDaTarefa } from "../../src/contracts/anexo.ts";
import { renderCardArquivo, tamanhoHumano } from "../lib/anexos.ts";
import { esc } from "../lib/escape.ts";
import { familiaDoArquivo, iconeDoArquivo } from "../lib/icones-arquivo.ts";
import { duracaoHumana, familiaWeb, LIMITE_WEB, type ItemLuz } from "../lib/midia.ts";

export type OpcoesEntregas = {
  /** A URL dos bytes do anexo (a rota do card). */
  url: (id: string) => string;
  /** A casa da tela cheia (o foco volta ao botão dela depois do redesenho): "ent-<tarefa>" ou "com-<comentário>". */
  casa: string;
  /** Na lateral, o bot que entregou vai na legenda; no comentário, o autor já está no cabeçalho. */
  comAutor?: boolean;
};

const MIB = 1024 * 1024;

const proporcao = (a: Pick<AnexoDaTarefa, "largura" | "altura">, padrao: number): number =>
  a.largura && a.altura ? Math.min(3, Math.max(1 / 3, a.largura / a.altura)) : padrao;

function legenda(a: AnexoDaTarefa, o: OpcoesEntregas, extra = ""): string {
  const partes = [esc(a.nome), ...(extra ? [extra] : []), ...(o.comAutor && a.autorNome ? [esc(a.autorNome)] : [])];
  return `<span class="ta-arq-leg" title="${esc(a.nome)}">${partes.join('<span aria-hidden="true"> · </span>')}</span>`;
}

/** O que passou do limite: os bytes ficaram na máquina do bot; nada é servido. */
function grandeDemais(a: AnexoDaTarefa): string {
  const fam = familiaWeb(a.mime);
  const limite = LIMITE_WEB[fam === "gif" ? "imagem" : fam];
  const icone = iconeDoArquivo(fam === "arquivo" ? familiaDoArquivo(a.mime, a.nome) : fam === "imagem" || fam === "gif" ? "imagem" : "outro");
  const onde = a.maquina ? ` no ${esc(a.maquina.nome)}` : "";
  return `<div class="msg-arquivo alto ta-arq-grande" data-anexo-id="${esc(a.id)}"><div class="msg-arquivo-abrir">${icone}<span class="anexo-info"><b>${esc(a.nome)}</b>` +
    `<span>${esc(tamanhoHumano(a.tamanho))} · passa do limite de ${Math.round(limite / MIB)} MB e ficou na pasta do bot${onde}.</span></span></div></div>`;
}

/** Os arquivos de uma entrega (a lateral ou um comentário). Vazio sem arquivos. */
export function arquivosDaEntrega(arquivos: readonly AnexoDaTarefa[], o: OpcoesEntregas): string {
  if (arquivos.length === 0) return "";
  const luz: ItemLuz[] = [];
  const naLuz = (a: AnexoDaTarefa): number => {
    luz.push({ id: a.id, nome: a.nome, mime: a.mime, url: o.url(a.id), ...(a.largura ? { w: a.largura } : {}), ...(a.altura ? { h: a.altura } : {}), ...(a.duracaoMs !== undefined ? { dur: a.duracaoMs } : {}) });
    return luz.length - 1;
  };
  const itens = arquivos.map((a) => {
    const fam = familiaWeb(a.mime);
    if (a.semBytes) return `<li class="ta-arq">${grandeDemais(a)}</li>`;
    if (fam === "video") {
      const i = naLuz(a);
      const dur = duracaoHumana(a.duracaoMs);
      // #t=0.1: o iOS só desenha o 1º quadro com um instante pedido. preload=metadata: nada de baixar 50 MB ao abrir o card.
      return `<li class="ta-arq ta-arq-video" data-anexo="${esc(a.id)}"><video class="ta-arq-player" src="${esc(o.url(a.id))}#t=0.1" controls preload="metadata" playsinline aria-label="${esc(`Vídeo ${a.nome}`)}" style="--ar:${proporcao(a, 16 / 9).toFixed(4)}"></video>` +
        `<span class="ta-arq-pe">${legenda(a, o, dur ? esc(dur) : "")}<button type="button" class="qd-link ta-arq-cheia" data-act="midia-abrir" data-anexo-id="${esc(a.id)}" data-i="${i}" aria-haspopup="dialog" aria-label="${esc(`Ver ${a.nome} em tela cheia`)}">Tela cheia</button></span></li>`;
    }
    if (fam === "imagem" || fam === "gif") {
      const i = naLuz(a);
      const tam = a.largura && a.altura ? ` width="${a.largura}" height="${a.altura}"` : "";
      return `<li class="ta-arq ta-arq-img" data-anexo="${esc(a.id)}"><button type="button" class="ta-arq-mini" data-act="midia-abrir" data-anexo-id="${esc(a.id)}" data-i="${i}" aria-haspopup="dialog" aria-label="${esc(`Abrir ${a.nome} em tela cheia`)}" style="--ar:${proporcao(a, 16 / 10).toFixed(4)}">` +
        `<img src="${esc(o.url(a.id))}" alt="${esc(`Imagem: ${a.nome}`)}" loading="lazy" decoding="async" draggable="false"${tam} /></button>${legenda(a, o)}</li>`;
    }
    if (fam === "audio") return `<li class="ta-arq ta-arq-audio" data-anexo="${esc(a.id)}"><audio src="${esc(o.url(a.id))}" controls preload="metadata" aria-label="${esc(`Áudio ${a.nome}`)}"></audio>${legenda(a, o)}</li>`;
    // PDF e markdown abrem a prévia (o cartão traz o Baixar); zip e o resto, só o Baixar.
    return `<li class="ta-arq ta-arq-cartao">${renderCardArquivo(a, o.url(a.id))}${o.comAutor && a.autorNome ? `<span class="ta-arq-leg ta-arq-de">${esc(a.autorNome)}</span>` : ""}</li>`;
  }).join("");
  // `.msg-midias` + `data-luz`: o clique em "midia-abrir" abre a mesma tela cheia do chat (web/telas/luz.ts), navegando
  // entre as mídias deste grupo; `data-biblioteca` é a casa para onde o foco volta.
  return `<div class="msg-midias ta-arqs" data-biblioteca="${esc(o.casa)}" data-luz="${esc(JSON.stringify(luz))}"><ul class="ta-arqs-lista">${itens}</ul></div>`;
}

/** O PR do GitHub continua como entrega do tipo link (e os outros links https que o bot deixou nos comentários). */
export type LinkEntregue = { url: string; rotulo: string; autor: string | null };

/**
 * As Entregas da lateral: os arquivos guardados pelo nod (os 4 mais novos) e, embaixo, os links (3; 4 sem arquivos);
 * "ver todos" abre o resto.
 * Os links raw/blob do GitHub para um arquivo que já está nas Entregas (o mesmo nome) não se repetem.
 */
export function corpoDasEntregas(o: { arquivos: readonly AnexoDaTarefa[]; links: readonly LinkEntregue[]; todas: boolean; url: (id: string) => string; tarefaId: string }): { html: string; n: number } {
  const nomes = new Set(o.arquivos.map((a) => a.nome));
  const links = o.links.filter((l) => !(nomes.has(l.rotulo) && /github(?:usercontent)?\.com\//.test(l.url)));
  const n = o.arquivos.length + links.length;
  if (n === 0) return { html: `<p class="qd-lado-vazio">Nada entregue ainda.</p>`, n: 0 };
  const arqs = o.todas ? o.arquivos : o.arquivos.slice(0, 4);
  const lks = o.todas ? links : links.slice(0, o.arquivos.length ? 3 : 4);
  const lista = lks.length
    ? `<ul class="ta-ents">${lks.map((e) => `<li><a class="qd-link" href="${esc(e.url)}" target="_blank" rel="noopener noreferrer" title="${esc(e.url)}">${esc(e.rotulo)}</a>${e.autor ? `<span class="ta-ent-de"> · ${esc(e.autor)}</span>` : ""}</li>`).join("")}</ul>` : "";
  const escondidos = n - arqs.length - lks.length;
  const mais = escondidos > 0 || o.todas
    ? `<button type="button" class="qd-link ta-lado-mais" data-act="entregas-todas" aria-expanded="${o.todas}">${o.todas ? "ver menos" : `ver todos (${n})`}</button>` : "";
  return { html: arquivosDaEntrega(arqs, { url: o.url, casa: `ent-${o.tarefaId}`, comAutor: true }) + lista + mais, n };
}

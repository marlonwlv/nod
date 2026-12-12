/**
 * XUM-85: o vídeo entregue toca ali mesmo, no card da tarefa. O quadro regrava a tarefa com innerHTML a cada mudança (o
 * passo novo do run, o comentário que chega, o relógio dos minutos) e o <video> recriado voltaria ao começo, parado.
 * Aqui o desenho guarda os players que já estão na tela e, no HTML novo, devolve o MESMO nó no lugar do novo (pela
 * chave `data-video` e pela mesma `src`): tocando, pausado no meio ou com o volume mudado, ele segue como estava. Tirar e
 * pôr de volta na mesma tarefa (sem esperar um "estado estável") não pausa a mídia (HTML, "media element removal").
 *
 * A tela cheia é diferente: tirar do documento o elemento em tela cheia sai dela na hora. Com um vídeo da tarefa em tela
 * cheia, o desenho espera (`emTelaCheia`) e roda quando a pessoa volta (o `fullscreenchange`).
 */

const SELETOR = "video[data-video]";

type Guardados = Map<string, HTMLVideoElement>;

/** Os players da tarefa que estão na tela agora, pela chave (`com-<anexo>` no comentário, `ent-<anexo>` na lateral). */
export function guardarVideos(raiz: ParentNode): Guardados {
  const g: Guardados = new Map();
  for (const v of raiz.querySelectorAll<HTMLVideoElement>(SELETOR)) {
    const k = v.dataset["video"];
    if (k && !g.has(k)) g.set(k, v);
  }
  return g;
}

/** No HTML novo, cada player com a mesma chave e a mesma `src` volta a ser o nó de antes (com o estado dele). */
export function devolverVideos(raiz: ParentNode, guardados: Guardados): number {
  if (guardados.size === 0) return 0;
  let n = 0;
  for (const novo of raiz.querySelectorAll<HTMLVideoElement>(SELETOR)) {
    const velho = guardados.get(novo.dataset["video"] ?? "");
    if (!velho || velho === novo || velho.getAttribute("src") !== novo.getAttribute("src")) continue;
    guardados.delete(novo.dataset["video"] ?? "");
    novo.replaceWith(velho);
    n++;
  }
  return n;
}

/** Um player desta raiz está em tela cheia (o desenho espera para não tirá-lo dela). */
export function emTelaCheia(raiz: Node, doc: Pick<Document, "fullscreenElement"> & { webkitFullscreenElement?: Element | null }): boolean {
  const el = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
  return !!el && raiz.contains(el);
}

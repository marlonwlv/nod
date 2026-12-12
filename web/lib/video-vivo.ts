/**
 * XUM-85: o vídeo entregue toca ali mesmo, no card da tarefa. O quadro regrava a tarefa com innerHTML a cada mudança (o
 * passo novo do run, o comentário que chega, o relógio dos minutos) e o <video> recriado voltaria ao começo, parado.
 * Aqui o desenho guarda os players que já estão na tela e, no HTML novo, devolve o MESMO nó no lugar do novo (pela
 * chave `data-video` e pela mesma `src`): tocando, pausado no meio ou com o volume mudado, ele segue como estava. Tirar e
 * pôr de volta na mesma tarefa (sem esperar um "estado estável") não pausa a mídia (HTML, "media element removal").
 * Tirar do documento tira o foco: o player focado (quem usa o teclado: espaço pausa, setas avançam) volta a tê-lo.
 *
 * A tela cheia é diferente: tirar do documento o elemento em tela cheia sai dela na hora. Com um vídeo da tarefa em tela
 * cheia, o desenho espera (`emTelaCheia`) e roda quando a pessoa volta (`aoSairDaTelaCheia`). No iPhone o ⛶ é a tela
 * cheia nativa do vídeo (`webkitEnterFullscreen`), que não aparece em `fullscreenElement`: conta o
 * `webkitDisplayingFullscreen` do próprio vídeo e o `webkitendfullscreen` dele.
 */

const SELETOR = "video[data-video]";

type Guardados = { porChave: Map<string, HTMLVideoElement>; focado: HTMLVideoElement | null };
type VideoWebkit = HTMLVideoElement & { webkitDisplayingFullscreen?: boolean };

/** Os players da tarefa que estão na tela agora, pela chave (`com-<anexo>` no comentário, `ent-<anexo>` na lateral). */
export function guardarVideos(raiz: ParentNode & Node): Guardados {
  const porChave = new Map<string, HTMLVideoElement>();
  for (const v of raiz.querySelectorAll<HTMLVideoElement>(SELETOR)) {
    const k = v.dataset["video"];
    if (k && !porChave.has(k)) porChave.set(k, v);
  }
  const ativo = raiz.ownerDocument?.activeElement ?? null;
  const focado = [...porChave.values()].find((v) => v === ativo) ?? null;
  return { porChave, focado };
}

/**
 * No HTML novo, cada player com a mesma chave e a mesma `src` volta a ser o nó de antes (com o estado dele). O que tinha o
 * foco volta a tê-lo, sem rolar (o desenho cuida da rolagem).
 */
export function devolverVideos(raiz: ParentNode & Node, guardados: Guardados): number {
  const { porChave, focado } = guardados;
  if (porChave.size === 0) return 0;
  let n = 0;
  for (const novo of raiz.querySelectorAll<HTMLVideoElement>(SELETOR)) {
    const velho = porChave.get(novo.dataset["video"] ?? "");
    if (!velho || velho === novo || velho.getAttribute("src") !== novo.getAttribute("src")) continue;
    porChave.delete(novo.dataset["video"] ?? "");
    novo.replaceWith(velho);
    n++;
  }
  if (focado && focado.isConnected && raiz.ownerDocument?.activeElement !== focado) focado.focus({ preventScroll: true });
  return n;
}

/** O player focado antes do desenho (quem restaura o foco do quadro deixa este com o `devolverVideos`). */
export function videoFocado(guardados: Guardados): boolean {
  return guardados.focado !== null;
}

/** Um player desta raiz está em tela cheia (o desenho espera para não tirá-lo dela). */
export function emTelaCheia(raiz: ParentNode & Node, doc: Pick<Document, "fullscreenElement"> & { webkitFullscreenElement?: Element | null }): boolean {
  const el = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
  if (el && raiz.contains(el)) return true;
  // iPhone: a tela cheia nativa do vídeo não passa pela API do documento.
  for (const v of raiz.querySelectorAll<VideoWebkit>(SELETOR)) if (v.webkitDisplayingFullscreen === true) return true;
  return false;
}

/**
 * Chama `fn` uma vez, na próxima saída (ou troca) de tela cheia: o `fullscreenchange` do documento, o com prefixo e o
 * `webkitendfullscreen` do vídeo do iPhone (que não sobe: escutado na captura). Devolve o cancelar.
 */
export function aoSairDaTelaCheia(doc: Pick<Document, "addEventListener" | "removeEventListener">, fn: () => void): () => void {
  const tipos = ["fullscreenchange", "webkitfullscreenchange", "webkitendfullscreen"] as const;
  const cancelar = (): void => { for (const t of tipos) doc.removeEventListener(t, sair, true); };
  function sair(): void { cancelar(); fn(); }
  for (const t of tipos) doc.addEventListener(t, sair, true);
  return cancelar;
}

/**
 * A linha do vídeo nas Entregas da lateral (abre e fecha o player) focada volta a ter o foco depois do desenho, que a
 * recria (o clique abre o player e o desenho pode vir depois do gesto; o frame também regrava). Sem isso o foco caía no
 * body. O id só vira seletor no formato de um id.
 */
export function seletorDaLinhaDoVideo(el: { dataset: Record<string, string | undefined> }): string | null {
  if (el.dataset["act"] !== "entrega-tocar") return null;
  const id = el.dataset["anexoId"];
  return id && /^[A-Za-z0-9-]{1,64}$/.test(id) ? `[data-act="entrega-tocar"][data-anexo-id="${id}"]` : null;
}

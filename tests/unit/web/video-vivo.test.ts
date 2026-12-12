// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { aoSairDaTelaCheia, devolverVideos, emTelaCheia, guardarVideos, seletorDaLinhaDoVideo, videoFocado } from "../../../web/lib/video-vivo.ts";

/**
 * XUM-85: o vídeo da tarefa toca ali mesmo, e o quadro regrava a tarefa com innerHTML a cada mudança. O player que já
 * está na tela volta a ser o mesmo nó no HTML novo (segue tocando, no mesmo ponto); com outra src, é o novo.
 */
const player = (chave: string, src: string): string => `<video class="ta-arq-player" data-video="${chave}" src="${src}#t=0.1" controls></video>`;

describe("o vídeo da tarefa atravessa o redesenho (XUM-85)", () => {
  it("o mesmo nó volta no lugar do novo, com o estado dele; os outros nós do HTML são os novos", () => {
    const raiz = document.createElement("div");
    raiz.innerHTML = `<p>há 1 min</p>${player("com-c1:v1", "/a/v1")}`;
    const antes = raiz.querySelector("video")!;
    antes.dataset["marca"] = "tocando";
    const g = guardarVideos(raiz);
    raiz.innerHTML = `<p>há 2 min</p>${player("com-c1:v1", "/a/v1")}`;
    expect(devolverVideos(raiz, g)).toBe(1);
    expect(raiz.querySelector("video")).toBe(antes);
    expect(raiz.querySelector("video")!.dataset["marca"]).toBe("tocando");
    expect(raiz.querySelector("p")!.textContent).toBe("há 2 min");
  });

  it("outra src ou outra chave: fica o player novo (o arquivo mudou, ou é outro lugar)", () => {
    const raiz = document.createElement("div");
    raiz.innerHTML = player("com-c1:v1", "/a/v1") + player("ent-t1:v1", "/a/v1");
    const [com, ent] = [...raiz.querySelectorAll("video")];
    const g = guardarVideos(raiz);
    raiz.innerHTML = player("com-c1:v1", "/a/v1?tentativa=2") + player("ent-t1:v2", "/a/v2");
    expect(devolverVideos(raiz, g)).toBe(0);
    const [a, b] = [...raiz.querySelectorAll("video")];
    expect(a).not.toBe(com);
    expect(b).not.toBe(ent);
  });

  it("a mesma chave no comentário e na lateral não se confunde: cada um volta para o seu lugar", () => {
    const raiz = document.createElement("div");
    raiz.innerHTML = `<section id="c">${player("com-c1:v1", "/a/v1")}</section><section id="e">${player("ent-t1:v1", "/a/v1")}</section>`;
    const com = raiz.querySelector("#c video");
    const ent = raiz.querySelector("#e video");
    const g = guardarVideos(raiz);
    raiz.innerHTML = `<section id="c">${player("com-c1:v1", "/a/v1")}</section><section id="e">${player("ent-t1:v1", "/a/v1")}</section>`;
    expect(devolverVideos(raiz, g)).toBe(2);
    expect(raiz.querySelector("#c video")).toBe(com);
    expect(raiz.querySelector("#e video")).toBe(ent);
  });

  it("o player que saiu do HTML (a lateral fechou) não volta", () => {
    const raiz = document.createElement("div");
    raiz.innerHTML = player("ent-t1:v1", "/a/v1");
    const g = guardarVideos(raiz);
    raiz.innerHTML = "<p>fechou</p>";
    expect(devolverVideos(raiz, g)).toBe(0);
    expect(raiz.querySelector("video")).toBeNull();
  });

  it("tela cheia: só conta o elemento em tela cheia que está dentro da tarefa", () => {
    const raiz = document.createElement("div");
    raiz.innerHTML = player("com-c1:v1", "/a/v1");
    const fora = document.createElement("video");
    expect(emTelaCheia(raiz, { fullscreenElement: null })).toBe(false);
    expect(emTelaCheia(raiz, { fullscreenElement: raiz.querySelector("video") })).toBe(true);
    expect(emTelaCheia(raiz, { fullscreenElement: fora })).toBe(false);
    // Safari antigo (iPad): a tela cheia com prefixo.
    expect(emTelaCheia(raiz, { fullscreenElement: null, webkitFullscreenElement: raiz.querySelector("video") })).toBe(true);
  });

  it("o player focado (teclado: espaço pausa) segue com o foco depois do redesenho, sem rolar", () => {
    const raiz = document.createElement("div");
    document.body.append(raiz);
    raiz.innerHTML = `<button>antes</button>${player("com-c1:v1", "/a/v1")}`;
    const v = raiz.querySelector("video")!;
    v.focus();
    expect(document.activeElement).toBe(v);
    const g = guardarVideos(raiz);
    expect(videoFocado(g)).toBe(true);
    raiz.innerHTML = `<button>depois</button>${player("com-c1:v1", "/a/v1")}`;
    devolverVideos(raiz, g);
    expect(raiz.querySelector("video")).toBe(v);
    expect(document.activeElement).toBe(v);
    // Sem foco num player, o desenho não mexe no foco (quem restaura é o quadro).
    raiz.querySelector("button")!.focus();
    const g2 = guardarVideos(raiz);
    expect(videoFocado(g2)).toBe(false);
    raiz.innerHTML = player("com-c1:v1", "/a/v1");
    devolverVideos(raiz, g2);
    expect(document.activeElement).not.toBe(v);
    raiz.remove();
  });

  it("iPhone: a tela cheia nativa do vídeo (webkitDisplayingFullscreen) também segura o desenho", () => {
    const raiz = document.createElement("div");
    raiz.innerHTML = player("com-c1:v1", "/a/v1");
    const v = raiz.querySelector("video")! as HTMLVideoElement & { webkitDisplayingFullscreen?: boolean };
    expect(emTelaCheia(raiz, { fullscreenElement: null })).toBe(false);
    Object.defineProperty(v, "webkitDisplayingFullscreen", { value: true, configurable: true });
    expect(emTelaCheia(raiz, { fullscreenElement: null })).toBe(true);
  });

  it("a saída da tela cheia chama uma vez só: o fullscreenchange, o com prefixo ou o webkitendfullscreen do vídeo (que não sobe)", () => {
    const raiz = document.createElement("div");
    document.body.append(raiz);
    raiz.innerHTML = player("com-c1:v1", "/a/v1");
    const v = raiz.querySelector("video")!;
    let n = 0;
    aoSairDaTelaCheia(document, () => { n++; });
    v.dispatchEvent(new Event("webkitendfullscreen"));
    expect(n).toBe(1);
    document.dispatchEvent(new Event("fullscreenchange"));
    v.dispatchEvent(new Event("webkitendfullscreen"));
    expect(n).toBe(1);
    // O cancelar tira os ouvintes antes de qualquer saída.
    const cancelar = aoSairDaTelaCheia(document, () => { n++; });
    cancelar();
    document.dispatchEvent(new Event("webkitfullscreenchange"));
    expect(n).toBe(1);
    aoSairDaTelaCheia(document, () => { n++; });
    document.dispatchEvent(new Event("fullscreenchange"));
    expect(n).toBe(2);
    raiz.remove();
  });

  it("a linha do vídeo nas Entregas focada volta a ter o foco depois do desenho; id fora do formato não vira seletor", () => {
    const raiz = document.createElement("div");
    document.body.append(raiz);
    const linha = (id: string) => `<button type="button" class="ta-ent-bt" data-act="entrega-tocar" data-anexo-id="${id}">evidencia.mp4</button>`;
    raiz.innerHTML = linha("a1b2-c3");
    const seletor = seletorDaLinhaDoVideo(raiz.querySelector("button")!);
    expect(seletor).toBe('[data-act="entrega-tocar"][data-anexo-id="a1b2-c3"]');
    raiz.innerHTML = linha("a1b2-c3");
    expect(raiz.querySelector(seletor!)).toBe(raiz.querySelector("button"));
    expect(seletorDaLinhaDoVideo({ dataset: { act: "entrega-tocar", anexoId: 'x"]' } })).toBeNull();
    expect(seletorDaLinhaDoVideo({ dataset: { act: "midia-abrir", anexoId: "a1" } })).toBeNull();
    raiz.remove();
  });
});

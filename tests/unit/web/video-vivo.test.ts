// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { devolverVideos, emTelaCheia, guardarVideos } from "../../../web/lib/video-vivo.ts";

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
});

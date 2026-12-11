import { describe, expect, it } from "vitest";
import type { AnexoDaTarefa } from "../../../src/contracts/anexo.ts";
import type { ComentarioDto, TarefaDto } from "../../../src/contracts/quadro.ts";
import { formatoDaPrevia } from "../../../web/lib/icones-arquivo.ts";
import { htmlDaPreviaMarkdown } from "../../../web/lib/previa-markdown-html.ts";
import { arquivosDaEntrega, corpoDasEntregas } from "../../../web/telas/entregas-da-tarefa.ts";
import { renderMidiasDoBot } from "../../../web/lib/midia.ts";
import { entregas } from "../../../web/telas/lado-da-tarefa.ts";
import { linhaDoTempo, type DadosDaLinha } from "../../../web/telas/linha-do-tempo.ts";
import { confiar } from "../../../web/telas/quadro.ts";

/**
 * XUM-40: as Entregas do card mostram o que o nod guardou (player, miniatura, prévia, download), não só links para o
 * GitHub; o comentário em que o bot entregou mostra os mesmos arquivos. Todo nome de fora é escapado.
 */
const MAL = `<img src=x onerror="alert(1)">.png`;
const url = (id: string) => `/api/t/x/agentes/a/quadro/tarefas/t1/anexos/${id}`;
const arq = (id: string, mime: string, o: Partial<AnexoDaTarefa> = {}): AnexoDaTarefa => ({ id, nome: `${id}.bin`, mime, tamanho: 2048, origem: "bot", comentarioId: "c1", entregueEm: 1, autorNome: "Bot Dev", ...o });
const video = arq("v1", "video/mp4", { nome: "evidencia.mp4", largura: 1280, altura: 720, duracaoMs: 30_000 });
const imagem = arq("i1", "image/png", { nome: "antes.png", largura: 800, altura: 500 });
const md = arq("m1", "text/markdown", { nome: "README.md" });
const zip = arq("z1", "application/zip", { nome: "prints.zip" });
const grande = arq("g1", "video/mp4", { nome: "longo.mp4", tamanho: 80 * 1024 * 1024, semBytes: true, maquina: { id: "m", nome: "motor" } });

describe("arquivos entregues no card (XUM-40)", () => {
  it("vídeo na capa da conversa; imagem em miniatura que abre a tela cheia; markdown e zip em cartão", () => {
    const h = arquivosDaEntrega([video, imagem, md, zip], { url, casa: "ent-t1", comAutor: true });
    // XUM-85: a capa (1º quadro, ▶ e duração) que abre a luz; nada de player nativo nem de um segundo "Tela cheia".
    expect(h).toContain(`<video src="${url("v1")}#t=0.1" preload="metadata" muted playsinline tabindex="-1" aria-hidden="true" data-midia-img>`);
    expect(h).toContain('class="msg-midia-vid" data-act="midia-abrir" data-anexo-id="v1" data-i="0"');
    expect(h).not.toContain("controls");
    expect(h).not.toContain("Tela cheia");
    expect(h).toContain(`<img src="${url("i1")}" alt="Imagem: antes.png"`);
    expect(h).toContain('data-act="midia-abrir" data-anexo-id="i1" data-i="1"');
    // O markdown abre a prévia (renderizada); o zip só baixa.
    expect(h).toContain('data-act="previa-arquivo" data-id="m1"');
    expect(h).toContain(`href="${url("z1")}" download="prints.zip"`);
    expect(h).not.toContain('data-act="previa-arquivo" data-id="z1"');
    // A tela cheia navega entre as mídias deste grupo (a lista vem no data-luz) e o foco volta à casa dele.
    const luz = JSON.parse(/data-luz="([^"]*)"/.exec(h)![1]!.replaceAll("&quot;", '"')) as { id: string }[];
    expect(luz.map((x) => x.id)).toEqual(["v1", "i1"]);
    expect(h).toContain('class="msg-midias ta-arqs" data-biblioteca="ent-t1"');
    expect(h).toContain("0:30");
    expect(h).toContain("Bot Dev");
    expect(h).not.toContain("github.com");
  });

  it("o que passou do limite não é servido: o cartão diz onde o arquivo ficou, sem player nem link", () => {
    const h = arquivosDaEntrega([grande], { url, casa: "ent-t1" });
    expect(h).toContain("80,0 MB · passa do limite de 50 MB e ficou na pasta do bot no motor.");
    expect(h).not.toContain("<video");
    expect(h).not.toContain(url("g1"));
  });

  // Revisão do PR #468: o markdown grande (acima de 2 MiB) dizia "passa do limite de 20 MB" (o limite dos arquivos).
  it("o markdown acima do limite diz o limite dele (2 MB), na lateral e no chat", () => {
    const mdGrande = arq("g2", "text/markdown", { nome: "relatorio.md", tamanho: 3 * 1024 * 1024, semBytes: true });
    expect(arquivosDaEntrega([mdGrande], { url, casa: "ent-t1" })).toContain("passa do limite de 2 MB");
    const chat = renderMidiasDoBot([mdGrande], { url });
    expect(chat).toContain("passa do limite de 2 MB");
    expect(chat).not.toContain("20 MB");
  });

  it("nome de fora é escapado em todo lugar (legenda, alt, rótulo, download)", () => {
    // XUM-85: o vídeo também (a capa da conversa leva o nome no aria-label e a legenda ao lado).
    const h = arquivosDaEntrega([arq("x1", "image/png", { nome: MAL }), arq("x2", "application/zip", { nome: MAL }), arq("x3", "video/mp4", { nome: MAL, duracaoMs: 1000 })], { url, casa: "ent-t1" });
    expect(h).toContain(`aria-label="Assistir &lt;img src=x onerror=&quot;alert(1)&quot;&gt;.png, 0:01"`);
    expect(h).not.toContain("<img src=x");
    expect(h).toContain("&lt;img src=x onerror=");
  });

  it("Entregas: arquivos primeiro, depois o PR como link; o link raw/blob do GitHub para o mesmo arquivo não repete", () => {
    const links = [
      { url: "https://github.com/marlonwlv/nod/pull/468", rotulo: "marlonwlv/nod #468", autor: "Bot Dev" },
      { url: "https://github.com/marlonwlv/nod/raw/refs/heads/x/docs/evidencia.mp4", rotulo: "evidencia.mp4", autor: "Bot Dev" },
      { url: "https://github.com/marlonwlv/nod/blob/x/docs/README.md", rotulo: "README.md", autor: "Bot Dev" },
    ];
    const { html, n } = corpoDasEntregas({ arquivos: [video, md], links, todas: false, url, tarefaId: "t1" });
    expect(n).toBe(3);
    expect(html.indexOf("<video")).toBeLessThan(html.indexOf("marlonwlv/nod #468"));
    expect(html).not.toContain("raw/refs/heads");
    expect(html).not.toContain("blob/x/docs/README.md");
    expect(corpoDasEntregas({ arquivos: [], links: [], todas: false, url, tarefaId: "t1" }).html).toContain("Nada entregue ainda.");
  });

  it("mais de 4 arquivos: os 4 mais novos e 'ver todos (N)'; aberto, todos", () => {
    const muitos = Array.from({ length: 6 }, (_, i) => arq(`p${i}`, "image/png", { nome: `p${i}.png` }));
    const fechado = corpoDasEntregas({ arquivos: muitos, links: [], todas: false, url, tarefaId: "t1" }).html;
    expect(fechado.match(/class="ta-arq ta-arq-img"/g)).toHaveLength(4);
    expect(fechado).toContain("ver todos (6)");
    expect(corpoDasEntregas({ arquivos: muitos, links: [], todas: true, url, tarefaId: "t1" }).html.match(/class="ta-arq ta-arq-img"/g)).toHaveLength(6);
  });

  it("a seção da lateral: com a URL, os arquivos; sem ela (API antiga), só os links como antes", () => {
    const cs = [{ id: "c1", quadroId: "q", tarefaId: "t1", autor: { tipo: "agente", agenteId: "x" }, texto: "PR https://github.com/marlonwlv/nod/pull/468", deFora: true, criadoEm: 1, autorNome: "Bot Dev", acionados: [] }] as ComentarioDto[];
    const com = entregas({ comentarios: cs, todas: false, aberto: true, arquivos: [video], url, tarefaId: "t1" });
    // 2026-12-04 (T1 do Paper): na lateral o arquivo é uma linha (ícone, nome, versão, hora) que abre a tela cheia; o
    // player fica no comentário que entregou. O título não leva contagem.
    expect(com).toContain(`data-act="midia-abrir" data-anexo-id="v1"`);
    expect(com).toContain('<span class="ta-ent-v">v1</span>');
    expect(com).not.toContain("<video");
    expect(com).not.toContain('<span class="qd-n">');
    expect(com).toContain("marlonwlv/nod #468");
    const sem = entregas({ comentarios: cs, todas: false, aberto: true, arquivos: [video] });
    expect(sem).not.toContain("<video");
    expect(sem).toContain("marlonwlv/nod #468");
  });
});

describe("o vídeo da tarefa é o mesmo da conversa (XUM-85)", () => {
  const capa = (h: string): string => /<button type="button" class="msg-midia-vid"[^]*?<\/button>/.exec(h)?.[0] ?? "";

  it("a capa do comentário é byte a byte a da conversa (o mesmo renderizador): ▶, duração e o 1º quadro", () => {
    const naTarefa = capa(arquivosDaEntrega([video], { url, casa: "com-c1" }));
    const naConversa = capa(renderMidiasDoBot([{ ...video, origem: "bot" }] as never, { url }));
    expect(naTarefa).not.toBe("");
    expect(naTarefa).toBe(naConversa);
    expect(naTarefa).toContain('<span class="msg-midia-play">');
    expect(naTarefa).toContain('<span class="msg-midia-dur">0:30</span>');
    expect(naTarefa).toContain('aria-label="Assistir evidencia.mp4, 0:30"');
    expect(naTarefa).toContain("#t=0.1");
  });

  it("várias mídias no mesmo comentário: uma só lista da luz, na ordem, e cada botão aponta o seu índice", () => {
    const v2 = arq("v2", "video/webm", { nome: "depois.webm", duracaoMs: 5_000 });
    const h = arquivosDaEntrega([video, imagem, v2, md], { url, casa: "com-c1" });
    expect(h.match(/data-luz="/g)).toHaveLength(1);
    const luz = JSON.parse(/data-luz="([^"]*)"/.exec(h)![1]!.replaceAll("&quot;", '"')) as { id: string; dur?: number }[];
    expect(luz.map((x) => x.id)).toEqual(["v1", "i1", "v2"]);
    expect(luz[2]!.dur).toBe(5_000);
    expect(h).toContain('data-anexo-id="v2" data-i="2"');
    expect(h.match(/class="msg-midia-vid"/g)).toHaveLength(2);
    expect(h).not.toContain("<video controls");
    expect(h).not.toMatch(/<video[^>]* controls/);
  });

  it("sem duração conhecida: a capa sem o selo de tempo (nunca '0:00' inventado)", () => {
    const h = arquivosDaEntrega([arq("v3", "video/mp4", { nome: "sem.mp4" })], { url, casa: "com-c1" });
    expect(h).toContain('class="msg-midia-vid"');
    expect(h).not.toContain("msg-midia-dur");
  });
});

describe("o comentário em que o bot entregou (XUM-40)", () => {
  const agora = Date.parse("2026-12-03T12:00:00Z");
  const t = { id: "t1", quadroId: "q", titulo: "T", descricao: "", status: "fazendo", agenteId: "x", movimentos: [], linhas: [] } as unknown as TarefaDto;
  const agente = () => ({ avatar: confiar('<span class="av">X</span>'), nome: "Bot Dev" });
  const c = { id: "c1", quadroId: "q", tarefaId: "t1", autor: { tipo: "agente", agenteId: "x" }, texto: "O vídeo está no card.", deFora: true, criadoEm: agora - 60_000, autorNome: "Bot Dev", acionados: [], paiId: null, anexos: [video, md] } as unknown as ComentarioDto;
  const dados = (o: Partial<DadosDaLinha>): DadosDaLinha => ({ t, colunas: [], comentarios: [c], runs: [], agente, agora, nomes: [], respondendo: null, editando: null, abertos: new Set(), passos: () => null, chips: () => "", pendente: null, criadaPor: null, criadaEm: null, carga: "ok", ...o });

  it("mostra o player e o cartão logo abaixo do texto, na casa do comentário", () => {
    const h = linhaDoTempo(dados({ urlEntrega: url }));
    const art = h.slice(h.indexOf('id="com-c1"'));
    expect(art.indexOf("O vídeo está no card.")).toBeLessThan(art.indexOf("<video"));
    // XUM-85: no comentário, a capa da conversa (abre a luz), sem player nativo.
    expect(art).toContain('class="msg-midia-vid" data-act="midia-abrir" data-anexo-id="v1"');
    expect(art).not.toMatch(/<video[^>]* controls/);
    expect(art).toContain('data-biblioteca="com-c1"');
    expect(art).toContain('data-act="previa-arquivo" data-id="m1"');
  });

  it("sem a URL (API antiga) ou editando o comentário, só o texto", () => {
    expect(linhaDoTempo(dados({}))).not.toContain("<video");
    expect(linhaDoTempo(dados({ urlEntrega: url, editando: "c1" }))).not.toContain("<video");
  });
});

describe("prévia do markdown (XUM-40)", () => {
  it("text/markdown e .md abrem a prévia de markdown", () => {
    expect(formatoDaPrevia("text/markdown", "README.md")).toBe("markdown");
    expect(formatoDaPrevia("application/octet-stream", "notas.markdown")).toBe("markdown");
    expect(formatoDaPrevia("text/plain", "x.txt")).toBeNull();
  });

  it("renderiza títulos e listas e escapa HTML cru, script e javascript:", () => {
    const texto = "# Evidência\n\n- antes: só link\n- depois: vídeo\n\n<script>alert(1)</script>\n<img src=x onerror=alert(1)>\n[clique](javascript:alert(1))\n";
    const r = htmlDaPreviaMarkdown(new TextEncoder().encode(texto).buffer as ArrayBuffer);
    expect(r.html).toContain('class="pv-md msg-texto"');
    expect(r.html).toContain("Evidência");
    expect(r.html).toContain("<li");
    expect(r.html).not.toContain("<script");
    expect(r.html).not.toContain("<img src=x");
    expect(r.html).not.toContain('href="javascript:');
    expect(r.contagem).toBe("9 linhas");
  });

  it("bytes que não são UTF-8 caem no 'Não dá para pré-visualizar' (lança)", () => {
    expect(() => htmlDaPreviaMarkdown(new Uint8Array([0xc3, 0x28]).buffer as ArrayBuffer)).toThrow();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OperacaoNavegador, RespostaNavegador, VistaNavegador } from "../../../src/contracts/navegador-do-bot.ts";
import { SELETOR_MODAL } from "../../../web/lib/atalhos.ts";
import { criarNavegadorNaTela, lerAbasDeLugar, MS_RELOGIO_GRAVACAO } from "../../../web/telas/navegador.ts";
import type { EventoVistaNativa, PedidoVistaNativa, PonteNavegadorNativo } from "../../../src/contracts/navegador-nativo.ts";
import { ESPERAS_DO_CANAL_MS, JITTER_DO_CANAL, montarVistaNavegador, MS_CANAL_CALADO, MS_CRUZAR_PILULA, type SocketDaVista } from "../../../web/telas/navegador-vista.ts";
import { serializarQuadroBinario } from "../../../src/adapters/navegador/quadro-binario.ts";

/**
 * ADR-190 (Paper D1–D8) em happy-dom: a vista do navegador (o canal ao vivo falso, a pílula, o assumir e devolver, o mouse e
 * o teclado mapeados para o viewport só no controle, a dica "Assumir para mexer", a aprovação, a reconexão) e quem a
 * hospeda (o painel com a alça, a aba de lugar com o Desfazer, a tela cheia sem Esc, o ⋯ que pergunta antes de encerrar).
 */
const vista = (x: Partial<VistaNavegador> = {}): VistaNavegador => ({
  agenteId: "a1", estado: "ao_vivo", controle: "bot", lugar: { tipo: "nod" },
  abas: [{ id: "t1", titulo: "Google Voos", url: "https://www.google.com/travel/flights", ativa: true, carregando: false, inseguro: false }],
  aviso: null, passo: null, pedido: null, gravacao: null, descarte: null, segredoNaPagina: false, ofertaGuardar: null, atividadeEm: 1_000, erro: null, viewport: { w: 1280, h: 800 }, ...x,
});
const resposta = (x: Partial<VistaNavegador> = {}): RespostaNavegador => ({ vista: vista(x), disponivel: true });

class SocketFalso implements SocketDaVista {
  onopen: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  readyState = 1;
  enviados: unknown[] = [];
  fechado = false;
  send(d: string): void { this.enviados.push(JSON.parse(d)); }
  close(): void { this.fechado = true; }
  chega(m: object): void { this.onmessage?.({ data: JSON.stringify(m) }); }
}

function apiFalsa(controleDepois: Partial<Record<OperacaoNavegador, VistaNavegador["controle"]>> = {}) {
  const ops: string[] = [];
  const api = {
    operarNavegador: vi.fn(async (_id: string, op: OperacaoNavegador) => { ops.push(op); return { ok: true as const, vista: vista({ controle: controleDepois[op] ?? (op === "assumir" ? "pessoa" : "bot"), ...(op === "encerrar" ? { estado: "desligado" as const } : {}) }) }; }),
    irParaNoNavegador: vi.fn(async () => ({ ok: true as const, vista: vista({ controle: "pessoa" }) })),
    trocarAbaDoNavegador: vi.fn(async () => ({ ok: true as const, vista: vista({ controle: "pessoa" }) })),
    urlVivoNavegador: (id: string) => `ws://teste/agentes/${id}/navegador/vivo`,
    urlArquivoDoNavegador: (id: string, aid: string) => `/api/t/x/agentes/${id}/navegador/arquivos/${aid}`,
    navegador: vi.fn(async () => resposta()),
  };
  return { api, ops };
}

const palcoEm = (el: HTMLElement, w = 640, h = 600) => {
  const palco = el.querySelector<HTMLElement>(".nv-palco")!;
  palco.getBoundingClientRect = () => ({ left: 0, top: 0, width: w, height: h, right: w, bottom: h, x: 0, y: 0, toJSON: () => ({}) });
  return palco;
};
const ponteiro = (tipo: string, x: number, y: number, extra: Record<string, unknown> = {}) => {
  const e = new MouseEvent(tipo, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, detail: 1, ...extra });
  Object.defineProperty(e, "pointerId", { value: 1 });
  return e;
};

describe("a vista do navegador (D1–D4)", () => {
  let sockets: SocketFalso[];
  beforeEach(() => { sockets = []; document.body.innerHTML = ""; });
  afterEach(() => { vi.useRealTimers(); });

  function montar(r: RespostaNavegador | null = resposta(), o: { decidir?: (id: string, a: boolean, s: boolean) => Promise<void>; menosMovimento?: () => boolean; entrarEuMesmo?: (a: string, d: string) => Promise<VistaNavegador | null> } = {}) {
    const { api, ops } = apiFalsa();
    const v = montarVistaNavegador({ api, agenteId: "a1", nome: () => "Ada", abrirSocket: () => { const s = new SocketFalso(); sockets.push(s); return s; }, menosMovimento: () => true, ...o });
    document.body.append(v.el);
    v.atualizar(r);
    v.ligar(true);
    return { v, api, ops };
  }

  it("conecta com o esqueleto claro e troca para a imagem no primeiro quadro (nunca tela preta)", () => {
    const { v } = montar();
    expect(sockets).toHaveLength(1);
    expect(v.el.dataset.estado).toBe("conectando");
    expect(v.el.querySelector(".nv-estado-conectando")?.textContent).toContain("Conectando à tela da Ada…");
    sockets[0]!.chega({ t: "quadro", seq: 1, jpeg: "QUJD", w: 1280, h: 800 });
    expect(v.el.dataset.estado).toBe("ao_vivo");
    const img = v.el.querySelector<HTMLImageElement>(".nv-quadro")!;
    expect(img.hidden).toBe(false);
    expect(img.getAttribute("src")).toBe("data:image/jpeg;base64,QUJD");
    expect(v.el.querySelector(".nv-estado-lugar")!.innerHTML).toBe("");
    // A pílula mora na faixa de 52 px embaixo (D1d), não por cima da imagem.
    expect(v.el.querySelector(".nv-faixa .nv-pilula")?.getAttribute("data-estado")).toBe("assistindo");
  });

  it("assistindo: o clique não vai ao site; mostra 'Assumir para mexer' e pulsa o botão", () => {
    const { v } = montar();
    sockets[0]!.chega({ t: "quadro", seq: 1, jpeg: "QUJD", w: 1280, h: 800 });
    const palco = palcoEm(v.el);
    palco.dispatchEvent(ponteiro("pointerdown", 320, 300));
    expect(sockets[0]!.enviados).toEqual([]);
    expect(v.el.querySelector<HTMLElement>(".nv-dica-assumir")!.hidden).toBe(false);
    expect(v.el.querySelector(".nv-anuncio")?.textContent).toContain("Assuma o controle");
  });

  it("login esperando a pessoa: tocar a tela é o 'Entrar eu mesmo' e o mesmo toque chega ao site", async () => {
    const login = { tipo: "login" as const, decisaoId: "d1", site: "accounts.google.com", motivo: "", opcoes: [], podeTrazerDoChrome: false, etapa: "escolher" as const, erro: null };
    const entrarEuMesmo = vi.fn(async () => vista({ controle: "pessoa", pedido: { ...login, etapa: "eu_mesmo" } }));
    const { v } = montar(resposta({ controle: "precisa_de_voce", pedido: login }), { entrarEuMesmo });
    sockets[0]!.chega({ t: "quadro", seq: 1, jpeg: "QUJD", w: 1280, h: 800 });
    palcoEm(v.el).dispatchEvent(ponteiro("pointerdown", 320, 300));
    await vi.waitFor(() => expect(v.controleComPessoa()).toBe(true));
    expect(entrarEuMesmo).toHaveBeenCalledWith("a1", "d1");
    expect(v.el.querySelector<HTMLElement>(".nv-dica-assumir")!.hidden).toBe(true);
    expect(sockets[0]!.enviados.map((m) => (m as { evento?: string }).evento)).toEqual(["mousePressed", "mouseReleased"]);
    expect(document.activeElement).toBe(v.el.querySelector(".nv-palco"));
  });

  it("precisa de você (captcha): tocar a tela assume direto, sem a dica", async () => {
    const { v, ops } = montar(resposta({ controle: "precisa_de_voce" }));
    sockets[0]!.chega({ t: "quadro", seq: 1, jpeg: "QUJD", w: 1280, h: 800 });
    palcoEm(v.el).dispatchEvent(ponteiro("pointerdown", 320, 300));
    await vi.waitFor(() => expect(v.controleComPessoa()).toBe(true));
    expect(ops).toEqual(["assumir"]);
    expect(sockets[0]!.enviados).toHaveLength(2);
  });

  it("assumir: a pílula vira 'Você está no controle | Devolver à Ada', a borda preta; o mouse vai ao viewport", async () => {
    const { v, ops } = montar();
    sockets[0]!.chega({ t: "quadro", seq: 1, jpeg: "QUJD", w: 1280, h: 800 });
    v.el.querySelector<HTMLButtonElement>('[data-nv="assumir"]')!.click();
    await vi.waitFor(() => expect(v.controleComPessoa()).toBe(true));
    expect(ops).toEqual(["assumir"]);
    expect(v.el.querySelector(".nv-pilula")?.textContent).toContain("Devolver à Ada");
    expect(v.el.querySelector<HTMLElement>(".nv-moldura")!.dataset.controle).toBe("pessoa");
    expect(v.el.querySelector(".nv-endereco-input")).not.toBeNull();
    const palco = palcoEm(v.el);
    // A imagem 640×400 fica em cima (letterbox embaixo): o centro dela é o centro do viewport.
    palco.dispatchEvent(ponteiro("pointerdown", 320, 200));
    palco.dispatchEvent(ponteiro("pointerup", 320, 200));
    // No letterbox, nada vai.
    palco.dispatchEvent(ponteiro("pointerdown", 320, 520));
    expect(sockets[0]!.enviados).toEqual([
      { t: "mouse", evento: "mousePressed", x: 640, y: 400, botao: "left", cliques: 1, modificadores: 0 },
      { t: "mouse", evento: "mouseReleased", x: 640, y: 400, botao: "left", cliques: 1, modificadores: 0 },
    ]);
  });

  it("o clique segue o tamanho do QUADRO quando a vista diz outro viewport (o 1280×633 real contra o 1280×800 padrão)", async () => {
    const { v } = montar();
    sockets[0]!.chega({ t: "quadro", seq: 1, jpeg: "QUJD", w: 1280, h: 640 });
    v.el.querySelector<HTMLButtonElement>('[data-nv="assumir"]')!.click();
    await vi.waitFor(() => expect(v.controleComPessoa()).toBe(true));
    // Palco baixo (640×200): o quadro 1280×640 vira 400×200 centrado (pela vista, 1280×800, seria 320×200 e o y sairia 400).
    const palco = palcoEm(v.el, 640, 200);
    palco.dispatchEvent(ponteiro("pointerdown", 320, 100));
    expect(sockets[0]!.enviados.at(-1)).toMatchObject({ evento: "mousePressed", x: 640, y: 320 });
  });

  it("o teclado com foco na vista vai ao site no controle; ⌘⇧A devolve", async () => {
    const { v, ops } = montar(resposta({ controle: "pessoa" }));
    const palco = palcoEm(v.el);
    palco.dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA", bubbles: true, cancelable: true }));
    palco.dispatchEvent(new KeyboardEvent("keyup", { key: "a", code: "KeyA", bubbles: true, cancelable: true }));
    expect(sockets[0]!.enviados).toEqual([
      { t: "tecla", evento: "keyDown", tecla: "a", codigo: "KeyA", texto: "a", modificadores: 0 },
      { t: "tecla", evento: "keyUp", tecla: "a", codigo: "KeyA", modificadores: 0 },
    ]);
    palco.dispatchEvent(new KeyboardEvent("keydown", { key: "A", code: "KeyA", metaKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(ops).toEqual(["devolver"]));
    expect(v.el.querySelector(".nv-pilula")?.getAttribute("data-estado")).toBe("assistindo");
  });

  it("precisa de você: borda azul, 'Já resolvi' resolve; o pedido de login vira a faixa fina fora da imagem", async () => {
    const { v, ops } = montar(resposta({ controle: "precisa_de_voce", pedido: { tipo: "ajuda", decisaoId: "d", motivo: "O site quer provar que é uma pessoa (CAPTCHA)", desafio: { tipo: "captcha" }, codigo: false } }));
    expect(v.el.querySelector<HTMLElement>(".nv-moldura")!.dataset.controle).toBe("precisa");
    expect(v.el.querySelector(".nv-aviso-lugar")?.textContent).toContain("CAPTCHA");
    v.el.querySelector<HTMLButtonElement>('[data-nv="resolver"]')!.click();
    await vi.waitFor(() => expect(ops).toEqual(["resolver"]));
  });

  it("ajuda ainda sem controle: oferece assumir e o toque renova o QR na página", async () => {
    const { v, ops } = montar(resposta({ controle: "precisa_de_voce", pedido: { tipo: "ajuda", decisaoId: "d", motivo: "Escaneie o QR", desafio: { tipo: "outro" }, codigo: false } }));
    expect(v.el.querySelector('[data-nv="assumir"]')).not.toBeNull();
    sockets[0]!.chega({ t: "quadro", seq: 1, jpeg: "QUJD", w: 800, h: 1000 });
    palcoEm(v.el, 400, 500).dispatchEvent(ponteiro("pointerdown", 200, 175));
    await vi.waitFor(() => expect(sockets[0]!.enviados).toHaveLength(2));
    expect(ops).toEqual(["assumir"]);
    expect(sockets[0]!.enviados).toEqual([
      { t: "mouse", evento: "mousePressed", x: 400, y: 350, botao: "left", cliques: 1, modificadores: 0 },
      { t: "mouse", evento: "mouseReleased", x: 400, y: 350, botao: "left", cliques: 1, modificadores: 0 },
    ]);
    v.destruir();
  });

  it("a aprovação no ponto sem volta (A1) responde pela mesma decisão; o botão do site em azul", async () => {
    const decidir = vi.fn(async () => undefined);
    const { v } = montar(resposta({ controle: "precisa_de_voce", pedido: { tipo: "aprovacao", decisaoId: "d9", pergunta: "Pagar R$ 3.780 na TAP?", botao: "pagar", classe: "pagar", touchId: true, avisoTouchId: null, caixa: { x: 100, y: 100, w: 200, h: 40 }, lembrar: null } }), { decidir });
    sockets[0]!.chega({ t: "quadro", seq: 1, jpeg: "QUJD", w: 1280, h: 800 });
    expect(v.el.querySelector(".nv-pilula")?.textContent).toMatch(/Pagar R\$ 3\.780 na TAP\?.*Não.*Pagar com Touch ID/);
    expect(v.el.querySelector<HTMLElement>(".nv-realce")!.hidden).toBe(false);
    v.el.querySelector<HTMLButtonElement>('[data-nv="aprovar"]')!.click();
    v.el.querySelector<HTMLButtonElement>('[data-nv="recusar"]')!.click();
    await vi.waitFor(() => expect(decidir).toHaveBeenCalledTimes(2));
    expect(decidir).toHaveBeenNthCalledWith(1, "d9", true, false);
    expect(decidir).toHaveBeenNthCalledWith(2, "d9", false, false);
  });

  it("o cursor do bot com o nome e o anel no alvo; esperando, o cursor some", () => {
    const { v } = montar(resposta({ passo: { tipo: "mirar", frase: "Clicando em Buscar", caixa: { x: 100, y: 80, w: 200, h: 40 }, em: 5 } }));
    palcoEm(v.el);
    sockets[0]!.chega({ t: "quadro", seq: 1, jpeg: "QUJD", w: 1280, h: 800 });
    const cursor = v.el.querySelector<HTMLElement>(".nv-cursor")!;
    expect(cursor.hidden).toBe(false);
    expect(cursor.textContent).toContain("Ada");
    expect(v.el.querySelector<HTMLElement>(".nv-anel")!.hidden).toBe(false);
    v.atualizar(resposta({ passo: { tipo: "esperar", frase: "Esperando o site responder", caixa: { x: 1, y: 1, w: 1, h: 1 }, em: 6 } }));
    expect(cursor.hidden).toBe(true);
  });

  it("o canal caiu: o último quadro fica com 'Imagem a cada 2 s' e o canal volta em 1, 2, 4 e 8 s", () => {
    vi.useFakeTimers();
    const { v } = montar();
    sockets[0]!.chega({ t: "quadro", seq: 1, jpeg: "QUJD", w: 1280, h: 800 });
    sockets[0]!.onclose?.({ code: 1006 });
    expect(v.el.dataset.estado).toBe("rede_fraca");
    expect(v.el.querySelector(".nv-aviso-lugar")?.textContent).toContain("Imagem a cada 2 s");
    expect(v.el.querySelector<HTMLImageElement>(".nv-quadro")!.hidden).toBe(false);
    vi.advanceTimersByTime(ESPERAS_DO_CANAL_MS[0]);
    expect(sockets).toHaveLength(2);
    sockets[1]!.chega({ t: "quadro", seq: 2, jpeg: "REVG", w: 1280, h: 800 });
    expect(v.el.dataset.estado).toBe("ao_vivo");
  });

  it("os parados têm botão: desligado → Ligar; pausa → Retomar; erro → Tentar de novo", async () => {
    const { v, ops } = montar(resposta({ estado: "desligado", abas: [] }));
    expect(v.el.querySelector(".nv-faixa .nv-pilula")).toBeNull();
    v.el.querySelector<HTMLButtonElement>('[data-nv="ligar"]')!.click();
    v.atualizar(resposta({ estado: "pausa" }));
    v.el.querySelector<HTMLButtonElement>('[data-nv="retomar"]')!.click();
    await vi.waitFor(() => expect(ops).toEqual(["ligar", "retomar"]));
  });

  it("fechar a vista desliga o canal (o bot continua)", () => {
    const { v } = montar();
    v.ligar(false);
    expect(sockets[0]!.fechado).toBe(true);
  });

  it("D8: assumir e devolver trocam o texto da pílula em fade cruzado de 180 ms; a velha não recebe clique nem leitor", () => {
    vi.useFakeTimers();
    const { v } = montar(resposta(), { menosMovimento: () => false });
    expect(v.el.querySelector(".nv-pilula")?.getAttribute("data-estado")).toBe("assistindo");
    v.atualizar(resposta({ controle: "pessoa" }));
    const sai = v.el.querySelector<HTMLElement>(".nv-pilula-sai")!;
    expect(sai.dataset.estado).toBe("assistindo");
    expect(sai.getAttribute("aria-hidden")).toBe("true");
    expect(sai.inert).toBe(true);
    expect(sai.hasAttribute("role")).toBe(false);
    const entra = v.el.querySelector<HTMLElement>(".nv-pilula:not(.nv-pilula-sai)")!;
    expect(entra.dataset.estado).toBe("controle");
    expect(entra.classList.contains("nv-pilula-entra")).toBe(true);
    vi.advanceTimersByTime(MS_CRUZAR_PILULA);
    expect(v.el.querySelector(".nv-pilula-sai")).toBeNull();
    expect(v.el.querySelectorAll(".nv-pilula")).toHaveLength(1);
    expect(entra.classList.contains("nv-pilula-entra")).toBe(false);
    // Login e aprovação são outra pergunta: troca seca.
    v.atualizar(resposta({ controle: "precisa_de_voce", pedido: { tipo: "login", decisaoId: "d", site: "itau.com.br", motivo: "", opcoes: [], podeTrazerDoChrome: false, etapa: "eu_mesmo", erro: null } }));
    expect(v.el.querySelector(".nv-pilula-sai")).toBeNull();
  });

  it("D8 com movimento reduzido: a troca da pílula é seca", () => {
    const { v } = montar();
    v.atualizar(resposta({ controle: "pessoa" }));
    expect(v.el.querySelector(".nv-pilula-sai")).toBeNull();
    expect(v.el.querySelectorAll(".nv-pilula")).toHaveLength(1);
  });

  it("achado 10: o pedido de ajuda vira a faixa só com o motivo; a ação é a da pílula", () => {
    // O pedido de ajuda já entrega o navegador (2026-11-21): controle "pessoa", a faixa com o motivo e a pílula
    // "Você está no controle · Já resolvi", sem "Assumir".
    const { v } = montar(resposta({ controle: "pessoa", pedido: { tipo: "ajuda", decisaoId: "d", motivo: "O site quer provar que é uma pessoa (CAPTCHA)", desafio: { tipo: "captcha" }, codigo: false } }));
    const faixa = v.el.querySelector(".nv-aviso-site")!;
    expect(faixa.textContent).toContain("O site quer provar que é uma pessoa (CAPTCHA)");
    expect(faixa.querySelector("button")).toBeNull();
    expect(v.el.querySelector(".nv-pilula")?.textContent).toContain("Você está no controle");
    expect(v.el.querySelector(".nv-pilula")?.textContent).toContain("Já resolvi");
    expect(v.el.querySelector(".nv-pilula")?.textContent).not.toContain("Assumir o controle");
  });
});

describe("o painel, a aba e a tela cheia (D1, D1c, D4 E, D5, D7)", () => {
  let navegador: ReturnType<typeof criarNavegadorNaTela>;
  let operacoes: string[];
  let apiDoPainel: ReturnType<typeof apiFalsa>["api"];
  const erroDoPainel = vi.fn();
  let renders = 0;
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { value: 1440, configurable: true });
    try { window.localStorage.clear(); } catch { /* sem storage */ }
    document.body.innerHTML = '<div class="app"><aside id="sidebar"></aside><main class="stage"><header id="cabecalho"></header><section id="timeline"></section><footer id="composer"></footer></main><aside class="detalhes" id="detalhes"></aside></div>';
    document.getElementById("sidebar")!.getBoundingClientRect = () => ({ left: 0, top: 0, width: 340, height: 900, right: 340, bottom: 900, x: 0, y: 0, toJSON: () => ({}) });
    const { api, ops } = apiFalsa();
    operacoes = ops;
    apiDoPainel = api;
    erroDoPainel.mockClear();
    renders = 0;
    let modoAbas = false;
    navegador = criarNavegadorNaTela({
      api: () => api,
      nome: () => "Ada",
      temComputador: () => true,
      abrirComputador: vi.fn(),
      lerVista: vi.fn(),
      guardarVista: vi.fn(),
      decidir: vi.fn(async () => undefined),
      mandarRecado: vi.fn(async () => undefined),
      abrirLogins: vi.fn(),
      abrirFora: vi.fn(),
      aoErro: erroDoPainel,
      modoAbas: () => modoAbas,
      ligarModoAbas: () => { modoAbas = true; },
      render: () => { renders++; },
      pessoaId: () => "p1",
      celular: () => false,
    });
    navegador.sincronizar({ agenteId: "a1", navegadores: { a1: resposta() } });
  });

  afterEach(() => navegador.destruir());
  const painel = () => document.getElementById("navegador-painel")!;
  const app = () => document.querySelector<HTMLElement>(".app")!;

  it("XUM-58: o aviso do download no painel tem o link Baixar para a rota autenticada", () => {
    const arquivo = { id: "3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", nome: "fatura.pdf", mime: "application/pdf", bytes: 2048, expiraEm: 9_999_999 };
    navegador.sincronizar({ agenteId: "a1", navegadores: { a1: resposta({ aviso: { tipo: "download", texto: "fatura.pdf · 2 KB", acao: "Baixar", em: 1, arquivo } }) } });
    navegador.abrirPainel("a1");
    const link = painel().querySelector<HTMLAnchorElement>('a[data-nv="baixar"]');
    expect(link?.getAttribute("href")).toBe(`/api/t/x/agentes/a1/navegador/arquivos/${arquivo.id}`);
    expect(link?.getAttribute("download")).toBe("fatura.pdf");
  });

  it("XUM-32: oferece o ícone antes da primeira leitura e com o motor indisponível", () => {
    expect(navegador.htmlBotaoDoCanto("novo")).toContain('data-agente="novo"');
    navegador.sincronizar({ agenteId: "a1", navegadores: { a1: { vista: vista({ estado: "desligado" }), disponivel: false } } });
    expect(navegador.htmlBotaoDoCanto("a1")).toContain("Abrir a tela do navegador");
  });

  it("XUM-32: liga a sessão fria antes de assumir", async () => {
    apiDoPainel.navegador.mockResolvedValueOnce(resposta({ estado: "desligado" }));
    await navegador.abrirParaPessoa("a1");
    expect(operacoes).toEqual(["ligar", "assumir"]);
  });

  it("XUM-32: motor offline mostra o erro e o mesmo ícone permite tentar novamente", async () => {
    apiDoPainel.navegador.mockResolvedValue(resposta({ estado: "desligado" }));
    apiDoPainel.operarNavegador.mockRejectedValueOnce(new Error("Motor fora do ar. Tente de novo."));
    await navegador.abrirParaPessoa("a1");
    expect(erroDoPainel).toHaveBeenCalledOnce();
    expect(operacoes).toEqual([]);
    expect(navegador.htmlBotaoDoCanto("a1")).toContain("Abrir a tela do navegador");
    await navegador.abrirParaPessoa("a1");
    expect(operacoes).toEqual(["ligar", "assumir"]);
  });

  it("XUM-32: reabrir com controle humano não devolve nem assume novamente", async () => {
    apiDoPainel.navegador.mockResolvedValue(resposta({ controle: "pessoa" }));
    await navegador.abrirParaPessoa("a1");
    expect(operacoes).toEqual([]);
  });

  it("XUM-32: fechar durante a abertura não assume um navegador escondido", async () => {
    let liberar!: (r: RespostaNavegador) => void;
    apiDoPainel.navegador.mockImplementationOnce(() => new Promise((r) => { liberar = r; }));
    const abrindo = navegador.abrirParaPessoa("a1");
    navegador.fechar();
    liberar(resposta());
    await abrindo;
    expect(operacoes).toEqual([]);
  });

  it("XUM-32: cliques repetidos abrem o painel e assumem uma única vez", async () => {
    await Promise.all([navegador.abrirParaPessoa("a1"), navegador.abrirParaPessoa("a1")]);
    expect(navegador.painelAberto("a1")).toBe(true);
    expect(operacoes).toEqual(["assumir"]);
    expect(painel().querySelectorAll(".nv-vista")).toHaveLength(1);
  });

  it("com a folha do celular fechada nada casa com SELETOR_MODAL (senão os atalhos ⌘B e ⌘, param; CI de 2026-11-20)", () => {
    navegador.abrirPainel("a1");
    expect(document.querySelector(SELETOR_MODAL)).toBeNull();
  });

  // 2026-11-22 (pedido do dono): a coluna da direita é uma pilha — o painel do bot recolhe o navegador e, ao fechar, ele volta.
  it("o painel do bot recolhe o navegador aberto ao lado; ao fechar, o navegador volta (só o do mesmo bot)", () => {
    expect(navegador.recolherParaOPainelDoBot()).toBeNull();
    navegador.abrirPainel("a1");
    expect(navegador.recolherParaOPainelDoBot()).toEqual(expect.any(Number));
    expect(navegador.painelAberto("a1")).toBe(false);
    expect(navegador.voltarDoPainelDoBot("a2")).toBe(false);
    expect(navegador.painelAberto("a1")).toBe(false);
    navegador.abrirPainel("a1");
    navegador.recolherParaOPainelDoBot();
    expect(navegador.voltarDoPainelDoBot("a1")).toBe(true);
    expect(navegador.painelAberto("a1")).toBe(true);
    // Abrir o navegador à mão esquece o recolhido: fechar o painel do bot depois não reabre nada.
    navegador.recolherParaOPainelDoBot();
    navegador.abrirPainel("a1");
    expect(navegador.voltarDoPainelDoBot("a1")).toBe(false);
  });

  // 2026-11-22 (teste do dono): da conversa do Chico para a da Ada com o painel aberto, os dois navegadores empilhavam.
  it("trocar de bot com o painel aberto deixa só a vista do bot novo", () => {
    navegador.sincronizar({ agenteId: "a1", navegadores: { a1: resposta(), a2: resposta() } });
    navegador.abrirPainel("a1");
    expect(painel().querySelectorAll(".nv-vista")).toHaveLength(1);
    navegador.abrirPainel("a2");
    expect(painel().querySelectorAll(".nv-vista")).toHaveLength(1);
  });

  it("abre ao lado com os lugares e as ações; a conversa encolhe (40 % da área) e o painel do bot sai", () => {
    navegador.abrirPainel("a1");
    expect(painel().hidden).toBe(false);
    expect(app().classList.contains("nv-lado")).toBe(true);
    expect(app().style.getPropertyValue("--nv-largura")).toBe("440px");
    expect(painel().querySelector(".nv-lugares")?.textContent).toMatch(/Navegador.*Computador/);
    for (const a of ["em-aba", "tela-cheia", "menu", "fechar"]) expect(painel().querySelector(`[data-nv-p="${a}"]`)).not.toBeNull();
    expect(painel().querySelector(".nv-vista")).not.toBeNull();
    // XUM-32: o botão continua acessível com o painel aberto.
    expect(navegador.htmlBotaoDoCanto("a1")).toContain("Abrir a tela do navegador");
    navegador.fechar();
    expect(navegador.htmlBotaoDoCanto("a1")).toContain('aria-pressed="false"');
  });

  it("D8 com Reduzir movimento: trocar de lugar faz fade de 100 ms (Paper), não um corte", () => {
    const mm = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes("reduce"), media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
    const original = HTMLElement.prototype.animate;
    const animar = vi.fn(() => ({ cancel() {}, onfinish: null }) as unknown as Animation);
    HTMLElement.prototype.animate = animar as unknown as typeof HTMLElement.prototype.animate;
    try {
      navegador.abrirPainel("a1");
      animar.mockClear();
      painel().querySelector<HTMLElement>('[data-lugar="computador"]')!.click();
      expect(animar).toHaveBeenCalledWith([{ opacity: 0.2 }, { opacity: 1 }], { duration: 100, easing: "linear" });
      // O aviso com Desfazer (5d) entra em fade de 100 ms (Paper XMD-0).
      animar.mockClear();
      navegador.abrirAba("a1");
      navegador.fecharAba("a1");
      expect(animar).toHaveBeenCalledWith([{ opacity: 0 }, { opacity: 1 }], { duration: 100, easing: "linear" });
      document.querySelector(".nv-aviso")?.remove();
    } finally {
      HTMLElement.prototype.animate = original;
      window.matchMedia = mm;
    }
  });

  it("D5: com a conversa abaixo de 600 px a app ganha nv-conversa-estreita (o seletor de IA fica só com o anel)", () => {
    navegador.abrirPainel("a1");
    expect(app().classList.contains("nv-conversa-estreita")).toBe(false);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", metaKey: true, ctrlKey: true, altKey: true, bubbles: true }));
    expect(app().style.getPropertyValue("--nv-largura")).toBe("550px");
    expect(app().classList.contains("nv-conversa-estreita")).toBe(true);
  });

  it("D6 B: entre 900 e 1179 px o painel cobre a conversa (cobrindo); a 1440 fica ao lado", () => {
    navegador.abrirPainel("a1");
    expect(navegador.cobrindo()).toBe(false);
    navegador.fechar();
    Object.defineProperty(window, "innerWidth", { value: 1024, configurable: true });
    navegador.abrirPainel("a1");
    expect(app().classList.contains("nv-cobre")).toBe(true);
    expect(navegador.cobrindo()).toBe(true);
    navegador.fechar();
    expect(navegador.cobrindo()).toBe(false);
  });

  it("a alça: duplo clique volta ao padrão; as setas mudam 24 px; a largura é lembrada por pessoa", () => {
    navegador.abrirPainel("a1");
    const alca = painel().querySelector<HTMLElement>(".nv-alca")!;
    alca.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    expect(app().style.getPropertyValue("--nv-largura")).toBe("464px");
    expect(window.localStorage.getItem("nod:navegador:largura:p1")).toBe(String(Math.round((464 / 1100) * 1000) / 1000));
    alca.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(app().style.getPropertyValue("--nv-largura")).toBe("440px");
  });

  it("⌘\\ abre e fecha; fechar no controle devolve e mostra 'Devolvido à Ada · Desfazer'", async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "\\", metaKey: true, ctrlKey: true, bubbles: true }));
    expect(painel().hidden).toBe(false);
    navegador.sincronizar({ agenteId: "a1", navegadores: { a1: resposta({ controle: "pessoa" }) } });
    painel().querySelector<HTMLButtonElement>('[data-nv-p="fechar"]')!.click();
    await vi.waitFor(() => expect(operacoes).toContain("devolver"));
    const aviso = document.querySelector(".nv-aviso");
    expect(aviso?.textContent).toContain("Devolvido à Ada");
    expect(aviso?.querySelector("button")?.textContent).toContain("Desfazer");
  });

  it("trocar de lugar para o Computador mostra a tela de hoje com 'Abrir a tela'", () => {
    navegador.abrirPainel("a1");
    painel().querySelector<HTMLButtonElement>('[data-lugar="computador"]')!.click();
    expect(painel().querySelector(".nv-computador")?.textContent).toContain("Abrir a tela");
    expect(painel().querySelector(".nv-vista")).toBeNull();
  });

  it("Abrir em aba: a vista vai para o lugar da conversa; fechar a aba tem Desfazer", () => {
    navegador.abrirPainel("a1");
    painel().querySelector<HTMLButtonElement>('[data-nv-p="em-aba"]')!.click();
    expect(painel().parentElement?.classList.contains("stage")).toBe(true);
    expect(app().classList.contains("nv-aba-ativa")).toBe(true);
    expect(navegador.abaNaFileira("a1")?.html).toContain('aria-current="page"');
    expect(lerAbasDeLugar(window.localStorage.getItem("nod:navegador:abas"))).toEqual(new Set(["a1"]));
    expect(painel().querySelector(".nv-legenda")?.textContent).toBe("Navegador da Ada");
    navegador.fecharAba("a1");
    expect(navegador.abaAberta("a1")).toBe(false);
    expect(app().classList.contains("nv-aba-ativa")).toBe(false);
    const desfazer = document.querySelector<HTMLButtonElement>(".nv-aviso button")!;
    // QA do Windows (2026-11-25): fora do Mac (o happy-dom não é Mac) a tecla se escreve Ctrl+Shift+T.
    expect(desfazer.textContent).toContain(/Mac/.test(navigator.platform) ? "⌘⇧T" : "Ctrl+Shift+T");
    desfazer.click();
    expect(navegador.abaAberta("a1")).toBe(true);
    expect(navegador.abaAtiva("a1")).toBe(true);
  });

  it("arrastar a aba de lugar (D7): antes da primeira tarefa vai ao começo; solta na borda direita vira painel", () => {
    navegador.abrirAba("a1");
    const fileira = document.createElement("nav");
    fileira.className = "abas-tarefa";
    fileira.innerHTML = `<div class="at-aba"><button class="at-ir">Tarefa</button></div>${navegador.abaNaFileira("a1")!.html}`;
    document.body.append(fileira);
    fileira.querySelector<HTMLElement>(".at-aba:not(.nv-aba-lugar)")!.getBoundingClientRect = () => ({ left: 200, top: 0, width: 100, height: 30, right: 300, bottom: 30, x: 200, y: 0, toJSON: () => ({}) });
    const ir = fileira.querySelector<HTMLElement>(".nv-aba-lugar .at-ir")!;
    const ev = (tipo: string, x: number) => { const e = new MouseEvent(tipo, { bubbles: true, cancelable: true, clientX: x, clientY: 10, button: 0 }); Object.defineProperty(e, "pointerId", { value: 1 }); return e; };
    expect(navegador.abaNaFileira("a1")!.frente).toBe(false);
    ir.dispatchEvent(ev("pointerdown", 400));
    document.dispatchEvent(ev("pointermove", 300));
    expect(fileira.querySelector(".nv-aba-lugar")!.classList.contains("nv-aba-arrastando")).toBe(true);
    document.dispatchEvent(ev("pointermove", 210));
    document.dispatchEvent(ev("pointerup", 210));
    expect(navegador.abaNaFileira("a1")!.frente).toBe(true);
    // O clique que fecha o arrasto não abre a aba.
    ir.dispatchEvent(ev("pointerdown", 210));
    document.dispatchEvent(ev("pointermove", 1400));
    expect(document.documentElement.classList.contains("nv-solta-painel")).toBe(true);
    document.dispatchEvent(ev("pointerup", 1420));
    expect(document.documentElement.classList.contains("nv-solta-painel")).toBe(false);
    expect(navegador.abaAberta("a1")).toBe(false);
    expect(navegador.painelAberto("a1")).toBe(true);
  });

  it("o clique direito na aba abre o menu dela (D7); Encerrar pergunta só com o bot no meio de algo", async () => {
    navegador.abrirAba("a1");
    const aba = document.createElement("div");
    aba.innerHTML = navegador.abaNaFileira("a1")!.html;
    document.body.append(aba);
    aba.querySelector(".nv-aba-lugar")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    const menu = document.querySelector(".nv-menu")!;
    expect(menu.textContent).toMatch(/Pôr ao lado da conversa.*Assumir o controle.*Abrir em tela cheia.*Fechar aba.*Fechar os outros lugares.*Encerrar o navegador da Ada/);
    navegador.sincronizar({ agenteId: "a1", navegadores: { a1: resposta({ passo: { tipo: "clicar", frase: "", caixa: null, em: Date.now() } }) } });
    menu.querySelector<HTMLButtonElement>('[data-nv-menu="encerrar"]')!.click();
    expect(menu.textContent).toContain("está no meio de algo");
    expect(operacoes).toEqual([]);
    menu.querySelector<HTMLButtonElement>('[data-nv-menu="encerrar"]')!.click();
    await vi.waitFor(() => expect(operacoes).toEqual(["encerrar"]));
  });

  it("tela cheia: o seletor no topo, Esc não fecha, sair volta ao painel; ⌘⇧F entra e sai", () => {
    navegador.abrirPainel("a1");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "F", metaKey: true, ctrlKey: true, shiftKey: true, bubbles: true }));
    const d = document.querySelector<HTMLDialogElement>("dialog.nv-tc")!;
    expect(d).not.toBeNull();
    expect(d.querySelector(".nv-tc-lugares")?.textContent).toMatch(/Navegador.*Computador/);
    expect(d.querySelector(".nv-tc-titulo")?.textContent).toBe("Ada");
    // D1c: o título é o chip com o personagem (o Paper põe o avatar antes do nome).
    expect(d.querySelector(".nv-tc-titulo > .nv-tc-avatar + .nv-tc-titulo-txt")?.textContent).toBe("Ada");
    expect(d.querySelector(".nv-recado-bt")?.textContent).toBe("Recado para a Ada");
    expect(d.querySelector(".nv-vista")).not.toBeNull();
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    d.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    expect(navegador.onde()?.modo).toBe("tela-cheia");
    d.querySelector<HTMLButtonElement>('[data-nv-p="sair"]')!.click();
    expect(document.querySelector("dialog.nv-tc")).toBeNull();
    expect(navegador.onde()).toEqual({ agenteId: "a1", modo: "painel" });
    expect(painel().querySelector(".nv-vista")).not.toBeNull();
  });

  it("5c: o lugar ativo (vivo, precisa de você, no controle) vai ao botão de abas e à pílula; o botão de abas o põe na fileira sem abrir", () => {
    expect(navegador.lugarAtivo("a1")).toEqual({ agenteId: "a1", rotulo: "Navegador da Ada", estado: "ao vivo", ponto: "vivo", site: "Google Voos" });
    navegador.sincronizar({ agenteId: "a1", navegadores: { a1: resposta({ controle: "precisa_de_voce" }) } });
    expect(navegador.lugarAtivo("a1")).toMatchObject({ estado: "precisa de você", ponto: "precisa" });
    navegador.sincronizar({ agenteId: "a1", navegadores: { a1: resposta({ estado: "pausa" }) } });
    expect(navegador.lugarAtivo("a1")).toBeNull();
    expect(navegador.lugarAtivo("outro")).toBeNull();
    navegador.porNaFileira("a1");
    expect(navegador.abaAberta("a1")).toBe(true);
    expect(navegador.abaAtiva("a1")).toBe(false);
    expect(painel().hidden).toBe(true);
  });

  it("sair da conversa do bot fecha o painel sem parar o bot", () => {
    navegador.abrirPainel("a1");
    navegador.sincronizar({ agenteId: null, navegadores: { a1: resposta() } });
    expect(navegador.onde()).toBeNull();
    expect(operacoes).toEqual([]);
    expect(renders).toBeGreaterThan(0);
  });
});

describe("ensinar uma tarefa na tela cheia (T1, T2)", () => {
  let navegador: ReturnType<typeof criarNavegadorNaTela>;
  let operacoes: string[];
  let ensinos: (string | undefined)[][];
  let atual: VistaNavegador;
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { value: 1440, configurable: true });
    document.body.innerHTML = '<div class="app"><aside id="sidebar"></aside><main class="stage"><footer id="composer"></footer></main></div>';
    const { api, ops } = apiFalsa();
    operacoes = ops;
    ensinos = [];
    atual = vista({ controle: "pessoa" });
    const ensinarNoNavegador = vi.fn(async (_id: string, op: "comecar" | "descartar" | "salvar" | "desfazer_descarte", nome?: string) => {
      ensinos.push([op, nome]);
      if (op === "comecar" || op === "desfazer_descarte") atual = vista({ controle: "pessoa", gravacao: { desde: Date.now() - 42_000, passos: ["Abriu itau.com.br"], parou: null } });
      if (op === "descartar") atual = vista({ controle: "pessoa", gravacao: null, descarte: { passos: 1, ate: Date.now() + 10_000 } });
      if (op === "salvar") atual = vista({ controle: "pessoa", gravacao: null });
      return { ok: true as const, vista: atual };
    });
    navegador = criarNavegadorNaTela({
      api: () => ({ ...api, ensinarNoNavegador }),
      nome: () => "Ada", temComputador: () => false, abrirComputador: vi.fn(), lerVista: vi.fn(), guardarVista: vi.fn(), decidir: vi.fn(async () => undefined),
      mandarRecado: vi.fn(async () => undefined), abrirLogins: vi.fn(), abrirFora: vi.fn(), aoErro: vi.fn(), modoAbas: () => false, ligarModoAbas: vi.fn(),
      render: () => undefined, pessoaId: () => "p1", celular: () => false,
    });
    navegador.sincronizar({ agenteId: "a1", navegadores: { a1: resposta() } });
  });
  afterEach(() => { navegador.destruir(); vi.restoreAllMocks(); });
  const tc = () => document.querySelector<HTMLDialogElement>("dialog.nv-tc")!;

  it("T1 no ⋯: começar assume, abre a tela cheia e grava; a barra tem o relógio vivo e os passos ficam ao lado", async () => {
    const intervalos = vi.spyOn(window, "setInterval");
    navegador.abrirPainel("a1");
    document.querySelector<HTMLButtonElement>('#navegador-painel [data-nv-p="menu"]')!.click();
    const item = document.querySelector<HTMLButtonElement>('.nv-menu [data-nv-menu="ensinar"]')!;
    // Achado 15: o mesmo subtítulo do + do campo.
    expect(item.textContent).toBe("Ensinar uma tarefaMostre no navegador da Ada; ela aprende");
    item.click();
    await vi.waitFor(() => expect(ensinos).toEqual([["comecar", undefined]]));
    expect(operacoes).toContain("assumir");
    expect(tc().classList.contains("nv-gravando")).toBe(true);
    expect(tc().querySelector<HTMLElement>(".nv-tc-topo")!.hidden).toBe(true);
    expect(tc().querySelector(".nv-grav-barra")?.textContent).toMatch(/^Ensinando a Ada · 0:4[23] · 1 passo/);
    expect(tc().querySelector(".nv-grav-passos")?.textContent).toBe("Passos gravados1 · Abriu itau.com.br");
    const tique = intervalos.mock.calls.find((c) => c[1] === MS_RELOGIO_GRAVACAO)?.[0] as (() => void) | undefined;
    expect(tique).toBeDefined();
    const daqui = Date.now() + 60_000;
    vi.spyOn(Date, "now").mockReturnValue(daqui);
    tique!();
    expect(tc().querySelector(".nv-grav-relogio")?.textContent).toMatch(/^1:4[2-4] · 1 passo$/);
  });

  it("Salvar e ensinar pede o nome com a sugestão pronta, salva e sai da tela cheia (devolvendo à Ada)", async () => {
    await navegador.ensinar("a1");
    tc().querySelector<HTMLButtonElement>('[data-nv-p="salvar-gravacao"]')!.click();
    const campo = tc().querySelector<HTMLInputElement>(".nv-grav-nome-campo")!;
    expect(campo.value).toBe("itau.com.br");
    campo.value = "Baixar a fatura do Itaú";
    tc().querySelector<HTMLFormElement>('[data-nv-form="nomear"]')!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(ensinos.at(-1)).toEqual(["salvar", "Baixar a fatura do Itaú"]));
    await vi.waitFor(() => expect(document.querySelector("dialog.nv-tc")).toBeNull());
    expect(document.querySelector(".nv-aviso")?.textContent).toContain("Ensinado");
  });

  it("Descartar joga fora com aviso e Desfazer; Desfazer assume de novo e devolve a gravação", async () => {
    await navegador.ensinar("a1");
    tc().querySelector<HTMLButtonElement>('[data-nv-p="descartar-gravacao"]')!.click();
    await vi.waitFor(() => expect(document.querySelector(".nv-aviso")?.textContent).toContain("Gravação descartada (1 passo)"));
    expect(tc().classList.contains("nv-gravando")).toBe(false);
    document.querySelector<HTMLButtonElement>(".nv-aviso button")!.click();
    await vi.waitFor(() => expect(ensinos.at(-1)).toEqual(["desfazer_descarte", undefined]));
    expect(tc().classList.contains("nv-gravando")).toBe(true);
  });
});

describe("NOD-507: a imagem é da aba em que o bot está (o QR do WhatsApp que não aparecia)", () => {
  let sockets: SocketFalso[];
  beforeEach(() => { sockets = []; document.body.innerHTML = ""; });
  afterEach(() => { vi.useRealTimers(); });
  const LINKEDIN = { id: "t1", titulo: "Feed | LinkedIn", url: "https://www.linkedin.com/feed/", ativa: true, carregando: false, inseguro: false };
  const WHATSAPP = { id: "t2", titulo: "WhatsApp", url: "https://web.whatsapp.com/", ativa: true, carregando: false, inseguro: false };
  const img = (el: HTMLElement) => el.querySelector<HTMLImageElement>(".nv-quadro")!;
  const mostra = (el: HTMLElement) => (img(el).hidden ? null : img(el).getAttribute("src"));
  function montar(r: RespostaNavegador = resposta({ abas: [LINKEDIN] })) {
    const { api, ops } = apiFalsa();
    const v = montarVistaNavegador({ api, agenteId: "a1", nome: () => "Linkedinho", abrirSocket: () => { const s = new SocketFalso(); sockets.push(s); return s; }, menosMovimento: () => true });
    document.body.append(v.el);
    v.atualizar(r);
    v.ligar(true);
    sockets[0]!.chega({ t: "quadro", seq: 1, jpeg: "TElOSw==", w: 1280, h: 800 });
    return { v, api, ops };
  }

  it("a aba nova fica ativa: o quadro do LinkedIn sai na hora e o primeiro quadro novo entra (b)", () => {
    const { v } = montar();
    expect(mostra(v.el)).toBe("data:image/jpeg;base64,TElOSw==");
    sockets[0]!.chega({ t: "vista", vista: vista({ abas: [{ ...LINKEDIN, ativa: false }, WHATSAPP] }) });
    expect(mostra(v.el)).toBeNull();
    expect(v.el.dataset.estado).toBe("conectando");
    sockets[0]!.chega({ t: "quadro", seq: 2, jpeg: "UVI=", w: 1280, h: 800 });
    expect(mostra(v.el)).toBe("data:image/jpeg;base64,UVI=");
  });

  it("o pedido de ajuda abre: o quadro de antes sai e a imagem nova é a que vale (a)", () => {
    const { v } = montar(resposta({ abas: [WHATSAPP] }));
    sockets[0]!.chega({ t: "vista", vista: vista({ abas: [WHATSAPP], controle: "pessoa", pedido: { tipo: "ajuda", decisaoId: "d1", motivo: "Escaneie o QR code", desafio: { tipo: "outro" }, codigo: false } }) });
    expect(mostra(v.el)).toBeNull();
    sockets[0]!.chega({ t: "quadro", seq: 2, jpeg: "UVI=", w: 1280, h: 800 });
    expect(mostra(v.el)).toBe("data:image/jpeg;base64,UVI=");
    expect(v.el.querySelector<HTMLInputElement>(".nv-barra .nv-endereco-input")?.value).toBe("https://web.whatsapp.com/");
  });

  it("o Chrome religado (pausa → ao vivo, mesma t1, about:blank): o quadro velho não volta", () => {
    const { v } = montar();
    v.atualizar(resposta({ estado: "pausa", abas: [LINKEDIN] }));
    v.atualizar(resposta({ abas: [{ ...LINKEDIN, titulo: "", url: "about:blank" }] }));
    expect(mostra(v.el)).toBeNull();
  });

  it("o pedido fecha (a pessoa devolve) na página parada: o quadro fica; só um pedido que abre tira o quadro", () => {
    const { v } = montar(resposta({ abas: [WHATSAPP] }));
    const ajuda = (decisaoId: string) => vista({ abas: [WHATSAPP], controle: "pessoa", pedido: { tipo: "ajuda", decisaoId, motivo: "Escaneie o QR code", desafio: { tipo: "outro" }, codigo: false } });
    sockets[0]!.chega({ t: "vista", vista: ajuda("d1") });
    sockets[0]!.chega({ t: "quadro", seq: 2, jpeg: "UVI=", w: 1280, h: 800 });
    sockets[0]!.chega({ t: "vista", vista: vista({ abas: [WHATSAPP] }) });
    expect(mostra(v.el)).toBe("data:image/jpeg;base64,UVI=");
    expect(v.el.dataset.estado).not.toBe("conectando");
    sockets[0]!.chega({ t: "vista", vista: ajuda("d2") });
    expect(mostra(v.el)).toBeNull();
  });

  it("a releitura por REST que chega atrasada (o SSE, a resposta de uma operação) não tira o quadro novo do pedido (a)", () => {
    const { v } = montar(resposta({ abas: [WHATSAPP] }));
    const comPedido = vista({ abas: [WHATSAPP], controle: "pessoa", pedido: { tipo: "ajuda", decisaoId: "d1", motivo: "Escaneie o QR code", desafio: { tipo: "outro" }, codigo: false } });
    sockets[0]!.chega({ t: "vista", vista: comPedido });
    sockets[0]!.chega({ t: "quadro", seq: 2, jpeg: "UVI=", w: 1280, h: 800 });
    // A resposta do GET lido antes do pedido chega depois dele e do quadro novo.
    v.atualizar(resposta({ abas: [WHATSAPP] }));
    expect(mostra(v.el)).toBe("data:image/jpeg;base64,UVI=");
    v.atualizar({ vista: comPedido, disponivel: true });
    expect(mostra(v.el)).toBe("data:image/jpeg;base64,UVI=");
    // Sem o canal, a releitura é a fonte: a aba que mudou tira o quadro.
    sockets[0]!.onclose?.({ code: 1006 });
    v.atualizar(resposta({ abas: [{ ...WHATSAPP, ativa: false }, { ...LINKEDIN, id: "t3" }] }));
    expect(mostra(v.el)).toBeNull();
  });

  // Regression: QA do NOD-507 — o mutante que tira o `vistaDoCanal` da chave da imagem sobrevivia: nenhum teste mandava
  // uma releitura atrasada com a aba de ANTES. Com a chave lida do REST, o quadro da aba nova saía e, na página parada (o
  // QR), nenhum outro vinha.
  // Found by /qa on 2026-12-01
  it("a releitura atrasada com a aba de antes (lida antes do nova_aba) não tira o quadro da aba nova (b)", () => {
    const { v } = montar();
    sockets[0]!.chega({ t: "vista", vista: vista({ abas: [{ ...LINKEDIN, ativa: false }, WHATSAPP] }) });
    sockets[0]!.chega({ t: "quadro", seq: 2, jpeg: "UVI=", w: 1280, h: 800 });
    v.atualizar(resposta({ abas: [LINKEDIN] }));
    expect(mostra(v.el)).toBe("data:image/jpeg;base64,UVI=");
    v.atualizar(resposta({ abas: [{ ...LINKEDIN, ativa: false }, WHATSAPP] }));
    expect(mostra(v.el)).toBe("data:image/jpeg;base64,UVI=");
  });

  // Regression: QA do NOD-507 — idem para o pedido: o mutante que lia o pedido do REST sobrevivia. Dois pedidos seguidos
  // (o primeiro resolvido, o bot pede de novo): a releitura de quando o primeiro estava aberto chega depois do segundo.
  // Found by /qa on 2026-12-01
  it("a releitura atrasada com o pedido de antes não tira o quadro do pedido de agora (a)", () => {
    const { v } = montar(resposta({ abas: [WHATSAPP] }));
    const ajuda = (decisaoId: string) => vista({ abas: [WHATSAPP], controle: "pessoa", pedido: { tipo: "ajuda", decisaoId, motivo: "Escaneie o QR code", desafio: { tipo: "outro" }, codigo: false } });
    sockets[0]!.chega({ t: "vista", vista: ajuda("d1") });
    sockets[0]!.chega({ t: "vista", vista: vista({ abas: [WHATSAPP] }) });
    sockets[0]!.chega({ t: "vista", vista: ajuda("d2") });
    sockets[0]!.chega({ t: "quadro", seq: 2, jpeg: "UVI=", w: 1280, h: 800 });
    v.atualizar({ vista: ajuda("d1"), disponivel: true });
    expect(mostra(v.el)).toBe("data:image/jpeg;base64,UVI=");
    v.atualizar({ vista: ajuda("d2"), disponivel: true });
    expect(mostra(v.el)).toBe("data:image/jpeg;base64,UVI=");
  });

  it("o painel que reabre espera o quadro de agora, sem o da última vez", () => {
    const { v } = montar();
    v.ligar(false);
    v.ligar(true);
    expect(mostra(v.el)).toBeNull();
    expect(v.el.dataset.estado).toBe("conectando");
    sockets[1]!.chega({ t: "quadro", seq: 1, jpeg: "UVI=", w: 1280, h: 800 });
    expect(mostra(v.el)).toBe("data:image/jpeg;base64,UVI=");
  });

  it("XUM-15: sem imagem em 4 s a vista pede de novo sozinha, sem aviso; o QR que chega aparece direto", async () => {
    vi.useFakeTimers();
    const { v, ops } = montar();
    sockets[0]!.chega({ t: "vista", vista: vista({ abas: [{ ...LINKEDIN, ativa: false }, WHATSAPP] }) });
    vi.advanceTimersByTime(3_999);
    expect(ops).toEqual([]);
    vi.advanceTimersByTime(1);
    await vi.waitFor(() => expect(ops).toEqual(["focar"]));
    expect(v.el.dataset.estado).toBe("conectando");
    expect(v.el.querySelector(".nv-estado-lugar")?.textContent).not.toContain("A imagem da tela não chegou");
    sockets[0]!.chega({ t: "quadro", seq: 2, jpeg: "UVI=", w: 1280, h: 800 });
    expect(mostra(v.el)).toBe("data:image/jpeg;base64,UVI=");
    vi.advanceTimersByTime(30_000);
    expect(v.el.dataset.estado).not.toBe("sem_imagem");
    expect(ops).toEqual(["focar"]);
  });

  it("XUM-15: o pedido calado que falha não mostra erro; a aba nova pede de novo (uma vez por aba)", async () => {
    vi.useFakeTimers();
    const { api, ops } = apiFalsa();
    const erros: unknown[] = [];
    const operar = api.operarNavegador.bind(api);
    api.operarNavegador = async (id, op) => { await operar(id, op); throw new Error("fila_cheia"); };
    const v = montarVistaNavegador({ api, agenteId: "a1", nome: () => "Linkedinho", abrirSocket: () => { const s = new SocketFalso(); sockets.push(s); return s; }, menosMovimento: () => true, aoErro: (e) => { erros.push(e); } });
    document.body.append(v.el);
    v.atualizar(resposta({ abas: [LINKEDIN] }));
    v.ligar(true);
    vi.advanceTimersByTime(4_000);
    await vi.waitFor(() => expect(ops).toEqual(["focar"]));
    vi.advanceTimersByTime(4_000);
    expect(ops).toEqual(["focar"]);
    expect(erros).toEqual([]);
    sockets[0]!.chega({ t: "vista", vista: vista({ abas: [{ ...LINKEDIN, ativa: false }, WHATSAPP] }) });
    vi.advanceTimersByTime(4_000);
    await vi.waitFor(() => expect(ops).toEqual(["focar", "focar"]));
    expect(erros).toEqual([]);
  });

  it("a imagem não chega nem com o pedido calado: em 15 s 'A imagem da tela não chegou' com Tentar de novo, que pede o focar (c)", async () => {
    vi.useFakeTimers();
    const { v, ops } = montar();
    sockets[0]!.chega({ t: "vista", vista: vista({ abas: [{ ...LINKEDIN, ativa: false }, WHATSAPP] }) });
    vi.advanceTimersByTime(14_999);
    expect(v.el.dataset.estado).toBe("conectando");
    vi.advanceTimersByTime(1);
    expect(v.el.dataset.estado).toBe("sem_imagem");
    expect(mostra(v.el)).toBeNull();
    expect(v.el.querySelector(".nv-estado-lugar")?.textContent).toContain("A imagem da tela não chegou");
    await vi.waitFor(() => expect(ops).toEqual(["focar"]));
    v.el.querySelector<HTMLButtonElement>('[data-nv="tentar_imagem"]')!.click();
    expect(v.el.dataset.estado).not.toBe("sem_imagem");
    await vi.waitFor(() => expect(ops).toEqual(["focar", "focar"]));
    sockets[0]!.chega({ t: "quadro", seq: 2, jpeg: "UVI=", w: 1280, h: 800 });
    expect(mostra(v.el)).toBe("data:image/jpeg;base64,UVI=");
    vi.advanceTimersByTime(20_000);
    expect(v.el.dataset.estado).not.toBe("sem_imagem");
  });

  it("sem pedido: navegar na mesma aba e o bot trabalhando não tiram o quadro nem pedem nada (d)", () => {
    vi.useFakeTimers();
    const { v, ops } = montar();
    sockets[0]!.chega({ t: "vista", vista: vista({ abas: [{ ...LINKEDIN, url: "https://www.linkedin.com/in/marlon", titulo: "Marlon", carregando: true }], passo: { tipo: "clicar", em: 2, caixa: null } as never }) });
    sockets[0]!.chega({ t: "vista", vista: vista({ abas: [{ ...LINKEDIN, url: "https://www.linkedin.com/in/marlon", titulo: "Marlon" }], estado: "terminou" }) });
    expect(mostra(v.el)).toBe("data:image/jpeg;base64,TElOSw==");
    vi.advanceTimersByTime(60_000);
    expect(v.el.dataset.estado).toBe("terminou");
    expect(ops).toEqual([]);
  });
});

describe("XUM-62: a vista fala o stream binário v1 (resume, ACK, heartbeat, backoff com acaso)", () => {
  const ID = "0f1e2d3c-4b5a-4968-8778-a1b2c3d4e5f6";
  let sockets: SocketFalso[];
  beforeEach(() => { sockets = []; document.body.innerHTML = ""; });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  function montar() {
    const { api } = apiFalsa();
    const v = montarVistaNavegador({ api, agenteId: "a1", nome: () => "Ada", abrirSocket: () => { const s = new SocketFalso(); sockets.push(s); return s; }, menosMovimento: () => true });
    document.body.append(v.el);
    v.atualizar(resposta());
    v.ligar(true);
    return v;
  }
  const binario = (seq: number, streamId = ID) => serializarQuadroBinario({ streamId, seq, w: 1280, h: 800, jpeg: new Uint8Array([0xff, 0xd8, seq, 0xff, 0xd9]) })!.slice().buffer;
  const chegaBinario = (s: SocketFalso, seq: number, streamId = ID) => s.onmessage?.({ data: binario(seq, streamId) });

  it("abre pedindo `resume` sem stream e em arraybuffer; o quadro binário pinta e é confirmado com ACK", () => {
    const v = montar();
    const s = sockets[0]!;
    expect((s as SocketFalso & { binaryType?: string }).binaryType).toBe("arraybuffer");
    s.onopen?.({});
    expect(s.enviados[0]).toEqual({ t: "resume", v: 1, streamId: null, seq: 0, entradaComQuadro: true });
    s.chega({ t: "stream", v: 1, streamId: ID, seq: 0, resumed: false });
    chegaBinario(s, 1);
    expect(v.el.dataset.estado).toBe("ao_vivo");
    expect(v.el.querySelector<HTMLImageElement>(".nv-quadro")!.getAttribute("src")).toMatch(/^blob:/);
    expect(s.enviados.at(-1)).toEqual({ t: "ack", v: 1, streamId: ID, seq: 1 });
  });

  it("repetido ou fora de ordem não pinta de novo, mas reconfirma o mais novo; de outro stream, nada", () => {
    const v = montar();
    const s = sockets[0]!;
    s.chega({ t: "stream", v: 1, streamId: ID, seq: 0, resumed: false });
    chegaBinario(s, 3);
    const src = v.el.querySelector<HTMLImageElement>(".nv-quadro")!.getAttribute("src");
    const antes = s.enviados.length;
    chegaBinario(s, 2);
    expect(v.el.querySelector<HTMLImageElement>(".nv-quadro")!.getAttribute("src")).toBe(src);
    expect(s.enviados.at(-1)).toEqual({ t: "ack", v: 1, streamId: ID, seq: 3 });
    chegaBinario(s, 9, "00000000-0000-4000-8000-000000000000");
    expect(s.enviados).toHaveLength(antes + 1);
    s.onmessage?.({ data: new Uint8Array([1, 2, 3]).buffer });
    expect(s.enviados).toHaveLength(antes + 1);
  });

  it("heartbeat do servidor volta com o mesmo `em`", () => {
    montar();
    sockets[0]!.chega({ t: "heartbeat", v: 1, em: 777 });
    expect(sockets[0]!.enviados.at(-1)).toEqual({ t: "heartbeat", v: 1, em: 777 });
  });

  it("caiu e voltou: o `resume` leva o id e o seq que tem (o servidor não repete o quadro); fechou e abriu a vista, pede de novo do zero", () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    const v = montar();
    sockets[0]!.chega({ t: "stream", v: 1, streamId: ID, seq: 0, resumed: false });
    chegaBinario(sockets[0]!, 4);
    sockets[0]!.onclose?.({ code: 1006 });
    vi.advanceTimersByTime(ESPERAS_DO_CANAL_MS[0]);
    sockets[1]!.onopen?.({});
    expect(sockets[1]!.enviados[0]).toEqual({ t: "resume", v: 1, streamId: ID, seq: 4, entradaComQuadro: true });
    // Retomado: o quadro que ficou na tela continua e o próximo seq vale.
    sockets[1]!.chega({ t: "stream", v: 1, streamId: ID, seq: 4, resumed: true });
    chegaBinario(sockets[1]!, 5);
    expect(sockets[1]!.enviados.at(-1)).toEqual({ t: "ack", v: 1, streamId: ID, seq: 5 });
    v.ligar(false);
    v.ligar(true);
    sockets[2]!.onopen?.({});
    expect(sockets[2]!.enviados[0]).toEqual({ t: "resume", v: 1, streamId: ID, seq: 0, entradaComQuadro: true });
  });

  it("stream novo (não retomado): o seq zera e o quadro 1 do stream novo pinta", () => {
    const v = montar();
    const s = sockets[0]!;
    s.chega({ t: "stream", v: 1, streamId: ID, seq: 0, resumed: false });
    chegaBinario(s, 50);
    const NOVO = "11111111-2222-4333-8444-555555555555";
    s.chega({ t: "stream", v: 1, streamId: NOVO, seq: 0, resumed: false });
    chegaBinario(s, 1, NOVO);
    expect(s.enviados.at(-1)).toEqual({ t: "ack", v: 1, streamId: NOVO, seq: 1 });
    expect(v.el.dataset.estado).toBe("ao_vivo");
  });

  it("canal v1 calado além do prazo: fecha, mostra rede fraca e religa (não fica no quadro parado); com heartbeat, segue", () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    const v = montar();
    const s = sockets[0]!;
    s.onopen?.({});
    s.chega({ t: "stream", v: 1, streamId: ID, seq: 0, resumed: false });
    chegaBinario(s, 1);
    // Vivo: o heartbeat a cada 10 s mantém o canal.
    for (let i = 0; i < 4; i++) { vi.advanceTimersByTime(10_000); s.chega({ t: "heartbeat", v: 1, em: i }); }
    expect(s.fechado).toBe(false);
    // Calado (rede caiu sem fechar o TCP): no prazo, fecha e religa.
    vi.advanceTimersByTime(MS_CANAL_CALADO + MS_CANAL_CALADO / 5);
    expect(s.fechado).toBe(true);
    expect(v.el.dataset.estado).toBe("rede_fraca");
    vi.advanceTimersByTime(ESPERAS_DO_CANAL_MS[0]);
    expect(sockets).toHaveLength(2);
    // O fechamento atrasado do socket velho não mexe no novo.
    s.onclose?.({ code: 1006 });
    expect(sockets).toHaveLength(2);
    v.destruir();
  });

  it("servidor antigo (sem `stream`): o vigia não arma e o canal calado não fecha", () => {
    vi.useFakeTimers();
    montar();
    const s = sockets[0]!;
    s.onopen?.({});
    vi.advanceTimersByTime(MS_CANAL_CALADO * 3);
    expect(s.fechado).toBe(false);
  });

  it("o blob do quadro binário é solto ao destruir a vista e quando um quadro JSON o substitui", () => {
    const revogar = vi.spyOn(URL, "revokeObjectURL");
    const v = montar();
    const s = sockets[0]!;
    s.chega({ t: "stream", v: 1, streamId: ID, seq: 0, resumed: false });
    chegaBinario(s, 1);
    const url1 = v.el.querySelector<HTMLImageElement>(".nv-quadro")!.getAttribute("src")!;
    s.chega({ t: "quadro", seq: 2, jpeg: "/9j/", w: 1280, h: 800 });
    expect(revogar).toHaveBeenCalledWith(url1);
    chegaBinario(s, 3);
    const url3 = v.el.querySelector<HTMLImageElement>(".nv-quadro")!.getAttribute("src")!;
    v.destruir();
    expect(revogar).toHaveBeenCalledWith(url3);
  });

  it("backoff com acaso: a espera nunca passa da tabela e tira no máximo 20%", () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.999);
    montar();
    sockets[0]!.onclose?.({ code: 1006 });
    vi.advanceTimersByTime(Math.round(ESPERAS_DO_CANAL_MS[0] * (1 - 0.999 * JITTER_DO_CANAL)) - 1);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
  });

  // QA (mutantes): a tabela 1/2/4/8 s que só um teste do primeiro degrau não segurava, e o acaso medido contra 80%, não contra a constante.
  it("backoff: 1, 2, 4, 8 e 8 s quando nada abre; o canal que abre volta ao primeiro degrau; o acaso nunca tira mais de 20%", () => {
    vi.useFakeTimers();
    const acaso = vi.spyOn(Math, "random").mockReturnValue(0);
    montar();
    const espera = (ms: number) => {
      const n = sockets.length;
      sockets.at(-1)!.onclose?.({ code: 1006 });
      vi.advanceTimersByTime(ms - 1);
      expect(sockets).toHaveLength(n);
      vi.advanceTimersByTime(1);
      expect(sockets).toHaveLength(n + 1);
    };
    for (const ms of [1_000, 2_000, 4_000, 8_000, 8_000]) espera(ms);
    sockets.at(-1)!.onopen?.({});
    espera(1_000);
    acaso.mockReturnValue(0.999);
    const n = sockets.length;
    sockets.at(-1)!.onclose?.({ code: 1006 });
    vi.advanceTimersByTime(2_000 * 0.8 - 1);
    expect(sockets).toHaveLength(n);
  });

  it("`stream` de outra versão não arma o vigia (só o v1 promete heartbeat)", () => {
    vi.useFakeTimers();
    montar();
    const s = sockets[0]!;
    s.onopen?.({});
    s.chega({ t: "stream", v: 2, streamId: ID, seq: 0, resumed: false });
    vi.advanceTimersByTime(MS_CANAL_CALADO * 3);
    expect(s.fechado).toBe(false);
  });
});

describe("XUM-63: a entrada leva o quadro que está na tela", () => {
  const ID = "0f1e2d3c-4b5a-4968-8778-a1b2c3d4e5f6";
  let sockets: SocketFalso[];
  beforeEach(() => { sockets = []; document.body.innerHTML = ""; });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  function montar(controle: VistaNavegador["controle"] = "pessoa", api = apiFalsa().api) {
    const v = montarVistaNavegador({ api, agenteId: "a1", nome: () => "Ada", abrirSocket: () => { const s = new SocketFalso(); sockets.push(s); return s; }, menosMovimento: () => true });
    document.body.append(v.el);
    v.atualizar(resposta({ controle }));
    v.ligar(true);
    sockets[0]!.chega({ t: "stream", v: 1, streamId: ID, seq: 0, resumed: false });
    return v;
  }
  const binario = (seq: number) => serializarQuadroBinario({ streamId: ID, seq, w: 1280, h: 800, jpeg: new Uint8Array([0xff, 0xd8, seq, 0xff, 0xd9]) })!.slice().buffer;
  const img = (v: { el: HTMLElement }) => v.el.querySelector<HTMLImageElement>(".nv-quadro")!;
  /** O quadro chega; `carregou` = o <img> terminou de carregar (happy-dom não decodifica: o teste dispara o load). */
  const chega = (v: { el: HTMLElement }, seq: number, carregou = true) => {
    sockets[0]!.onmessage?.({ data: binario(seq) });
    if (carregou) img(v).dispatchEvent(new Event("load"));
  };
  const entradas = () => sockets[0]!.enviados.filter((m) => (m as { t: string }).t === "mouse" || (m as { t: string }).t === "tecla") as Record<string, unknown>[];

  it("o `resume` avisa que a entrada leva o quadro (só assim o servidor confere; a web do XUM-62 não manda quadro)", () => {
    montar();
    sockets[0]!.onopen?.({});
    expect(sockets[0]!.enviados[0]).toMatchObject({ t: "resume", v: 1, entradaComQuadro: true });
  });

  it("o clique, a rolagem e a tecla levam o quadro exibido; o que chegou e ainda carrega não conta", () => {
    const v = montar();
    const palco = palcoEm(v.el);
    chega(v, 1);
    chega(v, 2, false);
    palco.dispatchEvent(ponteiro("pointerdown", 320, 300));
    palco.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: 10, clientY: 10, deltaY: 40 }));
    palco.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "a", code: "KeyA" }));
    expect(entradas().map((m) => m.quadro)).toEqual([{ streamId: ID, seq: 1 }, { streamId: ID, seq: 1 }, { streamId: ID, seq: 1 }]);
    // O 2 carregou: daqui em diante é ele.
    img(v).dispatchEvent(new Event("load"));
    palco.dispatchEvent(ponteiro("pointerup", 320, 300));
    expect(entradas().at(-1)).toMatchObject({ evento: "mouseReleased", quadro: { streamId: ID, seq: 2 } });
  });

  it("sem quadro na tela (soltou com a troca de aba), a entrada vai sem quadro e o servidor recusa", () => {
    const v = montar();
    const palco = palcoEm(v.el);
    chega(v, 1);
    sockets[0]!.chega({ t: "vista", vista: vista({ controle: "pessoa", abas: [{ id: "t2", titulo: "Outra", url: "https://b.example/", ativa: true, carregando: false, inseguro: false }] }) });
    palco.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "a", code: "KeyA" }));
    expect(entradas().at(-1)).not.toHaveProperty("quadro");
  });

  it("o toque que assume leva o quadro de antes de assumir, mesmo que outro chegue enquanto assume", async () => {
    let soltar: (x: unknown) => void = () => {};
    const { api } = apiFalsa();
    api.operarNavegador = vi.fn(async () => { await new Promise((r) => { soltar = r; }); return { ok: true as const, vista: vista({ controle: "pessoa" }) }; });
    const v = montar("precisa_de_voce", api);
    const palco = palcoEm(v.el);
    chega(v, 1);
    palco.dispatchEvent(ponteiro("pointerdown", 320, 300));
    chega(v, 2);
    soltar(null);
    await vi.waitFor(() => expect(entradas()).toHaveLength(2));
    expect(entradas().map((m) => m.quadro)).toEqual([{ streamId: ID, seq: 1 }, { streamId: ID, seq: 1 }]);
  });

  it("`entrada_recusada`: a dica \"A tela mudou\" aparece perto do toque, o leitor de tela ouve e ela some sozinha", () => {
    vi.useFakeTimers();
    const v = montar();
    const palco = palcoEm(v.el);
    chega(v, 1);
    palco.dispatchEvent(ponteiro("pointerdown", 100, 120));
    const dica = v.el.querySelector<HTMLElement>(".nv-dica-tela")!;
    expect(dica.hidden).toBe(true);
    sockets[0]!.chega({ t: "entrada_recusada", v: 1, motivo: "tela_mudou" });
    expect(dica.hidden).toBe(false);
    expect(dica.textContent).toBe("A tela mudou. Confira e tente de novo.");
    expect(dica.style.left).toBe("112px");
    expect(dica.style.top).toBe("134px");
    expect(v.el.querySelector(".nv-anuncio")!.textContent).toBe("A tela mudou antes do seu clique. Confira e tente de novo.");
    vi.advanceTimersByTime(2_499);
    expect(dica.hidden).toBe(false);
    vi.advanceTimersByTime(1);
    expect(dica.hidden).toBe(true);
    v.destruir();
  });

  it("QA: a segunda recusa renova o prazo da dica (não some 1,5 s depois dela) e destruir não deixa o timer vivo", () => {
    vi.useFakeTimers();
    const v = montar();
    chega(v, 1);
    const dica = v.el.querySelector<HTMLElement>(".nv-dica-tela")!;
    sockets[0]!.chega({ t: "entrada_recusada", v: 1, motivo: "tela_mudou" });
    vi.advanceTimersByTime(1_000);
    sockets[0]!.chega({ t: "entrada_recusada", v: 1, motivo: "tela_mudou" });
    vi.advanceTimersByTime(2_000);
    expect(dica.hidden).toBe(false);
    vi.advanceTimersByTime(500);
    expect(dica.hidden).toBe(true);
    sockets[0]!.chega({ t: "entrada_recusada", v: 1, motivo: "tela_mudou" });
    const antes = vi.getTimerCount();
    v.destruir();
    // O timer da dica sai junto com os outros (antes dele, a contagem incluía o da dica).
    expect(antes).toBeGreaterThan(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("QA: a web que reconecta num servidor antigo (quadro em JSON) não manda mais o quadro do stream de antes", () => {
    vi.useFakeTimers();
    const v = montar();
    const palco = palcoEm(v.el);
    chega(v, 1);
    sockets[0]!.onclose?.({ code: 1006 });
    vi.advanceTimersByTime(ESPERAS_DO_CANAL_MS[0]);
    expect(sockets).toHaveLength(2);
    sockets[1]!.onopen?.({});
    sockets[1]!.chega({ t: "quadro", seq: 7, jpeg: "REVG", w: 1280, h: 800 });
    palco.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "a", code: "KeyA" }));
    const tecla = sockets[1]!.enviados.filter((m) => (m as { t: string }).t === "tecla").at(-1);
    expect(tecla).toMatchObject({ evento: "keyDown", tecla: "a" });
    expect(tecla).not.toHaveProperty("quadro");
    v.destruir();
  });
});

describe("o site de verdade no app (ADR-209)", () => {
  let sockets: SocketFalso[];
  let elementoNoPonto: Element | null;
  const original = document.elementFromPoint;
  beforeEach(() => { sockets = []; document.body.innerHTML = ""; vi.useFakeTimers(); document.elementFromPoint = () => elementoNoPonto; });
  afterEach(() => { vi.useRealTimers(); document.elementFromPoint = original; });

  const noMac = (x: Partial<VistaNavegador> = {}) => resposta(vista({ lugar: { tipo: "mac", nome: "Mac" }, ...x }));
  function montar(r: RespostaNavegador, mostrando = true, extra: { entrarEuMesmo?: (a: string, d: string) => Promise<VistaNavegador | null> } = {}) {
    const pedidos: PedidoVistaNativa[] = [];
    let avisar: (e: EventoVistaNativa) => void = () => undefined;
    const nativo: PonteNavegadorNativo = {
      navegadorNativoColocar: async (p) => { pedidos.push(p); return { mostrando: mostrando && p.retangulo !== null }; },
      aoNavegadorNativo: (fn) => { avisar = fn; },
    };
    const { api, ops } = apiFalsa();
    const v = montarVistaNavegador({ api, agenteId: "a1", nome: () => "Ada", abrirSocket: () => { const s = new SocketFalso(); sockets.push(s); return s; }, menosMovimento: () => true, nativo, ...extra });
    document.body.append(v.el);
    const palco = palcoEm(v.el, 1280, 800);
    elementoNoPonto = palco;
    v.atualizar(r);
    v.ligar(true);
    return { v, pedidos, ops, palco, avisar: (e: EventoVistaNativa) => avisar(e) };
  }

  it("com o navegador no computador da pessoa, a vista pede a view na área da imagem e marca que o site é o de verdade", async () => {
    const { v, pedidos } = montar(noMac());
    await vi.advanceTimersByTimeAsync(0);
    expect(pedidos.at(-1)).toEqual({ agenteId: "a1", retangulo: { x: 0, y: 0, w: 1280, h: 800 }, controle: false, destaque: null });
    expect(v.el.dataset.nativo).toBe("sim");
    v.destruir();
    expect(pedidos.at(-1)?.retangulo).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("navegador no servidor: a vista não pede nada (vale a imagem de sempre)", async () => {
    const { v, pedidos } = montar(resposta(vista({ lugar: { tipo: "nod" } })));
    await vi.advanceTimersByTimeAsync(1_500);
    expect(pedidos).toEqual([]);
    expect(v.el.dataset.nativo ?? "").toBe("");
    v.destruir();
  });

  it("um menu do nod por cima da vista guarda a view; saiu o menu, ela volta", async () => {
    const { v, pedidos } = montar(noMac());
    await vi.advanceTimersByTimeAsync(0);
    elementoNoPonto = document.body;
    await vi.advanceTimersByTimeAsync(300);
    expect(pedidos.at(-1)?.retangulo).toBeNull();
    expect(v.el.dataset.nativo).toBe("");
    elementoNoPonto = v.el.querySelector(".nv-palco");
    await vi.advanceTimersByTimeAsync(300);
    expect(pedidos.at(-1)?.retangulo).toEqual({ x: 0, y: 0, w: 1280, h: 800 });
    expect(v.el.dataset.nativo).toBe("sim");
    v.destruir();
  });

  it("fechar o painel guarda a view (o bot segue trabalhando nela)", async () => {
    const { v, pedidos } = montar(noMac());
    await vi.advanceTimersByTimeAsync(0);
    v.ligar(false);
    expect(pedidos.at(-1)).toMatchObject({ agenteId: "a1", retangulo: null });
    const quantos = pedidos.length;
    await vi.advanceTimersByTimeAsync(3_000);
    expect(pedidos).toHaveLength(quantos);
    v.destruir();
  });

  it("a pessoa no controle e o botão da aprovação vão no pedido", async () => {
    const caixa = { x: 10, y: 20, w: 100, h: 40 };
    const { v, pedidos } = montar(noMac({ controle: "pessoa" }));
    await vi.advanceTimersByTimeAsync(0);
    expect(pedidos.at(-1)?.controle).toBe(true);
    v.atualizar(noMac({ controle: "precisa_de_voce", pedido: { tipo: "aprovacao", decisaoId: "d1", pergunta: "Pagar?", botao: "pagar", classe: "pagar", touchId: true, avisoTouchId: null, caixa, lembrar: null } }));
    await vi.advanceTimersByTimeAsync(0);
    expect(pedidos.at(-1)).toMatchObject({ controle: false, destaque: { tipo: "aprovacao", caixa } });
    v.destruir();
  });

  it("o app que não tem o navegador deste bot responde que não mostra: a vista segue na imagem", async () => {
    const { v } = montar(noMac(), false);
    await vi.advanceTimersByTimeAsync(0);
    expect(v.el.dataset.nativo).toBe("");
    v.destruir();
  });

  it("tocar no site sem controle pede para assumir; ⌘⇧A no site devolve; com o bot esperando a pessoa, o toque assume", async () => {
    const assistindo = montar(noMac());
    await vi.advanceTimersByTimeAsync(0);
    assistindo.avisar({ agenteId: "a1", tipo: "toque", x: 5, y: 5 });
    expect(assistindo.v.el.querySelector<HTMLElement>(".nv-dica-assumir")!.hidden).toBe(false);
    expect(assistindo.ops).toEqual([]);
    assistindo.v.destruir();

    const esperando = montar(noMac({ controle: "precisa_de_voce" }));
    await vi.advanceTimersByTimeAsync(0);
    esperando.avisar({ agenteId: "a1", tipo: "toque", x: 5, y: 5 });
    await vi.advanceTimersByTimeAsync(0);
    expect(esperando.ops).toEqual(["assumir"]);
    esperando.avisar({ agenteId: "a1", tipo: "devolver" });
    await vi.advanceTimersByTimeAsync(0);
    expect(esperando.ops).toEqual(["assumir", "devolver"]);
    esperando.v.destruir();
  });
});

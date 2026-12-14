import type { EntradaNavegador, OperacaoNavegador, RespostaNavegador, VistaNavegador } from "../../src/contracts/navegador-do-bot.ts";
import type { ControleStreamNavegador, EntradaNavegadorNoQuadro, MensagemVivoNavegador, QuadroVisto } from "../../src/contracts/navegador-stream.ts";
import { lerQuadroBinario } from "../lib/navegador-stream.ts";
import type { Api } from "../lib/api.ts";
import { movimentoReduzido } from "../lib/movimento.ts";
import {
  aoNome, avisoDaFaixa, botaoDoMouse, caixaNaVista, chaveDaBarra, chaveDaImagem, comArtigo, deNome, fraseMaiuscula, duracaoDoCursor, estadoDaPilula, estadoDaTela, htmlAvisoDoSite, htmlBarraDoNavegador, htmlEstadoDaTela,
  htmlPilula, legendaDoPasso, MS_ASSUMINDO_VISIVEL, MS_DICA_ASSUMIR, MS_DICA_TELA, MS_PEDIR_IMAGEM, MS_SEM_IMAGEM, modificadoresDe, pedidoDaImagem, pontoNoViewport, type EstadoDaTela, type EstadoPilula,
} from "../lib/navegador-vista.ts";
import { pulsarHalo } from "./tela-cheia.ts";
import { fonteDoLogin, htmlSeloDoLogin } from "../lib/navegador-cartoes.ts";
import type { EventoVistaNativa, PonteNavegadorNativo } from "../../src/contracts/navegador-nativo.ts";
import { areaCoberta, assinarNavegadorNativo, MS_CONFERIR_NATIVO, MS_REPETIR_NATIVO, pedidoDaVista, retanguloDoSite } from "../lib/navegador-nativo.ts";

/**
 * A vista do navegador do bot (ADR-190; Paper D1–D4, D1d, D8): UM elemento por bot, que viaja entre os hospedeiros (o
 * painel ao lado, a aba, a tela cheia e a folha do celular) sem reconectar — "a vista viaja, mesmo elemento" (D8). Liga o
 * canal ao vivo (`urlVivoNavegador`), desenha os JPEG num `<img>` com letterbox claro, desenha por cima só o cursor do bot,
 * o anel, a ondinha e o realce da aprovação, e repassa o mouse e o teclado da pessoa só com ela no controle.
 *
 * As regras puras (pílula, barra, estados, coordenadas) estão em web/lib/navegador-vista.ts; aqui só o DOM e o canal.
 */

export type Hospedeiro = "painel" | "aba" | "tela-cheia" | "folha";

/** O WebSocket que a vista usa (os testes passam um falso). */
export type SocketDaVista = {
  onopen: ((e: unknown) => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: { code: number }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  send(dados: string): void;
  close(codigo?: number): void;
  readyState: number;
  binaryType?: BinaryType;
};

export type OpcoesDaVista = {
  api: Pick<Api, "operarNavegador" | "irParaNoNavegador" | "trocarAbaDoNavegador" | "urlVivoNavegador" | "urlArquivoDoNavegador" | "navegador">;
  agenteId: string;
  nome: () => string;
  /** A vista mudou por fora do REST (o canal trouxe uma nova, ou uma operação respondeu): quem hospeda redesenha. */
  aoMudar?: (r: RespostaNavegador) => void;
  /** Erro de uma ação da pessoa (a tela mostra a faixa de erro de sempre). */
  aoErro?: (e: unknown) => void;
  /** A aprovação no ponto sem volta (A1): a mesma decisão da conversa. */
  decidir?: (decisaoId: string, aprovar: boolean, sempre: boolean) => Promise<void>;
  /** O "Entrar eu mesmo" do cartão de login (L1): a mesma escolha, feita tocando a tela. Devolve a vista nova. */
  entrarEuMesmo?: (agenteId: string, decisaoId: string) => Promise<VistaNavegador | null>;
  /** Os testes passam um socket falso e o relógio; o padrão é o WebSocket do navegador. */
  abrirSocket?: (url: string) => SocketDaVista;
  /** ADR-209: a ponte do app que põe o site de verdade na área da imagem (padrão: `window.nodDesktop`; null = sem). */
  nativo?: PonteNavegadorNativo | null;
  agora?: () => number;
  menosMovimento?: () => boolean;
};

/** O canal caiu: tenta de novo em 1, 2, 4 e 8 s (o último se repete), como a tela do computador. */
export const ESPERAS_DO_CANAL_MS = [1_000, 2_000, 4_000, 8_000] as const;
/** XUM-62: a fração máxima que o acaso tira de cada espera de reconexão (nunca passa da espera da tabela). */
export const JITTER_DO_CANAL = 0.2;
/**
 * XUM-62: o canal v1 calado por este tempo está morto (o servidor manda heartbeat a cada 10 s; é o mesmo prazo de 25 s
 * do lado de lá, PRAZO_HEARTBEAT_STREAM_MS): a vista fecha e religa em vez de ficar no quadro parado sem avisar.
 */
export const MS_CANAL_CALADO = 25_000;
/** D3, 4: sem o canal, a imagem a cada 2 s (a vista relê o REST e o canal tenta de novo). */
export const MS_IMAGEM_REDE_FRACA = 2_000;
/** D8: a ondinha do clique e o anel (entrada). */
export const MS_ONDINHA = 300;
/** D2, B: a linha de carregamento completa e some em 200 ms. */
export const MS_CARREGOU = 200;
/** D8: o texto da pílula ao assumir/devolver troca em fade cruzado de 180 ms (reduzir movimento: troca seca). */
export const MS_CRUZAR_PILULA = 180;
/** Os estados da pílula entre os quais a troca é cruzada (assumir e devolver, D4). */
const ESTADOS_CRUZADOS: ReadonlySet<string> = new Set(["assistindo", "assumindo", "controle", "precisa"]);
/**
 * Emenda de 2026-11-20 da ADR-190 (item 4): o tamanho da área da vista vai ao servidor 600 ms depois do fim de um
 * redimensionamento (arrastar a alça manda um só, no fim), e ele ajusta o Chrome do bot.
 */
export const MS_TAMANHO_PARADO = 600;

export type VistaMontada = {
  el: HTMLElement;
  /** Chegou uma vista nova pelo REST (o reducer): redesenha o que mudou. */
  atualizar(r: RespostaNavegador | null): void;
  /** Muda o hospedeiro (painel, aba, tela cheia, folha): a legenda e o celular mudam de lugar. */
  hospedar(h: Hospedeiro): void;
  /** A vista ficou visível/invisível (fechar o painel desliga o canal; o bot continua). */
  ligar(visivel: boolean): void;
  assumir(): Promise<void>;
  devolver(): Promise<void>;
  operar(op: OperacaoNavegador): Promise<void>;
  resposta(): RespostaNavegador | null;
  controleComPessoa(): boolean;
  focar(): void;
  destruir(): void;
};

const MAX_ENTRADA_FILA = 1_000;

export function montarVistaNavegador(o: OpcoesDaVista): VistaMontada {
  const agora = o.agora ?? (() => Date.now());
  const menosMovimento = o.menosMovimento ?? (() => movimentoReduzido());
  const el = document.createElement("section");
  el.className = "nv-vista";
  el.dataset.agente = o.agenteId;
  el.innerHTML = `<p class="nv-legenda" aria-live="off"></p>`
    + `<div class="nv-aviso-lugar"></div>`
    + `<div class="nv-moldura">`
    + `<div class="nv-barra"></div>`
    + `<div class="nv-carregando" aria-hidden="true"><i></i></div>`
    + `<div class="nv-palco" tabindex="-1" role="application" aria-roledescription="tela do navegador">`
    + `<img class="nv-quadro" alt="" draggable="false" hidden>`
    + `<div class="nv-camada" aria-hidden="true"><span class="nv-realce" hidden></span><span class="nv-anel" hidden></span><span class="nv-ondinha" hidden></span><span class="nv-rolar" hidden></span>`
    + `<span class="nv-cursor" hidden><span class="nv-cursor-y"><svg width="18" height="20" viewBox="0 0 18 20" aria-hidden="true"><path d="M2 2l13 7-6 1.6L6 17 2 2z" fill="currentColor"/></svg><b class="nv-cursor-nome"></b></span></span></div>`
    + `<div class="nv-estado-lugar"></div>`
    + `<span class="nv-dica-assumir" role="status" hidden>Assumir para mexer</span>`
    + `<span class="nv-dica-tela" hidden>A tela mudou. Confira e tente de novo.</span>`
    + `<input class="nv-teclado" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Digitar no site" tabindex="-1">`
    + `</div></div>`
    + `<div class="nv-faixa"><div class="nv-pilula-lugar"></div><div class="nv-selo-lugar"></div><button type="button" class="nv-teclado-bt" data-nv="teclado" hidden aria-label="Abrir o teclado">Teclado</button></div>`
    + `<p class="nv-anuncio sr-only" aria-live="polite"></p>`;
  const q = <T extends HTMLElement = HTMLElement>(s: string) => el.querySelector<T>(s)!;
  const legenda = q(".nv-legenda");
  const avisoLugar = q(".nv-aviso-lugar");
  const moldura = q(".nv-moldura");
  const barra = q(".nv-barra");
  const carregando = q(".nv-carregando");
  const palco = q(".nv-palco");
  const img = q<HTMLImageElement>(".nv-quadro");
  const cursor = q(".nv-cursor");
  const cursorY = q(".nv-cursor-y");
  const cursorNome = q(".nv-cursor-nome");
  const anel = q(".nv-anel");
  const ondinha = q(".nv-ondinha");
  const realce = q(".nv-realce");
  const rolar = q(".nv-rolar");
  const estadoEl = q(".nv-estado-lugar");
  const dica = q(".nv-dica-assumir");
  const dicaTela = q(".nv-dica-tela");
  const pilulaLugar = q(".nv-pilula-lugar");
  const seloLugar = q(".nv-selo-lugar");
  const teclado = q<HTMLInputElement>(".nv-teclado");
  const tecladoBt = q<HTMLButtonElement>(".nv-teclado-bt");
  const anuncio = q(".nv-anuncio");
  // XUM-63: o quadro passa a ser o exibido quando o `<img>` carrega (o anterior segue na tela até lá).
  img.addEventListener("load", () => {
    if (aExibir && img.src === aExibir.url) { exibido = { streamId: aExibir.streamId, seq: aExibir.seq }; aExibir = null; }
  });

  let r: RespostaNavegador | null = null;
  let host: Hospedeiro = "painel";
  let visivel = false;
  let destruida = false;
  let sock: SocketDaVista | null = null;
  let tentativas = 0;
  let timerCanal = 0;
  /** XUM-62: o vigia do canal v1 (desligado com o canal). */
  let timerCalado = 0;
  let timerImagem = 0;
  let canalCaiu = false;
  let temQuadro = false;
  let tamQuadro = { w: 0, h: 0 };
  let assumindoDesde: number | null = null;
  let timerAssumindo = 0;
  let timerDica = 0;
  let editando: string | null = null;
  let pintadoBarra = "";
  let pintadoPilula = "";
  let pintadoSelo = "";
  let pintadoEstado = "";
  let pintadoAviso = "";
  let ultimoPasso = 0;
  let cursorEm: { x: number; y: number } | null = null;
  let carregandoAntes = false;
  let timerCarregou = 0;
  let geracao = 0;
  let timerTamanho = 0;
  let tamanhoMandado = "";
  /** NOD-507: a chave da imagem (aba ativa, pedido, lugar, Chrome ligado) do quadro que está na tela. */
  let chaveImagem = "";
  /** O último pedido (ajuda ou login) visto: só um pedido novo tira o quadro, o que fecha não. */
  let pedidoImagem = "";
  /**
   * NOD-507 (revisão): a última vista que veio pelo canal ao vivo, na ordem dos quadros. Com ela, a releitura por REST (o
   * SSE, a resposta de uma operação), que pode chegar depois de uma vista mais nova, não muda a chave e não tira o quadro
   * novo. Sem o canal (null), a vista de agora vale.
   */
  let vistaDoCanal: VistaNavegador | null = null;
  let semImagem = false;
  let timerSemImagem = 0;
  /** XUM-15: o pedido calado da imagem (uma vez por aba/pedido), antes de qualquer aviso. */
  let timerPedirImagem = 0;
  let pediuImagem = false;
  let streamId: string | null = null;
  let streamSeq = 0;
  /**
   * XUM-63: o quadro que está de fato na tela (o `<img>` carregou), o que a entrada leva; e o que chegou e ainda carrega.
   * Até carregar, quem clica clicou no anterior.
   */
  let exibido: QuadroVisto | null = null;
  let aExibir: (QuadroVisto & { url: string }) | null = null;
  /** XUM-63: onde foi o último toque, para a dica "A tela mudou" aparecer perto dele. */
  let ultimoToque: { clientX: number; clientY: number } | null = null;
  let timerDicaTela = 0;
  let urlDoQuadro: string | null = null;

  const vista = (): VistaNavegador | null => r?.vista ?? null;
  const controla = (): boolean => vista()?.controle === "pessoa";
  // O quadro manda: o clique e o realce seguem a imagem que a pessoa vê. medido em 2026-11-20: a vista dizia 1280×720 (o
  // padrão) e o Chrome do bot mandava quadros de 1280×633; com a imagem limitada pela altura, a conta pela vista errava o y.
  const viewport = (): { w: number; h: number } => {
    if (tamQuadro.w > 0 && tamQuadro.h > 0) return tamQuadro;
    const v = vista()?.viewport;
    return v && v.w > 0 && v.h > 0 ? v : { w: 1280, h: 800 };
  };
  const tamanhoDoPalco = (): { w: number; h: number } => {
    const b = palco.getBoundingClientRect();
    return { w: b.width, h: b.height };
  };

  // ---- o desenho -----------------------------------------------------------------------------------------------------------

  function estadoAgora(): EstadoDaTela {
    return estadoDaTela(r, { temQuadro, redeFraca: canalCaiu && temQuadro, semImagem });
  }

  /** NOD-507: o quadro sai da tela (outra aba, outro pedido, Chrome religado, painel reaberto): nunca o de outra aba. */
  function soltarQuadro(): void {
    temQuadro = false;
    tamQuadro = { w: 0, h: 0 };
    img.removeAttribute("src");
    soltarUrlDoQuadro();
    exibido = null;
    aExibir = null;
    // Sem imagem na tela, o `resume` pede o quadro mais novo de novo (o mesmo stream, a partir do zero).
    streamSeq = 0;
  }
  function pararSemImagem(): void {
    if (timerSemImagem) { window.clearTimeout(timerSemImagem); timerSemImagem = 0; }
    if (timerPedirImagem) { window.clearTimeout(timerPedirImagem); timerPedirImagem = 0; }
  }
  /**
   * NOD-507: confere a chave da imagem antes de pintar. Mudou, o quadro sai. Sem quadro, com a tela visível e o Chrome
   * ligado, conta MS_SEM_IMAGEM até "A imagem da tela não chegou" com Tentar de novo (nunca o quadro velho). XUM-15: antes
   * disso, em MS_PEDIR_IMAGEM, pede a imagem de novo sem mostrar nada (o QR aparece direto, sem o aviso no meio).
   */
  function conferirImagem(): void {
    const v = vista();
    const chave = chaveDaImagem(vistaDoCanal ?? v);
    const pedido = pedidoDaImagem(vistaDoCanal ?? v);
    if (chave !== chaveImagem || (pedido && pedido !== pedidoImagem)) {
      chaveImagem = chave;
      if (pedido) pedidoImagem = pedido;
      if (temQuadro) soltarQuadro();
      semImagem = false;
      pediuImagem = false;
      pararSemImagem();
    }
    const esperando = visivel && !temQuadro && !!v && !v.segredoNaPagina && (v.estado === "ao_vivo" || v.estado === "terminou" || v.estado === "rede_fraca" || v.estado === "conectando");
    if (!esperando) { semImagem = false; pararSemImagem(); return; }
    if (!semImagem && !timerSemImagem) {
      timerSemImagem = window.setTimeout(() => { timerSemImagem = 0; if (!temQuadro && !destruida) { semImagem = true; pintar(); } }, MS_SEM_IMAGEM);
      if (!pediuImagem) timerPedirImagem = window.setTimeout(() => { timerPedirImagem = 0; if (!temQuadro && !destruida && visivel) { pediuImagem = true; void pedirImagemCalado(); } }, MS_PEDIR_IMAGEM);
    }
  }

  /** XUM-15: o `focar` sem aviso: a falha não vira erro na tela (o aviso de MS_SEM_IMAGEM, com Tentar de novo, cobre). */
  async function pedirImagemCalado(): Promise<void> {
    try {
      const resp = await o.api.operarNavegador(o.agenteId, "focar");
      if (!destruida) mudouVista(resp.vista);
    } catch { /* o aviso de MS_SEM_IMAGEM cobre */ }
  }

  /** NOD-507: o Tentar de novo da imagem que não chegou: o servidor traz a aba e reabre o stream; o canal caído religa. */
  function tentarImagem(): void {
    semImagem = false;
    pararSemImagem();
    pintar();
    if (!sock) { tentativas = 0; if (timerCanal) { window.clearTimeout(timerCanal); timerCanal = 0; } ligarCanal(); }
    void operar("focar");
  }

  function pintar(): void {
    if (destruida) return;
    conferirImagem();
    const v = vista();
    const nome = o.nome();
    const e = estadoAgora();
    el.dataset.host = host;
    el.dataset.estado = e;
    const pilula: EstadoPilula | null = v ? estadoDaPilula(v, assumindoDesde, agora()) : null;
    // D3, 8 e 9: a moldura preta de 2 px no controle, azul em "precisa de você" (login e aprovação contam).
    moldura.dataset.controle = !v ? "" : v.controle === "pessoa" && (!v.pedido || v.pedido.tipo === "ajuda") ? "pessoa" : (v.controle === "precisa_de_voce" || v.pedido) ? "precisa" : "bot";
    // A legenda do passo sai da vista (D1d): só na aba, na linha acima da vista.
    legenda.textContent = host === "aba" ? legendaDoPasso(nome, v, "aba") : "";
    legenda.hidden = host !== "aba";
    // Os avisos do site (D2, D): a faixa fina entre o cabeçalho e a vista. Rede fraca também mora aqui (sem selo na imagem).
    const avisoHtml = e === "rede_fraca" ? '<div class="nv-aviso-site" data-tipo="rede" role="status"><b>Imagem a cada 2 s</b><span class="nv-aviso-txt">A conexão está fraca; volta ao vivo sozinha.</span></div>' : htmlAvisoDoSite(avisoDaFaixa(v), (id) => o.api.urlArquivoDoNavegador(o.agenteId, id));
    if (avisoHtml !== pintadoAviso) { avisoLugar.innerHTML = avisoHtml; pintadoAviso = avisoHtml; }
    // A barra: só com o navegador ligado (no desligado, na pausa e no erro, a vista é o estado).
    const comBarra = !!v && (v.abas.length > 0 || v.estado === "ao_vivo" || v.estado === "terminou" || v.estado === "rede_fraca");
    barra.hidden = !comBarra;
    if (v && comBarra) {
      const chave = `${chaveDaBarra(v)}|${nome}|${editando === null ? "" : "e"}`;
      if (chave !== pintadoBarra) {
        const foco = document.activeElement?.classList.contains("nv-endereco-input") && barra.contains(document.activeElement);
        barra.innerHTML = htmlBarraDoNavegador(v, { nome, editando });
        pintadoBarra = chave;
        if (foco) barra.querySelector<HTMLInputElement>(".nv-endereco-input")?.focus();
      }
    }
    // A linha de carregamento (D2, B): avança enquanto a aba ativa carrega; completa e some em 200 ms.
    const carregandoAgora = !!v?.abas.find((a) => a.ativa)?.carregando;
    if (carregandoAgora !== carregandoAntes) {
      if (timerCarregou) { window.clearTimeout(timerCarregou); timerCarregou = 0; }
      if (carregandoAgora) carregando.dataset.fase = "andando";
      else {
        carregando.dataset.fase = "completo";
        timerCarregou = window.setTimeout(() => { timerCarregou = 0; carregando.dataset.fase = ""; }, MS_CARREGOU);
      }
      carregandoAntes = carregandoAgora;
    }
    // O estado (D3): esqueleto, ligando, parados, erro, segredo.
    const htmlEstado = htmlEstadoDaTela(e, v, nome);
    if (htmlEstado !== pintadoEstado) { estadoEl.innerHTML = htmlEstado; pintadoEstado = htmlEstado; }
    img.hidden = !temQuadro || e === "segredo" || e === "desligado" || e === "pausa" || e === "erro" || e === "indisponivel" || e === "ligando";
    // A pílula (D1b, A) na faixa de 52 px. Sem vista ou parada, sem pílula (o estado tem o botão).
    const comPilula = !!v && pilula !== null && (e === "ao_vivo" || e === "rede_fraca" || e === "terminou" || e === "segredo" || e === "conectando" || v.pedido !== null || v.controle !== "bot");
    const htmlP = comPilula ? htmlPilula(nome, pilula!, v!.pedido, e === "terminou" && pilula === "assistindo" ? v!.atividadeEm : null, v!.devolveEm ?? null, v!.aparelho) : "";
    if (htmlP !== pintadoPilula) {
      const tinhaFoco = pilulaLugar.contains(document.activeElement);
      const antiga = pilulaLugar.querySelector<HTMLElement>(".nv-pilula:not(.nv-pilula-sai)");
      pilulaLugar.innerHTML = htmlP;
      pintadoPilula = htmlP;
      cruzarPilula(antiga, pilulaLugar.querySelector<HTMLElement>(".nv-pilula:not(.nv-pilula-sai)"));
      if (tinhaFoco) pilulaLugar.querySelector<HTMLElement>(".nv-pilula:not(.nv-pilula-sai) button:not([disabled])")?.focus();
    }
    // L3: "Entrando com o 1Password…" embaixo da vista, enquanto o Mac confirma ou o segredo está na página.
    // Enquanto o Mac confirma, o selo toma o lugar da pílula (Paper L3: não há o que assumir nem devolver). Com o segredo
    // já na página, os dois ficam (a pessoa pode assumir); a faixa quebra a linha se faltar largura.
    const htmlS = htmlSeloDoLogin(v, fonteDoLogin(o.agenteId));
    if (htmlS !== pintadoSelo) { seloLugar.innerHTML = htmlS; pintadoSelo = htmlS; }
    pilulaLugar.hidden = v?.pedido?.tipo === "login" && v.pedido.etapa === "confirme_no_mac";
    // Celular: no controle, o botão do teclado abre a digitação simples.
    tecladoBt.hidden = !(host === "folha" && controla());
    palco.dataset.controle = controla() ? "pessoa" : "bot";
    palco.tabIndex = controla() ? 0 : -1;
    palco.setAttribute("aria-label", controla() ? `Tela do navegador ${deNome(nome)}, você está no controle` : `Tela do navegador ${deNome(nome)}`);
    cursorNome.textContent = nome;
    pintarCamada();
    if (visivel) conferirNativo();
  }

  /**
   * D8 (assumir e devolver): o texto da pílula troca em fade cruzado de 180 ms. A pílula velha fica por cima, sem clique nem
   * leitor de tela, e some enquanto a nova aparece; com movimento reduzido a troca é seca. Outras trocas (login, aprovação)
   * não cruzam: são outra pergunta, não o mesmo controle mudando de mão.
   */
  let timerCruzar = 0;
  function cruzarPilula(antiga: HTMLElement | null, nova: HTMLElement | null): void {
    pilulaLugar.querySelector(".nv-pilula-sai")?.remove();
    if (timerCruzar) { window.clearTimeout(timerCruzar); timerCruzar = 0; }
    if (!antiga || !nova || menosMovimento()) return;
    const de = antiga.dataset.estado ?? "";
    const para = nova.dataset.estado ?? "";
    if (de === para || !ESTADOS_CRUZADOS.has(de) || !ESTADOS_CRUZADOS.has(para)) return;
    antiga.classList.add("nv-pilula-sai");
    antiga.setAttribute("aria-hidden", "true");
    antiga.inert = true;
    antiga.removeAttribute("role");
    pilulaLugar.append(antiga);
    nova.classList.add("nv-pilula-entra");
    timerCruzar = window.setTimeout(() => { timerCruzar = 0; antiga.remove(); nova.classList.remove("nv-pilula-entra"); }, MS_CRUZAR_PILULA);
  }

  /** O que o bot faz, por cima da imagem (D2, C): o cursor com o nome, o anel no alvo, a ondinha e a barra de rolagem. */
  function pintarCamada(): void {
    const v = vista();
    const caixa = tamanhoDoPalco();
    const vp = viewport();
    // A1: o botão do site da aprovação, marcado em azul.
    const pedidoCaixa = v?.pedido?.tipo === "aprovacao" ? v.pedido.caixa : null;
    if (pedidoCaixa && temQuadro) {
      const c = caixaNaVista(pedidoCaixa, caixa, vp);
      Object.assign(realce.style, { left: `${c.x}px`, top: `${c.y}px`, width: `${c.w}px`, height: `${c.h}px` });
      realce.hidden = false;
    } else realce.hidden = true;
    const passo = v?.passo ?? null;
    const comCursor = !!v && !!passo?.caixa && v.controle !== "pessoa" && temQuadro && passo.tipo !== "esperar" && estadoAgora() !== "segredo";
    if (!comCursor || !passo?.caixa) {
      cursor.hidden = true;
      anel.hidden = true;
      rolar.hidden = !(passo?.tipo === "rolar" && temQuadro && v?.controle !== "pessoa");
      if (!comCursor) cursorEm = null;
      return;
    }
    const c = caixaNaVista(passo.caixa, caixa, vp);
    const alvo = { x: c.x + c.w / 2, y: c.y + c.h / 2 };
    const reduzido = menosMovimento();
    const ms = reduzido ? 0 : duracaoDoCursor(cursorEm, alvo);
    // A curva (D8): o X anda em ease-in-out e o Y em ease-out, em camadas separadas — o caminho sai curvo.
    cursor.style.transition = ms ? `transform ${ms}ms cubic-bezier(.45,0,.55,1)` : "none";
    cursorY.style.transition = ms ? `transform ${ms}ms cubic-bezier(.2,.7,.3,1)` : "none";
    cursor.style.transform = `translateX(${alvo.x}px)`;
    cursorY.style.transform = `translateY(${alvo.y}px)`;
    cursor.hidden = false;
    cursor.classList.toggle("esmaecido", v.controle === "soltando");
    cursorEm = alvo;
    // O anel verde no alvo (mirar, e no clique) — aparece 300 ms antes do clique (o servidor manda o "mirar" antes).
    Object.assign(anel.style, { left: `${c.x - 3}px`, top: `${c.y - 3}px`, width: `${c.w + 6}px`, height: `${c.h + 6}px` });
    anel.hidden = !(passo.tipo === "mirar" || passo.tipo === "clicar");
    rolar.hidden = passo.tipo !== "rolar";
    // A ondinha roxa no clique (300 ms), uma vez por passo.
    if (passo.tipo === "clicar" && passo.em !== ultimoPasso && !reduzido) {
      Object.assign(ondinha.style, { left: `${alvo.x}px`, top: `${alvo.y}px` });
      ondinha.hidden = false;
      ondinha.classList.remove("tocando");
      void ondinha.offsetWidth;
      ondinha.classList.add("tocando");
      window.setTimeout(() => { ondinha.hidden = true; ondinha.classList.remove("tocando"); }, MS_ONDINHA + 20);
    }
    ultimoPasso = passo.em;
  }

  // ---- o site de verdade, no app (ADR-209) ----------------------------------------------------------------------------------

  const ponteNativa: PonteNavegadorNativo | null = o.nativo !== undefined ? o.nativo : (typeof window !== "undefined" ? window.nodDesktop ?? null : null);
  let nativoMandado = "";
  let nativoMandadoEm = 0;
  /** Esta vista foi a última a pedir a view na janela (só quem pediu a guarda ao sair). */
  let nativoPedi = false;
  let nativoSeq = 0;
  let timerNativo = 0;
  let soltarNativo: (() => void) | null = null;

  /**
   * Diz ao app onde o site fica agora (ou que ele sai). A view fica acima da página inteira, então a vista confere a cada
   * MS_CONFERIR_NATIVO o retângulo e se algo do nod está por cima; o pedido só vai quando muda (ou de MS_REPETIR_NATIVO
   * em MS_REPETIR_NATIVO). Sem o app, ou com o navegador do bot em outro lugar, nada muda: vale a imagem.
   */
  function conferirNativo(forcar = false): void {
    const colocar = ponteNativa?.navegadorNativoColocar;
    if (!colocar) return;
    const b = palco.getBoundingClientRect();
    const retangulo = visivel && !destruida ? retanguloDoSite({ x: b.left, y: b.top, w: b.width, h: b.height }, viewport()) : null;
    const coberta = !!retangulo && areaCoberta(retangulo, palco, (x, y) => document.elementFromPoint(x, y));
    const pedido = pedidoDaVista({ agenteId: o.agenteId, visivel: visivel && !destruida, vista: vista(), retangulo, coberta });
    // Quem nunca pediu a view não manda "guardar": outra vista do mesmo bot (o painel e a aba) pode estar com ela.
    if (!pedido.retangulo && !nativoPedi) return;
    const chave = JSON.stringify(pedido);
    if (!forcar && chave === nativoMandado && agora() - nativoMandadoEm < MS_REPETIR_NATIVO) return;
    nativoMandado = chave;
    nativoMandadoEm = agora();
    nativoPedi = pedido.retangulo !== null;
    const minha = ++nativoSeq;
    const aplicar = (mostrando: boolean): void => {
      if (minha !== nativoSeq || destruida) return;
      el.dataset.nativo = mostrando ? "sim" : "";
    };
    colocar(pedido).then((resp) => aplicar(resp.mostrando), () => aplicar(false));
  }
  function ligarNativo(): void {
    if (!ponteNativa?.navegadorNativoColocar || timerNativo) return;
    soltarNativo ??= assinarNavegadorNativo(ponteNativa, o.agenteId, aoEventoNativo);
    timerNativo = window.setInterval(() => conferirNativo(), MS_CONFERIR_NATIVO);
    conferirNativo(true);
  }
  function desligarNativo(): void {
    if (timerNativo) { window.clearInterval(timerNativo); timerNativo = 0; }
    conferirNativo(true);
    soltarNativo?.();
    soltarNativo = null;
  }
  /** A view avisa: a pessoa tocou no site sem estar no controle, pediu para devolver (⌘⇧A), ou o navegador abriu/fechou. */
  function aoEventoNativo(e: EventoVistaNativa): void {
    if (destruida || !visivel) return;
    if (e.tipo === "mudou") { conferirNativo(true); return; }
    if (e.tipo === "devolver") { void devolver(); return; }
    if (controla()) return;
    const v = vista();
    if (esperaAPessoa()) {
      if (v?.pedido?.tipo === "login") void o.entrarEuMesmo!(o.agenteId, v.pedido.decisaoId).then((nova) => { if (nova && !destruida) mudouVista(nova); }, (err: unknown) => o.aoErro?.(err));
      else void assumir();
      return;
    }
    const b = palco.getBoundingClientRect();
    mostrarDicaAssumir({ clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 });
  }

  // ---- o canal ao vivo -----------------------------------------------------------------------------------------------------

  function mudouVista(nova: VistaNavegador): void {
    const antes = r;
    r = { vista: nova, disponivel: antes?.disponivel ?? true };
    if (nova.controle !== "pessoa") editando = null;
    pintar();
    o.aoMudar?.(r);
  }

  function ligarCanal(): void {
    if (sock || destruida || !visivel) return;
    if (timerCanal) { window.clearTimeout(timerCanal); timerCanal = 0; }
    const minha = ++geracao;
    let s: SocketDaVista;
    try {
      s = (o.abrirSocket ?? ((url: string) => new WebSocket(url) as unknown as SocketDaVista))(o.api.urlVivoNavegador(o.agenteId));
    } catch { agendarCanal(); return; }
    sock = s;
    let sinalEm = Date.now();
    try { s.binaryType = "arraybuffer"; } catch { /* dublê ou implementação antiga */ }
    s.onopen = () => {
      if (minha !== geracao) return;
      tentativas = 0;
      tamanhoMandado = "";
      // XUM-63: `entradaComQuadro` = o clique, a rolagem e a tecla desta web levam o quadro exibido (o servidor confere).
      try { s.send(JSON.stringify({ t: "resume", v: 1, streamId, seq: streamSeq, entradaComQuadro: true } satisfies ControleStreamNavegador)); } catch { /* a reconexão cuida */ }
      mandarTamanho();
    };
    s.onmessage = (ev) => {
      if (minha !== geracao) return;
      sinalEm = Date.now();
      if (ev.data instanceof ArrayBuffer) {
        const q = lerQuadroBinario(ev.data);
        if (!q || (streamId !== null && q.streamId !== streamId)) return;
        // Repetido ou fora de ordem: não pinta, mas confirma o mais novo que tem (sem ACK o servidor não manda o próximo).
        if (q.seq <= streamSeq) { try { s.send(JSON.stringify({ t: "ack", v: 1, streamId: q.streamId, seq: streamSeq })); } catch { /* a reconexão cuida */ } return; }
        streamId = q.streamId;
        streamSeq = q.seq;
        soltarUrlDoQuadro();
        urlDoQuadro = URL.createObjectURL(new Blob([q.jpeg.slice().buffer], { type: "image/jpeg" }));
        img.src = urlDoQuadro;
        aExibir = { streamId: q.streamId, seq: q.seq, url: urlDoQuadro };
        tamQuadro = { w: q.w, h: q.h };
        const primeiro = !temQuadro;
        temQuadro = true;
        try { s.send(JSON.stringify({ t: "ack", v: 1, streamId, seq: streamSeq })); } catch { /* a reconexão cuida */ }
        if (primeiro) { semImagem = false; pararSemImagem(); }
        if (canalCaiu || primeiro) { canalCaiu = false; pararImagem(); pintar(); }
        return;
      }
      if (typeof ev.data !== "string") return;
      let m: MensagemVivoNavegador;
      try { m = JSON.parse(ev.data) as MensagemVivoNavegador; } catch { return; }
      if (m.t === "stream") {
        if (m.v !== 1) return;
        if (!m.resumed) streamSeq = 0;
        streamId = m.streamId;
        // Só o servidor v1 manda heartbeat: o vigia arma aqui (o servidor antigo nunca manda `stream`).
        if (!timerCalado) {
          timerCalado = window.setInterval(() => {
            if (minha !== geracao) { pararCalado(); return; }
            if (Date.now() - sinalEm < MS_CANAL_CALADO) return;
            geracao++;
            sock = null;
            try { s.close(4000); } catch { /* já fechado */ }
            caiuCanal();
          }, MS_CANAL_CALADO / 5);
        }
      } else if (m.t === "heartbeat") {
        try { s.send(JSON.stringify({ t: "heartbeat", v: 1, em: m.em })); } catch { /* a reconexão cuida */ }
      } else if (m.t === "quadro") {
        if (typeof m.jpeg !== "string") return;
        soltarUrlDoQuadro();
        img.src = `data:image/jpeg;base64,${m.jpeg}`;
        // O servidor antigo (sem v1) não confere o quadro; o JSON não tem streamId.
        exibido = null;
        aExibir = null;
        tamQuadro = { w: m.w, h: m.h };
        const primeiro = !temQuadro;
        temQuadro = true;
        if (primeiro) { semImagem = false; pararSemImagem(); }
        if (canalCaiu || primeiro) { canalCaiu = false; pararImagem(); pintar(); }
      } else if (m.t === "entrada_recusada") {
        mostrarDicaTela();
      } else if (m.t === "vista") { vistaDoCanal = m.vista; mudouVista(m.vista); }
      else if (m.t === "fim") {
        // Outra janela pegou a vista (ou o servidor vai desligar): a próxima tentativa religa quando esta voltar à frente.
        canalCaiu = m.motivo !== "outra_janela";
      }
    };
    s.onclose = (ev) => {
      if (minha !== geracao) return;
      sock = null;
      // 4403: não é a dona (não tenta de novo). 4409: outra janela abriu; tenta de novo devagar.
      if (ev.code === 4403) { pararCalado(); vistaDoCanal = null; return; }
      caiuCanal();
    };
    s.onerror = () => undefined;
  }

  /** O canal caiu (fechou ou ficou calado além de MS_CANAL_CALADO): rede fraca, a imagem pelo REST e a reconexão. */
  function caiuCanal(): void {
    pararCalado();
    vistaDoCanal = null;
    if (destruida || !visivel) return;
    canalCaiu = true;
    pintar();
    armarImagem();
    agendarCanal();
  }
  function pararCalado(): void {
    if (timerCalado) { window.clearInterval(timerCalado); timerCalado = 0; }
  }
  function soltarUrlDoQuadro(): void {
    if (urlDoQuadro) { URL.revokeObjectURL(urlDoQuadro); urlDoQuadro = null; }
  }

  function agendarCanal(): void {
    if (timerCanal || destruida || !visivel) return;
    const base = ESPERAS_DO_CANAL_MS[Math.min(tentativas++, ESPERAS_DO_CANAL_MS.length - 1)]!;
    // XUM-62: até 20% a menos, ao acaso, para as abas que caíram juntas não voltarem no mesmo instante.
    const ms = Math.round(base * (1 - Math.random() * JITTER_DO_CANAL));
    timerCanal = window.setTimeout(() => { timerCanal = 0; ligarCanal(); }, ms);
  }

  function desligarCanal(): void {
    geracao++;
    const s = sock;
    sock = null;
    vistaDoCanal = null;
    if (timerCanal) { window.clearTimeout(timerCanal); timerCanal = 0; }
    pararCalado();
    pararImagem();
    try { s?.close(1000); } catch { /* já fechado */ }
  }

  /** D3, 4: sem o canal, a vista relê o REST a cada 2 s (a pílula e os estados seguem certos) até ele voltar. */
  function armarImagem(): void {
    if (timerImagem) return;
    timerImagem = window.setInterval(() => {
      if (!canalCaiu || destruida || !visivel) { pararImagem(); return; }
      void o.api.navegador(o.agenteId).then((nova) => { if (!destruida) { r = nova; pintar(); o.aoMudar?.(nova); } }).catch(() => undefined);
    }, MS_IMAGEM_REDE_FRACA);
  }
  function pararImagem(): void {
    if (timerImagem) { window.clearInterval(timerImagem); timerImagem = 0; }
  }

  /** A área da vista em CSS px, se mudou desde a última vez (o servidor decide se o Chrome muda). */
  function mandarTamanho(): void {
    if (!sock || sock.readyState !== 1) return;
    const t = tamanhoDoPalco();
    // definido em 2026-11-20 (D1d + emenda do item 4): a faixa do aviso do site encolhe a vista só enquanto está lá; o Chrome
    // do bot fica do tamanho sem ela (senão cada aviso mudava o viewport e derrubava a leitura do bot, e o que sobrava
    // abaixo do limiar de 8 % virava faixa cinza embaixo da imagem depois que o aviso saía).
    const aviso = el.querySelector<HTMLElement>(".nv-aviso-site");
    if (aviso) t.h += aviso.getBoundingClientRect().height + (parseFloat(getComputedStyle(aviso).marginBottom) || 0);
    if (t.w < 120 || t.h < 120) return;
    const chave = `${Math.round(t.w)}x${Math.round(t.h)}`;
    if (chave === tamanhoMandado) return;
    tamanhoMandado = chave;
    try { sock.send(JSON.stringify({ t: "tamanho", w: Math.round(t.w), h: Math.round(t.h) } satisfies EntradaNavegador)); } catch { /* o canal caiu; a reconexão manda de novo */ }
  }
  function agendarTamanho(): void {
    if (timerTamanho) window.clearTimeout(timerTamanho);
    timerTamanho = window.setTimeout(() => { timerTamanho = 0; mandarTamanho(); }, MS_TAMANHO_PARADO);
  }

  /** XUM-63: a entrada vai com o quadro que a pessoa via quando a fez (no toque que assume, o de antes de assumir). */
  function enviar(e: EntradaNavegador, quadro: QuadroVisto | null = exibido): void {
    if (!sock || sock.readyState !== 1 || !controla()) return;
    try { sock.send(JSON.stringify((quadro ? { ...e, quadro } : e) satisfies EntradaNavegadorNoQuadro)); } catch { /* o canal caiu; a reconexão cuida */ }
  }

  /** XUM-63: o servidor recusou uma entrada feita numa tela que já mudou; a dica fica perto do último toque. */
  function mostrarDicaTela(): void {
    const b = palco.getBoundingClientRect();
    const p = ultimoToque ?? { clientX: b.left + b.width / 2 - 120, clientY: b.top + b.height / 2 };
    dicaTela.style.left = `${Math.max(8, Math.min(b.width - 260, p.clientX - b.left + 12))}px`;
    dicaTela.style.top = `${Math.max(8, Math.min(b.height - 32, p.clientY - b.top + 14))}px`;
    dicaTela.hidden = false;
    anuncio.textContent = "A tela mudou antes do seu clique. Confira e tente de novo.";
    if (timerDicaTela) window.clearTimeout(timerDicaTela);
    timerDicaTela = window.setTimeout(() => { dicaTela.hidden = true; timerDicaTela = 0; }, MS_DICA_TELA);
  }

  // ---- as operações da pessoa ----------------------------------------------------------------------------------------------

  async function operar(op: OperacaoNavegador): Promise<void> {
    try {
      const resp = await o.api.operarNavegador(o.agenteId, op);
      if (!destruida) mudouVista(resp.vista);
    } catch (e) { o.aoErro?.(e); }
  }

  async function assumir(): Promise<void> {
    if (assumindoDesde !== null || controla()) return;
    assumindoDesde = agora();
    timerAssumindo = window.setTimeout(() => { timerAssumindo = 0; pintar(); }, MS_ASSUMINDO_VISIVEL);
    try {
      await operar("assumir");
    } finally {
      assumindoDesde = null;
      if (timerAssumindo) { window.clearTimeout(timerAssumindo); timerAssumindo = 0; }
      pintar();
    }
    if (controla()) { palco.focus({ preventScroll: true }); anuncio.textContent = `Você está no controle. ${fraseMaiuscula(comArtigo(o.nome()))} espera.`; }
  }

  /** O bot parou e espera a pessoa: o login (antes do Touch ID) ou o "precisa de você" (captcha, código). */
  function esperaAPessoa(): boolean {
    const v = vista();
    if (!v || v.controle === "pessoa") return false;
    if (v.pedido?.tipo === "login") return v.pedido.etapa !== "confirme_no_mac" && !!o.entrarEuMesmo;
    return v.controle === "precisa_de_voce" && (!v.pedido || v.pedido.tipo === "ajuda");
  }

  let assumindoPeloToque = false;
  async function assumirPeloToque(e: PointerEvent): Promise<void> {
    if (assumindoPeloToque) return;
    const p = pontoDoEvento(e);
    const botao = botaoDoMouse(e.button);
    const modificadores = modificadoresDe(e);
    // XUM-63: o toque foi nesta tela; se ela mudar enquanto assume, o servidor recusa em vez de clicar no escuro.
    const visto = exibido;
    assumindoPeloToque = true;
    try {
      const v = vista();
      if (v?.pedido?.tipo === "login") {
        const nova = await o.entrarEuMesmo!(o.agenteId, v.pedido.decisaoId).catch((err: unknown) => { o.aoErro?.(err); return null; });
        if (nova && !destruida) mudouVista(nova);
      } else await assumir();
    } finally { assumindoPeloToque = false; }
    if (destruida || !controla()) return;
    palco.focus({ preventScroll: true });
    anuncio.textContent = `Você está no controle. ${fraseMaiuscula(comArtigo(o.nome()))} espera.`;
    if (!p) return;
    enviar({ t: "mouse", evento: "mousePressed", x: p.x, y: p.y, botao, cliques: 1, modificadores }, visto);
    enviar({ t: "mouse", evento: "mouseReleased", x: p.x, y: p.y, botao, cliques: 1, modificadores }, visto);
  }

  async function devolver(): Promise<void> {
    const v = vista();
    if (!v || !(v.controle === "pessoa" || v.controle === "precisa_de_voce")) return;
    // Otimista: a borda some e a pílula volta a "Assistindo" num quadro (D8: o fade cruzado de 180 ms do cruzarPilula).
    r = { ...r!, vista: { ...v, controle: "bot" } };
    pintar();
    await operar(v.controle === "precisa_de_voce" ? "resolver" : "devolver");
    anuncio.textContent = `Devolvido ${aoNome(o.nome())}.`;
  }

  async function responderPedido(aprovar: boolean): Promise<void> {
    const p = vista()?.pedido;
    if (!p || p.tipo !== "aprovacao" || !o.decidir) return;
    try { await o.decidir(p.decisaoId, aprovar, false); } catch (e) { o.aoErro?.(e); }
  }

  function mostrarDicaAssumir(e: { clientX: number; clientY: number }): void {
    const b = palco.getBoundingClientRect();
    dica.style.left = `${Math.max(8, Math.min(b.width - 140, e.clientX - b.left + 12))}px`;
    dica.style.top = `${Math.max(8, Math.min(b.height - 32, e.clientY - b.top + 14))}px`;
    dica.hidden = false;
    if (timerDica) window.clearTimeout(timerDica);
    timerDica = window.setTimeout(() => { dica.hidden = true; timerDica = 0; }, MS_DICA_ASSUMIR);
    pulsarHalo(el.querySelector<HTMLElement>(".nv-assumir"), anuncio, menosMovimento());
  }

  function irPara(texto: string): void {
    const t = texto.trim();
    if (!t) return;
    const url = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : /\s/.test(t) || !/\./.test(t) ? `https://www.google.com/search?q=${encodeURIComponent(t)}` : `https://${t}`;
    editando = null;
    void o.api.irParaNoNavegador(o.agenteId, url).then((resp) => mudouVista(resp.vista)).catch((e: unknown) => o.aoErro?.(e));
  }

  // ---- os eventos ----------------------------------------------------------------------------------------------------------

  el.addEventListener("click", (ev) => {
    const alvo = (ev.target as HTMLElement | null)?.closest?.<HTMLElement>("[data-nv]");
    if (!alvo || !el.contains(alvo) || (alvo as HTMLButtonElement).disabled) return;
    const c = alvo.dataset.nv;
    if (c === "assumir") void assumir();
    else if (c === "devolver" || c === "resolver") void devolver();
    else if (c === "aprovar") void responderPedido(true);
    else if (c === "recusar") void responderPedido(false);
    else if (c === "voltar") void operar("voltar");
    else if (c === "recarregar") void operar("recarregar");
    else if (c === "ligar") void operar("ligar");
    else if (c === "retomar") void operar("retomar");
    else if (c === "tentar_imagem") tentarImagem();
    else if (c === "reler") void o.api.navegador(o.agenteId).then((nova) => { r = nova; pintar(); o.aoMudar?.(nova); }).catch((e: unknown) => o.aoErro?.(e));
    else if (c === "teclado") { teclado.focus(); }
    else if (c === "aba" && controla()) {
      const aba = alvo.dataset.aba;
      if (aba) void o.api.trocarAbaDoNavegador(o.agenteId, aba).then((resp) => mudouVista(resp.vista)).catch((e: unknown) => o.aoErro?.(e));
    }
  });
  el.addEventListener("submit", (ev) => {
    const f = (ev.target as HTMLElement | null)?.closest?.<HTMLFormElement>("[data-nv-form=endereco]");
    if (!f) return;
    ev.preventDefault();
    irPara(f.querySelector<HTMLInputElement>("input")?.value ?? "");
    palco.focus({ preventScroll: true });
  });
  el.addEventListener("input", (ev) => {
    const t = ev.target as HTMLInputElement;
    if (t.classList?.contains("nv-endereco-input")) editando = t.value;
  });
  el.addEventListener("focusin", (ev) => {
    const t = ev.target as HTMLInputElement;
    if (t.classList?.contains("nv-endereco-input")) { editando = t.value; t.select(); }
  });
  el.addEventListener("focusout", (ev) => {
    const t = ev.target as HTMLInputElement;
    if (t.classList?.contains("nv-endereco-input")) { editando = null; window.setTimeout(() => { if (!barra.contains(document.activeElement)) { pintadoBarra = ""; pintar(); } }, 0); }
  });

  // O mouse: no controle vai ao site em coordenadas do viewport; assistindo, pulsa o "Assumir" e mostra a dica (D4, A).
  const pontoDoEvento = (e: { clientX: number; clientY: number }) => {
    const b = palco.getBoundingClientRect();
    return pontoNoViewport({ x: e.clientX - b.left, y: e.clientY - b.top }, { w: b.width, h: b.height }, viewport());
  };
  let movePendente: PointerEvent | null = null;
  palco.addEventListener("pointerdown", (e) => {
    if ((e.target as HTMLElement).closest?.(".nv-estado-lugar button, .nv-teclado")) return;
    ultimoToque = { clientX: e.clientX, clientY: e.clientY };
    if (!controla()) {
      if (!temQuadro || estadoAgora() === "segredo") return;
      e.preventDefault();
      // definido em 2026-11-20 (teste do dono): com o bot esperando a pessoa (o login ou o "precisa de você"), a tela
      // azul já é dela; tocar nela assume e o mesmo toque chega ao site. A dica "Assumir para mexer" fica para quando o
      // bot está trabalhando (D4, A).
      if (esperaAPessoa()) { void assumirPeloToque(e); return; }
      mostrarDicaAssumir(e);
      return;
    }
    const p = pontoDoEvento(e);
    if (!p) return;
    e.preventDefault();
    palco.focus({ preventScroll: true });
    try { palco.setPointerCapture?.(e.pointerId); } catch { /* sem captura */ }
    enviar({ t: "mouse", evento: "mousePressed", x: p.x, y: p.y, botao: botaoDoMouse(e.button), cliques: Math.max(1, e.detail || 1), modificadores: modificadoresDe(e) });
  });
  palco.addEventListener("pointerup", (e) => {
    if (!controla()) return;
    const p = pontoDoEvento(e);
    if (!p) return;
    enviar({ t: "mouse", evento: "mouseReleased", x: p.x, y: p.y, botao: botaoDoMouse(e.button), cliques: Math.max(1, e.detail || 1), modificadores: modificadoresDe(e) });
  });
  palco.addEventListener("pointermove", (e) => {
    if (!controla()) return;
    if (movePendente) { movePendente = e; return; }
    movePendente = e;
    window.requestAnimationFrame(() => {
      const m = movePendente;
      movePendente = null;
      if (!m) return;
      const p = pontoDoEvento(m);
      if (p) enviar({ t: "mouse", evento: "mouseMoved", x: p.x, y: p.y, modificadores: modificadoresDe(m) });
    });
  });
  palco.addEventListener("wheel", (e) => {
    if (!controla()) return;
    const p = pontoDoEvento(e);
    if (!p) return;
    e.preventDefault();
    enviar({ t: "mouse", evento: "mouseWheel", x: p.x, y: p.y, dx: Math.round(e.deltaX), dy: Math.round(e.deltaY), modificadores: modificadoresDe(e) });
  }, { passive: false });
  palco.addEventListener("contextmenu", (e) => { if (controla()) e.preventDefault(); });

  // O teclado: com o foco na vista e a pessoa no controle. ⌘⇧A devolve (D4, C).
  palco.addEventListener("keydown", (e) => {
    if ((e.target as HTMLElement) === teclado) return;
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "a") { e.preventDefault(); e.stopPropagation(); void devolver(); return; }
    if (!controla()) return;
    // ⌘\ e ⌘⇧F são da tela do nod (painel e tela cheia); ⌘V passa para o paste.
    if ((e.metaKey || e.ctrlKey) && (e.key === "\\" || (e.shiftKey && e.key.toLowerCase() === "f"))) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "v") return;
    e.preventDefault();
    e.stopPropagation();
    const imprime = e.key.length === 1 && !e.ctrlKey && !e.metaKey;
    enviar({ t: "tecla", evento: "keyDown", tecla: e.key, codigo: e.code, ...(imprime ? { texto: e.key } : {}), modificadores: modificadoresDe(e) });
  });
  palco.addEventListener("keyup", (e) => {
    if (!controla() || (e.target as HTMLElement) === teclado) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "v") return;
    e.preventDefault();
    enviar({ t: "tecla", evento: "keyUp", tecla: e.key, codigo: e.code, modificadores: modificadoresDe(e) });
  });
  palco.addEventListener("paste", (e) => {
    if (!controla()) return;
    const texto = e.clipboardData?.getData("text/plain");
    if (!texto) return;
    e.preventDefault();
    enviar({ t: "tecla", evento: "char", texto: texto.slice(0, MAX_ENTRADA_FILA) });
  });
  // Celular (D6, C): a digitação simples pelo campo escondido; Enter e apagar viram teclas.
  teclado.addEventListener("input", () => {
    const t = teclado.value;
    teclado.value = "";
    if (t) enviar({ t: "tecla", evento: "char", texto: t.slice(0, MAX_ENTRADA_FILA) });
  });
  teclado.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === "Backspace" || e.key === "Tab") {
      e.preventDefault();
      enviar({ t: "tecla", evento: "keyDown", tecla: e.key, codigo: e.code || e.key, modificadores: 0 });
      enviar({ t: "tecla", evento: "keyUp", tecla: e.key, codigo: e.code || e.key, modificadores: 0 });
    }
  });

  // O palco muda de tamanho (alça, janela, hospedeiro): o cursor e o realce acompanham.
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => { if (!destruida) { cursorEm = null; pintarCamada(); agendarTamanho(); if (visivel) conferirNativo(); } }) : null;
  ro?.observe(palco);

  pintar();

  return {
    el,
    atualizar(nova) {
      if (destruida || nova === r) return;
      if (nova && r && assumindoDesde !== null && nova.vista.controle !== "pessoa") { r = { ...nova, vista: { ...nova.vista, controle: r.vista.controle } }; }
      else r = nova;
      if (r?.vista.controle !== "pessoa") editando = null;
      pintar();
    },
    hospedar(h) { host = h; pintar(); agendarTamanho(); },
    ligar(v) {
      if (visivel === v) return;
      visivel = v;
      // NOD-507: a tela que volta a aparecer espera o quadro de agora (o canal novo traz um), sem o da última vez.
      if (v) { soltarQuadro(); semImagem = false; pediuImagem = false; tentativas = 0; ligarCanal(); pintar(); ligarNativo(); } else { desligarCanal(); pararSemImagem(); desligarNativo(); }
    },
    assumir,
    devolver,
    operar,
    resposta: () => r,
    controleComPessoa: controla,
    focar() { (controla() ? palco : el.querySelector<HTMLElement>(".nv-pilula button:not([disabled])") ?? palco).focus({ preventScroll: true }); },
    destruir() {
      if (destruida) return;
      destruida = true;
      visivel = false;
      desligarNativo();
      desligarCanal();
      ro?.disconnect();
      for (const t of [timerAssumindo, timerDica, timerDicaTela, timerCarregou, timerTamanho, timerCruzar, timerSemImagem, timerPedirImagem]) if (t) window.clearTimeout(t);
      soltarUrlDoQuadro();
      el.remove();
    },
  };
}

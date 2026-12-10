import { randomUUID } from "node:crypto";
import WebSocket, { type RawData } from "ws";
import { FECHAMENTOS_NAVEGADOR_VIVO, type EntradaNavegador, type MotivoFimNavegador, type VistaNavegador } from "../../contracts/navegador-do-bot.ts";
import type { ControleStreamNavegador, MensagemVivoNavegador, QuadroVisto } from "../../contracts/navegador-stream.ts";
import { serializarQuadroBinario } from "./quadro-binario.ts";
import { comandosDaEntrada, lerEntradaNavegador } from "../../domain/navegador-entrada.ts";
import { conferirQuadroVisto, lembrarQuadro, lerQuadroVisto, type MotivoTelaVelha, type QuadroRegistrado } from "../../domain/navegador-quadro-visto.ts";
import { temChromeVivo } from "../../domain/navegador-vista.ts";
import { decidirNivel, estadoInicial, fpsDoNivel, novoMedidor, pedirSonda, perfilDaFonte, QUIETO_MS, registrarAck, registrarEco, registrarEnvio, stillCabe, type EstadoNivel, type MedidorLink, type PerfilDaFonte } from "../../domain/navegador-qualidade.ts";
import { log } from "../../obs/log.ts";
import type { TelemetriaNavegador } from "./telemetria.ts";
import type { EventoStream } from "../../contracts/navegador-telemetria.ts";
import type { Escopo } from "../../shared/types.ts";
import type { AbaMotor } from "./motor-agent-browser.ts";
import { aplicarNoDaemon, dimensoesDoQuadro, PERFIL_DO_AMBIENTE, pararDaemon, prepararDaemon } from "./qualidade-stream.ts";
import { lerAbasDoStream, lerJson, lerQuadroDoStream, MENSAGENS_ANTES_DO_OUVINTE, QUADRO_MAX, relayPadrao, type StreamDoNavegador } from "./stream-local.ts";

export { lerAbasDoStream, lerQuadroDoStream, relayPadrao, type StreamDoNavegador };

/**
 * O canal ao vivo do navegador do bot (ADR-190, decisão 4): `/api/t/:tenant/agentes/:id/navegador/vivo`, só para a dona.
 *
 * Uma fonte de quadros por bot, compartilhada entre os espectadores dele (até POR_BOT) e fechada quando ninguém assiste:
 * no lugar "nod", o stream local do agent-browser (`ws://127.0.0.1:<porta>/?maxFps=10`); no Mac ou numa máquina da pessoa,
 * o WebSocket que a máquina abre para o servidor e que repassa o stream local de lá (`vivo-maquina.ts`). A web não vê a
 * diferença. Do stream só passam os quadros (como `quadro`, com
 * teto de taxa por espectador e descarte quando o socket dele está atrasado); abas e tamanho de tela vão ao portão
 * (`doStream`), que muda a vista e a vista vai a todos. `command`, `result` e `console` do stream nunca passam: levam o
 * JS e o resultado dos comandos do bot (medido em 2026-11-20: cada `eval` do bot aparece no stream como `command` com o
 * script e `result` com o valor).
 *
 * A entrada da pessoa (`EntradaNavegador`) só passa conferida (`lerEntradaNavegador`) e com ela no controle; fora disso a
 * resposta é a vista (a web mostra "Assumir para mexer"). O `tamanho` (a área da vista de quem assiste) vale sempre e vai
 * ao portão, que muda o tamanho do Chrome (emenda de 2026-11-20 da ADR-190, item 4). Enquanto a página tem um segredo que o nod pôs (L3), nenhum
 * quadro sai.
 *
 * XUM-63: na web que diz `entradaComQuadro` no `resume`, o clique, a rolagem e a tecla levam o quadro que a pessoa viu e
 * só vão ao site se aquela tela ainda é a de agora (`conferirQuadroVisto`, na vez da fila e de novo depois da gravação,
 * logo antes de ir ao site); senão a web recebe `entrada_recusada` e o
 * quadro mais novo. Soltar o botão ou a tecla já apertados, e arrastar com o botão apertado, passa sempre: nada fica preso.
 */

/** O lado da web: JSON por WebSocket (o `canalDeSocket` da voz serve). */
export type CanalVivoNavegador = {
  enviarJson(msg: object): void;
  enviarBinario?(dados: Uint8Array): void;
  fechar(codigo: number, motivo?: string): void;
  aoMensagem(fn: (m: { texto: string } | { binario: Uint8Array }) => void): void;
  aoFechar(fn: (codigo: number) => void): void;
  /** Bytes na fila de saída do socket (o quadro espera quando passa de FILA_MAX_BYTES). */
  pendente(): number;
};

/** A parte do portão (`criarNavegadores`) de que o canal precisa. */
export type PortaoDoVivo = {
  conferirDona(escopo: Escopo, agenteId: string): Promise<void>;
  vistaDe(escopo: Escopo, agenteId: string): VistaNavegador;
  portaDoStream(escopo: Escopo, agenteId: string): Promise<number | null>;
  doStream(escopo: Escopo, agenteId: string, m: { abas?: readonly AbaMotor[]; viewport?: { w: number; h: number } }): void;
  antesDaEntrada(escopo: Escopo, agenteId: string, e: EntradaNavegador): Promise<void>;
  /** A área da vista de quem assiste mudou (`{t:"tamanho"}`): o Chrome acompanha (emenda de 2026-11-20 da ADR-190). */
  tamanho?(escopo: Escopo, agenteId: string, area: { w: number; h: number }): void;
  /** NOD-507: o print da aba de agora como quadro (a vista renovada na máquina da pessoa); null = não dá agora. */
  quadroAgora?(escopo: Escopo, agenteId: string): Promise<{ jpeg: string; w: number; h: number } | null>;
};

export type OpcoesVivoNavegador = {
  portao: PortaoDoVivo;
  /** XUM-70: retomada, recomeço e queda do canal ao vivo vão à telemetria da sessão; ausente = nada. */
  telemetria?: Pick<TelemetriaNavegador, "registrar">;
  /** Abre o stream local na porta (padrão: `ws` em 127.0.0.1, com teto de 10 quadros por segundo). */
  conectar?: (porta: number) => Promise<StreamDoNavegador>;
  /** O `POST /api/command` do daemon (padrão: fetch em 127.0.0.1 com Origin da mesma porta, que o relay exige). */
  relay?: (porta: number, comando: Readonly<Record<string, unknown>>) => Promise<boolean>;
  /**
   * A vista vinda da máquina da pessoa (lugar "mac" ou "maquina"): pede à máquina que abra o WebSocket dela e devolve a
   * fonte quando ela chega (`vivo-maquina.ts`). Ausente = só o lugar "nod" tem vista.
   */
  maquina?: { abrir(escopo: Escopo, agenteId: string): Promise<FonteDoVivo | null> };
  agora?: () => number;
  /** Testes: encurtam o intervalo entre quadros e a espera para reabrir o stream. */
  intervaloQuadroMs?: number;
  reabrirMs?: number;
  /** Testes: encurtam o heartbeat do protocolo v1 e o prazo sem sinal de vida. */
  heartbeatMs?: number;
  prazoHeartbeatMs?: number;
  /** Testes: encurtam a espera da página parada (XUM-71), o intervalo mínimo entre trocas de perfil e o prazo da deriva. */
  quietoMs?: number;
  trocaMinMs?: number;
  gracaDerivaMs?: number;
};

/**
 * De onde vêm os quadros de um bot e para onde vai a entrada da pessoa: o stream local do agent-browser (lugar "nod") ou o
 * WebSocket que a máquina da pessoa abriu (lugar "mac" ou "maquina"). Os dois falam a mesma língua: mensagens do stream
 * para cá, `input_*` pelo stream e texto/atalhos pelo relay.
 */
export type FonteDoVivo = {
  stream: StreamDoNavegador;
  relay(comando: Readonly<Record<string, unknown>>): Promise<boolean>;
  /** XUM-71: troca o perfil da imagem (fps, JPEG, tamanho); false = só o fps mudou de verdade. Ausente = perfil fixo. */
  qualidade?(anterior: PerfilDaFonte, novo: PerfilDaFonte): Promise<boolean>;
  /** XUM-71: desliga o screencast explícito que a fonte preparou (fechada a vista, o Chrome não captura para ninguém). */
  parar?(): Promise<void>;
};

/** definido em 2026-11-20 (ADR-190): até 10 quadros por segundo por espectador. */
export const INTERVALO_QUADRO_MS = 100;
/** definido em 2026-11-20: espectadores por bot e pessoa (abas, reconexões); o mais antigo sai, como na tela do computador. */
export const POR_BOT = 2;
/** XUM-15 (definido em 2026-12-02): o print adiantado vale por este tempo (a troca de aba no Mac leva duas idas à fila). */
export const ADIANTADO_MS = 20_000;
/** definido em 2026-11-20: o socket da web com mais que isto na fila não recebe o próximo quadro (pula; vem o mais novo). */
export const FILA_MAX_BYTES = 1024 * 1024;
/** definido em 2026-12-08 (XUM-62): o servidor manda heartbeat ao espectador v1 a cada 10 s; a web devolve o mesmo `em`. */
export const HEARTBEAT_STREAM_MS = 10_000;
/** definido em 2026-12-08 (XUM-62): 25 s sem ACK, heartbeat nem resume (dois heartbeats e meio) e o canal fecha (1011). */
export const PRAZO_HEARTBEAT_STREAM_MS = 25_000;
/** definido em 2026-12-08 (XUM-62): o id e o seq do stream ficam 60 s depois do último espectador, para o `resume`. */
export const RETER_STREAM_MS = 60_000;
/** definido em 2026-11-20: a vista de resposta a uma entrada recusada sai no máximo uma vez por segundo por espectador. */
const RECUSA_A_CADA_MS = 1_000;
/** definido em 2026-11-20: entradas na fila de um espectador; passando disto, o movimento do mouse cai. */
const FILA_ENTRADAS_MAX = 64;
/** definido em 2026-12-09 (XUM-71): entre duas trocas de JPEG/tamanho no daemon (cada uma é um stop/start do screencast). */
export const TROCA_MIN_MS = 1_500;
/** definido em 2026-12-09 (XUM-71): o daemon voltou sozinho ao perfil do ambiente mais que isto e o perfil fica fixo. */
const DERIVAS_MAX = 3;
/**
 * definido em 2026-12-09 (XUM-71, revisão): depois de pedir um tamanho menor, o JPEG largo só conta como deriva quando um
 * quadro do tamanho pedido já chegou ou passou isto. Antes, são quadros do perfil velho ainda a caminho: na máquina o
 * servidor marca o perfil como aplicado ao mandar a mensagem, e o daemon de lá troca um RTT e um stop/start depois.
 */
export const GRACA_DERIVA_MS = 3_000;
type Espectador = {
  canal: CanalVivoNavegador; ultimoQuadroEm: number; ultimaRecusaEm: number; fila: Promise<void>; naFila: number; aberto: boolean; v1: boolean; ackSeq: number; enviadoSeq: number; vistoEm: number; heartbeat: ReturnType<typeof setInterval> | null; adiado: ReturnType<typeof setTimeout> | null;
  /**
   * XUM-63: a web disse no `resume` que a entrada leva o quadro (`entradaComQuadro`): só então ela é conferida. Os botões
   * cujo aperto foi ao site (o soltar deles passa sempre) e a última `entrada_recusada`.
   */
  confereQuadro: boolean; apertados: Set<string>; ultimaTelaVelhaEm: number;
  /** XUM-71: `medidor` e `nivel` só valem para o v1 (o ACK e o eco da sonda são a medida). */
  medidor: MedidorLink; nivel: EstadoNivel;
};
/** O quadro guardado leva a chave da vista de quando chegou (lugar, Chrome ligado, aba ativa): só sai enquanto ela vale. */
type EstadoStream = { streamId: string; seq: number; ultimo: { jpeg: string; w: number; h: number; chave: string; nivel: number } | null; expira: ReturnType<typeof setTimeout> | null; quadros: QuadroRegistrado[] };
/**
 * XUM-71: o perfil da fonte de um bot. `aplicado` é o que o daemon tem agora (o stream conecta com o do ambiente);
 * `soFps` = o daemon não troca JPEG nem tamanho (fonte sem preparo, app antigo da máquina, deriva repetida).
 */
type QualidadeDoBot = {
  aplicado: PerfilDaFonte;
  nivelAplicado: number;
  soFps: boolean;
  aplicando: boolean;
  deNovo: boolean;
  aplicadoEm: number;
  adiado: ReturnType<typeof setTimeout> | null;
  derivas: number;
  /** Um quadro do tamanho de `aplicado` já chegou desde a última troca (o daemon trocou de verdade). */
  conferido: boolean;
  viewport: string;
  /** A página parou: a fonte foi ao nível 0 (quadro nítido) até a página voltar a mexer. */
  still: boolean;
  quadrosNoStill: number;
  quieto: ReturnType<typeof setTimeout> | null;
  /** O JPEG do último quadro da fonte: o mesmo de novo (o daemon reenvia, por exemplo depois de um `config`) não é a página mexendo. */
  ultimoJpeg: string;
  /** O tamanho do último `screencast_start` pedido (o `status` seguinte ecoa ele, não o viewport). */
  pedido: PerfilDaFonte;
};
const novaQualidade = (): QualidadeDoBot => ({ aplicado: PERFIL_DO_AMBIENTE, nivelAplicado: 0, soFps: false, aplicando: false, deNovo: false, aplicadoEm: Number.NEGATIVE_INFINITY, adiado: null, derivas: 0, conferido: true, viewport: "", still: false, quadrosNoStill: 0, quieto: null, ultimoJpeg: "", pedido: PERFIL_DO_AMBIENTE });
const mesmoPerfil = (a: PerfilDaFonte, b: PerfilDaFonte): boolean => a.fps === b.fps && a.jpeg === b.jpeg && a.maxWidth === b.maxWidth && a.maxHeight === b.maxHeight;
type Bot = {
  escopo: Escopo;
  agenteId: string;
  espectadores: Espectador[];
  fonte: FonteDoVivo | null;
  /** O lugar da fonte aberta (o lugar mudou: a fonte velha fecha e a nova abre). */
  lugarDaFonte: string;
  conectando: boolean;
  reabrir: ReturnType<typeof setTimeout> | null;
  stream: EstadoStream;
  /** A última vista tinha segredo na página (os quadros de então foram descartados). */
  segredo: boolean;
  /** XUM-15: um print da aba de agora está a caminho; outro pedido nesse meio só refaz se este for descartado. */
  printando: boolean;
  printDeNovo: boolean;
  /** XUM-15: a aba cujo print já chegou à web depois do último renovar (a fonte que abre depois não tira outro). */
  printDaAba: string | null;
  /** XUM-71: o perfil da fonte. */
  q: QualidadeDoBot;
};

/** NOD-507 (XUM-62): a mesma chave da imagem da web (`chaveDaImagem`): mudou, o quadro guardado não é mais desta tela. */
const chaveDaVista = (v: VistaNavegador): string => `${JSON.stringify(v.lugar)}|${temChromeVivo(v.estado)}|${v.abas.find((a) => a.ativa)?.id ?? ""}`;

const inteiro = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** XUM-71: o que o agent-browser manda junto com o `open` espera o primeiro ouvinte (MENSAGENS_ANTES_DO_OUVINTE). */
export const conectarPadrao = (porta: number): Promise<StreamDoNavegador> => new Promise((resolve, reject) => {
  const ws = new WebSocket(`ws://127.0.0.1:${porta}/?maxFps=10`, { maxPayload: QUADRO_MAX * 2, perMessageDeflate: false });
  const prazo = setTimeout(() => { ws.terminate(); reject(new Error("stream_sem_resposta")); }, 10_000);
  const ouvintes: ((texto: string) => void)[] = [];
  const antes: string[] = [];
  ws.on("message", (d: RawData, binario: boolean) => {
    if (binario) return;
    const texto = (Array.isArray(d) ? Buffer.concat(d) : Buffer.from(d as ArrayBuffer)).toString("utf8");
    if (!ouvintes.length) { antes.push(texto); if (antes.length > MENSAGENS_ANTES_DO_OUVINTE) antes.shift(); return; }
    for (const fn of ouvintes) fn(texto);
  });
  ws.once("error", (e) => { clearTimeout(prazo); reject(e); });
  ws.once("open", () => {
    clearTimeout(prazo);
    resolve({
      enviar: (msg) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg)); },
      fechar: () => { if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) ws.close(1000); },
      aoMensagem: (fn) => { ouvintes.push(fn); for (const t of antes.splice(0)) fn(t); },
      aoFechar: (fn) => ws.on("close", () => fn()),
    });
  });
});

export function criarVivoNavegador(o: OpcoesVivoNavegador) {
  const agora = o.agora ?? (() => Date.now());
  const conectar = o.conectar ?? conectarPadrao;
  const relay = o.relay ?? relayPadrao;
  const intervalo = o.intervaloQuadroMs ?? INTERVALO_QUADRO_MS;
  const heartbeatMs = o.heartbeatMs ?? HEARTBEAT_STREAM_MS;
  const prazoHeartbeat = o.prazoHeartbeatMs ?? PRAZO_HEARTBEAT_STREAM_MS;
  const quietoMs = o.quietoMs ?? QUIETO_MS;
  const trocaMinMs = o.trocaMinMs ?? TROCA_MIN_MS;
  const gracaDerivaMs = o.gracaDerivaMs ?? GRACA_DERIVA_MS;
  const bots = new Map<string, Bot>();
  const streams = new Map<string, EstadoStream>();
  const filasDoDaemon = new Map<string, Promise<void>>();
  /** XUM-15: o print tirado antes do pedido (junto com a troca de aba no Mac), à espera do `renovar` ou de quem chega. */
  const adiantados = new Map<string, { promessa: Promise<{ q: { jpeg: string; w: number; h: number }; aba: string } | null>; em: number }>();
  const chave = (escopo: Escopo, agenteId: string) => `${escopo.tenantId}:${escopo.pessoaId}:${agenteId}`;
  /** XUM-70 (revisão): o evento do canal à telemetria; a que lança não tira o heartbeat nem derruba o timer. */
  const medirStream = (agenteId: string, evento: EventoStream): void => {
    try { o.telemetria?.registrar(agenteId, { tipo: "stream", evento }); } catch { /* telemetria quebrada nunca quebra o canal */ }
  };

  const enviar = (e: Espectador, msg: MensagemVivoNavegador) => { if (e.aberto) e.canal.enviarJson(msg); };
  const abaAtiva = (bot: Bot): string => o.portao.vistaDe(bot.escopo, bot.agenteId).abas.find((a) => a.ativa)?.id ?? "";

  function encerrar(e: Espectador, codigo: number, motivo: MotivoFimNavegador): void {
    if (!e.aberto) return;
    enviar(e, { t: "fim", motivo });
    e.aberto = false;
    pararTimers(e);
    e.canal.fechar(codigo, motivo);
  }

  function pararTimers(e: Espectador): void {
    if (e.heartbeat) { clearInterval(e.heartbeat); e.heartbeat = null; }
    if (e.adiado) { clearTimeout(e.adiado); e.adiado = null; }
  }

  function fecharStream(bot: Bot): void {
    if (bot.reabrir) { clearTimeout(bot.reabrir); bot.reabrir = null; }
    const f = bot.fonte;
    bot.fonte = null;
    f?.stream.fechar();
    if (f) pararFonte(bot, f);
  }

  /** XUM-71: o stop do screencast explícito entra na fila do daemon (antes do preparo de uma fonte nova). */
  function pararFonte(bot: Bot, f: FonteDoVivo): void {
    const q = bot.q;
    if (q.quieto) { clearTimeout(q.quieto); q.quieto = null; }
    if (q.adiado) { clearTimeout(q.adiado); q.adiado = null; }
    if (f.parar) void noDaemon(bot, () => f.parar!());
  }

  /**
   * XUM-71 (revisão): os comandos ao daemon de um bot (preparo, troca de perfil, stop) em fila. A fila é da chave, não do
   * `Bot`: quem sai e volta (recarregar a página) cria outro `Bot`, e o stop da fonte velha ainda vai antes do preparo novo.
   */
  function noDaemon(bot: Bot, fn: () => Promise<unknown>): Promise<void> {
    const k = chave(bot.escopo, bot.agenteId);
    const p = (filasDoDaemon.get(k) ?? Promise.resolve()).then(fn).then(() => undefined, () => undefined);
    filasDoDaemon.set(k, p);
    void p.then(() => { if (filasDoDaemon.get(k) === p) filasDoDaemon.delete(k); });
    return p;
  }

  function sair(bot: Bot, e: Espectador): void {
    e.aberto = false;
    pararTimers(e);
    if (!bot.espectadores.includes(e)) return;
    bot.espectadores = bot.espectadores.filter((x) => x !== e);
    if (bot.espectadores.length) { reconciliar(bot); return; }
    fecharStream(bot);
    const k = chave(bot.escopo, bot.agenteId);
    bots.delete(k);
    // Fica só o id e o seq (para o `resume`): o quadro guardado pode ser de outra aba quando alguém voltar (NOD-507).
    bot.stream.ultimo = null;
    if (bot.stream.expira) clearTimeout(bot.stream.expira);
    bot.stream.expira = setTimeout(() => { if (!bots.has(k) && streams.get(k) === bot.stream) streams.delete(k); }, RETER_STREAM_MS);
    bot.stream.expira.unref?.();
  }

  function agendarReabrir(bot: Bot): void {
    if (bot.reabrir || !bot.espectadores.length) return;
    bot.reabrir = setTimeout(() => { bot.reabrir = null; void garantirStream(bot); }, o.reabrirMs ?? 2_000);
    bot.reabrir.unref?.();
  }

  function entregarMaisNovo(bot: Bot, e: Espectador): void {
    const q = bot.stream.ultimo;
    if (!q || !e.aberto || e.enviadoSeq >= bot.stream.seq) return;
    // NOD-507: o guardado sai depois (ACK, heartbeat, resume, adiado); a aba, o lugar ou o Chrome mudaram, ou veio um
    // segredo, e ele não é mais desta tela (a web já soltou o quadro e pintaria este como o da aba de agora).
    const vista = o.portao.vistaDe(bot.escopo, bot.agenteId);
    if (vista.segredoNaPagina || chaveDaVista(vista) !== q.chave) { bot.stream.ultimo = null; return; }
    // XUM-71: o quadro em voo há muito tempo também é medida (o link pode ter piorado sem ACK nenhum chegar).
    if (e.v1 && e.enviadoSeq > e.ackSeq) { avaliar(bot, e); return; }
    // v1: o teto de taxa e a fila cheia adiam o mais novo (latest-frame-wins), não o perdem numa página que parou.
    const falta = e.v1 ? intervaloDe(bot, e) - (agora() - e.ultimoQuadroEm) : 0;
    const cheio = e.canal.pendente() > FILA_MAX_BYTES;
    if (falta > 0 || cheio) { if (e.v1) adiar(bot, e, cheio ? Math.max(falta, INTERVALO_QUADRO_MS) : falta); return; }
    e.ultimoQuadroEm = agora();
    e.enviadoSeq = bot.stream.seq;
    if (e.v1 && e.canal.enviarBinario) {
      const bytes = serializarQuadroBinario({ streamId: bot.stream.streamId, seq: bot.stream.seq, w: q.w, h: q.h, jpeg: new Uint8Array(Buffer.from(q.jpeg, "base64")) });
      if (bytes) { registrarEnvio(e.medidor, { seq: bot.stream.seq, bytes: bytes.length, nivel: q.nivel }, agora()); e.canal.enviarBinario(bytes); }
    } else enviar(e, { t: "quadro", seq: bot.stream.seq, jpeg: q.jpeg, w: q.w, h: q.h });
  }

  function adiar(bot: Bot, e: Espectador, ms: number): void {
    if (e.adiado || !e.aberto) return;
    e.adiado = setTimeout(() => { e.adiado = null; entregarMaisNovo(bot, e); }, ms);
    e.adiado.unref?.();
  }

  // ---- XUM-71: qualidade adaptativa -------------------------------------------------------------------------------

  const controleDaPessoa = (bot: Bot): boolean => o.portao.vistaDe(bot.escopo, bot.agenteId).controle === "pessoa";
  const medidos = (bot: Bot): Espectador[] => bot.espectadores.filter((e) => e.v1 && e.aberto);

  /** O teto de taxa do espectador: o do canal no nível 0, mais largo nos níveis de menos fps. */
  function intervaloDe(bot: Bot, e: Espectador): number {
    return Math.round((intervalo * PERFIL_DO_AMBIENTE.fps) / fpsDoNivel(e.nivel.nivel, controleDaPessoa(bot)));
  }

  /** O nível do espectador depois de uma medida; mudou, a fonte acompanha. */
  function avaliar(bot: Bot, e: Espectador): void {
    const novo = decidirNivel(e.medidor, e.nivel, agora(), { controle: controleDaPessoa(bot) });
    if (novo === e.nivel) return;
    const trocou = novo.nivel !== e.nivel.nivel;
    e.nivel = novo;
    if (!trocou) return;
    e.medidor.amostras = 0;
    log("info", "navegador_vivo_qualidade", { agente_id: bot.agenteId, degrau: novo.nivel, rtt_ms: Math.round(e.medidor.rttMs ?? -1), ms_por_kb: Math.round((e.medidor.msPorKB ?? -1) * 100) / 100 });
    reconciliar(bot);
  }

  /** A sonda de RTT: um heartbeat sem quadro no caminho (logo depois do ACK, antes do próximo quadro). */
  function sondar(e: Espectador): void {
    const em = pedirSonda(e.medidor, agora());
    if (em !== null) enviar(e, { t: "heartbeat", v: 1, em });
  }

  /** O nível da fonte: o pior entre quem mede (o link mais fraco manda), ou 0 com a página parada. */
  function nivelDaFonte(bot: Bot): number {
    if (bot.q.still) return 0;
    return medidos(bot).reduce((n, e) => Math.max(n, e.nivel.nivel), 0);
  }

  function fpsDaFonte(bot: Bot): number {
    const vs = medidos(bot);
    if (!vs.length) return PERFIL_DO_AMBIENTE.fps;
    const c = controleDaPessoa(bot);
    return vs.reduce((f, e) => Math.max(f, fpsDoNivel(e.nivel.nivel, c)), 1);
  }

  /** Leva o daemon ao perfil que quem assiste pede: um comando por vez, JPEG/tamanho no máximo a cada TROCA_MIN_MS. */
  function reconciliar(bot: Bot): void {
    const f = bot.fonte;
    const q = bot.q;
    if (!f?.qualidade || !bot.espectadores.length) return;
    const nivel = q.soFps ? 0 : nivelDaFonte(bot);
    const fps = fpsDaFonte(bot);
    const alvo = q.soFps ? { ...PERFIL_DO_AMBIENTE, fps } : perfilDaFonte(nivel, o.portao.vistaDe(bot.escopo, bot.agenteId).viewport, fps);
    if (mesmoPerfil(alvo, q.aplicado)) return;
    if (q.aplicando) { q.deNovo = true; return; }
    const soFpsMuda = alvo.jpeg === q.aplicado.jpeg && alvo.maxWidth === q.aplicado.maxWidth && alvo.maxHeight === q.aplicado.maxHeight;
    const falta = trocaMinMs - (agora() - q.aplicadoEm);
    if (!soFpsMuda && falta > 0) {
      if (!q.adiado) { q.adiado = setTimeout(() => { q.adiado = null; if (bot.q === q) reconciliar(bot); }, falta); q.adiado.unref?.(); }
      return;
    }
    q.aplicando = true;
    if (!soFpsMuda) q.pedido = alvo;
    const anterior = q.aplicado;
    void noDaemon(bot, async () => {
      const ok = await f.qualidade!(anterior, alvo).catch(() => false);
      if (bot.fonte !== f || bot.q !== q) return;
      if (!soFpsMuda) { q.aplicadoEm = agora(); q.conferido = false; }
      if (ok) {
        q.aplicado = alvo;
        q.nivelAplicado = nivel;
        if (q.still) q.quadrosNoStill = 0;
        return;
      }
      q.soFps = true;
      q.aplicado = { ...PERFIL_DO_AMBIENTE, fps: alvo.fps };
      q.nivelAplicado = 0;
      log("aviso", "navegador_vivo_qualidade_fixa", { agente_id: bot.agenteId });
    })
      .finally(() => {
        q.aplicando = false;
        if (q.deNovo && bot.q === q) { q.deNovo = false; reconciliar(bot); }
      });
  }

  /**
   * O daemon voltou sozinho ao perfil do ambiente (o `set viewport` e a troca de aba reiniciam o screencast): o JPEG
   * veio maior que o tamanho pedido. Reaplica; depois de DERIVAS_MAX vezes, o perfil fica fixo e só o fps se ajusta.
   */
  function conferirDeriva(bot: Bot, jpeg: string): void {
    const q = bot.q;
    const a = q.aplicado;
    if (q.soFps || q.aplicando || a.maxWidth >= PERFIL_DO_AMBIENTE.maxWidth) return;
    const d = dimensoesDoQuadro(jpeg);
    if (!d) return;
    if (d.w <= a.maxWidth + 2 && d.h <= a.maxHeight + 2) { q.conferido = true; return; }
    // Revisão: o quadro largo antes do primeiro do tamanho pedido ainda é do perfil velho (a caminho).
    if (!q.conferido && agora() - q.aplicadoEm < gracaDerivaMs) return;
    q.derivas++;
    q.aplicado = { ...PERFIL_DO_AMBIENTE, fps: a.fps };
    q.nivelAplicado = 0;
    if (q.derivas > DERIVAS_MAX) { q.soFps = true; log("aviso", "navegador_vivo_qualidade_fixa", { agente_id: bot.agenteId, motivo: "deriva" }); }
    reconciliar(bot);
  }

  /**
   * QA XUM-71 (medido em 2026-12-09, agent-browser 0.43.0): depois de um `screencast_start` com tamanho, o `status` traz o
   * maxWidth×maxHeight pedido no lugar do viewport (depois do stop, o viewport de volta). Esse eco não é viewport: virava
   * "viewport mudou" (o perfil zerado e trocado de novo a cada TROCA_MIN_MS, sem fim) e o tamanho do quadro ia ao portão.
   * O preparo e a volta depois de uma falha pedem o do ambiente; a troca, o `pedido`.
   */
  function ecoDoScreencast(bot: Bot, w: number, h: number): boolean {
    if (!bot.fonte?.qualidade) return false;
    const p = bot.q.pedido;
    return (w === p.maxWidth && h === p.maxHeight) || (w === PERFIL_DO_AMBIENTE.maxWidth && h === PERFIL_DO_AMBIENTE.maxHeight);
  }

  /** O `status` trouxe outro viewport: o daemon reiniciou o screencast no perfil do ambiente, e o tamanho pedido muda. */
  function viewportDaFonte(bot: Bot, vp: string): void {
    const q = bot.q;
    if (q.viewport === vp) return;
    const primeiro = q.viewport === "";
    q.viewport = vp;
    if (primeiro) return;
    q.aplicado = { ...PERFIL_DO_AMBIENTE, fps: q.aplicado.fps };
    q.nivelAplicado = 0;
    reconciliar(bot);
  }

  /**
   * Um quadro da fonte chegou: a página mexe. Parada por QUIETO_MS, num nível leve, a fonte vai a um quadro nítido se ele
   * couber no link de todos (o stop/start manda o quadro da página de agora); dois quadros novos depois disso, volta ao
   * nível. O mesmo JPEG de novo não conta (nem para mexer nem para reiniciar a espera).
   */
  function quadroDaFonte(bot: Bot, jpeg: string): void {
    const q = bot.q;
    const repetido = jpeg === q.ultimoJpeg;
    q.ultimoJpeg = jpeg;
    if (repetido) return;
    if (q.still && q.nivelAplicado === 0 && !q.aplicando && ++q.quadrosNoStill >= 2) { q.still = false; reconciliar(bot); }
    if (q.quieto) clearTimeout(q.quieto);
    q.quieto = null;
    if (q.soFps || q.still || !bot.fonte?.qualidade) return;
    q.quieto = setTimeout(() => {
      q.quieto = null;
      if (bot.q !== q || q.still || !bot.fonte) return;
      const vs = medidos(bot);
      if (!vs.length || nivelDaFonte(bot) === 0 || !vs.every((e) => stillCabe(e.medidor))) return;
      q.still = true;
      q.quadrosNoStill = 0;
      reconciliar(bot);
    }, quietoMs);
    q.quieto.unref?.();
  }

  function quadro(bot: Bot, q: { jpeg: string; w: number; h: number }, nivel = 0): void {
    const vista = o.portao.vistaDe(bot.escopo, bot.agenteId);
    if (vista.segredoNaPagina) return;
    bot.stream.seq = bot.stream.seq >= 0xffff_ffff ? 1 : bot.stream.seq + 1;
    bot.stream.ultimo = { jpeg: q.jpeg, w: q.w, h: q.h, chave: chaveDaVista(vista), nivel };
    lembrarQuadro(bot.stream.quadros, { seq: bot.stream.seq, chave: bot.stream.ultimo.chave, em: agora() });
    const t = agora();
    for (const e of bot.espectadores) {
      if (!e.v1 && (t - e.ultimoQuadroEm < intervalo || e.canal.pendente() > FILA_MAX_BYTES)) continue;
      entregarMaisNovo(bot, e);
    }
  }

  function doStream(bot: Bot, texto: string): void {
    if (texto.length > QUADRO_MAX * 2) return;
    const m = lerJson(texto);
    if (!m) return;
    if (m.type === "frame") {
      const q = lerQuadroDoStream(m);
      // deviceWidth/Height são o screen do Chrome, não o viewport emulado (800×1000 chega como
      // 1280×720 no 0.43.0, medido em 2026-12-02). As coordenadas da entrada seguem a página.
      if (q) {
        conferirDeriva(bot, q.jpeg);
        quadro(bot, { jpeg: q.jpeg, ...o.portao.vistaDe(bot.escopo, bot.agenteId).viewport }, bot.q.nivelAplicado);
        quadroDaFonte(bot, q.jpeg);
      }
    } else if (m.type === "tabs") {
      const abas = lerAbasDoStream(m);
      if (abas) o.portao.doStream(bot.escopo, bot.agenteId, { abas });
    } else if (m.type === "status") {
      if (inteiro(m.viewportWidth, 1, 8192) && inteiro(m.viewportHeight, 1, 8192) && !ecoDoScreencast(bot, m.viewportWidth, m.viewportHeight)) {
        o.portao.doStream(bot.escopo, bot.agenteId, { viewport: { w: m.viewportWidth, h: m.viewportHeight } });
        viewportDaFonte(bot, `${m.viewportWidth}x${m.viewportHeight}`);
      }
    }
    // command, result, console, url: nunca passam (levam o JS e os resultados do bot).
  }

  /** A fonte do lugar do bot: o stream local (nod) ou a máquina da pessoa. null = não abriu agora. */
  async function abrirFonte(bot: Bot): Promise<FonteDoVivo | null> {
    if (o.portao.vistaDe(bot.escopo, bot.agenteId).lugar.tipo !== "nod") return (await o.maquina?.abrir(bot.escopo, bot.agenteId)) ?? null;
    const porta = await o.portao.portaDoStream(bot.escopo, bot.agenteId);
    if (porta === null) return null;
    const doDaemon = (c: Readonly<Record<string, unknown>>) => relay(porta, c);
    // XUM-71: o stop da fonte anterior antes; o screencast explícito antes de conectar (é o que deixa trocar o perfil).
    await noDaemon(bot, () => prepararDaemon(doDaemon));
    // QA XUM-71: o stream não conectou depois do preparo: o screencast explícito não fica capturando para ninguém.
    const stream = await conectar(porta).catch((e: unknown) => { void noDaemon(bot, () => pararDaemon(doDaemon)); throw e; });
    return { stream, relay: doDaemon, qualidade: (anterior, novo) => aplicarNoDaemon(doDaemon, stream, anterior, novo), parar: () => pararDaemon(doDaemon) };
  }

  /** Abre o stream do bot se alguém assiste e há Chrome vivo; um por vez. */
  async function garantirStream(bot: Bot): Promise<void> {
    if (bot.fonte || bot.conectando || !bot.espectadores.length) return;
    if (!temChromeVivo(o.portao.vistaDe(bot.escopo, bot.agenteId).estado)) return;
    bot.conectando = true;
    try {
      const f = await abrirFonte(bot);
      if (!f) { if (o.portao.vistaDe(bot.escopo, bot.agenteId).lugar.tipo !== "nod") agendarReabrir(bot); return; }
      if (!bot.espectadores.length || bots.get(chave(bot.escopo, bot.agenteId)) !== bot) { f.stream.fechar(); pararFonte(bot, f); return; }
      bot.fonte = f;
      // XUM-71: o stream conecta com o perfil do ambiente; quem já assistia num nível mais leve volta a ele.
      bot.q = { ...novaQualidade(), soFps: !f.qualidade };
      bot.lugarDaFonte = JSON.stringify(o.portao.vistaDe(bot.escopo, bot.agenteId).lugar);
      // NOD-507 (revisão): a fonte fechada (o renovar, o lugar que mudou) ainda entrega o que estava a caminho; o quadro e
      // as abas de antes não passam (a web já soltou o quadro velho e aceitaria esse como o da aba de agora).
      f.stream.aoMensagem((texto) => { if (bot.fonte === f) doStream(bot, texto); });
      f.stream.aoFechar(() => {
        if (bot.fonte !== f) return;
        bot.fonte = null;
        bot.printDaAba = null;
        pararFonte(bot, f);
        if (temChromeVivo(o.portao.vistaDe(bot.escopo, bot.agenteId).estado)) agendarReabrir(bot);
      });
      if (o.portao.vistaDe(bot.escopo, bot.agenteId).lugar.tipo !== "nod" && bot.printDaAba !== abaAtiva(bot)) void quadroDoPrint(bot);
      reconciliar(bot);
    } catch (e) {
      log("aviso", "navegador_vivo_stream_falhou", { agente_id: bot.agenteId, erro: e instanceof Error ? e.name : "desconhecido" });
      medirStream(bot.agenteId, "fonte_falhou");
      agendarReabrir(bot);
    } finally {
      bot.conectando = false;
    }
  }

  /**
   * NOD-507 (revisão): na máquina da pessoa, o app até a rc.16 liga o stream local antes de abrir o WebSocket com o servidor
   * e perde o quadro que o agent-browser manda ao conectar; numa página parada (o QR do WhatsApp) não vem outro, e a web,
   * que soltou o quadro velho (painel aberto de novo, aba trocada, pedido aberto), ficava sem imagem. A cada fonte aberta
   * (e, desde a XUM-15, já no renovar e em quem chega, junto com o `assistir`), o print da aba de agora (a operação `print`, que o app já atende) vira o quadro, só se nenhum quadro do stream chegou
   * nesse meio e a aba ativa não mudou (um quadro mais novo ou de outra aba não é coberto por ele).
   */
  async function quadroDoPrint(bot: Bot): Promise<void> {
    if (!o.portao.quadroAgora) return;
    // XUM-15: um print por vez por bot (no Mac cada um é uma ida à fila do app); o pedido que chega nesse meio só refaz se
    // o que está a caminho for descartado (a aba mudou, veio um quadro do stream não conta: esse já é mais novo).
    if (bot.printando) { bot.printDeNovo = true; return; }
    bot.printando = true;
    bot.printDeNovo = false;
    let entregue = false;
    try {
      const seq = bot.stream.seq;
      const aba = abaAtiva(bot);
      const q = await printAdiantado(bot, aba) ?? await o.portao.quadroAgora(bot.escopo, bot.agenteId).catch(() => null);
      if (!q || q.jpeg.length > QUADRO_MAX || abaAtiva(bot) !== aba) return;
      if (bot.stream.seq !== seq) { entregue = true; return; }
      if (!bot.espectadores.length || bots.get(chave(bot.escopo, bot.agenteId)) !== bot) return;
      quadro(bot, q);
      bot.printDaAba = aba;
      entregue = true;
    } finally {
      const refazer = bot.printDeNovo && !entregue && bot.espectadores.length > 0;
      bot.printando = false;
      bot.printDeNovo = false;
      if (refazer) void quadroDoPrint(bot);
    }
  }

  /** XUM-15: o print adiantado desta aba, se ainda vale (ADIANTADO_MS); sai do mapa ao ser usado. null = tirar outro. */
  async function printAdiantado(bot: Bot, aba: string): Promise<{ jpeg: string; w: number; h: number } | null> {
    const k = chave(bot.escopo, bot.agenteId);
    const a = adiantados.get(k);
    if (!a) return null;
    adiantados.delete(k);
    if (agora() - a.em > ADIANTADO_MS) return null;
    const r = await a.promessa;
    return r && r.aba === aba ? r.q : null;
  }

  /**
   * XUM-63: a tela em que a entrada foi feita já mudou? null = vale; "calado" = cai sem aviso (o movimento do mouse numa
   * tela velha). Soltar o que já foi apertado e arrastar com o botão apertado passam. Sem efeito: roda antes e depois da
   * gravação; quem lembra o aperto é `lembrarAperto`, quando a entrada vai mesmo ao site.
   */
  function telaVelha(bot: Bot, e: Espectador, ent: EntradaNavegador, visto: QuadroVisto | null): MotivoTelaVelha | "calado" | null {
    if (ent.t === "tecla" && ent.evento === "keyUp") return null;
    if (ent.t === "mouse" && ent.evento === "mouseReleased" && e.apertados.has(ent.botao ?? "left")) return null;
    if (ent.t === "mouse" && ent.evento === "mouseMoved" && e.apertados.size > 0) return null;
    const motivo = conferirQuadroVisto({ visto, streamId: bot.stream.streamId, enviadoSeq: e.enviadoSeq, quadros: bot.stream.quadros, chaveAgora: chaveDaVista(o.portao.vistaDe(bot.escopo, bot.agenteId)), agora: agora() });
    if (!motivo) return null;
    return ent.t === "mouse" && (ent.evento === "mouseMoved" || ent.evento === "mouseReleased") ? "calado" : motivo;
  }

  /** XUM-63: o aperto que vai ao site fica lembrado (o soltar dele passa sempre); o soltar que vai o esquece. */
  function lembrarAperto(e: Espectador, ent: EntradaNavegador): void {
    if (ent.t !== "mouse") return;
    if (ent.evento === "mousePressed") e.apertados.add(ent.botao ?? "left");
    else if (ent.evento === "mouseReleased") e.apertados.delete(ent.botao ?? "left");
  }

  /** XUM-63: a entrada caiu numa tela velha (e a web, se não for o movimento, é avisada)? */
  function recusada(bot: Bot, e: Espectador, ent: EntradaNavegador, visto: QuadroVisto | null): boolean {
    if (!e.confereQuadro) return false;
    const velha = telaVelha(bot, e, ent, visto);
    if (velha && velha !== "calado") recusarTelaVelha(bot, e, velha);
    return velha !== null;
  }

  /** XUM-63: no máximo uma `entrada_recusada` por segundo por espectador, e o quadro mais novo logo atrás. */
  function recusarTelaVelha(bot: Bot, e: Espectador, motivo: MotivoTelaVelha): void {
    if (agora() - e.ultimaTelaVelhaEm < RECUSA_A_CADA_MS) return;
    e.ultimaTelaVelhaEm = agora();
    log("info", "navegador_entrada_tela_velha", { agente_id: bot.agenteId, motivo });
    enviar(e, { t: "entrada_recusada", v: 1, motivo });
    // O quadro de agora pode já ter ido (com ACK pendente, ou ainda carregando na web): vai de novo só o que falta.
    entregarMaisNovo(bot, e);
  }

  /** Uma entrada da pessoa: conferida, só com ela no controle, na ordem em que chegou. */
  function entrada(bot: Bot, e: Espectador, texto: string): void {
    const controle = lerJson(texto) as Partial<ControleStreamNavegador> | null;
    if (controle?.v === 1 && controle.t === "heartbeat" && typeof controle.em === "number") {
      // Só prova vida: quem puxa o ritmo é o servidor. Devolver aqui fazia ida e volta sem fim com a web, que responde a
      // todo heartbeat (prova real no app: 147 em 20 s). XUM-71: o eco da sonda é o RTT.
      e.vistoEm = agora();
      registrarEco(e.medidor, controle.em, agora());
      return;
    }
    if (controle?.v === 1 && controle.t === "ack" && controle.streamId === bot.stream.streamId && inteiro(controle.seq, 0, bot.stream.seq)) {
      e.vistoEm = agora();
      e.ackSeq = Math.max(e.ackSeq, controle.seq);
      registrarAck(e.medidor, controle.seq, agora());
      avaliar(bot, e);
      sondar(e);
      entregarMaisNovo(bot, e);
      return;
    }
    if (controle?.v === 1 && controle.t === "resume" && inteiro(controle.seq, 0, 0xffff_ffff) && (controle.streamId === null || typeof controle.streamId === "string")) {
      if (!e.canal.enviarBinario) return;
      e.v1 = true;
      e.confereQuadro = controle.entradaComQuadro === true;
      e.vistoEm = agora();
      const retomou = controle.streamId === bot.stream.streamId && controle.seq <= bot.stream.seq;
      e.ackSeq = retomou ? controle.seq : 0;
      e.enviadoSeq = retomou ? controle.seq : 0;
      enviar(e, { t: "stream", v: 1, streamId: bot.stream.streamId, seq: bot.stream.seq, resumed: retomou });
      medirStream(bot.agenteId, retomou ? "retomou" : "recomecou");
      if (!e.heartbeat) {
        e.heartbeat = setInterval(() => {
          if (!e.aberto) return;
          if (agora() - e.vistoEm > prazoHeartbeat) { sair(bot, e); e.canal.fechar(1011, "heartbeat"); medirStream(bot.agenteId, "caiu_sem_heartbeat"); return; }
          // Vivo, mas sem ACK do último quadro há um ciclo inteiro: não trava a vista, manda o mais novo assim mesmo.
          if (e.enviadoSeq > e.ackSeq && agora() - e.ultimoQuadroEm >= heartbeatMs) { e.ackSeq = e.enviadoSeq; entregarMaisNovo(bot, e); }
          enviar(e, { t: "heartbeat", v: 1, em: agora() });
        }, heartbeatMs);
        e.heartbeat.unref?.();
      }
      sondar(e);
      entregarMaisNovo(bot, e);
      return;
    }
    const vista = o.portao.vistaDe(bot.escopo, bot.agenteId);
    const cru = lerJson(texto);
    const ent = lerEntradaNavegador(cru, vista.viewport);
    if (!ent) return;
    const visto = lerQuadroVisto(cru?.quadro);
    // O tamanho vale assistindo ou no controle: não mexe na página, só no tamanho do Chrome.
    if (ent.t === "tamanho") { o.portao.tamanho?.(bot.escopo, bot.agenteId, { w: ent.w, h: ent.h }); return; }
    if (vista.controle !== "pessoa") {
      if (agora() - e.ultimaRecusaEm >= RECUSA_A_CADA_MS) { e.ultimaRecusaEm = agora(); enviar(e, { t: "vista", vista }); }
      return;
    }
    if (e.naFila >= FILA_ENTRADAS_MAX && ent.t === "mouse" && ent.evento === "mouseMoved") return;
    e.naFila++;
    e.fila = e.fila.then(async () => {
      try {
        if (o.portao.vistaDe(bot.escopo, bot.agenteId).controle !== "pessoa") return;
        if (recusada(bot, e, ent, visto)) return;
        await o.portao.antesDaEntrada(bot.escopo, bot.agenteId, ent).catch((erro: unknown) => log("aviso", "navegador_gravacao_falhou", { agente_id: bot.agenteId, erro: erro instanceof Error ? erro.name : "desconhecido" }));
        // Revisão (XUM-63): a gravação descreve o elemento antes (no Mac, uma ida à fila do app); a tela pode mudar nesse
        // meio, então confere de novo já na hora de ir ao site.
        if (recusada(bot, e, ent, visto)) return;
        lembrarAperto(e, ent);
        for (const c of comandosDaEntrada(ent)) {
          const f = bot.fonte;
          if (!f) break;
          if (c.via === "stream") f.stream.enviar(c.mensagem);
          else {
            const ok = await f.relay(c.comando).catch(() => false);
            if (!ok) log("aviso", "navegador_tecla_recusada", { agente_id: bot.agenteId });
          }
        }
      } finally {
        e.naFila--;
      }
    });
  }

  return {
    /** A dona abriu o canal (o upgrade já conferiu cookie, tenant e Origin): confere o bot, manda a vista e liga o stream. */
    web(escopo: Escopo, agenteId: string, canal: CanalVivoNavegador): void {
      const e: Espectador = { canal, ultimoQuadroEm: 0, ultimaRecusaEm: 0, fila: Promise.resolve(), naFila: 0, aberto: true, v1: false, ackSeq: 0, enviadoSeq: 0, vistoEm: agora(), heartbeat: null, adiado: null, confereQuadro: false, apertados: new Set(), ultimaTelaVelhaEm: -Infinity, medidor: novoMedidor(), nivel: estadoInicial(agora()) };
      const recebidas: string[] = [];
      let bot: Bot | null = null;
      canal.aoFechar(() => { if (bot) sair(bot, e); else e.aberto = false; });
      canal.aoMensagem((m) => {
        if (!("texto" in m)) return;
        if (bot) entrada(bot, e, m.texto);
        else if (recebidas.length < FILA_ENTRADAS_MAX) recebidas.push(m.texto);
      });
      o.portao.conferirDona(escopo, agenteId).then(() => {
        if (!e.aberto) return;
        const k = chave(escopo, agenteId);
        let estado = streams.get(k);
        if (!estado) { estado = { streamId: randomUUID(), seq: 0, ultimo: null, expira: null, quadros: [] }; streams.set(k, estado); }
        if (estado.expira) { clearTimeout(estado.expira); estado.expira = null; }
        const b = bots.get(k) ?? { escopo, agenteId, espectadores: [], fonte: null, lugarDaFonte: "", conectando: false, reabrir: null, stream: estado, segredo: o.portao.vistaDe(escopo, agenteId).segredoNaPagina, printando: false, printDeNovo: false, printDaAba: null, q: novaQualidade() };
        bots.set(k, b);
        bot = b;
        for (const velho of b.espectadores.slice(0, Math.max(0, b.espectadores.length - POR_BOT + 1))) {
          encerrar(velho, FECHAMENTOS_NAVEGADOR_VIVO.trocou, "outra_janela");
          b.espectadores = b.espectadores.filter((x) => x !== velho);
        }
        b.espectadores.push(e);
        enviar(e, { t: "vista", vista: o.portao.vistaDe(escopo, agenteId) });
        for (const t of recebidas.splice(0)) entrada(b, e, t);
        // XUM-15: quem chega com o stream já aberto não recebe quadro numa página parada (o QR); no Mac, o print sai junto
        // com o `assistir`, sem esperar o WebSocket da máquina (o app atende os dois em paralelo).
        if (b.fonte || o.portao.vistaDe(escopo, agenteId).lugar.tipo !== "nod") void quadroDoPrint(b);
        void garantirStream(b);
      }, () => encerrar(e, FECHAMENTOS_NAVEGADOR_VIVO.recusado, "nao_permitido"));
    },
    /** A vista de um bot mudou (o `aoMudar` do portão): vai a quem assiste; o stream abre ou fecha com o Chrome. */
    vistaMudou(escopo: Escopo, vista: VistaNavegador): void {
      const bot = bots.get(chave(escopo, vista.agenteId));
      if (!bot) return;
      for (const e of bot.espectadores) enviar(e, { t: "vista", vista });
      // Prova real (2026-11-20): os quadros da página nova chegam antes de o portão saber que a URL mudou e caem com o
      // segredo; numa página parada (a área logada) não vem outro, e a vista ficava no quadro em branco da navegação.
      // Saindo do segredo, o stream abre de novo: o agent-browser manda o quadro da página atual ao conectar.
      const saiuDoSegredo = bot.segredo && !vista.segredoNaPagina;
      bot.segredo = vista.segredoNaPagina;
      if (vista.segredoNaPagina) bot.stream.ultimo = null;
      if (bot.fonte && (saiuDoSegredo || bot.lugarDaFonte !== JSON.stringify(vista.lugar))) fecharStream(bot);
      if (temChromeVivo(vista.estado)) void garantirStream(bot);
      else fecharStream(bot);
      // XUM-71: a pessoa assumiu ou soltou (o piso de fps muda).
      reconciliar(bot);
    },
    /**
     * NOD-507: um quadro novo da aba de agora. medido em 2026-12-01 (agent-browser 0.43.0): o stream manda `status`, `tabs`
     * e o quadro da página atual a quem conecta, mas não manda nada numa página parada (o QR do WhatsApp) quando a aba é
     * selecionada de novo. Reabre a fonte (no Mac, um `assistir` novo); ninguém assistindo, nada.
     */
    renovar(escopo: Escopo, agenteId: string): void {
      const bot = bots.get(chave(escopo, agenteId));
      if (!bot?.espectadores.length) return;
      bot.printDaAba = null;
      bot.stream.ultimo = null;
      // XUM-15: no Mac, o print vai à fila antes do `assistir` novo: a imagem chega numa ida ao app, não depois de o
      // WebSocket da máquina abrir (que era quando o print saía). No nod o stream local manda o quadro ao conectar.
      if (o.portao.vistaDe(escopo, agenteId).lugar.tipo !== "nod") void quadroDoPrint(bot);
      fecharStream(bot);
      void garantirStream(bot);
    },
    /**
     * XUM-15: o print da aba de agora, já, antes do pedido de ajuda ou de login (no Mac, ele anda na fila junto com a troca
     * de aba). Fica guardado e vira o quadro no `renovar` que vem com o pedido na vista, ou para quem abre a vista, só se a
     * aba ativa ainda for a mesma. No nod, nada: o stream local manda o quadro ao conectar.
     */
    adiantar(escopo: Escopo, agenteId: string): void {
      if (!o.portao.quadroAgora || o.portao.vistaDe(escopo, agenteId).lugar.tipo === "nod") return;
      const aba = o.portao.vistaDe(escopo, agenteId).abas.find((a) => a.ativa)?.id ?? "";
      const promessa = o.portao.quadroAgora(escopo, agenteId).then((q) => (q ? { q, aba } : null), () => null);
      adiantados.set(chave(escopo, agenteId), { promessa, em: agora() });
    },
    /** O servidor vai desligar: cada espectador recebe o `fim` e o stream fecha. */
    fechar(): void {
      for (const bot of [...bots.values()]) {
        fecharStream(bot);
        for (const e of bot.espectadores) encerrar(e, 1001, "servidor_desligando");
        bot.espectadores = [];
      }
      bots.clear();
      for (const s of streams.values()) if (s.expira) clearTimeout(s.expira);
      streams.clear();
      adiantados.clear();
    },
    /** Só testes. */
    abertos: () => [...bots.values()].map((b) => ({ agenteId: b.agenteId, espectadores: b.espectadores.length, stream: b.fonte !== null })),
  };
}
export type VivoNavegador = ReturnType<typeof criarVivoNavegador>;

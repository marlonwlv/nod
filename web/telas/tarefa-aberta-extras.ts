/**
 * As partes novas da tarefa aberta, do REA da issue do Multica (definido em 2026-12-04, Paper "nod · Quadro e tarefas" ›
 * "Tarefa aberta · a partir do Multica", T1): as subtarefas em etapas, os despertadores, as ações rápidas, o Seguir, a
 * linha "Vai para", a conversa resolvida, os turnos sem novidade dobrados e as entregas com versão. HTML puro; texto de
 * fora passa por `esc`. Cada seção some sem dado (o servidor só manda o campo quando a regra dele existe).
 */
import type { AnexoDaTarefa } from "../../src/contracts/anexo.ts";
import type { ComentarioDto, TarefaDto } from "../../src/contracts/quadro.ts";
import type { ChipDoComentario, ModoAcionar, PreviaComentarioDto, RunDaTarefa } from "../../src/contracts/quadro-comentarios.ts";
import type { AcaoRapidaDto, BloqueioDto, DespertadorDto, DuplicadaDeDto, DuplicadaDto, EtapaDto, SeguirDto, SubtarefaDto } from "../../src/contracts/tarefa-aberta-extras.ts";
import { esc } from "../lib/escape.ts";
import { formatoDaPrevia } from "../lib/icones-arquivo.ts";
import { familiaWeb, type ItemLuz } from "../lib/midia.ts";
import { playerDoVideo } from "./entregas-da-tarefa.ts";
import type { AgenteDoQuadro } from "./quadro-real.ts";
import { anel } from "./quadro.ts";

const svg = (d: string, o: { tam?: number; classe?: string } = {}): string =>
  `<svg${o.classe ? ` class="${o.classe}"` : ""} width="${o.tam ?? 12}" height="${o.tam ?? 12}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const ICONE_EXTRA = {
  relogio: svg('<circle cx="8" cy="9" r="5"/><path d="M8 6.5V9l1.6 1.2M3 3.5l2-1.5M13 3.5l-2-1.5"/>', { tam: 14 }),
  repetir: svg('<path d="M12.5 5.5A5 5 0 0 0 3.2 7M3.5 10.5a5 5 0 0 0 9.3-1.5"/><path d="M12.8 2.8v2.9H9.9M3.2 13.2v-2.9h2.9"/>', { tam: 14 }),
  mais: svg('<path d="M8 3.5v9M3.5 8h9"/>', { tam: 14 }),
  sino: svg('<path d="M4 11V7.5a4 4 0 0 1 8 0V11l1 1.5H3z"/><path d="M6.5 13.5a1.6 1.6 0 0 0 3 0"/>', { tam: 14 }),
  linhas: svg('<path d="M3 5h10M3 8h10M3 11h10"/>'),
  baixo: svg('<path d="M4.5 6.5L8 10l3.5-3.5"/>'),
  direita: svg('<path d="M6 4l4 4-4 4"/>'),
  resolvida: svg('<circle cx="8" cy="8" r="6"/><path d="M5.4 8.2l1.8 1.8 3.4-3.8"/>', { tam: 14 }),
  documento: svg('<path d="M4 2h5l3 3v9H4z"/><path d="M6 8h4M6 10.5h4"/>', { tam: 14 }),
  imagem: svg('<rect x="2.5" y="3" width="11" height="10" rx="1.5"/><path d="M4 11l3-3 2 2 1.5-1.5L12 10"/>', { tam: 14 }),
  video: svg('<rect x="2" y="3.5" width="9" height="9" rx="1.5"/><path d="M11 7l3-2v6l-3-2"/>', { tam: 14 }),
  copia: svg('<rect x="5" y="5" width="8.5" height="8.5" rx="1.6"/><path d="M3 10.5V4a1.5 1.5 0 0 1 1.5-1.5H11"/>', { tam: 14 }),
  xis: svg('<path d="M5 5l6 6M11 5l-6 6"/>', { tam: 14 }),
  link: svg('<path d="M6.5 9.5l3-3M7 4.5l1-1a2.8 2.8 0 0 1 4 4l-1 1M9 11.5l-1 1a2.8 2.8 0 0 1-4-4l1-1"/>'),
} as const;

const quem = (agenteId: string | null, nome: string | null, agente: AgenteDoQuadro): { avatar: string; nome: string; cor?: string } | null =>
  agenteId ? agente(agenteId) ?? { avatar: anel((nome ?? "?").slice(0, 1), nome ?? "Bot", false), nome: nome ?? "Bot" } : null;
const hora = (em: number): string => new Date(em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/* ---------- Subtarefas em etapas (regra 2) ---------- */

const ICONE_DA_SUBTAREFA: Readonly<Record<SubtarefaDto["estado"], string>> = {
  feita: '<svg class="ta-sub-ic ta-sub-feita" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5"/><path d="M5 8.2l2 2 4-4.4"/></svg>',
  andamento: '<svg class="ta-sub-ic ta-sub-andamento" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M8 3.5a4.5 4.5 0 0 1 0 9z"/></svg>',
  esperando: '<svg class="ta-sub-ic ta-sub-esperando" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/></svg>',
  cancelada: '<svg class="ta-sub-ic ta-sub-cancelada" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M5.5 10.5l5-5"/></svg>',
};
const NOME_DO_ESTADO_DA_SUB: Readonly<Record<SubtarefaDto["estado"], string>> = { feita: "feita", andamento: "em andamento", esperando: "esperando", cancelada: "cancelada" };

/** Uma linha de tarefa ligada (subtarefa, bloqueio): o estado, o código, o título, `meio` e o responsável; abre a tarefa. */
function linhaDaSubtarefa(s: SubtarefaDto, agente: AgenteDoQuadro, o: { meio?: string; fim?: string } = {}): string {
  const r = quem(s.agenteId, s.agenteNome, agente);
  return `<li class="ta-sub" data-estado="${s.estado}"><button type="button" class="ta-sub-bt" data-act="abrir-subtarefa" data-id="${esc(s.id)}" aria-label="${esc(`${s.codigo} ${s.titulo}, ${NOME_DO_ESTADO_DA_SUB[s.estado]}${r ? `, com ${r.nome}` : ""}`)}">` +
    `<span class="ta-sub-est${r?.cor ? ` ${esc(r.cor)}` : ""}">${ICONE_DA_SUBTAREFA[s.estado]}</span><span class="ta-sub-cod">${esc(s.codigo)}</span><span class="ta-sub-tit">${esc(s.titulo)}</span>` +
    `${o.meio !== undefined ? `<span class="ta-sub-meio">${esc(o.meio)}</span>` : ""}<span class="ta-sub-resp">${r ? `<span class="ta-sub-av" aria-hidden="true">${r.avatar}</span><span>${esc(r.nome)}</span>` : ""}</span></button>${o.fim ?? ""}</li>`;
}

/** Os bloqueios que ainda não terminaram (o chip "Esperando N tarefas" e a prévia "fica para quando…"). */
export const bloqueiosPendentes = (b: readonly BloqueioDto[] | undefined): number => (b ?? []).filter((x) => x.estado !== "feita" && x.estado !== "cancelada").length;

/**
 * Regra 3 (T4 do Paper): "Começa quando estas terminarem". As da etapa vêm da ordem das etapas (só saem mudando a etapa);
 * a marcada por alguém sai pelo ×. Quando todas terminam, o nod acorda o responsável; o status não muda sozinho.
 */
export function blocoDeBloqueios(b: readonly BloqueioDto[] | undefined, responsavel: string | null, agente: AgenteDoQuadro): string {
  if (!b?.length) return "";
  const feitas = b.filter((x) => x.estado === "feita").length;
  const linhas = b.map((x) => linhaDaSubtarefa(x, agente, {
    meio: x.origem === "etapa" ? (x.etapa ? `etapa ${x.etapa}` : "etapa anterior") : x.marcadoPor ? `marcado por ${x.marcadoPor}` : "marcado à mão",
    fim: x.origem === "manual" ? `<button type="button" class="ta-bloq-tirar" data-act="bloqueio-tirar" data-id="${esc(x.id)}" aria-label="${esc(`Tirar o bloqueio ${x.codigo}`)}" title="Tirar o bloqueio">${ICONE_EXTRA.xis}</button>` : `<span class="ta-bloq-tirar" aria-hidden="true"></span>`,
  })).join("");
  const etapa = b.find((x) => x.origem === "etapa" && x.etapa)?.etapa;
  const nota = `${etapa ? `As da etapa ${etapa} vêm da ordem das etapas e só saem mudando a etapa. ` : ""}Quando ${b.length === 1 ? "ela terminar" : "todas terminarem"}, o nod acorda ${responsavel ?? "o responsável"}. O status não muda sozinho.`;
  return `<section class="ta-subtarefas ta-bloqueios" id="ta-bloqueios" aria-labelledby="ta-bloq-tit"><div class="ta-sub-cabeca"><h2 class="ta-sec" id="ta-bloq-tit">Começa quando estas terminarem</h2>` +
    `<span class="ta-sec-n">${feitas} de ${b.length}</span><button type="button" class="ta-sub-nova" data-act="novo-bloqueio">+ Bloqueio</button></div><ul class="ta-subs">${linhas}</ul><p class="ta-bloq-nota">${esc(nota)}</p></section>`;
}

/** O chip do topo da tarefa que espera bloqueios ("Esperando 2 tarefas"); leva ao bloco. */
export function chipDosBloqueios(b: readonly BloqueioDto[] | undefined): string {
  const n = bloqueiosPendentes(b);
  return n ? `<button type="button" class="ta-espera ta-espera-bloq" data-act="ir-bloqueios">${ICONE_EXTRA.relogio}<span>Esperando ${n} ${n === 1 ? "tarefa" : "tarefas"}</span></button>` : "";
}

/** Regra 8 (T5 do Paper): a faixa "Duplicada de NOD-510 …" acima do título; leva à original e desfaz a marca. */
export function faixaDaDuplicada(d: DuplicadaDeDto | undefined, agente: AgenteDoQuadro): string {
  if (!d) return "";
  const cor = d.agenteId ? agente(d.agenteId)?.cor : undefined;
  return `<div class="ta-dup"><span class="ta-dup-ic">${ICONE_EXTRA.copia}</span><span class="ta-dup-de">Duplicada de</span>` +
    `<button type="button" class="ta-dup-orig" data-act="abrir-subtarefa" data-id="${esc(d.id)}"><span class="ta-dup-cod">${esc(d.codigo)}</span><span class="ta-dup-tit">${esc(d.titulo)}</span></button>` +
    `<span class="ta-dup-st"><i class="ta-st-ponto${cor ? ` ${esc(cor)}` : ""}" aria-hidden="true"></i>${esc([d.statusNome, d.detalhe].filter(Boolean).join(" · "))}</span>` +
    `<button type="button" class="ta-dup-nao" data-act="nao-duplicada">Não é duplicada${ICONE_EXTRA.direita}</button></div>`;
}

/** Regra 8 (T6 do Paper): as duplicadas desta tarefa, na lateral. */
export function secaoDuplicadas(l: readonly DuplicadaDto[] | undefined, aberto: boolean, agente: AgenteDoQuadro): string {
  if (!l?.length) return "";
  const itens = l.map((d) => {
    const r = quem(d.agenteId, d.agenteNome, agente);
    return `<li class="ta-dupl"><button type="button" class="ta-ent-bt" data-act="abrir-subtarefa" data-id="${esc(d.id)}"><span class="ta-dupl-cod">${esc(d.codigo)}</span><span class="ta-ent-nome">${esc(d.titulo)}</span>${r ? `<span class="ta-sub-av" aria-hidden="true" title="${esc(r.nome)}">${r.avatar}</span>` : ""}</button></li>`;
  }).join("");
  return `<section class="qd-lado-sec ta-lado-sec" data-sec="dupl">${cabecalho("Duplicadas", "dupl", aberto, l.length)}${aberto ? `<ul class="ta-ents-lista">${itens}</ul>` : ""}</section>`;
}

function fraseDaEtapa(e: EtapaDto, anterior: EtapaDto | undefined): string {
  if (e.estado === "concluida") return "concluída";
  if (e.estado === "andamento") return "em andamento";
  return anterior ? `começa quando a etapa ${anterior.n} terminar` : "esperando";
}

/** O anel do progresso ("2 de 5"): a parte feita em verde sobre o trilho. */
function anelDoProgresso(feitas: number, total: number): string {
  const f = total ? Math.min(1, feitas / total) : 0;
  const c = 2 * Math.PI * 6;
  return `<svg class="ta-sub-anel" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/>` +
    (f > 0 ? `<circle class="ta-sub-anel-feito" cx="8" cy="8" r="6" stroke-dasharray="${(f * c).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 8 8)"/>` : "") + `</svg>`;
}

/**
 * Regra 2: as subtarefas agrupadas por etapa (a etapa N começa quando as menores terminam). Uma linha por subtarefa: o
 * estado, o código, o título e o responsável (o mascote). O clique abre a subtarefa como uma tarefa do quadro.
 */
export function subtarefasEmEtapas(etapas: readonly EtapaDto[] | undefined, agente: AgenteDoQuadro): string {
  if (!etapas?.length) return "";
  const todas = etapas.flatMap((e) => e.subtarefas);
  const feitas = todas.filter((s) => s.estado === "feita").length;
  const blocos = etapas.map((e, i) => {
    const linhas = e.subtarefas.map((s) => linhaDaSubtarefa(s, agente)).join("");
    return `<li class="ta-etapa" data-estado="${e.estado}"><p class="ta-etapa-cab"><b>Etapa ${e.n}</b> <span>· ${esc(fraseDaEtapa(e, etapas[i - 1]))}</span></p><ul class="ta-subs">${linhas}</ul></li>`;
  }).join("");
  return `<section class="ta-subtarefas" aria-labelledby="ta-sub-tit"><div class="ta-sub-cabeca"><h2 class="ta-sec" id="ta-sub-tit">Subtarefas</h2>${anelDoProgresso(feitas, todas.length)}` +
    `<span class="ta-sec-n">${feitas} de ${todas.length}</span><button type="button" class="ta-sub-nova" data-act="nova-subtarefa">+ Subtarefa</button></div><ol class="ta-etapas">${blocos}</ol></section>`;
}

/* ---------- Seções da lateral ---------- */

/** O cabeçalho de uma seção da lateral (o mesmo da `secao` de lado-da-tarefa.ts) com um botão à direita. */
function cabecalho(titulo: string, chave: string, aberto: boolean, n: number | null, direita = ""): string {
  return `<div class="ta-lado-cab"><h2 class="qd-rotulo"><button type="button" class="ta-sec-tg" data-act="lado-sec" data-sec="${esc(chave)}" aria-expanded="${aberto}">` +
    `<svg class="ta-sec-seta${aberto ? "" : " ta-sec-fechada"}" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 6.5L8 10l3.5-3.5"/></svg>${esc(titulo)}${n ? ` <span class="qd-n">${n}</span>` : ""}</button></h2>${direita}</div>`;
}

/** O quando do despertador: o do servidor, com o "até 18:00" e o "Às 14:00" no fuso de quem lê. */
export function tituloDoDespertador(d: Pick<DespertadorDto, "titulo" | "tipo" | "proximoEm" | "ateEm">): string {
  if (!d.titulo && d.tipo === "horario" && d.proximoEm) return `Às ${hora(d.proximoEm)}`;
  return d.ateEm ? `${d.titulo}, até ${hora(d.ateEm)}` : d.titulo;
}

/** A frase de baixo do despertador: quem faz o quê e quantas vezes ("Dante confere o CI · 3 de 8 vezes"). */
export function fraseDoDespertador(d: DespertadorDto): string {
  const vezes = d.vale === "uma_vez" ? "uma vez" : d.teto ? `${d.disparos} de ${d.teto} vezes` : d.disparos ? `${d.disparos} ${d.disparos === 1 ? "vez" : "vezes"}` : "sempre que acontecer";
  // O pedido do bot vem como verbo ("confere o CI"); o da pessoa no popover, como frase ("Revise o PR."): vira "Vera: Revise o PR".
  const pedido = d.pedido.trim().replace(/[.!]+$/, "");
  return `${d.agenteNome}${/^\p{Lu}/u.test(pedido) ? ":" : ""} ${pedido} · ${vezes}`;
}

/** Regra 1: os despertadores da tarefa (o que acorda quem, quando, quantas vezes; o pausado diz por quê e retoma). */
export function secaoDespertadores(lista: readonly DespertadorDto[] | undefined, aberto: boolean, popover = ""): string {
  if (!lista) return "";
  const itens = lista.map((d) => {
    const pausa = d.pausado ? `<span class="ta-desp-pausa">Pausado: ${esc(d.pausado)}</span>` : "";
    const quemCriou = d.criadoPeloBot ? `<span class="ta-desp-sub">criado por ${esc(d.agenteNome)}, em seu nome</span>` : "";
    // ADR-203: o despertador que é a volta marcada de um run acorda já (o mesmo "Acordar agora" do trabalho).
    const acordar = d.podeAcordar && d.turnoId && !d.pausado ? `<button type="button" class="qd-link ta-desp-acordar" data-act="run-acordar" data-turno="${esc(d.turnoId)}">Acordar agora</button>` : "";
    const direita = d.pausado ? `<button type="button" class="qd-link ta-desp-retomar" data-act="despertador-retomar" data-id="${esc(d.id)}">Retomar</button>`
      : d.proximoEm ? `<time class="ta-desp-hora" datetime="${new Date(d.proximoEm).toISOString()}" title="Próxima vez">${esc(hora(d.proximoEm))}</time>` : "";
    return `<li class="ta-desp" data-pausado="${!!d.pausado}"><span class="ta-desp-ic">${d.tipo === "repeticao" ? ICONE_EXTRA.repetir : ICONE_EXTRA.relogio}</span>` +
      `<span class="ta-desp-txt"><span class="ta-desp-tit">${esc(tituloDoDespertador(d))}</span><span class="ta-desp-sub">${esc(fraseDoDespertador(d))}</span>${quemCriou}${pausa}${acordar}</span>${direita}</li>`;
  }).join("");
  const mais = `<button type="button" class="ta-lado-mais-ic" data-act="novo-despertador" aria-label="Novo despertador" title="Novo despertador">${ICONE_EXTRA.mais}</button>`;
  const corpo = itens ? `<ul class="ta-desps">${itens}</ul>` : `<p class="qd-lado-vazio">Nenhum despertador</p>`;
  return `<section class="qd-lado-sec ta-lado-sec ta-desp-sec" data-sec="desp">${cabecalho("Despertadores", "desp", aberto, lista.length || null, mais)}${aberto ? corpo : ""}${popover}</section>`;
}

/** Regra 5: as ações rápidas do workspace; o clique manda o pedido como comentário a quem a tarefa aciona. */
export function secaoAcoesRapidas(lista: readonly AcaoRapidaDto[] | undefined, aberto: boolean): string {
  if (!lista?.length) return "";
  const bts = lista.map((a) => `<button type="button" class="ta-acao" data-act="acao-rapida" data-id="${esc(a.id)}" title="${esc(a.pedido)}">${esc(a.rotulo)}</button>`).join("");
  return `<section class="qd-lado-sec ta-lado-sec" data-sec="acoes">${cabecalho("Ações rápidas", "acoes", aberto, null)}${aberto ? `<div class="ta-acoes">${bts}</div>` : ""}</section>`;
}

/**
 * P3 do Paper (04/12): com o composer, as ações rápidas moram na linha "Vai para" (o clique manda o pedido como comentário,
 * como o campo de baixo): chips discretos à direita de quem recebe.
 */
export function acoesRapidasNoPe(lista: readonly AcaoRapidaDto[] | undefined): string {
  if (!lista?.length) return "";
  return `<div class="ta-acoes-pe" role="group" aria-label="Ações rápidas">${lista.map((a) => `<button type="button" class="ta-acao ta-acao-pe" data-act="acao-rapida" data-id="${esc(a.id)}" title="${esc(a.pedido)}">${esc(a.rotulo)}</button>`).join("")}</div>`;
}

/** O resumo do Registro recolhido: "3 · rodando" (o estado do run vivo, quando há). */
export function resumoDoRegistro(runs: readonly RunDaTarefa[]): string {
  if (!runs.length) return "nenhum ainda";
  const vivo = runs.find((r) => r.estado === "rodando") ?? runs.find((r) => r.estado === "fila");
  return `${runs.length}${vivo ? ` · ${vivo.estado === "rodando" ? (vivo.esperando ? "esperando" : "rodando") : "na fila"}` : ""}`;
}

/* ---------- Seguir (regra 10) ---------- */

const NIVEIS: readonly { nivel: SeguirDto["nivel"]; rotulo: string; desc: string }[] = [
  { nivel: "tudo", rotulo: "Tudo", desc: "Comentários, runs e cada mudança." },
  { nivel: "importante", rotulo: "Só o importante", desc: "Quando termina, trava ou pede você." },
  { nivel: null, rotulo: "Deixar de seguir", desc: "" },
];

/** O "Seguindo" do topo e o menu dos dois níveis (sem dado, nada). */
export function botaoSeguir(s: SeguirDto | undefined, aberto: boolean): string {
  if (!s) return "";
  const rot = s.nivel ? "Seguindo" : "Seguir";
  const menu = aberto ? `<div class="ta-seguir-menu" role="menu" aria-label="Seguir a tarefa"><p class="ta-seguir-cab">O que desta tarefa chega para você</p>` +
    NIVEIS.map((n) => `<button type="button" role="menuitemradio" aria-checked="${n.nivel === s.nivel}" class="ta-seguir-op" data-act="seguir-nivel" data-nivel="${n.nivel ?? ""}">` +
      `<span class="ta-seguir-rot">${esc(n.rotulo)}</span>${n.desc ? `<span class="ta-seguir-desc">${esc(n.desc)}</span>` : ""}</button>`).join("") +
    (s.outros ? `<p class="ta-seguir-pe">${s.nivel ? `Você e mais ${s.outros} seguem` : `${s.outros} ${s.outros === 1 ? "pessoa segue" : "pessoas seguem"}`}</p>` : "") + `</div>` : "";
  return `<span class="ta-seguir-g"><button type="button" class="ta-seguir" data-act="seguir-menu" data-nivel="${s.nivel ?? ""}" aria-haspopup="menu" aria-expanded="${aberto}">${ICONE_EXTRA.sino}<span>${rot}</span></button>${menu}</span>`;
}

/* ---------- A linha "Vai para" (regra 4) ---------- */

/** O que a mensagem faz com quem recebe, na linha "Vai para" ("Dante · entra no turno atual"). */
export const EFEITO_DO_MODO: Readonly<Record<ModoAcionar, string>> = {
  acionar: "começa agora",
  agora: "entra no turno atual",
  depois: "espera o turno acabar",
  no_lugar: "para e recomeça",
  nao: "só comenta",
};
/** As escolhas do menu do destinatário ocupado (T2 do Paper). */
export const ESCOLHA_DO_MODO: Readonly<Record<ModoAcionar, { rotulo: string; desc: string }>> = {
  acionar: { rotulo: "Começar agora", desc: "Abre um turno com esta mensagem." },
  agora: { rotulo: "Entrar no turno atual", desc: "Lê ao fim do passo atual. Só texto." },
  depois: { rotulo: "Esperar o turno acabar", desc: "Entra na fila e começa depois." },
  no_lugar: { rotulo: "Parar e recomeçar", desc: "Para o turno atual e começa com isto." },
  nao: { rotulo: "Só comentar", desc: "Fica registrado, sem acionar." },
};

/**
 * Antes da prévia do servidor (o campo vazio): o responsável e o que acontece com ele agora. Sem responsável, nada.
 * `rodando`: há turno vivo dele (a mensagem entra no turno atual); senão, começa.
 */
export function previaLocal(responsavel: { id: string; nome: string } | null, rodando: boolean, bloqueada = false): PreviaComentarioDto | null {
  if (!responsavel) return null;
  // T4 do Paper: a tarefa que espera bloqueios guarda a mensagem para quando eles terminarem.
  if (bloqueada) return { chips: [{ agenteId: responsavel.id, nome: responsavel.nome, porque: "responsavel", estado: "parado", opcoes: ["depois", "nao"], padrao: "depois", aviso: null, nota: "fica para quando os bloqueios terminarem" }], pessoas: [], todos: false, nada: null };
  const chip: ChipDoComentario = rodando
    ? { agenteId: responsavel.id, nome: responsavel.nome, porque: "responsavel", estado: "rodando", opcoes: ["agora", "depois", "no_lugar", "nao"], padrao: "agora", aviso: null }
    : { agenteId: responsavel.id, nome: responsavel.nome, porque: "responsavel", estado: "parado", opcoes: ["acionar", "nao"], padrao: "acionar", aviso: null };
  return { chips: [chip], pessoas: [], todos: false, nada: null };
}

/* ---------- Na linha do tempo ---------- */

/**
 * Regra 7: a thread resolvida recolhida numa barra ("Conversa resolvida “…” · 4 respostas", quem falou, ›). O clique abre
 * a thread inteira (a mesma chave dos blocos abertos da linha do tempo).
 */
export function barraDaConversaResolvida(raiz: ComentarioDto, respostas: readonly ComentarioDto[], avatares: readonly string[]): string {
  const n = respostas.length;
  const trecho = raiz.texto.length > 60 ? `${raiz.texto.slice(0, 59).trimEnd()}…` : raiz.texto;
  const pilha = avatares.slice(0, 3).map((a) => `<span class="ta-res-av">${a}</span>`).join("");
  return `<li class="ta-res"><button type="button" class="ta-res-bt" data-act="ativ-abrir" data-bloco="res-${esc(raiz.id)}" aria-expanded="false">` +
    `<span class="ta-res-ic">${ICONE_EXTRA.resolvida}</span><span class="ta-res-tit">Conversa resolvida</span>` +
    `<span class="ta-res-trecho">“${esc(trecho)}”${n ? ` · ${n} ${n === 1 ? "resposta" : "respostas"}` : ""}</span><span class="ta-res-pilha" aria-hidden="true">${pilha}</span>` +
    `<span class="ta-res-seta">${ICONE_EXTRA.direita}</span></button></li>`;
}

/** Quantos turnos sem novidade seguidos viram uma linha só (o QUIET_RUN_FOLD_MIN do Multica). */
export const DOBRA_MINIMA = 2;

/**
 * Regra 6: os turnos do trabalho que terminaram sem deixar comentário (o bot conferiu e não tinha novidade). Dois ou mais
 * seguidos, do mesmo bot e sem nada entre eles na linha do tempo, viram "3 turnos de Dante sem novidade · 11:00 – 13:00".
 * Devolve os grupos (o primeiro e o último run de cada um).
 */
export function turnosSemNovidade(runs: readonly RunDaTarefa[], comentarios: readonly ComentarioDto[]): RunDaTarefa[][] {
  const comFala = new Set(comentarios.flatMap((c) => (c.turnoId ? [c.turnoId] : [])));
  const marcos = comentarios.map((c) => c.criadoEm);
  const quietos = runs.filter((r) => r.estado === "concluido" && !r.comentarioId && !comFala.has(r.turnoId)).sort((a, b) => a.criadoEm - b.criadoEm);
  const grupos: RunDaTarefa[][] = [];
  for (const r of quietos) {
    const g = grupos.at(-1);
    const ultimo = g?.at(-1);
    // Um comentário entre os dois quebra o grupo (a linha do tempo mostraria algo no meio).
    if (g && ultimo && ultimo.agenteId === r.agenteId && !marcos.some((m) => m > ultimo.criadoEm && m < r.criadoEm)) g.push(r);
    else grupos.push([r]);
  }
  return grupos.filter((g) => g.length >= DOBRA_MINIMA);
}

export function linhaDosTurnosQuietos(g: readonly RunDaTarefa[], agente: AgenteDoQuadro): string {
  const p = quem(g[0]!.agenteId, g[0]!.agenteNome, agente);
  const de = g[0]!.comecouEm ?? g[0]!.criadoEm;
  const ate = g.at(-1)!.comecouEm ?? g.at(-1)!.criadoEm;
  return `<li class="ta-quietos"><button type="button" class="ta-quietos-bt" data-act="runs-abrir" aria-haspopup="dialog"><span class="ta-ev-ponto" aria-hidden="true">${ICONE_EXTRA.linhas}</span>` +
    `<span class="ta-quietos-txt">${g.length} turnos${p ? ` de ${esc(p.nome)}` : ""} sem novidade</span><span class="ta-quietos-hora">${esc(hora(de))} – ${esc(hora(ate))}${g.every((r) => r.origem === "despertador") ? " · despertador" : ""}</span>` +
    `<span class="ta-quietos-seta">${ICONE_EXTRA.baixo}</span></button></li>`;
}

/* ---------- Entregas com versão (regra 9) ---------- */

/** Regra 9: o mesmo nome entregue de novo é uma versão nova (v3 = a terceira); a linha mostra a mais nova. */
export function versoesDasEntregas(arquivos: readonly AnexoDaTarefa[]): { atual: AnexoDaTarefa; versao: number; anteriores: AnexoDaTarefa[] }[] {
  const porNome = new Map<string, AnexoDaTarefa[]>();
  for (const a of [...arquivos].sort((x, y) => x.entregueEm - y.entregueEm)) {
    const l = porNome.get(a.nome) ?? [];
    l.push(a);
    porNome.set(a.nome, l);
  }
  return [...porNome.values()].map((l) => ({ atual: l.at(-1)!, versao: l.length, anteriores: l.slice(0, -1).reverse() })).sort((x, y) => y.atual.entregueEm - x.atual.entregueEm);
}

/**
 * As Entregas da lateral em linhas (T1 do Paper): o ícone do tipo, o nome, a versão e a hora. A imagem abre a tela cheia
 * (a mesma luz do chat); o vídeo toca ali mesmo, abaixo da linha (XUM-85); o resto abre o arquivo pela rota do card. Os
 * links dos comentários vêm depois.
 */
export function linhasDasEntregas(arquivos: readonly AnexoDaTarefa[], url: (id: string) => string, casa: string, o: { versoesDe?: string | null; rotulo?: (a: AnexoDaTarefa) => string; /** XUM-85: o vídeo que toca abaixo da linha. */ tocando?: string | null } = {}): string {
  const grupos = versoesDasEntregas(arquivos);
  if (!grupos.length) return "";
  const luz: ItemLuz[] = [];
  const itens = grupos.map(({ atual: a, versao, anteriores }) => {
    const fam = familiaWeb(a.mime);
    const icone = fam === "imagem" || fam === "gif" ? ICONE_EXTRA.imagem : fam === "video" ? ICONE_EXTRA.video : ICONE_EXTRA.documento;
    const titulo = anteriores.length ? `${versao} versões · a mais nova de ${hora(a.entregueEm)}` : a.nome;
    // T6 do Paper: com mais de uma versão, o "v3" abre a lista das versões (cada uma abre a dela; o link da última copia).
    const aberto = !!anteriores.length && o.versoesDe === a.nome;
    const chipV = anteriores.length
      ? `<button type="button" class="ta-ent-v ta-ent-v-bt" data-act="entrega-versoes" data-nome="${esc(a.nome)}" aria-haspopup="menu" aria-expanded="${aberto}" aria-label="${esc(`${versao} versões de ${a.nome}`)}">v${versao}</button>`
      : `<span class="ta-ent-v">v${versao}</span>`;
    const pop = aberto ? popoverDasVersoes(a, [a, ...anteriores], url, o.rotulo) : "";
    // O nome abre o arquivo; a versão (o "v3" abre a lista) e a hora ficam fora do botão (nada interativo dentro de outro).
    const nome = `<span class="ta-ent-ic">${icone}</span><span class="ta-ent-nome">${esc(a.nome)}</span>`;
    const fim = `${chipV}<time class="ta-ent-hora" datetime="${new Date(a.entregueEm).toISOString()}">${esc(hora(a.entregueEm))}</time>${pop}`;
    if (a.semBytes) return `<li class="ta-ent ta-ent-fora" title="Ficou na pasta do bot (passa do limite)"><span class="ta-ent-bt">${nome}</span>${fim}</li>`;
    // XUM-85: o vídeo toca ali mesmo, logo abaixo da linha (o mesmo player do comentário); o ⛶ dele é a tela cheia.
    if (fam === "video") {
      const tocando = o.tocando === a.id;
      const player = tocando ? `<li class="ta-ent-tocando">${playerDoVideo(a, url(a.id), { chave: `${casa}:${a.id}`, tocar: true })}</li>` : "";
      return `<li class="ta-ent"><button type="button" class="ta-ent-bt" data-act="entrega-tocar" data-anexo-id="${esc(a.id)}" aria-expanded="${tocando}" aria-label="${esc(`${tocando ? "Fechar" : "Tocar"} ${a.nome}`)}" title="${esc(titulo)}">${nome}</button>${fim}</li>${player}`;
    }
    if (fam === "imagem" || fam === "gif") {
      luz.push({ id: a.id, nome: a.nome, mime: a.mime, url: url(a.id), ...(a.largura ? { w: a.largura } : {}), ...(a.altura ? { h: a.altura } : {}), ...(a.duracaoMs !== undefined ? { dur: a.duracaoMs } : {}) });
      return `<li class="ta-ent"><button type="button" class="ta-ent-bt" data-act="midia-abrir" data-anexo-id="${esc(a.id)}" data-i="${luz.length - 1}" aria-haspopup="dialog" title="${esc(titulo)}">${nome}</button>${fim}</li>`;
    }
    // CSV, PDF e markdown abrem a mesma prévia do cartão (XUM-40, o markdown escapado); o resto baixa.
    if (formatoDaPrevia(a.mime, a.nome)) return `<li class="ta-ent"><button type="button" class="ta-ent-bt" data-act="previa-arquivo" data-id="${esc(a.id)}" data-url="${esc(url(a.id))}" data-nome="${esc(a.nome)}" data-mime="${esc(a.mime)}" aria-haspopup="dialog" title="${esc(titulo)}">${nome}</button>${fim}</li>`;
    return `<li class="ta-ent"><a class="ta-ent-bt" href="${esc(url(a.id))}" download="${esc(a.nome)}" title="${esc(titulo)}">${nome}</a>${fim}</li>`;
  }).join("");
  return `<div class="msg-midias ta-ents-linhas" data-biblioteca="${esc(casa)}" data-luz="${esc(JSON.stringify(luz))}"><ul class="ta-ents-lista">${itens}</ul></div>`;
}

/** T6 do Paper: as versões de um arquivo (da mais nova à primeira) e "Copiar link da última versão". */
function popoverDasVersoes(a: AnexoDaTarefa, versoes: readonly AnexoDaTarefa[], url: (id: string) => string, rotulo?: (a: AnexoDaTarefa) => string): string {
  const n = versoes.length;
  const linhas = versoes.map((v, i) => `<a class="ta-ver" role="menuitem" href="${esc(url(v.id))}" target="_blank" rel="noopener noreferrer"${i === 0 ? ' aria-current="true"' : ""}>` +
    `<span class="ta-ver-v">v${n - i}</span><span class="ta-ver-rot">${esc(rotulo?.(v) || (v.autorNome ? `entregue por ${v.autorNome}` : "entregue"))}</span><time class="ta-ver-hora">${esc(hora(v.entregueEm))}</time></a>`).join("");
  return `<div class="ta-versoes" role="menu" aria-label="${esc(`Versões de ${a.nome}`)}"><p class="ta-versoes-cab"><b>${esc(a.nome)}</b><span>${n} versões</span></p>${linhas}` +
    `<button type="button" class="ta-ver ta-ver-link" data-act="entrega-copiar" data-url="${esc(url(a.id))}">${ICONE_EXTRA.link}<span>Copiar link da última versão</span></button></div>`;
}

/* ---------- O popover "Novo despertador" (T3 do Paper) ---------- */

/** O que a pessoa preenche no popover (fica na tela entre os redesenhos). */
export type FormDoDespertador = {
  agente: string; quando: "acontecer" | "horario" | "repetir"; condicao: string; em: string; aCada: string; ate: string;
  pedido: string; vale: "uma_vez" | "sempre"; prazo: string; aoVencer: "acorda" | "encerra"; erro?: string | null; enviando?: boolean;
};
export const formNovoDespertador = (agente: string): FormDoDespertador => ({ agente, quando: "acontecer", condicao: "pr_ci_ok", em: "", aCada: "60", ate: "", pedido: "", vale: "uma_vez", prazo: "", aoVencer: "acorda" });

const INTERVALOS = [[15, "15 min"], [30, "30 min"], [60, "1 h"], [120, "2 h"], [240, "4 h"], [1440, "1 dia"]] as const;
const segmentos = (nome: string, atual: string, op: readonly (readonly [string, string])[]): string =>
  `<div class="ta-nd-seg" role="radiogroup">${op.map(([v, r]) => `<label class="ta-nd-seg-op${v === atual ? " ta-nd-seg-on" : ""}"><input type="radio" name="${nome}" value="${esc(v)}"${v === atual ? " checked" : ""} data-desp-campo>${esc(r)}</label>`).join("")}</div>`;
const opcoes = (atual: string, op: readonly (readonly [string, string])[]): string => op.map(([v, r]) => `<option value="${esc(v)}"${v === atual ? " selected" : ""}>${esc(r)}</option>`).join("");
const linhaDoForm = (rotulo: string, corpo: string, topo = false): string => `<div class="ta-nd-linha${topo ? " ta-nd-topo" : ""}"><span class="ta-nd-rot">${esc(rotulo)}</span><div class="ta-nd-campo">${corpo}</div></div>`;

/** O corpo do popover: quem acorda, quando (a condição, o horário ou a repetição), o pedido, o vale e o prazo. */
export function popoverNovoDespertador(f: FormDoDespertador, bots: readonly { id: string; nome: string }[], colunas: readonly { id: string; nome: string }[]): string {
  const nome = bots.find((b) => b.id === f.agente)?.nome ?? "O bot";
  const condicoes: [string, string][] = [["pr_ci_ok", "O PR passar nos testes"], ["pr_mergeado", "O PR ser mergeado"], ["pr_conflito", "O PR ter conflito"], ...colunas.map((c): [string, string] => [`status:${c.id}`, `A tarefa ir para ${c.nome}`])];
  const sub = f.quando === "acontecer"
    ? `<span class="ta-nd-ic">${svg('<circle cx="4.5" cy="4" r="1.6"/><circle cx="4.5" cy="12" r="1.6"/><circle cx="11.5" cy="12" r="1.6"/><path d="M4.5 5.6v4.8M11.5 10.4V7a2 2 0 0 0-2-2H7.5"/>', { tam: 14 })}</span><select class="ta-nd-sel ta-nd-com-ic" name="condicao" aria-label="Quando acontecer" data-desp-campo>${opcoes(f.condicao, condicoes)}</select>`
    : f.quando === "horario"
      ? `<input class="ta-nd-in" type="datetime-local" name="em" value="${esc(f.em)}" aria-label="Quando" required data-desp-campo>`
      : `<select class="ta-nd-sel" name="aCada" aria-label="A cada" data-desp-campo>${opcoes(f.aCada, INTERVALOS.map(([v, r]) => [String(v), `A cada ${r}`]))}</select><input class="ta-nd-in" type="datetime-local" name="ate" value="${esc(f.ate)}" aria-label="Até" title="Até" data-desp-campo>`;
  const prazo = f.quando === "acontecer"
    ? linhaDoForm("Vale", segmentos("vale", f.vale, [["uma_vez", "Uma vez"], ["sempre", "Sempre que acontecer"]])) +
      linhaDoForm("Prazo", `<div class="ta-nd-prazo"><input class="ta-nd-in ta-nd-pq" type="datetime-local" name="prazo" value="${esc(f.prazo)}" aria-label="Prazo" data-desp-campo><select class="ta-nd-sel ta-nd-pq" name="aoVencer" aria-label="Se o prazo vencer" data-desp-campo>${opcoes(f.aoVencer, [["acorda", "se vencer: acorda"], ["encerra", "se vencer: encerra"]])}</select></div>`)
    : "";
  return `<form class="ta-nd" data-form="novo-despertador" role="dialog" aria-label="Novo despertador">` +
    `<div class="ta-nd-cab"><h3>Novo despertador</h3><button type="button" class="ta-nd-x" data-act="despertador-cancelar" aria-label="Fechar">${ICONE_EXTRA.xis}</button></div>` +
    linhaDoForm("Acordar", `<select class="ta-nd-sel" name="agente" aria-label="Quem acorda" data-desp-campo>${opcoes(f.agente, bots.map((b) => [b.id, b.nome]))}</select>`) +
    `<div class="ta-nd-bloco">${linhaDoForm("Quando", segmentos("quando", f.quando, [["acontecer", "Acontecer"], ["horario", "Horário"], ["repetir", "Repetir"]]))}${linhaDoForm("", `<div class="ta-nd-sub">${sub}</div>`)}</div>` +
    linhaDoForm("Pedido", `<textarea class="ta-nd-in ta-nd-pedido" name="pedido" rows="2" maxlength="500" required placeholder="O que ${esc(nome)} faz ao acordar" data-desp-campo>${esc(f.pedido)}</textarea>`, true) +
    prazo +
    `<div class="ta-nd-pe"><p class="ta-nd-nota">O que ${esc(nome)} fizer não dispara o despertador. Se já houver um turno esperando nesta tarefa, o pedido vai junto.</p>` +
    (f.erro ? `<p class="ta-nd-erro" role="alert">${esc(f.erro)}</p>` : "") +
    `<div class="ta-nd-bts"><button type="button" class="ta-nd-cancelar" data-act="despertador-cancelar">Cancelar</button><button type="submit" class="ta-nd-criar"${f.enviando ? " disabled" : ""}>Criar</button></div></div></form>`;
}

/** O corpo do POST …/despertadores a partir do que a pessoa preencheu (as horas locais viram ISO). null = falta algo (o erro). */
export function corpoDoDespertador(f: FormDoDespertador): { corpo: Record<string, unknown> } | { erro: string } {
  const pedido = f.pedido.trim();
  if (!pedido) return { erro: "Diga o que o bot faz ao acordar." };
  const iso = (v: string) => (v ? new Date(v).toISOString() : undefined);
  const base = { pedido, agente: f.agente };
  if (f.quando === "horario") return f.em ? { corpo: { ...base, em: iso(f.em) } } : { erro: "Escolha o horário." };
  if (f.quando === "repetir") return { corpo: { ...base, a_cada_min: Number(f.aCada), ...(f.ate ? { ate: iso(f.ate) } : {}) } };
  return { corpo: { ...base, quando: f.condicao, vale: f.vale, ...(f.prazo ? { ate: iso(f.prazo), ao_vencer: f.aoVencer } : {}) } };
}

/* ---------- P2b do Paper (04/12): a pergunta do bot presa acima do campo ---------- */

/** A tarefa espera a resposta de quem lê (e não de outra pessoa do quadro): a pergunta mora acima do campo. */
export function perguntaNoPe(t: Pick<TarefaDto, "esperaPessoa" | "pergunta" | "decide">): boolean {
  return !!t.esperaPessoa && !!t.pergunta?.trim() && !(t.decide && !t.decide.voce);
}

const LETRAS = ["A", "B", "C", "D"] as const;
const tempoCurto = (em: number, agora: number): string => {
  const min = Math.max(0, Math.floor((agora - em) / 60_000));
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  return h < 24 ? `há ${h} h` : `há ${Math.floor(h / 24)} d`;
};

/**
 * O painel da pergunta, no lugar da linha "Vai para" (P2b): quem espera, a pergunta e as opções do bot (a recomendada em
 * primeiro, com "Recomendo" e o Enter do campo vazio). O clique numa opção responde (o mesmo responder-tarefa do cartão
 * de antes, pelo formulário escondido); sem opção que sirva, o campo de baixo responde com as palavras da pessoa.
 */
export function perguntaPresa(o: { t: Pick<TarefaDto, "id" | "pergunta" | "perguntaOpcoes" | "agenteId" | "agenteNome" | "naColunaDesde" | "mudadoEm">; agente: AgenteDoQuadro; agora: number; comentarioId: string | null }): string {
  const t = o.t;
  const nome = (t.agenteId ? o.agente(t.agenteId)?.nome : null) ?? t.agenteNome ?? "O bot";
  const ops = t.perguntaOpcoes?.opcoes ?? [];
  const rec = !!t.perguntaOpcoes?.recomendada && ops.length > 0;
  const botoes = ops.map((op, i) => {
    const r = rec && i === 0;
    return `<button type="button" class="ta-pp-op${r ? " ta-pp-rec" : ""}" data-act="perg-opcao" data-id="${esc(t.id)}" data-texto="${esc(op)}"${r ? ' aria-keyshortcuts="Enter"' : ""}>` +
      `<span class="ta-pp-letra" aria-hidden="true">${LETRAS[i] ?? ""}</span><span class="ta-pp-rot">${esc(op)}</span>` +
      (r ? `<span class="ta-pp-recomendo">Recomendo<span class="qd-sr">, recomendada</span></span><kbd class="ta-pp-tecla" aria-hidden="true">Enter</kbd>` : "") + `</button>`;
  }).join("");
  const ver = o.comentarioId ? `<button type="button" class="qd-link ta-pp-ver" data-act="perg-ver" data-id="${esc(o.comentarioId)}">Ver na atividade</button>` : "";
  return `<div class="ta-pe ta-perg-presa" role="group" aria-labelledby="ta-pp-tit">` +
    // O formulário que responde (o clique na opção e o composer escrevem nele): o mesmo envio do cartão de antes.
    `<form data-form="responder-tarefa" data-id="${esc(t.id)}" hidden><textarea name="resposta" maxlength="4000" tabindex="-1" aria-hidden="true"></textarea></form>` +
    `<div class="ta-pp-cab"><i class="ta-pp-ponto" aria-hidden="true"></i><span class="ta-pp-tit" id="ta-pp-tit">${esc(nome)} espera sua resposta</span>` +
    `<span class="ta-pp-hora">· ${esc(tempoCurto(t.naColunaDesde ?? t.mudadoEm, o.agora))}</span>${ver}</div>` +
    `<p class="ta-pp-txt">${esc(t.pergunta ?? "")}</p>` +
    (botoes ? `<div class="ta-pp-ops">${botoes}</div>` : `<p class="ta-pp-dica">Responda no campo abaixo.</p>`) + `</div>`;
}

/** Na Atividade, a pergunta aberta é uma linha só ("Dante perguntou “…” · esperando você"); o painel mora acima do campo. */
export function linhaDaPergunta(c: Pick<ComentarioDto, "id" | "texto" | "criadoEm">, autor: { avatar: string; nome: string }, hora: string): string {
  const texto = c.texto.replace(/^@\S+\s+/, "");
  return `<li class="ta-ev ta-ev-linha ta-ev-pergunta" id="com-${esc(c.id)}"><span class="ta-ev-ic ta-ev-ic-av" aria-hidden="true">${autor.avatar}</span>` +
    `<p class="ta-ev-txt"><b>${esc(autor.nome)}</b> perguntou “${esc(texto.length > 90 ? `${texto.slice(0, 89)}…` : texto)}”<span class="ta-ev-espera"> · esperando você</span></p>${hora}</li>`;
}

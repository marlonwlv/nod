import type { AnexoDaTarefa } from "../../src/contracts/anexo.ts";
import type { ExtrasDaTarefaAberta, SeguirDto } from "../../src/contracts/tarefa-aberta-extras.ts";
import { acoesRapidasNoPe, perguntaNoPe, blocoDeBloqueios, bloqueiosPendentes, botaoSeguir, chipDosBloqueios, corpoDoDespertador, faixaDaDuplicada, formNovoDespertador, popoverNovoDespertador, previaLocal, resumoDoRegistro, secaoAcoesRapidas, secaoDespertadores, secaoDuplicadas, subtarefasEmEtapas, type FormDoDespertador } from "../telas/tarefa-aberta-extras.ts";
import type { ComentarioDto, QuadroDto, TarefaDto } from "../../src/contracts/quadro.ts";
import type { ModoAcionar, PreviaComentarioDto, RunDaTarefa } from "../../src/contracts/quadro-comentarios.ts";
import type { AtividadeTarefa } from "../../src/contracts/quadro-pela-conversa.ts";
import type { CargaDosComentarios } from "../telas/linha-do-tempo.ts";
import { dialogoDosRuns, chipDaEspera, chipTrabalhando, entregas, registroDeExecucao } from "../telas/lado-da-tarefa.ts";
import { casarRuns } from "../telas/linha-do-tempo.ts";
import { corpoDaTranscricao, dialogoDaTranscricao, type DadosDaTranscricao } from "../telas/transcricao-do-run.ts";
import { chipsDoCampo, linhaDoTempo, type PassoAoVivo } from "../telas/linha-do-tempo.ts";
import type { AgenteDoQuadro } from "../telas/quadro-real.ts";
import type { SeletorAberto, SeletorDaTarefa } from "../telas/seletores-da-tarefa.ts";
import type { CorLabel } from "../../src/contracts/quadro-labels.ts";
import { PRAZO_DO_ENVIO_MS, comPrazo } from "./com-prazo.ts";
import { copiarTexto } from "./copiar.ts";
import type { DocParaCopiar } from "./copiar-por-selecao.ts";

/**
 * O estado dos comentários da tarefa aberta (NOD-417), fora do quadro-na-tela.ts para ele não crescer: lê ao abrir a
 * tarefa e a cada `quadro.mudou` dela, e manda o comentário novo. Uma leitura velha (outra tarefa, outro bot) é descartada.
 */
export interface ApiDosComentarios {
  comentariosDaTarefa?(agenteId: string, tarefaId: string): Promise<{ comentarios: ComentarioDto[]; atividade?: AtividadeTarefa[]; criadaPor?: string | null; runs?: RunDaTarefa[]; entregas?: AnexoDaTarefa[] } & ExtrasDaTarefaAberta>;
  /** XUM-40: a URL dos bytes de um arquivo entregue no card (a rota confere a tarefa). */
  urlEntrega?(agenteId: string, tarefaId: string, anexoId: string): string;
  comentarTarefa?(agenteId: string, tarefaId: string, texto: string, extra?: { responderA?: string | null; acionar?: { agente: string; modo: ModoAcionar }[] }): Promise<{ quadro: QuadroDto | null }>;
  /** 2026-11-10: os chips antes de enviar e editar/apagar o próprio comentário. */
  previaComentario?(agenteId: string, tarefaId: string, texto: string, responderA: string | null): Promise<PreviaComentarioDto>;
  /** `refazer` (2026-11-10): cancela o run vivo que o comentário abriu e reaciona com o texto (o mesmo texto: "Mandar como run novo", Repetir). */
  editarComentario?(agenteId: string, tarefaId: string, comentarioId: string, texto: string, refazer?: boolean): Promise<{ quadro: QuadroDto | null }>;
  /** O Parar de um run que não é o trabalho da tarefa (o de @menção, o da thread). */
  cancelarTurno?(turnoId: string): Promise<unknown>;
  apagarComentario?(agenteId: string, tarefaId: string, comentarioId: string): Promise<{ quadro: QuadroDto | null }>;
  /** Regra 10 (2026-12-04): o nível de seguir a tarefa (null deixa de seguir). Sem ela, o menu só fecha. */
  seguirTarefa?(agenteId: string, tarefaId: string, nivel: SeguirDto["nivel"]): Promise<unknown>;
  /** Regra 1: criar um despertador (o popover do T3) e retomar o pausado (o laço). */
  criarDespertador?(agenteId: string, tarefaId: string, corpo: Record<string, unknown>): Promise<{ ok?: boolean; detalhe?: string } | unknown>;
  retomarDespertador?(agenteId: string, tarefaId: string, despertadorId: string): Promise<unknown>;
  /** Regra 7: resolver ou reabrir a thread (a raiz). */
  resolverConversa?(agenteId: string, tarefaId: string, comentarioId: string, resolvida: boolean): Promise<unknown>;
  /** Regra 3: tirar um bloqueio marcado à mão. Regra 8: desfazer a marca de duplicada. */
  tirarBloqueio?(agenteId: string, tarefaId: string, bloqueioId: string): Promise<unknown>;
  naoEDuplicada?(agenteId: string, tarefaId: string): Promise<unknown>;
}

/** A prévia de um campo (a chave é a thread ou "nova"): o texto que a gerou, os chips e a escolha de cada um. */
type PreviaDoCampo = { texto: string; dto: PreviaComentarioDto | null; escolhas: Record<string, ModoAcionar>; aberto: string | null; /** 2026-12-04: a prévia feita na tela (o campo vazio), antes da do servidor. */ local?: boolean };
/** O que a linha do tempo e a lateral guardam na tela (não vai ao servidor). */
type Interface = {
  fechouPergunta: boolean; respondendo: string | null; editando: string | null; apagando: string | null; abertos: Set<string>; previas: Map<string, PreviaDoCampo>; alternadas: Set<string>; entregasTodas: boolean;
  /** 2026-11-10: o run cujo Parar pede confirmação, os runs com todos os passos, o popover do chip e a transcrição aberta. */
  parando: string | null; todosPassos: Set<string>; chipAberto: boolean; transcricao: string | null; busca: string;
  /** 2026-12-04: o menu do Seguir aberto e o arquivo com as versões abertas (T6). */
  seguirAberto: boolean; versoesDe: string | null; /** XUM-85: o vídeo das Entregas que toca na lateral. */ tocando: string | null;
  /** O popover "Novo despertador" aberto, com o que a pessoa preencheu (null = fechado). */
  novoDesp: FormDoDespertador | null;
} & Lateral;
const interfaceNova = (): Interface => ({ fechouPergunta: false, respondendo: null, editando: null, apagando: null, abertos: new Set(), previas: new Map(), alternadas: new Set(), entregasTodas: false, parando: null, todosPassos: new Set(), chipAberto: false, transcricao: null, busca: "", seguirAberto: false, versoesDe: null, tocando: null, novoDesp: null, ...lateralNova() });
/**
 * 2026-11-10 (a lateral e o topo como os do Multica), só local na tela: as propriedades trazidas pelo "+ Propriedade", o
 * menu dele, o ⋯ do topo (e o submenu do status), a nota "vai começar" de cada select e os blocos de atividade abertos.
 */
type Lateral = { moverAberto: boolean; menu: { aberto: boolean; status: boolean }; notas: { status?: { texto: string; em: number }; agente?: { texto: string; em: number } }; atividadesAbertas: Set<string>; /** P5 do Paper (07/12): o seletor de propriedade aberto e o item com o destaque. */ seletor: SeletorAberto | null; destaque: string | null };
const lateralNova = (): Lateral => ({ moverAberto: false, menu: { aberto: false, status: false }, notas: {}, atividadesAbertas: new Set(), seletor: null, destaque: null });
/** A nota "Ada vai começar" fica à vista este tempo depois da escolha (depois, o recibo do quadro já disse "começou"). */
const NOTA_MS = 6000;
/** O campo que cada propriedade trazida recebe o foco. */
/** As seções da lateral que começam recolhidas (o resto começa aberto); o clique alterna. */
const RECOLHIDAS_DE_INICIO = new Set(["hist", "reg"]); // 2026-12-04 (T1 do Paper): o Registro começa recolhido ("3 · rodando")
const ESPERA_DA_PREVIA_MS = 250;
/** 2026-12-04: os campos da leitura que as partes novas da tarefa aberta usam (tarefa-aberta-extras.ts). */
const CHAVES_DOS_EXTRAS = ["etapas", "despertadores", "acoesRapidas", "seguir", "bloqueios", "mae", "duplicadaDe", "duplicadas"] as const satisfies readonly (keyof ExtrasDaTarefaAberta)[];

/**
 * `antes`: os ids da lista quando o envio saiu (revisão 4 do #646: o comentário só conta como entregue quando aparece
 * um id novo com o mesmo texto; um "ok" antigo não). `duvida`: o prazo venceu e o servidor pode ter gravado.
 */
type Pendente = { texto: string; falhou: boolean; enviado?: boolean; antes: readonly string[]; duvida?: boolean; noCampo?: boolean; paiId?: string | null; acionar?: { agente: string; modo: ModoAcionar }[] };

/** Na lista relida, um comentário novo (id que não estava antes) com o texto do pendente. */
const chegouNaLista = (p: Pendente, lista: readonly ComentarioDto[]): boolean =>
  lista.some((c) => !p.antes.includes(c.id) && c.texto.trim() === p.texto);

export function criarComentariosNaTela(o: {
  api: () => ApiDosComentarios | null; redesenhar: () => void; prazoMs?: number;
  /** 2026-11-10 (bug 3): os runs relidos (quem escuta os frames recalcula a lista a cada leitura). */
  aoLer?: (runs: readonly RunDaTarefa[]) => void;
  /** Repetir, Parar e Acordar do run que é o trabalho da tarefa (o controlador do NOD-418 faz). */
  acaoDoTrabalho?: (act: "trab-repetir" | "trab-cancelar" | "trab-acordar") => void;
  /** Lê os passos persistidos de um run (o abrir do bloco, a transcrição). */
  carregarPassos?: (raiz: string) => void;
  /** 2026-12-04: abrir uma subtarefa (é uma tarefa do quadro) e começar uma mensagem no composer (o "+ Subtarefa"). */
  abrirTarefa?: (tarefaId: string) => void;
  escreverNoComposer?: (texto: string) => void;
}) {
  /** ADA-4: `pendente` é o comentário que foi e ainda não voltou na lista (ou que não saiu: `falhou`). */
  let estado: { agenteId: string; tarefaId: string; lista: ComentarioDto[]; carga: CargaDosComentarios; atividade?: AtividadeTarefa[]; criadaPor?: string | null; pendente?: Pendente | null; runs?: RunDaTarefa[]; entregas?: AnexoDaTarefa[]; extras?: ExtrasDaTarefaAberta } | null = null;
  /** 2026-11-10: o estado da interface da tarefa aberta (thread aberta, edição, chips…), por tarefa. */
  let ui: Interface = interfaceNova();
  /** O avatar de cada agente, guardado no último desenho (os chips se redesenham sozinhos). */
  let agenteDosChips: AgenteDoQuadro | null = null;
  /** O responsável da tarefa aberta no último desenho (o "Acordar" padrão do novo despertador). */
  let agenteDaTarefa: string | null = null;
  let timerPrevia: ReturnType<typeof setTimeout> | null = null;
  let leituraPrevia = 0;
  let leitura = 0;
  /** O documento do último envio: a releitura que acha o comentário em dúvida tira do campo o texto que voltou para lá. */
  let docDoCampo: Document | null = null;
  /** Revisão 4 do #646: o comentário que falhou com a pessoa já noutra tarefa volta quando ela reabre aquela tarefa. */
  const perdidos = new Map<string, Pendente>();
  const chave = (agenteId: string, tarefaId: string): string => `${agenteId}:${tarefaId}`;

  async function reler(): Promise<void> {
    const a = o.api();
    const e = estado;
    if (!a?.comentariosDaTarefa || !e) return;
    const n = ++leitura;
    // Revisão 1 do #646: a leitura que começou depois do POST aceito já traz o comentário: ela tira o pendente (e não o
    // `mandar` depois do await, que trocava o estado e descartava a releitura do frame que corria junto).
    const jaFoi = e.pendente?.enviado === true;
    try {
      const r = await a.comentariosDaTarefa(e.agenteId, e.tarefaId);
      if (n !== leitura || estado !== e) return;
      const p = e.pendente;
      const chegou = !!p && ((!p.falhou && (jaFoi || chegouNaLista(p, r.comentarios))) || (p.falhou && p.duvida === true && chegouNaLista(p, r.comentarios)));
      const extras: ExtrasDaTarefaAberta = Object.fromEntries(CHAVES_DOS_EXTRAS.flatMap((k) => (r[k] !== undefined ? [[k, r[k]]] : [])));
      estado = { ...e, lista: r.comentarios, carga: "ok", atividade: r.atividade ?? [], criadaPor: r.criadaPor ?? null, runs: r.runs ?? [], entregas: r.entregas ?? [], extras, ...(chegou ? { pendente: null } : {}) };
      // Revisão 9 do #646 (M2): o comentário em dúvida chegou: o texto que voltou ao campo sai (um Enter o gravaria de novo).
      if (chegou && p.falhou && p.noCampo) {
        const campo = docDoCampo?.getElementById(`qd-com-${e.tarefaId}`) as HTMLTextAreaElement | null | undefined;
        if (campo && campo.value.trim() === p.texto) campo.value = "";
      }
    } catch {
      if (n !== leitura || estado !== e) return;
      // Revisão 2 do #646: o servidor já aceitou: a releitura que falha não deixa o comentário preso em "enviando" (o que
      // travava os seguintes).
      estado = { ...e, carga: "erro", ...(jaFoi ? { pendente: null } : {}) };
    }
    if (estado?.runs) o.aoLer?.(estado.runs);
    // ADA-7 (revisão 3): os mesmos comentários não regravam a tarefa aberta.
    if (JSON.stringify(estado) !== JSON.stringify(e)) o.redesenhar();
  }

  /**
   * Revisão 8 do #646 (A1): o comentário que não saiu, com a pessoa ainda na tarefa, volta (na lista, "Não saiu") quando
   * ela a reabre. O campo é recriado vazio: o pendente guardado não conta como "no campo".
   */
  function guardarFalho(): void {
    const e = estado;
    if (e?.pendente?.falhou) perdidos.set(chave(e.agenteId, e.tarefaId), { ...e.pendente, noCampo: false });
  }

  const api = {
    /** Com a API sem comentários (os testes antigos), a tarefa aberta fica como era. */
    ligados: () => !!o.api()?.comentariosDaTarefa,
    abrir(agenteId: string, tarefaId: string): void {
      if (estado?.agenteId === agenteId && estado.tarefaId === tarefaId) { void reler(); return; }
      guardarFalho();
      const perdido = perdidos.get(chave(agenteId, tarefaId)) ?? null;
      perdidos.delete(chave(agenteId, tarefaId));
      estado = { agenteId, tarefaId, lista: [], carga: "carregando", pendente: perdido };
      ui = interfaceNova();
      void reler();
    },
    fechar(): void { guardarFalho(); estado = null; leitura++; ui = interfaceNova(); if (timerPrevia) clearTimeout(timerPrevia); timerPrevia = null; },
    /** 2026-11-10: o estado local da lateral e do topo da tarefa aberta (vale com ou sem a API dos comentários). */
    lateral(tarefaId: string, agora: number = Date.now()): { moverAberto: boolean; seletor: SeletorAberto | null; menu: { aberto: boolean; status: boolean }; notas: { status?: string; agente?: string }; vivo: boolean } {
      const vale = (n?: { texto: string; em: number }): string | undefined => (n && agora - n.em < NOTA_MS ? n.texto : undefined);
      const notas: { status?: string; agente?: string } = {};
      const st = vale(ui.notas.status);
      const ag = vale(ui.notas.agente);
      if (st) notas.status = st;
      if (ag) notas.agente = ag;
      const vivo = (estado?.tarefaId === tarefaId ? estado.runs ?? [] : []).some((r) => r.estado === "fila" || r.estado === "rodando");
      return { moverAberto: ui.moverAberto, seletor: ui.seletor, menu: { ...ui.menu }, notas, vivo };
    },
    /**
     * P5 do Paper (07/12): abre (ou fecha, se já era ele) o seletor de uma propriedade; fecha os outros menus. `ordem` = as
     * labels na ordem de quando abriu (as marcadas primeiro). true = ficou aberto.
     */
    alternarSeletor(qual: SeletorDaTarefa, ordem: readonly string[] | null = null): boolean {
      const abrir = ui.seletor?.qual !== qual;
      ui.menu = { aberto: false, status: false };
      ui.moverAberto = false;
      ui.seguirAberto = false;
      ui.seletor = abrir ? { qual, busca: "", mes: null, cor: null, ordem } : null;
      ui.destaque = null;
      return abrir;
    },
    /** O que mudou no seletor aberto sem redesenhar (a busca digitada, o mês do calendário, a cor da label nova). */
    mexerNoSeletor(m: { busca?: string; mes?: string; cor?: CorLabel | null }): void {
      if (!ui.seletor) return;
      ui.seletor = { ...ui.seletor, ...m };
    },
    /** O item com o destaque (volta depois de um desenho, como o labels que fica aberto). */
    destacar(id: string | null): void { ui.destaque = id; },
    destaque: (): string | null => ui.destaque,
    /** A nota "vai começar" de um select (vazio tira). Não redesenha: quem chama escreve na região viva. */
    notar(campo: "status" | "agente", texto: string, agora: number = Date.now()): void {
      if (texto) ui.notas[campo] = { texto, em: agora };
      else delete ui.notas[campo];
    },
    /**
     * 2026-11-10: o "Citar" de um trecho: abre o campo de resposta da thread (ou o do fim, `raiz` null) com a citação no
     * começo, o cursor no fim. O que já estava escrito no campo fica depois dela.
     */
    citar(raiz: string | null, citacao: string, doc: Document): void {
      const e = estado;
      if (!e) return;
      if (raiz) { ui.respondendo = raiz; ui.editando = null; o.redesenhar(); }
      const campo = doc.getElementById(raiz ? `qd-com-${e.tarefaId}-${raiz}` : `qd-com-${e.tarefaId}`) as HTMLTextAreaElement | null;
      if (!campo) return;
      if (!campo.value.startsWith(citacao)) campo.value = `${citacao}${campo.value}`.slice(0, campo.maxLength > 0 ? campo.maxLength : undefined);
      campo.focus();
      campo.setSelectionRange?.(campo.value.length, campo.value.length);
      campo.scrollIntoView?.({ block: "nearest" });
    },
    /** Fecha o ⋯ do topo e o seletor do Quadro (P3). true = algum estava aberto (quem chama redesenha). */
    fecharMenus(): boolean {
      const estava = ui.menu.aberto || ui.moverAberto || ui.seguirAberto || ui.versoesDe !== null || ui.seletor !== null;
      // O popover do despertador não fecha no clique fora (tem o que a pessoa escreveu): só no Cancelar, no × e no Esc.
      ui.menu = { aberto: false, status: false };
      ui.moverAberto = false;
      ui.seguirAberto = false;
      ui.versoesDe = null;
      ui.seletor = null;
      ui.destaque = null;
      return estava;
    },
    /** 2026-11-10: os runs da tarefa (a linha do tempo, o Registro e o chip do topo leem daqui). */
    runs: (tarefaId: string): readonly RunDaTarefa[] => (estado?.tarefaId === tarefaId ? estado.runs ?? [] : []),
    /**
     * 2026-11-10: a tarefa aberta como a issue do Multica: a linha do tempo, o chip do topo, o Registro, as Entregas e o
     * diálogo dos runs. undefined = a API não tem os comentários (a tela fica como era).
     */
    partes(t: TarefaDto, o2: { colunas: Parameters<typeof linhaDoTempo>[0]["colunas"]; agente: AgenteDoQuadro; nomes: readonly string[]; passos: (turno: string, n?: number) => PassoAoVivo | null; trabalho?: string; agora?: number; maquina?: string | null; runsNaLinha?: boolean; /** 2026-11-10: os pedidos de quem participa e o catálogo de labels (a linha do tempo os mostra). */ quadro?: Pick<QuadroDto, "comentarios" | "labels">; /** Rodada 4: as iniciais de quem lê. */ voceIniciais?: string | null; /** 2026-12-04: o comentário novo sai pelo composer (a linha "Vai para" no fim). */ campoNoComposer?: boolean; /** Os bots da pessoa (o "Acordar" do novo despertador). */ bots?: readonly { id: string; nome: string }[] }) {
      if (!o.api()?.comentariosDaTarefa) return undefined;
      const e = estado?.tarefaId === t.id ? estado : null;
      agenteDosChips = o2.agente;
      agenteDaTarefa = t.agenteId ?? o2.bots?.[0]?.id ?? null;
      const agora = o2.agora ?? Date.now();
      const runs = e?.runs ?? [];
      // O lote que criou a tarefa é o mais antigo da Atividade (a lista vem em qualquer ordem: a mais antiga ganha).
      const primeiro = [...(e?.atividade ?? [])].sort((a, b) => a.criadoEm - b.criadoEm)[0];
      const chips = (chave: string): string => {
        const p = ui.previas.get(chave);
        return p ? chipsDoCampo({ chave, previa: p.dto, escolhas: p.escolhas, aberto: p.aberto, agente: o2.agente }) : "";
      };
      const recolhidas = new Set([...["prs", "reg", "ent", "hist", "desp", "acoes", "dupl"]].filter((k) => RECOLHIDAS_DE_INICIO.has(k) !== ui.alternadas.has(k)));
      // 2026-12-04 (T1 do Paper): com o campo vazio, a linha "Vai para" já diz quem recebe (o responsável e se ele está
      // num turno); a prévia do servidor toma o lugar quando a pessoa digita.
      if (o2.campoNoComposer) {
        const atual = ui.previas.get("nova");
        if (!atual || atual.local) {
          // T5 do Paper: a tarefa fechada (Cancelada) não aciona ninguém sozinha: sem "Vai para" até a pessoa digitar.
          const fechada = o2.colunas.find((c) => c.id === t.status)?.grupo === "fechado";
          const resp = t.agenteId && !fechada ? { id: t.agenteId, nome: o2.agente(t.agenteId)?.nome ?? t.agenteNome ?? "o responsável" } : null;
          const dto = previaLocal(resp, runs.some((r) => r.agenteId === t.agenteId && (r.estado === "rodando" || r.estado === "fila")), bloqueiosPendentes(e?.extras?.bloqueios) > 0);
          if (dto) ui.previas.set("nova", { texto: "", dto, escolhas: atual?.escolhas ?? {}, aberto: atual?.aberto ?? null, local: true });
          else ui.previas.delete("nova");
        }
      }
      const extras = e?.extras ?? {};
      // XUM-40: a URL dos arquivos entregues no card (só com a tarefa lida e a API que sabe montá-la).
      const api = o.api();
      const urlEntrega = e && api?.urlEntrega ? (id: string) => api.urlEntrega!(e.agenteId, e.tarefaId, id) : undefined;
      return {
        linha: linhaDoTempo({
          t, colunas: o2.colunas, comentarios: e?.lista ?? [], runs, ...(o2.runsNaLinha ? { runsNaLinha: true } : {}), agente: o2.agente, agora, nomes: o2.nomes, respondendo: ui.respondendo, editando: ui.editando,
          // Tela 18b do Paper: no computador a pergunta tem o cartão em cima; o reply da linha do tempo não abre sozinho.
          abertos: ui.abertos, passos: o2.passos, todosPassos: ui.todosPassos, parando: ui.parando, chips, pendente: e?.pendente ?? null, fechouPergunta: true, criadaPor: e?.criadaPor ?? null, criadaEm: primeiro?.criadoEm ?? null, criadaResumo: primeiro?.resumo ?? null, voceIniciais: o2.voceIniciais ?? null, carga: e?.carga ?? "carregando",
          atividade: e?.atividade ?? [], labels: o2.quadro?.labels ?? [], pedidos: (o2.quadro?.comentarios ?? []).filter((c) => c.tarefaId === t.id), atividadesAbertas: ui.atividadesAbertas,
          ...(urlEntrega ? { urlEntrega } : {}), ...(o2.campoNoComposer ? { campoNoComposer: true, acoesNoPe: acoesRapidasNoPe(extras.acoesRapidas) } : {}), ...(api?.resolverConversa ? { podeResolver: true } : {}),
        }),
        // 2026-12-04 (REA do Multica, T1 do Paper): as subtarefas em etapas, os despertadores, as ações rápidas e o Seguir.
        subtarefas: subtarefasEmEtapas(extras.etapas, o2.agente),
        despertadores: secaoDespertadores(extras.despertadores, !recolhidas.has("desp"), ui.novoDesp && api?.criarDespertador ? popoverNovoDespertador(ui.novoDesp, o2.bots ?? [], o2.colunas.filter((c) => c.id !== "voce")) : ""),
        // P3 do Paper (04/12): com o composer, as ações rápidas vão para a linha "Vai para"; sem ele, a seção da lateral fica.
        acoes: o2.campoNoComposer ? "" : secaoAcoesRapidas(extras.acoesRapidas, !recolhidas.has("acoes")),
        seguir: botaoSeguir(extras.seguir, ui.seguirAberto),
        ...(o2.campoNoComposer && perguntaNoPe(t) ? { perguntaNoPe: true } : {}),
        bloqueios: blocoDeBloqueios(extras.bloqueios, t.agenteId ? o2.agente(t.agenteId)?.nome ?? t.agenteNome : null, o2.agente),
        duplicadaDe: faixaDaDuplicada(extras.duplicadaDe, o2.agente),
        duplicadas: secaoDuplicadas(extras.duplicadas, !recolhidas.has("dupl"), o2.agente),
        ...(extras.mae ? { mae: extras.mae } : {}),
        // O chip único de espera (você, a CI, a hora) e o chip de quem trabalha, com o popover por run.
        topo: chipDosBloqueios(extras.bloqueios) + chipDaEspera(t, runs, agora) + chipTrabalhando(runs, o2.agente, { aberto: ui.chipAberto, parando: ui.parando, agora }),
        // O bloco antigo de Execuções não entra mais no Registro (um lugar só para os runs).
        registro: registroDeExecucao({ runs, agente: o2.agente, agora, motivoFila: t.motivoFila ?? null, comentarios: e?.lista ?? [], aberto: !recolhidas.has("reg"), resumo: resumoDoRegistro(runs) }),
        entregas: entregas({ comentarios: e?.lista ?? [], todas: ui.entregasTodas, aberto: !recolhidas.has("ent"), arquivos: e?.entregas ?? [], ...(urlEntrega ? { url: urlEntrega } : {}), tarefaId: t.id, versoesDe: ui.versoesDe, tocando: ui.tocando }),
        dialogo: dialogoDosRuns({ runs, agente: o2.agente, agora }) + dialogoDaTranscricao(transcricao(t, o2.agente, o2.passos, agora, o2.maquina ?? null)),
        recolhidas,
        // Rodada 4 (tela 18b do Paper): o "Pedida por … pela <bot>" da lateral.
        criadaPor: e?.criadaPor ?? null,
      };
    },
    /**
     * 2026-11-10: os cliques da linha do tempo e da lateral. true = era daqui. `el` é o botão (lê os data-*); `doc` abre o
     * diálogo e copia o link.
     */
    aoClicar(act: string, el: { dataset: Record<string, string | undefined> }, doc: Document): boolean {
      const d = el.dataset;
      if (act === "com-responder") { ui.respondendo = d["raiz"] ?? null; ui.editando = null; o.redesenhar(); doc.getElementById(`qd-com-${estado?.tarefaId ?? ""}-${ui.respondendo ?? ""}`)?.focus(); return true; }
      if (act === "com-responder-fechar") {
        const k = d["raiz"] ?? ui.respondendo; if (k) ui.previas.delete(k); ui.respondendo = null; ui.fechouPergunta = true; o.redesenhar();
        // P4 (04/12): o foco volta ao "Responder a…" do mesmo card.
        if (k) doc.querySelector<HTMLElement>(`.ta-th-resp-idle[data-raiz="${k.replace(/["\\]/g, "\\$&")}"]`)?.focus();
        return true;
      }
      // O chip "Esperando você responder" do cabeçalho leva ao reply da pergunta (aberto de novo, se a pessoa fechou).
      // Tela 18b do Paper: a pergunta é o cartão em cima (o campo dele); sem o cartão, o reply da linha do tempo.
      if (act === "perg-ver") { const alvo = doc.getElementById(`com-${d["id"] ?? ""}`); alvo?.scrollIntoView({ block: "center", behavior: "smooth" }); return true; }
      if (act === "ir-pergunta") {
        // P2b (04/12): com o painel acima do campo, o foco vai à recomendada (ou à primeira opção).
        const presa = doc.querySelector<HTMLElement>(".qd-tarefa .ta-perg-presa");
        if (presa) { presa.querySelector<HTMLElement>(".ta-pp-rec, .ta-pp-op")?.focus(); return true; }
        const cartao = doc.querySelector<HTMLElement>(".qd-tarefa #ta-pergunta");
        if (cartao) {
          cartao.scrollIntoView({ block: "center", behavior: "smooth" });
          cartao.querySelector<HTMLTextAreaElement>("textarea")?.focus({ preventScroll: true });
          return true;
        }
        ui.fechouPergunta = false;
        o.redesenhar();
        const alvo = doc.querySelector<HTMLElement>(".qd-tarefa .ta-th-pergunta");
        alvo?.scrollIntoView({ block: "center", behavior: "smooth" });
        alvo?.querySelector<HTMLTextAreaElement>(".ta-campo-resp textarea")?.focus({ preventScroll: true });
        return true;
      }
      if (act === "com-editar") { ui.editando = d["id"] ?? null; o.redesenhar(); (doc.getElementById(`ta-ed-${ui.editando ?? ""}`) as HTMLTextAreaElement | null)?.focus(); return true; }
      if (act === "com-editar-cancelar") { ui.editando = null; o.redesenhar(); return true; }
      if (act === "com-apagar") {
        const id = d["id"] ?? null;
        // Apagar pede a confirmação no próprio botão (o 2º clique apaga), sem alerta.
        if (!id) return true;
        if (ui.apagando !== id) { ui.apagando = id; const b = doc.querySelector<HTMLElement>(`#com-${CSS.escape(id)} [data-act="com-apagar"]`); if (b) { b.textContent = "Confirmar apagar"; b.classList.add("ta-com-ac-perigo"); } return true; }
        ui.apagando = null;
        void mudarComentario(id, null);
        return true;
      }
      if (act === "com-link") {
        const id = d["id"] ?? "";
        const url = new URL(doc.location.href);
        url.hash = `com-${id}`;
        const b = doc.querySelector<HTMLElement>(`#com-${CSS.escape(id)} [data-act="com-link"]`);
        void copiarTexto(url.toString(), { clipboard: doc.defaultView?.navigator.clipboard, documento: doc as unknown as DocParaCopiar }).then((ok) => {
          if (b) { b.textContent = ok ? "Copiado" : "Não copiou"; setTimeout(() => { b.textContent = "Copiar link"; }, 1500); }
        });
        return true;
      }
      if (act === "run-abrir") { const k = d["turno"] ?? ""; if (ui.abertos.has(k)) ui.abertos.delete(k); else { ui.abertos.add(k); o.carregarPassos?.(k); } o.redesenhar(); return true; }
      if (act === "run-passos-todos") { ui.todosPassos.add(d["turno"] ?? ""); o.redesenhar(); return true; }
      if (act === "chip-runs") { ui.chipAberto = !ui.chipAberto; ui.parando = null; o.redesenhar(); return true; }
      if (act === "run-ir") {
        const k = d["turno"] ?? "";
        ui.chipAberto = false;
        // O run que respondeu está compacto no cabeçalho do comentário: abre o detalhe para ter onde parar.
        if (!doc.getElementById(`run-${k}`)) ui.abertos.add(k);
        o.redesenhar();
        doc.getElementById(`run-${k}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
        return true;
      }
      if (act === "run-parar") {
        const k = d["turno"] ?? "";
        // Parar pede a confirmação no próprio botão (o 2º clique para), como o "Apagar".
        if (ui.parando !== k) { ui.parando = k; o.redesenhar(); return true; }
        ui.parando = null;
        void pararRun(k);
        return true;
      }
      if (act === "run-repetir") { void repetirRun(d["turno"] ?? ""); return true; }
      if (act === "run-acordar") { const r = runDe(d["turno"] ?? ""); if (r?.execucao !== null && r?.execucao !== undefined) o.acaoDoTrabalho?.("trab-acordar"); return true; }
      if (act === "run-ver") {
        ui.transcricao = d["turno"] ?? null;
        ui.busca = "";
        if (ui.transcricao) o.carregarPassos?.(ui.transcricao);
        o.redesenhar();
        doc.getElementById("ta-trans-busca")?.focus();
        return true;
      }
      if (act === "trans-fechar") { ui.transcricao = null; o.redesenhar(); return true; }
      if (act === "com-reenviar") { const c = estado?.lista.find((x) => x.id === d["id"]); if (c) void mudarComentario(c.id, c.texto, true); return true; }
      // P3 do Paper (04/12): o seletor da linha Quadro (abre com a busca focada); o ⋯ do topo e os blocos recolhidos.
      if (act === "quadro-mover") { ui.moverAberto = !ui.moverAberto; ui.seletor = null; ui.menu = { aberto: false, status: false }; o.redesenhar(); doc.querySelector<HTMLElement>(ui.moverAberto ? ".qd-tarefa .ta-mover-in" : "#ta-quadro-bt")?.focus(); return true; }
      if (act === "tmenu") { ui.menu = { aberto: !ui.menu.aberto, status: false }; ui.moverAberto = false; ui.seletor = null; o.redesenhar(); if (ui.menu.aberto) doc.querySelector<HTMLElement>(".qd-tarefa .ta-menu-op")?.focus(); else doc.querySelector<HTMLElement>(".qd-tarefa .ta-menu-bt")?.focus(); return true; }
      if (act === "tmenu-status") { ui.menu = { aberto: true, status: !ui.menu.status }; o.redesenhar(); doc.querySelector<HTMLElement>(`.qd-tarefa ${ui.menu.status ? '.ta-menu-col[aria-checked="true"], .qd-tarefa .ta-menu-col' : '[data-act="tmenu-status"]'}`)?.focus(); return true; }
      if (act === "tmenu-mover") {
        // O "Mover para outro quadro…" do ⋯ abre o seletor da linha Quadro (P3), com a busca focada.
        ui.menu = { aberto: false, status: false }; ui.moverAberto = true; o.redesenhar();
        const busca = doc.querySelector<HTMLElement>(".qd-tarefa .ta-mover-in");
        busca?.scrollIntoView?.({ block: "nearest" });
        busca?.focus({ preventScroll: true });
        return true;
      }
      if (act === "ativ-abrir") { const k = d["bloco"] ?? ""; if (ui.atividadesAbertas.has(k)) ui.atividadesAbertas.delete(k); else ui.atividadesAbertas.add(k); o.redesenhar(); return true; }
      // XUM-85: recolher (ou abrir) as Entregas fecha o player da lateral; reabertas, nada volta a tocar sozinho.
      if (act === "lado-sec") { const k = d["sec"] ?? ""; if (ui.alternadas.has(k)) ui.alternadas.delete(k); else ui.alternadas.add(k); if (k === "ent") ui.tocando = null; o.redesenhar(); return true; }
      if (act === "entregas-todas") { ui.entregasTodas = !ui.entregasTodas; o.redesenhar(); return true; }
      // 2026-12-04 (REA do Multica): o Seguir, as ações rápidas, as subtarefas e os despertadores.
      if (act === "seguir-menu") { ui.seguirAberto = !ui.seguirAberto; o.redesenhar(); if (ui.seguirAberto) doc.querySelector<HTMLElement>('.qd-tarefa .ta-seguir-op[aria-checked="true"], .qd-tarefa .ta-seguir-op')?.focus(); return true; }
      if (act === "seguir-nivel") { ui.seguirAberto = false; void seguir((d["nivel"] || null) as SeguirDto["nivel"]); doc.querySelector<HTMLElement>(".qd-tarefa .ta-seguir")?.focus(); return true; }
      if (act === "acao-rapida") { const a = estado?.extras?.acoesRapidas?.find((x) => x.id === d["id"]); if (a && !api.ocupado()) void mandar(a.pedido, doc); return true; }
      if (act === "abrir-subtarefa") { if (d["id"]) o.abrirTarefa?.(d["id"]); return true; }
      if (act === "nova-subtarefa") { o.escreverNoComposer?.("Crie uma subtarefa: "); return true; }
      // O "+" abre o popover (T3); sem a rota de criar, começa a mensagem ao bot como antes.
      if (act === "novo-despertador") {
        const e = estado;
        if (!o.api()?.criarDespertador || !e) { o.escreverNoComposer?.("Me acorde quando "); return true; }
        ui.novoDesp = ui.novoDesp ? null : formNovoDespertador(agenteDaTarefa ?? "");
        ui.alternadas.delete("desp");
        o.redesenhar();
        doc.querySelector<HTMLElement>('.qd-tarefa [data-form="novo-despertador"] select[name="agente"]')?.focus();
        return true;
      }
      if (act === "despertador-cancelar") { ui.novoDesp = null; o.redesenhar(); doc.querySelector<HTMLElement>('.qd-tarefa [data-act="novo-despertador"]')?.focus(); return true; }
      if (act === "despertador-retomar") { void retomar(d["id"] ?? ""); return true; }
      if (act === "com-resolver" || act === "com-reabrir") {
        const id = d["id"] ?? "";
        // Reabrir deixa a thread aberta na linha do tempo (o bloco "res-" sai dos abertos: ela não é mais barra).
        ui.atividadesAbertas.delete(`res-${id}`);
        void chamar((a, e) => a.resolverConversa?.(e.agenteId, e.tarefaId, id, act === "com-resolver"));
        return true;
      }
      if (act === "novo-bloqueio") { o.escreverNoComposer?.("Esta tarefa depende de "); return true; }
      if (act === "ir-bloqueios") { const b = doc.getElementById("ta-bloqueios"); b?.scrollIntoView({ block: "center", behavior: "smooth" }); b?.querySelector<HTMLElement>(".ta-sub-bt")?.focus({ preventScroll: true }); return true; }
      if (act === "bloqueio-tirar") { void chamar((a, e) => a.tirarBloqueio?.(e.agenteId, e.tarefaId, d["id"] ?? "")); return true; }
      if (act === "nao-duplicada") { void chamar((a, e) => a.naoEDuplicada?.(e.agenteId, e.tarefaId)); return true; }
      // XUM-85: a linha do vídeo nas Entregas abre (e fecha) o player logo abaixo dela; ele já começa tocando.
      // A linha recriada pelo desenho volta a ter o foco no próprio desenho (seletorDaLinhaDoVideo, no quadro).
      if (act === "entrega-tocar") { const k = d["anexoId"] ?? null; ui.tocando = ui.tocando === k ? null : k; o.redesenhar(); return true; }
      if (act === "entrega-versoes") { const k = d["nome"] ?? null; ui.versoesDe = ui.versoesDe === k ? null : k; o.redesenhar(); if (ui.versoesDe) doc.querySelector<HTMLElement>(".qd-tarefa .ta-versoes .ta-ver")?.focus(); return true; }
      if (act === "entrega-copiar") {
        const b = el as unknown as HTMLElement;
        const url = new URL(d["url"] ?? "", doc.location.href).toString();
        void copiarTexto(url, { clipboard: doc.defaultView?.navigator.clipboard, documento: doc as unknown as DocParaCopiar }).then((ok) => { const s = b.querySelector?.("span"); if (s) { s.textContent = ok ? "Copiado" : "Não copiou"; } });
        return true;
      }
      if (act === "runs-abrir") { (doc.getElementById("ta-runs") as HTMLDialogElement | null)?.showModal?.(); return true; }
      if (act === "runs-fechar") { (doc.getElementById("ta-runs") as HTMLDialogElement | null)?.close?.(); return true; }
      if (act === "chip-menu") {
        const p = ui.previas.get(d["chave"] ?? "");
        if (p) { p.aberto = p.aberto === d["agente"] ? null : d["agente"] ?? null; desenharChips(doc, d["chave"] ?? ""); doc.querySelector<HTMLElement>(`[data-chips="${CSS.escape(d["chave"] ?? "")}"] [aria-checked="true"]`)?.focus(); }
        return true;
      }
      if (act === "chip-modo") {
        const p = ui.previas.get(d["chave"] ?? "");
        const modo = d["modo"] as ModoAcionar | undefined;
        if (p && d["agente"] && modo) { p.escolhas[d["agente"]] = modo; p.aberto = null; desenharChips(doc, d["chave"] ?? ""); }
        return true;
      }
      return false;
    },
    /** 2026-11-10: a prévia dos chips do campo (o servidor faz a conta), 250 ms depois da última tecla. */
    previa(campo: HTMLTextAreaElement): void {
      const a = o.api();
      const e = estado;
      const form = campo.form;
      if (!a?.previaComentario || !e || !form || form.dataset["id"] !== e.tarefaId) return;
      const chave = campo.dataset["chave"] ?? "nova";
      const responder = form.dataset["responder"] ?? null;
      const texto = campo.value;
      const atual = ui.previas.get(chave);
      if (atual && atual.texto === texto && atual.dto && !atual.local) return;
      if (timerPrevia) clearTimeout(timerPrevia);
      const doc = campo.ownerDocument;
      timerPrevia = setTimeout(() => {
        timerPrevia = null;
        const n = ++leituraPrevia;
        void a.previaComentario!(e.agenteId, e.tarefaId, texto, responder).then((dto) => {
          if (n !== leituraPrevia || estado?.tarefaId !== e.tarefaId) return;
          const antes = ui.previas.get(chave);
          // A escolha feita num chip fica enquanto o agente segue na lista.
          const escolhas = Object.fromEntries(Object.entries(antes?.escolhas ?? {}).filter(([id]) => dto.chips.some((c) => c.agenteId === id)));
          ui.previas.set(chave, { texto, dto, escolhas, aberto: antes?.aberto ?? null });
          // O campo esvaziou: volta a prévia da tela (quem recebe agora), que o próximo desenho refaz.
          if (!texto.trim() && chave === "nova") ui.previas.get(chave)!.local = true;
          desenharChips(doc, chave);
        }).catch(() => {});
      }, atual ? ESPERA_DA_PREVIA_MS : 0);
    },
    /** O popover do despertador: guarda o que a pessoa preencheu; trocar o "Quando" redesenha (os campos mudam). */
    campoDoDespertador(el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): void {
      const f = ui.novoDesp;
      if (!f) return;
      const k = el.name as keyof FormDoDespertador;
      if (!(k in f) || k === "erro" || k === "enviando") return;
      (f as Record<string, unknown>)[k] = el.value;
      f.erro = null;
      if (k === "quando" || k === "agente" || k === "vale") o.redesenhar();
    },
    /** O Criar do popover: monta o corpo, manda e relê (o erro do servidor fica no popover). */
    async criarDespertador(): Promise<void> {
      const a = o.api();
      const e = estado;
      const f = ui.novoDesp;
      if (!a?.criarDespertador || !e || !f || f.enviando) return;
      const c = corpoDoDespertador(f);
      if ("erro" in c) { f.erro = c.erro; o.redesenhar(); return; }
      f.enviando = true;
      o.redesenhar();
      try {
        const r = await a.criarDespertador(e.agenteId, e.tarefaId, c.corpo) as { ok?: boolean; detalhe?: string };
        if (r && r.ok === false) { f.enviando = false; f.erro = r.detalhe ?? "Não deu para criar."; o.redesenhar(); return; }
        ui.novoDesp = null;
      } catch { if (ui.novoDesp) { ui.novoDesp.enviando = false; ui.novoDesp.erro = "Não deu para criar. Tente de novo."; } }
      await reler();
      o.redesenhar();
    },
    /** O Esc com o popover aberto o fecha (true = estava aberto). */
    fecharDespertador(): boolean { if (!ui.novoDesp) return false; ui.novoDesp = null; o.redesenhar(); return true; },
    /** O submit da edição de um comentário. */
    salvarEdicao(form: HTMLFormElement, refazer = false): void {
      const id = form.dataset["id"];
      const texto = form.querySelector("textarea")?.value.trim() ?? "";
      if (!id || !texto) return;
      ui.editando = null;
      void mudarComentario(id, texto, refazer);
    },
    /** A busca da transcrição: regrava só a lista (o campo e o foco ficam). */
    buscar(campo: HTMLInputElement, passos: (turno: string, n?: number) => PassoAoVivo | null, agente: AgenteDoQuadro, t: TarefaDto): void {
      ui.busca = campo.value;
      const d = transcricao(t, agente, passos, Date.now(), null);
      const corpo = campo.ownerDocument.getElementById("ta-trans-corpo");
      if (d && corpo) corpo.innerHTML = corpoDaTranscricao(d);
    },
    /** O run está aberto (o bloco ou a transcrição): a lista nova de passos pede redesenho. */
    runAberto: (raiz: string): boolean => ui.abertos.has(raiz) || ui.transcricao === raiz,
    /** ADA-12: a primeira leitura da tarefa aberta ainda não chegou. */
    carregando: (): boolean => !!o.api()?.comentariosDaTarefa && estado?.carga === "carregando",
    reler,
    /** ADA-17: os mesmos dados, sem HTML (a linha do tempo do celular mistura os comentários com os eventos). */
    dados(tarefaId: string): { lista: ComentarioDto[]; carga: CargaDosComentarios; atividade: AtividadeTarefa[]; criadaPor: string | null; pendente: Pendente | null } | undefined {
      if (!o.api()?.comentariosDaTarefa) return undefined;
      const e = estado?.tarefaId === tarefaId ? estado : null;
      return { lista: e?.lista ?? [], carga: e?.carga ?? "carregando", atividade: e?.atividade ?? [], criadaPor: e?.criadaPor ?? null, pendente: e?.pendente ?? null };
    },
    /** ADA-17: um comentário em voo (o 2º envio não sai): a citação da resposta não entra no texto que fica no campo. */
    ocupado: (): boolean => !!estado?.pendente && !estado.pendente.falhou,
    /**
     * Manda o comentário (ADA-4: otimista). O campo esvazia e o comentário entra na lista como "enviando" na hora; com um
     * em voo, o 2º Enter não manda nada. Na falha, o texto volta ao campo (se vazio) e o item vira "Não saiu · Tentar de
     * novo". Devolve o quadro novo (o card do responsável acende) ou null.
     */
    async enviar(form: HTMLFormElement): Promise<{ quadro: QuadroDto | null } | null> {
      const e = estado;
      const campo = form.querySelector<HTMLTextAreaElement>("textarea");
      const texto = campo?.value.trim() ?? "";
      if (!o.api()?.comentarTarefa || !e || !campo || !texto || form.dataset["id"] !== e.tarefaId) return null;
      if (e.pendente && !e.pendente.falhou) return null;
      // Revisão 5 do #646: o comentário que não saiu volta ao campo quando outro toma o lugar dele (não some). Revisão 6:
      // só o que não voltou ao campo na falha; o que voltou é o que a pessoa editou (repor o antigo duplicaria).
      const antigo = e.pendente?.falhou && !e.pendente.noCampo && e.pendente.texto !== texto ? e.pendente : null;
      // Revisão 12 do #646 (M3): o que está em dúvida (o prazo venceu: pode ter sido gravado) só volta ao campo depois que a
      // lista confirma que ele não chegou (senão um Enter o gravaria duas vezes).
      campo.value = antigo && !antigo.duvida ? antigo.texto : "";
      if (antigo?.duvida) void reporSeNaoChegou(antigo, e, form.ownerDocument);
      // 2026-11-10: a thread (o campo de resposta) e a escolha de cada chip vão junto; o campo da thread fecha.
      const responder = form.dataset["responder"] ?? null;
      const chave = responder ?? "nova";
      const acionar = Object.entries(ui.previas.get(chave)?.escolhas ?? {}).map(([agente, modo]) => ({ agente, modo }));
      ui.previas.delete(chave);
      if (responder) ui.respondendo = null;
      return mandar(texto, form.ownerDocument, { paiId: responder, acionar });
    },
    /** O "Tentar de novo" do comentário que não saiu. */
    async tentar(doc: Document): Promise<{ quadro: QuadroDto | null } | null> {
      const p = estado?.pendente;
      if (!p?.falhou || p.duvida) return null;
      const campo = doc.getElementById(`qd-com-${estado?.tarefaId ?? ""}`) as HTMLTextAreaElement | null;
      if (campo && campo.value.trim() === p.texto) campo.value = "";
      return mandar(p.texto, doc, { paiId: p.paiId ?? null, acionar: p.acionar ?? [] });
    },
  };
  return api;

  /** Os chips de um campo, sem redesenhar a tarefa (o campo onde a pessoa digita fica intacto). */
  function desenharChips(doc: Document, chave: string): void {
    const lugar = doc.querySelector<HTMLElement>(`.qd-tarefa [data-chips="${CSS.escape(chave)}"]`);
    const p = ui.previas.get(chave);
    const ag = agenteDosChips;
    if (lugar && p && ag) lugar.innerHTML = chipsDoCampo({ chave, previa: p.dto, escolhas: p.escolhas, aberto: p.aberto, agente: ag });
  }

  /** Editar (texto) ou apagar (null) o próprio comentário; a lista relida mostra o resultado. `refazer`: reaciona. */
  async function mudarComentario(id: string, texto: string | null, refazer = false): Promise<void> {
    const a = o.api();
    const e = estado;
    if (!a || !e) return;
    try {
      if (texto === null) await a.apagarComentario?.(e.agenteId, e.tarefaId, id);
      else if (refazer) await a.editarComentario?.(e.agenteId, e.tarefaId, id, texto, true);
      else await a.editarComentario?.(e.agenteId, e.tarefaId, id, texto);
    } catch { /* a releitura mostra o que valeu */ }
    await reler();
    o.redesenhar();
  }

  function runDe(turno: string): RunDaTarefa | undefined { return estado?.runs?.find((r) => r.turnoId === turno); }

  /** Regra 10: muda o nível de seguir (a releitura mostra o que valeu). */
  async function seguir(nivel: SeguirDto["nivel"]): Promise<void> {
    const a = o.api();
    const e = estado;
    if (!e) return;
    if (a?.seguirTarefa) { try { await a.seguirTarefa(e.agenteId, e.tarefaId, nivel); } catch { /* a releitura mostra o que valeu */ } await reler(); }
    o.redesenhar();
  }

  /** Uma ação simples da tarefa (tirar bloqueio, não é duplicada): chama e relê. Sem a rota, nada. */
  async function chamar(f: (a: ApiDosComentarios, e: NonNullable<typeof estado>) => Promise<unknown> | undefined): Promise<void> {
    const a = o.api();
    const e = estado;
    if (!a || !e) return;
    try { await f(a, e); } catch { /* a releitura mostra o que valeu */ }
    await reler();
  }

  async function retomar(id: string): Promise<void> {
    const a = o.api();
    const e = estado;
    if (!e || !id || !a?.retomarDespertador) return;
    try { await a.retomarDespertador(e.agenteId, e.tarefaId, id); } catch { /* a releitura mostra o que valeu */ }
    await reler();
  }

  /** Parar: o run que é o trabalho da tarefa cancela pelo trabalho (NOD-418); o de comentário, o turno dele. */
  async function pararRun(turno: string): Promise<void> {
    const r = runDe(turno);
    if (!r) return;
    if (r.execucao !== null) { o.acaoDoTrabalho?.("trab-cancelar"); return; }
    try { await o.api()?.cancelarTurno?.(r.turnoAtual); } catch { /* a releitura mostra o que valeu */ }
    await reler();
  }

  /** Repetir: o trabalho da tarefa repete pelo NOD-418; o run de comentário reaciona os mesmos agentes com o texto dele. */
  async function repetirRun(turno: string): Promise<void> {
    const r = runDe(turno);
    if (!r) return;
    if (r.execucao !== null) { o.acaoDoTrabalho?.("trab-repetir"); return; }
    const c = estado?.lista.find((x) => x.id === r.comentarioId);
    if (c) await mudarComentario(c.id, c.texto, true);
  }

  /** Os dados do diálogo "Ver o trabalho" do run aberto nele (null = fechado ou o run sumiu). */
  function transcricao(t: TarefaDto, agente: AgenteDoQuadro, passos: (turno: string, n?: number) => PassoAoVivo | null, agora: number, maquina: string | null): DadosDaTranscricao | null {
    const r = ui.transcricao ? runDe(ui.transcricao) : undefined;
    if (!r) return null;
    const lista = estado?.lista ?? [];
    const resposta = [...casarRuns(lista, [r]).keys()].map((id) => lista.find((c) => c.id === id)?.texto ?? null)[0] ?? r.ultimaFrase;
    return { run: r, nome: agente(r.agenteId)?.nome ?? r.agenteNome ?? "o agente", passos: passos(r.turnoId, r.nPassos ?? 0), resposta, branch: t.branch ?? null, maquina: r.maquina ?? maquina, busca: ui.busca, agora };
  }

  async function reporSeNaoChegou(p: Pendente, e: NonNullable<typeof estado>, doc: Document): Promise<void> {
    const a = o.api();
    if (!a?.comentariosDaTarefa) return;
    try {
      const r = await comPrazo(a.comentariosDaTarefa(e.agenteId, e.tarefaId), o.prazoMs ?? PRAZO_DO_ENVIO_MS);
      if (estado?.tarefaId !== e.tarefaId || estado.agenteId !== e.agenteId || chegouNaLista(p, r.comentarios)) return;
    } catch { /* sem a lista, o texto volta: perder o comentário é pior que a pessoa ver o que pode ter saído */ }
    // O redesenho recria o campo: vale o que está na tela, se a pessoa não começou outro.
    const campo = doc.getElementById(`qd-com-${e.tarefaId}`) as HTMLTextAreaElement | null;
    if (campo && !campo.value.trim()) campo.value = p.texto;
  }

  async function mandar(texto: string, doc: Document, extra: { paiId: string | null; acionar: { agente: string; modo: ModoAcionar }[] } = { paiId: null, acionar: [] }): Promise<{ quadro: QuadroDto | null } | null> {
    const a = o.api();
    const e0 = estado;
    if (!a?.comentarTarefa || !e0) return null;
    docDoCampo = doc;
    const e = { ...e0, pendente: { texto, falhou: false, antes: e0.lista.map((c) => c.id), paiId: extra.paiId, acionar: extra.acionar } };
    estado = e;
    o.redesenhar();
    try {
      const r = await comPrazo(extra.paiId || extra.acionar.length ? a.comentarTarefa(e.agenteId, e.tarefaId, texto, { responderA: extra.paiId, acionar: extra.acionar }) : a.comentarTarefa(e.agenteId, e.tarefaId, texto), o.prazoMs ?? PRAZO_DO_ENVIO_MS);
      if (estado?.tarefaId !== e.tarefaId || estado.agenteId !== e.agenteId) return r;
      // O comentário fica "enviando" até uma releitura que começou depois daqui trazê-lo (não pisca fora da lista).
      if (estado.pendente?.texto === texto) estado = { ...estado, pendente: { ...e.pendente, enviado: true } };
      await reler();
      return r;
    } catch (erro) {
      const duvida = erro instanceof Error && erro.message === "envio_sem_resposta";
      const perdeu = (): null => { perdidos.set(chave(e.agenteId, e.tarefaId), { ...e.pendente, falhou: true, duvida }); return null; };
      if (estado?.tarefaId !== e.tarefaId || estado.agenteId !== e.agenteId) return perdeu();
      // Revisão 3 do #646: o prazo venceu, mas o servidor pode ter gravado (o comentário não tem chave de idempotência):
      // a lista relida decide antes de oferecer "Tentar de novo", que gravaria duas vezes.
      if (erro instanceof Error && erro.message === "envio_sem_resposta" && a.comentariosDaTarefa) {
        try {
          const lida = await a.comentariosDaTarefa(e.agenteId, e.tarefaId);
          if (estado?.tarefaId !== e.tarefaId || estado.agenteId !== e.agenteId) return perdeu();
          if (chegouNaLista(e.pendente, lida.comentarios)) {
            leitura++;
            estado = { ...estado, lista: lida.comentarios, carga: "ok", atividade: lida.atividade ?? [], criadaPor: lida.criadaPor ?? null, entregas: lida.entregas ?? estado.entregas ?? [], pendente: null };
            o.redesenhar();
            return null;
          }
        } catch { /* sem a lista, vale o "Não saiu" */ }
        if (estado?.tarefaId !== e.tarefaId || estado.agenteId !== e.agenteId) return perdeu();
      }
      estado = { ...estado, pendente: { ...e.pendente, falhou: true, duvida } };
      o.redesenhar();
      // O redesenho recria o campo: o texto volta ao que está na tela, se ela não começou outro.
      const campo = doc.getElementById(`qd-com-${e.tarefaId}`) as HTMLTextAreaElement | null;
      if (campo && !campo.value.trim()) { campo.value = texto; if (estado?.pendente) estado = { ...estado, pendente: { ...estado.pendente, noCampo: true } }; }
      return null;
    }
  }
}

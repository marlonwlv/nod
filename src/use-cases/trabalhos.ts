import { randomUUID } from "node:crypto";
import type { IaComConta } from "../contracts/contas-ia.ts";
import type { EsperaDaConta } from "../contracts/cota.ts";
import type { Decisao } from "../contracts/decisao.ts";
import type { RuntimeEvent } from "../contracts/evento.ts";
import type { Mensagem } from "../contracts/mensagem.ts";
import { USO_DO_MAC_PADRAO } from "../contracts/raio-x.ts";
import type { LeituraDeMaquinaDto, MaquinaDoTrabalho } from "../contracts/maquina.ts";
import type { LeituraMemoria, NivelPressao, ServicoDasMaquinas, Trabalho, TrabalhoDetalheDto, TrabalhoDto, TrabalhosDto } from "../contracts/trabalho.ts";
import type { Turno } from "../contracts/turno.ts";
import type { TarefaNoTrabalho } from "../contracts/tarefa.ts";
import type { PedidoNaFilaDaCota, RelogioNoBot } from "../contracts/cota.ts";
import { cotaParaTela, cotaSegura, esperaDaCotaNaTela, situacaoDaCotaDoTrabalho } from "../domain/cota-da-ia.ts";
import { ehIaComConta } from "../domain/contas-da-pessoa.ts";
import { pedidoEmUmaLinha } from "../domain/delegacao.ts";
import { iasNoLimite } from "../domain/inteligencia.ts";
import { lerCotaDosBots } from "./cota-dos-bots.ts";
import { ErroDeDominio } from "../domain/erro.ts";
import { harnessFixado } from "../domain/harness.ts";
import { esperaDaConta, iaDaEntrada } from "../domain/espera-da-cota.ts";
import { destaVezNa, esperaDoProvedor, relogioDoBot, voltaDaCota } from "../domain/espera-do-provedor.ts";
import { acabaLogo, DISCO_ALERTA_MB, DISCO_CRITICO_MB, esperaDoMac, esperaNaMaquina, nivelDoDisco, piorNivel, portaoDoMac, seguravelPeloMac, type PortaoDoMac } from "../domain/memoria-mac.ts";
import { pastaDoBot } from "../domain/nativas.ts";
import { nomeDaMaquina, semContatoDesde as semContatoDaMaquina } from "../domain/presenca-da-maquina.ts";
import { ehFrente, pedidoDoDono, tituloDoLote } from "../domain/frente.ts";
import { atividadeDaTarefa, atividadeNoObjetivo, divergenciaDaAtividade } from "../domain/atividade-da-tarefa.ts";
import { estadoDoTrabalho, linhaCurta, linhaDaFala, nomeDoTrabalho, pastaDoTrabalho, textoTrabalhoAberto, tituloOuNada, trabalhoAberto, trabalhoFinal } from "../domain/trabalho.ts";
import type { ExtrasTrabalho, NovoTrabalho } from "../repositories/trabalhos.repo.ts";
import { autoriaAgente, autoriaPessoa, evento } from "./autoria-evento.ts";
import { colegaComCota } from "./cota-do-colega.ts";
import { donosDosBots, resolverDePresenca } from "./estado-do-dono.ts";
import { fecharLoteSePronto } from "./fechar-lote.ts";
import { resumoSeFaltar } from "./resumo-sem-chamada.ts";
import { tarefasDasDecisoesFechadas } from "./tarefa-casa.ts";
import { eventoTarefaMudou, resolverPeloTrabalho, sincronizarTarefaDoTrabalho } from "./tarefas.ts";
import type { CasoDeUso, Deps } from "./tipos.ts";
import { situacaoDasFalasNaFrente } from "../domain/fala-na-frente.ts";
import { log } from "../obs/log.ts";

/**
 * Trabalhos (definido em 2026-10-07, ADR-083, épico #188): criar, manter o estado e montar o que a tela recebe. O
 * estado nunca é transição solta: quem mexe num turno ou numa decisão de um trabalho chama `sincronizarTrabalho`, que
 * relê os fatos e decide por `estadoDoTrabalho` (src/domain/trabalho.ts).
 */

type DepsTrabalho = Pick<Deps, "repos" | "escopo" | "agora">;

/**
 * O frame `trabalho.mudou` sai pelo outbox: só ids e estado (KindEvento `trabalho_mudou`). revisto em 2026-10-12 (ADR-099,
 * I10): também a forma e o lote; o estado do dono do bot entra no frame na hora de publicar (despachar-outbox.ts).
 */
export function eventoTrabalhoMudou(deps: DepsTrabalho, t: Pick<Trabalho, "id" | "agenteId" | "conversaId" | "estado" | "origem"> & Partial<Pick<Trabalho, "forma" | "loteId">>): RuntimeEvent {
  return evento(deps.escopo, {
    kind: "trabalho_mudou",
    autoria: autoriaAgente({ agenteId: t.agenteId, contaDeExecucao: deps.escopo.pessoaId, executor: "catcher", decididoPor: "regra:trabalhos" }),
    agora: deps.agora(),
    conversaId: t.conversaId,
    dados: { trabalhoId: t.id, agenteId: t.agenteId, conversaId: t.conversaId, estado: t.estado, origem: t.origem, forma: t.forma ?? "task", loteId: t.loteId ?? null },
  });
}

/**
 * Cria o trabalho. A pasta é `~/nod/<bot>/<slug>` (ADR-065), salvo quando quem chama já decidiu outra. revisto em
 * 2026-10-08 (revisão do épico, S13): toda origem ganha a sua — rotina e rede também. `pasta: null` = a pasta do bot.
 */
export async function criarTrabalho(deps: DepsTrabalho, n: Omit<NovoTrabalho, "titulo"> & { titulo: string }): Promise<{ trabalho: Trabalho; events: RuntimeEvent[] }> {
  // revisto em 2026-12-02 (nomes das tarefas): o nome passa pela regra curta (`nomeDoTrabalho`), não só pela primeira linha.
  const titulo = nomeDoTrabalho(n.titulo);
  const id = n.id ?? randomUUID();
  let pasta = n.pasta;
  if (pasta === undefined) {
    const agente = await deps.repos.agentes.buscar(n.agenteId);
    pasta = agente ? pastaDoTrabalho(pastaDoBot(agente.nome), titulo, id) : null;
  }
  const trabalho = await deps.repos.trabalhos.criar({ ...n, id, titulo, pasta });
  if (!trabalho) throw new ErroDeDominio("estado_invalido", { cause: "trabalho não criado" });
  return { trabalho, events: [eventoTrabalhoMudou(deps, trabalho)] };
}

/**
 * Relê os fatos do trabalho e grava o estado novo, se mudou (com trava de linha: duas sincronizações seguidas não se
 * atropelam). Devolve o evento `trabalho_mudou` só na mudança. Sem trabalho, nada.
 * definido em 2026-10-15 (NOD-256, F1.3): `reabrir` só no caminho da pessoa (mensagem na task, Retomar); sem ele a task
 * `parada` fica onde está (`mudarEstado` recusa) — a resposta de um colega ou a sincronização atrasada não a reabrem.
 */
export async function sincronizarTrabalho(deps: DepsTrabalho, trabalhoId: string | null | undefined, opcoes: { reabrir?: true; guardaResumo?: true } = {}): Promise<RuntimeEvent[]> {
  if (!trabalhoId) return [];
  const atual = await deps.repos.trabalhos.buscarTravado(trabalhoId);
  if (!atual) return [];
  const fatos = await deps.repos.trabalhos.fatos(trabalhoId);
  if (!fatos) return [];
  const novo = estadoDoTrabalho({ ...fatos, estadoAtual: atual.estado, iniciado: atual.iniciadoEm !== null });
  // ADR-192 (etapa 0, shadow read): a atividade derivada é calculada ao lado do estado legado e só a divergência vai ao
  // log; nada muda na tela nem no banco. A etapa 5 só vira a leitura com sete dias sem divergência conhecida.
  const divergencia = divergenciaDaAtividade(novo, atividadeDaTarefa(fatos));
  if (divergencia) log("aviso", "atividade_sombra_divergente", { trabalho_id: trabalhoId, origem: atual.origem, forma: atual.forma, estado: divergencia.estado, atividade: divergencia.atividade ?? "nenhuma" });
  if (novo === atual.estado) return [];
  // `terminado`/`falhou` reabrem pelos fatos como antes (turno novo, decisão aberta, resposta de colega);
  // `parado` é da pessoa e só ela o reabre (`reabrir`).
  const reabre = opcoes.reabrir === true || atual.estado !== "parado";
  const mudou = await deps.repos.trabalhos.mudarEstado(trabalhoId, novo, deps.agora(), reabre ? { reabrir: true } : {});
  if (!mudou) return [];
  // NOD-282 (G7): a frente que já tinha voltado ao dono foi reaberta — o resumo de antes fica guardado, e a volta a final
  // dela ganha o resumo novo (o retorno complementar compara os dois).
  // NOD-376: `guardaResumo` (a pessoa conversando na frente acabada) guarda a cópia sem zerar o atual: a conversa que só
  // conversa não troca o resumo (devolver_resumo a ignora) e nada volta; a que vira trabalho devolve o novo, e o complementar sai.
  if (ehFrente(mudou) && mudou.loteId && trabalhoFinal(atual.estado) && !trabalhoFinal(novo) && (await deps.repos.frentes.buscarLote(mudou.loteId))?.devolvidoEm != null) {
    await deps.repos.frentes.arquivarResumo(mudou.id, opcoes.guardaResumo ? { manterAtual: true } : {});
  }
  // ADR-099 (I2): a frente que acabou sem devolver_resumo ganha o resumo montado pelo servidor.
  await resumoSeFaltar(deps, mudou, fatos.perguntaVencida ? { perguntaVencida: true, ...(fatos.vencidaTipo ? { vencidaTipo: fatos.vencidaTipo } : {}) } : {});
  // ADR-192 (etapa 2): a Tarefa ligada, se houver, acompanha — começou → iniciar; terminou → entregue (nunca resolvida).
  const daTarefa = await sincronizarTarefaDoTrabalho(deps, mudou, novo);
  // ADR-099 (I3): e fecha o lote dela, se era a vez (o trabalho já está travado; o lote trava por último).
  return [eventoTrabalhoMudou(deps, mudou), ...daTarefa, ...(await fecharLoteSePronto(deps, mudou))];
}

/**
 * O evento `pressao_memoria` (#194): o nível que a pessoa vê mudou. Pelo outbox ele vira o frame `memoria.mudou {nivel}`
 * (despachar-outbox.ts); grava também o anterior e o total, só números (DadosEvento é escalar).
 */
export function eventoPressao(deps: DepsTrabalho, mudanca: { nivel: NivelPressao; anterior: NivelPressao | null; processador?: NivelPressao | null; disco?: NivelPressao | null }, leitura: Pick<LeituraMemoria, "totalMb">): RuntimeEvent {
  return evento(deps.escopo, {
    kind: "pressao_memoria",
    autoria: autoriaPessoa(deps.escopo),
    agora: deps.agora(),
    // ADR-085: o processador vai junto (a mudança só dele também vira o frame, e a lista relê o `segurando`).
    // #219: e o nível do pior disco (a mudança dele também vira o frame).
    dados: { nivel: mudanca.nivel, anterior: mudanca.anterior, processador: mudanca.processador ?? null, disco: mudanca.disco ?? null, totalMb: Math.round(leitura.totalMb) },
  });
}

/** O turno pertence a um trabalho? Sincroniza o dele. */
export function sincronizarDoTurno(deps: DepsTrabalho, turno: Pick<Turno, "trabalhoId"> | null | undefined): Promise<RuntimeEvent[]> {
  return sincronizarTrabalho(deps, turno?.trabalhoId ?? null);
}

/**
 * definido em 2026-10-08 (revisão do épico, S2): uma decisão saiu de aberta (decidida, respondida, dispensada, vencida,
 * fechada por regra) — o trabalho do turno dela relê os fatos. Sem isto a task ficava `precisa_de_voce` para sempre, e
 * a que esperava por ela (`depois_de`) nunca começava. É o ponto comum de todos esses caminhos; roda na transação da
 * DONA (mudarEstado exige owner = pessoa) e depois de a retomada, se houver, já estar na fila.
 */
export async function sincronizarDasDecisoes(deps: DepsTrabalho & Partial<Pick<Deps, "services" | "useCases">>, decisoes: readonly Pick<Decisao, "turnoId" | "tarefaId" | "estado" | "desfecho">[]): Promise<RuntimeEvent[]> {
  // ADA-28 (ADR-159): a decisão ligada a uma tarefa e respondida fora do card tira a tarefa de "Precisa de você".
  // Quem chama sem services/useCases (a Sua vez ao dispensar ou reabrir) não responde: nada a espelhar na tarefa.
  const daTarefa = deps.services && deps.useCases ? await tarefasDasDecisoesFechadas(deps as Deps, decisoes) : [];
  const trabalhos = new Set<string>();
  for (const d of decisoes) {
    const turno = d.turnoId ? await deps.repos.turnos.buscar(d.turnoId) : null;
    if (turno?.trabalhoId) trabalhos.add(turno.trabalhoId);
  }
  const events: RuntimeEvent[] = [];
  for (const id of trabalhos) events.push(...(await sincronizarTrabalho(deps, id)));
  return [...daTarefa, ...events];
}

/** A regra que fecha as decisões de uma task parada (revisão do épico, S1). */
export const REGRA_TRABALHO_PARADO = "regra:trabalho_parado" as const;
/** ADR-192 (emenda 5): as regras que fecham as perguntas que sobraram quando a pessoa resolve ou arquiva a Tarefa. */
export const REGRA_TAREFA_RESOLVIDA = "regra:tarefa_resolvida" as const;
export const REGRA_TAREFA_ARQUIVADA = "regra:tarefa_arquivada" as const;

/**
 * definido em 2026-10-08 (revisão do épico, S1): o Parar da task, o "Fazer aqui" e o Parar do chat fecham por regra as
 * decisões ainda abertas dos turnos do trabalho (a proposta de mesmo id, pendente, sai recusada, como em fecharGemeas).
 * Antes a aprovação aberta voltava a task para `precisa_de_voce` e, aprovada depois do Parar, abria uma retomada que a
 * reabria. Na transação da dona (fecharPorRegra exige owner = pessoa).
 */
export async function fecharDecisoesDoTrabalho(deps: DepsTrabalho, trabalhoId: string, regra: `regra:${string}` = REGRA_TRABALHO_PARADO): Promise<RuntimeEvent[]> {
  const agora = deps.agora();
  const events: RuntimeEvent[] = [];
  const autoria = { ...autoriaPessoa(deps.escopo), decidido_por: regra };
  for (const d of await deps.repos.decisoes.abertasDoTrabalho(trabalhoId)) {
    const fechada = await deps.repos.decisoes.fecharPorRegra(d.id, { regra, regraVersao: 1, agora });
    if (!fechada) continue;
    // Ninguém continua esta decisão: sem a marca, o assentamento do turno parado (continuarAprovacoesDoTurno) via uma
    // aprovação 'decidida' sem continuação e abria a retomada que reabria a task (medido no teste da S1).
    await deps.repos.decisoes.reivindicarContinuacao(fechada.id, "turno", agora);
    const proposta = await deps.repos.propostas.buscar(fechada.id);
    if (proposta?.estado === "pendente") await deps.repos.propostas.decidir(proposta.id, "recusada");
    events.push(evento(deps.escopo, { kind: "decisao_decidida", autoria, agora, conversaId: fechada.conversaId, turnoId: fechada.turnoId, dados: { decisao_id: fechada.id, tipo: fechada.tipo, regra, trabalho_id: trabalhoId } }));
  }
  return events;
}

/**
 * A linha centralizada "Abriu a task …" (mensagem `sistema` com payload `trabalho_aberto`) na conversa do trabalho.
 * `turnoId`: o turno que abriu (a conversa coordenadora, ou o turno promovido pela rede); null quando a fixture ou a
 * pessoa abre.
 */
export async function linhaTrabalhoAberto(deps: DepsTrabalho, t: Trabalho, turnoId: string | null): Promise<RuntimeEvent[]> {
  const autoria = autoriaAgente({ agenteId: t.agenteId, contaDeExecucao: deps.escopo.pessoaId, executor: "catcher", decididoPor: "regra:trabalhos" });
  const m = await deps.repos.mensagens.criar({
    conversaId: t.conversaId,
    turnoId,
    autoria,
    kind: "sistema",
    texto: textoTrabalhoAberto(t.titulo, t.origem),
    payload: { kind: "trabalho_aberto", trabalhoId: t.id, titulo: t.titulo, origem: t.origem },
    confianca: "confiavel",
  });
  return m ? [evento(deps.escopo, { kind: "mensagem_criada", autoria, agora: deps.agora(), conversaId: t.conversaId, turnoId, dados: { mensagem_id: m.id, kind: "sistema", trabalho_id: t.id } })] : [];
}

/**
 * O que a web recebe (TrabalhoDto): sem sessão nem tenant, com o nome de quem pediu, a rotina (a primeira linha da
 * instrução), o último passo (a última fala do bot no trabalho, curta) e o turno vivo. `esperandoComputadorDe` vem do
 * serviço do computador (S5), quando há.
 */
export async function trabalhosParaDto(deps: Pick<Deps, "repos" | "services" | "agora">, trabalhos: readonly Trabalho[], alemDisso?: (t: TrabalhoDto, e: ExtrasTrabalho | undefined) => Partial<TrabalhoDto>): Promise<TrabalhoDto[]> {
  const extras = await deps.repos.trabalhos.extras(trabalhos.map((t) => t.id), deps.agora());
  const colegas = new Map<string, TrabalhoDto["esperandoColega"]>();
  for (const [id, e] of extras) if (e.esperandoColega) colegas.set(id, await colegaComCota(deps.repos, e.esperandoColega, deps.agora()));
  const esperasDaCota = await esperasDaCotaDe(deps, trabalhos);
  const tarefas = await tarefasDosTrabalhos(deps, trabalhos);
  return trabalhos.map((t): TrabalhoDto => {
    const { tenantId: _tenant, sessaoCli: _sessao, sessaoHarness: _harness, sessaoExecutor: _executor, ...publico } = t;
    const e = extras.get(t.id);
    const vivo = e?.turnoVivoId ?? null;
    return {
      ...publico,
      pedidoPorNome: e?.pedidoPorNome ?? null,
      rotinaNome: e?.rotinaNome ? linhaCurta(e.rotinaNome) : null,
      // O nome da última ferramenta do turno vivo (o processo sabe) ganha da última fala, que pode ser de minutos atrás.
      // NOD-350: e a contagem dos subagentes que ainda trabalham ganha das duas (o bot pode ter falado e estar esperando).
      ultimoPasso: (vivo ? (deps.services.trabalhosVivos?.resumoSubagentes?.(vivo) ?? deps.services.trabalhosVivos?.ultimaFerramenta(vivo)) : null) ?? (e?.ultimaFala ? linhaDaFala(e.ultimaFala) : null),
      turnoVivoId: vivo,
      // revisto em 2026-10-08 (ADR-085): a memória é a do processo vivo. Sem turno vivo (esperando você, um colega ou a
      // vez na fila) não há processo, e a última leitura gravada fazia "Todos os trabalhos" somar vários GB que o Mac
      // não usava (o topo dizia 606 MB e as linhas, 18 × 200–400 MB).
      memoriaMb: vivo ? t.memoriaMb : null,
      seguravel: t.estado === "na_fila" && seguravelPeloMac(t, deps.agora()),
      deFora: e?.deFora ?? false,
      esperandoColega: colegas.get(t.id) ?? null,
      trabalhouMs: e?.trabalhouMs ?? 0,
      acordaEm: e?.acordaEm ?? null,
      esperandoComando: e?.esperandoComando ?? null,
      acordaMotivo: e?.acordaMotivo ?? null,
      lote: e?.lote ?? null,
      tituloDoLote: e?.lote ? tituloDoLote(e.loteTitulo ?? null, e.lote.frentes, t.titulo) : null,
      esperandoComputadorDe: (e?.turnosAbertos ?? []).map((id) => deps.services.computadores?.esperandoPor?.(id) ?? null).find((x) => x !== null) ?? null,
      // definido em 2026-10-15 (NOD-277): só quando espera a cota — a task sem espera segue sem o campo.
      ...(esperasDaCota.has(t.id) ? { esperaDaConta: esperasDaCota.get(t.id)! } : {}),
      ...(tarefas.has(t.id) ? { tarefa: tarefas.get(t.id)! } : {}),
    };
  }).map((dto) => (alemDisso ? { ...dto, ...alemDisso(dto, extras.get(dto.id)) } : dto));
}

/**
 * ADR-192 (etapa 3, definido em 2026-11-22): a Tarefa ligada a cada trabalho, com a atividade projetada dos fatos dele
 * (`atividadeDaTarefa`, a mesma função da sombra e da rota /tarefas) — duas consultas para a lista inteira.
 */
async function tarefasDosTrabalhos(deps: Pick<Deps, "repos">, trabalhos: readonly Trabalho[]): Promise<Map<string, TarefaNoTrabalho>> {
  const porTrabalho = await deps.repos.tarefas.deTrabalhos(trabalhos.map((t) => t.id));
  if (porTrabalho.size === 0) return new Map();
  const fatos = await deps.repos.trabalhos.fatosDeVarios([...porTrabalho.keys()]);
  const m = new Map<string, TarefaNoTrabalho>();
  for (const [trabalhoId, t] of porTrabalho) {
    const f = fatos.get(trabalhoId);
    m.set(trabalhoId, { id: t.id, estado: t.estado, atividade: atividadeNoObjetivo(t.estado, f ? atividadeDaTarefa(f) : null), versao: t.versao, entregueEm: t.entregueEm, resolvidaEm: t.resolvidaEm });
  }
  return m;
}

/**
 * definido em 2026-10-15 (NOD-277, pacote A3): as tasks abertas paradas esperando a cota (a retomada da cota marcada) e as
 * contas livres da mesma IA, numa leitura para a lista inteira.
 */
async function esperasDaCotaDe(deps: Pick<Deps, "repos">, trabalhos: readonly Trabalho[]): Promise<Map<string, EsperaDaConta>> {
  const abertos = trabalhos.filter((t) => trabalhoAberto(t.estado)).map((t) => t.id);
  const retomadas = await deps.repos.esperasDaCota.doTrabalhos(abertos);
  if (retomadas.size === 0) return new Map();
  const ias = new Set<IaComConta>();
  for (const r of retomadas.values()) {
    const ia = r.conta?.ia ?? iaDaEntrada(r.entrada)?.ia ?? null;
    if (ia && ehIaComConta(ia)) ias.add(ia);
  }
  const livres = await deps.repos.esperasDaCota.livres([...ias]);
  const saida = new Map<string, EsperaDaConta>();
  for (const [id, r] of retomadas) {
    const espera = esperaDaConta(r, livres);
    if (espera) saida.set(id, espera);
  }
  return saida;
}

/**
 * ADR-085: o portão do topo, que junta as máquinas da pessoa (a pior leitura). Sem leitura nos últimos 2 min, aberto.
 * QA do PR 341 (C15): a regra "linux só a vermelha" vale para ele quando TODAS as máquinas com leitura são linux (com
 * uma darwin no meio, a pior pode ser dela, e o topo fica com a regra de sempre). Desligada, nada muda.
 * ADA-16 (ADR-163): o card do quadro usa o mesmo portão para dizer que a tarefa espera a máquina, e por quê.
 */
export function portaoDoTopo(deps: Pick<Deps, "escopo"> & { services: Pick<Deps["services"], "trabalhosVivos" | "maquinas"> }, usoDoMac: Parameters<typeof portaoDoMac>[0]): PortaoDoMac {
  const memoria = deps.services.trabalhosVivos?.memoria(deps.escopo.pessoaId) ?? null;
  if (memoria === null) return portaoDoMac("livre", null);
  const servico = deps.services.maquinas;
  const leituras = servico ? servico.leituras(deps.escopo.pessoaId) : [];
  const linux = leituras.length > 0 && leituras.every((l) => servico?.plataforma?.(deps.escopo, l.machineId) === "linux");
  const regra = linux ? { plataforma: "linux" as const, linuxSoVermelha: servico?.fundoLinuxSoVermelha === true } : {};
  const nivelDisco = memoria.discoNivel !== undefined ? memoria.discoNivel : nivelDoDisco(memoria.disco ?? null);
  return portaoDoMac(usoDoMac, { memoria: memoria.nivel, processador: piorNivel(memoria.processador ?? null, memoria.fila ?? null), discoNivel: nivelDisco }, regra);
}

/** definido em 2026-10-07: "Terminados hoje" — o servidor manda as últimas 24 h e a tela corta no dia dela. */
export const JANELA_TERMINADOS_MS = 24 * 60 * 60_000;

/**
 * GET trabalhos(?agenteId=): os abertos e os terminados nas últimas 24 h, do bot ou de todos os bots da pessoa, e a
 * pressão de memória dos Macs dela (null = nenhum Mac mandou leitura nos últimos 2 min).
 */
export const listarTrabalhos: CasoDeUso<{ agenteId?: string }, TrabalhosDto> = async (deps, input) => {
  if (input.agenteId && !(await deps.repos.agentes.buscar(input.agenteId))) throw new ErroDeDominio("nao_encontrado");
  const trabalhos = await deps.repos.trabalhos.listar({ agenteId: input.agenteId, terminadosDesde: deps.agora() - JANELA_TERMINADOS_MS });
  const memoria = deps.services.trabalhosVivos?.memoria(deps.escopo.pessoaId) ?? null;
  const processador = memoria?.processador ?? null;
  // ADR-085: os campos de topo juntam as máquinas da pessoa e mostram a pior (a web de antes lê só eles). Revisto em
  // 2026-10-09 (a tela fala por máquina): cada trabalho e cada máquina vêm com o portão da própria máquina (abaixo).
  // #219 (emenda à ADR-085): o portão inteiro e o motivo; o disco vai com o nível e os limites, que moram só no domínio.
  const disco = memoria?.disco ?? null;
  // Revisão do #224: o nível vem com a histerese (trabalhos-vivos.ts); sem ele (serviço de teste), o nível cru.
  const nivelDisco = memoria?.discoNivel !== undefined ? memoria.discoNivel : nivelDoDisco(disco);
  // ADR-091: o portão olha o pior entre a CPU e a fila; a tela mostra os dois separados.
  const fila = memoria?.fila ?? null;
  const [preferencias, cotaDosBots, agentes] = await Promise.all([deps.repos.preferencias.buscar(), lerCotaDosBots(deps), deps.repos.agentes.listar()]);
  const usoDoMac = memoria === null ? "livre" : preferencias.usoDoMac ?? USO_DO_MAC_PADRAO;
  // definido em 2026-10-12 (ADR-099 §7): a cota da IA, a mesma regra do `reivindicar` (domain/cota-da-ia.ts). A pílula diz
  // quando o fundo volta; a linha da task diz que ela espera a cota.
  // NOD-253 (2026-10-15): a IA com conta da lista segura só quando nenhuma conta dela serve. A tela não sabe a máquina do
  // próximo turno: conta como logada a conta `pronta` em qualquer máquina da pessoa. NOD-302: a mesma leitura do
  // `pedir_a_bot` (lerCotaDosBots).
  const cotaAgora = cotaDosBots.cota;
  const conhecidas = cotaDosBots.conhecidas;
  const botsPorId = new Map(agentes.map((a) => [a.id, a]));
  const servico = deps.services.maquinas;
  // NOD-260 (D3): as IAs prontas nas máquinas vivas decidem o Automático; a IA do turno pendente mais antigo, a fixa.
  const iasProntas = servico?.iasProntas ? servico.iasProntas(deps.escopo.pessoaId) : null;
  const noLimite = iasNoLimite(preferencias.iasNoLimite, deps.agora());
  // XUM-79: os provedores que a pessoa tem para seguir — os prontos nas máquinas vivas, ou (sem a leitura) os que já usou.
  const conectadas = iasProntas && iasProntas.length > 0 ? iasProntas : conhecidas;
  // XUM-79: a pílula do topo só com todas as conectadas segurando (caso 5 do desenho: aí a linha diz só a volta).
  const pilula = cotaParaTela(cotaAgora, conectadas);
  const sessoes = new Map(trabalhos.map((t) => [t.id, t.sessaoHarness ?? null] as const));
  const cotaDoTrabalho = (t: TrabalhoDto, e: ExtrasTrabalho | undefined): Partial<TrabalhoDto> => {
    if (cotaAgora.length === 0 || !trabalhoAberto(t.estado)) return {};
    const bot = botsPorId.get(t.agenteId);
    const doBot = bot ? { harness: bot.harness ?? "auto", modelo: bot.modelo } : null;
    const situacao = situacaoDaCotaDoTrabalho({ pendente: e?.pendente, bot: doBot, cota: cotaAgora, iasProntas, noLimite, conhecidas });
    const espera = esperaDaCotaNaTela(t, situacao);
    // XUM-79 (6): a tarefa do bot fixo que segue noutra IA só desta vez diz qual.
    const destaVez = destaVezNa({ bot: doBot, pendente: e?.pendente, sessaoHarness: sessoes.get(t.id) ?? null, vivo: t.turnoVivoId !== null, cota: cotaAgora });
    if (destaVez) return { destaVezNa: destaVez };
    if (!espera && !t.esperaDaConta) return {};
    // XUM-79: com todas as IAs no limite, a linha diz só quando volta (não há outra IA para seguir).
    if (pilula) {
      const volta = voltaDaCota({ pendente: e?.pendente, bot: doBot, cota: cotaAgora, conectadas });
      return { ...(espera ? { esperaDaCota: true } : {}), ...(volta !== null ? { voltaDaCota: volta } : {}) };
    }
    // XUM-79: a task que espera um provedor fixo diz qual e oferece as saídas (outro provedor livre, o bot no Automático).
    const provedor = esperaDoProvedor({ pendente: e?.pendente, bot: doBot, cota: cotaAgora, conectadas });
    return { ...(espera ? { esperaDaCota: true } : {}), ...(provedor ? { esperaDoProvedor: provedor } : {}) };
  };
  // NOD-302: o pedido de colega sem task que a cota segura não tem linha de task — vai à parte, "na fila (cota)".
  const pedidosNaFila: PedidoNaFilaDaCota[] = [];
  if (cotaAgora.length > 0) {
    for (const t of await deps.repos.turnos.pedidosNaFila({ agenteId: input.agenteId })) {
      const bot = botsPorId.get(t.agenteId);
      const espera = cotaDosBots.doBot({ harness: t.harness, modelo: t.modelo });
      if (!bot || bot.excluidoEm || espera.situacao === "livre" || !cotaSegura("fundo_novo", espera.situacao)) continue;
      const { de, pedido } = pedidoEmUmaLinha(t.entradaTexto);
      pedidosNaFila.push({ turnoId: t.id, agenteId: t.agenteId, de, pedido, ia: espera.ia, situacao: espera.situacao, voltaEm: espera.voltaEm, criadoEm: t.criadoEm });
    }
  }
  const portao = portaoDoTopo(deps, usoDoMac);
  const agora = deps.agora();
  // XUM-79: o relógio no avatar do bot fixo cujo provedor está todo no limite (todos os bots da pessoa, para a barra).
  // Com todas no limite, nenhum: a pílula do topo já diz (caso 5 do desenho).
  const relogios: RelogioNoBot[] = cotaAgora.length === 0 || pilula ? [] : agentes.filter((a) => a.ownerId === deps.escopo.pessoaId && !a.excluidoEm).flatMap((a) => {
    const r = relogioDoBot(a, cotaAgora, conectadas);
    return r ? [{ agenteId: a.id, ...r }] : [];
  });
  const topo = { cota: pilula, pedidosNaFila, relogios, pressao: memoria?.nivel ?? null, memoriaTotalMb: memoria?.totalMb ?? null, processador, cargaProcessador: memoria?.carga ?? null, usoProcessador: memoria?.uso ?? null, fila, segurando: portao.fundo !== null, motivoEspera: portao.fundo, seguraTudoNovo: portao.tudoNovo !== null, disco: disco && nivelDisco ? { ...disco, nivel: nivelDisco, alertaMb: DISCO_ALERTA_MB, criticoMb: DISCO_CRITICO_MB, acabaEmMs: acabaLogo(memoria?.discoAcabaEmMs) } : null, discoSuportado: memoria?.discoSuportado ?? disco !== null };
  // definido em 2026-10-12 (ADR-099, I10): o dono de cada bot (a linha do bot em Trabalhos), calculado aqui no servidor.
  const bots = input.agenteId ? [input.agenteId] : agentes.filter((a) => a.ownerId === deps.escopo.pessoaId && !a.excluidoEm).map((a) => a.id);
  // Sem o serviço das máquinas (serviço de teste antigo): o portão único de antes.
  if (!servico) {
    const donos = [...(await donosDosBots(deps, bots, trabalhos)).values()];
    const dtos = await trabalhosParaDto(deps, trabalhos, (t, e) => {
      const motivo = esperaDoMac(t, portao, agora);
      return { ...(motivo ? { esperaDoMac: motivo } : {}), ...cotaDoTrabalho(t, e) };
    });
    return { data: { trabalhos: dtos, ...topo, donos, ...(deps.leituraNovaDasTarefas ? { leituraNovaDasTarefas: true as const } : {}) } };
  }
  const { maquinas, ondeRoda, ultimoUso, nomes } = await maquinaDosTrabalhos(deps, servico, usoDoMac);
  // NOD-300: a frente presa a máquina sem contato espera no dono, pela mesma regra (e o mesmo último uso) da linha dela.
  const donos = [...(await donosDosBots(deps, bots, trabalhos, servico.conectada ? resolverDePresenca(servico, deps.escopo, ultimoUso, nomes) : undefined)).values()];
  const dtos = await trabalhosParaDto(deps, trabalhos, (t, e) => ({ ...ondeRoda(t, e), ...cotaDoTrabalho(t, e) }));
  return { data: { trabalhos: dtos, ...topo, maquinas, donos, ...(deps.leituraNovaDasTarefas ? { leituraNovaDasTarefas: true as const } : {}) } };
};

/**
 * Onde cada trabalho aberto roda ou vai rodar (`maquina`) e a espera do portão daquela máquina (`esperaDoMac`). A lista e
 * o detalhe da task usam a mesma regra (QA do NOD-314: o detalhe vinha sem `maquina` e o topo da task perdia a espera).
 */
async function maquinaDosTrabalhos(deps: Pick<Deps, "escopo" | "repos" | "agora">, servico: ServicoDasMaquinas, usoDoMac: Parameters<typeof portaoDoMac>[0]) {
  // NOD-260 (G8): o último uso da chave de cada máquina, para "sem contato desde HH:MM" (a regra do chip da conversa).
  // QA do NOD-314 / achado do QA no #427: e o nome que a pessoa deu à chave, para a máquina sem contato (que a ponte já
  // esqueceu) não virar "máquina f448f227".
  const chaves = await deps.repos.maquinaTokens.listar();
  const ultimoUso = servico.conectada ? new Map(chaves.map((c) => [c.id, c.ultimoUsoEm])) : new Map<string, number | null>();
  const nomes = new Map(chaves.map((c) => [c.id, c.nome]));
  const { maquinas, portoes, nomear, semContatoDesde } = maquinasDaPessoa(deps, servico, usoDoMac, ultimoUso, nomes);
  // ADR-121 (NOD-92): a máquina na nuvem que acorda para o trabalho ("Acordando <máquina>…"). Sem a flag, nenhuma linha.
  const acordando = await deps.repos.maquinasNuvem.idsAcordando();
  const agora = deps.agora();
  const ondeRoda = (t: TrabalhoDto, e: ExtrasTrabalho | undefined): Partial<TrabalhoDto> => {
    if (!trabalhoAberto(t.estado)) return {};
    // Onde roda (o turno vivo) ou vai rodar (o alvo do turno na fila, a regra do reivindicar); sem alvo, no modo local,
    // o Mac do servidor (ADR-092); no compartilhado, qualquer uma (null).
    const id = e?.maquinaVivaId ?? e?.maquinaAlvoId ?? servico.macDoServidor;
    const espera = esperaNaMaquina(t, id, portoes, agora, semContatoDesde);
    const maquina = espera?.maquinaId ?? id;
    // G12: a espera pela máquina sem contato não é do portão (memória, disco, processador): a linha a diz pela máquina.
    const motivo = espera && espera.motivo !== "sem_contato" ? espera.motivo : null;
    // QA do NOD-314: a IA fixada do turno na fila, para o "desta vez" do topo seguir a regra da conversa.
    const iaFixada = e?.pendente ? harnessFixado(e.pendente.harness, e.pendente.modelo) : null;
    return { esperaDoMac: motivo, maquina: maquina === null ? null : { ...nomear(maquina), ...(acordando.has(maquina) ? { acordando: true } : {}) }, iaFixada };
  };
  return { maquinas, ondeRoda, ultimoUso, nomes };
}

/**
 * A tela fala por máquina (2026-10-09): cada máquina viva da pessoa com o nome, o portão (pelo "uso do Mac", que vale
 * para todas) e a leitura. Máquina que mandou leitura e já não está conectada fica com o id curto ("máquina 309ec3dd").
 */
function maquinasDaPessoa(deps: Pick<Deps, "escopo">, servico: ServicoDasMaquinas, usoDoMac: Parameters<typeof portaoDoMac>[0], ultimoUso: ReadonlyMap<string, number | null> = new Map(), nomes?: ReadonlyMap<string, string>) {
  // NOD-260 (G8): sem contato = não conectada (contato há 60 s ou mais), desde o último uso da chave. O Mac do servidor
  // fala sempre; sem o serviço saber (`conectada` ausente) ou sem o último uso, null — na dúvida, não acusa.
  // NOD-300: a regra mora em src/domain/presenca-da-maquina.ts, a mesma do estado do dono.
  const semContatoDesde = (id: string): number | null => semContatoDaMaquina(servico, deps.escopo, id, ultimoUso);
  const nomear = (id: string): MaquinaDoTrabalho => ({ ...nomeDaMaquina(servico, deps.escopo, id, nomes), ...(servico.conectada ? { semContatoDesde: semContatoDesde(id) } : {}) });
  const portoes = new Map<string, PortaoDoMac>();
  const maquinas: LeituraDeMaquinaDto[] = servico.leituras(deps.escopo.pessoaId).map((l) => {
    const portao = portaoDoMac(usoDoMac, { memoria: l.nivel, processador: l.portao, discoNivel: l.discoNivel }, { plataforma: servico.plataforma?.(deps.escopo, l.machineId) ?? null, linuxSoVermelha: servico.fundoLinuxSoVermelha === true });
    portoes.set(l.machineId, portao);
    return {
      ...nomear(l.machineId),
      pressao: l.nivel,
      memoriaBotsMb: l.totalMb,
      processador: l.processador,
      usoProcessador: l.uso,
      cargaProcessador: l.carga,
      fila: l.fila,
      // ADR-096 §6: com a estimativa de quando o livre chega ao vermelho, só abaixo de 24 h (null = longe ou não cai).
      disco: l.disco && l.discoNivel ? { ...l.disco, nivel: l.discoNivel, alertaMb: DISCO_ALERTA_MB, criticoMb: DISCO_CRITICO_MB, acabaEmMs: acabaLogo(l.discoAcabaEmMs) } : null,
      discoSuportado: l.discoMedido,
      motivoEspera: portao.fundo,
      seguraTudoNovo: portao.tudoNovo !== null,
    };
  });
  return { maquinas, portoes, nomear, semContatoDesde };
}

/** definido em 2026-11-18 (ADR-187 §6): os últimos passos que a tela da tarefa recebe (a página da rota dos passos do quadro). */
export const PASSOS_DA_TAREFA = 200;

/**
 * XUM-19 (2026-12-02): as falas da tarefa com os anexos, pelo mesmo critério da leitura da conversa (enviar-mensagem.ts):
 * os da pessoa e os das falas de texto do bot (a mídia do `anexar_midia`, ADR-126, e a captura do turno). Sem isso a fala
 * que só levava a mídia chegava à tela da tarefa vazia — um balão em branco no lugar do vídeo.
 */
async function comAnexos(deps: Deps, mensagens: Mensagem[]): Promise<Mensagem[]> {
  const ids = mensagens.filter((m) => m.autoria.autor_tipo === "pessoa" || m.kind === "texto").map((m) => m.id);
  if (!ids.length) return mensagens;
  const anexos = await deps.repos.anexos.daConversa(ids);
  return anexos.size === 0 ? mensagens : mensagens.map((m) => (anexos.has(m.id) ? { ...m, anexos: anexos.get(m.id) } : m));
}

/**
 * GET trabalhos/:id (a tela da task): o trabalho e as mensagens dele — as falas dos turnos dele (inclui as do meio) e
 * as falas da pessoa que abriram um turno dele (`mensagem_origem_id`).
 */
export const detalharTrabalho: CasoDeUso<{ trabalhoId: string }, TrabalhoDetalheDto> = async (deps, input) => {
  const t = await deps.repos.trabalhos.buscar(input.trabalhoId);
  if (!t) throw new ErroDeDominio("nao_encontrado");
  // QA do NOD-314: o detalhe leva a máquina como a lista (a tela da task prefere o detalhe).
  const servico = deps.services.maquinas;
  const usoDoMac = servico ? (deps.services.trabalhosVivos?.memoria(deps.escopo.pessoaId) ? (await deps.repos.preferencias.buscar()).usoDoMac ?? USO_DO_MAC_PADRAO : "livre") : "livre";
  const onde = servico ? (await maquinaDosTrabalhos(deps, servico, usoDoMac)).ondeRoda : undefined;
  const [dto] = await trabalhosParaDto(deps, [t], onde);
  const mensagens = await comAnexos(deps, await deps.repos.mensagens.doTrabalho(t.id));
  const turnos = await deps.repos.turnos.doTrabalho(t.id);
  // NOD-376: o estado de cada fala da pessoa ainda sem resposta ("na fila" → "entregue" → some), do que o servidor sabe.
  const falasNaFila = situacaoDasFalasNaFrente(turnos, mensagens);
  // ADR-187 §6 (definido em 2026-11-18, Paper 4k): a conversa detalhada — os passos gravados dos turnos dela e o pedido
  // que o dono escreveu (o primeiro turno sem fala da pessoa na origem).
  const passos = await deps.repos.turnoPassos.doTrabalho(turnos.map((x) => x.id), PASSOS_DA_TAREFA);
  const primeiro = turnos[0];
  const pedidoDoBot = primeiro && !primeiro.mensagemOrigemId ? pedidoDoDono(primeiro.entradaTexto) : null;
  // QA-201: continuar a tarefa de um bot excluído é recusado; a tela precisa saber para não oferecer o campo.
  const bot = await deps.repos.agentes.buscar(t.agenteId, true);
  const botExcluido = bot?.excluidoEm ? { nome: bot.nome } : undefined;
  return { data: { trabalho: dto!, mensagens, ...(falasNaFila.length ? { falasNaFila } : {}), passos, pedidoDoBot, ...(botExcluido ? { botExcluido } : {}) } };
};

/**
 * #194: a memória do Mac apertou e a task esperava a pessoa dentro do turno — a espera é solta (o turno encerra e o
 * processo fecha), a task fica `fechado_ocioso` e volta do mesmo ponto (--resume) quando a pessoa responder. A conversa
 * ganha uma linha curta. Turno sem trabalho não é fechado (a conversa é a da pessoa).
 */
export async function fecharPorMemoria(deps: DepsTrabalho, turnoId: string): Promise<{ fechou: boolean; events: RuntimeEvent[] }> {
  const turno = await deps.repos.turnos.buscar(turnoId);
  if (!turno?.trabalhoId) return { fechou: false, events: [] };
  const t = await deps.repos.trabalhos.buscarTravado(turno.trabalhoId);
  if (!t || !trabalhoAberto(t.estado)) return { fechou: false, events: [] };
  if (t.estado === "fechado_ocioso") return { fechou: true, events: [] };
  const fechado = await deps.repos.trabalhos.mudarEstado(t.id, "fechado_ocioso", deps.agora());
  if (!fechado) return { fechou: false, events: [] };
  const autoria = autoriaAgente({ agenteId: t.agenteId, contaDeExecucao: deps.escopo.pessoaId, executor: "catcher", decididoPor: "regra:memoria" });
  const linha = await deps.repos.mensagens.criar({ conversaId: t.conversaId, autoria, kind: "sistema", assunto: "memoria.task_fechada", texto: `Fechei a tarefa "${t.titulo}", parada esperando você, para liberar memória. Ela volta do mesmo ponto quando você responder.`, confianca: "confiavel" });
  const events = [eventoTrabalhoMudou(deps, fechado)];
  if (linha) events.push(evento(deps.escopo, { kind: "mensagem_criada", autoria, agora: deps.agora(), conversaId: t.conversaId, dados: { mensagem_id: linha.id, kind: "sistema", trabalho_id: t.id } }));
  return { fechou: true, events };
}

/**
 * Os abertos de um trabalho que o Parar mexe: o trabalho é parado mesmo que o turno ainda esteja acabando, e as decisões
 * abertas dele fecham por regra (S1) — `parado` vence a decisão na derivação, e nenhuma aprovação depois o reabre.
 */
export async function marcarParado(deps: DepsTrabalho, t: Trabalho): Promise<RuntimeEvent[]> {
  if (trabalhoFinal(t.estado)) return [];
  const events = await fecharDecisoesDoTrabalho(deps, t.id);
  // ADR-099 (parte 2): o comando que a task deixou esperando para junto (o motor mata o grupo no próximo puxar).
  await deps.repos.esperas.cancelarRodando({ trabalhoId: t.id }, "parada pela pessoa", deps.agora());
  // XUM-45 (revisão do PR #505): e as vigias de PR dela, na hora (não só na próxima volta do laço). Quem chama com o
  // trabalho já travado encerra antes, na ordem do laço (vigia → turnos → trabalho); aqui sobra nada e nada espera.
  await deps.repos.prsVigiados.encerrarDoTrabalho(t.id, deps.agora());
  const parado = await deps.repos.trabalhos.mudarEstado(t.id, "parado", deps.agora());
  if (parado) {
    await resumoSeFaltar(deps, parado);
    events.push(eventoTrabalhoMudou(deps, parado));
    // ADR-099 (I3): a frente parada pela pessoa conta como encerrada — o lote fecha com o que tiver.
    events.push(...(await fecharLoteSePronto(deps, parado)));
  }
  return events;
}

/**
 * definido em 2026-10-08 (revisão do épico, S20): a ORDEM ÚNICA das travas de um trabalho — as linhas dos turnos abertos
 * dele primeiro (em ordem de criação), depois a do trabalho. É a ordem da renovação e da entrega (turno → recados →
 * trabalho, via sincronizarTrabalho). O Parar e o "Fazer aqui" travavam o trabalho e depois os turnos: 40P01 contra uma
 * entrega em curso, e se a vítima era a entrega a resposta do bot se perdia.
 */
export async function travarTrabalhoComTurnos(deps: Pick<Deps, "repos">, trabalhoId: string): Promise<Trabalho & { turnos: Turno[] }> {
  if (!(await deps.repos.trabalhos.buscar(trabalhoId))) throw new ErroDeDominio("nao_encontrado");
  const turnos = await deps.repos.turnos.travarAbertosDoTrabalho(trabalhoId);
  const t = await deps.repos.trabalhos.buscarTravado(trabalhoId);
  if (!t) throw new ErroDeDominio("nao_encontrado");
  return { ...t, turnos };
}

/**
 * ADR-187 §6 (definido em 2026-11-18): a pessoa renomeia a tarefa na própria aba (POST trabalhos/:id/titulo). O título
 * passa pela mesma regra do nascimento (`tituloOuNada`: primeira linha, 80 caracteres, com letra); sem letra, entrada
 * inválida. Só o nome muda: a pasta e a sessão continuam. O frame `trabalho_mudou` faz a aba, a pílula e a tela Tarefas relerem.
 */
export const renomearTrabalho: CasoDeUso<{ trabalhoId: string; titulo: string }, { trabalho: TrabalhoDto }> = async (deps, input) => {
  const titulo = tituloOuNada(input.titulo);
  if (!titulo) throw new ErroDeDominio("entrada_invalida", { cause: "titulo" });
  const t = await deps.repos.trabalhos.renomear(input.trabalhoId, titulo);
  if (!t) throw new ErroDeDominio("nao_encontrado");
  // ADR-192 (etapa 3): o título é do objetivo; a Tarefa ligada acompanha (o Card do quadro, não).
  const tarefa = await deps.repos.tarefas.doTrabalho(t.id);
  const renomeada = tarefa ? await deps.repos.tarefas.renomear(tarefa.id, t.titulo, deps.agora()) : null;
  const [dto] = await trabalhosParaDto(deps, [t]);
  return { data: { trabalho: dto! }, events: [eventoTrabalhoMudou(deps, t), ...(renomeada ? [eventoTarefaMudou(deps, renomeada, "renomeada", { trabalhoId: t.id })] : [])] };
};

/**
 * Parar uma task só (POST trabalhos/:id/parar): interrompe os pendentes dela, pede a interrupção do que roda (a
 * próxima renovação devolve {ativo:false}) e tenta o SIGTERM pelo interruptor. Não abre parada: a conversa e as outras
 * tasks seguem.
 * ADR-187 §6 + ADR-185 (definido em 2026-11-18): o Parar da tarefa para o trabalho, não o que a pessoa disse. O recado dela
 * que esperava na fila e o que entrou na sessão sem o bot ler ficam guardados (não rodam agora: a tarefa parou) e voltam à
 * fila quando ela continua (`devolverGuardados`). `recadosGuardados` diz quantos.
 */
export const pararTrabalho: CasoDeUso<{ trabalhoId: string }, { trabalho: TrabalhoDto; interrompidos: number; recadosGuardados: number }> = async (deps, input) => {
  // XUM-45 (revisão do PR #505): as vigias de PR antes dos turnos, a ordem do laço (vigia → turnos → trabalho). O laço
  // que já criou uma volta segura a vigia: o Parar espera o commit dele e a volta entra na lista abaixo, interrompida.
  await deps.repos.prsVigiados.encerrarDoTrabalho(input.trabalhoId, deps.agora());
  const t = await travarTrabalhoComTurnos(deps, input.trabalhoId);
  const agora = deps.agora();
  const autoria = autoriaPessoa(deps.escopo);
  const events: RuntimeEvent[] = [];
  const turnos = t.turnos;
  const despachando = new Set(turnos.filter((x) => x.estado === "despachando").map((x) => x.id));
  const naoLidos = (await deps.repos.turnos.absorvidosPorVivos(t.conversaId)).filter((a) => a.absorvidoPor && despachando.has(a.absorvidoPor) && !a.lidoNaSessaoEm).length;
  const recadosNaFila = turnos.filter((x) => x.estado === "pendente" && x.mensagemOrigemId && !x.despachadoEm).length;
  let interrompidos = 0;
  for (const p of turnos.filter((x) => x.estado === "pendente")) {
    if (!(await deps.repos.turnos.interromper(p.id, "parado_pela_pessoa"))) continue;
    interrompidos += 1;
    events.push(evento(deps.escopo, { kind: "turno_interrompido", autoria, agora, conversaId: p.conversaId, turnoId: p.id, dados: { motivo: "parado_pela_pessoa", estava: "pendente", trabalho_id: t.id } }));
  }
  const vivos = turnos.filter((x) => x.estado === "despachando").map((x) => x.id);
  interrompidos += await deps.repos.turnos.pedirInterrupcao(vivos, agora);
  for (const id of vivos) await deps.services.interruptor.interromper(id).catch(() => false);
  const { turnos: _turnos, ...trabalho } = t;
  events.push(...(await marcarParado(deps, trabalho)));
  const atual = (await deps.repos.trabalhos.buscar(t.id)) ?? trabalho;
  const [dto] = await trabalhosParaDto(deps, [atual]);
  return { data: { trabalho: dto!, interrompidos, recadosGuardados: naoLidos + recadosNaFila }, events };
};

/**
 * ADR-187 §6 + ADR-185 (definido em 2026-11-18): a pessoa continua a tarefa parada (o "Continuar de onde parou" ou
 * qualquer fala nela). O que ela tinha dito e a tarefa não leu antes do Parar volta à fila, na ordem em que chegou, antes
 * da fala nova: a absorvida e não lida por um turno parado e o recado que nunca rodou. Só da tarefa `parado`.
 */
export async function devolverGuardados(deps: DepsTrabalho, t: Pick<Trabalho, "id" | "estado">): Promise<Turno[]> {
  if (t.estado !== "parado") return [];
  const voltam: Turno[] = [];
  for (const parado of (await deps.repos.turnos.doTrabalho(t.id)).filter((x) => x.estado === "interrompido" && x.motivoInterrupcao === "parado_pela_pessoa")) {
    voltam.push(...(await deps.repos.turnos.devolverNaoLidos(parado.id)));
  }
  voltam.push(...(await deps.repos.turnos.devolverRecadosParados(t.id)));
  return voltam.sort((a, b) => a.criadoEm - b.criadoEm);
}

/**
 * ADR-187 §6 (definido em 2026-11-18, Paper 4l): "Encerrar a tarefa" — a pessoa dá por encerrada a tarefa parada (ou que
 * falhou): ela passa a `terminado`, a aba fecha quando a pessoa sai dela, e o que ficou guardado do Parar não volta mais
 * (só a tarefa `parado` devolve). Rodando, na fila ou esperando a pessoa: estado_invalido (pare antes). Já terminada: nada.
 */
export const encerrarTrabalho: CasoDeUso<{ trabalhoId: string }, { trabalho: TrabalhoDto }> = async (deps, input) => {
  const t = await travarTrabalhoComTurnos(deps, input.trabalhoId);
  const { turnos, ...trabalho } = t;
  if (t.estado !== "terminado") {
    if ((t.estado !== "parado" && t.estado !== "falhou") || turnos.some((x) => x.estado === "pendente" || x.estado === "despachando")) {
      throw new ErroDeDominio("estado_invalido", { cause: "só a tarefa parada ou que falhou se encerra" });
    }
  }
  const mudou = t.estado === "terminado" ? null : await deps.repos.trabalhos.mudarEstado(t.id, "terminado", deps.agora());
  // ADR-192 (etapa 2): encerrar é o gesto explícito da pessoa — a Tarefa ligada fica resolvida, com autoria e hora.
  const daTarefa = await resolverPeloTrabalho(deps, t);
  const [dto] = await trabalhosParaDto(deps, [mudou ?? trabalho]);
  return { data: { trabalho: dto! }, events: [...(mudou ? [eventoTrabalhoMudou(deps, mudou)] : []), ...daTarefa] };
};


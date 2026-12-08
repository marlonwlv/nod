import { createHash } from "node:crypto";
import { decisaoEmAberto } from "../domain/revisor.ts";
import type { AcessoPedido, RecusaPedirAcesso, ResultadoPedirAcesso } from "../contracts/acesso.ts";
import type { Conector } from "../contracts/conector.ts";
import type { PayloadPropostaAcesso, Proposta } from "../contracts/conversa.ts";
import type { Decisao } from "../contracts/decisao.ts";
import type { Autoria, RuntimeEvent } from "../contracts/evento.ts";
import type { CasoNod, ContextoFerramenta, SaidaCasoDeUso } from "../contracts/servicos.ts";
import type { ArgsPedirAcesso } from "../contracts/ferramentas-nod.ts";
import { APPS_MARKETPLACE } from "../contracts/marketplace.ts";
import { ErroDeDominio } from "../domain/erro.ts";
import { LIMITE_CONTAS_POR_APP } from "../domain/contas-do-app.ts";
import { SLUG_GITHUB } from "../contracts/github.ts";
import { COMANDO_PAPER_NATIVO } from "../contracts/paper.ts";
import { capacidadesDoNivel } from "../domain/grupos-de-acesso.ts";
import { contaNovaDoMarketplace, normalizarPedidoAcesso } from "../domain/pedido-acesso.ts";
import { acaoArriscadaNoApp } from "../domain/aprovacao-permanente.ts";
import { rotinaDoTurno } from "./apoio-l7.ts";
import { evento } from "./autoria-evento.ts";
import { confirmacaoPeloModo, semCard } from "./confirmar-pelo-modo.ts";
import { decidirAcesso } from "./decidir-acesso.ts";
import { garantirGithubSemConfiguracao } from "./conectar-github.ts";
import { garantirMacSemConfiguracao } from "./conectar-mac.ts";
import { SLUG_MAC } from "../contracts/mac.ts";
import { abrirDecisaoDeAcesso, eventosDoPedido, garantirPedidoDeAcesso } from "./garantir-pedido-de-acesso.ts";
import { autoriaDoAgente } from "./registrar-negacao.ts";
import { alvoDoParaBot } from "./onboarding-contexto.ts";
import type { Deps } from "./tipos.ts";

function aguardandoPessoa(propostaId: string): ResultadoPedirAcesso {
  return { proposta_id: propostaId, estado: "aguardando_pessoa", instrucao: "o acesso ainda NÃO foi concedido: diga que pediu e encerre o turno" };
}

function concedidoPeloModo(propostaId: string): ResultadoPedirAcesso {
  return { proposta_id: propostaId, estado: "concedido", instrucao: "o acesso foi concedido pela aprovação automática: encerre o turno agora; a tarefa retoma sozinha com a ferramenta nova" };
}

/**
 * Proposta + decisão 'acesso' com o MESMO id (definido em 2026-09-24, ADR-044; a ligação de propor()
 * em rotinas-do-agente.ts): o card da conversa e "Sua vez" decidem pelo MESMO botão, num clique.
 * Antes a pessoa confirmava a proposta e só então nascia a decisão de conceder — e a pessoa e o
 * agente entendiam que o primeiro clique já tinha dado o acesso. A frase é do domínio, nunca do modelo.
 * Só o pedido da CONVERSA desde 2026-09-24 (emenda da ADR-044): o de rotina nasce por
 * garantirPedidoDeAcesso, que passa pelo índice único da 0026 — um INSERT daqui com `rotinaId` daria 23505.
 */
export async function abrirPedidoDeAcesso(
  deps: Deps,
  p: { conversaId: string; agenteId: string; turnoId: string | null; payload: PayloadPropostaAcesso; conector: Pick<Conector, "slug" | "nome" | "catalogo">; autoria: Autoria },
): Promise<{ proposta: Proposta; decisao: Decisao; events: RuntimeEvent[] }> {
  const proposta = await deps.repos.propostas.criar({ conversaId: p.conversaId, agenteId: p.agenteId, payload: p.payload });
  if (!proposta) throw new ErroDeDominio("estado_invalido", { cause: "proposta não criada" });
  const decisao = await abrirDecisaoDeAcesso(deps, { proposta, payload: p.payload, conector: p.conector, instrucaoDaRotina: null, turnoId: p.turnoId });
  return { proposta, decisao, events: eventosDoPedido(deps, { proposta, payload: p.payload, decisao, autoria: p.autoria, turnoId: p.turnoId }) };
}

/**
 * O pedido PENDENTE da CONVERSA que este repete, se houver (definido em 2026-09-21): mesmo turno,
 * conector e capacidades — a Cecília chamou pedir_acesso três vezes em 3 s e cada chamada virou um
 * card. Pedido cuja decisão já venceu não conta: devolvê-lo deixaria o agente apontando para um card
 * que saiu da tela. O de ROTINA não passa aqui desde 2026-09-24 (emenda da ADR-044): é um por (agente,
 * app), de qualquer rotina, e quem garante é garantirPedidoDeAcesso, pelo índice único da 0026.
 */
async function pedidoRepetido(deps: Deps, ctx: ContextoFerramenta, pedido: AcessoPedido): Promise<Proposta | null> {
  const mesmas = [...pedido.capacidades].sort().join(",");
  for (const p of await deps.repos.propostas.pendentesDaConversa(ctx.conversaId)) {
    if (p.payload.kind !== "acesso" || p.agenteId !== ctx.agenteId || p.payload.conector !== pedido.conector || p.payload.rotinaId) continue;
    // revisto em 2026-09-25: o nível também — com [] as capacidades são iguais e um pedido de escrita virava o card de leitura.
    const repete = p.payload.turnoId === ctx.turnoId && p.payload.nivel === pedido.nivel && [...new Set(p.payload.capacidades)].sort().join(",") === mesmas;
    if (!repete) continue;
    const decisao = await deps.repos.decisoes.buscar(p.id);
    if (decisao && !decisaoEmAberto(decisao.estado)) continue;
    return p;
  }
  return null;
}

/**
 * Pedido de acesso em português com escopo nomeado (E6.2). A validação é do domínio
 * (normalizarPedidoAcesso); aqui mora a ligação com o turno. App ainda não conectado vira só o card
 * de conexão; app pronto vira proposta + decisão de mesmo id, que a pessoa decide com um clique
 * (decidir-acesso.ts concede). O pedido do turno de rotina carrega a rotina: permitir roda a rotina de novo,
 * recusar a pausa — e, desde 2026-09-24 (emenda da ADR-044), é UM por (agente, app) com o pré-voo
 * (garantirPedidoDeAcesso).
 * revisto em 2026-10-01 (ADR-066, "o bot tem o que você deu; o modo decide"): a rotina pede leitura ou escrita como
 * qualquer turno, e o modo concede como na conversa e no pedido de colega. Antes a rotina só pedia leitura (ou a
 * escrita declarada) e nunca passava pelo modo: era o único lugar em que o total ainda esperava um clique, e cada
 * janela seguinte saía bloqueada até ele.
 */
export const pedirAcesso = async (deps: Deps, input: ContextoFerramenta & ArgsPedirAcesso): Promise<SaidaCasoDeUso<ResultadoPedirAcesso>> => {
  if (input.para_bot !== undefined) return pedirAcessoParaBot(deps, input);
  const ligacao = await rotinaDoTurno(deps.repos, input.turnoId);
  let conector = await deps.repos.conectores.buscarPorSlug(input.conector);
  let entrada = input;
  // ADR-173: o `mac` nasce do mesmo jeito (sem configuração; o catálogo é o contrato).
  if ((input.conector === SLUG_GITHUB || input.conector === SLUG_MAC) && !conector?.habilitado) {
    // definido em 2026-09-24 (ADR-048): com o gh desta máquina logado (ou o App da organização no
    // servidor), o GitHub nasce aqui mesmo e o
    // card já sai com o botão de permitir — nada de card de conexão nem passo de configuração. Sem
    // capacidades nomeadas, o nível decide: leitura = as de leitura, escrita = o catálogo inteiro.
    const r = input.conector === SLUG_MAC ? await garantirMacSemConfiguracao(deps) : await garantirGithubSemConfiguracao(deps, { pelaPessoa: false });
    if (r.ok) {
      conector = r.conector;
      // revisto em 2026-09-25 (ADR-049): o mesmo nível de todo app — escrita sem o grupo apagar.
      if (input.capacidades.length === 0) entrada = { ...input, capacidades: capacidadesDoNivel(r.conector.catalogo, input.nivel) };
    }
  }
  const pedido = normalizarPedidoAcesso({ pedido: entrada, conector, emRotina: false, declaradas: [] });
  await exigirContaNovaPossivel(deps, input.conector, conector);
  const rotina = ligacao?.rotina ?? null;
  const autoria = autoriaDoAgente(deps.escopo, input.agenteId);
  if (rotina) {
    // definido em 2026-09-24 (emenda da ADR-044): o card da rotina é UM por (agente, app) — o pré-voo pode
    // já tê-lo aberto, e o INSERT direto bateria no índice único (23505) no meio da ferramenta.
    const g = await garantirPedidoDeAcesso(deps, {
      agenteId: input.agenteId,
      conversaId: input.conversaId,
      rotinaId: rotina.id,
      instrucaoDaRotina: rotina.instrucao,
      slug: pedido.conector,
      conector,
      conectar: pedido.conectar === true,
      capacidades: pedido.conectar ? null : pedido.capacidades,
      naoPedido: pedido.naoPedido,
      turnoId: input.turnoId,
      autoria,
    });
    // ADR-066: o modo concede também na rotina. A concessão roda a rotina de novo (decidir-acesso.ts), já com a
    // ferramenta; o card de conexão (login do app) continua sendo da pessoa.
    if (conector && g.decisao && (g.decisao.estado === "pendente" || g.decisao.estado === "reaberta")) {
      const arriscadaNaRotina = pedido.capacidades.some((nome) => {
        const cap = conector.catalogo.find((c) => c.nome === nome);
        return cap ? acaoArriscadaNoApp(cap) : true;
      });
      const porRegraNaRotina = await confirmacaoPeloModo(deps, input, { arriscada: arriscadaNaRotina });
      if (porRegraNaRotina) {
        const decidido = await decidirAcesso(deps, { decisaoId: g.decisao.id, recusar: false, executor: input.plano?.executor ?? "catcher", porRegra: porRegraNaRotina });
        return { data: concedidoPeloModo(g.proposta.id), events: [...semCard(g.events), ...(decidido.events ?? [])] };
      }
    }
    return { data: aguardandoPessoa(g.proposta.id), events: g.events };
  }
  // QA-378 (r450): o mesmo pedido repetido no turno (retry depois de timeout, ou chamadas iguais em paralelo) espera a
  // primeira commitar. Sem a trava, em paralelo o pedidoRepetido (que só lê o já commitado) deixava passar outro card, e as
  // concorrentes do automático morriam em deadlock (o bot contava como falha um acesso concedido). Só o CONCEDIDO fica
  // guardado: no automático a 1ª já fecha a decisão, e cada repetição abria e concedia outra; o pendente segue pelo
  // pedidoRepetido, para que um card recusado no meio do turno ainda deixe pedir de novo.
  const chave = chaveDoPedidoNoTurno(pedido);
  const jaFeito = (await deps.repos.nativasIdempotencia.travar(input.turnoId, chave)) as unknown as ResultadoPedirAcesso | null;
  if (jaFeito) return { data: jaFeito, events: [] };
  const responder = async (saida: { data: ResultadoPedirAcesso; events: RuntimeEvent[] }) => {
    if (saida.data.estado === "concedido") await deps.repos.nativasIdempotencia.registrar(input.turnoId, chave, saida.data as unknown as Parameters<Deps["repos"]["nativasIdempotencia"]["registrar"]>[2]);
    return saida;
  };
  const repetido = await pedidoRepetido(deps, entrada, pedido);
  if (repetido) return responder({ data: aguardandoPessoa(repetido.id), events: [] });

  const payload: PayloadPropostaAcesso = {
    kind: "acesso",
    turnoId: input.turnoId,
    ...(pedido.conectar ? { conectar: true as const } : {}),
    conector: pedido.conector,
    capacidades: pedido.capacidades,
    nivel: pedido.nivel,
    naoPedido: pedido.naoPedido,
    ...(pedido.para ? { para: pedido.para } : {}),
  };
  if (pedido.conectar || !conector) {
    // O app ainda não está pronto: só o card de conexão. A concessão vem depois (confirmar-proposta.ts).
    const proposta = await deps.repos.propostas.criar({ conversaId: input.conversaId, agenteId: input.agenteId, payload });
    if (!proposta) throw new ErroDeDominio("estado_invalido", { cause: "proposta não criada" });
    const criada = evento(deps.escopo, { kind: "proposta_criada", autoria, agora: deps.agora(), conversaId: input.conversaId, turnoId: input.turnoId, dados: { proposta_id: proposta.id, kind: "acesso", conector: pedido.conector, capacidades: 0, nivel: pedido.nivel } });
    return responder({ data: aguardandoPessoa(proposta.id), events: [criada] });
  }
  const aberto = await abrirPedidoDeAcesso(deps, { conversaId: input.conversaId, agenteId: input.agenteId, turnoId: input.turnoId, payload, conector, autoria });
  // ADR-059 (emenda de 2026-09-30): no automático e no total o modo concede na hora, pelo mesmo decidirAcesso do
  // botão. O que é "Apagar e desfazer" só sai sozinho na conversa com a pessoa (merge de PR não, ADR-066); conectar
  // um app (login) continua sendo dela, porque o card de conexão nem chega aqui.
  const arriscada = pedido.capacidades.some((nome) => {
    const cap = conector.catalogo.find((c) => c.nome === nome);
    return cap ? acaoArriscadaNoApp(cap) : true;
  });
  const porRegra = await confirmacaoPeloModo(deps, input, { arriscada });
  if (porRegra) {
    // `executor` só serve ao disparo de rotina, e o pedido da rotina sai pelo ramo de cima (garantirPedidoDeAcesso).
    const decidido = await decidirAcesso(deps, { decisaoId: aberto.proposta.id, recusar: false, executor: "catcher", porRegra });
    return responder({ data: concedidoPeloModo(aberto.proposta.id), events: [...semCard(aberto.events), ...(decidido.events ?? [])] });
  }
  return responder({ data: aguardandoPessoa(aberto.proposta.id), events: aberto.events });
};

/**
 * QA-378 (r450): a chave do pedido no turno — app, nível, capacidades (sem ordem), `conectar`, `para` e o que não foi
 * pedido. Outro nível ou outro app no mesmo turno, ou o mesmo pedido em outro turno, seguem virando pedido novo.
 */
export function chaveDoPedidoNoTurno(pedido: AcessoPedido): string {
  const h = createHash("sha256")
    .update(`pedir_acesso:${JSON.stringify([pedido.conector, pedido.nivel, [...new Set(pedido.capacidades)].sort(), pedido.conectar === true, pedido.para ?? null, [...pedido.naoPedido].sort()])}`)
    .digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * `pedir_acesso` com `para_bot` (definido em 2026-10-04, ADR-077): no onboarding por ligação a Nina pede o app PARA o bot
 * novo. O card nasce na conversa do bot novo, com o agente dele e SEM turno (a retomada do acesso é do turno de quem
 * pediu, e quem pediu foi a Nina, noutra conversa: retomar-apos-acesso recusaria). Sem modo automático: o bot acabou de
 * nascer manual, e o login do app é sempre da pessoa.
 */
async function pedirAcessoParaBot(deps: Deps, input: ContextoFerramenta & ArgsPedirAcesso): Promise<SaidaCasoDeUso<ResultadoPedirAcesso>> {
  const alvo = await alvoDoParaBot(deps, input.turnoId, input.para_bot ?? "");
  if (!alvo) throw new ErroDeDominio("entrada_invalida", { cause: "para_bot só vale para o bot novo do onboarding" });
  let conector = await deps.repos.conectores.buscarPorSlug(input.conector);
  let entrada = input;
  // ADR-173: o `mac` nasce do mesmo jeito (sem configuração; o catálogo é o contrato).
  if ((input.conector === SLUG_GITHUB || input.conector === SLUG_MAC) && !conector?.habilitado) {
    const r = input.conector === SLUG_MAC ? await garantirMacSemConfiguracao(deps) : await garantirGithubSemConfiguracao(deps, { pelaPessoa: false });
    if (r.ok) {
      conector = r.conector;
      if (input.capacidades.length === 0) entrada = { ...input, capacidades: capacidadesDoNivel(r.conector.catalogo, input.nivel) };
    }
  }
  const pedido = normalizarPedidoAcesso({ pedido: entrada, conector, emRotina: false, declaradas: [] });
  await exigirContaNovaPossivel(deps, input.conector, conector);
  const autoria = autoriaDoAgente(deps.escopo, input.agenteId);
  const payload: PayloadPropostaAcesso = {
    kind: "acesso",
    ...(pedido.conectar ? { conectar: true as const } : {}),
    conector: pedido.conector,
    capacidades: pedido.capacidades,
    nivel: pedido.nivel,
    naoPedido: pedido.naoPedido,
    para: pedido.para ?? `Usado por ${alvo.nome}`,
  };
  // O mesmo pedido já aberto para o bot (a Nina repetiu): devolve o card que está na tela.
  for (const p of await deps.repos.propostas.pendentesDaConversa(alvo.conversaId)) {
    if (p.payload.kind === "acesso" && p.agenteId === alvo.agenteId && p.payload.conector === pedido.conector && !p.payload.rotinaId) return { data: aguardandoPessoa(p.id), events: [] };
  }
  if (pedido.conectar || !conector) {
    const proposta = await deps.repos.propostas.criar({ conversaId: alvo.conversaId, agenteId: alvo.agenteId, payload });
    if (!proposta) throw new ErroDeDominio("estado_invalido", { cause: "proposta não criada" });
    return { data: aguardandoPessoa(proposta.id), events: [evento(deps.escopo, { kind: "proposta_criada", autoria, agora: deps.agora(), conversaId: alvo.conversaId, dados: { proposta_id: proposta.id, kind: "acesso", conector: pedido.conector, capacidades: 0, nivel: pedido.nivel, para_bot: alvo.agenteId } })] };
  }
  const aberto = await abrirPedidoDeAcesso(deps, { conversaId: alvo.conversaId, agenteId: alvo.agenteId, turnoId: null, payload, conector, autoria });
  return { data: aguardandoPessoa(aberto.proposta.id), events: aberto.events };
}

/**
 * NOD-505: a conta a mais nova (`gmail--pessoal`) só vira card de Conectar se a rota do Marketplace (POST
 * /marketplace/<app>--<nome>/conectar, ADR-196) a aceitaria: a primeira conta do app conectada e abaixo de
 * LIMITE_CONTAS_POR_APP, contadas como a rota conta (as sessões do Composio da pessoa). Sem isto o card nascia com um
 * Conectar que só dava erro. A rota confere de novo (é ela que trava a corrida). null = pode seguir.
 */
async function recusaDaContaNova(deps: Deps, slug: string, conector: Pick<Conector, "slug"> | null): Promise<RecusaPedirAcesso | null> {
  const nova = conector ? null : contaNovaDoMarketplace(slug);
  if (!nova) return null;
  const sessoes = nova.app === "paper"
    ? (await deps.repos.conectores.listar()).filter((c) => c.ownerId === deps.escopo.pessoaId && c.comando === COMANDO_PAPER_NATIVO && !c.removidoEm).map((c) => ({ conta: c.slug === "paper" ? null : c.slug.slice(7) }))
    : await deps.repos.composio.sessoesDoApp(nova.app);
  if (!sessoes.some((s) => !s.conta)) {
    return { estado: "recusado", erro: "conta_a_mais_indisponivel", instrucao: `A primeira conta do ${nova.app} ainda não está conectada: a conta a mais vem depois dela. Peça a primeira com pedir_acesso conector="${nova.app}". Nada foi pedido.` };
  }
  if (sessoes.filter((s) => s.conta !== nova.conta).length + 1 > LIMITE_CONTAS_POR_APP) {
    return { estado: "recusado", erro: "conta_a_mais_indisponivel", instrucao: `O ${nova.app} já chegou ao limite de ${LIMITE_CONTAS_POR_APP} contas. Para outra, a pessoa remove uma em Apps › ${nova.app}. Nada foi pedido.` };
  }
  return null;
}

/** Quem chama pedirAcesso direto (e o para_bot) recebe o ErroDeDominio; o bot recebe a recusa (pedirAcessoDoBot). */
async function exigirContaNovaPossivel(deps: Deps, slug: string, conector: Pick<Conector, "slug"> | null): Promise<void> {
  const recusa = await recusaDaContaNova(deps, slug, conector);
  if (recusa) throw new ErroDeDominio("estado_invalido", { cause: recusa.instrucao });
}

/** Corta um texto vindo do modelo para citar na instrução, sem partir emoji (por code point). */
function citar(texto: string): string {
  const cps = [...texto];
  return cps.length > 60 ? `${cps.slice(0, 60).join("")}…` : texto;
}

/**
 * 2026-11-19 (QA-99): o erro que o próprio bot consegue corrigir volta como resultado, não como 400 genérico. Mesmas
 * regras de normalizarPedidoAcesso (slug fora do registro e do marketplace; nome fora do catálogo do app); o resto
 * (nível sem ferramenta, rotina, para_bot) continua lá. GitHub e Mac nascem dentro de pedirAcesso: não passam aqui.
 */
export function recusaAcionavel(input: Pick<ArgsPedirAcesso, "conector" | "capacidades">, conector: Pick<Conector, "catalogo"> | null): RecusaPedirAcesso | null {
  if (input.conector === SLUG_GITHUB || input.conector === SLUG_MAC) return null;
  if (!conector) {
    // NOD-505: a conta a mais que ainda não existe (gmail--pessoal) segue: recusaDaContaNova confere a primeira e o limite.
    if (APPS_MARKETPLACE.some((app) => app.slug === input.conector) || contaNovaDoMarketplace(input.conector)) return null;
    return { estado: "recusado", erro: "conector_desconhecido", instrucao: `O conector "${citar(input.conector)}" não existe. Use um slug da lista de apps que você pode pedir. Nada foi pedido.` };
  }
  const nomes = new Set(conector.catalogo.map((c) => c.nome));
  const desconhecidas = [...new Set(input.capacidades)].filter((c) => !nomes.has(c));
  if (desconhecidas.length === 0) return null;
  const lista = desconhecidas.slice(0, 5).map((c) => `"${citar(c)}"`).join(", ") + (desconhecidas.length > 5 ? ` e mais ${desconhecidas.length - 5}` : "");
  return { estado: "recusado", erro: "capacidade_desconhecida", instrucao: `Fora do catálogo de ${citar(input.conector)}: ${lista}. Passe capacidades [] para pedir pelo nível (leitura ou escrita) ou os nomes exatos do catálogo. Nada foi pedido.` };
}

/** O pedir_acesso que o bot chama (compor.ts): a recusa acionável antes, o caso de uso de sempre depois. */
export const pedirAcessoDoBot: CasoNod<Deps, "pedir_acesso"> = async (deps, input) => {
  const conector = await deps.repos.conectores.buscarPorSlug(input.conector);
  const recusa = recusaAcionavel(input, conector) ?? (await recusaDaContaNova(deps, input.conector, conector));
  if (recusa) return { data: recusa, events: [] };
  return pedirAcesso(deps, input);
};

import type { AppSlack, CanalSlack, ModoResposta, OndeFala, PessoaSlack, QuemFala } from "../../contracts/slack.ts";
import { ErroDeDominio } from "../../domain/erro.ts";
import { escoposDoApp, escoposQueFaltam } from "../../domain/slack/manifesto.ts";
import { slackDisponivel, type ModoServidor } from "../../domain/slack/onde-roda.ts";
import { avisoDoPerfilSlack } from "../../domain/slack/perfil-do-turno.ts";
import { podePassar, textoDoEstado } from "../../domain/slack/estado-instalacao.ts";
import { cunharTokenSlack } from "../../services/token-slack.ts";
import { agenteVisivel } from "../apoio-l7.ts";
import type { CasoDeUso } from "../tipos.ts";
import { revogarSegredosDoBot } from "./segredos.ts";

/**
 * ADR-200: o que a dona faz com o bot no Slack (tela e chat pelo mesmo executor). O que fala com o Slack (manifesto,
 * OAuth, apagar o app) roda FORA da transação, na rota (src/adapters/http/rotas/slack.ts); aqui fica o que é do banco.
 */

const IDS_SLACK = /^[A-Z0-9]{2,40}$/;
/** O `apps.manifest.create` responde em segundos; `criando` há mais de 2 min é um levar que morreu no meio. */
export const CRIANDO_PRESO_MS = 2 * 60_000;
export const TEXTO_CRIANDO_PRESO = "A criação do app no Slack parou no meio. Tente de novo.";

/** "Levar ao Slack", passo 1: reserva o app (o endereço de eventos já nasce, antes do `apps.manifest.create`). */
export type EntradaReservarApp = { agenteId: string; modo: ModoServidor };
export type SaidaReservarApp = { app: AppSlack; token: string; jaExistia: boolean };

export const reservarAppSlack: CasoDeUso<EntradaReservarApp, SaidaReservarApp> = async (deps, input) => {
  if (!slackDisponivel(input.modo)) throw new ErroDeDominio("slack_so_compartilhado");
  const agente = await agenteVisivel(deps.repos, input.agenteId);
  if (agente.ownerId !== deps.escopo.pessoaId) throw new ErroDeDominio("nao_permitido", { cause: "o bot é de outra pessoa" });
  const vivo = await deps.repos.slack.appVivoDoAgente(agente.id);
  // Um app que ainda vale é devolvido como está (levar de novo é idempotente); o que morreu dá lugar a um novo.
  // `criando` velho é o que sobrou de um levar que caiu no meio (o servidor reiniciou antes do Slack responder): recomeça.
  const criandoPreso = vivo?.estado === "criando" && deps.agora() - vivo.criadoEm > CRIANDO_PRESO_MS;
  if (vivo && !criandoPreso && !podePassar(vivo.estado, "criando")) return { data: { app: vivo, token: "", jaExistia: true } };
  if (vivo) await deps.repos.slack.removerApp(vivo.id, deps.agora());
  // Os segredos do app anterior (removido no Slack, negado, erro) saem antes do novo nascer: o signing secret velho faria
  // a rota de eventos recusar a verificação do endereço do app novo, que chega antes do segredo novo existir.
  await revogarSegredosDoBot(deps, agente.id);
  const id = crypto.randomUUID();
  const c = cunharTokenSlack(deps.escopo, id);
  const app = await deps.repos.slack.criarApp({ id, agenteId: agente.id, prefixo: c.prefixo, hash: c.hash }, deps.agora());
  if (!app) throw new ErroDeDominio("estado_invalido", { cause: "app do slack não criado" });
  return { data: { app, token: c.token, jaExistia: false } };
};

/** Passo 2: o Slack criou o app pelo manifesto. Grava os ids; os segredos já foram para o cofre na mesma tx. */
export const registrarAppCriado: CasoDeUso<{ slackAppId: string; appId: string; clientId: string }, AppSlack> = async (deps, input) => {
  const app = await deps.repos.slack.appVivoPorId(input.slackAppId);
  if (!app || app.estado !== "criando") throw new ErroDeDominio("estado_invalido");
  const r = await deps.repos.slack.mudarApp(app.id, { estado: "aguardando_instalacao", appId: input.appId, clientId: input.clientId, escopos: escoposDoApp() });
  if (!r) throw new ErroDeDominio("estado_invalido");
  return { data: r };
};

/** O Slack recusou criar ou instalar: o app fica em `erro` e a tela oferece tentar de novo. */
export const marcarErroDoApp: CasoDeUso<{ slackAppId: string }, null> = async (deps, input) => {
  const app = await deps.repos.slack.appVivoPorId(input.slackAppId);
  if (app && podePassar(app.estado, "erro")) await deps.repos.slack.mudarApp(app.id, { estado: "erro" });
  return { data: null };
};

/** Passo 3: o retorno do OAuth instalou o app. O xoxb foi ao cofre na mesma tx (a rota chama `guardarBotToken`). */
export type EntradaInstalado = { slackAppId: string; teamId: string; teamNome: string; botUserId: string; instaladoPor: string; escopos: string[] };
export const registrarInstalacao: CasoDeUso<EntradaInstalado, AppSlack> = async (deps, input) => {
  const app = await deps.repos.slack.appVivoPorId(input.slackAppId);
  // ADA-338: reinstalar o app conectado (o "Atualizar no Slack", com os escopos novos) vale, mas só no mesmo workspace.
  const reinstalacao = app?.estado === "conectado" && (!app.teamId || app.teamId === input.teamId);
  if (!app || !(reinstalacao || podePassar(app.estado, "conectado"))) throw new ErroDeDominio("estado_invalido");
  for (const id of [input.teamId, input.botUserId, input.instaladoPor]) if (!IDS_SLACK.test(id)) throw new ErroDeDominio("entrada_invalida");
  const r = await deps.repos.slack.mudarApp(app.id, {
    estado: "conectado", teamId: input.teamId, teamNome: input.teamNome.slice(0, 200), botUserId: input.botUserId, instaladoPor: input.instaladoPor,
    escopos: input.escopos.slice(0, 40), pedidoAdminEm: null,
  });
  if (!r) throw new ErroDeDominio("estado_invalido");
  return { data: r };
};

/** "Pedi ao admin": o workspace exige aprovação; a tela mostra "Pedido enviado em …" e o Reenviar. */
export const marcarPedidoAoAdmin: CasoDeUso<{ agenteId: string }, AppSlack> = async (deps, input) => {
  const app = await deps.repos.slack.appVivoDoAgente(input.agenteId);
  if (!app || !(app.estado === "aguardando_instalacao" || app.estado === "pendente_admin")) throw new ErroDeDominio("estado_invalido");
  const r = await deps.repos.slack.mudarApp(app.id, { estado: "pendente_admin", pedidoAdminEm: deps.agora() });
  if (!r) throw new ErroDeDominio("estado_invalido");
  return { data: r };
};

export const marcarNegadoPeloAdmin: CasoDeUso<{ slackAppId: string }, null> = async (deps, input) => {
  const app = await deps.repos.slack.appVivoPorId(input.slackAppId);
  if (app && podePassar(app.estado, "negado")) await deps.repos.slack.mudarApp(app.id, { estado: "negado" });
  return { data: null };
};

/** O que o painel do bot e o chat mostram (A1/A3, D1, D3). */
export type VistaSlack = {
  disponivel: boolean;
  aviso: string;
  app: AppSlack | null;
  texto: string | null;
  canais: CanalSlack[];
  pessoas: PessoaSlack[];
  conversas: number;
  /** C2: quem pediu para falar e ainda não foi liberado (vazio quando o time inteiro já fala). */
  pedidos: { slackUserId: string; em: number }[];
  /** `criando` há mais de CRIANDO_PRESO_MS: o levar morreu no meio e a tela oferece tentar de novo. */
  criandoPreso: boolean;
  /**
   * ADA-338: o app conectado não tem todos os escopos de agora (o de antes do agente de IA). A tela mostra o convite
   * "Atualizar no Slack"; nada deixa de funcionar enquanto a pessoa não atualiza (DM, menção e thread seguem).
   */
  precisaAtualizar: boolean;
};

export const verSlackDoBot: CasoDeUso<{ agenteId: string; modo: ModoServidor }, VistaSlack> = async (deps, input) => {
  const agente = await agenteVisivel(deps.repos, input.agenteId);
  const app = agente.ownerId === deps.escopo.pessoaId ? await deps.repos.slack.appVivoDoAgente(agente.id) : null;
  const [canais, pessoas, threads] = app ? await Promise.all([deps.repos.slack.canais(app.id), deps.repos.slack.pessoas(app.id), deps.repos.slack.threadsDoApp(app.id)]) : [[], [], []];
  const pedidos = app && app.quemFala !== "time" ? await deps.repos.slack.pedidosDeLiberacao(app.id) : [];
  const pedido = app?.pedidoAdminEm ? new Date(app.pedidoAdminEm).toLocaleDateString("pt-BR", { timeZone: deps.fusoPadrao ?? "America/Sao_Paulo" }) : undefined;
  const criandoPreso = app?.estado === "criando" && deps.agora() - app.criadoEm > CRIANDO_PRESO_MS;
  return {
    data: {
      disponivel: slackDisponivel(input.modo),
      aviso: avisoDoPerfilSlack(agente.nome),
      app,
      texto: criandoPreso ? TEXTO_CRIANDO_PRESO : app ? textoDoEstado(app.estado, agente.nome, pedido) : null,
      canais,
      pessoas,
      conversas: threads.length,
      pedidos,
      criandoPreso,
      precisaAtualizar: app?.estado === "conectado" && escoposQueFaltam(app.escopos).length > 0,
    },
  };
};

/** ADA-338: "Atualizar no Slack": o app conectado da dona, com o que a rota precisa para mexer no manifesto. */
export const appParaAtualizar: CasoDeUso<{ agenteId: string }, AppSlack & { appId: string; clientId: string }> = async (deps, input) => {
  const app = await appDoDono(deps, input.agenteId);
  if (app.estado !== "conectado" || !app.appId || !app.clientId) throw new ErroDeDominio("estado_invalido", { cause: "só o app conectado se atualiza" });
  return { data: { ...app, appId: app.appId, clientId: app.clientId } };
};

/** D1: quem fala e onde. A lista de canais troca inteira; a de pessoas também (as liberadas pelo C2 entram aqui). */
export type EntradaAcessoSlack = {
  agenteId: string;
  quemFala?: QuemFala;
  ondeFala?: OndeFala;
  canais?: CanalSlack[];
  pessoas?: { slackUserId: string; nome: string }[];
};

const QUEM: readonly QuemFala[] = ["time", "escolhidas", "so_eu"];
const ONDE: readonly OndeFala[] = ["workspace", "alguns_canais"];

async function appDoDono(deps: Parameters<CasoDeUso<unknown, unknown>>[0], agenteId: string): Promise<AppSlack> {
  const agente = await agenteVisivel(deps.repos, agenteId);
  if (agente.ownerId !== deps.escopo.pessoaId) throw new ErroDeDominio("nao_permitido");
  const app = await deps.repos.slack.appVivoDoAgente(agente.id);
  if (!app) throw new ErroDeDominio("nao_encontrado", { cause: "o bot não está no Slack" });
  return app;
}

export const mudarAcessoSlack: CasoDeUso<EntradaAcessoSlack, VistaSlackCurta> = async (deps, input) => {
  const app = await appDoDono(deps, input.agenteId);
  if (input.quemFala !== undefined && !QUEM.includes(input.quemFala)) throw new ErroDeDominio("entrada_invalida");
  if (input.ondeFala !== undefined && !ONDE.includes(input.ondeFala)) throw new ErroDeDominio("entrada_invalida");
  for (const c of input.canais ?? []) if (!IDS_SLACK.test(c.canalId) || !c.nome?.trim()) throw new ErroDeDominio("entrada_invalida");
  for (const p of input.pessoas ?? []) if (!IDS_SLACK.test(p.slackUserId) || !p.nome?.trim()) throw new ErroDeDominio("entrada_invalida");
  if (input.quemFala !== undefined || input.ondeFala !== undefined) await deps.repos.slack.mudarApp(app.id, { ...(input.quemFala ? { quemFala: input.quemFala } : {}), ...(input.ondeFala ? { ondeFala: input.ondeFala } : {}) });
  if (input.canais) await deps.repos.slack.definirCanais(app.id, input.canais.map((c) => ({ canalId: c.canalId, nome: c.nome.trim().replace(/^#/, ""), privado: c.privado === true })));
  if (input.pessoas) {
    const atuais = await deps.repos.slack.pessoas(app.id);
    const novas = new Set(input.pessoas.map((p) => p.slackUserId));
    for (const p of atuais) if (!novas.has(p.slackUserId)) await deps.repos.slack.tirarPessoa(app.id, p.slackUserId);
    for (const p of input.pessoas) await deps.repos.slack.liberarPessoa(app.id, { slackUserId: p.slackUserId, nome: p.nome.trim() }, deps.agora());
  }
  return { data: await vistaCurta(deps, app.id) };
};

export type VistaSlackCurta = { app: AppSlack; canais: CanalSlack[]; pessoas: PessoaSlack[] };
async function vistaCurta(deps: Parameters<CasoDeUso<unknown, unknown>>[0], appId: string): Promise<VistaSlackCurta> {
  const app = await deps.repos.slack.appVivoPorId(appId);
  if (!app) throw new ErroDeDominio("nao_encontrado");
  return { app, canais: await deps.repos.slack.canais(appId), pessoas: await deps.repos.slack.pessoas(appId) };
}

export const mudarModoSlack: CasoDeUso<{ agenteId: string; modo: ModoResposta }, VistaSlackCurta> = async (deps, input) => {
  if (input.modo !== "so_mencoes" && input.modo !== "seguir_thread") throw new ErroDeDominio("entrada_invalida");
  const app = await appDoDono(deps, input.agenteId);
  await deps.repos.slack.mudarApp(app.id, { modoResposta: input.modo });
  return { data: await vistaCurta(deps, app.id) };
};

/** C2: "Liberar para o time" (quem fala vira time) ou "Só para Daniel" (a pessoa entra na lista). */
export const liberarNoSlack: CasoDeUso<{ agenteId: string; para: "time" | "pessoa"; slackUserId?: string; nome?: string }, VistaSlackCurta> = async (deps, input) => {
  const app = await appDoDono(deps, input.agenteId);
  if (input.para === "time") await deps.repos.slack.mudarApp(app.id, { quemFala: "time" });
  else {
    if (!input.slackUserId || !IDS_SLACK.test(input.slackUserId)) throw new ErroDeDominio("entrada_invalida");
    await deps.repos.slack.liberarPessoa(app.id, { slackUserId: input.slackUserId, nome: input.nome?.trim() || input.slackUserId }, deps.agora());
  }
  return { data: await vistaCurta(deps, app.id) };
};

/** Remover: marca o app como removido (o histórico das conversas fica). Apagar no Slack e revogar o cofre é da rota. */
export const removerDoSlack: CasoDeUso<{ agenteId: string }, { app: AppSlack }> = async (deps, input) => {
  const app = await appDoDono(deps, input.agenteId);
  await deps.repos.slack.removerApp(app.id, deps.agora());
  return { data: { app } };
};


import type { ModoResposta, OndeFala, QuemFala } from "../../src/contracts/slack.ts";
import { seletorLinha } from "../lib/linha-config.ts";
import { esc } from "../lib/render.ts";
import { slackLigado, TEXTO_SLACK_SO_COMPARTILHADO, type ConfigSlackDto, type TelaSlack, type VistaSlackDto } from "../lib/slack.ts";

/**
 * ADR-200 (ADA-318, Paper "Jornada · Bot no Slack"): a seção "Slack" de Ajustes do bot, só da dona. Pura: lê a
 * configuração e a tela do bot (web/lib/slack.ts) e devolve o HTML; os cliques vão por `data-act` ao main.ts.
 *
 * - flag `canal.slack` desligada: nada;
 * - servidor local (D2): só a frase do que fazer, sem botão;
 * - sem app: o aviso D8 e "Levar ao Slack" (o cartão de 3 passos do token quando falta);
 * - com app: o texto do estado (pronto do servidor) e o que dá para fazer nele; conectado: workspace, quem fala, onde,
 *   quando responde, conversas, os pedidos de liberação (C2) e "Tirar do Slack".
 */

type BotDaSecao = { id: string; nome: string };

export const ROTULO_QUEM: Readonly<Record<QuemFala, string>> = { so_eu: "Só eu", escolhidas: "Pessoas escolhidas", time: "O time todo" };
export const ROTULO_ONDE: Readonly<Record<OndeFala, string>> = { workspace: "Todo o workspace", alguns_canais: "Alguns canais" };
export const ROTULO_MODO: Readonly<Record<ModoResposta, string>> = { so_mencoes: "Só quando mencionado", seguir_thread: "Segue a thread" };

export const LINK_APPS_SLACK = "https://api.slack.com/apps";

const secao = (bot: BotDaSecao, corpo: string): string =>
  `<section class="gv-secao slk" aria-labelledby="slk-t-${esc(bot.id)}"><h3 id="slk-t-${esc(bot.id)}">Slack</h3>${corpo}</section>`;

const dados = (bot: BotDaSecao): string => `data-agente="${esc(bot.id)}"`;

/** Um botão da seção; ocupado, fica desligado com o texto do que está acontecendo. */
function botao(acao: string, rotulo: string, bot: BotDaSecao, o: { classe?: string; ocupado?: string | null; trava?: boolean; extra?: string } = {}): string {
  const ocupado = o.ocupado ?? null;
  const desligado = ocupado !== null || o.trava === true;
  return `<button type="button" class="bt${o.classe ? ` ${o.classe}` : ""}" data-act="${acao}" ${dados(bot)}${o.extra ?? ""}${desligado ? " disabled" : ""}${ocupado ? ' aria-busy="true"' : ""}>${esc(ocupado ?? rotulo)}</button>`;
}

/** O cartão de 3 passos do token de configuração (uma vez por workspace). */
export function cartaoDoToken(t: Pick<TelaSlack, "erroToken" | "ocupado">, bot: BotDaSecao): string {
  const id = esc(bot.id);
  const erro = t.erroToken ? `<p class="slk-erro" id="slk-token-erro-${id}" role="alert">${esc(t.erroToken)}</p>` : "";
  const descrito = t.erroToken ? ` aria-describedby="slk-token-erro-${id}" aria-invalid="true"` : "";
  const guardando = t.ocupado === "token" || t.ocupado === "levar";
  return `<form class="slk-token" data-form="slack-token" ${dados(bot)} aria-labelledby="slk-token-t-${id}">
    <h4 id="slk-token-t-${id}">Falta o token de configuração do Slack</h4>
    <p class="mudo">Uma vez por workspace: com ele o nod cria o app de ${esc(bot.nome)} no Slack.</p>
    <ol class="slk-passos">
      <li>Abra <a href="${LINK_APPS_SLACK}" target="_blank" rel="noopener noreferrer">api.slack.com/apps</a></li>
      <li>Em <b>Your App Configuration Tokens</b>, clique em <b>Generate Token</b> e escolha o workspace</li>
      <li><label for="slk-token-v-${id}">Copie o <b>Refresh Token</b> e cole aqui</label>
        <span class="slk-token-campo"><input id="slk-token-v-${id}" type="password" name="refreshToken" autocomplete="off" spellcheck="false" autocapitalize="off" maxlength="500"${descrito}${guardando ? " disabled" : ""} /><button type="submit" class="bt pri"${guardando ? ' disabled aria-busy="true"' : ""}>${guardando ? "Guardando…" : "Guardar"}</button></span>
        ${erro}</li>
    </ol>
    <p class="slk-acoes"><button type="button" class="bt link" data-act="slack-token-fechar" ${dados(bot)}>Cancelar</button></p>
  </form>`;
}

/** A escolha de canais (Onde › Alguns canais): a lista do workspace com os que já valem marcados. */
export function escolhaDeCanais(t: Pick<TelaSlack, "canais" | "ocupado">, vista: Pick<VistaSlackDto, "canais">, bot: BotDaSecao): string {
  if (!t.canais) return "";
  const legenda = `<legend>Canais em que ${esc(bot.nome)} responde</legend>`;
  const cancelar = botao("slack-canais-cancelar", "Cancelar", bot);
  if (t.canais.erro) return `<fieldset class="slk-escolha">${legenda}<p class="slk-erro" role="alert">Não deu para ler os canais do Slack.</p><p class="slk-acoes">${botao("slack-canais-abrir", "Tentar de novo", bot)}${cancelar}</p></fieldset>`;
  if (t.canais.lista === null) return `<fieldset class="slk-escolha">${legenda}<p class="mudo" role="status">Lendo os canais…</p></fieldset>`;
  if (!t.canais.lista.length) return `<fieldset class="slk-escolha">${legenda}<p class="mudo">Nenhum canal encontrado. Convide ${esc(bot.nome)} num canal do Slack e tente de novo.</p><p class="slk-acoes">${botao("slack-canais-abrir", "Tentar de novo", bot)}${cancelar}</p></fieldset>`;
  const marcados = new Set(vista.canais.map((c) => c.canalId));
  const itens = t.canais.lista.map((c) => `<li><label><input type="checkbox" name="slk-canal" value="${esc(c.id)}" data-nome="${esc(c.nome)}" data-privado="${c.privado}"${marcados.has(c.id) ? " checked" : ""} /> #${esc(c.nome)}${c.privado ? ' <small class="mudo">privado</small>' : ""}</label></li>`).join("");
  return `<fieldset class="slk-escolha">${legenda}<ul class="slk-lista-canais">${itens}</ul><p class="slk-acoes">${botao("slack-canais-salvar", "Salvar canais", bot, { classe: "pri", ocupado: t.ocupado === "canais" ? "Salvando…" : null })}${cancelar}</p></fieldset>`;
}

/** C2: "<nome> quer falar com <bot>", com "Só para <nome>" e "Liberar para o time". */
export function pedidosDeLiberacao(vista: Pick<VistaSlackDto, "pedidos">, t: Pick<TelaSlack, "ocupado">, bot: BotDaSecao): string {
  if (!vista.pedidos.length) return "";
  const trava = t.ocupado !== null;
  const itens = vista.pedidos.map((p) => `<li class="slk-pedido"><p><b>${esc(p.nome)}</b> quer falar com ${esc(bot.nome)}</p><p class="slk-acoes">${botao("slack-liberar", `Só para ${p.nome}`, bot, { trava, extra: ` data-para="pessoa" data-usuario="${esc(p.slackUserId)}" data-nome="${esc(p.nome)}"` })}${botao("slack-liberar", "Liberar para o time", bot, { classe: "pri", trava, extra: ' data-para="time"' })}</p></li>`).join("");
  return `<ul class="slk-pedidos" aria-label="${esc(`Pedidos para falar com ${bot.nome}`)}">${itens}</ul>`;
}

const opcoes = <K extends string>(rotulos: Readonly<Record<K, string>>, atual: K) =>
  (Object.keys(rotulos) as K[]).map((valor) => ({ valor, rotulo: rotulos[valor], selecionado: valor === atual }));

function conectado(vista: VistaSlackDto, t: TelaSlack, bot: BotDaSecao): string {
  const app = vista.app!;
  const linha = (titulo: string, direita: string, detalhe = "") => `<div class="gv-linha slk-linha"><span class="gv-linha-txt">${esc(titulo)}${detalhe ? `<small>${esc(detalhe)}</small>` : ""}</span>${direita}</div>`;
  const quem = seletorLinha({ tipo: "seletor", acao: "slack-quem", rotulo: `Quem fala com ${bot.nome} no Slack`, opcoes: opcoes(ROTULO_QUEM, app.quemFala), dados: { agente: bot.id } });
  const onde = seletorLinha({ tipo: "seletor", acao: "slack-onde", rotulo: `Onde ${bot.nome} responde no Slack`, opcoes: opcoes(ROTULO_ONDE, app.ondeFala), dados: { agente: bot.id } });
  const modo = seletorLinha({ tipo: "seletor", acao: "slack-modo", rotulo: `Quando ${bot.nome} responde no Slack`, opcoes: opcoes(ROTULO_MODO, app.modoResposta), dados: { agente: bot.id } });
  const n = vista.conversas;
  const cartao = `<div class="gv-cartao slk-cartao">
      ${linha("Workspace", `<span class="gv-meta">${esc(app.teamNome ?? "—")}</span>`)}
      ${linha("Quem fala", quem)}
      ${linha("Onde", onde)}
      ${linha("Quando responde", modo)}
      ${linha("Conversas", `<span class="gv-meta">${n} ${n === 1 ? "conversa" : "conversas"}</span>`)}
    </div>`;
  const pessoas = app.quemFala !== "time" && vista.pessoas.length ? `<p class="mudo slk-nota">Também falam com ${esc(bot.nome)}: ${esc(vista.pessoas.map((p) => p.nome).join(", "))}.</p>` : "";
  const canais = app.ondeFala === "alguns_canais"
    ? `<div class="slk-canais"><p class="mudo slk-nota">${vista.canais.length ? `Canais: ${esc(vista.canais.map((c) => `#${c.nome}`).join(", "))}.` : `Nenhum canal escolhido: ${esc(bot.nome)} só responde por mensagem direta.`}</p>${t.canais ? "" : botao("slack-canais-abrir", "Escolher canais", bot, { classe: "link" })}${escolhaDeCanais(t, vista, bot)}</div>`
    : "";
  // ADA-338: o app de antes do agente de IA. É convite: DM, menção e thread seguem iguais até a pessoa atualizar.
  // Sem token de configuração (o Atualizar mexe no manifesto), o cartão de 3 passos abre aqui no lugar do botão; o
  // Guardar retoma o Atualizar.
  const convite = vista.precisaAtualizar
    ? `<div class="slk-convite" role="note"><p><b>Novo:</b> ${esc(bot.nome)} pode aparecer em Agentes do Slack e conversar no painel lateral. Para isso, atualize o app no Slack (o Slack pede para aprovar as permissões novas).</p>${t.pedirToken ? cartaoDoToken(t, bot) : `<p class="slk-acoes">${botao("slack-atualizar", "Atualizar no Slack", bot, { ocupado: t.ocupado === "atualizar" ? "Abrindo o Slack…" : null, trava: t.ocupado !== null && t.ocupado !== "atualizar" })}</p>`}${t.link ? `<p class="mudo slk-nota">A aba do Slack não abriu? <a href="${esc(t.link)}" target="_blank" rel="noopener noreferrer">Abrir o Slack</a></p>` : ""}</div>`
    : "";
  const remover = `<p class="slk-acoes slk-remover">${botao("slack-remover", "Tirar do Slack", bot, { classe: "perigo", ocupado: t.ocupado === "remover" ? "Tirando…" : null })}</p>`;
  return convite + cartao + pessoas + canais + pedidosDeLiberacao(vista, t, bot) + remover;
}

/** O que dá para fazer em cada estado antes de conectar. */
function acoesDoEstado(vista: VistaSlackDto, t: TelaSlack, bot: BotDaSecao): string {
  const levando = t.ocupado === "levar" ? "Abrindo o Slack…" : null;
  const pedindo = t.ocupado === "admin" ? "Pedindo…" : null;
  const trava = t.ocupado !== null;
  switch (vista.app?.estado) {
    case "aguardando_instalacao":
      return `<p class="slk-acoes">${botao("slack-levar", "Instalar no Slack", bot, { classe: "pri", ocupado: levando, trava })}${botao("slack-pedido-admin", "Pedi ao admin", bot, { ocupado: pedindo, trava })}</p>`;
    case "pendente_admin":
      return `<p class="slk-acoes">${botao("slack-pedido-admin", "Reenviar pedido", bot, { ocupado: pedindo, trava })}</p>`;
    case "criando":
      // O levar morreu no meio (o servidor caiu antes do Slack responder): levar de novo recomeça.
      return vista.criandoPreso ? `<p class="slk-acoes">${botao("slack-levar", "Tentar de novo", bot, { classe: "pri", ocupado: levando, trava })}</p>` : "";
    case "erro":
    case "negado":
      return `<p class="slk-acoes">${botao("slack-levar", "Tentar de novo", bot, { classe: "pri", ocupado: levando, trava })}</p>`;
    default:
      return "";
  }
}

export function secaoSlack(c: ConfigSlackDto | null, t: TelaSlack | null, bot: BotDaSecao): string {
  if (!slackLigado(c, t)) return "";
  // D2: no servidor local o Slack não alcança o nod; a frase diz o que fazer, sem botão.
  if (!c!.disponivel || t?.vista?.disponivel === false) return secao(bot, `<p class="mudo slk-local">${esc(TEXTO_SLACK_SO_COMPARTILHADO)}</p>`);
  if (!t?.vista) {
    if (t?.erroLeitura) return secao(bot, `<p class="mudo">Não deu para ler o Slack de ${esc(bot.nome)}. ${botao("slack-reler", "Tentar de novo", bot, { classe: "link" })}</p>`);
    return secao(bot, '<p class="mudo" role="status">Carregando…</p>');
  }
  const vista = t.vista;
  const app = vista.app;
  const erro = t.erro ? `<p class="slk-erro" role="alert">${esc(t.erro)}</p>` : "";
  const aviso = `<p class="mudo slk-aviso">${esc(vista.aviso)}</p>`;
  const token = t.pedirToken ? cartaoDoToken(t, bot) : "";
  // Removido no Slack: começa de novo, como sem app (o servidor troca o app morto por um novo).
  if (!app || app.estado === "removido_no_slack") {
    const estado = app && vista.texto ? `<p class="slk-estado" role="status">${esc(vista.texto)}</p>` : "";
    const levar = t.pedirToken ? "" : `<p class="slk-acoes">${botao("slack-levar", app ? "Levar de novo" : "Levar ao Slack", bot, { classe: "pri", ocupado: t.ocupado === "levar" ? "Levando ao Slack…" : null })}</p>`;
    return secao(bot, estado + aviso + levar + erro + token);
  }
  const estado = `<p class="slk-estado" role="status">${esc(vista.texto ?? "")}</p>`;
  if (app.estado === "conectado") return secao(bot, estado + erro + conectado(vista, t, bot));
  const link = t.link ? `<p class="mudo slk-nota">A aba do Slack não abriu? <a href="${esc(t.link)}" target="_blank" rel="noopener noreferrer">Abrir o Slack</a></p>` : "";
  return secao(bot, estado + aviso + (t.pedirToken ? "" : acoesDoEstado(vista, t, bot)) + link + erro + token);
}

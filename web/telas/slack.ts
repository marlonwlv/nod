import type { ModoResposta, OndeFala, QuemFala } from "../../src/contracts/slack.ts";
import { ICONE } from "../lib/icones.ts";
import { seletorLinha } from "../lib/linha-config.ts";
import { esc } from "../lib/render.ts";
import { slackLigado, TEXTO_SLACK_SO_COMPARTILHADO, type ConfigSlackDto, type TelaSlack, type VistaSlackDto } from "../lib/slack.ts";

/**
 * ADR-200 (ADA-318, Paper "nod x Grok Bot" › "Jornada · Bot no Slack"): o Slack do bot, só da dona. Pura: lê a
 * configuração e a tela do bot (web/lib/slack.ts) e devolve o HTML; os cliques vão por `data-act` ao main.ts.
 *
 * 02/12/2026 (decisão do Marlon, revisão de UI contra o Paper): o Slack saiu de Ajustes e é uma linha da seção "Canais"
 * da Atividade, logo abaixo do Computador (A1/A3). A seção é a casa dos canais do bot: o Teams entra como outra linha do
 * mesmo cartão. A linha resume o estado e abre a janela própria (Opção A): "Levar <bot> ao Slack" antes de conectar (A2)
 * e "<bot> no Slack" depois (D1), com quem fala, onde, quando responde, os pedidos (C2) e "Tirar <bot> do Slack" no pé.
 *
 * - flag `canal.slack` desligada: nada (nem a seção Canais, enquanto o Slack for o único canal);
 * - servidor local (D2): a linha diz o que fazer, sem botão nem janela;
 * - sem app: "Levar ao Slack" abre a janela A2, com o cartão de 3 passos do token quando falta;
 * - com app: a linha diz o estado e a janela mostra o texto do servidor e o que dá para fazer nele.
 */

type BotDaSecao = { id: string; nome: string; titulo?: string; icone?: string };

export const ROTULO_QUEM: Readonly<Record<QuemFala, string>> = { so_eu: "Só eu", escolhidas: "Pessoas escolhidas", time: "O time todo" };
export const ROTULO_ONDE: Readonly<Record<OndeFala, string>> = { workspace: "Todo o workspace", alguns_canais: "Alguns canais" };
export const ROTULO_MODO: Readonly<Record<ModoResposta, string>> = { so_mencoes: "Só quando mencionado", seguir_thread: "Segue a thread" };

export const LINK_APPS_SLACK = "https://api.slack.com/apps";

/** O "#" do Slack na linha e na janela (o mesmo traço dos ícones do painel). */
const ICONE_SLACK = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M6 2.5 4.8 13.5M11.2 2.5 10 13.5M2.8 5.8h11M2.2 10.2h11"/></svg>';

const dados = (bot: BotDaSecao): string => `data-agente="${esc(bot.id)}"`;

/** Um botão da janela; ocupado, fica desligado com o texto do que está acontecendo. `primario`: a pílula escura do DS. */
function botao(acao: string, rotulo: string, bot: BotDaSecao, o: { classe?: string; ocupado?: string | null; trava?: boolean; extra?: string } = {}): string {
  const ocupado = o.ocupado ?? null;
  const desligado = ocupado !== null || o.trava === true;
  return `<button type="button" class="bt${o.classe ? ` ${o.classe}` : ""}" data-act="${acao}" ${dados(bot)}${o.extra ?? ""}${desligado ? " disabled" : ""}${ocupado ? ' aria-busy="true"' : ""}>${esc(ocupado ?? rotulo)}</button>`;
}
const PRIMARIO = "slk-primario";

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
        <span class="slk-token-campo"><input id="slk-token-v-${id}" type="password" name="refreshToken" autocomplete="off" spellcheck="false" autocapitalize="off" maxlength="500"${descrito}${guardando ? " disabled" : ""} /><button type="submit" class="bt ${PRIMARIO}"${guardando ? ' disabled aria-busy="true"' : ""}>${guardando ? "Guardando…" : "Guardar"}</button></span>
        ${erro}</li>
    </ol>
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
  return `<fieldset class="slk-escolha">${legenda}<ul class="slk-lista-canais">${itens}</ul><p class="slk-acoes">${botao("slack-canais-salvar", "Salvar canais", bot, { classe: PRIMARIO, ocupado: t.ocupado === "canais" ? "Salvando…" : null })}${cancelar}</p></fieldset>`;
}

/** C2: "<nome> quer falar com <bot>", com "Só para <nome>" e "Liberar para o time". */
export function pedidosDeLiberacao(vista: Pick<VistaSlackDto, "pedidos">, t: Pick<TelaSlack, "ocupado">, bot: BotDaSecao): string {
  if (!vista.pedidos.length) return "";
  const trava = t.ocupado !== null;
  const itens = vista.pedidos.map((p) => `<li class="slk-pedido"><p><b>${esc(p.nome)}</b> quer falar com ${esc(bot.nome)}</p><p class="slk-acoes">${botao("slack-liberar", `Só para ${p.nome}`, bot, { trava, extra: ` data-para="pessoa" data-usuario="${esc(p.slackUserId)}" data-nome="${esc(p.nome)}"` })}${botao("slack-liberar", "Liberar para o time", bot, { classe: PRIMARIO, trava, extra: ' data-para="time"' })}</p></li>`).join("");
  return `<ul class="slk-pedidos" aria-label="${esc(`Pedidos para falar com ${bot.nome}`)}">${itens}</ul>`;
}

const opcoes = <K extends string>(rotulos: Readonly<Record<K, string>>, atual: K) =>
  (Object.keys(rotulos) as K[]).map((valor) => ({ valor, rotulo: rotulos[valor], selecionado: valor === atual }));

/** O resumo de quem fala, na linha e na identidade da janela (A3/D3). */
function resumoDeQuem(vista: VistaSlackDto, nome: string): string {
  const app = vista.app!;
  if (app.quemFala === "time") return `O time todo pode falar com ${nome} · cada um com o próprio acesso`;
  if (app.quemFala === "so_eu") return vista.pedidos.length ? `Só você · ${vista.pedidos.length} ${vista.pedidos.length === 1 ? "pedido" : "pedidos"} de acesso` : `Só você fala com ${nome} no Slack`;
  const n = vista.pessoas.length;
  return n ? `Você e ${n} ${n === 1 ? "pessoa" : "pessoas"} podem falar com ${nome}` : `Só as pessoas escolhidas falam com ${nome}`;
}

/** O status ao lado do nome do workspace (D1/D3): o ponto de cor só com significado. */
function statusDoApp(vista: VistaSlackDto): string {
  const e = vista.app?.estado;
  if (e === "conectado") return '<span class="slk-status slk-ok">Funcionando</span>';
  if (e === "pendente_admin") return '<span class="slk-status slk-espera">Esperando o admin</span>';
  if (e === "aguardando_instalacao" || e === "criando") return '<span class="slk-status slk-espera">Falta instalar</span>';
  if (e === "erro" || e === "negado") return '<span class="slk-status slk-falha">Não conectou</span>';
  return "";
}

/** A identidade no topo da janela: o rosto do bot e, conectado, o workspace e as conversas (A2/D1). */
function identidade(vista: VistaSlackDto | null, bot: BotDaSecao): string {
  const app = vista?.app;
  const rosto = bot.icone ?? "";
  if (app && app.estado === "conectado") {
    const n = vista!.conversas;
    return `<div class="slk-id">${rosto}<span class="slk-id-txt"><b>No Slack${app.teamNome ? ` da ${esc(app.teamNome)}` : ""}</b><small>${n} ${n === 1 ? "conversa" : "conversas"}</small></span>${statusDoApp(vista!)}</div>`;
  }
  const nome = bot.titulo ? `${bot.nome} · ${bot.titulo}` : bot.nome;
  return `<div class="slk-id">${rosto}<span class="slk-id-txt"><b>${esc(nome)}</b><small>Entra no Slack com este nome e este rosto, como mais uma pessoa do time</small></span>${vista ? statusDoApp(vista) : ""}</div>`;
}

/** A2: o que o bot faz no Slack, antes de levar. */
function noSlack(bot: BotDaSecao): string {
  return `<h4 class="slk-sub">No Slack, ${esc(bot.nome)}</h4><ol class="slk-faz"><li>Responde na thread quando alguém menciona num canal</li><li>Conversa por DM, só com a pessoa que escreveu</li><li>Usa as mesmas memórias e o que sabe aqui</li></ol>`;
}

function conectado(vista: VistaSlackDto, t: TelaSlack, bot: BotDaSecao): string {
  const app = vista.app!;
  const linha = (titulo: string, direita: string) => `<div class="gv-linha slk-linha"><span class="gv-linha-txt">${esc(titulo)}</span>${direita}</div>`;
  const quem = seletorLinha({ tipo: "seletor", acao: "slack-quem", rotulo: `Quem fala com ${bot.nome} no Slack`, opcoes: opcoes(ROTULO_QUEM, app.quemFala), dados: { agente: bot.id } });
  const onde = seletorLinha({ tipo: "seletor", acao: "slack-onde", rotulo: `Onde ${bot.nome} responde no Slack`, opcoes: opcoes(ROTULO_ONDE, app.ondeFala), dados: { agente: bot.id } });
  const modo = seletorLinha({ tipo: "seletor", acao: "slack-modo", rotulo: `Quando ${bot.nome} responde no Slack`, opcoes: opcoes(ROTULO_MODO, app.modoResposta), dados: { agente: bot.id } });
  const cartao = `<h4 class="slk-sub">Quem pode falar com ${esc(bot.nome)} no Slack</h4><div class="gv-cartao slk-cartao">
      ${linha("Quem fala", quem)}
      ${linha("Onde", onde)}
      ${linha("Quando responde", modo)}
    </div>`;
  const pessoas = app.quemFala !== "time" && vista.pessoas.length ? `<p class="mudo slk-nota">Também falam com ${esc(bot.nome)}: ${esc(vista.pessoas.map((p) => p.nome).join(", "))}.</p>` : "";
  const canais = app.ondeFala === "alguns_canais"
    ? `<div class="slk-canais"><p class="mudo slk-nota">${vista.canais.length ? `Canais: ${esc(vista.canais.map((c) => `#${c.nome}`).join(", "))}.` : `Nenhum canal escolhido: ${esc(bot.nome)} só responde por mensagem direta.`}</p>${t.canais ? "" : botao("slack-canais-abrir", "Escolher canais", bot, { classe: "link" })}${escolhaDeCanais(t, vista, bot)}</div>`
    : "";
  const fora = `<p class="mudo slk-nota">Quem não está aqui e chamar ${esc(bot.nome)} vira um pedido para você liberar.</p>`;
  // ADA-338: o app de antes do agente de IA. É convite: DM, menção e thread seguem iguais até a pessoa atualizar.
  // Sem token de configuração (o Atualizar mexe no manifesto), o cartão de 3 passos abre aqui no lugar do botão; o
  // Guardar retoma o Atualizar.
  const convite = vista.precisaAtualizar
    ? `<div class="slk-convite" role="note"><p><b>Novo:</b> ${esc(bot.nome)} pode aparecer em Agentes do Slack e conversar no painel lateral. Para isso, atualize o app no Slack (o Slack pede para aprovar as permissões novas).</p>${t.pedirToken ? cartaoDoToken(t, bot) : `<p class="slk-acoes">${botao("slack-atualizar", "Atualizar no Slack", bot, { ocupado: t.ocupado === "atualizar" ? "Abrindo o Slack…" : null, trava: t.ocupado !== null && t.ocupado !== "atualizar" })}</p>`}${t.link ? `<p class="mudo slk-nota">A aba do Slack não abriu? <a href="${esc(t.link)}" target="_blank" rel="noopener noreferrer">Abrir o Slack</a></p>` : ""}</div>`
    : "";
  return convite + cartao + pessoas + canais + fora + pedidosDeLiberacao(vista, t, bot);
}

/** O pé da janela em cada estado: a ação principal em pílula à direita (A2/D1); conectado, "Tirar do Slack" à esquerda. */
function peDaJanela(vista: VistaSlackDto | null, t: TelaSlack, bot: BotDaSecao, local: boolean): string {
  const fechar = (rotulo: string) => botao("slack-janela-fechar", rotulo, bot, { classe: "dlg-ds-cancelar" });
  const pe = (esquerda: string, direita: string) => `<div class="dlg-ds-pe slk-pe">${esquerda ? `<span class="slk-pe-esq">${esquerda}</span>` : ""}${direita}</div>`;
  if (local || !vista) return pe("", fechar("Fechar"));
  const app = vista.app;
  const trava = t.ocupado !== null;
  const levando = t.ocupado === "levar" ? "Abrindo o Slack…" : null;
  const pedindo = t.ocupado === "admin" ? "Pedindo…" : null;
  const seguro = `${ICONE_CADEADO}O Slack abre no navegador. O nod não guarda sua senha.`;
  if (!app || app.estado === "removido_no_slack") {
    if (t.pedirToken) return pe("", fechar("Cancelar"));
    return pe(seguro, fechar("Cancelar") + botao("slack-levar", app ? "Levar de novo" : "Continuar no Slack", bot, { classe: `dlg-ds-primario ${PRIMARIO}`, ocupado: t.ocupado === "levar" ? "Levando ao Slack…" : null }));
  }
  if (t.pedirToken && app.estado !== "conectado") return pe("", fechar("Cancelar"));
  switch (app.estado) {
    case "conectado":
      return pe(botao("slack-remover", `Tirar ${bot.nome} do Slack`, bot, { classe: "slk-tirar", ocupado: t.ocupado === "remover" ? "Tirando…" : null }), botao("slack-janela-fechar", "Pronto", bot, { classe: `dlg-ds-primario ${PRIMARIO}` }));
    case "aguardando_instalacao":
      return pe(seguro, botao("slack-pedido-admin", "Pedi ao admin", bot, { classe: "dlg-ds-cancelar", ocupado: pedindo, trava }) + botao("slack-levar", "Instalar no Slack", bot, { classe: `dlg-ds-primario ${PRIMARIO}`, ocupado: levando, trava }));
    case "pendente_admin":
      return pe("", fechar("Fechar") + botao("slack-pedido-admin", "Reenviar pedido", bot, { classe: `dlg-ds-primario ${PRIMARIO}`, ocupado: pedindo, trava }));
    case "criando":
      // O levar morreu no meio (o servidor caiu antes do Slack responder): levar de novo recomeça.
      return pe("", fechar("Fechar") + (vista.criandoPreso ? botao("slack-levar", "Tentar de novo", bot, { classe: `dlg-ds-primario ${PRIMARIO}`, ocupado: levando, trava }) : ""));
    case "erro":
    case "negado":
      return pe("", fechar("Fechar") + botao("slack-levar", "Tentar de novo", bot, { classe: `dlg-ds-primario ${PRIMARIO}`, ocupado: levando, trava }));
    default:
      return pe("", fechar("Fechar"));
  }
}

const ICONE_CADEADO = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>';

/** O miolo da janela, pelo estado (sem o pé). */
function corpoDaJanela(c: ConfigSlackDto, t: TelaSlack | null, bot: BotDaSecao): string {
  if (!c.disponivel || t?.vista?.disponivel === false) return `<p class="mudo slk-local">${esc(TEXTO_SLACK_SO_COMPARTILHADO)}</p>`;
  if (!t?.vista) {
    if (t?.erroLeitura) return `<p class="mudo">Não deu para ler o Slack de ${esc(bot.nome)}. ${botao("slack-reler", "Tentar de novo", bot, { classe: "link" })}</p>`;
    return '<p class="mudo" role="status">Carregando…</p>';
  }
  const vista = t.vista;
  const app = vista.app;
  const erro = t.erro ? `<p class="slk-erro" role="alert">${esc(t.erro)}</p>` : "";
  const aviso = `<p class="mudo slk-aviso">${esc(vista.aviso)}</p>`;
  const token = t.pedirToken ? cartaoDoToken(t, bot) : "";
  // Removido no Slack: começa de novo, como sem app (o servidor troca o app morto por um novo).
  if (!app || app.estado === "removido_no_slack") {
    const estado = app && vista.texto ? `<p class="slk-estado" role="status">${esc(vista.texto)}</p>` : "";
    return identidade(vista, bot) + estado + (t.pedirToken ? "" : noSlack(bot)) + aviso + erro + token;
  }
  const estado = `<p class="slk-estado" role="status">${esc(vista.texto ?? "")}</p>`;
  if (app.estado === "conectado") return identidade(vista, bot) + estado + erro + conectado(vista, t, bot);
  const link = t.link ? `<p class="mudo slk-nota">A aba do Slack não abriu? <a href="${esc(t.link)}" target="_blank" rel="noopener noreferrer">Abrir o Slack</a></p>` : "";
  return identidade(vista, bot) + estado + aviso + link + erro + token;
}

/** O título da janela: "Levar <bot> ao Slack" antes de conectar (A2), "<bot> no Slack" depois (D1). */
function tituloDaJanela(t: TelaSlack | null, bot: BotDaSecao): string {
  const e = t?.vista?.app?.estado;
  return e && e !== "removido_no_slack" ? `${bot.nome} no Slack` : `Levar ${bot.nome} ao Slack`;
}

/** A janela própria do Slack (Opção A), aberta pela linha de Canais. Só existe com `t.janela`. */
export function janelaDoSlack(c: ConfigSlackDto | null, t: TelaSlack | null, bot: BotDaSecao): string {
  if (!t?.janela || !slackLigado(c, t)) return "";
  const id = esc(bot.id);
  const local = !c!.disponivel || t.vista?.disponivel === false;
  return `<div class="cl-fundo slk-fundo" data-act="slack-janela-fechar" ${dados(bot)}></div><div class="slk-janela dlg-ds slk" role="dialog" aria-modal="true" aria-labelledby="slk-j-${id}" data-slk-janela="${id}">
    <div class="slk-cab"><h2 id="slk-j-${id}">${esc(tituloDaJanela(t, bot))}</h2><button type="button" class="dlg-ds-fechar" data-act="slack-janela-fechar" ${dados(bot)} aria-label="Fechar">${ICONE.fechar}</button></div>
    <div class="slk-corpo">${corpoDaJanela(c!, t, bot)}</div>
    ${peDaJanela(t.vista, t, bot, local)}
  </div>`;
}

/** A linha do Slack no cartão de Canais (A1/A3): o estado em uma frase e o que abre a janela. */
function linhaDoSlack(c: ConfigSlackDto, t: TelaSlack | null, bot: BotDaSecao): string {
  const nome = esc(bot.nome);
  const linha = (titulo: string, sub: string, direita: string, ok = false) =>
    `<div class="gv-linha slk-linha-canal"><span class="slk-ico${ok ? " slk-ico-ok" : ""}">${ICONE_SLACK}</span><span class="gv-linha-txt"><b>${titulo}</b>${sub ? `<small>${sub}</small>` : ""}</span>${direita}</div>`;
  const abrir = (rotulo: string, primario = false) => `<button type="button" class="bt slk-abrir${primario ? ` ${PRIMARIO}` : " link"}" data-act="slack-janela-abrir" ${dados(bot)} aria-haspopup="dialog">${esc(rotulo)}</button>`;
  // D2: no servidor local o Slack não alcança o nod; a frase diz o que fazer, sem botão.
  if (!c.disponivel || t?.vista?.disponivel === false) return linha("Slack", esc(TEXTO_SLACK_SO_COMPARTILHADO), "");
  if (!t?.vista) {
    if (t?.erroLeitura) return linha("Slack", `Não deu para ler o Slack de ${nome}.`, botao("slack-reler", "Tentar de novo", bot, { classe: "link" }));
    return linha("Slack", '<span role="status">Carregando…</span>', "");
  }
  const vista = t.vista;
  const app = vista.app;
  if (!app) return linha(`Levar ${nome} ao Slack`, `O time fala com ${nome} por menção ou DM`, abrir("Levar ao Slack", true));
  const time = app.teamNome ? ` da ${esc(app.teamNome)}` : "";
  switch (app.estado) {
    case "conectado": {
      const canais = app.ondeFala === "alguns_canais" ? (vista.canais.length ? vista.canais.map((c2) => `#${c2.nome}`).join(" · ") : "Só mensagem direta") : "Todo o workspace";
      return linha(`No Slack${time}`, esc(resumoDeQuem(vista, bot.nome)), abrir("Mudar"), true)
        + `<div class="gv-linha slk-linha-info"><span class="gv-linha-txt">Canais em que ${nome} está</span><span class="gv-meta">${esc(canais)}</span></div>`
        + `<div class="gv-linha slk-linha-info"><span class="gv-linha-txt">Para chamar</span><span class="gv-meta">@${nome} num canal, ou uma DM</span></div>`;
    }
    case "removido_no_slack":
      return linha(`${nome} saiu do Slack${time}`, "Os canais não voltam sozinhos", abrir("Levar de novo", true));
    case "pendente_admin":
      return linha(`Esperando o admin do Slack${time}`, `${nome} segue funcionando no nod`, abrir("Ver"));
    case "aguardando_instalacao":
      return linha(`Falta instalar ${nome} no Slack${time}`, "Termine no Slack ou peça ao admin", abrir("Continuar", true));
    case "criando":
      return linha(`Levando ${nome} ao Slack`, vista.criandoPreso ? "A criação parou no meio" : '<span role="status">Criando o app…</span>', abrir(vista.criandoPreso ? "Tentar de novo" : "Ver", vista.criandoPreso));
    default:
      return linha(`${nome} não entrou no Slack${time}`, esc(vista.texto ?? ""), abrir("Tentar de novo", true));
  }
}

/**
 * A seção "Canais" da Atividade (abaixo do Computador): a linha do Slack e, aberta, a janela própria. Vazia com a flag
 * desligada (o Slack é o único canal por enquanto; o Teams entra como mais uma linha do mesmo cartão).
 */
export function secaoSlack(c: ConfigSlackDto | null, t: TelaSlack | null, bot: BotDaSecao): string {
  if (!slackLigado(c, t)) return "";
  return `<section class="gv-secao gv-canais" aria-labelledby="slk-t-${esc(bot.id)}"><div class="gv-secao-cab"><h3 id="slk-t-${esc(bot.id)}">Canais</h3></div><div class="gv-cartao slk-canal">${linhaDoSlack(c!, t, bot)}</div>${janelaDoSlack(c, t, bot)}</section>`;
}

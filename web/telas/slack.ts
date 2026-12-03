import type { ModoResposta, QuemFala } from "../../src/contracts/slack.ts";
import { ICONE } from "../lib/icones.ts";
import { seletorLinha } from "../lib/linha-config.ts";
import { esc, iniciais } from "../lib/render.ts";
import { QUEM_AO_LEVAR_PADRAO, slackLigado, TEXTO_SLACK_SO_COMPARTILHADO, type ConfigSlackDto, type TelaSlack, type VistaSlackDto } from "../lib/slack.ts";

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

export const ROTULO_MODO: Readonly<Record<ModoResposta, string>> = { so_mencoes: "Só quando mencionado", seguir_thread: "Segue a thread" };

/** D1b: o título e a linha de apoio de cada opção de quem fala. */
const ROTULO_QUEM_D1B: Readonly<Record<QuemFala, (nome: string, time?: string) => [string, string]>> = {
  time: (nome, time) => ["O time todo", `Qualquer pessoa ${time ? `da ${time}` : "do workspace"} fala com ${nome}, por menção ou DM.`],
  escolhidas: () => ["Pessoas e canais", "Só quem você escolher e os canais abaixo. Os outros viram pedido para você."],
  so_eu: (nome) => ["Só eu", `Só você fala com ${nome} no Slack.`],
};

export const LINK_APPS_SLACK = "https://api.slack.com/apps";

/** O logo oficial do Slack no tile neutro (Paper A1b/F1); o Teams entra com o dele, no mesmo cartão (F2). */
const LOGO_SLACK = '<img src="/logos/slack.svg" alt="" width="16" height="16" />';
/** Erro e negado (F1, Regra E1): o "!" vermelho de 14 sobre o fundo neutro, o texto em tinta. */
const ICONE_ERRO = '<span class="slk-erro-ico" aria-hidden="true">!</span>';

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

/** C2: "<nome> quer falar com <bot>", com "Só para <nome>" e "Liberar para o time". */
export function pedidosDeLiberacao(vista: Pick<VistaSlackDto, "pedidos">, t: Pick<TelaSlack, "ocupado">, bot: BotDaSecao): string {
  if (!vista.pedidos.length) return "";
  const trava = t.ocupado !== null;
  const itens = vista.pedidos.map((p) => `<li class="slk-pedido"><p><b>${esc(p.nome)}</b> quer falar com ${esc(bot.nome)}</p><p class="slk-acoes">${botao("slack-liberar", `Só para ${p.nome}`, bot, { classe: "slk-ghost", trava, extra: ` data-para="pessoa" data-usuario="${esc(p.slackUserId)}" data-nome="${esc(p.nome)}"` })}${botao("slack-liberar", "Liberar para o time", bot, { classe: PRIMARIO, trava, extra: ' data-para="time"' })}</p></li>`).join("");
  return `<ul class="slk-pedidos" aria-label="${esc(`Pedidos para falar com ${bot.nome}`)}">${itens}</ul>`;
}

const opcoes = <K extends string>(rotulos: Readonly<Record<K, string>>, atual: K) =>
  (Object.keys(rotulos) as K[]).map((valor) => ({ valor, rotulo: rotulos[valor], selecionado: valor === atual }));

/** O resumo de quem fala, na linha (A3b): "O time todo fala com <bot> · 14 conversas". */
function resumoDeQuem(vista: VistaSlackDto, nome: string): string {
  const app = vista.app!;
  const n = vista.conversas;
  const conversas = `${n} ${n === 1 ? "conversa" : "conversas"}`;
  if (app.quemFala === "time") return `O time todo fala com ${nome} · ${conversas}`;
  if (app.quemFala === "so_eu") return vista.pedidos.length ? `Só você · ${vista.pedidos.length} ${vista.pedidos.length === 1 ? "pedido" : "pedidos"} de acesso` : `Só você fala com ${nome} · ${conversas}`;
  const p = vista.pessoas.length;
  const c = app.ondeFala === "alguns_canais" ? vista.canais.length : 0;
  const partes = [c ? `${c} ${c === 1 ? "canal" : "canais"}` : "", p ? `${p} ${p === 1 ? "pessoa" : "pessoas"}` : ""].filter(Boolean).join(" e ");
  return partes ? `${partes} ${c + p === 1 ? "fala" : "falam"} com ${nome}` : `Só as pessoas escolhidas falam com ${nome}`;
}

/** O status ao lado do nome do workspace (D1/D3): o ponto de cor só com significado. */
function statusDoApp(vista: VistaSlackDto): string {
  const e = vista.app?.estado;
  if (e === "conectado") return '<span class="slk-status slk-ok">Funcionando</span>';
  // F1, Regra E2: esperar não tem cor; Regra E1: erro é o "!" vermelho de 14 com texto em tinta.
  if (e === "pendente_admin") return '<span class="slk-status slk-espera">Esperando o admin</span>';
  if (e === "aguardando_instalacao" || e === "criando") return '<span class="slk-status slk-espera">Falta instalar</span>';
  if (e === "erro" || e === "negado") return `<span class="slk-status slk-falha">${ICONE_ERRO}Não conectou</span>`;
  return "";
}

/** A identidade no topo da janela: o rosto do bot e, conectado, o workspace e as conversas (A2/D1). */
function identidade(vista: VistaSlackDto | null, bot: BotDaSecao): string {
  const app = vista?.app;
  const rosto = bot.icone ?? "";
  if (app && app.estado === "conectado") {
    const n = vista!.conversas;
    const d = app.criadoEm ? new Date(app.criadoEm) : null;
    const desde = d ? `Desde ${d.getDate()}/${d.getMonth() + 1} · ` : "";
    return `<div class="slk-id">${rosto}<span class="slk-id-txt"><b>No Slack${app.teamNome ? ` da ${esc(app.teamNome)}` : ""}</b><small>${desde}${n} ${n === 1 ? "conversa" : "conversas"}</small></span>${statusDoApp(vista!)}</div>`;
  }
  const nome = bot.titulo ? `${bot.nome} · ${bot.titulo}` : bot.nome;
  return `<div class="slk-id">${rosto}<span class="slk-id-txt"><b>${esc(nome)}</b><small>Entra no Slack com este nome e este rosto, como mais uma pessoa do time</small></span>${vista ? statusDoApp(vista) : ""}</div>`;
}

/** A2: o título e a linha de apoio de cada opção, antes de levar. */
const ROTULO_QUEM_A2: Readonly<Record<QuemFala, (nome: string) => [string, string]>> = {
  time: () => ["O time todo", "Todos do workspace. Cada um fala com o próprio acesso: aprovações e contas de quem pediu, nunca as suas."],
  escolhidas: () => ["Pessoas escolhidas", "Só quem você marcar. Os outros podem pedir acesso."],
  so_eu: (nome) => ["Só eu", `Quando outra pessoa chamar ${nome}, você recebe um pedido para liberar.`],
};

/** A lista com rádio (A2 e D1b): o segmentado é legado e não tem padrão no DS. `cartao`: as opções num cartão com divisória (A2). */
function radiosDeQuem(rotulos: Readonly<Record<QuemFala, (nome: string, time?: string) => [string, string]>>, atual: QuemFala, acao: string, bot: BotDaSecao, o: { trava: boolean; cartao?: boolean; time?: string }): string {
  const radios = (Object.keys(rotulos) as QuemFala[]).map((q) => {
    const [titulo, detalhe] = rotulos[q](bot.nome, o.time);
    const marcado = atual === q;
    // id próprio por opção: o redesenho devolve o foco à opção certa (a restauração de foco usa o id antes dos data-*).
    return `<label class="slk-radio${marcado ? " slk-radio-on" : ""}"><input type="radio" id="${esc(`${acao}-${bot.id}-${q}`)}" name="${esc(`${acao}-${bot.id}`)}" value="${q}" data-act-change="${acao}" ${dados(bot)}${marcado ? " checked" : ""} /><span class="slk-radio-txt"><b>${esc(titulo)}</b><small>${esc(detalhe)}</small></span></label>`;
  }).join("");
  return `<fieldset class="slk-quem${o.cartao ? " slk-quem-cartao" : ""}"><legend class="slk-sub">Quem pode falar com ${esc(bot.nome)} no Slack</legend>${radios}</fieldset>`;
}

/** A2: quem pode falar (vale assim que o app existe) e o que o bot faz no Slack. */
function noSlack(t: TelaSlack, bot: BotDaSecao): string {
  return radiosDeQuem(ROTULO_QUEM_A2, t.quemAoLevar ?? QUEM_AO_LEVAR_PADRAO, "slack-quem-levar", bot, { trava: t.ocupado !== null, cartao: true })
    + `<h4 class="slk-sub">No Slack, ${esc(bot.nome)}</h4><ol class="slk-faz"><li>Responde na thread quando alguém menciona num canal</li><li>Conversa por DM, só com a pessoa que escreveu</li><li>Usa as mesmas memórias e o que sabe aqui</li></ol>`;
}

const ICONE_LUPA = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/></svg>';
const ICONE_HASH = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M6 2.5 4.8 13.5M11.2 2.5 10 13.5M2.8 5.8h11M2.2 10.2h11"/></svg>';

/** D1b: a busca de #canal e a lista de canais e pessoas que falam com o bot, cada uma com ×. */
function listaDeAcesso(vista: VistaSlackDto, t: TelaSlack, bot: BotDaSecao): string {
  const trava = t.ocupado !== null;
  const nome = esc(bot.nome);
  const tirar = (acao: string, chave: string, valor: string, rotulo: string) => `<button type="button" class="slk-x" data-act="${acao}" ${dados(bot)} data-${chave}="${esc(valor)}" aria-label="${esc(rotulo)}"${trava ? " disabled" : ""}>${ICONE.fechar}</button>`;
  const convite = `/invite @${bot.nome}`;
  const canais = vista.canais.map((c) => `<li class="slk-item"><span class="slk-item-ico">${c.privado ? ICONE_CADEADO : ICONE_HASH}</span><span class="slk-item-txt"><b>#${esc(c.nome)}</b>${c.privado ? `<small class="slk-aviso-privado">Canal privado: convide com ${esc(convite)}</small>` : "<small>Todos do canal</small>"}</span>${c.privado ? `<button type="button" class="bt slk-ghost slk-copiar" data-act="slack-copiar" data-texto="${esc(convite)}" aria-label="${esc(`Copiar ${convite} para #${c.nome}`)}">Copiar</button>` : ""}${tirar("slack-canal-tirar", "canal", c.canalId, `Tirar #${c.nome} da lista`)}</li>`);
  const pessoas = vista.pessoas.map((p) => `<li class="slk-item"><span class="slk-item-av" aria-hidden="true">${esc(iniciais(p.nome))}</span><span class="slk-item-txt"><b>${esc(p.nome)}</b><small>Por DM e em qualquer canal</small></span>${tirar("slack-pessoa-tirar", "usuario", p.slackUserId, `Tirar ${p.nome} da lista`)}</li>`);
  const itens = [...canais, ...pessoas];
  const marcados = new Set(vista.canais.map((c) => c.canalId));
  const sugestoes = (t.canais?.lista ?? []).filter((c) => !marcados.has(c.id)).map((c) => `<li hidden><button type="button" class="slk-sugestao" data-act="slack-canal-add" ${dados(bot)} data-canal="${esc(c.id)}" data-nome="${esc(c.nome)}" data-privado="${c.privado}"${trava ? " disabled" : ""}>${c.privado ? ICONE_CADEADO : ICONE_HASH}#${esc(c.nome)}</button></li>`).join("");
  const lendo = t.canais?.erro ? `<p class="slk-erro" role="alert">Não deu para ler os canais do Slack. ${botao("slack-canais-abrir", "Tentar de novo", bot, { classe: "link" })}</p>` : t.canais && t.canais.lista === null ? '<p class="slk-nota" role="status">Lendo os canais…</p>' : "";
  const busca = `<div class="slk-busca"><span class="slk-busca-ico" aria-hidden="true">${ICONE_LUPA}</span><input type="search" id="slk-busca-${esc(bot.id)}" class="slk-busca-campo" ${dados(bot)} placeholder="Adicionar um #canal" aria-label="Adicionar um canal em que ${nome} responde" autocomplete="off" spellcheck="false" /><ul class="slk-sugestoes" role="list">${sugestoes}</ul></div>`;
  return busca + lendo + (itens.length ? `<ul class="slk-itens">${itens.join("")}</ul>` : `<p class="slk-nota">Ninguém na lista ainda: ${nome} só responde a você e a quem você liberar.</p>`)
    + `<p class="slk-nota">Quem não está aqui e chamar ${nome} vira um pedido para você liberar.</p>`;
}

function conectado(vista: VistaSlackDto, t: TelaSlack, bot: BotDaSecao): string {
  const app = vista.app!;
  const modo = seletorLinha({ tipo: "seletor", acao: "slack-modo", rotulo: `Quando ${bot.nome} responde no Slack`, opcoes: opcoes(ROTULO_MODO, app.modoResposta), dados: { agente: bot.id } });
  const quem = radiosDeQuem(ROTULO_QUEM_D1B, app.quemFala, "slack-quem", bot, { trava: t.ocupado !== null, ...(app.teamNome ? { time: app.teamNome } : {}) });
  const lista = app.quemFala === "escolhidas" ? listaDeAcesso(vista, t, bot) : "";
  // "Quando responde" veio da ADA-318 e não tem prancheta: uma linha no fim, abaixo da lista.
  const quando = `<div class="gv-cartao slk-cartao slk-quando"><div class="gv-linha slk-linha"><span class="gv-linha-txt">Quando responde</span>${modo}</div></div>`;
  // ADA-338: o app de antes do agente de IA. É convite: DM, menção e thread seguem iguais até a pessoa atualizar.
  // Sem token de configuração (o Atualizar mexe no manifesto), o cartão de 3 passos abre aqui no lugar do botão; o
  // Guardar retoma o Atualizar.
  const convite = vista.precisaAtualizar
    ? `<div class="slk-convite" role="note"><p><b>Novo:</b> ${esc(bot.nome)} pode aparecer em Agentes do Slack e conversar no painel lateral. Para isso, atualize o app no Slack (o Slack pede para aprovar as permissões novas).</p>${t.pedirToken ? cartaoDoToken(t, bot) : `<p class="slk-acoes">${botao("slack-atualizar", "Atualizar no Slack", bot, { ocupado: t.ocupado === "atualizar" ? "Abrindo o Slack…" : null, trava: t.ocupado !== null && t.ocupado !== "atualizar" })}</p>`}${t.link ? `<p class="mudo slk-nota">A aba do Slack não abriu? <a href="${esc(t.link)}" target="_blank" rel="noopener noreferrer">Abrir o Slack</a></p>` : ""}</div>`
    : "";
  // Os pedidos (C2) são sobre quem fala: ficam junto do acesso, antes de "Quando responde".
  return convite + quem + lista + pedidosDeLiberacao(vista, t, bot) + quando;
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
    return pe(seguro, fechar("Cancelar") + botao("slack-levar", app ? "Levar de novo" : "Continuar no Slack", bot, { classe: PRIMARIO, ocupado: t.ocupado === "levar" ? "Levando ao Slack…" : null }));
  }
  if (t.pedirToken && app.estado !== "conectado") return pe("", fechar("Cancelar"));
  switch (app.estado) {
    case "conectado":
      return pe(botao("slack-remover", `Tirar ${bot.nome} do Slack`, bot, { classe: "slk-tirar", ocupado: t.ocupado === "remover" ? "Tirando…" : null }), // R4: com pedido pendente, o principal é o do cartão (Liberar); o Pronto fica ghost.
        botao("slack-janela-fechar", "Pronto", bot, { classe: vista.pedidos.length ? "slk-ghost" : PRIMARIO }));
    case "aguardando_instalacao":
      return pe(seguro, botao("slack-pedido-admin", "Pedi ao admin", bot, { classe: "dlg-ds-cancelar", ocupado: pedindo, trava }) + botao("slack-levar", "Instalar no Slack", bot, { classe: PRIMARIO, ocupado: levando, trava }));
    case "pendente_admin":
      return pe("", fechar("Fechar") + botao("slack-pedido-admin", "Reenviar pedido", bot, { classe: "slk-ghost", ocupado: pedindo, trava }));
    case "criando":
      // O levar morreu no meio (o servidor caiu antes do Slack responder): levar de novo recomeça.
      return pe("", fechar("Fechar") + (vista.criandoPreso ? botao("slack-levar", "Tentar de novo", bot, { classe: PRIMARIO, ocupado: levando, trava }) : ""));
    case "erro":
    case "negado":
      return pe("", fechar("Fechar") + botao("slack-levar", "Tentar de novo", bot, { classe: PRIMARIO, ocupado: levando, trava }));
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
    return identidade(vista, bot) + estado + (t.pedirToken ? "" : noSlack(t, bot)) + aviso + erro + token;
  }
  const estado = `<p class="slk-estado" role="status">${esc(vista.texto ?? "")}</p>`;
  if (app.estado === "conectado") return identidade(vista, bot) + erro + conectado(vista, t, bot);
  const link = t.link ? `<p class="mudo slk-nota">A aba do Slack não abriu? <a href="${esc(t.link)}" target="_blank" rel="noopener noreferrer">Abrir o Slack</a></p>` : "";
  return identidade(vista, bot) + estado + link + erro + token;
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

/** "2/12 às 10:40": quando o pedido ao admin saiu (F1). */
function quandoPediu(em: number | null): string {
  if (!em) return "Pedido enviado ao admin";
  const d = new Date(em);
  return `Pedido enviado em ${d.getDate()}/${d.getMonth() + 1} às ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * A linha do Slack no cartão de Canais (Paper A1b, A3b e F1): o logo no tile neutro, o estado em título + uma linha e a
 * ação à direita (principal tinted, secundária ghost). Sem app, "Levar ao Slack" abre a janela A2; conectado, "Mudar"
 * abre a D1b; nos estados do meio a ação roda direto da linha.
 */
function linhaDoSlack(c: ConfigSlackDto, t: TelaSlack | null, bot: BotDaSecao): string {
  const nome = esc(bot.nome);
  // `abaixo`: duas ações não cabem ao lado do texto nos 360 px do painel; descem para uma linha própria, alinhadas ao texto.
  const linha = (titulo: string, sub: string, direita: string, abaixo = false) =>
    `<div class="gv-linha slk-linha-canal${abaixo ? " slk-linha-2" : ""}"><span class="slk-ico">${LOGO_SLACK}</span><span class="gv-linha-txt"><b>${titulo}</b>${sub ? `<small>${sub}</small>` : ""}</span>${direita ? `<span class="slk-linha-acoes">${direita}</span>` : ""}</div>`;
  const abrir = (rotulo: string, principal = true) => `<button type="button" class="bt slk-abrir${principal ? ` ${PRIMARIO}` : " slk-ghost"}" data-act="slack-janela-abrir" ${dados(bot)} aria-haspopup="dialog">${esc(rotulo)}</button>`;
  const erro = (texto: string) => `<span class="slk-sub-erro">${ICONE_ERRO}${esc(texto)}</span>`;
  // D2: no servidor local o Slack não alcança o nod; a frase diz o que fazer, sem botão.
  if (!c.disponivel || t?.vista?.disponivel === false) return linha("Slack", esc(TEXTO_SLACK_SO_COMPARTILHADO), "");
  if (!t?.vista) {
    if (t?.erroLeitura) return linha("Slack", erro(`Não deu para ler o Slack de ${bot.nome}`), botao("slack-reler", "Tentar de novo", bot, { classe: "slk-ghost" }));
    return linha("Slack", '<span role="status">Carregando…</span>', "");
  }
  const vista = t.vista;
  const app = vista.app;
  const trava = t.ocupado !== null;
  const levando = t.ocupado === "levar" ? "Abrindo o Slack…" : null;
  const pedindo = t.ocupado === "admin" ? "Pedindo…" : null;
  if (!app) return linha(`Levar ${nome} ao Slack`, `O time fala com ${nome} por menção ou DM`, abrir("Levar ao Slack"));
  const time = app.teamNome ? ` da ${esc(app.teamNome)}` : "";
  switch (app.estado) {
    case "conectado": {
      // Cada nome de canal não quebra por dentro (#rh-admissões); a quebra só cai entre canais.
      const canais = app.ondeFala === "alguns_canais" ? (vista.canais.length ? vista.canais.map((c2) => `<span class="slk-nome-canal">#${esc(c2.nome)}</span>`).join(" · ") : "Só mensagem direta") : "Todo o workspace";
      return linha(`No Slack${time}`, esc(resumoDeQuem(vista, bot.nome)), abrir("Mudar", false))
        + `<div class="gv-linha slk-linha-info"><span class="gv-linha-txt">Canais</span><span class="gv-meta">${canais}</span></div>`
        + `<div class="gv-linha slk-linha-info"><span class="gv-linha-txt">Para chamar</span><span class="gv-meta">@${nome} num canal ou por DM</span></div>`;
    }
    case "removido_no_slack":
      return linha(`${nome} saiu do Slack${time}`, "Alguém removeu no Slack", abrir("Levar de novo"));
    case "pendente_admin":
      return linha("Esperando o admin do Slack", esc(quandoPediu(app.pedidoAdminEm)), botao("slack-pedido-admin", "Reenviar pedido", bot, { classe: "slk-ghost", ocupado: pedindo, trava }));
    case "aguardando_instalacao":
      return linha("Falta instalar no Slack", "O app está pronto", botao("slack-pedido-admin", "Pedi ao admin", bot, { classe: "slk-ghost", ocupado: pedindo, trava }) + botao("slack-levar", "Instalar no Slack", bot, { classe: PRIMARIO, ocupado: levando, trava }), true);
    case "criando":
      return vista.criandoPreso
        ? linha(`${nome} ainda não está no Slack`, erro("A criação do app parou no meio"), botao("slack-levar", "Tentar de novo", bot, { classe: PRIMARIO, ocupado: levando, trava }))
        : linha(`Levando ${nome} ao Slack`, `<span role="status">Criando o app de ${nome} no Slack…</span>`, "");
    case "negado":
      return linha(`${nome} ainda não está no Slack`, erro("O admin do Slack não aprovou o app"), botao("slack-levar", "Tentar de novo", bot, { classe: PRIMARIO, ocupado: levando, trava }));
    default:
      return linha(`${nome} ainda não está no Slack`, erro("O Slack recusou a última tentativa"), botao("slack-levar", "Tentar de novo", bot, { classe: PRIMARIO, ocupado: levando, trava }));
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

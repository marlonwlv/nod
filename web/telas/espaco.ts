import type { Estado, SecaoEspaco } from "../estado/reducer.ts";
import { htmlAjustesSeuComputador, type PermissoesDoMac } from "./ajustes-seu-computador.ts";
import { htmlAjustesDoMac, type AjustesMac } from "./ajustes-mac.ts";
import type { EstadoAvisos } from "../lib/avisos.ts";
import { ehCelular } from "../lib/celular.ts";
import { ICONE } from "../lib/icones.ts";
import { comSaibaMais } from "../lib/linha-config.ts";
import { esc } from "../lib/render.ts";
import type { Volta } from "../lib/volta.ts";
import { ehIaMac, pilhaDeAvatares, PROVEDOR, type IaMac } from "./cartao-ia.ts";
import { LOGOS_IA } from "./onboarding-logos.ts";
import { inventarioEmUso } from "./frota.ts";
import { renderProvedores } from "./provedores.ts";
import { botsDaPessoa, renderMaquinas } from "./maquinas.ts";
import { renderRelatos } from "./relatos.ts";
import { renderSecaoComputador } from "./config-computador.ts";
import type { EscolhaTema } from "../lib/tema.ts";
import { renderConta, renderContaPagina, type DadosConta } from "./config-conta.ts";
import { iniciaisDeQuem } from "./menu-conta.ts";
import { renderAgentes } from "./config-agentes.ts";
import { renderGeral } from "./config-geral.ts";
import { renderAgendaRotinas, valorDaAgenda } from "./agenda-rotinas.ts";
import { buscarAjustes, caminhoDoAjuste } from "../lib/ajustes.ts";
import type { EscolhaSons } from "../lib/sons.ts";
import { renderSobre } from "./atualizacao-app.ts";

/**
 * ADR-167 (Configurações): a busca dos ajustes. Com termo, o conteúdo vira a lista do que casa — título, frase e
 * o caminho —, e o clique leva à linha (irAoAjuste em web/main.ts). Sem termo, a seção de sempre.
 */
export function renderBuscaAjustes(termo: string): string {
  const achados = buscarAjustes(termo);
  if (!achados.length) return `<section class="espaco-secao cfg-secao cfg-busca-resultado"><h2>Busca</h2><p class="cfg-busca-vazia" role="status">Nenhum ajuste com “${esc(termo.trim())}”.</p></section>`;
  const linhas = achados.map((a) => `<button type="button" class="cfg-achado" data-act="ir-ao-ajuste" data-ajuste="${esc(a.id)}"><span class="cfg-achado-txt"><b>${esc(a.titulo)}</b><small>${esc(a.frase)}</small></span><span class="cfg-achado-caminho">${caminhoDoAjuste(a).slice(1).map(esc).join(" › ")}</span></button>`).join("");
  return `<section class="espaco-secao cfg-secao cfg-busca-resultado"><h2>Busca</h2><p class="sr-only" role="status">${achados.length} ${achados.length === 1 ? "ajuste" : "ajustes"}</p><div class="cfg-achados">${linhas}</div></section>`;
}

/**
 * "Seu espaço" (definido em 2026-09-18): o que é da CONTA, não de um bot. definido em 2026-09-30 (canvas "Menu, sidebar e
 * gaveta"): abre pelo menu do avatar, em tela cheia por cima da tela atual, já na seção escolhida. As seções ficam na
 * coluna da esquerda, no lugar da barra lateral, e trocar de seção não empilha: o único botão de saída é "‹ <de onde
 * veio>" (mais o Esc), que diz para onde a pessoa volta. Sem ×: os dois fariam a mesma coisa.
 * NOD-367 (protótipo v2 do Gil, aprovado em 2026-10-26): passa a se chamar Configurações, com 6 seções fixas, nesta ordem.
 * Avisos e Preferências viram Geral; Este Mac, Computadores (as chaves) e o computador do bot (v2) viram Máquinas;
 * Relatos vira Feedback. A v2 não acrescenta seção. NOD-85: Rotinas entra entre Agentes e Feedback.
 */
export const SECOES_ESPACO: readonly { id: SecaoEspaco; nome: string; icone: string }[] = [
  { id: "conta", nome: "Conta", icone: ICONE.pessoa },
  { id: "geral", nome: "Geral", icone: ICONE.ajustes },
  // definido em 2026-10-10 (plano das IAs, protótipo Main): "Conexão" vira "Provedores de IA", com os logos das IAs.
  { id: "conexao", nome: "Provedores de IA", icone: pilhaDeAvatares(true) },
  { id: "maquinas", nome: "Máquinas", icone: ICONE.servidor },
  // Especificação D, item 7: o computador dos bots, logo depois de Máquinas (o painel que morava embaixo dela).
  { id: "computador", nome: "Computador", icone: ICONE.laptop },
  { id: "agentes", nome: "Agentes", icone: ICONE.agentes },
  // NOD-85: a agenda das rotinas, depois de Agentes (rotina é o que os agentes fazem sozinhos).
  { id: "rotinas", nome: "Rotinas", icone: ICONE.relogio },
  // ADR-166 (tela 07 do protótipo): os modos, as regras do revisor e o nível por app, antes de Feedback.
  { id: "aprovacoes", nome: "Aprovações", icone: ICONE.escudo },
  // Paper 07 (rodada 2): as chaves guardadas pelos cartões dos bots, entre Apps e IA no computador.
  { id: "cofre", nome: "Cofre", icone: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5.5" cy="10.5" r="3"/><path d="M7.6 8.4L13.5 2.5M11.5 4.5l1.5 1.5M10 6l1.2 1.2"/></svg>' },
  // ADR-188: a versão do app e a atualização, logo antes de Feedback (que continua por último).
  { id: "sobre", nome: "Sobre o nod", icone: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M8 7.2v3.6M8 5.1v.1"/></svg>' },
  { id: "feedback", nome: "Feedback", icone: ICONE.bandeira },
];

/**
 * ADA-252: as seções do workspace do time, à parte de SECOES_ESPACO porque só existem com a flag e fora do Pessoal
 * (`extras.workspaceTime` diz). No topo da navegação.
 */
export const SECOES_DO_WORKSPACE_TIME: readonly { id: SecaoEspaco; nome: string; icone: string }[] = [
  { id: "workspace", nome: "Geral", icone: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="3" width="11" height="10" rx="2"/><path d="M2.5 6.5h11"/></svg>' },
  { id: "pessoas", nome: "Pessoas", icone: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="6" cy="5.5" r="2.3"/><path d="M2 13c.4-2.3 2-3.6 4-3.6s3.6 1.3 4 3.6"/><path d="M10.6 3.4a2.2 2.2 0 0 1 0 4.2M12 9.6c1.1.5 1.8 1.6 2 3.4"/></svg>' },
];
const TODAS_AS_SECOES = [...SECOES_ESPACO, ...SECOES_DO_WORKSPACE_TIME];

const IC16 = (corpo: string): string => `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${corpo}</svg>`;
/** ADR-167 (Paper 07): os ícones da coluna das Configurações no computador. */
const ICONE_DA_SECAO: Partial<Record<SecaoEspaco, string>> = {
  geral: IC16('<path d="M6.9 1.8h2.2l.4 1.7 1.3.7 1.6-.6 1.1 1.9-1.3 1.2v1.5l1.3 1.2-1.1 1.9-1.6-.6-1.3.7-.4 1.7H6.9l-.4-1.7-1.3-.7-1.6.6-1.1-1.9 1.3-1.2V7.3L2.5 6.1l1.1-1.9 1.6.6 1.3-.7z"/><circle cx="8" cy="8" r="2"/>'),
  conta: IC16('<circle cx="8" cy="5.5" r="2.8"/><path d="M2.8 14a5.2 5.2 0 0110.4 0"/>'),
  maquinas: IC16('<rect x="2" y="2.5" width="12" height="8.5" rx="1.5"/><path d="M6 14h4M8 11v3"/>'),
  computador: IC16('<rect x="3" y="3.5" width="10" height="7" rx="1.2"/><path d="M1.5 12.5h13"/>'),
  aprovacoes: IC16('<path d="M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4z"/>'),
  conexao: IC16('<path d="M8 2l1.3 3.7L13 7l-3.7 1.3L8 12l-1.3-3.7L3 7l3.7-1.3z"/>'),
};
const ICONE_APPS = IC16('<rect x="2.5" y="2.5" width="4" height="4" rx="1"/><rect x="9.5" y="2.5" width="4" height="4" rx="1"/><rect x="2.5" y="9.5" width="4" height="4" rx="1"/><path d="M11.5 9.5v4M9.5 11.5h4"/>');

/** ADA-245 (jornada D): com o texto do onboarding, "Máquinas" se chama "Computadores". */
export function nomeDaSecao(s: { id: SecaoEspaco; nome: string }, estado: Pick<Estado, "onboardingTexto">): string {
  return s.id === "maquinas" && estado.onboardingTexto ? "Computadores" : s.nome;
}

/** O Entendi da faixa "entre nos sites de novo uma vez" fica neste navegador. */
export const CHAVE_AVISO_RECRIADO = "nod.computador.aviso-recriado";

function avisoRecriadoDispensado(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(CHAVE_AVISO_RECRIADO) === "1";
  } catch {
    return false;
  }
}

export type ExtrasEspaco = {
  conta: DadosConta;
  /** A página de Minha conta aberta dentro de Conta (NOD-346); null = a lista. */
  contaPagina: string | null;
  tema: EscolhaTema;
  /** O valor curto de Provedores de IA na lista do celular ("Conectada", "Simulação"…), o mesmo do menu da conta. */
  conexao?: string;
  /** ADR-167: o balão da pessoa na cor do bot e os sons deste computador. */
  balaoCor?: boolean;
  sons?: EscolhaSons;
  /** ADR-167: o termo da busca dos ajustes (vazio = a seção aberta). */
  buscaAjustes?: string;
  /** ADR-166: a seção Aprovações já desenhada (o estado dela mora em web/lib/ajustes-aprovacao.ts, fora do reducer). */
  aprovacoes?: () => string;
  /** Paper 07 (rodada 2): a seção Cofre já desenhada (o estado mora em web/lib/cofre.ts). */
  cofre?: () => string;
  /** ADR-173: Quick Chat e ferramentas do Mac; só no app do Mac (null/ausente na web, no Windows e na VM). */
  mac?: AjustesMac | null;
  /** ADR-197: as permissões do macOS para o bot usar os apps (só no app do Mac). */
  permissoesSeuComputador?: PermissoesDoMac | null;
  /** ADR-188: Configurações › Sobre o nod (a versão e a atualização do app). */
  sobre?: () => string;
  /**
   * ADA-252: Workspace e Pessoas já desenhadas; ausente = flag desligada ou no Pessoal (as seções nem aparecem). `casca`:
   * os Ajustes do workspace abertos pelo seletor (B02, Paper 254 J1-1 / 250 J1-2, K5-b): a navegação tem só Geral, Pessoas,
   * Aprovações e Apps, sem a busca; as Configurações pessoais (menu da conta) seguem com a navegação inteira.
   */
  workspaceTime?: { workspace: () => string; pessoas: () => string; casca?: boolean } | null;
};

/**
 * Jornadas da IA (Paper "Jornadas da IA · conectar e conversar", artboard M, 2026-11-19): o item IA mostra o estado das
 * contas sem brilho permanente — tudo certo: os logos dos provedores na fila; algo precisa da pessoa: a contagem em âmbar;
 * nenhuma IA: o único destaque forte (fundo de acento, "Conectar" e um brilho que passa uma vez). null = sem marca.
 */
export type MarcaDaIa = { tipo: "ok"; ias: IaMac[] } | { tipo: "atencao"; n: number } | { tipo: "sem_ia" };

export function marcaDoItemIa(estado: Pick<Estado, "contasIa" | "executor" | "inventario">): MarcaDaIa | null {
  const lista = estado.contasIa;
  if (lista?.disponivel) {
    if (!lista.contas.length) return { tipo: "sem_ia" };
    const naFila = lista.contas.filter((c) => c.entraNaTrocaAutomatica);
    const n = naFila.filter((c) => !c.maquinas.length || c.maquinas.some((m) => m.estado !== "pronta")).length;
    if (n) return { tipo: "atencao", n };
    return { tipo: "ok", ias: [...new Set(naFila.map((c) => c.ia))].filter(ehIaMac) };
  }
  // Sem a lista de contas (modo local, app antigo): só a falta de IA conta; o resto o cartão da seção explica.
  return estado.executor && inventarioEmUso(estado as Estado)?.estado === "ausente" ? { tipo: "sem_ia" } : null;
}

/** Ao abrir as Configurações sem pedir seção (atalho, menu): sem IA nenhuma, IA vem primeiro — nada funciona sem ela. */
export function secaoInicialDasConfiguracoes(estado: Pick<Estado, "contasIa" | "executor" | "inventario">): SecaoEspaco {
  return marcaDoItemIa(estado)?.tipo === "sem_ia" ? "conexao" : "geral";
}

function htmlMarcaDaIa(m: MarcaDaIa | null): string {
  if (!m) return "";
  if (m.tipo === "atencao") return `<span class="ia-marca ia-marca-n" aria-label="${m.n} ${m.n === 1 ? "conta precisa" : "contas precisam"} de você">${m.n}</span>`;
  if (m.tipo === "sem_ia") return '<span class="ia-marca ia-marca-conectar">Conectar</span>';
  return m.ias.length ? `<span class="ia-marca ia-marca-provs" aria-hidden="true">${m.ias.map((ia) => `<span class="ia-marca-prov" data-logo-ia="${PROVEDOR[ia].logo}">${LOGOS_IA[PROVEDOR[ia].logo]}</span>`).join("")}</span>` : "";
}

/** A ordem do menu no computador, em grupos (Paper M): conta; onde os bots trabalham; o que eles podem usar; e o resto. */
const GRUPOS_DO_MENU: readonly (readonly (SecaoEspaco | "apps")[])[] = [["geral", "conta"], ["conexao", "maquinas", "computador"], ["aprovacoes", "apps", "cofre"]];

export function renderEspaco(estado: Estado, avisos: EstadoAvisos, volta: Volta, extras: ExtrasEspaco, celular = ehCelular()): string {
  if (celular) return renderEspacoCelular(estado, avisos, volta, extras);
  const secao = estado.espaco?.secao ?? "conexao";
  const marca = marcaDoItemIa(estado);
  const item = (s: (typeof SECOES_ESPACO)[number]) => {
    const ia = s.id === "conexao";
    const semIa = ia && marca?.tipo === "sem_ia";
    return `<button type="button" class="espaco-item${semIa ? " espaco-item-ia-sem" : ""}" data-act="secao-espaco" data-secao="${s.id}"${s.id === secao ? ' aria-current="page"' : ""}>${ICONE_DA_SECAO[s.id] ?? s.icone}<span>${esc(ia ? "IA" : nomeDaSecao(s, estado))}</span>${ia ? htmlMarcaDaIa(marca) : ""}${semIa ? '<span class="ia-brilho" aria-hidden="true"></span>' : ""}</button>`;
  };
  const porId = (id: SecaoEspaco) => TODAS_AS_SECOES.find((s) => s.id === id);
  const apps = `<button type="button" class="espaco-item" data-act="navegar" data-tela="conectores">${ICONE_APPS}<span>Apps</span></button>`;
  const grupo = (ids: readonly (SecaoEspaco | "apps")[]) => ids.map((id) => (id === "apps" ? apps : ((s) => (s ? item(s) : ""))(porId(id)))).join("");
  const noMenu = new Set(GRUPOS_DO_MENU.flat());
  // Decisão do Marlon (rodada 2): Agentes, Rotinas, Sobre e Feedback ficam no fim, depois do divisor.
  const resto = SECOES_ESPACO.filter((s) => !noMenu.has(s.id)).map(item).join("");
    const casca = !!extras.workspaceTime?.casca;
  // As seções do workspace moram só na casca dele (o seletor abre): nas Configurações pessoais elas não aparecem.
  const grupos = GRUPOS_DO_MENU.map(grupo).filter(Boolean);
  // B02 (Paper 254 J1-1): a casca do workspace tem quatro destinos e nenhuma busca; "Geral" é Ajustes › Workspace.
  const nav = casca
    ? grupo(["workspace", "pessoas", "aprovacoes", "apps"])
    : `${grupos.join('<span class="espaco-nav-espaco" aria-hidden="true"></span>')}<span class="espaco-nav-sep" role="separator"></span>${resto}`;
  const busca = casca ? "" : `<label class="cfg-busca"><span aria-hidden="true"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/></svg></span><input id="busca-ajustes" type="search" data-manter-foco="busca-ajustes" placeholder="Buscar ajustes" aria-label="Buscar ajustes" autocomplete="off" spellcheck="false" value="${esc(extras.buscaAjustes ?? "")}" /></label>`;
  return `<div class="espaco cfg-espaco cfg-modal${casca ? " wsp-casca" : ""}" role="dialog" aria-modal="true" aria-labelledby="espaco-titulo">
    <nav class="espaco-nav" aria-label="${casca ? "Seções dos ajustes do workspace" : "Seções das Configurações"}">
      <h1 id="espaco-titulo" class="sr-only">${casca ? "Ajustes do workspace" : "Configurações"}</h1>
      ${busca}
      <div class="espaco-itens">${nav}</div>
    </nav>
    <main class="espaco-conteudo"><div class="cfg-modal-topo"><button type="button" class="espaco-voltar cfg-fechar" data-act="fechar-espaco" aria-keyshortcuts="Escape" aria-label="Fechar as Configurações e voltar para ${esc(volta.rotulo)}" title="Fechar (Esc)"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div>${extras.buscaAjustes?.trim() && !casca ? renderBuscaAjustes(extras.buscaAjustes) : conteudo(estado, secao, avisos, extras)}</main>
  </div>`;
}

/**
 * NOD-383 (critério 3, Gil itens 1-3): no celular as Configurações são uma lista agrupada, estilo Ajustes — a Conta (avatar,
 * nome e e-mail), as quatro do meio e Feedback por último —, e cada seção abre em tela cheia com o ‹ que volta para a lista.
 * A lista volta para onde a pessoa estava. Sem abas, sem atalho de teclado.
 */
function renderEspacoCelular(estado: Estado, avisos: EstadoAvisos, volta: Volta, extras: ExtrasEspaco): string {
  const esp = estado.espaco;
  const secao = esp?.secao ?? "geral";
  if (esp?.lista) {
    return `<div class="espaco cfg-espaco cfg-celular cfg-lista-tela" role="dialog" aria-modal="true" aria-labelledby="espaco-titulo">
      <div class="cfg-topo"><button type="button" class="espaco-voltar cfg-redondo" data-act="fechar-espaco" aria-label="Voltar para ${esc(volta.rotulo)}">${ICONE.voltar}</button></div>
      <main class="espaco-conteudo cfg-lista-secoes">
        <h1 id="espaco-titulo" class="cfg-titulo-grande">Configurações</h1>
        ${listaDeSecoes(estado, extras)}
      </main>
    </div>`;
  }
  const achada = TODAS_AS_SECOES.find((s) => s.id === secao);
  const nome = achada ? nomeDaSecao(achada, estado) : "Configurações";
  const corpo = comSaibaMais({ celular: true, abertos: estado.configUi.abertos }, () => conteudo(estado, secao, avisos, extras, true));
  return `<div class="espaco cfg-espaco cfg-celular cfg-secao-tela" role="dialog" aria-modal="true" aria-labelledby="espaco-titulo">
    <div class="cfg-topo"><button type="button" class="espaco-voltar cfg-redondo" data-act="cfg-lista" aria-label="Voltar para Configurações">${ICONE.voltar}</button><h1 id="espaco-titulo" class="cfg-topo-tit">${esc(nome)}</h1></div>
    <main class="espaco-conteudo" data-secao-aberta="${secao}">${corpo}</main>
  </div>`;
}

/** A lista do celular: cada linha é ícone de traço, título, no máximo um valor curto e ›; nada embaixo do título. */
function listaDeSecoes(estado: Estado, extras: ExtrasEspaco): string {
  const linha = (s: (typeof SECOES_ESPACO)[number], valor = "") => `<button type="button" class="cfg-item" data-act="secao-espaco" data-secao="${s.id}"><span class="cfg-item-ic" aria-hidden="true">${s.icone}</span><span class="cfg-item-nome">${esc(nomeDaSecao(s, estado))}</span>${valor ? `<span class="cfg-item-valor">${esc(valor)}</span>` : ""}<span class="cfg-item-seta" aria-hidden="true">${ICONE.seta}</span></button>`;
  const secao = (id: SecaoEspaco) => TODAS_AS_SECOES.find((s) => s.id === id)!;
  const c = extras.conta;
  const quem = c.nome ?? c.email ?? "Você";
  const conta = `<button type="button" class="cfg-item cfg-item-conta" data-act="secao-espaco" data-secao="conta"><span class="mc-av mc-av-g" aria-hidden="true">${esc(iniciaisDeQuem(c.nome, c.email))}</span><span class="cfg-item-nome"><b>${esc(quem)}</b>${c.nome && c.email ? `<small>${esc(c.email)}</small>` : ""}</span><span class="cfg-item-seta" aria-hidden="true">${ICONE.seta}</span></button>`;
  const maquinas = estado.maquinas ? String(estado.maquinas.maquinas.length) : "";
  const agentes = estado.frota ? String(botsDaPessoa(estado).length) : "";
  const grupo = (html: string) => `<div class="cfg-grupo">${html}</div>`;
  // Toda seção de SECOES_ESPACO entra aqui (a emenda da ADR-094 manda reverter se uma ficar de fora): a Conta no topo, o
  // Feedback sozinho embaixo, as outras no meio, na ordem do desktop.
  const valores: Partial<Record<SecaoEspaco, string>> = { conexao: extras.conexao ?? "", maquinas, agentes, rotinas: valorDaAgenda(estado) };
  const meio = SECOES_ESPACO.filter((s) => s.id !== "conta" && s.id !== "feedback").map((s) => linha(s, valores[s.id])).join("");
  // B02 no celular: a casca do workspace lista só as quatro seções dele (Apps abre a tela dos apps, como no computador).
  if (extras.workspaceTime?.casca) {
    const apps = `<button type="button" class="cfg-item" data-act="navegar" data-tela="conectores"><span class="cfg-item-ic" aria-hidden="true">${ICONE_APPS}</span><span class="cfg-item-nome">Apps</span><span class="cfg-item-seta" aria-hidden="true">${ICONE.seta}</span></button>`;
    return `<nav aria-label="Seções dos ajustes do workspace">${grupo(linha(secao("workspace")) + linha(secao("pessoas")) + linha(secao("aprovacoes")) + apps)}</nav>`;
  }
  return `<nav aria-label="Seções das Configurações">${grupo(conta)}${grupo(meio)}${grupo(linha(secao("feedback")))}</nav>`;
}

function conteudo(estado: Estado, secao: SecaoEspaco, avisos: EstadoAvisos, extras: ExtrasEspaco, celular = false): string {
  switch (secao) {
    case "conta":
      return extras.contaPagina !== null ? renderContaPagina(extras.contaPagina) : renderConta(extras.conta, celular);
    case "geral":
      return renderGeral({
        tema: extras.tema,
        avisos,
        modoDev: estado.modoDev.ligado,
        experimentos: estado.experimentos,
        quadroLiberado: estado.quadroLiberado ?? false,
        ...(extras.balaoCor !== undefined ? { balaoCor: extras.balaoCor } : {}),
        ...(extras.sons ? { sons: extras.sons } : {}),
        ...(estado.sessao ? { mcp: { tokens: estado.mcpTokens, emitido: estado.mcpTokenEmitido } } : {}),
      }, estado.configUi, celular);
    case "conexao":
      return renderProvedores(estado);
    case "maquinas":
      return `${renderSecaoMaquinas(estado)}${htmlAjustesSeuComputador({ dados: estado.seuComputador, permissoes: extras.permissoesSeuComputador ?? null, bots: (estado.frota?.agentes ?? []).filter((a) => a.ownerId === estado.sessao?.pessoaId).map((a) => ({ id: a.id, nome: a.nome })) })}${extras.mac ? htmlAjustesDoMac(extras.mac) : ""}`;
    case "computador":
      return renderSecaoComputador(estado, avisoRecriadoDispensado());
    case "agentes":
      return renderAgentes(estado);
    case "aprovacoes":
      return extras.aprovacoes?.() ?? '<section class="cfg-secao"><h2>Aprovações</h2><p class="lc-vazio">Carregando…</p></section>';
    case "rotinas":
      return renderAgendaRotinas(estado, celular);
    case "cofre":
      return extras.cofre?.() ?? '<section class="cfg-secao"><h2>Cofre</h2><p class="lc-nota">Abrindo o cofre…</p></section>';
    case "feedback":
      return renderRelatos(estado);
    case "sobre":
      return extras.sobre?.() ?? renderSobre(null, false, Date.now());
    case "workspace":
      return extras.workspaceTime?.workspace() ?? '<section class="cfg-secao"><h2>Workspace</h2><p class="lc-nota">Este é o seu Pessoal: ele não tem ajustes de workspace.</p></section>';
    case "pessoas":
      return extras.workspaceTime?.pessoas() ?? '<section class="cfg-secao"><h2>Pessoas</h2><p class="lc-nota">No Pessoal só tem você. Crie um workspace para convidar pessoas.</p></section>';
  }
}

/** Máquinas: a lista única (com Este Mac e as chaves dentro). O computador do bot mora em Computador (especificação D, item 7). */
function renderSecaoMaquinas(estado: Estado): string {
  return renderMaquinas(estado);
}

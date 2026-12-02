import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppSlack, EstadoSlack } from "../../../src/contracts/slack.ts";
import type { PonteSlackNoApp, ResultadoSlackNoApp } from "../../../src/contracts/desktop-conta-app.ts";
import { TEXTO_SLACK_SO_COMPARTILHADO as TEXTO_DO_DOMINIO } from "../../../src/domain/slack/onde-roda.ts";
import { TABELA_ERROS } from "../../../src/adapters/http/erros.ts";
import { estadoInicial } from "../../../web/estado/reducer.ts";
import { ErroApi } from "../../../web/lib/erro-api.ts";
import {
  avisoDoRetorno, configDoSlack, erroDoToken, lerRetornoDoSlack, limparRetornoDoSlack, registrarSlack, retornoComoConsulta, telaDoSlack,
  TEXTO_SLACK_SO_COMPARTILHADO, type ApiSlack, type ConfigSlackDto, type JanelaSlack, type LoopbackDoSlack, type TelaSlack, type VistaSlackDto,
} from "../../../web/lib/slack.ts";
import { renderDetalhes } from "../../../web/telas/detalhes.ts";
import { cartaoDoToken, LINK_APPS_SLACK, secaoSlack } from "../../../web/telas/slack.ts";

/**
 * ADR-200 (ADA-318): a seção "Slack" de Ajustes do bot. Some com a flag desligada, no servidor local só diz o que fazer,
 * mostra o que dá para fazer em cada estado do app, o cartão de 3 passos do token (que nunca vai ao estado nem ao
 * console) e trata a volta do OAuth (`?bot=&slack=`).
 */
const BOT = "00000000-0000-4000-8000-0000000000e1";
const bot = { id: BOT, nome: "Elis" };
const AVISO_D8 = "No Slack, Elis responde com o que sabe e pesquisa na web, sem usar os seus apps (Gmail, Drive…), o cofre nem o computador, para nada seu aparecer num canal.";
const ligada: ConfigSlackDto = { disponivel: true, ligado: true, temConfiguracao: true };

const app = (estado: EstadoSlack, x: Partial<AppSlack> = {}): AppSlack => ({
  id: "app-1", agenteId: BOT, estado, prefixo: "abcd1234", appId: "A01", teamId: "T01", teamNome: "Acme", botUserId: "U0BOT", clientId: "1.2",
  instaladoPor: "U0DONA", escopos: [], quemFala: "so_eu", ondeFala: "workspace", modoResposta: "so_mencoes", pedidoAdminEm: null, ultimoEventoEm: null, criadoEm: 0, ...x,
});
const vista = (x: Partial<VistaSlackDto> = {}): VistaSlackDto => ({ disponivel: true, aviso: AVISO_D8, app: null, texto: null, canais: [], pessoas: [], conversas: 0, pedidos: [], ligado: true, ...x });
const tela = (x: Partial<TelaSlack> = {}): TelaSlack => ({ vista: vista(), erroLeitura: false, pedirToken: false, erroToken: null, erro: null, ocupado: null, link: null, canais: null, lidoEm: 1, ...x });
const comApp = (estado: EstadoSlack, texto: string, x: Partial<AppSlack> = {}, v: Partial<VistaSlackDto> = {}) => tela({ vista: vista({ app: app(estado, x), texto, ...v }) });
const botoes = (html: string) => [...html.matchAll(/<button[^>]*data-act="([^"]+)"[^>]*>([^<]*)<\/button>/g)].map((m) => `${m[1]}:${m[2]}`);

describe("a seção Slack de Ajustes do bot (ADR-200)", () => {
  it("flag desligada (na configuração ou na vista) ou configuração ainda não lida: nada do Slack", () => {
    expect(secaoSlack(null, tela(), bot)).toBe("");
    expect(secaoSlack({ ...ligada, ligado: false }, tela(), bot)).toBe("");
    expect(secaoSlack(ligada, tela({ vista: vista({ ligado: false }) }), bot)).toBe("");
  });

  it("servidor local (D2): só a frase do domínio, sem botão", () => {
    expect(TEXTO_SLACK_SO_COMPARTILHADO).toBe(TEXTO_DO_DOMINIO);
    expect(TABELA_ERROS.slack_so_compartilhado.mensagem).toBe(TEXTO_DO_DOMINIO);
    for (const html of [secaoSlack({ ...ligada, disponivel: false }, null, bot), secaoSlack(ligada, tela({ vista: vista({ disponivel: false }) }), bot)]) {
      expect(html).toContain(TEXTO_DO_DOMINIO);
      expect(html).not.toContain("<button");
      expect(html).toContain('<h3 id="slk-t-00000000-0000-4000-8000-0000000000e1">Slack</h3>');
    }
  });

  it("lendo, a seção diz Carregando; a leitura que falhou oferece Tentar de novo", () => {
    expect(secaoSlack(ligada, null, bot)).toContain('role="status">Carregando…');
    expect(botoes(secaoSlack(ligada, tela({ vista: null, erroLeitura: true }), bot))).toEqual(["slack-reler:Tentar de novo"]);
  });

  it("sem app: o aviso D8 e 'Levar ao Slack'; levando, o botão fica ocupado", () => {
    const html = secaoSlack(ligada, tela(), bot);
    expect(html).toContain(AVISO_D8);
    expect(botoes(html)).toEqual(["slack-levar:Levar ao Slack"]);
    expect(html.indexOf(AVISO_D8)).toBeLessThan(html.indexOf("Levar ao Slack"));
    const levando = secaoSlack(ligada, tela({ ocupado: "levar" }), bot);
    expect(levando).toContain('disabled aria-busy="true">Levando ao Slack…');
  });

  it("cada estado do app: o texto do servidor e o que dá para fazer nele", () => {
    const criando = secaoSlack(ligada, comApp("criando", "Criando o app de Elis no Slack…"), bot);
    expect(criando).toContain('<p class="slk-estado" role="status">Criando o app de Elis no Slack…</p>');
    expect(botoes(criando)).toEqual([]);
    expect(botoes(secaoSlack(ligada, comApp("aguardando_instalacao", "Falta instalar Elis no workspace."), bot))).toEqual(["slack-levar:Instalar no Slack", "slack-pedido-admin:Pedi ao admin"]);
    const pendente = secaoSlack(ligada, comApp("pendente_admin", "Pedido enviado ao admin do Slack em 01/12/2026."), bot);
    expect(pendente).toContain("Pedido enviado ao admin do Slack em 01/12/2026.");
    expect(botoes(pendente)).toEqual(["slack-pedido-admin:Reenviar pedido"]);
    expect(botoes(secaoSlack(ligada, comApp("erro", "O Slack recusou a última tentativa. Tente de novo."), bot))).toEqual(["slack-levar:Tentar de novo"]);
    expect(botoes(secaoSlack(ligada, comApp("negado", "O admin do Slack não aprovou o app."), bot))).toEqual(["slack-levar:Tentar de novo"]);
    expect(botoes(secaoSlack(ligada, comApp("removido_no_slack", "Elis foi removido do Slack. Leve de novo quando quiser."), bot))).toEqual(["slack-levar:Levar de novo"]);
  });

  it("revisão: o app preso em 'criando' (o levar morreu no meio) oferece Tentar de novo, em vez de ficar parado", () => {
    const preso = secaoSlack(ligada, comApp("criando", "A criação do app no Slack parou no meio. Tente de novo.", {}, { criandoPreso: true }), bot);
    expect(preso).toContain("parou no meio");
    expect(botoes(preso)).toEqual(["slack-levar:Tentar de novo"]);
  });

  it("a aba do Slack que não abriu: o link para abrir, em outra aba e sem opener", () => {
    const t = { ...comApp("aguardando_instalacao", "Falta instalar Elis no workspace."), link: "https://slack.com/oauth/v2/authorize?client_id=1.2&state=x" };
    expect(secaoSlack(ligada, t, bot)).toContain('<a href="https://slack.com/oauth/v2/authorize?client_id=1.2&amp;state=x" target="_blank" rel="noopener noreferrer">Abrir o Slack</a>');
  });

  it("conectado: workspace, quem fala, onde, quando responde, conversas e 'Tirar do Slack'", () => {
    const html = secaoSlack(ligada, comApp("conectado", "Elis está no Slack. Chame com @Elis num canal ou por DM.", { quemFala: "escolhidas", modoResposta: "seguir_thread" }, { conversas: 3, pessoas: [{ slackUserId: "U0D", nome: "Daniel", pessoaNodId: null, liberadaEm: 0 }] }), bot);
    expect(html).toContain("Elis está no Slack. Chame com @Elis num canal ou por DM.");
    expect(html).toContain('<span class="gv-meta">Acme</span>');
    expect(html).toContain('aria-label="Quem fala com Elis no Slack" data-act-change="slack-quem" data-agente="00000000-0000-4000-8000-0000000000e1"');
    expect(html).toMatch(/<option value="so_eu">Só eu<\/option><option value="escolhidas" selected>Pessoas escolhidas<\/option><option value="time">O time todo<\/option>/);
    expect(html).toMatch(/<option value="workspace" selected>Todo o workspace<\/option><option value="alguns_canais">Alguns canais<\/option>/);
    expect(html).toMatch(/<option value="so_mencoes">Só quando mencionado<\/option><option value="seguir_thread" selected>Segue a thread<\/option>/);
    expect(html).toContain("3 conversas");
    expect(html).toContain("Também falam com Elis: Daniel.");
    expect(botoes(html)).toEqual(["slack-remover:Tirar do Slack"]);
  });

  it("alguns canais: os escolhidos, 'Escolher canais' e a lista do workspace com os que valem marcados", () => {
    const base = comApp("conectado", "Elis está no Slack.", { ondeFala: "alguns_canais" }, { canais: [{ canalId: "C01", nome: "vendas", privado: false }] });
    const fechada = secaoSlack(ligada, base, bot);
    expect(fechada).toContain("Canais: #vendas.");
    expect(botoes(fechada)).toContain("slack-canais-abrir:Escolher canais");
    expect(secaoSlack(ligada, comApp("conectado", "x", { ondeFala: "alguns_canais" }), bot)).toContain("Nenhum canal escolhido: Elis só responde por mensagem direta.");
    expect(secaoSlack(ligada, { ...base, canais: { lista: null, erro: false } }, bot)).toContain('role="status">Lendo os canais…');
    const aberta = secaoSlack(ligada, { ...base, canais: { lista: [{ id: "C01", nome: "vendas", privado: false }, { id: "G02", nome: "diretoria", privado: true }], erro: false } }, bot);
    expect(aberta).toContain("<legend>Canais em que Elis responde</legend>");
    expect(aberta).toContain('value="C01" data-nome="vendas" data-privado="false" checked /> #vendas');
    expect(aberta).toContain('value="G02" data-nome="diretoria" data-privado="true" /> #diretoria <small class="mudo">privado</small>');
    expect(botoes(aberta)).toEqual(expect.arrayContaining(["slack-canais-salvar:Salvar canais", "slack-canais-cancelar:Cancelar"]));
    expect(botoes(aberta)).not.toContain("slack-canais-abrir:Escolher canais");
    expect(secaoSlack(ligada, { ...base, canais: { lista: null, erro: true } }, bot)).toContain('role="alert">Não deu para ler os canais do Slack.');
  });

  it("C2: '<nome> quer falar com <bot>', com 'Só para <nome>' e 'Liberar para o time'", () => {
    const html = secaoSlack(ligada, comApp("conectado", "x", {}, { pedidos: [{ slackUserId: "U0DANIEL", nome: "Daniel", em: 1 }] }), bot);
    expect(html).toContain('<ul class="slk-pedidos" aria-label="Pedidos para falar com Elis">');
    expect(html).toContain("<b>Daniel</b> quer falar com Elis");
    expect(html).toContain('data-act="slack-liberar" data-agente="00000000-0000-4000-8000-0000000000e1" data-para="pessoa" data-usuario="U0DANIEL" data-nome="Daniel">Só para Daniel</button>');
    expect(html).toContain('data-para="time">Liberar para o time</button>');
  });

  it("o erro de uma ação fica na seção, como alerta", () => {
    expect(secaoSlack(ligada, tela({ erro: "O Slack não aceitou o pedido. Tente de novo em instantes." }), bot)).toContain('<p class="slk-erro" role="alert">O Slack não aceitou o pedido. Tente de novo em instantes.</p>');
  });

  it("o cartão do token: 3 passos, o link direto, campo de senha e Guardar; o erro descreve o campo", () => {
    const html = cartaoDoToken({ erroToken: null, ocupado: null }, bot);
    expect(LINK_APPS_SLACK).toBe("https://api.slack.com/apps");
    expect(html.match(/<li>/g)).toHaveLength(3);
    expect(html).toContain('<li>Abra <a href="https://api.slack.com/apps" target="_blank" rel="noopener noreferrer">api.slack.com/apps</a></li>');
    expect(html).toContain("<li>Em <b>Your App Configuration Tokens</b>, clique em <b>Generate Token</b> e escolha o workspace</li>");
    expect(html).toContain('<label for="slk-token-v-00000000-0000-4000-8000-0000000000e1">Copie o <b>Refresh Token</b> e cole aqui</label>');
    expect(html).toContain('type="password" name="refreshToken" autocomplete="off"');
    expect(html).toContain('<button type="submit" class="bt pri">Guardar</button>');
    expect(html).toContain('data-form="slack-token"');
    const comErro = cartaoDoToken({ erroToken: "Cole o Refresh Token.", ocupado: null }, bot);
    expect(comErro).toContain('aria-describedby="slk-token-erro-00000000-0000-4000-8000-0000000000e1" aria-invalid="true"');
    expect(comErro).toContain('role="alert">Cole o Refresh Token.</p>');
    expect(cartaoDoToken({ erroToken: null, ocupado: "token" }, bot)).toContain('disabled aria-busy="true">Guardando…');
    // Com o cartão aberto, o Levar some (o Guardar é quem leva).
    const secao = secaoSlack(ligada, tela({ pedirToken: true }), bot);
    expect(secao).toContain("Falta o token de configuração do Slack");
    expect(botoes(secao)).toEqual(["slack-token-fechar:Cancelar"]);
  });

  it("o formato do token: vazio, o Access Token no lugar do Refresh, outro texto", () => {
    expect(erroDoToken("  ")).toBe("Cole o Refresh Token.");
    expect(erroDoToken("xoxe.xoxp-1-abc")).toContain("Access Token");
    expect(erroDoToken("xoxb-123")).toContain("começa com xoxe-");
    expect(erroDoToken(" xoxe-1-abcdefghijkl ")).toBeNull();
  });
});

describe("a volta do OAuth do Slack (?bot=&slack=)", () => {
  it("lê o resultado e o bot; valor desconhecido ou sem slack não é volta", () => {
    expect(lerRetornoDoSlack(new URLSearchParams(`bot=${BOT}&slack=conectado`))).toEqual({ agenteId: BOT, resultado: "conectado" });
    expect(lerRetornoDoSlack(new URLSearchParams("slack=recusado"))).toEqual({ agenteId: null, resultado: "recusado" });
    expect(lerRetornoDoSlack(new URLSearchParams("bot=nao-e-uuid&slack=cancelado"))).toEqual({ agenteId: null, resultado: "cancelado" });
    expect(lerRetornoDoSlack(new URLSearchParams("slack=outro"))).toBeNull();
    expect(lerRetornoDoSlack(new URLSearchParams(`bot=${BOT}`))).toBeNull();
  });

  it("limpa slack e bot da URL e deixa o resto; sem slack não mexe", () => {
    const url = new URL(`https://nod.exemplo/?bot=${BOT}&slack=conectado&outro=1#x`);
    expect(limparRetornoDoSlack(url)).toBe(true);
    expect(url.search).toBe("?outro=1");
    expect(url.hash).toBe("#x");
    const semVolta = new URL(`https://nod.exemplo/?bot=${BOT}`);
    expect(limparRetornoDoSlack(semVolta)).toBe(false);
    expect(semVolta.search).toBe(`?bot=${BOT}`);
  });

  it("atravessa o login como consulta e volta igual", () => {
    const r = { agenteId: BOT, resultado: "cancelado" as const };
    expect(lerRetornoDoSlack(new URLSearchParams(retornoComoConsulta(r)))).toEqual(r);
    expect(lerRetornoDoSlack(new URLSearchParams(retornoComoConsulta({ agenteId: null, resultado: "recusado" })))).toEqual({ agenteId: null, resultado: "recusado" });
  });

  it("o aviso curto de cada resultado", () => {
    expect(avisoDoRetorno("conectado", "Elis")).toBe("Elis está no Slack");
    expect(avisoDoRetorno("cancelado", "Elis")).toBe("Instalação cancelada");
    expect(avisoDoRetorno("recusado", null)).toBe("O Slack recusou a instalação. Tente de novo.");
  });
});

// ---- o controlador (web/lib/slack.ts) --------------------------------------------------------------------------------

// Montado em partes: o valor de teste não parece uma chave para o gitleaks (repo público).
const COLADO = ["xoxe", "1", "SEGREDO", "DE", "TESTE"].join("-");

function falsaApi(x: Partial<ApiSlack> = {}): ApiSlack & { chamadas: string[] } {
  const chamadas: string[] = [];
  const ok = { ok: true as const, ids: {} };
  const registrar = <A extends unknown[], R>(nome: string, f: (...a: A) => Promise<R>) => (...a: A) => { chamadas.push(nome); return f(...a); };
  return {
    chamadas,
    slackConfiguracao: registrar("config", x.slackConfiguracao ?? (async () => ligada)),
    guardarConfiguracaoSlack: registrar("guardar", x.guardarConfiguracaoSlack ?? (async () => ok)),
    slackDoBot: registrar("vista", x.slackDoBot ?? (async () => vista())),
    levarAoSlack: registrar("levar", x.levarAoSlack ?? (async () => ({ ok: true as const, ids: { slackAppId: "app-1", estado: "aguardando_instalacao", url: "https://slack.com/oauth/v2/authorize?x=1" } }))),
    pedirAoAdminDoSlack: registrar("admin", x.pedirAoAdminDoSlack ?? (async () => ({ ok: true as const, ids: { slackAppId: "app-1", estado: "pendente_admin", url: "https://slack.com/oauth/v2/authorize?x=2" } }))),
    atualizarNoSlack: registrar("atualizar", x.atualizarNoSlack ?? (async () => ({ ok: true as const, ids: { slackAppId: "app-1", estado: "conectado", url: "https://slack.com/oauth/v2/authorize?x=3" } }))),
    canaisDoSlack: registrar("canais", x.canaisDoSlack ?? (async () => ({ canais: [] }))),
    mudarAcessoSlack: registrar("acesso", x.mudarAcessoSlack ?? (async () => ok)),
    mudarModoSlack: registrar("modo", x.mudarModoSlack ?? (async () => ok)),
    liberarNoSlack: registrar("liberar", x.liberarNoSlack ?? (async () => ok)),
    tirarDoSlack: registrar("tirar", x.tirarDoSlack ?? (async () => ({ ok: true as const, ids: { apagadoNoSlack: "sim" } }))),
  };
}

function montar(api: ApiSlack, o: { janela?: JanelaSlack | null; confirma?: boolean; noApp?: PonteSlackNoApp } = {}) {
  const avisos: string[] = [];
  const erros: unknown[] = [];
  const janela = o.janela === undefined ? { ir: vi.fn(), fechar: vi.fn() } : o.janela;
  const abrirJanela = vi.fn(() => janela);
  const ctl = registrarSlack({
    api: () => api,
    render: () => {},
    avisar: (t) => avisos.push(t),
    aoErro: (e) => erros.push(e),
    abrirJanela,
    confirmar: (_o, fazer) => { if (o.confirma !== false) void fazer(); },
    nomeDoBot: () => "Elis",
    agora: () => 1_000,
    ...(o.noApp ? { noApp: () => o.noApp! } : {}),
  });
  return { ctl, avisos, erros, janela, abrirJanela };
}

afterEach(() => { vi.restoreAllMocks(); });

describe("ADA-338: Levar ao Slack pelo app e o convite Atualizar no Slack", () => {
  const ponte = (resultado: ResultadoSlackNoApp = "conectado"): PonteSlackNoApp & { ir: ReturnType<typeof vi.fn> } => ({
    abrir: vi.fn(async () => ({ porta: 51234, estado: "estado-do-loopback-0001", desafio: "d".repeat(43) })),
    ir: vi.fn(async () => ({ resultado })),
    cancelar: vi.fn(async () => {}),
  });

  it("no app: não reserva aba, pede o link com o loopback e entrega à ponte; conectado avisa '<bot> está no Slack'", async () => {
    const levarAoSlack = vi.fn(async (_id: string, _app?: LoopbackDoSlack) => ({ ok: true as const, ids: { slackAppId: "app-1", estado: "aguardando_instalacao", url: "https://slack.com/oauth/v2/authorize?x=1" } }));
    const api = falsaApi({ levarAoSlack });
    const p = ponte();
    const { ctl, abrirJanela, avisos } = montar(api, { noApp: p });
    await ctl.reler(BOT);
    await ctl.levar(BOT);
    expect(abrirJanela).not.toHaveBeenCalled();
    expect(levarAoSlack).toHaveBeenCalledWith(BOT, { porta: 51234, estado: "estado-do-loopback-0001", desafio: "d".repeat(43) });
    expect(p.ir).toHaveBeenCalledWith("https://slack.com/oauth/v2/authorize?x=1");
    expect(avisos).toContain("Elis está no Slack");
  });

  it("no app: pedido ao admin e Atualizar também vão pela ponte; 'sem_resposta' não avisa nada", async () => {
    const api = falsaApi();
    const p = ponte("sem_resposta");
    const { ctl, avisos } = montar(api, { noApp: p });
    await ctl.reler(BOT);
    await ctl.pedirAoAdmin(BOT);
    await ctl.atualizar(BOT);
    expect(api.chamadas).toEqual(expect.arrayContaining(["admin", "atualizar"]));
    expect(p.ir).toHaveBeenCalledTimes(2);
    expect(avisos).toEqual([]);
  });

  it("revisão: Atualizar sem token de configuração abre o cartão no app conectado e o Guardar retoma o Atualizar (não o Levar)", async () => {
    let semToken = true;
    const atualizarNoSlack = vi.fn(async () => {
      if (semToken) throw new ErroApi(409, "slack_sem_config", "Falta o token de configuração do Slack.");
      return { ok: true as const, ids: { slackAppId: "app-1", estado: "conectado", url: "https://slack.com/oauth/v2/authorize?x=3" } };
    });
    const api = falsaApi({
      atualizarNoSlack,
      slackDoBot: async () => vista({ app: app("conectado"), texto: "Elis está no Slack.", precisaAtualizar: true }),
      guardarConfiguracaoSlack: async () => { semToken = false; return { ok: true as const, ids: {} }; },
    });
    const { ctl, janela } = montar(api);
    await ctl.reler(BOT);
    await ctl.atualizar(BOT);
    const t = telaDoSlack(BOT)!;
    expect(t.pedirToken).toBe(true);
    // O cartão aparece na seção do app conectado (antes, o pedido de token ficava invisível e o botão parava sem dizer nada).
    expect(secaoSlack(ligada, t, bot)).toContain(cartaoDoToken(t, bot));
    expect(await ctl.guardarToken(BOT, "xoxe-1-novo-token-colado-pela-dona-0000")).toBe(true);
    expect(atualizarNoSlack).toHaveBeenCalledTimes(2);
    expect(api.chamadas).not.toContain("levar");
    expect(janela!.ir).toHaveBeenCalledWith("https://slack.com/oauth/v2/authorize?x=3");
  });

  it("o app conectado de antes mostra o convite Atualizar no Slack junto do resto (nada some nem trava)", () => {
    const html = secaoSlack(ligada, comApp("conectado", "Elis está no Slack.", { teamNome: "Acme" }, { precisaAtualizar: true }), bot);
    expect(botoes(html)).toEqual(expect.arrayContaining(["slack-atualizar:Atualizar no Slack", "slack-remover:Tirar do Slack"]));
    expect(html).toContain("Agentes do Slack");
    const sem = secaoSlack(ligada, comApp("conectado", "Elis está no Slack.", { teamNome: "Acme" }), bot);
    expect(botoes(sem)).not.toContain("slack-atualizar:Atualizar no Slack");
  });
});

describe("o controlador da seção Slack", () => {
  it("lê a configuração e a vista; com a flag desligada não lê a vista e a seção some", async () => {
    const api = falsaApi({ slackConfiguracao: async () => ({ ...ligada, ligado: false }) });
    const { ctl } = montar(api);
    await ctl.reler(BOT);
    expect(api.chamadas).toEqual(["config"]);
    expect(configDoSlack()?.ligado).toBe(false);
    expect(secaoSlack(configDoSlack(), telaDoSlack(BOT), bot)).toBe("");
  });

  it("Levar: abre o consentimento na aba reservada no clique e relê a vista", async () => {
    const api = falsaApi();
    const { ctl, janela, abrirJanela } = montar(api);
    await ctl.reler(BOT);
    await ctl.levar(BOT);
    expect(abrirJanela).toHaveBeenCalledTimes(1);
    expect(janela!.ir).toHaveBeenCalledWith("https://slack.com/oauth/v2/authorize?x=1");
    expect(telaDoSlack(BOT)?.link).toBe("https://slack.com/oauth/v2/authorize?x=1");
    expect(api.chamadas).toEqual(["config", "vista", "levar", "vista"]);
  });

  it("Levar sem token de configuração: o cartão abre sem chamar o servidor nem abrir aba", async () => {
    const api = falsaApi({ slackConfiguracao: async () => ({ ...ligada, temConfiguracao: false }) });
    const { ctl, abrirJanela } = montar(api);
    await ctl.reler(BOT);
    await ctl.levar(BOT);
    expect(api.chamadas).not.toContain("levar");
    expect(abrirJanela).not.toHaveBeenCalled();
    expect(telaDoSlack(BOT)?.pedirToken).toBe(true);
  });

  it("409 slack_sem_config no levar: fecha a aba reservada e abre o cartão", async () => {
    const api = falsaApi({ levarAoSlack: async () => { throw new ErroApi(409, "slack_sem_config", "Falta o token de configuração do Slack."); } });
    const { ctl, janela, erros } = montar(api);
    await ctl.reler(BOT);
    await ctl.levar(BOT);
    expect(janela!.fechar).toHaveBeenCalled();
    expect(telaDoSlack(BOT)?.pedirToken).toBe(true);
    expect(erros).toEqual([]);
  });

  it("400 slack_so_compartilhado e 502 slack_recusou: a frase do servidor fica na seção", async () => {
    const frase = TABELA_ERROS.slack_so_compartilhado.mensagem;
    const api = falsaApi({ levarAoSlack: async () => { throw new ErroApi(400, "slack_so_compartilhado", frase); } });
    const { ctl } = montar(api);
    await ctl.reler(BOT);
    await ctl.levar(BOT);
    expect(telaDoSlack(BOT)?.erro).toBe(frase);
    expect(secaoSlack(configDoSlack(), telaDoSlack(BOT), bot)).toContain(`role="alert">${frase}`);
  });

  it("403 numa ação (flag desligada no meio do caminho): a seção some", async () => {
    const api = falsaApi({ levarAoSlack: async () => { throw new ErroApi(403, "nao_permitido", "Sem permissão."); } });
    const { ctl, erros } = montar(api);
    await ctl.reler(BOT);
    await ctl.levar(BOT);
    expect(erros).toEqual([]);
    expect(secaoSlack(configDoSlack(), telaDoSlack(BOT), bot)).toBe("");
  });

  it("Guardar o token: guarda, leva de novo sozinho e o valor nunca fica no estado nem no console", async () => {
    const espioes = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const guardados: string[] = [];
    const api = falsaApi({ slackConfiguracao: async () => ({ ...ligada, temConfiguracao: false }), guardarConfiguracaoSlack: async (v) => { guardados.push(v); return { ok: true, ids: {} }; } });
    const { ctl, janela } = montar(api);
    await ctl.reler(BOT);
    await ctl.levar(BOT);
    expect(await ctl.guardarToken(BOT, `  ${COLADO}  `)).toBe(true);
    expect(guardados).toEqual([COLADO]);
    expect(api.chamadas.slice(-3)).toEqual(["guardar", "levar", "vista"]);
    expect(janela!.ir).toHaveBeenCalledWith("https://slack.com/oauth/v2/authorize?x=1");
    expect(configDoSlack()?.temConfiguracao).toBe(true);
    expect(telaDoSlack(BOT)?.pedirToken).toBe(false);
    expect(JSON.stringify(telaDoSlack(BOT))).not.toContain("SEGREDO");
    for (const e of espioes) expect(e).not.toHaveBeenCalled();
  });

  it("token em formato errado: não sai pedido nem aba; recusado pelo Slack: a aba fecha e o cartão diz", async () => {
    const api = falsaApi({ guardarConfiguracaoSlack: async () => { throw new ErroApi(502, "slack_recusou", "O Slack não aceitou o pedido."); } });
    const { ctl, janela, abrirJanela } = montar(api);
    await ctl.reler(BOT);
    expect(await ctl.guardarToken(BOT, "xoxb-nao-e-esse")).toBe(false);
    expect(api.chamadas).not.toContain("guardar");
    expect(abrirJanela).not.toHaveBeenCalled();
    expect(telaDoSlack(BOT)?.erroToken).toContain("começa com xoxe-");
    expect(await ctl.guardarToken(BOT, COLADO)).toBe(false);
    expect(janela!.fechar).toHaveBeenCalled();
    expect(api.chamadas).not.toContain("levar");
    expect(telaDoSlack(BOT)?.erroToken).toBe("O Slack não aceitou esse token. Gere outro em api.slack.com/apps e cole aqui.");
    expect(JSON.stringify(telaDoSlack(BOT))).not.toContain("SEGREDO");
  });

  it("sem aba (o navegador bloqueou): o link fica na seção", async () => {
    const api = falsaApi({ slackDoBot: async () => vista({ app: app("aguardando_instalacao"), texto: "Falta instalar Elis no workspace." }) });
    const { ctl } = montar(api, { janela: null });
    await ctl.reler(BOT);
    await ctl.pedirAoAdmin(BOT);
    expect(api.chamadas).toContain("admin");
    expect(secaoSlack(configDoSlack(), telaDoSlack(BOT), bot)).toContain('href="https://slack.com/oauth/v2/authorize?x=2"');
  });

  it("C2 e Tirar do Slack: liberar avisa; tirar só depois da confirmação", async () => {
    const liberacoes: unknown[] = [];
    const api = falsaApi({ liberarNoSlack: async (_id, l) => { liberacoes.push(l); return { ok: true, ids: {} }; } });
    const { ctl, avisos } = montar(api);
    await ctl.reler(BOT);
    await ctl.liberar(BOT, { para: "pessoa", slackUserId: "U0DANIEL", nome: "Daniel" });
    await ctl.liberar(BOT, { para: "time" });
    expect(liberacoes).toEqual([{ para: "pessoa", slackUserId: "U0DANIEL", nome: "Daniel" }, { para: "time" }]);
    expect(avisos).toEqual(["Daniel pode falar com Elis", "O time todo pode falar com Elis"]);

    const naoTirou = falsaApi();
    const outro = montar(naoTirou, { confirma: false });
    outro.ctl.remover(BOT);
    await new Promise((r) => setTimeout(r, 0));
    expect(naoTirou.chamadas).not.toContain("tirar");

    const tirar = falsaApi({ tirarDoSlack: async () => ({ ok: true, ids: { apagadoNoSlack: "nao" } }) });
    const confirmado = montar(tirar);
    confirmado.ctl.remover(BOT);
    await new Promise((r) => setTimeout(r, 0));
    expect(tirar.chamadas).toContain("tirar");
    expect(confirmado.avisos[0]).toContain("Elis saiu do Slack. O app ficou no workspace");
  });

  it("Onde › Alguns canais sem canal: abre a escolha; Salvar troca a lista inteira", async () => {
    const mudancas: unknown[] = [];
    const api = falsaApi({
      slackDoBot: async () => vista({ app: app("conectado"), texto: "x" }),
      canaisDoSlack: async () => ({ canais: [{ id: "C01", nome: "vendas", privado: false }] }),
      mudarAcessoSlack: async (_id, m) => { mudancas.push(m); return { ok: true, ids: {} }; },
    });
    const { ctl, avisos } = montar(api);
    await ctl.reler(BOT);
    await ctl.mudarAcesso(BOT, { ondeFala: "alguns_canais" });
    await new Promise((r) => setTimeout(r, 0));
    expect(api.chamadas).toContain("canais");
    expect(telaDoSlack(BOT)?.canais?.lista).toEqual([{ id: "C01", nome: "vendas", privado: false }]);
    await ctl.salvarCanais(BOT, [{ canalId: "C01", nome: "vendas", privado: false }]);
    expect(mudancas).toEqual([{ ondeFala: "alguns_canais" }, { ondeFala: "alguns_canais", canais: [{ canalId: "C01", nome: "vendas", privado: false }] }]);
    expect(telaDoSlack(BOT)?.canais).toBeNull();
    expect(avisos).toEqual(["1 canal escolhido"]);
  });

  it("a volta do OAuth: com a flag, relê o bot e devolve o aviso; sem ela, null", async () => {
    const api = falsaApi();
    const { ctl } = montar(api);
    expect(await ctl.retorno({ agenteId: BOT, resultado: "conectado" })).toBe("Elis está no Slack");
    expect(api.chamadas).toEqual(["config", "vista"]);
    const desligada = montar(falsaApi({ slackConfiguracao: async () => ({ ...ligada, ligado: false }) }));
    expect(await desligada.ctl.retorno({ agenteId: BOT, resultado: "conectado" })).toBeNull();
  });
});

describe("Ajustes do bot mostra a seção Slack só à dona", () => {
  const agente = { id: BOT, tenantId: "t", ownerId: "p", nome: "Elis", titulo: "", descricao: "", descricaoEstado: "", cor: "c-black", forma: "quadrado", conversaId: "c1", confirmado: true, fixado: false, oculto: false, naoLido: false, secao: null } as never;
  const ajustes = (pessoaId: string) => renderDetalhes({
    ...estadoInicial, agora: 1, sessao: { tenantId: "t", pessoaId }, tela: { tipo: "conversa", conversaId: "c1", agenteId: BOT },
    frota: { agentes: [agente], negacoes: [] }, gaveta: { agenteId: BOT, nivel: { tipo: "ajustes" } },
  } as never);

  it("dona com a flag: a seção; outra pessoa: nada; flag desligada: nada", async () => {
    const { ctl } = montar(falsaApi());
    await ctl.reler(BOT);
    expect(ajustes("p")).toContain('<h3 id="slk-t-00000000-0000-4000-8000-0000000000e1">Slack</h3>');
    expect(ajustes("p")).toContain("Levar ao Slack");
    expect(ajustes("outra")).not.toContain("slk-t-");
    const desligada = montar(falsaApi({ slackConfiguracao: async () => ({ ...ligada, ligado: false }) }));
    await desligada.ctl.reler(BOT);
    expect(ajustes("p")).not.toContain("slk-t-");
    expect(ajustes("p")).not.toContain("Slack");
  });
});

import type { AppSlack, CanalSlack, ModoResposta, OndeFala, PessoaSlack, QuemFala } from "../../src/contracts/slack.ts";
import type { RespostaMutacao } from "../../src/contracts/api.ts";
import type { PonteSlackNoApp, ResultadoSlackNoApp } from "../../src/contracts/desktop-conta-app.ts";
import { ErroApi } from "./erro-api.ts";

/**
 * ADR-200 (ADA-318): o bot no Slack, na seção "Slack" de Ajustes do bot. O estado mora fora do reducer, como o das
 * Habilidades (web/lib/habilidades.ts): o nível Ajustes (web/telas/detalhes.ts) é puro e lê `telaDoSlack`; a primeira
 * leitura é pedida por `pedirSlack` e o controlador registrado pelo main.ts busca e redesenha.
 *
 * Tudo some com a flag remota `canal.slack` desligada (`ligado` falso na configuração ou na vista, ou 403 numa ação).
 * O token de configuração colado vai do campo direto ao POST: não entra no estado, em log nem no console.
 */

/** GET slack/configuracao. */
export type ConfigSlackDto = { disponivel: boolean; ligado: boolean; temConfiguracao: boolean };
/** C2: quem pediu para falar com o bot no Slack (o nome vem do Slack na hora; sem ele, o id). */
export type PedidoSlackDto = { slackUserId: string; nome: string; em: number };
/** GET slack/bots/:id. `app` nulo: o bot ainda não foi levado (ou o bot é de outra pessoa). */
export type VistaSlackDto = {
  disponivel: boolean;
  /** D8: o que o bot deixa de usar no Slack, pronto do servidor. */
  aviso: string;
  app: AppSlack | null;
  /** O texto do estado do app, pronto do servidor (textoDoEstado). */
  texto: string | null;
  canais: CanalSlack[];
  pessoas: PessoaSlack[];
  conversas: number;
  pedidos: PedidoSlackDto[];
  ligado: boolean;
  /** O app ficou em `criando` (o levar morreu no meio): a seção oferece tentar de novo. */
  criandoPreso?: boolean;
  /** ADA-338: o app conectado é de antes do agente de IA: a seção mostra o convite "Atualizar no Slack" (nada trava). */
  precisaAtualizar?: boolean;
};
/** GET slack/bots/:id/canais: os canais do workspace que o bot enxerga. */
export type CanalDoWorkspace = { id: string; nome: string; privado: boolean };
/** POST levar / pedido-admin: `url` é o consentimento do Slack (abre em outra aba). */
export type RespostaLevarSlack = { ok: true; ids: { slackAppId: string; estado: string; url?: string } };
/** ADA-338: pelo app do Mac/Windows, o loopback que o processo principal abriu e o desafio da prova deste pedido. */
export type LoopbackDoSlack = { porta: number; estado: string; desafio: string };
export type MudancaAcessoSlack = { quemFala?: QuemFala; ondeFala?: OndeFala; canais?: CanalSlack[]; pessoas?: { slackUserId: string; nome: string }[] };
export type LiberacaoSlack = { para: "time" } | { para: "pessoa"; slackUserId: string; nome: string };

/** As chamadas que a seção usa (web/lib/api.ts). */
export type ApiSlack = {
  slackConfiguracao(): Promise<ConfigSlackDto>;
  guardarConfiguracaoSlack(refreshToken: string): Promise<RespostaMutacao>;
  slackDoBot(agenteId: string): Promise<VistaSlackDto>;
  levarAoSlack(agenteId: string, app?: LoopbackDoSlack): Promise<RespostaLevarSlack>;
  pedirAoAdminDoSlack(agenteId: string, app?: LoopbackDoSlack): Promise<RespostaLevarSlack>;
  /** ADA-338: "Atualizar no Slack" (manifesto com o agente de IA) devolve o link de reinstalação. */
  atualizarNoSlack(agenteId: string, app?: LoopbackDoSlack): Promise<RespostaLevarSlack>;
  canaisDoSlack(agenteId: string): Promise<{ canais: CanalDoWorkspace[] }>;
  mudarAcessoSlack(agenteId: string, mudanca: MudancaAcessoSlack): Promise<RespostaMutacao>;
  mudarModoSlack(agenteId: string, modo: ModoResposta): Promise<RespostaMutacao>;
  liberarNoSlack(agenteId: string, liberacao: LiberacaoSlack): Promise<RespostaMutacao>;
  tirarDoSlack(agenteId: string): Promise<RespostaMutacao>;
};

/**
 * A aba do consentimento, reservada DENTRO do clique (fora do gesto o navegador bloqueia a janela). Some se a resposta não
 * trouxer `url`. Nula: o navegador não deixou abrir; a seção mostra o link para a pessoa abrir.
 */
export type JanelaSlack = { ir(url: string): void; fechar(): void };

export type OcupadoSlack = "levar" | "token" | "admin" | "atualizar" | "acesso" | "modo" | "liberar" | "canais" | "remover";

/** O que a seção desenha de um bot. */
export type TelaSlack = {
  vista: VistaSlackDto | null;
  /** A última leitura da vista falhou (rede, servidor). */
  erroLeitura: boolean;
  /** O cartão de 3 passos do token de configuração está aberto. */
  pedirToken: boolean;
  /** O porquê de o token não ter sido guardado (formato, o Slack recusou). */
  erroToken: string | null;
  /** O erro da última ação, com a frase da tabela do servidor (slack_so_compartilhado, slack_recusou). */
  erro: string | null;
  ocupado: OcupadoSlack | null;
  /** O link de consentimento da última tentativa: a seção o mostra caso a aba não tenha aberto. */
  link: string | null;
  /** A escolha de canais aberta: a lista do workspace (null = lendo) e se a leitura falhou. */
  canais: { lista: CanalDoWorkspace[] | null; erro: boolean } | null;
  lidoEm: number;
  /** A janela própria do Slack (Opção A, Paper A2/D1) está aberta. */
  janela?: boolean;
  /** A2: quem pode falar, escolhido antes de levar; vale assim que o app existe (PATCH acesso logo depois do levar). */
  quemAoLevar?: QuemFala;
};

/** D2: a frase de src/domain/slack/onde-roda.ts (a web só importa tipos de src; o teste confere que é a mesma). */
export const TEXTO_SLACK_SO_COMPARTILHADO =
  "O Slack precisa de um endereço público para receber as mensagens. Use o nod pelo navegador, onde o seu bot fica " +
  "sempre ligado, ou conecte este Mac a ele em Ajustes › Servidor.";

/** Releitura da vista quando Ajustes é redesenhado (os pedidos C2 chegam sem frame SSE). definido em 2026-12-01. */
export const RELER_SLACK_MS = 30_000;

/** A2 (Paper): "O time todo" vem marcado; a dona troca antes de continuar. */
export const QUEM_AO_LEVAR_PADRAO: QuemFala = "time";

const ESTADOS_ESPERANDO = new Set(["criando", "aguardando_instalacao", "pendente_admin"]);

let config: ConfigSlackDto | null = null;
const telas = new Map<string, TelaSlack>();
let versao = 0;
let controlador: ControladorSlack | null = null;

/** Muda a cada mudança da seção: entra nos extras da lembrança do painel do bot (web/lib/gaveta-render.ts). */
export function versaoDoSlack(): number {
  return versao;
}

/** A configuração lida (null = ainda não chegou ou falhou: a seção não aparece). */
export function configDoSlack(): ConfigSlackDto | null {
  return config;
}

/** O que o nível Ajustes lê (null = ainda não pediu). */
export function telaDoSlack(agenteId: string): TelaSlack | null {
  return telas.get(agenteId) ?? null;
}

/** O nível Ajustes chama ao desenhar: lê a vista uma vez por bot e de novo depois de RELER_SLACK_MS. */
export function pedirSlack(agenteId: string): void {
  controlador?.pedir(agenteId);
}

/** A flag (ou o modo do servidor) diz se a seção existe; `false` some com tudo. */
export function slackLigado(c: ConfigSlackDto | null, t: TelaSlack | null): boolean {
  if (!c?.ligado) return false;
  return t?.vista ? t.vista.ligado : true;
}

const VAZIA: TelaSlack = { vista: null, erroLeitura: false, pedirToken: false, erroToken: null, erro: null, ocupado: null, link: null, canais: null, lidoEm: 0 };

/** A volta do OAuth (`/?bot=<id>&slack=…`, src/adapters/http/rotas/slack.ts). */
export type ResultadoRetornoSlack = "conectado" | "cancelado" | "recusado";
export type RetornoSlack = { agenteId: string | null; resultado: ResultadoRetornoSlack };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Lê `?bot=&slack=`; null sem `slack` (ou com um valor que o servidor não manda). Bot fora de uuid vira null. */
export function lerRetornoDoSlack(params: URLSearchParams): RetornoSlack | null {
  const r = params.get("slack");
  if (r !== "conectado" && r !== "cancelado" && r !== "recusado") return null;
  const bot = params.get("bot");
  return { agenteId: bot && UUID.test(bot) ? bot.toLowerCase() : null, resultado: r };
}

/** Tira `slack` e `bot` da URL (só quando `slack` veio: `bot` sozinho não é da volta do Slack). Devolve se mudou. */
export function limparRetornoDoSlack(url: URL): boolean {
  if (!url.searchParams.has("slack")) return false;
  url.searchParams.delete("slack");
  url.searchParams.delete("bot");
  return true;
}

/** A volta como consulta (`slack=…&bot=…`), para atravessar o login na sessionStorage e voltar por `lerRetornoDoSlack`. */
export function retornoComoConsulta(r: RetornoSlack): string {
  const p = new URLSearchParams({ slack: r.resultado });
  if (r.agenteId) p.set("bot", r.agenteId);
  return p.toString();
}

/** O aviso curto da volta. */
export function avisoDoRetorno(resultado: ResultadoRetornoSlack, nomeDoBot: string | null): string {
  if (resultado === "conectado") return nomeDoBot ? `${nomeDoBot} está no Slack` : "O bot está no Slack";
  if (resultado === "cancelado") return "Instalação cancelada";
  return "O Slack recusou a instalação. Tente de novo.";
}

/**
 * ADA-338: o aviso do Levar/Instalar/Atualizar pelo app. `sem_resposta` (a pessoa fechou a aba, clicou de novo ou o
 * pedido ao admin ainda não saiu) não avisa nada: a seção relê e mostra o estado.
 */
export function avisoDoApp(resultado: ResultadoSlackNoApp, nomeDoBot: string | null): string | null {
  if (resultado === "conectado" || resultado === "cancelado" || resultado === "recusado") return avisoDoRetorno(resultado, nomeDoBot);
  if (resultado === "falhou") return "Não deu para concluir a instalação no Slack. Tente de novo.";
  return null;
}

/** O porquê do token recusado, em palavras (o valor nunca entra aqui). */
export function erroDoToken(valor: string): string | null {
  const v = valor.trim();
  if (!v) return "Cole o Refresh Token.";
  if (v.startsWith("xoxe.")) return "Esse é o Access Token. Copie o Refresh Token, o que começa com xoxe-.";
  if (!v.startsWith("xoxe-")) return "O Refresh Token começa com xoxe-. Confira se copiou o token inteiro.";
  return null;
}

type Opcoes = {
  api: () => ApiSlack | null;
  render: () => void;
  /** O aviso curto (role="status"; web/lib/aviso-desfazer.ts no app). */
  avisar: (texto: string) => void;
  /** O erro que não é da seção (rede, 500): o aviso de erro de sempre. */
  aoErro: (e: unknown) => void;
  /** Chamado DENTRO do clique: reserva a aba do consentimento. */
  abrirJanela: () => JanelaSlack | null;
  /** "Tirar do Slack" pergunta antes; `fazer` roda só na confirmação. */
  confirmar: (o: { titulo: string; corpo: string; confirmar: string }, fazer: () => Promise<void>) => void;
  /** O nome do bot (o aviso da volta, a confirmação). */
  nomeDoBot: (agenteId: string) => string | null;
  /**
   * ADA-338: no app do Mac/Windows, a ponte do Slack (loopback + troca com prova). Ausente (navegador ou app antigo):
   * o consentimento abre na aba reservada e volta pelo cookie, como antes.
   */
  noApp?: () => PonteSlackNoApp | null;
  agora?: () => number;
};

export type ControladorSlack = ReturnType<typeof criarControlador>;

function criarControlador(o: Opcoes) {
  const agora = o.agora ?? (() => Date.now());
  const emVoo = new Set<string>();
  let lendoConfig: Promise<void> | null = null;

  const mudar = (id: string, p: Partial<TelaSlack>): void => {
    telas.set(id, { ...(telas.get(id) ?? VAZIA), ...p });
    versao++;
    o.render();
  };
  const tela = (id: string): TelaSlack => telas.get(id) ?? VAZIA;
  /** A flag foi desligada no meio do caminho (403): some com a seção. */
  const desligar = (): void => {
    if (config) config = { ...config, ligado: false };
    versao++;
    o.render();
  };

  function lerConfig(): Promise<void> {
    const api = o.api();
    if (!api) return Promise.resolve();
    lendoConfig ??= api.slackConfiguracao()
      .then((c) => { config = c; })
      // Servidor de antes (404) ou fora: a seção não aparece; a próxima leitura tenta de novo.
      .catch(() => { lendoConfig = null; })
      .finally(() => { versao++; });
    return lendoConfig;
  }

  async function reler(id: string): Promise<void> {
    const api = o.api();
    if (!api || emVoo.has(id)) return;
    emVoo.add(id);
    try {
      await lerConfig();
      // Desligada (ou sem resposta): marca a leitura para o redesenho não pedir de novo a cada quadro.
      if (!config?.ligado) { mudar(id, { lidoEm: agora() }); return; }
      const vista = await api.slackDoBot(id);
      mudar(id, { vista, erroLeitura: false, lidoEm: agora() });
    } catch {
      mudar(id, { erroLeitura: true, lidoEm: agora() });
    } finally {
      emVoo.delete(id);
    }
  }

  /** O erro de uma ação: o que é da seção fica nela; o resto vai ao aviso de erro de sempre. */
  function tratarErro(id: string, e: unknown): void {
    if (e instanceof ErroApi && e.codigo === "slack_sem_config") { mudar(id, { ocupado: null, pedirToken: true, erroToken: null, erro: null, janela: true }); return; }
    if (e instanceof ErroApi && e.status === 403) { mudar(id, { ocupado: null }); desligar(); return; }
    if (e instanceof ErroApi && (e.codigo === "slack_so_compartilhado" || e.codigo === "slack_recusou")) { mudar(id, { ocupado: null, erro: e.message }); return; }
    mudar(id, { ocupado: null });
    o.aoErro(e);
  }

  /** Abre o consentimento na aba reservada; sem aba, guarda o link para a seção mostrar. */
  function seguirPara(id: string, janela: JanelaSlack | null, url: string | undefined): void {
    if (!url) { janela?.fechar(); return; }
    if (janela) janela.ir(url);
    mudar(id, { link: url });
  }

  /** No app, nem reserva a aba (o consentimento vai pelo navegador do sistema, pelo processo principal). */
  const ponteDoApp = (): PonteSlackNoApp | null => o.noApp?.() ?? null;
  const reservarJanela = (): JanelaSlack | null => (ponteDoApp() ? null : o.abrirJanela());

  type Pedido = (app?: LoopbackDoSlack) => Promise<RespostaLevarSlack>;

  /**
   * ADA-338 (ADR-200 "OAuth no app"): pelo app, abre o loopback, pede o link com ele e entrega ao processo principal,
   * que abre o Slack no navegador do sistema e troca o código com a prova. Devolve false sem a ponte (segue pela web).
   */
  async function consentirPeloApp(id: string, ocupado: OcupadoSlack, pedido: Pedido): Promise<boolean> {
    const ponte = ponteDoApp();
    if (!ponte) return false;
    mudar(id, { ocupado, erro: null, link: null });
    const loop = await ponte.abrir().catch(() => null);
    if (!loop) { mudar(id, { ocupado: null }); o.avisar("Não deu para abrir o Slack pelo app. Tente de novo."); return true; }
    let r: RespostaLevarSlack;
    try {
      r = await pedido(loop);
    } catch (e) {
      void ponte.cancelar();
      tratarErro(id, e);
      void reler(id);
      return true;
    }
    mudar(id, { ocupado: null, pedirToken: false });
    if (!r.ids.url) { void ponte.cancelar(); await reler(id); return true; }
    void reler(id);
    const { resultado } = await ponte.ir(r.ids.url).catch(() => ({ resultado: "falhou" as const }));
    const aviso = avisoDoApp(resultado, o.nomeDoBot(id));
    if (aviso) o.avisar(aviso);
    await reler(id);
    return true;
  }

  /**
   * ADA-338 "Atualizar no Slack" (o convite do app de antes do agente de IA): soma o agente ao manifesto e abre a
   * reinstalação, pelo app ou na aba reservada. `janela` já reservada no clique. Até reinstalar, nada muda no bot.
   */
  async function atualizarCom(id: string, janela: JanelaSlack | null): Promise<void> {
    const api = o.api();
    if (!api) { janela?.fechar(); return; }
    if (await consentirPeloApp(id, "atualizar", (app) => api.atualizarNoSlack(id, app))) { janela?.fechar(); return; }
    mudar(id, { ocupado: "atualizar", erro: null });
    try {
      const r = await api.atualizarNoSlack(id);
      mudar(id, { ocupado: null });
      seguirPara(id, janela, r.ids.url);
      await reler(id);
    } catch (e) {
      janela?.fechar();
      tratarErro(id, e);
    }
  }

  /** "Levar ao Slack", "Instalar no Slack", "Tentar de novo": o mesmo POST levar. `janela` já reservada no clique. */
  async function levarCom(id: string, janela: JanelaSlack | null): Promise<void> {
    const api = o.api();
    if (!api) { janela?.fechar(); return; }
    // A escolha do A2 só vale no levar que sai da janela A2 e cria o app (sem app ou removido); a linha não a aplica.
    const t0 = tela(id);
    const quem = t0.janela && (!t0.vista?.app || t0.vista.app.estado === "removido_no_slack") ? t0.quemAoLevar : undefined;
    if (await consentirPeloApp(id, "levar", (app) => api.levarAoSlack(id, app).then(async (r) => { await aplicarQuemAoLevar(id, quem); return r; }))) { janela?.fechar(); return; }
    mudar(id, { ocupado: "levar", erro: null });
    try {
      const r = await api.levarAoSlack(id);
      await aplicarQuemAoLevar(id, quem);
      mudar(id, { ocupado: null, pedirToken: false });
      seguirPara(id, janela, r.ids.url);
      await reler(id);
    } catch (e) {
      janela?.fechar();
      tratarErro(id, e);
      // O app pode ter ido a `erro` (o Slack recusou criar): a vista mostra o "Tentar de novo".
      void reler(id);
    }
  }

  /**
   * A2: o "quem pode falar" escolhido na janela vale assim que o app existe (o levar só reserva e cria o app; o PATCH
   * acesso grava a escolha, inclusive "Só eu"). Sem escolha da janela (`quem` indefinido), não muda nada. Falhou: avisa.
   */
  async function aplicarQuemAoLevar(id: string, quem: QuemFala | undefined): Promise<void> {
    const api = o.api();
    if (!api || !quem) return;
    try {
      await api.mudarAcessoSlack(id, { quemFala: quem, ondeFala: quem === "escolhidas" ? "alguns_canais" : "workspace" });
      telas.set(id, { ...tela(id), quemAoLevar: undefined });
    } catch {
      o.avisar("Não deu para gravar quem pode falar. Mude em Mudar, depois de conectar.");
    }
  }

  /** D1b: troca a lista inteira de canais sem fechar a janela (a busca e a lista seguem abertas). */
  async function trocarCanais(id: string, canais: CanalSlack[], aviso: string): Promise<void> {
    const api = o.api();
    if (!api || tela(id).ocupado) return;
    mudar(id, { ocupado: "canais", erro: null });
    try {
      await api.mudarAcessoSlack(id, { ondeFala: "alguns_canais", canais });
      o.avisar(aviso);
      // Solta o ocupado só com a vista nova: um 2º clique no meio montaria a lista sobre a vista velha.
      await reler(id);
      mudar(id, { ocupado: null });
    } catch (e) {
      tratarErro(id, e);
    }
  }

  /** "Escolher canais": lê os canais do workspace (a escolha começa nos que já valem). */
  async function abrirCanais(id: string): Promise<void> {
    const api = o.api();
    if (!api) return;
    mudar(id, { canais: { lista: null, erro: false } });
    try {
      const r = await api.canaisDoSlack(id);
      if (tela(id).canais) mudar(id, { canais: { lista: r.canais, erro: false } });
    } catch (e) {
      if (e instanceof ErroApi && e.status === 403) { mudar(id, { canais: null }); desligar(); return; }
      if (tela(id).canais) mudar(id, { canais: { lista: null, erro: true } });
    }
  }

  return {
    pedir(id: string): void {
      const t = telas.get(id);
      if (emVoo.has(id) || (t && agora() - t.lidoEm < RELER_SLACK_MS)) return;
      if (!t) telas.set(id, VAZIA);
      // Fora do desenho: quem chama está no meio do render.
      queueMicrotask(() => void reler(id));
    },
    reler,
    /** A linha de Atividade › Canais abre a janela do Slack; o ×, o fundo, Esc e Pronto fecham (a escolha de canais some). */
    abrirJanela(id: string): void {
      const app = tela(id).vista?.app;
      // A2 abre com "O time todo" marcado (Paper); a escolha só vale no levar desta janela.
      const antes = !app || app.estado === "removido_no_slack";
      mudar(id, { janela: true, ...(antes ? { quemAoLevar: tela(id).quemAoLevar ?? QUEM_AO_LEVAR_PADRAO } : {}) });
      // D1b: a busca de #canal usa a lista do workspace; lê ao abrir, para a busca já responder ao digitar.
      const v = tela(id).vista;
      if (v?.app?.estado === "conectado" && v.app.quemFala === "escolhidas" && !tela(id).canais) void abrirCanais(id);
    },
    /** A2: só guarda a escolha; ela vale depois do levar. */
    escolherQuemAoLevar(id: string, quem: QuemFala): void { mudar(id, { quemAoLevar: quem }); },
    /** D1b: "O time todo" fala em todo o workspace; "Pessoas e canais" só com quem e onde está na lista; "Só eu", só você. */
    async mudarQuem(id: string, quem: QuemFala): Promise<void> {
      // "Só eu" volta a todo o workspace: com a lista escondida, ficar em "alguns canais" calaria até a dona fora dela.
      const onde: OndeFala = quem === "escolhidas" ? "alguns_canais" : "workspace";
      const api = o.api();
      if (!api || tela(id).ocupado) return;
      mudar(id, { ocupado: "acesso", erro: null });
      try {
        await api.mudarAcessoSlack(id, { quemFala: quem, ondeFala: onde });
        mudar(id, { ocupado: null });
        if (quem === "escolhidas" && !tela(id).canais) void abrirCanais(id);
        await reler(id);
      } catch (e) {
        tratarErro(id, e);
        void reler(id);
      }
    },
    adicionarCanal(id: string, canal: CanalSlack): Promise<void> {
      const atuais = tela(id).vista?.canais ?? [];
      if (atuais.some((c) => c.canalId === canal.canalId)) return Promise.resolve();
      return trocarCanais(id, [...atuais, canal], `#${canal.nome} pode falar com ${o.nomeDoBot(id) ?? "o bot"}`);
    },
    removerCanal(id: string, canalId: string): Promise<void> {
      const atuais = tela(id).vista?.canais ?? [];
      const saiu = atuais.find((c) => c.canalId === canalId);
      return trocarCanais(id, atuais.filter((c) => c.canalId !== canalId), saiu ? `#${saiu.nome} saiu da lista` : "Canal tirado da lista");
    },
    async removerPessoa(id: string, slackUserId: string): Promise<void> {
      const api = o.api();
      const atuais = tela(id).vista?.pessoas ?? [];
      if (!api || tela(id).ocupado) return;
      const saiu = atuais.find((p) => p.slackUserId === slackUserId);
      mudar(id, { ocupado: "acesso", erro: null });
      try {
        await api.mudarAcessoSlack(id, { pessoas: atuais.filter((p) => p.slackUserId !== slackUserId).map((p) => ({ slackUserId: p.slackUserId, nome: p.nome })) });
        o.avisar(saiu ? `${saiu.nome} saiu da lista` : "Pessoa tirada da lista");
        await reler(id);
        mudar(id, { ocupado: null });
      } catch (e) {
        tratarErro(id, e);
      }
    },
    fecharJanela(id: string): void { mudar(id, { janela: false, canais: null, pedirToken: false, erroToken: null, erro: null }); },
    levar(id: string): Promise<void> {
      const t = tela(id);
      if (t.ocupado) return Promise.resolve();
      // Sem token de configuração, nem tenta: abre o cartão de 3 passos (o levar sai depois do Guardar).
      if (config && !config.temConfiguracao) { mudar(id, { pedirToken: true, erroToken: null, erro: null, janela: true }); return Promise.resolve(); }
      return levarCom(id, reservarJanela());
    },
    /** O Guardar do cartão: guarda o token e, dando certo, leva de novo (a aba é reservada aqui, ainda no gesto). */
    async guardarToken(id: string, valor: string): Promise<boolean> {
      const api = o.api();
      if (!api || tela(id).ocupado) return false;
      const invalido = erroDoToken(valor);
      if (invalido) { mudar(id, { erroToken: invalido }); return false; }
      const janela = reservarJanela();
      mudar(id, { ocupado: "token", erroToken: null, erro: null });
      try {
        await api.guardarConfiguracaoSlack(valor.trim());
      } catch (e) {
        janela?.fechar();
        if (e instanceof ErroApi && e.codigo === "entrada_invalida") { mudar(id, { ocupado: null, erroToken: "O Slack não reconhece esse formato. Copie o Refresh Token inteiro, o que começa com xoxe-." }); return false; }
        if (e instanceof ErroApi && e.codigo === "slack_recusou") { mudar(id, { ocupado: null, erroToken: "O Slack não aceitou esse token. Gere outro em api.slack.com/apps e cole aqui." }); return false; }
        tratarErro(id, e);
        return false;
      }
      if (config) config = { ...config, temConfiguracao: true };
      mudar(id, { ocupado: null, pedirToken: false });
      // No app conectado, quem pediu o token foi o "Atualizar no Slack" (o levar não faz nada nele): retoma o Atualizar.
      if (tela(id).vista?.app?.estado === "conectado") await atualizarCom(id, janela);
      else await levarCom(id, janela);
      return true;
    },
    /** "Pedi ao admin" / "Reenviar pedido": registra o pedido e abre o link (o admin aprova pelo Slack). */
    async pedirAoAdmin(id: string): Promise<void> {
      const api = o.api();
      if (!api || tela(id).ocupado) return;
      if (await consentirPeloApp(id, "admin", (app) => api.pedirAoAdminDoSlack(id, app))) return;
      const janela = o.abrirJanela();
      mudar(id, { ocupado: "admin", erro: null });
      try {
        const r = await api.pedirAoAdminDoSlack(id);
        mudar(id, { ocupado: null });
        seguirPara(id, janela, r.ids.url);
        await reler(id);
      } catch (e) {
        janela?.fechar();
        tratarErro(id, e);
      }
    },
    /**
     * ADA-338 "Atualizar no Slack": o convite do app de antes do agente de IA. Soma o agente ao manifesto e abre a
     * reinstalação (pelo app ou na aba reservada). Até a pessoa reinstalar, nada muda no que o bot já faz.
     */
    async atualizar(id: string): Promise<void> {
      if (!o.api() || tela(id).ocupado) return;
      return atualizarCom(id, reservarJanela());
    },
    async mudarModo(id: string, modo: ModoResposta): Promise<void> {
      const api = o.api();
      if (!api) return;
      mudar(id, { ocupado: "modo", erro: null });
      try {
        await api.mudarModoSlack(id, modo);
        mudar(id, { ocupado: null });
        await reler(id);
      } catch (e) {
        tratarErro(id, e);
        void reler(id);
      }
    },
    abrirCanais,
    /** C2: "Só para <pessoa>" ou "Liberar para o time". */
    async liberar(id: string, liberacao: LiberacaoSlack): Promise<void> {
      const api = o.api();
      if (!api || tela(id).ocupado) return;
      mudar(id, { ocupado: "liberar", erro: null });
      try {
        await api.liberarNoSlack(id, liberacao);
        mudar(id, { ocupado: null });
        const bot = o.nomeDoBot(id) ?? "o bot";
        o.avisar(liberacao.para === "time" ? `O time todo pode falar com ${bot}` : `${liberacao.nome} pode falar com ${bot}`);
        await reler(id);
      } catch (e) {
        tratarErro(id, e);
      }
    },
    /** "Tirar do Slack", com confirmação. */
    remover(id: string): void {
      const bot = o.nomeDoBot(id) ?? "o bot";
      o.confirmar({
        titulo: `Tirar ${bot} do Slack?`,
        corpo: `${bot} para de responder no Slack na hora. As conversas que já aconteceram ficam no nod.`,
        confirmar: "Tirar do Slack",
      }, async () => {
        const api = o.api();
        if (!api) return;
        mudar(id, { ocupado: "remover", erro: null });
        try {
          const r = await api.tirarDoSlack(id);
          mudar(id, { ocupado: null, canais: null, link: null });
          o.avisar(r.ids.apagadoNoSlack === "sim" ? `${bot} saiu do Slack` : `${bot} saiu do Slack. O app ficou no workspace, sem responder; apague em api.slack.com/apps se quiser.`);
          await reler(id);
        } catch (e) {
          tratarErro(id, e);
        }
      });
    },
    /**
     * A volta do OAuth: com a flag ligada, relê o bot e devolve o aviso; com ela desligada, null (nada do Slack aparece).
     */
    async retorno(r: RetornoSlack): Promise<string | null> {
      await lerConfig();
      if (!config?.ligado) return null;
      if (r.agenteId) {
        telas.set(r.agenteId, { ...tela(r.agenteId), link: null, lidoEm: 0 });
        await reler(r.agenteId);
      }
      return avisoDoRetorno(r.resultado, r.agenteId ? o.nomeDoBot(r.agenteId) : null);
    },
    /** A pessoa voltou à aba (o consentimento é na outra): relê os bots que esperavam o Slack. */
    voltouATela(): void {
      for (const [id, t] of telas) {
        const esperando = t.link !== null || (t.vista?.app && ESTADOS_ESPERANDO.has(t.vista.app.estado));
        if (esperando) void reler(id);
      }
    },
  };
}

/** O main.ts registra o controlador uma vez (os testes chamam de novo com outro). */
export function registrarSlack(o: Opcoes): ControladorSlack {
  telas.clear();
  config = null;
  versao++;
  controlador = criarControlador(o);
  return controlador;
}

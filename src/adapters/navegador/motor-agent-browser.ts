import { spawn } from "node:child_process";
import { createHash, hkdfSync, randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, open, readdir, readFile, realpath, rename, rm, stat } from "node:fs/promises";
import { constants, existsSync, type Stats } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { homedir } from "node:os";
import type { LugarNavegador } from "../../contracts/navegador-do-bot.ts";
import type { RecursoArquivoNavegador } from "../../contracts/navegador-arquivos.ts";
import type { CookieNavegador, MotivoFalhaNavegador } from "../../contracts/navegador-maquina.ts";
import { relayPadrao } from "./stream-local.ts";
import type { ElementoNaPagina } from "../../domain/navegador-ensinar.ts";
import { buscarContido, criarContencaoRede, type ContencaoRede } from "./contencao-rede.ts";
import { enderecoPermitido } from "./endereco.ts";
import { cabecaTemChavePrivada, SOBRA_MARCADOR_CHAVE, ehIdDeRecurso, trocarCaminhos, lerManifesto, mimeDoRecurso, podarRecursos, RECURSO_FATIA_BYTES, RECURSO_TTL_MS, recursoPeloNome, RECURSOS_POR_BOT as RECURSOS_MAX, recursoVale, STAGING_TTL_MS } from "../../domain/navegador-recursos.ts";
import { criarFilaPorAba, type ObservadorFila } from "./fila-por-aba.ts";
import { comFichaDaVigia, criarVigiaPermissoes, fichaDaVigia } from "./vigia-permissoes.ts";
import { criarCdpDoPerfil, type CdpDoPerfil, type RecursosDoChrome } from "./cdp-do-perfil.ts";
import { aguardarQuietude, baseDaPagina, type PortaQuietude } from "./quietude.ts";
import { type Assentamento, TETO_ACAO_MS, TETO_ESPERA_MS } from "../../domain/navegador-quietude.ts";

/**
 * O motor do navegador do bot (ADR-190): o agent-browser 0.43.0 (binário nativo do pacote npm, versão fixa), um daemon
 * com um Chrome por sessão. Cada operação é um processo curto do CLI (`--json --no-webmcp`), com env limpo, prazo e saída
 * limitada; o daemon da sessão sobrevive entre os comandos e morre sozinho com `AGENT_BROWSER_IDLE_TIMEOUT_MS`.
 *
 * Uma sessão por bot (nome do agenteId), perfil persistente por bot no diretório de dados do nod e a chave de cifra do
 * estado derivada por bot (HKDF da NOD_CREDENTIAL_KEY): nada de segredo em claro no disco nem no argv.
 *
 * medido em 2026-11-20 (agent-browser 0.43.0, example.com, Chrome for Testing 156): a resposta JSON é
 * `{success, data, error}`; `open` → `data.{title,url,targetId}`; `snapshot -i` → `data.{snapshot, refs:{e1:{name,role}},
 * origin}`; `tab` → `data.tabs[{tabId:"t1",title,url,active}]`; `screenshot <path>` grava o arquivo e devolve
 * `data.path`; `eval` → `data.result`; `get text|url|title|count|box|styles` → `data.{text|url|title|count|x,y,width,
 * height|styles}`; ref inexistente → `success:false, error:"Unknown ref: e99"` e código 1; `stream status` →
 * `data.{port,enabled,connected}`. Abrir uma aba nova invalida as referências da leitura anterior.
 */

/** A sessão de um bot no motor. `agenteId` é o id do bot (uuid); o nome da sessão sai dele. */
export type SessaoNavegador = {
  agenteId: string;
  pastaDoBot?: string;
  /** Prazo absoluto vindo da fila remota; o processo local é morto neste limite, inclusive depois de esperar outra ação. */
  prazoEm?: number;
  /**
   * XUM-66: o perfil incógnito, numa sessão do agent-browser à parte (`sessaoDoAgentBrowser`), sem perfil em disco nem
   * chave. Ausente = o perfil guardado do bot. Os dois nunca dividem o Chrome.
   */
  perfil?: "incognito";
};
/**
 * XUM-58: o que baixar e PDF devolvem. `recurso` = o arquivo guardado no cofre privado do bot, com id, mime, hash e
 * validade (o app antigo da máquina não manda; o portão cai na frase de antes). Nunca um caminho.
 */
export type ArquivoSalvo = { nome: string; bytes: number; recurso?: RecursoArquivoNavegador };
/** XUM-58: cada arquivo que o envio pôs no input do site (o nome que o site vê, o tamanho e o hash da cópia). */
export type ArquivoEnviado = { nome: string; bytes: number; sha256: string };
/** XUM-58: uma fatia de um recurso (a rota autenticada lê assim, inclusive pela ponte). */
export type FatiaRecurso = { total: number; sha256: string; base64: string };

/**
 * ADR-209: o que o motor pede ao app que hospeda as abas do bot (desktop/navegador-nativo.ts). O endereço é o relay CDP
 * do app em 127.0.0.1, com a senha no cabeçalho (nunca no argv); a identificação é a do site visto por aquelas abas.
 */
export type NavegadorNativoDoMotor = {
  agente: string;
  endereco(s: Pick<SessaoNavegador, "agenteId" | "perfil">, argsRede: readonly string[]): Promise<{ url: string; cabecalhos: Readonly<Record<string, string>> }>;
  /** Os cookies do perfil antigo (o do Chrome sem janela) entram na sessão do bot no app; devolve quantos gravou. */
  importarCookies(s: Pick<SessaoNavegador, "agenteId" | "perfil">, cookies: readonly CookieNavegador[]): Promise<number>;
  limparCache(s: Pick<SessaoNavegador, "agenteId" | "perfil">): Promise<void>;
  apagar(s: Pick<SessaoNavegador, "agenteId" | "perfil">): Promise<void>;
  /**
   * medido em 2026-12-14 (agent-browser 0.43.0): o `download` do agent-browser só move arquivo de um Chrome que ele
   * mesmo abriu. No app, quem recebe o arquivo é a sessão do bot: o motor arma a espera, clica, e o próximo download
   * das abas daquele bot vai para `caminho`. `fim` resolve com os bytes; `cancelar` desarma e interrompe o que baixava.
   * Sem espera armada, a sessão do bot recusa qualquer download (nada cai no disco sem o bot ter pedido).
   */
  esperarDownload(s: Pick<SessaoNavegador, "agenteId" | "perfil">, caminho: string): { fim: Promise<number>; cancelar(): void };
};

export type RefLida = { papel: string; nome: string };
export type LeituraNavegador = { url: string; arvore: string; refs: Readonly<Record<string, RefLida>> };
export type DialogoNavegador = { tipo: string; mensagem: string; textoPadrao: string | null };
/** Árvore e imagem conferidas na mesma navegação e no mesmo viewport. */
export type SnapshotNavegador = LeituraNavegador & {
  snapshotId: string;
  navigationGeneration: number;
  viewport: { w: number; h: number };
  dialogos: readonly DialogoNavegador[];
  jpeg: string;
};
/** `dormindo` (XUM-67): a aba de fundo que o zelador congelou ou descarregou (a descarregada traz a URL e o título de antes). */
export type AbaMotor = { id: string; targetId?: string; titulo: string; url: string; ativa: boolean; dormindo?: "congelada" | "descarregada" };
/** Os campos de login que a página tem agora (L3, L4), já marcados para o foco (`SELETOR_CAMPO`). Nunca o valor. */
export type CamposDeLogin = { usuario: boolean; senha: boolean; codigo: boolean };
export type AlvoProcurar = { por: "papel" | "texto" | "rotulo" | "placeholder"; valor: string; acao: "clicar" | "preencher" | "passar_mouse"; texto?: string; nome?: string };

export type { MotivoFalhaNavegador };

/** A falha de um comando do motor. `detalhe` é o erro do agent-browser (texto da página pode aparecer: não confiável). */
export class FalhaNavegador extends Error {
  readonly motivo: MotivoFalhaNavegador;
  readonly detalhe: string;
  constructor(motivo: MotivoFalhaNavegador, detalhe: string) {
    super(`navegador_${motivo}`);
    this.motivo = motivo;
    this.detalhe = detalhe.slice(0, 500);
  }
}
export const ehFalhaNavegador = (e: unknown): e is FalhaNavegador => e instanceof FalhaNavegador;

/**
 * Os comandos do agent-browser que só leem a página: o timeout deles segue `tempo_esgotado` (dá para ler de novo). Todo
 * o resto pode ter mudado a página antes de o transporte perder a resposta (clicar, digitar, navegar, `find … click`,
 * `eval`…), e o timeout vira `efeito_desconhecido`, que nunca parece uma falha segura para repetir. A lista é das
 * leituras, não das ações: comando novo cai no lado seguro. O `eval` de JS fixo de leitura do nod passa `leitura`.
 * `download` fica aqui porque o `baixar` trata o próprio prazo (fecha o Chrome do bot e diz que cancelou).
 */
const COMANDOS_SO_LEITURA: ReadonlySet<string> = new Set(["snapshot", "get", "wait", "screenshot", "cookies", "stream", "pdf", "download"]);

/**
 * XUM-69: o que não abre janela do site (não roda JS da página por gesto) e não marca a sessão para conferir. O que roda
 * mesmo com a janela aberta (responder a ela, fechar o Chrome) é `serialComJanela`.
 */
const NAO_ABREM_JANELA: ReadonlySet<string> = new Set(["dialog", "stream", "close", "eval", "cookies", "set", "tab", "frame", "scroll", "scrollintoview", "upload"]);
/** A pergunta curta ao daemon se há janela aberta (medido: ~60 ms); passando disto, segue sem saber. */
const PRAZO_STATUS_JANELA_MS = 5_000;

export function comandoPodeTerEfeito(args: readonly string[]): boolean {
  const comando = args[0];
  if (comando === undefined) return false;
  // Listar abas é leitura; trocar, abrir e fechar abas muda a sessão.
  if (comando === "tab") return args.length > 1;
  return !COMANDOS_SO_LEITURA.has(comando);
}

/**
 * A costura por lugar (ADR-190, decisão 5): o portão fala com um `MotorNavegador`, e cada lugar dá o seu. No servidor do
 * nod, este (o agent-browser local); no Mac da pessoa e numa máquina sempre ligada, o remoto (`motor-remoto.ts`), que põe
 * cada chamada na fila da máquina, onde este mesmo motor roda (`src/adapters/executor/navegador.ts`).
 */
export interface MotorNavegador {
  readonly lugar: LugarNavegador;
  abrir(s: SessaoNavegador, url: string, novaAba?: boolean): Promise<{ url: string; titulo: string; targetId?: string; assentamento?: Assentamento }>;
  ler(s: SessaoNavegador, o?: { soInterativos?: boolean; dentro?: string }): Promise<LeituraNavegador>;
  snapshot(s: SessaoNavegador, o?: { soInterativos?: boolean; dentro?: string }): Promise<SnapshotNavegador>;
  clicar(s: SessaoNavegador, alvo: string, duplo?: boolean): Promise<Assentamento | void>;
  preencher(s: SessaoNavegador, alvo: string, texto: string): Promise<Assentamento | void>;
  digitar(s: SessaoNavegador, alvo: string, texto: string): Promise<Assentamento | void>;
  tecla(s: SessaoNavegador, tecla: string): Promise<Assentamento | void>;
  rolar(s: SessaoNavegador, o: { direcao?: "cima" | "baixo" | "esquerda" | "direita"; pixels?: number; alvo?: string }): Promise<Assentamento | void>;
  esperar(s: SessaoNavegador, o: { alvo?: string; texto?: string; ms?: number }): Promise<Assentamento | void>;
  /** O print da página em JPEG (base64). */
  print(s: SessaoNavegador, o?: { paginaInteira?: boolean }): Promise<{ jpeg: string }>;
  texto(s: SessaoNavegador, alvo?: string): Promise<string>;
  obter(s: SessaoNavegador, oQue: "url" | "titulo" | "valor" | "atributo" | "html" | "quantos" | "caixa", alvo?: string, nome?: string): Promise<unknown>;
  estilos(s: SessaoNavegador, alvo: string): Promise<Record<string, string>>;
  selecionar(s: SessaoNavegador, alvo: string, opcoes: readonly string[]): Promise<Assentamento | void>;
  marcar(s: SessaoNavegador, alvo: string, marcado: boolean): Promise<Assentamento | void>;
  passarMouse(s: SessaoNavegador, alvo: string): Promise<Assentamento | void>;
  arrastar(s: SessaoNavegador, de: string, para: string): Promise<Assentamento | void>;
  /** Clique, movimento ou roda por coordenada da página (o `pixel` do catálogo). */
  mouse(s: SessaoNavegador, o: { acao: "mover" | "clicar" | "rolar"; x: number; y: number; delta?: number }): Promise<Assentamento | void>;
  historico(s: SessaoNavegador, acao: "voltar" | "avancar" | "recarregar"): Promise<Assentamento | void>;
  abas(s: SessaoNavegador): Promise<AbaMotor[]>;
  abaNova(s: SessaoNavegador, url?: string): Promise<void>;
  abaTrocar(s: SessaoNavegador, id: string): Promise<void>;
  abaFechar(s: SessaoNavegador, id?: string): Promise<void>;
  /** Entra num iframe (seletor ou ref); `null` volta à página principal. */
  quadro(s: SessaoNavegador, alvo: string | null): Promise<void>;
  dialogo(s: SessaoNavegador, aceitar: boolean, texto?: string): Promise<Assentamento | void>;
  /** Baixa clicando no alvo; o arquivo vira um recurso do bot (XUM-58), com o nome dado (sem caminho). */
  baixar(s: SessaoNavegador, alvo: string, nome: string): Promise<ArquivoSalvo>;
  /**
   * Põe arquivos no input do site. Cada item é um handle: o id de um recurso do bot, o nome de um download, ou um caminho
   * dentro da pasta do bot. Tudo passa por uma cópia privada (XUM-58). O app antigo da máquina não devolve a lista.
   */
  enviarArquivo(s: SessaoNavegador, alvo: string, nomes: readonly string[]): Promise<ArquivoEnviado[] | void>;
  pdf(s: SessaoNavegador, nome: string): Promise<ArquivoSalvo>;
  /** XUM-58: uma fatia (até RECURSO_FATIA_BYTES) de um recurso válido do bot, a partir de `inicio`. Ausente = lugar que não lê. */
  lerRecurso?(s: SessaoNavegador, id: string, inicio: number): Promise<FatiaRecurso>;
  procurar(s: SessaoNavegador, o: AlvoProcurar): Promise<Assentamento | void>;
  avaliar(s: SessaoNavegador, expressao: string): Promise<unknown>;
  /** O elemento com o foco (para classificar o Enter): papel e nome, como a leitura daria. */
  focado(s: SessaoNavegador): Promise<RefLida | null>;
  /**
   * "Ensinar uma tarefa" (T): o elemento sob o ponto da página (ou o focado, com `ponto` null), com papel, nome
   * acessível, rótulo e tipo do campo. Nunca o valor de um campo de digitar.
   */
  descreverElemento(s: SessaoNavegador, ponto: { x: number; y: number } | null): Promise<ElementoNaPagina | null>;
  url(s: SessaoNavegador): Promise<string>;
  /**
   * L3/L4: acha na página o campo de usuário, o de senha e o de código de uso único (pelo tipo, pelo autocomplete e pelo
   * rótulo, as mesmas regras de `campoEhSecreto`) e os marca com `data-nod-campo` para `inserirTexto` focar.
   */
  camposDeLogin(s: SessaoNavegador): Promise<CamposDeLogin>;
  /**
   * Põe um texto (o segredo do cofre, o código do SMS) no campo `alvo` (ou no focado, com null) como digitação, pelo
   * relay `insertText` do daemon: o texto nunca entra no argv de um processo, no log nem na resposta.
   */
  inserirTexto(s: SessaoNavegador, alvo: string | null, texto: string): Promise<void>;
  /** L1 "Trazer do meu Chrome": grava os cookies do site no perfil do bot, pelo relay (`cookies_set`), fora do argv. */
  definirCookies(s: SessaoNavegador, cookies: readonly CookieNavegador[]): Promise<void>;
  /** A porta do WebSocket de quadros da sessão (liga o streaming se estiver desligado); null sem sessão viva. */
  portaDoStream(s: SessaoNavegador): Promise<number | null>;
  /** O tamanho da página em CSS px (`set viewport`): acompanha a área de quem assiste (emenda de 2026-11-20 da ADR-190). */
  tamanho(s: SessaoNavegador, w: number, h: number): Promise<void>;
  fechar(s: SessaoNavegador): Promise<void>;
  /**
   * Ponto 09 dos cenários (2026-11-22): com o Chrome fechado, apaga o que o Chrome refaz sozinho (caches, o modelo do
   * optimization guide) e mantém o que é da pessoa (cookies, logins, IndexedDB, Local Storage). Devolve os bytes que sobraram.
   */
  limparCache?(s: SessaoNavegador): Promise<number>;
  /** O bot foi excluído: o perfil inteiro sai do disco (logins, arquivos e prints dele). */
  apagarPerfil?(s: SessaoNavegador): Promise<void>;
  /** O espaço que o navegador do bot ocupa no disco, em bytes. */
  espaco?(s: SessaoNavegador): Promise<number>;
  /**
   * XUM-67: a CPU acumulada, a memória (PSS) e os alvos (com o opener) do Chrome do bot, pelo CDP do perfil. null = sem
   * Chrome vivo deste bot. Ausente = lugar que não mede (Mac e máquina da pessoa).
   */
  recursos?(s: SessaoNavegador): Promise<RecursosDoChrome | null>;
  /** XUM-67: congela (true) ou acorda (false) a página do alvo, sem trazê-la para frente. false = não achou o Chrome. */
  congelarAba?(s: SessaoNavegador, targetId: string, congelar: boolean): Promise<boolean>;
  /** XUM-67: troca a página do alvo por about:blank (a memória sai); quem chama guarda a URL. false = não achou o Chrome. */
  descarregarAba?(s: SessaoNavegador, targetId: string): Promise<boolean>;
}

/** O que o Chrome refaz sozinho: sai na pausa (relativo à pasta do perfil). */
export const CACHES_DO_PERFIL = [
  "Default/Cache", "Default/Code Cache", "Default/GPUCache", "Default/DawnGraphiteCache", "Default/DawnWebGPUCache",
  "Default/Service Worker/CacheStorage", "Default/Service Worker/ScriptCache", "GraphiteDawnCache", "GrShaderCache", "ShaderCache",
  "optimization_guide_model_store", "component_crx_cache",
] as const;

/** O tamanho de uma pasta (bytes), sem seguir links; o que não dá para ler conta zero. */
export async function tamanhoDaPasta(caminho: string): Promise<number> {
  let total = 0;
  const entradas = await readdir(caminho, { withFileTypes: true }).catch(() => []);
  for (const e of entradas) {
    const c = join(caminho, e.name);
    if (e.isDirectory()) total += await tamanhoDaPasta(c);
    else if (e.isFile()) total += (await stat(c).catch(() => null))?.size ?? 0;
  }
  return total;
}

/** O que roda o binário (injetável: o teste nunca sobe Chrome). */
export type ExecutorProcesso = (p: { bin: string; args: readonly string[]; env: Readonly<Record<string, string>>; prazoMs: number; limiteSaida: number }) => Promise<{ codigo: number | null; saida: string; erro: string; estourou: boolean }>;

export type OpcoesMotorAgentBrowser = {
  /** Diretório de dados do nod para os navegadores (perfis, prints e arquivos por bot). */
  dados: string;
  /** Raiz das pastas dos bots (padrão: ~/nod). Uploads podem sair somente da pasta do próprio bot. */
  raizBots?: string;
  /** A chave mestra do servidor (a mesma das credenciais): a cifra do estado de cada bot sai dela por HKDF. */
  segredo: Buffer;
  /** O binário; ausente = o do pacote npm desta plataforma. */
  binario?: string | null;
  /** O Chrome a usar (AGENT_BROWSER_EXECUTABLE_PATH); ausente = o que o agent-browser acha. */
  chrome?: string | null;
  executor?: ExecutorProcesso;
  /** definido em 2026-11-20: o daemon morre sozinho depois disto sem comando (ADR-190: pausa em 10 min). */
  ociosoMs?: number;
  /** AGENT_BROWSER_SOCKET_DIR; ausente = `dirSocketPadrao()`; null = o padrão do agent-browser. */
  dirSocket?: string | null;
  /** O `POST /api/command` do daemon (padrão: o relay local de stream-local.ts); o teste troca por um falso. */
  relay?: (porta: number, comando: Readonly<Record<string, unknown>>) => Promise<boolean>;
  /** O fetch do download direto (padrão: `buscarContido`, que confere o IP resolvido); o teste troca por um falso. */
  buscar?: typeof fetch;
  /** O relógio do prazo absoluto da fila remota (XUM-54) e da validade dos recursos e do staging (XUM-58); o teste troca. */
  agora?: () => number;
  /** O teto de recursos por bot (padrão RECURSOS_POR_BOT); o teste usa um menor. */
  maxRecursos?: number;
  /**
   * A contenção de rede do Chrome do bot (XUM-56; padrão: `criarContencaoRede` na primeira vez que um Chrome sobe).
   * Sem ela de pé o motor não sobe o Chrome (falha fechada).
   */
  rede?: () => Promise<Pick<ContencaoRede, "argsChrome">>;
  /** XUM-67: o CDP do perfil de um bot (padrão: `criarCdpDoPerfil`); o teste troca por um falso. */
  cdp?: (perfil: string) => CdpDoPerfil;
  /**
   * ADR-209: o navegador nativo desta máquina (o app, com a janela dele). Presente, o agent-browser não sobe Chrome
   * nenhum: conecta-se (`--cdp`) às abas que o app hospeda. Ausente = o Chrome sem janela de sempre (servidor e motor).
   */
  nativo?: NavegadorNativoDoMotor;
  /** XUM-70: a espera de cada operação na fila da sessão (o id do bot, ms, quantas na frente); ausente = nada. */
  aoFila?: ObservadorFila;
  /**
   * XUM-64: depois de cada ação, esperar a página assentar (DOM e requisições da ação quietos; `quietude.ts`). Padrão:
   * ligado. Os testes de argv desligam para conferir só os comandos da ação.
   */
  quietude?: boolean;
};

/** Onde `camposDeLogin` marcou cada campo (o atributo é do nod; o site pode vê-lo, e só diz "este é o campo"). */
export const SELETOR_CAMPO = { usuario: '[data-nod-campo="usuario"]', senha: '[data-nod-campo="senha"]', codigo: '[data-nod-campo="codigo"]' } as const;

/**
 * Os campos de login da página, em JS fixo do servidor (nada do modelo entra). Visível = tem caixa na tela. A senha é o
 * primeiro `type=password` visível (ou autocomplete current-password); o usuário, o campo de texto/e-mail visível antes
 * dela no mesmo formulário (autocomplete username/email primeiro), ou, sem senha na página (login em duas etapas), o campo
 * de e-mail/usuário; o código, autocomplete one-time-code, ou um campo
 * curto cujo nome/rótulo diz código, OTP, token ou SMS. Nunca lê o valor de nenhum campo.
 */
export const JS_CAMPOS_LOGIN = `(() => { document.querySelectorAll('[data-nod-campo]').forEach((e) => e.removeAttribute('data-nod-campo'));
  const visivel = (e) => !e.disabled && !e.readOnly && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const campos = [...document.querySelectorAll('input')].filter(visivel);
  const tipo = (e) => (e.getAttribute('type') || 'text').toLowerCase(); const auto = (e) => (e.getAttribute('autocomplete') || '').toLowerCase();
  const texto = (e) => [e.name, e.id, e.getAttribute('aria-label'), e.getAttribute('placeholder'), e.labels && e.labels[0] ? e.labels[0].innerText : ''].join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const senha = campos.find((e) => tipo(e) === 'password' && !/new-password/.test(auto(e))) || campos.find((e) => /current-password/.test(auto(e)));
  const deTexto = (e) => ['text', 'email', 'tel', ''].includes(tipo(e));
  let usuario = null;
  if (senha) { const antes = campos.slice(0, campos.indexOf(senha)).filter((e) => deTexto(e) && (!senha.form || e.form === senha.form));
    usuario = antes.find((e) => /username|email/.test(auto(e))) || antes[antes.length - 1] || null; }
  else usuario = campos.find((e) => /username|email/.test(auto(e))) || campos.find((e) => tipo(e) === 'email') || null;
  const codigo = campos.find((e) => /one-time-code/.test(auto(e))) || campos.find((e) => e !== senha && e !== usuario && deTexto(e) && (e.maxLength > 0 && e.maxLength <= 10 || /numeric/.test(e.inputMode || '')) && /codigo|code|otp|token|sms|verifica/.test(texto(e))) || null;
  if (senha) senha.setAttribute('data-nod-campo', 'senha'); if (usuario) usuario.setAttribute('data-nod-campo', 'usuario'); if (codigo) codigo.setAttribute('data-nod-campo', 'codigo');
  return { usuario: !!usuario, senha: !!senha, codigo: !!codigo }; })()`;

/** definido em 2026-11-20: prazo de um comando comum; abrir e baixar esperam a página. Cobrem o `wait` de até 10 s. */
const PRAZO_COMANDO_MS = 30_000;
const PRAZO_ABRIR_MS = 60_000;
const OCIOSO_PADRAO_MS = 10 * 60_000;

/** Identidade lida nas duas pontas da captura: navegação ou resize no meio fazem a operação repetir. */
export const JS_IDENTIDADE_SNAPSHOT = "(() => ({ url: location.href, documento: String(performance.timeOrigin), viewport: { w: innerWidth, h: innerHeight } }))()";

export type IdentidadeSnapshot = { url: string; viewport: { w: number; h: number }; chave: string };
/** A resposta de `JS_IDENTIDADE_SNAPSHOT` (do eval local ou do `avaliar` pela fila), conferida. */
export function lerIdentidadeSnapshot(v: unknown): IdentidadeSnapshot {
  const r = obj(v);
  const url = str(r.url);
  const viewport = obj(r.viewport);
  const w = Number(viewport.w);
  const h = Number(viewport.h);
  if (!url || !Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > 8192 || h > 8192) {
    throw new FalhaNavegador("acao_falhou", "a página não devolveu a identidade do snapshot");
  }
  return { url, viewport: { w, h }, chave: `${url}\n${str(r.documento)}\n${w}x${h}` };
}

/** A geração por bot: sobe quando a identidade (documento + URL + viewport) muda entre dois snapshots. */
export function contadorDeGeracoes() {
  const geracoes = new Map<string, { identidade: string; valor: number }>();
  return {
    proxima(agenteId: string, identidade: string): number {
      const anterior = geracoes.get(agenteId);
      const valor = anterior?.identidade === identidade ? anterior.valor : (anterior?.valor ?? 0) + 1;
      geracoes.set(agenteId, { identidade, valor });
      return valor;
    },
    esquecer(agenteId: string): void { geracoes.delete(agenteId); },
  };
}

export type PassosDoSnapshot = {
  identidade(): Promise<IdentidadeSnapshot>;
  ler(): Promise<LeituraNavegador>;
  dialogos(): Promise<DialogoNavegador[]>;
  print(): Promise<{ jpeg: string }>;
  geracao(chave: string): number;
  /** Relógio e orçamento total da captura (ms): a fila desiste aos 60 s, o cerco desiste antes, com a frase clara. */
  agora?: () => number;
  orcamentoMs?: number;
};

/** Teto do cerco inteiro e do print dentro dele: o `screenshot` preso 30 s numa página que não assenta estourava a fila. */
export const ORCAMENTO_SNAPSHOT_MS = 40_000;
export const PRAZO_PRINT_SNAPSHOT_MS = 10_000;
const PAGINA_NAO_ASSENTA = "a página mudou durante as tentativas de snapshot; espere ela assentar e leia de novo";
const descreverDialogo = (d: DialogoNavegador) => `${d.tipo || "janela"}${d.mensagem ? `: "${d.mensagem.slice(0, 200)}"` : ""}`;

/**
 * XUM-69: a falha de "janela do site aberta" (confirm, prompt, beforeunload). O texto é o contrato: ele atravessa a ponte
 * com a máquina como `detalhe` (o app do Mac e o motor do Linux não mandam campos a mais) e o portão o reconhece com
 * `janelaDaFalha` para responder com o desafio tipado, em vez de um erro.
 */
export function falhaJanelaAberta(d: DialogoNavegador): FalhaNavegador {
  return new FalhaNavegador("acao_falhou", `uma janela do site está aberta (${descreverDialogo(d)}): responda com navegador_dialogo e leia de novo`);
}
const JANELA_ABERTA = /^uma janela do site está aberta \(([a-z_-]{1,40})(?:: "([\s\S]*)")?\): responda com navegador_dialogo/u;
/** A janela descrita numa falha de `falhaJanelaAberta` (também a que veio da máquina); null = outra falha. */
export function janelaDaFalha(e: unknown): DialogoNavegador | null {
  if (!ehFalhaNavegador(e) || e.motivo !== "acao_falhou") return null;
  const m = JANELA_ABERTA.exec(e.detalhe);
  return m ? { tipo: m[1] === "janela" ? "" : m[1]!, mensagem: m[2] ?? "", textoPadrao: null } : null;
}

/**
 * XUM-69 (medido no Chromium 1248 com o agent-browser 0.43.0): o processo da página morto (renderer) faz cada comando da
 * aba esperar o prazo inteiro e depois falhar com "tab is not responding and did not recover"; o portão diz isso ao bot
 * como estado (`aba_travou`), não como falha genérica que ele tentaria de novo.
 */
const ABA_TRAVOU = /tab is not responding|did not recover after activation|target crashed|page crashed|renderer process (?:crashed|gone)/iu;
export const abaTravou = (e: unknown): boolean => ehFalhaNavegador(e) && ABA_TRAVOU.test(e.detalhe);

/**
 * Revisão do XUM-69: o prazo que venceu antes de o comando chegar ao Chrome (na fila da sessão, na fila da máquina ou
 * porque a máquina não o levou). Nada rodou na página: isto não diz nada sobre a aba estar viva. As frases são as de
 * `naVez`/`rodarNaVez`, do `motor-remoto`, do `canal-maquina` e do laço da máquina (`executor/navegador.ts`).
 */
const NADA_EXECUTADO = /nada foi executado|nenhuma ação com efeito foi executada/u;
export const naoChegouAPagina = (e: unknown): boolean => ehFalhaNavegador(e) && e.motivo === "tempo_esgotado" && NADA_EXECUTADO.test(e.detalhe);

/**
 * XUM-53: a identidade (documento + URL + viewport) cerca árvore, diálogo e imagem. A página ainda pode navegar sozinha:
 * identidade diferente nas pontas, ou um comando que cai porque a página mudou, repetem; três mudanças seguidas falham em
 * vez de misturar. O mesmo cerco serve o motor local e o app antigo que não conhece a operação `snapshot`.
 */
export async function snapshotCercado(p: PassosDoSnapshot): Promise<SnapshotNavegador> {
  const agora = p.agora ?? Date.now;
  const limite = agora() + (p.orcamentoMs ?? ORCAMENTO_SNAPSHOT_MS);
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    if (tentativa > 0 && agora() >= limite) break;
    // Um confirm/prompt aberto trava árvore, eval e print (o alert o agent-browser aceita sozinho): sem árvore nem imagem
    // possíveis, a resposta é a frase que diz qual janela e como seguir, em vez do erro em inglês do CLI.
    const abertos = await p.dialogos();
    if (abertos.length > 0) {
      throw falhaJanelaAberta(abertos[0]!);
    }
    const antes = await p.identidade();
    let captura: { leitura: LeituraNavegador; dialogos: DialogoNavegador[]; jpeg: string; depois: IdentidadeSnapshot };
    try {
      const leitura = await p.ler();
      const dialogos = abertos;
      const { jpeg } = await p.print();
      captura = { leitura, dialogos, jpeg, depois: await p.identidade() };
    } catch (e) {
      // A navegação no meio também chega como erro do comando ("Execution context was destroyed"), não só como
      // identidade diferente: com a página mudada (ou sem identidade), repete; com ela parada, o erro é de verdade.
      if (!ehFalhaNavegador(e)) throw e;
      const agora = await p.identidade().catch(() => null);
      if (agora?.chave === antes.chave) throw e;
      continue;
    }
    const { leitura, dialogos, jpeg, depois } = captura;
    if (antes.chave !== depois.chave) continue;
    return { ...leitura, url: depois.url, snapshotId: randomUUID(), navigationGeneration: p.geracao(depois.chave), viewport: depois.viewport, dialogos, jpeg };
  }
  throw new FalhaNavegador("acao_falhou", PAGINA_NAO_ASSENTA);
}

/**
 * O Chrome do bot se apresenta como o mesmo Chrome com janela (definido em 2026-11-22, teste do dono: o IMDb devolvia
 * "403 Forbidden"; referência: o OpenMausBot, que usa o mesmo agent-browser). Sem janela (`--headless=new`), o Chrome só
 * se denuncia pela palavra "HeadlessChrome" na identificação e por `navigator.webdriver`, que vem da marca de automação;
 * o resto é o que o mesmo binário diz com janela. Nada é inventado: a versão é a do próprio binário, o sistema é o da
 * máquina. Medido no IMDb (firewall da Amazon): 403 → página normal.
 */
export const ARGS_CHROME_DO_BOT = [
  "--disable-blink-features=AutomationControlled",
  // Ponto 09 dos cenários (2026-11-22): o cache de cada perfil fica em até 64 MB e o Chrome não baixa os modelos do
  // "optimization guide" (41 MB por bot no teste).
  "--disk-cache-size=67108864",
  // QA do navegador no Windows (2026-11-25): o agent-browser já passa `--disable-features=Translate`, e o Chrome só lê
  // o último `--disable-features` da linha, então o Translate voltava ligado. Vai junto aqui.
  "--disable-features=Translate,OptimizationGuideModelDownloading,OptimizationHintsFetching,OptimizationTargetPrediction,OptimizationHints",
  // Idem: sem idioma, o perfil nascia em en-US e os sites (Google, Google Flights) respondiam como para os EUA. O nod
  // fala português (o OpenMausBot passa `--lang` com o idioma do app).
  "--lang=pt-BR",
  "--accept-lang=pt-BR",
] as const;

/**
 * A identificação que o mesmo Chrome dá com janela: a dele sem janela com "HeadlessChrome/" trocado por "Chrome/" (o
 * OpenMausBot faz igual). null = não é um Chrome sem janela (já se apresenta como Chrome) ou não parece Chrome.
 */
export function identificacaoComJanela(semJanela: string): string | null {
  if (!semJanela.includes("HeadlessChrome/")) return null;
  const comJanela = semJanela.replace("HeadlessChrome/", "Chrome/");
  return / Chrome\/\d+[.\d]* /u.test(comJanela) && !/headless/iu.test(comJanela) ? comJanela : null;
}

/** A sessão à parte (perfil próprio, nenhum bot) que pergunta ao Chrome como ele se apresenta. */
export const SESSAO_IDENTIDADE = "identidade";
/** definido em 2026-11-25: o download direto (quando o do agent-browser falha) segue até 5 redirecionamentos e 200 MB. */
const SALTOS_DO_DOWNLOAD = 5;
const LIMITE_DOWNLOAD_BYTES = 200 * 1024 * 1024;

/**
 * O cookie do perfil vale para o endereço, como o Chrome decide (RFC 6265 §5.1.3 e §5.1.4).
 * O `cookies` do agent-browser segue o CDP: `.exemplo.com` é cookie de domínio (vale nos subdomínios);
 * `exemplo.com`, sem ponto, é só do site (QA r217: no Chromium real o Chrome não o manda a `a.exemplo.com`).
 * Caminho casa por segmento: `/conta` vale em `/conta` e `/conta/x`, não em `/contas`.
 */
export function cookieVale(c: Record<string, unknown>, u: URL): boolean {
  const bruto = str(c.domain).toLowerCase();
  const soDoSite = !bruto.startsWith(".");
  const dominio = bruto.replace(/^\./, "");
  const host = u.hostname.toLowerCase();
  if (!dominio || (host !== dominio && (soDoSite || !host.endsWith(`.${dominio}`)))) return false;
  const caminho = str(c.path) || "/";
  const p = u.pathname || "/";
  if (p !== caminho && !(p.startsWith(caminho) && (caminho.endsWith("/") || p[caminho.length] === "/"))) return false;
  return c.secure !== true || u.protocol === "https:";
}

/** definido em 2026-12-08: cada leitura da quietude (eval, rede, diálogo) é curta; um diálogo aberto trava o eval. */
const PRAZO_LEITURA_QUIETUDE_MS = 3_000;
/** definido em 2026-12-08: o que sobra do prazo da fila remota para a ação responder depois de assentar. */
const MARGEM_QUIETUDE_MS = 2_000;
/** medido em 2026-11-20: `wait --text` sem casar só volta aos 25 s ("Wait timed out after 25000ms"); o contrato é 10 s. */
const PRAZO_ESPERAR_MS = 12_000;
/** definido em 2026-11-20: a árvore de uma página grande cabe folgada; o proxy corta para o modelo (ler_mais). */
const LIMITE_SAIDA = 4 * 1024 * 1024;
const LIMITE_STDERR = 16 * 1024;

const PACOTE_POR_PLATAFORMA: Readonly<Record<string, string>> = {
  "darwin-arm64": "@agent-browser/cli-darwin-arm64",
  "darwin-x64": "@agent-browser/cli-darwin-x64",
  "linux-x64": "@agent-browser/cli-linux-x64-gnu",
  "linux-arm64": "@agent-browser/cli-linux-arm64-gnu",
  // 2026-11-22 (o navegador no PC): o pacote do Windows serve x64 e arm64 (o lock diz as duas cpus).
  "win32-x64": "@agent-browser/cli-win32-x64-msvc",
  "win32-arm64": "@agent-browser/cli-win32-x64-msvc",
};

/** O nome do executável do agent-browser na plataforma (no Windows, `agent-browser.exe`). */
export const nomeDoBinario = (plataforma: string = process.platform): string => (plataforma.startsWith("win32") ? "agent-browser.exe" : "agent-browser");

/**
 * As variáveis do sistema que o agent-browser e o Chrome precisam além do PATH e do HOME. No Windows, sem SystemRoot,
 * LOCALAPPDATA, USERPROFILE e TEMP o Chrome não sobe (e o agent-browser não acha a pasta dele). Nenhuma variável do nod
 * (chaves, banco) passa: só estes nomes.
 */
export function ambienteDoSistema(env: Readonly<Record<string, string | undefined>> = process.env, plataforma: string = process.platform): Record<string, string> {
  const nomes = plataforma === "win32"
    ? ["SystemRoot", "SYSTEMROOT", "windir", "SystemDrive", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "ProgramData", "COMSPEC", "PATHEXT", "HOMEDRIVE", "HOMEPATH", "USERNAME", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE"]
    : ["TMPDIR"];
  const saida: Record<string, string> = {};
  for (const n of nomes) { const v = env[n]; if (v) saida[n] = v; }
  return saida;
}

/** O binário nativo do agent-browser desta plataforma, pelo pacote da plataforma ou pelo bin/ do pacote principal. */
export function binarioAgentBrowser(plataforma = `${process.platform}-${process.arch}`): string | null {
  const req = createRequire(import.meta.url);
  const pacote = PACOTE_POR_PLATAFORMA[plataforma];
  const candidatos: string[] = [];
  if (pacote) {
    try { candidatos.push(join(dirname(req.resolve(`${pacote}/package.json`)), "bin", nomeDoBinario(plataforma))); } catch { /* tenta o principal */ }
  }
  try { candidatos.push(join(dirname(req.resolve("agent-browser/package.json")), "bin", `agent-browser-${plataforma}`)); } catch { /* sem o pacote */ }
  return candidatos.find((c) => existsSync(c)) ?? null;
}

const idLimpo = (agenteId: string): string => {
  const limpo = agenteId.replace(/[^A-Za-z0-9_-]/g, "");
  if (!limpo) throw new FalhaNavegador("indisponivel", "bot sem id");
  return limpo;
};

/**
 * A pasta do bot em `dados` (perfil com os logins, prints, arquivos): `nod-<id>`, só `[A-Za-z0-9_-]`, até 64. É o nome
 * que a sessão tinha até 2026-11-24; a pasta ficou com ele para os perfis já salvos não se perderem com a troca abaixo.
 */
export function pastaDoBot(agenteId: string): string {
  return `nod-${idLimpo(agenteId)}`.slice(0, 64);
}

/**
 * O nome da sessão do agent-browser para um bot: `nod-` + 12 hex do sha256 do id (estável por bot; 48 bits, sem colisão
 * prática). Curto porque vira o nome do socket do daemon: medido em 2026-11-24 no Mac (agent-browser 0.43.0), o socket
 * fica em `<dir>/namespaces/nod/run/<sessão>.sock` e `nod-<uuid>` sob `~/.agent-browser` dava 104 bytes, acima do
 * sun_path do macOS (103 úteis) — todo `navegador_abrir` falhava com "Session name … is too long".
 */
export function nomeDaSessao(agenteId: string): string {
  return `nod-${createHash("sha256").update(idLimpo(agenteId)).digest("hex").slice(0, 12)}`;
}

/**
 * XUM-66: o nome da sessão do agent-browser para o perfil pedido. O incógnito é `<sessão do bot>-i`: outro daemon e outro
 * Chrome, que sobe sem `AGENT_BROWSER_PROFILE` (medido em 2026-12-08, agent-browser 0.43.0, Chromium 1255: o Chrome sobe
 * com `--user-data-dir=/tmp/agent-browser-chrome-<uuid>` vazio, e o `close` apaga a pasta). O nome cabe no socket do Mac.
 */
export function sessaoDoAgentBrowser(s: Pick<SessaoNavegador, "agenteId" | "perfil">): string {
  return s.perfil === "incognito" ? `${nomeDaSessao(s.agenteId)}-i` : nomeDaSessao(s.agenteId);
}

/**
 * ADR-209: a sessão do agent-browser no navegador nativo é outra (`…-n`): o daemon do Chrome sem janela que ainda
 * estiver de pé (de antes da atualização do app) não é reaproveitado, porque um daemon vivo ignora o `--cdp` novo
 * (medido em 2026-12-14, 0.43.0: `settings.changes[{option:"cdp", applied:false, effect:"relaunch"}]`).
 */
export function sessaoNativaDoAgentBrowser(s: Pick<SessaoNavegador, "agenteId" | "perfil">): string {
  return `${sessaoDoAgentBrowser(s)}-n`;
}

/** O sun_path do macOS tem 104 bytes com o NUL (no Linux, 108): o caminho do socket precisa caber em 103. */
export const LIMITE_CAMINHO_SOCKET = 103;

/** Onde o agent-browser 0.43.0 põe o socket do daemon de uma sessão (medido em 2026-11-24). */
export const caminhoDoSocket = (dirSocket: string, sessao: string, namespace = "nod"): string => join(dirSocket, "namespaces", namespace, "run", `${sessao}.sock`);

/**
 * O diretório curto dos sockets (AGENT_BROWSER_SOCKET_DIR): `/tmp/nod-ab-<uid>`, só do usuário (0700). Sem ele o
 * agent-browser usa `~/.agent-browser`, que num HOME comprido estoura o sun_path de novo. No Windows o daemon não usa
 * socket de arquivo: null (fica o padrão).
 */
export function dirSocketPadrao(plataforma: string = process.platform, uid: number | undefined = process.getuid?.()): string | null {
  if (plataforma === "win32") return null;
  return `/tmp/nod-ab-${uid ?? "u"}`;
}

/** Cria o diretório dos sockets 0700 e confere que é um diretório nosso (não link, não de outro usuário); senão null. */
export async function prepararDirSocket(dir: string): Promise<string | null> {
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const st = await lstat(dir);
    if (!st.isDirectory() || st.isSymbolicLink()) return null;
    const uid = process.getuid?.();
    if (uid !== undefined && st.uid !== uid) return null;
    if ((st.mode & 0o077) !== 0) await chmod(dir, 0o700);
    return dir;
  } catch {
    return null;
  }
}

/** A chave de cifra do estado de um bot (hex de 64), derivada da chave mestra; nunca guardada. */
export function chaveDoBot(segredo: Buffer, agenteId: string): string {
  return Buffer.from(hkdfSync("sha256", segredo, Buffer.alloc(0), `nod-navegador:${agenteId}`, 32)).toString("hex");
}

/**
 * revisto em 2026-11-25 (QA-215): o teto do nome é em BYTES (o ext4/APFS aceitam 255 bytes por nome; 200 deixa folga),
 * não em caracteres — 150 "ç" são 300 bytes e o download caía em ENAMETOOLONG. E o corte sai do meio do nome, nunca da
 * extensão: um `navegador_pdf` de 198 caracteres virava "….p", sem ".pdf".
 */
export const LIMITE_NOME_BYTES = 200;

/** Corta `s` em até `bytes` de UTF-8 sem partir um caractere. */
function cortarEmBytes(s: string, bytes: number): string {
  let out = "";
  let usados = 0;
  for (const ch of s) {
    const n = Buffer.byteLength(ch);
    if (usados + n > bytes) break;
    out += ch;
    usados += n;
  }
  return out;
}

/** Nome de arquivo seguro dentro da pasta do bot: sem caminho, sem começar por ponto, até 200 bytes com a extensão inteira. */
export function nomeDeArquivo(nome: string): string {
  const b = basename(nome.replace(/\\/g, "/")).replace(/[^\p{L}\p{N}._ -]/gu, "_").replace(/^\.+/, "");
  if (!b) throw new FalhaNavegador("alvo_invalido", "nome de arquivo vazio");
  if (Buffer.byteLength(b) <= LIMITE_NOME_BYTES) return b;
  const ponto = b.lastIndexOf(".");
  // Extensão é o trecho curto depois do último ponto (até 16 bytes); mais que isso é parte do nome.
  const ext = ponto > 0 && Buffer.byteLength(b.slice(ponto)) <= 16 ? b.slice(ponto) : "";
  const base = cortarEmBytes(ext ? b.slice(0, ponto) : b, LIMITE_NOME_BYTES - Buffer.byteLength(ext));
  return base + ext;
}

/**
 * revisto em 2026-11-25 (QA-216): um nome que já existe na pasta vira "nome-2.ext" — antes o
 * segundo `navegador_baixar`/`navegador_pdf` com o mesmo nome apagava o primeiro calado e o bot ouvia "ok". Hífen e
 * não parênteses, porque o `nomeDeArquivo` troca parênteses por "_" e o bot não acharia o arquivo no envio.
 */
export function nomeComNumero(nome: string, n: number): string {
  if (n < 2) return nome;
  const ponto = nome.lastIndexOf(".");
  const ext = ponto > 0 && Buffer.byteLength(nome.slice(ponto)) <= 16 ? nome.slice(ponto) : "";
  return `${cortarEmBytes(ext ? nome.slice(0, ponto) : nome, LIMITE_NOME_BYTES - Buffer.byteLength(ext) - 12)}-${n}${ext}`;
}

/**
 * XUM-58: um arquivo aberto para o envio (o descritor já conferido, o nome que o site verá e o stat de quando abriu).
 * `sha256`: o hash do manifesto, quando a origem é um recurso (a cópia tem de bater com ele).
 */
type Origem = { fd: Awaited<ReturnType<typeof open>>; nome: string; info: Stats; sha256?: string };

/** XUM-58: o nome que ainda não está entre `usados` (dois arquivos com o mesmo nome no mesmo envio viram "nome-2.ext"). */
export function nomeLivre(nome: string, usados: readonly string[]): string {
  for (let n = 1; n <= 999; n++) { const c = nomeComNumero(nome, n); if (!usados.includes(c)) return c; }
  throw new FalhaNavegador("alvo_invalido", "arquivos demais com o mesmo nome no envio");
}

/**
 * revisto em 2026-11-25 (QA-216): o agent-browser grava no caminho pedido e não devolve o nome que o site sugeriu; sem
 * nome do bot o arquivo saía "download-<ms>", sem extensão, e o `navegador_enviar_arquivo` seguinte era recusado pelos
 * sites que olham a extensão. A extensão sai da assinatura do conteúdo, só nos formatos que ela identifica sem dúvida.
 */
export function extensaoPeloConteudo(inicio: Buffer): string | null {
  const comeca = (...b: number[]) => b.every((x, i) => inicio[i] === x);
  if (comeca(0x25, 0x50, 0x44, 0x46, 0x2d)) return ".pdf";
  if (comeca(0x89, 0x50, 0x4e, 0x47)) return ".png";
  if (comeca(0xff, 0xd8, 0xff)) return ".jpg";
  if (comeca(0x47, 0x49, 0x46, 0x38)) return ".gif";
  if (comeca(0x50, 0x4b, 0x03, 0x04)) return ".zip";
  return null;
}

const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * A resposta de um comando: `data` no sucesso; senão a falha tipada. Saída que não é JSON é falha do motor (o CLI
 * mudou ou caiu antes de responder).
 */
/** QA-209: a resposta veio de um daemon que acabou de subir (o stream dele nasce ligado). */
export function daemonNovo(data: Record<string, unknown>): boolean {
  const l = obj(data.lifecycle);
  return l.launched === true || l.restartedBackground === true;
}

export function lerResposta(saida: string, codigo: number | null, redigir: (erro: string) => string = (e) => e): Record<string, unknown> {
  const linha = saida.trim().split("\n").filter(Boolean).at(-1) ?? "";
  let r: unknown;
  try { r = JSON.parse(linha); } catch { throw new FalhaNavegador("acao_falhou", codigo === 0 ? "resposta sem JSON" : `o navegador saiu com ${codigo ?? "sinal"}`); }
  const o = obj(r);
  if (o.success === true) return obj(o.data);
  // XUM-58: o erro inteiro passa por `redigir` (o caminho do host sai) antes do corte de 500 caracteres da falha.
  const erro = redigir(str(o.error) || "falhou");
  if (/unknown ref|no element|not found|no node|did not match|not visible|not attached|is not an? (input|select|checkbox)/i.test(erro)) throw new FalhaNavegador("alvo_invalido", erro);
  if (/timed? ?out|timeout/i.test(erro)) throw new FalhaNavegador("tempo_esgotado", erro);
  throw new FalhaNavegador("acao_falhou", erro);
}

export function lerLeitura(data: Record<string, unknown>): LeituraNavegador {
  const refs: Record<string, RefLida> = {};
  for (const [k, v] of Object.entries(obj(data.refs))) {
    if (!/^e\d+$/.test(k)) continue;
    const r = obj(v);
    refs[k] = { papel: str(r.role), nome: str(r.name) };
  }
  return { url: str(data.origin), arvore: str(data.snapshot), refs };
}

export function lerAbas(data: Record<string, unknown>): AbaMotor[] {
  const abas = Array.isArray(data.tabs) ? data.tabs : [];
  return abas.map(obj).filter((a) => a.type === undefined || a.type === "page").map((a) => ({ id: str(a.tabId), ...(typeof a.targetId === "string" && a.targetId ? { targetId: a.targetId } : {}), titulo: str(a.title), url: str(a.url), ativa: a.active === true }));
}

/** O alvo como o agent-browser o entende: ref (`@e3` ou `e3`) vira `@e3`; o resto é seletor CSS. */
export function alvoDoMotor(alvo: string): string {
  const t = alvo.trim();
  return /^@?e\d+$/.test(t) ? `@${t.replace(/^@/, "")}` : t;
}

const DIRECAO: Readonly<Record<string, string>> = { cima: "up", baixo: "down", esquerda: "left", direita: "right" };
const OBTER: Readonly<Record<string, string>> = { url: "url", titulo: "title", valor: "value", atributo: "attr", html: "html", quantos: "count", caixa: "box" };
const POR: Readonly<Record<string, string>> = { papel: "role", texto: "text", rotulo: "label", placeholder: "placeholder" };
const ACAO_PROCURAR: Readonly<Record<string, string>> = { clicar: "click", preencher: "fill", passar_mouse: "hover" };

/** O elemento focado (e, num campo de formulário, o botão que o Enter dispara), em JS de página fixo do servidor. */
export const JS_FOCADO = `(() => { const e = document.activeElement; if (!e || e === document.body) return null;
  const nomeDe = (x) => (x.getAttribute('aria-label') || x.innerText || x.value || x.getAttribute('title') || '').trim().slice(0, 200);
  const tag = e.tagName.toLowerCase(); const tipo = (e.getAttribute('type') || '').toLowerCase();
  if (e.form && tag === 'input' && tipo !== 'submit' && tipo !== 'button') { const b = e.form.querySelector('[type=submit], button:not([type])'); if (b) return { papel: 'button', nome: nomeDe(b) }; return { papel: 'textbox', nome: nomeDe(e) }; }
  const papel = e.getAttribute('role') || (tag === 'a' ? 'link' : tag === 'button' || tipo === 'submit' || tipo === 'button' ? 'button' : tag);
  return { papel, nome: nomeDe(e) }; })()`;

/**
 * O elemento sob o ponto (ou o focado), em JS de página fixo do servidor; o ponto entra como número já conferido. Sobe
 * do nó clicado ao interativo mais próximo (o texto dentro de um botão conta como o botão). O valor de um campo de
 * digitar nunca é lido; o de um input de botão (submit) é o rótulo dele.
 */
export function jsDescreverElemento(ponto: { x: number; y: number } | null): string {
  const alvo = ponto ? `document.elementFromPoint(${Number(ponto.x)}, ${Number(ponto.y)})` : "document.activeElement";
  return `(() => { const bruto = ${alvo}; if (!bruto || bruto === document.body || bruto === document.documentElement) return null;
  const e = bruto.closest('a,button,input,textarea,select,summary,[role],[contenteditable=""],[contenteditable="true"]') || bruto;
  const tag = e.tagName.toLowerCase(); const tipo = (e.getAttribute('type') || '').toLowerCase();
  const botaoInput = tag === 'input' && ['button', 'submit', 'reset', 'image'].includes(tipo);
  const editavel = (tag === 'input' && !botaoInput && !['checkbox', 'radio', 'file', 'range', 'color', 'hidden'].includes(tipo)) || tag === 'textarea' || e.isContentEditable === true;
  const papel = e.getAttribute('role') || (tag === 'a' ? 'link' : tag === 'button' || botaoInput ? 'button' : tag === 'select' ? 'combobox' : tipo === 'checkbox' ? 'checkbox' : tipo === 'radio' ? 'radio' : editavel ? (tipo === 'search' ? 'searchbox' : 'textbox') : tag);
  const texto = (x) => (x || '').replace(/\\s+/g, ' ').trim().slice(0, 200);
  let rotulo = '';
  if (e.labels && e.labels.length) rotulo = e.labels[0].innerText;
  if (!rotulo && e.getAttribute('aria-labelledby')) { const l = document.getElementById(e.getAttribute('aria-labelledby').split(' ')[0]); if (l) rotulo = l.innerText; }
  if (!rotulo) rotulo = e.getAttribute('aria-label') || e.getAttribute('placeholder') || e.getAttribute('title') || e.getAttribute('name') || '';
  const nome = editavel ? '' : (e.getAttribute('aria-label') || (botaoInput ? e.value : e.innerText) || e.getAttribute('title') || e.getAttribute('alt') || '');
  return { papel, nome: texto(nome), rotulo: texto(rotulo), tipo: tipo || null, autocomplete: e.getAttribute('autocomplete'), editavel }; })()`;
}

export const executorPadrao: ExecutorProcesso = ({ bin, args, env, prazoMs, limiteSaida }) => new Promise((resolve) => {
  const filho = spawn(bin, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  let saida = "";
  let erro = "";
  let estourou = false;
  let fim = false;
  const terminar = (codigo: number | null) => {
    if (fim) return;
    fim = true;
    clearTimeout(relogio);
    resolve({ codigo, saida, erro, estourou });
  };
  const relogio = setTimeout(() => { estourou = true; filho.kill("SIGKILL"); }, prazoMs);
  filho.stdout.setEncoding("utf8").on("data", (c: string) => {
    if (saida.length + c.length > limiteSaida) { estourou = true; filho.kill("SIGKILL"); return; }
    saida += c;
  });
  filho.stderr.setEncoding("utf8").on("data", (c: string) => { if (erro.length < LIMITE_STDERR) erro += c.slice(0, LIMITE_STDERR - erro.length); });
  filho.on("error", () => terminar(null));
  filho.on("close", (codigo) => terminar(codigo));
});

export function criarMotorAgentBrowser(o: OpcoesMotorAgentBrowser): MotorNavegador {
  const bin = o.binario ?? binarioAgentBrowser();
  const executor = o.executor ?? executorPadrao;
  const ocioso = o.ociosoMs ?? OCIOSO_PADRAO_MS;
  const relay = o.relay ?? relayPadrao;
  const agora = o.agora ?? Date.now;
  const buscarPadrao = buscarContido();
  const pasta = (s: SessaoNavegador) => join(o.dados, pastaDoBot(s.agenteId));
  const cdpDe = (s: SessaoNavegador): CdpDoPerfil => (o.cdp ?? ((perfil: string) => criarCdpDoPerfil({ perfil })))(join(pasta(s), "perfil"));
  const pedidoDirSocket = o.dirSocket === undefined ? dirSocketPadrao() : o.dirSocket;
  // O agent-browser escolhe a aba ativa no daemon da sessão, não no processo curto do CLI. Por isso a unidade mínima
  // segura é a sessão: ela serializa cada aba e também impede que uma troca de aba atravesse uma ação ainda em voo.
  // Revisto na revisão do XUM-54: a fila prende a OPERAÇÃO inteira (`naVez`), não cada comando: o `inserirTexto` do
  // cofre é foco + insertText pelo relay, o clique por coordenada é move + down + up, e um clique de outra chamada entre
  // os dois passos punha a senha no campo errado. A fila não é reentrante: só a borda pública passa por `naVez`; por
  // dentro, `rodar` e os ajudantes nunca a chamam de novo. A segunda chave (`cmd:`) só serializa cada comando com o
  // `portaDoStream`, que fica fora da fila da operação (a vista abre na hora, como o `assistir` na máquina).
  // XUM-70: a espera de cada operação na fila da sessão vai à telemetria do portão (só no servidor; a máquina não passa).
  const naFila = criarFilaPorAba(o.aoFila ? { observar: o.aoFila, agora } : {});
  /** O que já rodou na operação em curso: um passo com efeito torna desconhecido o prazo que acaba depois dele. */
  const passos = new WeakMap<SessaoNavegador, { efeito: boolean }>();
  function naVez<T>(s: SessaoNavegador, fn: (s: SessaoNavegador) => Promise<T>, comJanela = false): Promise<T> {
    return naFila(`op:${sessaoDoAgentBrowser(s)}`, async () => {
      if (s.prazoEm !== undefined && s.prazoEm <= agora()) throw new FalhaNavegador("tempo_esgotado", "o prazo venceu na fila; nada foi executado");
      const daVez: SessaoNavegador = { ...s };
      passos.set(daVez, { efeito: false });
      if (!comJanela) await conferirJanela(daVez);
      return fn(daVez);
    }, s.agenteId);
  }
  const serial = <A extends unknown[], R>(f: (s: SessaoNavegador, ...a: A) => Promise<R>) => (s: SessaoNavegador, ...a: A): Promise<R> => naVez(s, (daVez) => f(daVez, ...a));
  /** XUM-69: a operação que roda com a janela do site aberta (responder a ela, fechar o Chrome): não pergunta antes. */
  const serialComJanela = <A extends unknown[], R>(f: (s: SessaoNavegador, ...a: A) => Promise<R>) => (s: SessaoNavegador, ...a: A): Promise<R> => naVez(s, (daVez) => f(daVez, ...a), true);
  /**
   * Conferida a cada comando, não uma vez por processo (QA-208, 2026-11-25): a limpeza do /tmp pode apagar a pasta com o
   * motor vivo, e aí quem a refaz é o agent-browser (0755, medido no Chromium real) ou outro usuário (link ou pasta dele),
   * por onde passariam os comandos do bot, inclusive o `fill` com a senha do cofre. Custa um mkdir e um lstat.
   */
  const socketPronto = (): Promise<string | null> => (pedidoDirSocket ? prepararDirSocket(pedidoDirSocket) : Promise.resolve(null));

  /**
   * definido em 2026-12-07 (XUM-56): uma contenção por motor, criada na primeira vez que um Chrome sobe. A porta fica
   * no `dados` para o Chrome que sobreviveu ao reinício do processo seguir achando o proxy; se ela mudar, o
   * agent-browser vê o `--args` diferente e reabre o Chrome (session-management, 0.43.0). Falhou: tenta de novo no
   * próximo comando, e este não sobe Chrome nenhum.
   */
  let rede: Promise<Pick<ContencaoRede, "argsChrome">> | null = null;
  async function argsDaRede(): Promise<readonly string[]> {
    rede ??= (o.rede ?? (async () => { await mkdir(o.dados, { recursive: true }); return criarContencaoRede({ arquivoPorta: join(o.dados, "rede-porta") }); }))();
    try {
      return (await rede).argsChrome;
    } catch {
      rede = null;
      throw new FalhaNavegador("indisponivel", "a contenção de rede do navegador não subiu");
    }
  }

  /**
   * A identificação com janela, perguntada ao próprio Chrome uma vez por processo (revisto em 2026-11-22: ler a versão do
   * binário só valia com o caminho configurado, e no teste do dono o agent-browser escolhia o Chrome sozinho — o IMDb
   * seguiu no 403). Numa sessão à parte: abre, lê `navigator.userAgent`, fecha; os bots sobem depois já com ela. Falhou,
   * fica a do agent-browser (só a marca de automação sai).
   */
  let identificacao: Promise<string | null> | null = null;
  function identificacaoDoChrome(): Promise<string | null> {
    identificacao ??= (async () => {
      if (!bin) return null;
      const sessaoId = { agenteId: SESSAO_IDENTIDADE };
      await mkdir(pasta(sessaoId), { recursive: true });
      const socket = await socketPronto();
      const contido = await argsDaRede().catch(() => null);
      // Sem a contenção, não guarda o "sem identificação" para sempre: o próximo comando pergunta de novo.
      if (!contido) { identificacao = null; return null; }
      const args = (a: readonly string[]) => [...a, "--session", nomeDaSessao(SESSAO_IDENTIDADE), "--json", "--no-webmcp"];
      try {
        const r = await executor({ bin, args: args(["eval", "navigator.userAgent"]), env: ambiente(sessaoId, null, socket, contido), prazoMs: PRAZO_COMANDO_MS, limiteSaida: LIMITE_SAIDA });
        const ua = lerResposta(r.saida, r.codigo).result;
        return typeof ua === "string" ? identificacaoComJanela(ua) : null;
      } catch {
        return null;
      } finally {
        await executor({ bin, args: args(["close"]), env: ambiente(sessaoId, null, socket, contido), prazoMs: PRAZO_COMANDO_MS, limiteSaida: LIMITE_SAIDA }).catch(() => undefined);
      }
    })();
    return identificacao;
  }

  const vigiaPermissoes = criarVigiaPermissoes();
  /** Env limpo: só o que o CLI e o daemon precisam; nenhuma variável do servidor (chaves, banco) passa. */
  function ambiente(s: SessaoNavegador, agente: string | null, socket: string | null, contido: readonly string[], cdp: Readonly<Record<string, string>> | null = null): Record<string, string> {
    const base = pasta(s);
    // XUM-74: a vigia de permissões entra como script de início de página só quando o arquivo já está na pasta do bot.
    const vigia = vigiaPermissoes.caminho(base);
    return {
      ...ambienteDoSistema(),
      ...(socket ? { AGENT_BROWSER_SOCKET_DIR: socket } : {}),
      PATH: process.env.PATH ?? process.env.Path ?? "/usr/bin:/bin",
      HOME: process.env.HOME ?? process.env.USERPROFILE ?? base,
      AGENT_BROWSER_SESSION: cdp ? sessaoNativaDoAgentBrowser(s) : sessaoDoAgentBrowser(s),
      AGENT_BROWSER_NAMESPACE: "nod",
      // XUM-66: o incógnito não aponta perfil nem chave: o agent-browser sobe um perfil temporário vazio e o apaga no
      // `close`. Os arquivos baixados seguem na pasta do bot (são trabalho do bot, não estado do site).
      // ADR-209: no navegador nativo o perfil é a sessão do bot no app (o agent-browser só se conecta), e a senha do
      // relay vai no cabeçalho do WebSocket, pelo ambiente (nunca no argv, que outro processo lê).
      ...(cdp ? { AGENT_BROWSER_CDP_HEADERS: JSON.stringify(cdp) } : s.perfil === "incognito" ? {} : { AGENT_BROWSER_PROFILE: join(base, "perfil"), AGENT_BROWSER_ENCRYPTION_KEY: chaveDoBot(o.segredo, s.agenteId) }),
      AGENT_BROWSER_DOWNLOAD_PATH: join(base, "arquivos"),
      AGENT_BROWSER_IDLE_TIMEOUT_MS: String(ocioso),
      AGENT_BROWSER_NO_VERSION_CHECK: "1",
      AGENT_BROWSER_NO_WEBMCP: "1",
      AGENT_BROWSER_SCREENSHOT_FORMAT: "jpeg",
      AGENT_BROWSER_SCREENSHOT_QUALITY: "95",
      // medido em 2026-12-02 (0.43.0): depois de set viewport 800×1000, o stream ainda limita a 720 px
      // e entrega 576×720. Tetos do viewport do nod preservam os pixels também nos painéis altos.
      AGENT_BROWSER_STREAM_QUALITY: "95",
      AGENT_BROWSER_STREAM_MAX_WIDTH: "1440",
      AGENT_BROWSER_STREAM_MAX_HEIGHT: "2400",
      ...(cdp ? {} : {
        ...(o.chrome ? { AGENT_BROWSER_EXECUTABLE_PATH: o.chrome } : {}),
        AGENT_BROWSER_ARGS: [...ARGS_CHROME_DO_BOT, ...contido].join(","),
        ...(agente ? { AGENT_BROWSER_USER_AGENT: agente } : {}),
      }),
      ...(vigia ? { AGENT_BROWSER_INIT_SCRIPTS: vigia } : {}),
    };
  }

  /**
   * ADR-209: a primeira vez que um bot usa o navegador nativo, os cookies do perfil antigo dele (o do Chrome sem janela,
   * nesta mesma máquina) vão para a sessão do app: quem já estava logado nos sites continua. Uma vez por bot (a marca
   * `nativo-migrado` na pasta dele); o que não é cookie (localStorage, IndexedDB) não vem. Falhou: a marca não é gravada
   * e a próxima abertura do app tenta de novo; o comando do bot nunca espera além desta tentativa.
   */
  const trazidos = new Map<string, Promise<void>>();
  function trazerDoPerfilAntigo(s: SessaoNavegador, contido: readonly string[]): Promise<void> {
    if (!o.nativo || !bin || s.perfil === "incognito") return Promise.resolve();
    const feito = trazidos.get(s.agenteId);
    if (feito) return feito;
    const nativo = o.nativo;
    const caminhoDoBinario = bin;
    const tarefa = (async () => {
      const marca = join(pasta(s), "nativo-migrado");
      if (existsSync(marca) || !existsSync(join(pasta(s), "perfil"))) return;
      const antigo = { agenteId: s.agenteId };
      const env = ambiente(antigo, null, await socketPronto(), contido);
      const cli = (a: readonly string[]) => executor({ bin: caminhoDoBinario, args: [...a, "--session", sessaoDoAgentBrowser(antigo), "--json", "--no-webmcp"], env, prazoMs: PRAZO_COMANDO_MS, limiteSaida: LIMITE_SAIDA });
      let cookies: CookieNavegador[] = [];
      try {
        const r = await cli(["cookies"]);
        const lidos = lerResposta(r.saida, r.codigo).cookies;
        cookies = (Array.isArray(lidos) ? lidos : []).map(obj).filter((c) => typeof c.name === "string" && typeof c.value === "string" && typeof c.domain === "string").map((c) => ({
          name: str(c.name), value: str(c.value), domain: str(c.domain), path: typeof c.path === "string" && c.path ? c.path : "/", expires: typeof c.expires === "number" ? c.expires : -1,
          secure: c.secure === true, httpOnly: c.httpOnly === true, sameSite: c.sameSite === "Strict" || c.sameSite === "None" ? c.sameSite : "Lax",
        }));
      } finally {
        await cli(["close"]).catch(() => undefined);
      }
      await nativo.importarCookies(antigo, cookies);
      await open(marca, "w").then((f) => f.close());
    })().catch(() => undefined);
    trazidos.set(s.agenteId, tarefa);
    return tarefa;
  }

  async function rodarDireto(s: SessaoNavegador, args: readonly string[], prazoMs: number, efeito: boolean): Promise<Record<string, unknown>> {
    if (!bin) throw new FalhaNavegador("indisponivel", "o agent-browser não está instalado nesta máquina");
    await mkdir(join(pasta(s), "arquivos"), { recursive: true });
    await vigiaPermissoes.garantir(pasta(s), fichaDaVigia(o.segredo, s.agenteId));
    const contido = await argsDaRede();
    // ADR-209: com o app hospedando as abas, o comando leva o endereço do relay; sem ele, o Chrome sem janela de sempre.
    if (o.nativo) await trazerDoPerfilAntigo(s, contido);
    const nativo = o.nativo ? await o.nativo.endereco(s, contido) : null;
    const r = await executor({
      bin, args: [...args, ...(nativo ? ["--cdp", nativo.url] : []), "--session", nativo ? sessaoNativaDoAgentBrowser(s) : sessaoDoAgentBrowser(s), "--json", "--no-webmcp"],
      env: ambiente(s, nativo ? null : await identificacaoDoChrome(), await socketPronto(), contido, nativo?.cabecalhos ?? null), prazoMs, limiteSaida: LIMITE_SAIDA,
    });
    if (r.estourou) throw efeito ? new FalhaNavegador("efeito_desconhecido", "o prazo terminou depois de a ação começar; confira a página e não repita a ação") : new FalhaNavegador("tempo_esgotado", "o navegador não respondeu a tempo");
    let d: Record<string, unknown>;
    try {
      d = lerResposta(r.saida, r.codigo, (erro) => trocarCaminhos(erro, [[pasta(s), "a pasta do navegador"], [o.dados, "a pasta do navegador"], [o.raizBots ?? join(homedir(), "nod"), "a pasta dos bots"], [homedir(), "~"]]));
    } catch (e) {
      if (e instanceof FalhaNavegador && e.motivo === "tempo_esgotado" && efeito) throw new FalhaNavegador("efeito_desconhecido", "o navegador perdeu a confirmação depois de a ação começar; confira a página e não repita a ação");
      throw e;
    }
    // revisto em 2026-11-25 (QA-209): o daemon nasce com o stream ligado num WebSocket de 127.0.0.1 sem token (agent-browser
    // 0.43.0: aceita qualquer Origin de loopback e o relay só confere o cabeçalho Origin, que um processo forja). Por ele
    // passam os quadros, o JS e os resultados do bot e o `insertText` do cofre com a senha. Daemon novo → desliga; só a
    // vista ao vivo e o relay (por um instante) o religam.
    if (args[0] !== "stream" && args[0] !== "close" && daemonNovo(d)) await rodarDireto(s, ["stream", "disable"], PRAZO_COMANDO_MS, false).catch(() => undefined);
    return d;
  }
  /**
   * Um comando dentro da operação da vez: recebe só o que sobra do prazo da fila remota (`prazoEm`) e é morto nele.
   * `leitura`: o `eval` de JS fixo que só lê. `limpeza`: o que desfaz um risco (fechar o Chrome que segue baixando,
   * desligar o stream sem token) roda mesmo com o prazo da ação vencido, com o prazo próprio.
   */
  async function rodar(s: SessaoNavegador, args: readonly string[], prazoMs = PRAZO_COMANDO_MS, como: { leitura?: true; limpeza?: true } = {}): Promise<Record<string, unknown>> {
    const efeito = !como.leitura && comandoPodeTerEfeito(args);
    const passo = passos.get(s);
    return naFila(`cmd:${sessaoDoAgentBrowser(s)}`, async () => {
      const nome = sessaoDoAgentBrowser(s);
      const perguntaDeJanela = args[0] === "dialog" && args[1] === "status";
      try {
        const r = await rodarNaVez(s, args, prazoMs, como, efeito, passo);
        // Revisão do XUM-69: responder a uma janela solta o JS da página, que pode abrir outra (confirm em cadeia); a
        // operação seguinte pergunta de novo em vez de esperar 30 s presa nela.
        if (args[0] === "close") talvezJanela.delete(nome);
        else if (args[0] === "dialog" && !perguntaDeJanela) talvezJanela.add(nome);
        else if (efeito && !NAO_ABREM_JANELA.has(args[0] ?? "")) talvezJanela.add(nome);
        return r;
      } catch (e) {
        // Revisão do XUM-69: o comando que estourou o prazo pode estar preso numa janela que ele mesmo abriu (o `eval` do
        // bot que clica num botão com confirm não volta até a resposta): a operação seguinte pergunta antes.
        if (ehFalhaNavegador(e) && (e.motivo === "efeito_desconhecido" || e.motivo === "tempo_esgotado") && !perguntaDeJanela && args[0] !== "close") talvezJanela.add(nome);
        throw e;
      }
    });
  }
  /**
   * XUM-69 (medido no Chromium real): com um confirm/prompt aberto, `eval`, `snapshot`, `screenshot` e as ações esperam o
   * prazo inteiro (30 s cada) e o clique que o abriu voltava "ok" depois de travar a fila. Uma ação com efeito pode ter
   * aberto uma janela; a OPERAÇÃO seguinte pergunta antes (`dialog status`, uma ida curta ao daemon, só depois de ação; os
   * passos de dentro de uma operação, como o move + down + up do clique por coordenada, não) e, com a janela aberta, falha
   * na hora com `falhaJanelaAberta`. Sem janela, a marca sai e nada mais é perguntado.
   */
  const talvezJanela = new Set<string>();
  async function conferirJanela(s: SessaoNavegador): Promise<void> {
    const nome = sessaoDoAgentBrowser(s);
    if (!talvezJanela.has(nome)) return;
    const d = await rodarDireto(s, ["dialog", "status"], PRAZO_STATUS_JANELA_MS, false).catch(() => null);
    if (d?.hasDialog === true) throw falhaJanelaAberta({ tipo: str(d.type).slice(0, 40), mensagem: str(d.message).slice(0, 2_000), textoPadrao: null });
    talvezJanela.delete(nome);
  }
  function rodarNaVez(s: SessaoNavegador, args: readonly string[], prazoMs: number, como: { leitura?: true; limpeza?: true }, efeito: boolean, passo: { efeito: boolean } | undefined): Promise<Record<string, unknown>> {
    {
      let prazo = prazoMs;
      if (s.prazoEm !== undefined && !como.limpeza) {
        prazo = Math.min(prazoMs, s.prazoEm - agora());
        if (prazo <= 0) {
          throw passo?.efeito
            ? new FalhaNavegador("efeito_desconhecido", "o prazo acabou no meio da ação, depois de uma parte dela acontecer; confira a página e não repita a ação")
            : new FalhaNavegador("tempo_esgotado", "o prazo venceu antes deste passo; nenhuma ação com efeito foi executada");
        }
      }
      if (passo && efeito) passo.efeito = true;
      return rodarDireto(s, args, prazo, efeito);
    }
  }
  const geracoes = contadorDeGeracoes();
  const quietudeLigada = o.quietude !== false;
  function portaQuietude(s: SessaoNavegador): PortaQuietude {
    const ler = (args: readonly string[], prazoMs = PRAZO_LEITURA_QUIETUDE_MS) => rodar(s, args, Math.min(PRAZO_LEITURA_QUIETUDE_MS, prazoMs), { leitura: true });
    return {
      avaliar: async (js, prazoMs) => (await ler(["eval", "-b", Buffer.from(js, "utf8").toString("base64")], prazoMs)).result,
      requisicoes: (prazoMs) => ler(["network", "requests"], prazoMs),
      limpar: (prazoMs) => ler(["network", "requests", "--clear"], prazoMs),
      dialogoAberto: async (prazoMs) => (await ler(["dialog", "status"], prazoMs)).hasDialog === true,
      agora,
      dormir: (ms) => new Promise((ok) => setTimeout(ok, ms)),
    };
  }
  /** O teto da espera: o pedido, menos o que a fila remota precisa para a resposta voltar a tempo. */
  const tetoQuietude = (s: SessaoNavegador, teto: number) => (s.prazoEm === undefined ? teto : Math.min(teto, s.prazoEm - agora() - MARGEM_QUIETUDE_MS));
  /**
   * XUM-64: a ação entre a linha de base e a espera da página. Sem base (a página não respondeu ao eval), a ação roda
   * igual e volta sem assentamento: a medição nunca impede nem atrasa além do teto uma ação.
   */
  async function assentada<T>(s: SessaoNavegador, acao: () => Promise<T>): Promise<{ valor: T; assentamento?: Assentamento }> {
    if (!quietudeLigada) return { valor: await acao() };
    const porta = portaQuietude(s);
    const base = await baseDaPagina(porta, true);
    const valor = await acao();
    if (!base) return { valor };
    return { valor, assentamento: await aguardarQuietude(porta, base, tetoQuietude(s, TETO_ACAO_MS)) };
  }
  const soAssentamento = async (s: SessaoNavegador, acao: () => Promise<unknown>): Promise<Assentamento | void> => (await assentada(s, acao)).assentamento;
  async function dialogosSnapshot(s: SessaoNavegador): Promise<DialogoNavegador[]> {
    const d = await rodar(s, ["dialog", "status"], PRAZO_COMANDO_MS, { leitura: true });
    if (d.hasDialog !== true) return [];
    return [{ tipo: str(d.type).slice(0, 40), mensagem: str(d.message).slice(0, 2_000), textoPadrao: typeof d.defaultPrompt === "string" ? d.defaultPrompt.slice(0, 2_000) : null }];
  }
  async function capturarPrint(s: SessaoNavegador, paginaInteira = false, prazoMs = PRAZO_COMANDO_MS): Promise<{ jpeg: string }> {
    const dir = join(pasta(s), "prints");
    await mkdir(dir, { recursive: true });
    const caminho = join(dir, `${randomUUID()}.jpg`);
    try {
      await rodar(s, ["screenshot", caminho, ...(paginaInteira ? ["--full"] : [])], prazoMs);
      return { jpeg: (await readFile(caminho)).toString("base64") };
    } finally { await rm(caminho, { force: true }); }
  }
  const alvoOuFalha = (alvo: string) => {
    const a = alvoDoMotor(alvo);
    if (!a) throw new FalhaNavegador("alvo_invalido", "alvo vazio");
    return a;
  };
  /** Seleciona de novo a aba ativa, para o stream se prender a ela (ver abaNova). Falhar aqui não desfaz a ação. */
  async function reselecionarAtiva(s: SessaoNavegador): Promise<void> {
    try {
      const ativa = lerAbas(await rodar(s, ["tab"])).find((a) => a.ativa);
      if (ativa?.id) await rodar(s, ["tab", ativa.id]);
    } catch { /* a aba nova já está aberta; o quadro só demora a acompanhar */ }
  }
  /** O endereço absoluto que um alvo aponta: o próprio alvo, se já é um http(s), ou o `href` do elemento. */
  async function linkDoAlvo(s: SessaoNavegador, alvo: string): Promise<string | null> {
    if (/^https?:\/\//i.test(alvo.trim())) return alvo.trim();
    const d = await rodar(s, ["get", "attr", alvoOuFalha(alvo), "href"]);
    const href = str(d.value);
    if (!href) return null;
    const base = str(d.origin) || str((await rodar(s, ["get", "url"])).url);
    try { return new URL(href, base || undefined).toString(); } catch { return null; }
  }
  /** ADR-209: no app, a sessão do bot recebe o arquivo do clique; o prazo cancela o download (sem fechar aba nenhuma). */
  async function baixarPeloClique(s: SessaoNavegador, nativo: NavegadorNativoDoMotor, alvo: string, caminho: string): Promise<void> {
    const espera = nativo.esperarDownload(s, caminho);
    let relogio: ReturnType<typeof setTimeout> | undefined;
    const prazo = new Promise<never>((_, falhar) => { relogio = setTimeout(() => falhar(new FalhaNavegador("tempo_esgotado", "o download não terminou a tempo e foi cancelado")), PRAZO_ABRIR_MS); });
    // A espera pode falhar antes de alguém aguardar (o clique ainda em voo): sem este ouvinte seria rejeição solta.
    espera.fim.catch(() => undefined);
    try {
      await rodar(s, ["click", alvo]);
      await Promise.race([espera.fim, prazo]);
    } catch (e) {
      espera.cancelar();
      throw e instanceof FalhaNavegador ? e : new FalhaNavegador("acao_falhou", e instanceof Error ? e.message : "o download falhou");
    } finally { clearTimeout(relogio); }
  }
  /** O download direto: cookies do perfil do bot que valem para o endereço, redirecionamento conferido salto a salto. */
  async function baixarDireto(s: SessaoNavegador, inicio: string, caminho: string): Promise<number> {
    const buscar = o.buscar ?? buscarPadrao;
    const lidos = (await rodar(s, ["cookies"]).catch(() => ({} as Record<string, unknown>))).cookies;
    const cookies = (Array.isArray(lidos) ? lidos : []).map(obj);
    const agente = o.nativo ? o.nativo.agente : await identificacaoDoChrome();
    let url = inicio;
    for (let salto = 0; salto <= SALTOS_DO_DOWNLOAD; salto++) {
      if (!enderecoPermitido(url)) throw new FalhaNavegador("acao_falhou", "o download aponta para um endereço que o navegador do bot não abre");
      const u = new URL(url);
      const cabecalho = cookies.filter((c) => cookieVale(c, u)).map((c) => `${str(c.name)}=${str(c.value)}`).join("; ");
      const r = await buscar(url, { redirect: "manual", signal: AbortSignal.timeout(PRAZO_ABRIR_MS), headers: { ...(cabecalho ? { cookie: cabecalho } : {}), ...(agente ? { "user-agent": agente } : {}), "accept-language": "pt-BR,pt;q=0.9" } });
      const proximo = r.headers.get("location");
      if (r.status >= 300 && r.status < 400 && proximo) { url = new URL(proximo, url).toString(); continue; }
      if (!r.ok) throw new FalhaNavegador("acao_falhou", `o site respondeu ${r.status} ao download`);
      const tamanho = Number(r.headers.get("content-length") ?? "0");
      if (tamanho > LIMITE_DOWNLOAD_BYTES) throw new FalhaNavegador("acao_falhou", "o arquivo passa de 200 MB");
      return await gravarComTeto(r, caminho);
    }
    throw new FalhaNavegador("acao_falhou", "o download redirecionou vezes demais");
  }
  /**
   * medido em 2026-11-25 (QA Nod, r216): com `arrayBuffer()` o corpo inteiro ia para a memória antes do teto — um
   * servidor sem `content-length` (chunked) pôs 1,2 GB no processo em 6,5 s antes do "passa de 200 MB", e em 60 s
   * de prazo chegaria a vários GB no motor que serve todos os bots. Agora grava em pedaços e corta no teto.
   */
  async function gravarComTeto(r: Response, caminho: string): Promise<number> {
    const arq = await open(caminho, "w");
    let bytes = 0;
    try {
      if (r.body) {
        const leitor = r.body.getReader();
        for (;;) {
          const { done, value } = await leitor.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > LIMITE_DOWNLOAD_BYTES) { await leitor.cancel().catch(() => {}); throw new FalhaNavegador("acao_falhou", "o arquivo passa de 200 MB"); }
          await arq.write(value);
        }
      }
      await arq.close();
      return bytes;
    } catch (e) {
      await arq.close().catch(() => {});
      await rm(caminho, { force: true }).catch(() => {});
      throw e;
    }
  }
  async function portaDoStream(s: SessaoNavegador): Promise<number | null> {
    let d = await rodar(s, ["stream", "status"]);
    if (d.enabled !== true) {
      await rodar(s, ["stream", "enable"]);
      d = await rodar(s, ["stream", "status"]);
    }
    return typeof d.port === "number" ? d.port : null;
  }
  /**
   * QA-209: o relay precisa do stream ligado; ligado só para este comando, ele volta a desligar no fim — a não ser que já
   * estivesse ligado (a vista ao vivo aberta), que aí fica como estava.
   */
  async function comRelay<T>(s: SessaoNavegador, fn: (porta: number) => Promise<T>): Promise<T> {
    const antes = await rodar(s, ["stream", "status"]);
    if (antes.enabled === true && typeof antes.port === "number") return fn(antes.port);
    const porta = await portaDoStream(s);
    try {
      if (porta === null) throw new FalhaNavegador("indisponivel", "o navegador do bot não está aberto");
      return await fn(porta);
    } finally {
      await rodar(s, ["stream", "disable"], PRAZO_COMANDO_MS, { limpeza: true }).catch(() => undefined);
    }
  }

  /** O nome da pasta do bot para as mensagens: relativo ("Chico/"), nunca o caminho do host (XUM-58). */
  function rotuloDaPasta(s: SessaoNavegador): string {
    const primeiro = s.pastaDoBot?.split(/[\\/]/u).filter(Boolean)[0];
    return primeiro && primeiro !== "." && primeiro !== ".." ? `a pasta do bot (${primeiro}/)` : "a pasta do bot";
  }
  /**
   * Abre (sem copiar) um arquivo da pasta do próprio bot: raiz conhecida, sem `..`, sem link simbólico em nenhum trecho,
   * sem arquivo oculto ou de credencial pelo nome, regular e não vazio, até 200 MB, aberto com O_NOFOLLOW e conferido
   * (dev/ino) depois de aberto. As mensagens dizem a pasta relativa, nunca o caminho do host (XUM-58).
   */
  async function abrirDoBot(s: SessaoNavegador, pedido: string): Promise<Origem> {
    const primeiro = s.pastaDoBot?.split(/[\\/]/u).filter(Boolean)[0];
    if (!primeiro || primeiro === "." || primeiro === "..") throw new FalhaNavegador("recusado", "a pasta deste bot não foi informada");
    const legivel = rotuloDaPasta(s);
    const raizPedida = resolve(o.raizBots ?? join(homedir(), "nod"), primeiro);
    if ((await lstat(raizPedida).catch(() => null))?.isSymbolicLink()) throw new FalhaNavegador("recusado", `${legivel} não pode ser um link simbólico`);
    const raiz = await realpath(raizPedida).catch(() => raizPedida);
    const bruto = pedido.trim();
    const partes = bruto.split(/[\\/]/u);
    const candidato = resolve(isAbsolute(bruto) ? bruto : join(raiz, bruto));
    const fora = relative(raiz, candidato);
    if (!bruto || partes.includes("..") || fora === ".." || fora.startsWith(`..${sep}`) || isAbsolute(fora)) {
      throw new FalhaNavegador("recusado", `arquivo fora da raiz permitida: só ${legivel}`);
    }
    if (partes.some((p) => p.startsWith(".") || /^(?:credentials?|secrets?|id_[a-z0-9_-]+)(?:\..*)?$/iu.test(p))) {
      throw new FalhaNavegador("recusado", `arquivo protegido; a raiz permitida é ${legivel}`);
    }
    let atual = raiz;
    for (const parte of fora.split(sep).filter(Boolean)) {
      atual = join(atual, parte);
      const info = await lstat(atual).catch(() => null);
      if (!info) throw new FalhaNavegador("alvo_invalido", `arquivo não encontrado em ${legivel}`);
      if (info.isSymbolicLink()) throw new FalhaNavegador("recusado", `links simbólicos não são aceitos em ${legivel}`);
    }
    const antes = await stat(candidato);
    if (!antes.isFile() || antes.size <= 0) throw new FalhaNavegador("alvo_invalido", `é preciso um arquivo regular e não vazio em ${legivel}`);
    if (antes.size > LIMITE_DOWNLOAD_BYTES) throw new FalhaNavegador("acao_falhou", "o arquivo passa de 200 MB");
    const fd = await open(candidato, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const depois = await fd.stat();
    if (antes.dev !== depois.dev || antes.ino !== depois.ino || !depois.isFile()) { await fd.close(); throw new FalhaNavegador("recusado", `o arquivo mudou durante a validação em ${legivel}`); }
    return { fd, nome: basename(candidato), info: depois };
  }

  // ---- XUM-58: os recursos (downloads e PDFs com id) e o staging privado dos envios ---------------------------------------

  const dirRecursos = (s: SessaoNavegador) => join(pasta(s), "recursos");
  const dirEnvios = (s: SessaoNavegador) => join(pasta(s), "envios");
  /** Uma pasta só do processo (0700), nunca um link: o recurso e o staging não ficam legíveis por outro usuário da máquina. */
  async function pastaPrivada(dir: string): Promise<string> {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const info = await lstat(dir);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new FalhaNavegador("recusado", "a pasta privada do navegador não é uma pasta");
    if ((info.mode & 0o077) !== 0) await chmod(dir, 0o700);
    return dir;
  }
  async function manifestos(s: SessaoNavegador): Promise<{ validos: RecursoArquivoNavegador[]; lixo: string[] }> {
    const dir = dirRecursos(s);
    const nomes = await readdir(dir).catch(() => [] as string[]);
    const validos: RecursoArquivoNavegador[] = [];
    const lixo: string[] = [];
    for (const n of nomes.filter((x) => x.endsWith(".json"))) {
      const id = n.slice(0, -5);
      const m = ehIdDeRecurso(id) ? lerManifesto(await readFile(join(dir, n), "utf8").then(JSON.parse).catch(() => null)) : null;
      if (m && m.id === id) validos.push(m); else lixo.push(id);
    }
    return { validos, lixo };
  }
  async function apagarRecurso(s: SessaoNavegador, id: string): Promise<void> {
    const dir = dirRecursos(s);
    await rm(join(dir, `${id}.json`), { force: true }).catch(() => undefined);
    if (ehIdDeRecurso(id)) await rm(join(dir, id), { force: true }).catch(() => undefined);
  }
  /** Tira do disco o recurso vencido, o que passou do teto por bot, o manifesto torto e o staging de mais de 1 h. */
  async function varrer(s: SessaoNavegador, folga = 0): Promise<RecursoArquivoNavegador[]> {
    const { validos, lixo } = await manifestos(s);
    const { ficam, saem } = podarRecursos(validos, agora(), Math.max(0, (o.maxRecursos ?? RECURSOS_MAX) - folga));
    await Promise.all([...lixo, ...saem.map((r) => r.id)].map((id) => apagarRecurso(s, id)));
    const envios = await readdir(dirEnvios(s)).catch(() => [] as string[]);
    await Promise.all(envios.map(async (n) => {
      const c = join(dirEnvios(s), n);
      const info = await lstat(c).catch(() => null);
      if (info && agora() - info.mtimeMs > STAGING_TTL_MS) await rm(c, { recursive: true, force: true }).catch(() => undefined);
    }));
    return ficam;
  }
  /**
   * O arquivo que o Chrome (ou o download direto) gravou na pasta de downloads vira recurso: vai para `recursos/<id>` (0600,
   * na pasta 0700), com o mime pelos bytes, o sha256 e a validade num manifesto ao lado. A pasta de downloads não guarda mais
   * nada: o bot e a pessoa chegam ao arquivo só pelo id.
   */
  async function guardarComoRecurso(s: SessaoNavegador, a: { nome: string; caminho: string }, origem: RecursoArquivoNavegador["origem"]): Promise<RecursoArquivoNavegador> {
    await varrer(s, 1);
    const dir = await pastaPrivada(dirRecursos(s));
    const id = randomUUID();
    const destino = join(dir, id);
    await rename(a.caminho, destino);
    try {
      await chmod(destino, 0o600);
      const hash = createHash("sha256");
      let bytes = 0;
      const cabeca: Buffer[] = [];
      let lidosCabeca = 0;
      const fd = await open(destino, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        for await (const pedaco of fd.createReadStream({ autoClose: false }) as AsyncIterable<Buffer>) {
          hash.update(pedaco);
          bytes += pedaco.byteLength;
          if (lidosCabeca < 65_536) { cabeca.push(pedaco.subarray(0, 65_536 - lidosCabeca)); lidosCabeca += Math.min(pedaco.byteLength, 65_536 - lidosCabeca); }
        }
      } finally { await fd.close(); }
      const recurso: RecursoArquivoNavegador = { id, nome: a.nome, mime: mimeDoRecurso(Buffer.concat(cabeca), a.nome, bytes), bytes, sha256: hash.digest("hex"), expiraEm: agora() + RECURSO_TTL_MS, origem };
      const manifesto = await open(join(dir, `${id}.json`), "wx", 0o600);
      try { await manifesto.writeFile(JSON.stringify(recurso)); } finally { await manifesto.close(); }
      return recurso;
    } catch (e) {
      await apagarRecurso(s, id);
      throw e;
    }
  }
  /** O recurso válido pelo id (o manifesto e o arquivo conferidos: tamanho, não é link). Vencido ou de outro bot: não existe. */
  async function abrirRecurso(s: SessaoNavegador, id: string): Promise<{ recurso: RecursoArquivoNavegador; fd: Awaited<ReturnType<typeof open>>; info: Stats }> {
    if (!ehIdDeRecurso(id)) throw new FalhaNavegador("alvo_invalido", "id de arquivo inválido");
    const dir = dirRecursos(s);
    const recurso = lerManifesto(await readFile(join(dir, `${id}.json`), "utf8").then(JSON.parse).catch(() => null));
    if (!recurso || recurso.id !== id || !recursoVale(recurso, agora())) throw new FalhaNavegador("alvo_invalido", "o arquivo não existe mais (os downloads valem 24 h); baixe de novo");
    const fd = await open(join(dir, id), constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => null);
    if (!fd) throw new FalhaNavegador("alvo_invalido", "o arquivo não existe mais; baixe de novo");
    const info = await fd.stat();
    if (!info.isFile() || info.size !== recurso.bytes) { await fd.close(); throw new FalhaNavegador("recusado", "o arquivo mudou depois do download; baixe de novo"); }
    return { recurso, fd, info };
  }
  /**
   * A origem de um item do envio, pelo handle: o id de um recurso; o nome de um download (o recurso mais novo com ele, ou o
   * arquivo antigo que ficou na pasta de downloads); ou um caminho na pasta do bot (`abrirDoBot`).
   */
  async function origemDoEnvio(s: SessaoNavegador, item: string): Promise<Origem> {
    const t = item.trim();
    if (ehIdDeRecurso(t)) { const r = await abrirRecurso(s, t); return { fd: r.fd, nome: r.recurso.nome, info: r.info, sha256: r.recurso.sha256 }; }
    if (!t.includes("/") && !t.includes("\\") && !isAbsolute(t)) {
      const porNome = recursoPeloNome((await manifestos(s)).validos, t, agora());
      if (porNome) { const r = await abrirRecurso(s, porNome.id); return { fd: r.fd, nome: r.recurso.nome, info: r.info, sha256: r.recurso.sha256 }; }
      const antigo = join(pasta(s), "arquivos", nomeDeArquivo(t));
      const info = await lstat(antigo).catch(() => null);
      if (info?.isFile() && !info.isSymbolicLink() && info.size > 0 && info.size <= LIMITE_DOWNLOAD_BYTES) {
        const fd = await open(antigo, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        return { fd, nome: basename(antigo), info: await fd.stat() };
      }
    }
    return abrirDoBot(s, t);
  }
  /**
   * O staging de um envio: uma pasta nova (0700) por chamada, uma cópia 0600 por arquivo com o NOME ORIGINAL (é o nome que o
   * site vê), feita do descritor já aberto. A cópia confere que a origem não mudou durante a cópia (tamanho, mtime, inode) e
   * que não é uma chave privada pelo conteúdo; o total do envio cabe em 200 MB. A pasta fica até STAGING_TTL_MS (o Chrome
   * lê o arquivo quando o site envia o formulário); falhou, sai na hora.
   */
  async function prepararEnvio(s: SessaoNavegador, itens: readonly string[]): Promise<{ dir: string; arquivos: (ArquivoEnviado & { caminho: string })[] }> {
    await varrer(s);
    const raiz = await pastaPrivada(dirEnvios(s));
    const dir = join(raiz, randomUUID());
    await mkdir(dir, { mode: 0o700 });
    const arquivos: (ArquivoEnviado & { caminho: string })[] = [];
    let total = 0;
    try {
      for (const item of itens) {
        const origem = await origemDoEnvio(s, item);
        try {
          total += origem.info.size;
          if (total > LIMITE_DOWNLOAD_BYTES) throw new FalhaNavegador("acao_falhou", "os arquivos do envio passam de 200 MB juntos");
          const nome = nomeLivre(nomeDeArquivo(origem.nome), arquivos.map((a) => a.nome));
          const caminho = join(dir, nome);
          const hash = createHash("sha256");
          let bytes = 0;
          let cabeca = "";
          const saida = await open(caminho, "wx", 0o600);
          try {
            for await (const pedaco of origem.fd.createReadStream({ autoClose: false, start: 0 }) as AsyncIterable<Buffer>) {
              // QA-336: o arquivo inteiro, com a sobra do pedaço anterior (o marcador partido entre dois pedaços também é visto).
              cabeca = cabeca.slice(-SOBRA_MARCADOR_CHAVE) + pedaco.toString("latin1");
              if (cabecaTemChavePrivada(cabeca)) throw new FalhaNavegador("recusado", "o arquivo parece uma chave privada; o navegador do bot não envia credenciais");
              hash.update(pedaco);
              bytes += pedaco.byteLength;
              if (bytes > origem.info.size) throw new FalhaNavegador("recusado", "o arquivo cresceu durante a cópia; tente de novo");
              await saida.write(pedaco);
            }
          } finally { await saida.close(); }
          const depois = await origem.fd.stat();
          if (bytes !== origem.info.size || depois.size !== origem.info.size || depois.mtimeMs !== origem.info.mtimeMs || depois.ino !== origem.info.ino) {
            throw new FalhaNavegador("recusado", "o arquivo mudou durante a cópia; tente de novo");
          }
          const sha256 = hash.digest("hex");
          // O recurso trocado no disco com o mesmo tamanho não vai ao site: a cópia tem de ser o arquivo do manifesto.
          if (origem.sha256 !== undefined && sha256 !== origem.sha256) throw new FalhaNavegador("recusado", "o arquivo mudou depois do download; baixe de novo");
          arquivos.push({ nome, bytes, sha256, caminho });
        } finally { await origem.fd.close().catch(() => undefined); }
      }
      return { dir, arquivos };
    } catch (e) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      throw e;
    }
  }
  /** Reserva um nome livre na pasta (cria o arquivo vazio com `wx`, sem corrida entre dois downloads do mesmo bot). */
  async function arquivoNovoNaPasta(s: SessaoNavegador, nome: string): Promise<{ nome: string; caminho: string }> {
    const base = nomeDeArquivo(nome);
    await mkdir(join(pasta(s), "arquivos"), { recursive: true });
    for (let n = 1; n <= 999; n++) {
      const candidato = nomeComNumero(base, n);
      const caminho = join(pasta(s), "arquivos", candidato);
      try { await (await open(caminho, "wx")).close(); return { nome: candidato, caminho }; } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
    }
    throw new FalhaNavegador("alvo_invalido", `já há 999 arquivos chamados ${base}; escolha outro nome`);
  }
  /** Sem extensão no nome, põe a que o conteúdo mostra (se mostrar) e devolve o nome final. */
  async function comExtensao(s: SessaoNavegador, a: { nome: string; caminho: string }): Promise<{ nome: string; caminho: string }> {
    if (/\.[\p{L}\p{N}]{1,10}$/u.test(a.nome)) return a;
    const fd = await open(a.caminho, "r");
    const inicio = Buffer.alloc(8);
    try { await fd.read(inicio, 0, 8, 0); } finally { await fd.close(); }
    const ext = extensaoPeloConteudo(inicio);
    if (!ext) return a;
    const novo = await arquivoNovoNaPasta(s, `${a.nome}${ext}`);
    await rename(a.caminho, novo.caminho);
    return novo;
  }
  async function apagarDownloadsIncompletos(s: SessaoNavegador): Promise<void> {
    const dir = join(pasta(s), "arquivos");
    const nomes = await readdir(dir).catch(() => [] as string[]);
    await Promise.all(nomes.filter((n) => n.endsWith(".crdownload")).map((n) => rm(join(dir, n), { force: true })));
  }

  return {
    lugar: { tipo: "nod" },
    abrir: serial(async (s, url, novaAba) => {
      const { valor: d, assentamento } = await assentada(s, async () => {
        const d = await rodar(s, novaAba ? ["tab", "new", url] : ["open", url], PRAZO_ABRIR_MS);
        // NOD-507: como no abaNova (o stream preso na aba anterior depois de `tab new`, QA do Windows de 25/11).
        if (novaAba) await reselecionarAtiva(s);
        return d;
      });
      // O título lido depois de assentar: a página de conferência que se recarrega sozinha (IMDb) já trocou de documento.
      let titulo = str(d.title);
      if (assentamento && !titulo) titulo = str(await rodar(s, ["get", "title"], PRAZO_LEITURA_QUIETUDE_MS, { leitura: true }).then((t) => t.title).catch(() => ""));
      return { url: str(d.url) || url, titulo, ...(typeof d.targetId === "string" && d.targetId ? { targetId: d.targetId } : {}), ...(assentamento ? { assentamento } : {}) };
    }),
    ler: serial(async (s, l) => {
      const args = ["snapshot", ...(l?.soInterativos === false ? [] : ["-i"]), ...(l?.dentro ? ["-s", l.dentro] : [])];
      return lerLeitura(await rodar(s, args));
    }),
    snapshot: serial(async (s, l) => {
      // A fila serializa esta operação inteira (XUM-54) e, na máquina, ela é um comando só; o cerco é o de `snapshotCercado`.
      return snapshotCercado({
        identidade: async () => lerIdentidadeSnapshot((await rodar(s, ["eval", "-b", Buffer.from(JS_IDENTIDADE_SNAPSHOT).toString("base64")], PRAZO_COMANDO_MS, { leitura: true })).result),
        ler: async () => lerLeitura(await rodar(s, ["snapshot", ...(l?.soInterativos === false ? [] : ["-i"]), ...(l?.dentro ? ["-s", l.dentro] : [])])),
        dialogos: () => dialogosSnapshot(s),
        print: () => capturarPrint(s, false, PRAZO_PRINT_SNAPSHOT_MS),
        geracao: (chave) => geracoes.proxima(s.agenteId, chave),
      });
    }),
    clicar: serial((s, alvo, duplo) => soAssentamento(s, () => rodar(s, [duplo ? "dblclick" : "click", alvoOuFalha(alvo)]))),
    preencher: serial((s, alvo, texto) => soAssentamento(s, () => rodar(s, ["fill", alvoOuFalha(alvo), texto]))),
    digitar: serial((s, alvo, texto) => soAssentamento(s, () => rodar(s, ["type", alvoOuFalha(alvo), texto]))),
    tecla: serial((s, tecla) => soAssentamento(s, () => rodar(s, ["press", tecla]))),
    rolar: serial((s, r) => soAssentamento(s, async () => {
      if (r.alvo) { await rodar(s, ["scrollintoview", alvoOuFalha(r.alvo)]); return; }
      await rodar(s, ["scroll", DIRECAO[r.direcao ?? "baixo"] ?? "down", String(Math.max(1, Math.min(20_000, Math.round(r.pixels ?? 600))))]);
    })),
    esperar: serial(async (s, e) => {
      // O `wait` do agent-browser espera até 25 s por um alvo ou texto; o contrato é até 10 s, então o prazo do processo corta.
      if (e.alvo) { await rodar(s, ["wait", alvoOuFalha(e.alvo)], PRAZO_ESPERAR_MS); return; }
      if (e.texto) { await rodar(s, ["wait", "--text", e.texto], PRAZO_ESPERAR_MS); return; }
      if (e.ms !== undefined || !quietudeLigada) { await rodar(s, ["wait", String(Math.max(0, Math.min(10_000, Math.round(e.ms ?? 1000))))], PRAZO_ESPERAR_MS); return; }
      // XUM-64: sem alvo, texto nem tempo, espera a página assentar, contando o que já estava no ar (não só o de uma ação).
      const porta = portaQuietude(s);
      const base = await baseDaPagina(porta, false);
      // Sem base porque um alert/confirm/prompt está aberto (o eval falha): o bot precisa responder o diálogo, não esperar.
      if (!base) return { estavel: false, ms: 0, motivo: await porta.dialogoAberto().catch(() => false) ? "dialogo" : "sem_sinal" };
      return aguardarQuietude(porta, base, tetoQuietude(s, TETO_ESPERA_MS));
    }),
    print: serial(async (s, p) => capturarPrint(s, p?.paginaInteira === true)),
    texto: serial(async (s, alvo) => { return str((await rodar(s, ["get", "text", alvo ? alvoOuFalha(alvo) : "body"])).text); }),
    obter: serial(async (s, oQue, alvo, nome) => {
      const verbo = OBTER[oQue] ?? "url";
      const args = ["get", verbo, ...(verbo === "attr" ? [alvoOuFalha(alvo ?? ""), nome ?? ""] : alvo && verbo !== "url" && verbo !== "title" ? [alvoOuFalha(alvo)] : [])];
      const d = await rodar(s, args);
      if (verbo === "box") return { x: d.x, y: d.y, w: d.width, h: d.height };
      const chave = ({ url: "url", title: "title", value: "value", attr: "value", html: "html", count: "count" } as Record<string, string>)[verbo] ?? verbo;
      return d[chave] ?? d.text ?? d.result ?? null;
    }),
    estilos: serial(async (s, alvo) => {
      const st = obj((await rodar(s, ["get", "styles", alvoOuFalha(alvo)])).styles);
      return Object.fromEntries(Object.entries(st).filter(([, v]) => typeof v === "string")) as Record<string, string>;
    }),
    selecionar: serial((s, alvo, opcoes) => soAssentamento(s, () => rodar(s, ["select", alvoOuFalha(alvo), ...opcoes]))),
    marcar: serial((s, alvo, marcado) => soAssentamento(s, () => rodar(s, [marcado ? "check" : "uncheck", alvoOuFalha(alvo)]))),
    passarMouse: serial((s, alvo) => soAssentamento(s, () => rodar(s, ["hover", alvoOuFalha(alvo)]))),
    arrastar: serial((s, de, para) => soAssentamento(s, () => rodar(s, ["drag", alvoOuFalha(de), alvoOuFalha(para)]))),
    mouse: serial(async (s, m) => {
      const x = String(Math.round(m.x));
      const y = String(Math.round(m.y));
      const passos = async () => {
        await rodar(s, ["mouse", "move", x, y]);
        if (m.acao === "clicar") { await rodar(s, ["mouse", "down", "left"]); await rodar(s, ["mouse", "up", "left"]); }
        if (m.acao === "rolar") await rodar(s, ["mouse", "wheel", String(Math.round(m.delta ?? 300))]);
      };
      // Mover o ponteiro não muda a página de propósito: só o clique e a roda esperam assentar.
      if (m.acao === "mover") { await passos(); return; }
      return soAssentamento(s, passos);
    }),
    historico: serial((s, acao) => soAssentamento(s, () => rodar(s, [acao === "voltar" ? "back" : acao === "avancar" ? "forward" : "reload"], PRAZO_ABRIR_MS))),
    abas: serial(async (s) => { return lerAbas(await rodar(s, ["tab"])); }),
    // observado em 2026-11-25 (QA do navegador no Windows): depois de `tab new` (e de fechar a aba ativa), o stream do
    // agent-browser seguia com os quadros da aba anterior — a barra dizia Wikipedia e a imagem era o Climatempo, até no
    // "Assumir o controle". Trocar de aba à mão consertava; o motor faz o mesmo: seleciona de novo a aba ativa.
    abaNova: serial(async (s, url) => { await rodar(s, ["tab", "new", ...(url ? [url] : [])], PRAZO_ABRIR_MS); await reselecionarAtiva(s); }),
    abaTrocar: serial(async (s, id) => { await rodar(s, ["tab", id]); }),
    // XUM-67: pelo CDP do perfil, na vez da sessão (não cruza com um comando do bot no meio).
    // ADR-209: no app não há perfil de Chrome para medir nem congelar (as abas são do processo do app); "não sei" e
    // "não fiz" são as respostas que o zelador já trata.
    recursos: serial(async (s) => (o.nativo ? null : cdpDe(s).recursos())),
    congelarAba: serial(async (s, targetId, congelar) => (o.nativo ? false : cdpDe(s).ciclo(targetId, congelar ? "frozen" : "active"))),
    descarregarAba: serial(async (s, targetId) => (o.nativo ? false : cdpDe(s).descarregar(targetId))),
    abaFechar: serial(async (s, id) => { await rodar(s, ["tab", "close", ...(id ? [id] : [])]); await reselecionarAtiva(s); }),
    quadro: serial(async (s, alvo) => { await rodar(s, ["frame", alvo === null ? "main" : alvoOuFalha(alvo)]); }),
    // Sem linha de base: com o diálogo aberto o eval da página trava. Respondido, a página volta a andar (o confirm de
    // "sair da página" navega): a espera é a do `esperar` sem argumentos, que conta o que já estava no ar.
    // XUM-69: roda com a janela aberta (é a resposta a ela), sem a pergunta de antes.
    dialogo: serialComJanela(async (s, aceitar, texto) => {
      await rodar(s, aceitar ? ["dialog", "accept", ...(texto ? [texto] : [])] : ["dialog", "dismiss"]);
      if (!quietudeLigada) return;
      const porta = portaQuietude(s);
      const base = await baseDaPagina(porta, false);
      return base ? aguardarQuietude(porta, base, tetoQuietude(s, TETO_ACAO_MS)) : undefined;
    }),
    baixar: serial(async (s, alvo, nome) => {
      const a = await arquivoNovoNaPasta(s, nome);
      try {
        if (o.nativo) await baixarPeloClique(s, o.nativo, alvoOuFalha(alvo), a.caminho);
        else await rodar(s, ["download", alvoOuFalha(alvo), a.caminho], PRAZO_ABRIR_MS);
      } catch (e) {
        // medido em 2026-11-25 (QA do navegador no Windows; agent-browser 0.43.0 no Windows e no Linux): o `download`
        // devolve "Download was canceled" (ou estoura o prazo) até para um link simples, e o arquivo nunca chega. Se o
        // alvo é um link, baixa direto daqui com os cookies do próprio perfil do bot (o openbot também salva o download
        // fora do Chrome, numa pasta dele). Cada salto passa pela mesma regra do `abrir`.
        const falhaDoDownload = e instanceof FalhaNavegador && (e.motivo === "acao_falhou" || e.motivo === "tempo_esgotado");
        const url = falhaDoDownload ? await linkDoAlvo(s, alvo).catch(() => null) : null;
        if (e instanceof FalhaNavegador && e.motivo === "tempo_esgotado" && !o.nativo) {
          // Revisto em 2026-11-25 (QA-207): o prazo só mata o CLI; o Chrome do bot seguia baixando sem teto e enchia o disco
          // da máquina. Sem comando de cancelar download no agent-browser, fecha o Chrome do bot (os logins ficam no perfil)
          // e apaga o que ficou pela metade. O link já foi lido acima, antes de fechar a página.
          await rodar(s, ["close"], PRAZO_COMANDO_MS, { limpeza: true }).catch(() => undefined);
          await apagarDownloadsIncompletos(s);
          if (!url) { await rm(a.caminho, { force: true }); throw new FalhaNavegador("tempo_esgotado", "o download não terminou a tempo e foi cancelado; o navegador do bot foi fechado e abre de novo no próximo comando, já sem as abas"); }
        }
        // QA-216: sem o download, o nome reservado (arquivo vazio) não fica na pasta.
        if (!url) { await rm(a.caminho, { force: true }); throw e; }
        try { await baixarDireto(s, url, a.caminho); } catch (e2) { await rm(a.caminho, { force: true }); throw e2; }
      }
      const final = await comExtensao(s, a);
      const recurso = await guardarComoRecurso(s, final, "download");
      return { nome: recurso.nome, bytes: recurso.bytes, recurso };
    }),
    enviarArquivo: serial(async (s, alvo, nomes) => {
      if (!nomes.length) throw new FalhaNavegador("alvo_invalido", "nenhum arquivo para enviar");
      const envio = await prepararEnvio(s, nomes);
      try {
        await rodar(s, ["upload", alvoOuFalha(alvo), ...envio.arquivos.map((a) => a.caminho)]);
      } catch (e) {
        await rm(envio.dir, { recursive: true, force: true }).catch(() => undefined);
        throw e;
      }
      return envio.arquivos.map((a) => ({ nome: a.nome, bytes: a.bytes, sha256: a.sha256 }));
    }),
    pdf: serial(async (s, nome) => {
      const a = await arquivoNovoNaPasta(s, nome.toLowerCase().endsWith(".pdf") ? nome : `${nome}.pdf`);
      try { await rodar(s, ["pdf", a.caminho], PRAZO_ABRIR_MS); } catch (e) { await rm(a.caminho, { force: true }); throw e; }
      const recurso = await guardarComoRecurso(s, a, "pdf");
      return { nome: recurso.nome, bytes: recurso.bytes, recurso };
    }),
    // XUM-54: entra na fila da sessão como as outras operações públicas; só lê o arquivo (não roda comando no Chrome).
    lerRecurso: serial(async (s, id, inicio) => {
      const { recurso, fd } = await abrirRecurso(s, id);
      try {
        if (!Number.isSafeInteger(inicio) || inicio < 0 || (inicio >= recurso.bytes && !(inicio === 0 && recurso.bytes === 0))) throw new FalhaNavegador("alvo_invalido", "fatia fora do arquivo");
        const tamanho = Math.min(RECURSO_FATIA_BYTES, recurso.bytes - inicio);
        const buf = Buffer.alloc(tamanho);
        let lidos = 0;
        while (lidos < tamanho) {
          const { bytesRead } = await fd.read(buf, lidos, tamanho - lidos, inicio + lidos);
          if (bytesRead === 0) break;
          lidos += bytesRead;
        }
        if (lidos !== tamanho) throw new FalhaNavegador("recusado", "o arquivo mudou depois do download; baixe de novo");
        return { total: recurso.bytes, sha256: recurso.sha256, base64: buf.toString("base64") };
      } finally { await fd.close(); }
    }),
    procurar: serial(async (s, p) => {
      const args = ["find", POR[p.por] ?? "text", p.valor, ACAO_PROCURAR[p.acao] ?? "click", ...(p.acao === "preencher" ? [p.texto ?? ""] : []), ...(p.nome ? ["--name", p.nome] : [])];
      return soAssentamento(s, () => rodar(s, args));
    }),
    avaliar: serial(async (s, expressao) => {
      // XUM-74 (QA-459): a leitura da vigia leva a ficha do bot só quando a vigia dele está instalada; sem ela, a marca
      // fica e `DETECTAR_DESAFIO` nem chama a página.
      const js = vigiaPermissoes.caminho(pasta(s)) ? comFichaDaVigia(expressao, fichaDaVigia(o.segredo, s.agenteId)) : expressao;
      return (await rodar(s, ["eval", "-b", Buffer.from(js, "utf8").toString("base64")])).result ?? null;
    }),
    focado: serial(async (s) => {
      const r = obj((await rodar(s, ["eval", "-b", Buffer.from(JS_FOCADO, "utf8").toString("base64")], PRAZO_COMANDO_MS, { leitura: true })).result);
      return typeof r.papel === "string" ? { papel: r.papel, nome: str(r.nome) } : null;
    }),
    descreverElemento: serial(async (s, ponto) => {
      const r = obj((await rodar(s, ["eval", "-b", Buffer.from(jsDescreverElemento(ponto), "utf8").toString("base64")], PRAZO_COMANDO_MS, { leitura: true })).result);
      if (typeof r.papel !== "string") return null;
      return { papel: r.papel, nome: str(r.nome), rotulo: str(r.rotulo), tipo: typeof r.tipo === "string" ? r.tipo : null, autocomplete: typeof r.autocomplete === "string" ? r.autocomplete : null, editavel: r.editavel === true };
    }),
    url: serial(async (s) => { return str((await rodar(s, ["get", "url"])).url); }),
    camposDeLogin: serial(async (s) => {
      const r = obj((await rodar(s, ["eval", "-b", Buffer.from(JS_CAMPOS_LOGIN, "utf8").toString("base64")], PRAZO_COMANDO_MS, { leitura: true })).result);
      return { usuario: r.usuario === true, senha: r.senha === true, codigo: r.codigo === true };
    }),
    // medido em 2026-11-20 (agent-browser 0.43.0, Chrome for Testing 156): o relay aceita `{action:"focus", selector}`
    // (ref `@e1` ou CSS) e `{action:"keyboard", subaction:"insertText", text}`; o texto entra inteiro no campo focado,
    // inclusive num type=password. O comando sai pelo corpo do POST local, nunca pelo argv.
    inserirTexto: serial(async (s, alvo, texto) => {
      const seletor = alvo === null ? null : alvoOuFalha(alvo);
      await comRelay(s, async (porta) => {
        if (seletor !== null && !(await relay(porta, { action: "focus", selector: seletor }).catch(() => false))) throw new FalhaNavegador("alvo_invalido", "não consegui focar o campo");
        if (!(await relay(porta, { action: "keyboard", subaction: "insertText", text: texto }).catch(() => false))) throw new FalhaNavegador("acao_falhou", "o campo não recebeu o texto");
      });
    }),
    // medido em 2026-11-20 (mesma bancada): `{action:"cookies_set", cookies:[{name,value,domain,path,secure,httpOnly,
    // sameSite,expires}]}` grava com os atributos (o Chrome corta a validade em ~400 dias).
    definirCookies: serial(async (s, cookies) => {
      if (!cookies.length) return;
      await comRelay(s, async (porta) => {
        if (!(await relay(porta, { action: "cookies_set", cookies: cookies.map((c) => ({ ...c })) }).catch(() => false))) throw new FalhaNavegador("acao_falhou", "o navegador não aceitou os cookies");
      });
    }),
    portaDoStream,
    tamanho: serial(async (s, w, h) => { await rodar(s, ["set", "viewport", String(Math.round(w)), String(Math.round(h))]); }),
    fechar: serialComJanela(async (s) => {
      await rodar(s, ["close"]).catch((e: unknown) => { if (!ehFalhaNavegador(e) || e.motivo === "indisponivel") throw e; });
      // XUM-58: com o Chrome fechado, nenhum input aponta para as cópias do envio; os recursos ficam (valem 24 h).
      await rm(dirEnvios(s), { recursive: true, force: true }).catch(() => undefined);
    }),
    limparCache: serial(async (s) => {
      const perfil = join(pasta(s), "perfil");
      for (const c of CACHES_DO_PERFIL) await rm(join(perfil, c), { recursive: true, force: true }).catch(() => undefined);
      await o.nativo?.limparCache(s).catch(() => undefined);
      return tamanhoDaPasta(pasta(s));
    }),
    apagarPerfil: serial(async (s) => { geracoes.esquecer(s.agenteId); await o.nativo?.apagar(s).catch(() => undefined); await rm(pasta(s), { recursive: true, force: true }); }),
    espaco: (s) => tamanhoDaPasta(pasta(s)),
  };
}

import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, safeStorage, screen, session, shell, systemPreferences, Tray, type IpcMainInvokeEvent } from "electron";
import { execFile, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { hostname, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { arquivoDaConexao, carregarConexao, carregarMaquinaDoMotor, guardarConexao, pastaDoExecutor, pastaDoMotor, type ConexaoMotor } from "../../motor/conexao.ts";
import { pedirParada, vigiarAtividade } from "../../src/adapters/seu-computador/sinal-entre-processos.ts";
import type { CamposLog } from "../../src/obs/log.ts";
import { redigirDadosSensiveis } from "../../src/domain/segredos.ts";
import { criarIlha } from "../ilha-seu-computador.ts";
import { depsDeVerdade, desinstalar } from "../../motor/desinstalar.ts";
import { criarArquivoDeLog, instalarOuvintesDeQueda, MAX_BYTES_LOG } from "../diagnostico.ts";
import { LARGURA_MINIMA, lerEstadoJanela, medirEstadoJanela, resolverEstadoJanela, type EstadoJanela } from "../janela.ts";
import { criarAtualizacaoDoApp, linhaDaAtualizacao, servidorDeAtualizacao, TEXTOS_ATUALIZACAO, type AtualizacaoDoApp } from "../atualizacao.ts";
import { pedirProvisorio, segredoDeTroca, servidorOfereceProvisorio, trocarChaveDoApp, verificadorNovo, verificadorValido } from "../conta-provisoria.ts";
import { esteComputadorEm } from "../este-computador.ts";
import { criarGoogleNoApp } from "../google-conta.ts";
import { criarSlackNoApp } from "../slack-no-app.ts";
import { lerIaDesktop } from "../ia-mac.ts";
import { abreNoNavegador } from "../links-externos.ts";
import { CANAIS_DESKTOP } from "../../src/contracts/desktop.ts";
import { CANAIS_MICROFONE } from "../../src/contracts/desktop-microfone.ts";
import { AJUSTES_DO_MICROFONE, estadoDoMicrofoneWindows } from "../permissoes-midia.ts";
import { CANAIS_REMOVER, type ResultadoRemoverDaqui } from "../../src/contracts/remover-computador.ts";
import { lerOpcoesRemover } from "../../src/shared/opcoes-remover.ts";
import type { EstaMaquina } from "../../src/contracts/desktop-esta-maquina.ts";
import { estaMaquinaDe } from "../../src/domain/esta-maquina.ts";
import { abrirInstalacao, daJanelaWeb, entrarNaIa } from "./login-ia-windows.ts";
import { ARGS_DO_INSTALADOR, criarAtualizadorWindows, gravadorConferindo } from "./atualizador.ts";
import { atualizadoDe, decidirReinicio, estadoNaTela, lerPedidoReinicio } from "../atualizacao-na-tela.ts";
import { CANAIS_ATUALIZACAO, type AtualizacaoNaTela, type RespostaReinicio } from "../../src/contracts/desktop-atualizacao.ts";
import { daTelaDeSetup as daTelaDeSetupPura, deveTentarProvisorio, maisUmaLinha, passoAoAbrir, passoDaSessao, servidorDoApp, permissoesDaJanela, telaDaFalhaDePareamento, TEXTOS_WINDOWS, urlDaTelaDeSetup, type TelaDoSetup } from "./fluxo.ts";
import { rodarInstalacao } from "./instalacao.ts";
import { APP_PARADO, appDeveAtualizar, atualizandoAgora, comandoDeAtualizarSolto, conferirMotorDoWindows, dispararSolto, INTERVALO_DO_APP_MS, lerSinalDoMotor, trocaPedidaPeloMotor, type EstadoDoApp } from "../../motor/atualizacao-no-windows.ts";
import { comandoDeReligar, comandoDeStatus, INTERVALO_DO_VIGIA_MS, TEXTO_DO_ESTADO, vigiar, type EstadoDoMotor } from "./motor-status.ts";
import { FalhaPareamentoWindows, linkDePareamento, parearPorDispositivo } from "./pareamento.ts";
import { abrirSessao, cookieDaJanela, PARTITION_DA_JANELA } from "./sessao.ts";

/**
 * ADA-229 (ADR-152): o processo principal do app do Windows. A mesma base Electron do Mac (ícone, partition `nod-web`,
 * coordenador da atualização), sem launchd, VM nem Keychain: o executor é o motor da ADR-151, fora do Electron. A lógica
 * fica nos módulos ao lado (testados sem Electron); aqui só a cola com janelas, bandeja, IPC e processos.
 */
declare const __NOD_SERVIDOR_PADRAO__: string;
const SERVIDOR = servidorDoApp(typeof __NOD_SERVIDOR_PADRAO__ === "string" ? __NOD_SERVIDOR_PADRAO__ : "");
const dir = dirname(fileURLToPath(import.meta.url));
const setupUrl = urlDaTelaDeSetup(dir);
const pastaMotor = () => pastaDoMotor(process.env, "win32");
const systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT ?? "C:\\Windows";

let setup: BrowserWindow | null = null;
let janela: BrowserWindow | null = null;
/** A origem que a janela web carregou: a única que ganha o microfone (permissoesDaJanela). */
let origemDaJanela: string | null = null;
let bandeja: Tray | null = null;
let conexao: ConexaoMotor | null = null;
let telaAtual: TelaDoSetup = { tela: "abrindo" };
let motor: EstadoDoMotor = "desconhecido";
let ocupado = false;
let cancelarPareamento = false;
let saindo = false;
let atualizacao: AtualizacaoDoApp | null = null;
/** ADA-245: o "Remover o nod deste computador" já limpou: nada religa nem reinstala o motor; só o Fechar resta. */
let removido = false;

/**
 * PR #333 (achado 6, QA do rc.10 no Windows): o registro ia só para o stdout, que no app instalado não vai a lugar nenhum
 * — não havia `nod.log` para o "Enviar feedback" nem para o suporte. Agora cada linha vai também para
 * `<logs do app>\nod.log` (o mesmo `criarArquivoDeLog` do Mac: duas gerações de 1 MB). O arquivo liga no whenReady;
 * erro no disco nunca derruba o registro.
 */
let arquivoDoLog: ((linha: string) => void) | null = null;
const registrar = (evento: string, campos: CamposLog = {}) => {
  const linha = JSON.stringify(redigirDadosSensiveis({ t: new Date().toISOString(), evento, ...campos }));
  process.stdout.write(`${linha}\n`);
  try { arquivoDoLog?.(linha); } catch { /* o stdout já recebeu a linha */ }
};

/** A pasta de logs do app (no Windows, dentro do userData); sem ela, `userData\logs`. */
function pastaDeLogs(): string {
  try { return app.getPath("logs"); } catch { return join(app.getPath("userData"), "logs"); }
}

function icone() { return nativeImage.createFromPath(join(dir, "icon.png")); }

/**
 * ADA-229 (5/11/2026): pessoa nova no Windows. O mesmo caminho do Mac (desktop/main.ts, NOD-345/NOD-406): o verificador
 * desta instalação fica cifrado pelo DPAPI (safeStorage) e nunca muda, então reabrir, ou perder a chave, devolve o
 * MESMO espaço provisório; a marca `equipe` diz que esta instalação já conectou por conta, e aí a conexão perdida volta
 * ao Conectar em vez de abrir um provisório por cima da conta.
 */
async function verificadorDaInstalacao(): Promise<string | null> {
  if (!safeStorage.isEncryptionAvailable()) return null;
  const arquivo = join(app.getPath("userData"), "instalacao.enc");
  try {
    const v = safeStorage.decryptString(await readFile(arquivo));
    if (verificadorValido(v)) return v;
  } catch { /* primeira abertura */ }
  const novo = verificadorNovo();
  await mkdir(app.getPath("userData"), { recursive: true });
  await writeFile(`${arquivo}.tmp`, safeStorage.encryptString(novo), { mode: 0o600 });
  await rename(`${arquivo}.tmp`, arquivo);
  return novo;
}
function caminhoEquipe() { return join(app.getPath("userData"), "equipe"); }
async function marcarEquipeDoApp(): Promise<void> {
  await mkdir(app.getPath("userData"), { recursive: true }).then(() => writeFile(caminhoEquipe(), "1\n", { mode: 0o600 })).catch(() => undefined);
}
/** Primeira abertura sem chave: o espaço provisório, se o servidor oferece. null = segue a tela Conectar de antes. */
async function provisorioAutomatico(): Promise<ConexaoMotor | null> {
  if (!(await servidorOfereceProvisorio(SERVIDOR))) return null;
  const verificador = await verificadorDaInstalacao().catch(() => null);
  if (!verificador) return null;
  const chave = await pedirProvisorio({ servidor: SERVIDOR, verificador, nome: userInfo().username, versao: app.getVersion() });
  if (!chave) return null;
  const c: ConexaoMotor = { url: SERVIDOR, chave };
  await guardarConexao(pastaMotor(), c);
  registrar("espaco_provisorio_no_app", {});
  return c;
}

function mostrar(t: TelaDoSetup) {
  telaAtual = t;
  if (!setup || setup.isDestroyed()) criarSetup();
  setup?.webContents.send("nodwin:tela", t);
  setup?.show();
}

function criarSetup() {
  setup = new BrowserWindow({ width: 520, height: 640, resizable: false, title: "nod", icon: icone(), show: false, autoHideMenuBar: true, webPreferences: { preload: join(dir, "preload-windows.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false } });
  setup.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  setup.webContents.on("will-navigate", (e, url) => { if (url !== setupUrl) e.preventDefault(); });
  setup.on("ready-to-show", () => setup?.show());
  setup.on("closed", () => { setup = null; cancelarPareamento = true; });
  void setup.loadURL(setupUrl);
}

/** Só a tela de conexão fala com estes canais. */
const daTelaDeSetup = (e: IpcMainInvokeEvent) => daTelaDeSetupPura(e, setup, setupUrl);

async function lerMotor(): Promise<EstadoDoMotor> {
  const { arquivo, args } = comandoDeStatus(systemRoot);
  const saida = await new Promise<string>((r) => execFile(arquivo, args, { windowsHide: true, timeout: 20_000 }, (_e, out) => r(String(out ?? ""))));
  const v = vigiar(saida);
  const estado = v.estado;
  // 2026-11-25: com a troca do motor em curso (a marca), o script religa no fim; religar no meio subiria o motor velho.
  if (v.religar && !(await atualizandoAgora(process.env))) {
    const c = comandoDeReligar(systemRoot);
    execFile(c.arquivo, c.args, { windowsHide: true, timeout: 20_000 }, () => undefined);
    registrar("motor_religado", { tarefa: v.tarefa });
  }
  if (estado !== motor) { motor = estado; atualizarBandeja(); registrar("motor_estado", { estado }); }
  return estado;
}

async function abrir() {
  if (ocupado || removido) return;
  ocupado = true;
  try {
    if (!janela || janela.isDestroyed() || !janela.isVisible()) mostrar({ tela: "abrindo" });
    conexao = await carregarConexao(pastaMotor());
    if (deveTentarProvisorio(conexao, existsSync(caminhoEquipe()))) conexao = await provisorioAutomatico();
    const passo = passoAoAbrir(conexao, conexao ? await lerMotor() : motor);
    if (passo.tipo === "setup") { mostrar(passo.tela); return; }
    if (passo.tipo === "instalar") { await instalar(); return; }
    await entrar(passo.conexao);
  } finally { ocupado = false; }
}

async function instalar() {
  let linhas: string[] = [];
  mostrar({ tela: "instalando", linhas });
  const r = await rodarInstalacao({ servidor: conexao?.url ?? SERVIDOR, gerar: spawn, env: process.env, aoLinha: (l) => { if (l.tipo !== "resultado") { linhas = maisUmaLinha(linhas, l.texto); mostrar({ tela: "instalando", linhas }); } } });
  registrar("instalacao_motor", { ok: r.ok });
  if (!r.ok) { mostrar({ tela: "erro", mensagem: TEXTOS_WINDOWS.instalacaoFalhou(r.erro ?? ""), podeTentar: true }); return; }
  await lerMotor();
  if (conexao) await entrar(conexao);
}

/**
 * 2026-11-25 (motor/atualizacao-no-windows.ts): o app confere o motor instalado com o manifesto do servidor. Na primeira
 * conferência depois de abrir atualiza na hora (o motor antigo não sabe se atualizar); depois, só se seguir diferente
 * além da carência, porque o motor novo se atualiza sozinho esperando os turnos da pessoa. Com o sinal do motor, espera
 * até a troca que ele pediu não pegar (o motor rc.13, aceite da rc.14) ou até PRAZO_COM_SINAL_MS, sem turno da pessoa.
 */
let estadoDoMotorNoApp: EstadoDoApp = APP_PARADO;
let conferindoMotor = false;
async function conferirMotor(): Promise<void> {
  const c = conexao;
  if (!c || removido || conferindoMotor || process.env.NOD_ATUALIZAR_SOZINHO === "0") return;
  conferindoMotor = true;
  try {
    const m = await conferirMotorDoWindows({ servidor: c.url, env: process.env });
    const sinal = await lerSinalDoMotor(process.env);
    const trocaPedidaEm = m?.diferente && sinal.vivo ? await trocaPedidaPeloMotor(pastaMotor(), m.assinatura) : null;
    const d = appDeveAtualizar(estadoDoMotorNoApp, { agora: Date.now(), diferente: m?.diferente ?? null, atualizando: await atualizandoAgora(process.env), motorCuida: sinal.vivo, turnosDaPessoa: sinal.turnosDaPessoa, trocaPedidaEm });
    estadoDoMotorNoApp = d.estado;
    if (!d.atualizar) return;
    if (d.motivo && d.motivo !== "motor_antigo" && d.motivo !== "carencia") registrar("motor_atualizacao_pelo_app_sobre_o_sinal", { motivo: d.motivo });
    const cmd = comandoDeAtualizarSolto(c.url, systemRoot);
    // #358: sem `detached` (OPCOES_DO_DISPARO): com ele o PowerShell interno nunca subia e o motor seguia velho.
    const r = await dispararSolto(cmd);
    if (r.ok) registrar("motor_atualizacao_pelo_app", {});
    else registrar("motor_atualizacao_pelo_app_falhou", { motivo: r.motivo, codigo: r.codigo ?? null });
  } catch { registrar("motor_atualizacao_pelo_app_falhou", {}); } finally { conferindoMotor = false; }
}

async function entrar(c: ConexaoMotor) {
  const passo = passoDaSessao(await abrirSessao(c, app.getVersion()));
  if (!("abrir" in passo)) {
    if (passo.apagarConexao) { await rm(arquivoDaConexao(pastaMotor()), { force: true }); conexao = null; atualizacao?.desconectado(); }
    if (passo.procurarAtualizacao) atualizacao?.procurar(true);
    mostrar(passo.tela);
    return;
  }
  const web = session.fromPartition(PARTITION_DA_JANELA);
  await web.clearStorageData();
  await web.cookies.set(cookieDaJanela(c.url, passo.abrir));
  abrirJanela(c.url);
  setup?.close();
  atualizacao?.conectado();
  void conferirMotor();
}

/**
 * PR #333 (achado 11, QA do rc.10 no Windows): a janela reabria sempre em 1280×820 e não maximizada. Agora lembra posição,
 * tamanho e maximizada em `userData\janela.json`, com as mesmas regras do Mac (desktop/janela.ts, NOD-137): minimizada
 * não grava, sempre inteira numa tela que existe. Escrita em fila, pelo .tmp.
 */
let estadoJanela: EstadoJanela | null | undefined;
let gravacaoJanela: Promise<void> = Promise.resolve();
const caminhoEstadoJanela = () => join(app.getPath("userData"), "janela.json");
function lerEstadoGuardado(): EstadoJanela | null {
  if (estadoJanela === undefined) {
    try { estadoJanela = lerEstadoJanela(readFileSync(caminhoEstadoJanela(), "utf8")); } catch { estadoJanela = null; }
  }
  return estadoJanela;
}
function capturarEstadoJanela(w: BrowserWindow) {
  const estado = medirEstadoJanela(w, lerEstadoGuardado());
  if (!estado) return;
  estadoJanela = estado;
  const tmp = `${caminhoEstadoJanela()}.tmp`;
  gravacaoJanela = gravacaoJanela.then(async () => { await writeFile(tmp, JSON.stringify(estado)); await rename(tmp, caminhoEstadoJanela()); }).catch(() => undefined);
}

function abrirJanela(url: string) {
  const origem = new URL(url).origin;
  origemDaJanela = origem;
  if (janela && !janela.isDestroyed()) { void janela.loadURL(`${origem}/`); janela.show(); return; }
  // 5/11: a ponte mínima dos cartões de IA (preload-web-windows.ts); sem ela a web mandava a pessoa ao PowerShell.
  const telas = { principal: screen.getPrimaryDisplay().workArea, todas: screen.getAllDisplays().map((d) => d.workArea) };
  const bounds = resolverEstadoJanela(lerEstadoGuardado(), telas, { largura: 1280, altura: 820 });
  estadoJanela = bounds;
  janela = new BrowserWindow({ x: bounds.x, y: bounds.y, width: bounds.largura, height: bounds.altura, minWidth: Math.min(LARGURA_MINIMA, bounds.largura), minHeight: 600, title: "nod", icon: icone(), autoHideMenuBar: true, webPreferences: { partition: PARTITION_DA_JANELA, preload: join(dir, "preload-web-windows.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false } });
  if (bounds.maximizada) janela.maximize();
  {
    const nova = janela;
    let espera: ReturnType<typeof setTimeout> | null = null;
    const agendar = () => { if (espera) clearTimeout(espera); espera = setTimeout(() => { espera = null; if (!nova.isDestroyed()) capturarEstadoJanela(nova); }, 250); };
    nova.on("move", agendar);
    nova.on("resize", agendar);
    nova.on("maximize", agendar);
    nova.on("unmaximize", agendar);
    nova.on("close", () => { if (espera) clearTimeout(espera); if (!nova.isDestroyed()) capturarEstadoJanela(nova); });
  }
  // ADR-053: link para fora (target=_blank) abre no navegador; a janela nunca abre outra no app.
  janela.webContents.setWindowOpenHandler(({ url: u }) => { if (abreNoNavegador(u)) void shell.openExternal(u); return { action: "deny" }; });
  janela.webContents.on("will-navigate", (e, u) => {
    let fora = true;
    try { fora = new URL(u).origin !== origem; } catch { /* inválida: fica */ }
    if (fora || u.startsWith(`${origem}/api/sessao/google`)) { e.preventDefault(); if (abreNoNavegador(u)) void shell.openExternal(u); }
  });
  janela.webContents.on("will-redirect", (e, u) => { try { if (new URL(u).origin !== origem) e.preventDefault(); } catch { e.preventDefault(); } });
  janela.webContents.on("will-frame-navigate", (e) => { if (!e.isMainFrame && !/^about:(srcdoc|blank)$/.test(e.url)) e.preventDefault(); });
  // O microfone (ligação e ditado): só áudio, só desta janela e da origem do servidor (fluxo.ts permissoesDaJanela).
  const desta = janela;
  permissoesDaJanela(janela.webContents.session, () => (desta.isDestroyed() ? null : desta.webContents), () => origemDaJanela);
  // Fechar a janela deixa o nod na bandeja (o motor segue de qualquer jeito); Sair fica no menu da bandeja.
  janela.on("close", (e) => { if (!saindo) { e.preventDefault(); janela?.hide(); } });
  void janela.loadURL(`${origem}/`);
}

async function conectar() {
  if (ocupado) return;
  ocupado = true;
  cancelarPareamento = false;
  try {
    const chave = await parearPorDispositivo({
      servidor: SERVIDOR,
      nome: hostname(),
      abrir: (u) => shell.openExternal(u),
      mostrarCodigo: (codigo) => mostrar({ tela: "aguardando", codigo, link: linkDePareamento(SERVIDOR, codigo) }),
      cancelado: () => cancelarPareamento,
    });
    conexao = { url: SERVIDOR, chave };
    await guardarConexao(pastaMotor(), conexao);
    // NOD-406: conectou por conta, então não é um provisório; uma conexão perdida volta ao Conectar.
    await marcarEquipeDoApp();
    registrar("pareado", {});
  } catch (e) {
    // Fechou a janela no meio: não reabre com "O código venceu" (o app segue na bandeja).
    const tela = telaDaFalhaDePareamento(e instanceof FalhaPareamentoWindows ? e.codigo : "servidor_fora", cancelarPareamento);
    if (tela) mostrar(tela);
    return;
  } finally { ocupado = false; }
  await abrir();
}

function atualizarBandeja() {
  if (!bandeja) return;
  const estadoAtualizacao = atualizacao?.estado();
  const linha = estadoAtualizacao ? linhaDaAtualizacao(estadoAtualizacao, process.arch, "win32") : "";
  bandeja.setToolTip(`nod: ${TEXTO_DO_ESTADO[motor]}`);
  bandeja.setContextMenu(Menu.buildFromTemplate([
    { label: "Abrir o nod", click: () => { if (janela && !janela.isDestroyed()) janela.show(); else void abrir(); } },
    { label: TEXTO_DO_ESTADO[motor], enabled: false },
    { type: "separator" },
    estadoAtualizacao?.fase === "pronta"
      ? { label: TEXTOS_ATUALIZACAO.reiniciar(estadoAtualizacao.versao), click: () => void atualizacao?.reiniciar() }
      : { label: TEXTOS_ATUALIZACAO.procurar, enabled: estadoAtualizacao?.fase !== "desligada", click: () => void atualizacao?.procurar(true, true) },
    ...(linha ? [{ label: linha.slice(0, 80), enabled: false }] : []),
    { type: "separator" },
    { label: "Sair", click: () => { saindo = true; app.quit(); } },
  ]));
}

// ---- ADR-188: a atualização na janela web (o cartão "Atualizar o nod" e Configurações › Sobre o nod) ----------------
// O motor roda fora do app: reiniciar não interrompe bot nenhum, então não há pergunta nem "quando terminar"; e o
// Windows não tem o reinício com o computador parado (`sozinho: null` esconde o interruptor).
/** A versão de antes, quando o app voltou de uma atualização (o aviso "nod atualizado para…", uma vez). */
let atualizadoDeVersao: string | null = null;
function atualizacaoNaTela(): AtualizacaoNaTela | null {
  const a = atualizacao;
  if (!a) return null;
  return estadoNaTela(a.estado(), { versaoAtual: app.getVersion(), esperandoLivre: false, reiniciando: a.reiniciando(), sozinho: null, atualizadoDe: atualizadoDeVersao });
}
function enviarAtualizacaoParaWeb(): void {
  const e = atualizacaoNaTela();
  if (e && janela && !janela.isDestroyed()) janela.webContents.send(CANAIS_ATUALIZACAO.mudou, e);
}
function reiniciarPelaTela(pedido: unknown): RespostaReinicio {
  const p = lerPedidoReinicio(pedido);
  if (!p) return { ok: false, motivo: "naoPronta" };
  const d = decidirReinicio(p, { pronta: atualizacao?.estado().fase === "pronta", emLigacao: false, turnos: 0, telas: 0 });
  if (d.fazer === "reiniciar") { registrar("atualizacao_app_pela_tela", { quando: p.quando }); void atualizacao?.reiniciar(true); }
  return d.resposta;
}
/** A última versão que abriu fica em userData: maior agora = acabou de atualizar. */
function lembrarVersao(): void {
  const arquivo = join(app.getPath("userData"), "ultima-versao.txt");
  void readFile(arquivo, "utf8").catch(() => null).then((ultima) => {
    const antes = ultima?.trim() || null;
    atualizadoDeVersao = atualizadoDe(antes, app.getVersion());
    if (atualizadoDeVersao) enviarAtualizacaoParaWeb();
    if (antes !== app.getVersion()) return mkdir(dirname(arquivo), { recursive: true }).then(() => writeFile(arquivo, app.getVersion()));
    return undefined;
  }).catch(() => undefined);
}

function montarAtualizacao(): AtualizacaoDoApp {
  return criarAtualizacaoDoApp({
    updater: criarAtualizadorWindows({
      gravar: gravadorConferindo(join(app.getPath("userData"), "atualizacao")),
      instalar: (exe) => {
        // O NSIS fecha o app (se ainda aberto), troca os arquivos e reabre com --updated.
        spawn(exe, [...ARGS_DO_INSTALADOR], { detached: true, stdio: "ignore", windowsHide: true }).unref();
        saindo = true;
        app.quit();
      },
    }),
    empacotado: app.isPackaged,
    plataforma: process.platform,
    arquitetura: process.arch,
    naPastaAplicativos: () => true,
    versao: app.getVersion(),
    // Só o servidor oficial do build é fonte de atualização (ADR-149).
    conexao: () => (conexao && servidorDeAtualizacao(conexao.url, SERVIDOR) ? conexao : null),
    agendar: (f, ms) => { const t = setTimeout(f, ms); return () => clearTimeout(t); },
    agora: Date.now,
    registrar,
    aoMudar: (e) => { atualizarBandeja(); setup?.webContents.send("nodwin:atualizacao", linhaDaAtualizacao(e, process.arch, "win32")); enviarAtualizacaoParaWeb(); },
    // O motor roda fora do app: reiniciar o app não derruba turno nenhum.
    podeReiniciar: async () => true,
    antesDeInstalar: async () => undefined,
    sair: () => { saindo = true; app.quit(); },
    avisar: (texto) => { void dialog.showMessageBox({ type: "info", message: texto, buttons: ["OK"] }); },
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.setAppUserModelId("app.nod.desktop");
  app.on("second-instance", () => {
    const w = janela && !janela.isDestroyed() && janela.isVisible() ? janela : setup;
    if (w && !w.isDestroyed()) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); } else void abrir();
  });
  // A bandeja segue com as janelas fechadas; só o Sair (ou o reinício da atualização) encerra.
  app.on("window-all-closed", () => { if (saindo) app.quit(); });
  app.on("before-quit", () => { saindo = true; });
  // PR #333 (achado 15): o atalho do Menu Iniciar abre o app com a pasta de trabalho na instalação (Programs\nod), e o
  // seletor de arquivo do anexo abria lá na primeira vez. A pasta do usuário é o lugar certo; nada aqui depende da
  // pasta de trabalho (os caminhos saem de import.meta.url e do ambiente).
  try { process.chdir(app.getPath("home")); } catch { /* fica onde estava */ }
  void app.whenReady().then(() => {
    arquivoDoLog = criarArquivoDeLog({ dir: pastaDeLogs(), maxBytes: MAX_BYTES_LOG });
    instalarOuvintesDeQueda({ app, processo: process, registrar: (campos) => registrar("app_processo_caiu", campos), encerrando: () => saindo, ehJanelaPrincipal: (conteudo) => !!janela && !janela.isDestroyed() && conteudo === janela.webContents });
    registrar("app_iniciado", { versao: app.getVersion(), empacotado: app.isPackaged, arquitetura: process.arch });
    Menu.setApplicationMenu(null);
    // ADR-197 no PC: a ilha e a borda do computador da pessoa. O motor roda o driver e publica cada ação na pasta do
    // executor; o app desenha e o Parar volta ao motor pelo mesmo caminho (src/adapters/seu-computador/sinal-entre-processos.ts).
    {
      const pastaSc = join(pastaDoExecutor(process.env), "seu-computador");
      const ilha = criarIlha({ aparelho: "PC", aoParar: () => pedirParada(pastaSc) });
      vigiarAtividade(pastaSc, (a) => ilha.mostrar({ bot: a.bot, app: a.app, acao: a.acao, janela: a.janela }));
    }
    ipcMain.handle("nodwin:estado", (e) => (daTelaDeSetup(e) ? telaAtual : null));
    ipcMain.handle("nodwin:conectar", (e) => { if (daTelaDeSetup(e)) void conectar(); });
    ipcMain.handle("nodwin:tentar", (e) => { if (daTelaDeSetup(e)) void abrir(); });
    ipcMain.handle("nodwin:abrirLink", (e) => {
      if (daTelaDeSetup(e) && telaAtual.tela === "aguardando") void shell.openExternal(telaAtual.link);
    });
    ipcMain.handle("nodwin:baixar", (e) => { if (daTelaDeSetup(e)) void shell.openExternal("https://nodbot.ai/download/windows"); });
    // 5/11: os cartões de IA da janela web (ADR-077 no Mac): só a página do servidor conectado, só os ids conhecidos.
    const iaDaJanela = (e: IpcMainInvokeEvent, ia: unknown) => (daJanelaWeb(e, janela, conexao ? new URL(conexao.url).origin : null) ? lerIaDesktop(ia) : null);
    ipcMain.handle(CANAIS_DESKTOP.iaEntrar, (e, ia: unknown) => {
      const lida = iaDaJanela(e, ia);
      if (!lida) throw new Error("entrada_invalida");
      return entrarNaIa(lida, { env: process.env, execPath: process.execPath, gerar: spawn, disco: { existe: existsSync, ler: (p) => readFileSync(p, "utf8") }, registrar });
    });
    ipcMain.handle(CANAIS_DESKTOP.iaInstalar, (e, ia: unknown) => {
      const lida = iaDaJanela(e, ia);
      if (!lida) throw new Error("entrada_invalida");
      return abrirInstalacao(lida, (u) => shell.openExternal(u));
    });
    // ADA-242 (ADR-157 §3): o Google para conta dentro do app, como no Mac. A prova não sai deste processo; a página só
    // vê o desafio. `entrou` (raro: o app sempre tem um provisório) troca a conexão pela do destino e reabre.
    const troca = segredoDeTroca();
    const daJanela = (e: IpcMainInvokeEvent) => daJanelaWeb(e, janela, conexao ? new URL(conexao.url).origin : null);
    const trocarConexao = async (chave: string): Promise<void> => {
      if (!conexao) return;
      conexao = { url: conexao.url, chave };
      await guardarConexao(pastaMotor(), conexao);
      await marcarEquipeDoApp();
      await abrir();
    };
    const google = criarGoogleNoApp({
      servidor: () => conexao?.url ?? null,
      prova: troca.prova,
      abrirExterno: (u) => shell.openExternal(u),
      aoEntrar: (chave) => trocarConexao(chave),
      registrar: (evento, dados) => registrar(evento, dados),
    });
    ipcMain.handle(CANAIS_DESKTOP.desafioConta, (e) => { if (!daJanela(e)) throw new Error("entrada_invalida"); return troca.desafio; });
    // ADR-188: a atualização na janela web, só da página do servidor conectado.
    ipcMain.handle(CANAIS_ATUALIZACAO.estado, (e) => (daJanela(e) ? atualizacaoNaTela() : null));
    ipcMain.handle(CANAIS_ATUALIZACAO.reiniciar, (e, pedido: unknown) => { if (!daJanela(e)) throw new Error("entrada_invalida"); return reiniciarPelaTela(pedido); });
    ipcMain.handle(CANAIS_ATUALIZACAO.procurar, (e) => { if (!daJanela(e)) throw new Error("entrada_invalida"); atualizacao?.procurar(true); return atualizacaoNaTela(); });
    // O Windows não reinicia sozinho: o interruptor nem aparece; o pedido só devolve o estado.
    ipcMain.handle(CANAIS_ATUALIZACAO.definirSozinho, (e) => (daJanela(e) ? atualizacaoNaTela() : null));
    ipcMain.handle(CANAIS_ATUALIZACAO.avisoVisto, (e) => { if (daJanela(e)) atualizadoDeVersao = null; });
    // A troca de espaço depois de entrar numa conta que já existe pela janela (o "escolher" do Google/e-mail), como no Mac.
    ipcMain.handle(CANAIS_DESKTOP.trocarConta, async (e, codigo: unknown) => { if (!daJanela(e)) throw new Error("entrada_invalida");
      if (!conexao) return false;
      const chave = await trocarChaveDoApp({ servidor: conexao.url, codigo, prova: troca.prova });
      if (!chave) return false;
      await trocarConexao(chave);
      return true;
    });
    ipcMain.handle(CANAIS_DESKTOP.googleAbrir, (e) => { if (!daJanela(e)) throw new Error("entrada_invalida"); return google.abrir(); });
    ipcMain.handle(CANAIS_DESKTOP.googleIr, (e, url: unknown) => { if (!daJanela(e)) throw new Error("entrada_invalida"); return google.ir(url); });
    ipcMain.handle(CANAIS_DESKTOP.googleCancelar, (e) => { if (daJanela(e)) google.cancelar(); });
    // ADA-338 (ADR-200 "OAuth no app"): Levar ao Slack pelo app, como no Mac.
    const slack = criarSlackNoApp({
      servidor: () => conexao?.url ?? null,
      abrirExterno: (u) => shell.openExternal(u),
      registrar: (evento, dados) => registrar(evento, dados),
    });
    ipcMain.handle(CANAIS_DESKTOP.slackAbrir, (e) => { if (!daJanela(e)) throw new Error("entrada_invalida"); return slack.abrir(); });
    ipcMain.handle(CANAIS_DESKTOP.slackIr, (e, url: unknown) => { if (!daJanela(e)) throw new Error("entrada_invalida"); return slack.ir(url); });
    ipcMain.handle(CANAIS_DESKTOP.slackCancelar, (e) => { if (daJanela(e)) slack.cancelar(); });
    // ADA-242 (ADR-157 §4): o "já vi" da tela Este computador, nesta máquina. Mora com a conexão (%APPDATA%\nod-motor),
    // não no userData (%APPDATA%\nod, que a reinstalação limpa do aceite 6 não apaga).
    const esteComputador = esteComputadorEm(pastaMotor());
    ipcMain.handle(CANAIS_DESKTOP.esteComputadorJaViu, (e) => (daJanela(e) ? esteComputador.jaViu() : false));
    ipcMain.handle(CANAIS_DESKTOP.esteComputadorMarcar, async (e) => { if (daJanela(e)) await esteComputador.marcar(); });
    // ADA-243: "este computador" para a jornada B e o aviso "Sem IA neste computador": o id que o motor gravou ao conectar.
    ipcMain.handle(CANAIS_DESKTOP.estaMaquina, async (e) => { if (!daJanela(e)) throw new Error("entrada_invalida");
      const m = await carregarMaquinaDoMotor(pastaMotor());
      const r: EstaMaquina | null = estaMaquinaDe({ id: m?.id, nome: hostname(), plataforma: "win32" });
      return r;
    });
    // 17/11/2026 (o microfone no Windows): antes de abrir o microfone a página confere o acesso do Windows; negado, o
    // aviso traz "Abrir Configurações", que vai direto a Privacidade e segurança › Microfone (endereço fixo daqui).
    ipcMain.handle(CANAIS_DESKTOP.microfone, (e) => { if (!daJanela(e)) throw new Error("entrada_invalida");
      return estadoDoMicrofoneWindows(systemPreferences.getMediaAccessStatus("microphone"));
    });
    ipcMain.handle(CANAIS_MICROFONE.ajustes, async (e) => { if (!daJanela(e)) throw new Error("entrada_invalida");
      return shell.openExternal(AJUSTES_DO_MICROFONE.win32).then(() => true, () => false);
    });
    // ADA-245 (jornada D): "Remover o nod deste computador", só da página do servidor conectado.
    //  - qual é este computador vem do estaMaquina da ADA-243 (acima: o maquina.json que o motor grava ao conectar);
    //  - removerDaqui: a mesma limpeza do `nod-motor desinstalar` (motor/desinstalar.ts) rodando AQUI, no modo "app":
    //    o app mora em %LOCALAPPDATA%\Programs\nod, fora da pasta que sai, então espera e confere no disco. Um
    //    `nod-motor desinstalar` rodaria do node.exe de dentro da pasta (e o modo "app" o mataria no meio);
    //  - fecharAposRemover: tira o próprio app de Aplicativos (o desinstalador do NSIS, /S; o motor já saiu, então o
    //    customUnInstall de app-desinstalar.nsh não roda) e encerra.
    ipcMain.handle(CANAIS_REMOVER.removerDaqui, async (e, opcoes: unknown): Promise<ResultadoRemoverDaqui> => {
      if (!daJanela(e)) throw new Error("origem_invalida");
      const o = lerOpcoesRemover(opcoes);
      if (!o) throw new Error("entrada_invalida");
      if (ocupado) throw new Error("ocupado");
      ocupado = true;
      try {
        registrar("remover_daqui", { manterIas: o.manterIas, manterConexao: o.manterConexao });
        removido = true;
        const { itens } = await desinstalar(o, depsDeVerdade({ modo: "app", pastaDaConexao: pastaMotor() }));
        registrar("remover_daqui_fim", { itens: itens.map((i) => `${i.id}:${i.estado}`).join(",") });
        motor = "desconhecido";
        atualizarBandeja();
        return { itens };
      } finally { ocupado = false; }
    });
    // Revisão do PR #694: devolve se encerra. Sem remoção aqui (a ponte recusou: "ocupado" com Abrir/conectar no meio),
    // false, e a tela de Fim volta a Computadores em vez de ficar presa.
    ipcMain.handle(CANAIS_REMOVER.fecharAposRemover, (e): boolean => {
      if (!daJanela(e)) throw new Error("origem_invalida");
      if (!removido) return false;
      const desinstalador = join(dirname(process.execPath), "Uninstall nod.exe");
      if (app.isPackaged && existsSync(desinstalador)) spawn(desinstalador, ["/S"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
      registrar("remover_daqui_fechar", { desinstalador: existsSync(desinstalador) });
      saindo = true;
      app.quit();
      return true;
    });
    bandeja = new Tray(icone().resize({ width: 16, height: 16 }));
    bandeja.on("click", () => { if (janela && !janela.isDestroyed()) janela.show(); else void abrir(); });
    atualizacao = montarAtualizacao();
    lembrarVersao();
    atualizarBandeja();
    setInterval(() => { if (conexao && !removido) void lerMotor(); }, INTERVALO_DO_VIGIA_MS).unref();
    setInterval(() => void conferirMotor(), INTERVALO_DO_APP_MS).unref();
    registrar("app_aberto", { versao: app.getVersion() });
    void abrir();
  });
}

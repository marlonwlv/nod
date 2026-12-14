/* global chrome */
// A ligação da extensão com o servidor do nod (ADR-208). Sem programa instalado no computador: a extensão fala por
// HTTPS, com a chave que ganhou no pareamento, e PUXA os comandos (long-poll de até 20 s); cada volta é a presença dela.
//
// O pareamento tem toque dos dois lados: a pessoa pede "Conectar" no nod (que gera um código de dois minutos) e confirma
// na página da extensão, que mostra o que os bots passam a poder fazer. Só então a extensão troca o código pela chave.

import { executar, Falha, resumo, soltarTudo } from "./motor.js";

export const SERVIDOR_PADRAO = "https://app.nodbot.ai";
const SERVIDORES = [/^https:\/\/app\.nodbot\.ai$/, /^https:\/\/[a-z0-9-]+\.nodbot\.ai$/, /^http:\/\/localhost(:\d+)?$/, /^http:\/\/127\.0\.0\.1(:\d+)?$/];
const RECURSOS = ["snapshot"];
const VERSAO = chrome.runtime.getManifest().version;
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));

let puxando = false;
let estadoDaRede = "desligado"; // desligado | ligando | ligado | sem_rede
let usar = true;
/** agenteId → a fila dele (um comando por vez por bot, na ordem em que o servidor mandou). */
const filas = new Map();
let aoMudar = () => {};

export function aoMudarLigacao(fn) { aoMudar = fn; }
export const servidorAceito = (origem) => typeof origem === "string" && SERVIDORES.some((r) => r.test(origem));

export async function ler() {
  const { ligacao, parado, liberados } = await chrome.storage.local.get(["ligacao", "parado", "liberados"]);
  return { ligacao: ligacao ?? null, parado: parado === true, liberados: Array.isArray(liberados) ? liberados : [] };
}

/** O que o menu e a página de conexão mostram. A chave nunca sai daqui. */
export async function estado() {
  const g = await ler();
  const s = await chrome.storage.session.get(["pendente", "bloqueios"]).catch(() => ({}));
  const pendente = s.pendente && s.pendente.expiraEm > Date.now() ? { codigo: s.pendente.codigo, servidor: s.pendente.servidor, expiraEm: s.pendente.expiraEm } : null;
  return {
    conectado: g.ligacao !== null,
    pessoa: g.ligacao?.pessoa ?? "",
    servidor: g.ligacao?.servidor ?? SERVIDOR_PADRAO,
    rede: g.ligacao ? estadoDaRede : "desligado",
    usar,
    parado: g.parado,
    liberados: g.liberados,
    bloqueios: Array.isArray(s.bloqueios) ? s.bloqueios : [],
    pendente,
    versao: VERSAO,
    ...resumo(),
  };
}

function nomeDesteChrome() {
  const ua = navigator.userAgent;
  const navegador = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : "Chrome";
  const sistema = /Mac OS X/.test(ua) ? "no Mac" : /Windows/.test(ua) ? "no Windows" : "no Linux";
  return `${navegador} ${sistema}`;
}
function plataforma() {
  const ua = navigator.userAgent;
  return /Mac OS X/.test(ua) ? "darwin" : /Windows/.test(ua) ? "win32" : "linux";
}

/** O nod pediu para conectar (ou a pessoa digitou o código): fica pendente até ela confirmar na página da extensão. */
export async function guardarPendente(codigo, servidor) {
  const limpo = String(codigo).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16);
  if (limpo.length < 6 || !servidorAceito(servidor)) return false;
  // definido em 2026-12-14: o mesmo prazo do código no servidor (dois minutos).
  await chrome.storage.session.set({ pendente: { codigo: limpo, servidor, expiraEm: Date.now() + 2 * 60_000 } });
  aoMudar();
  return true;
}

export async function recusarPendente() {
  await chrome.storage.session.remove("pendente");
  aoMudar();
}

/** A pessoa confirmou: troca o código pela chave. Devolve `{ ok }` ou `{ ok: false, erro }` com a frase para a tela. */
export async function confirmarPendente() {
  const { pendente } = await chrome.storage.session.get("pendente");
  if (!pendente || pendente.expiraEm <= Date.now()) { await recusarPendente(); return { ok: false, erro: "O código venceu. Volte ao nod e toque em Conectar de novo." }; }
  let r;
  try {
    r = await fetch(`${pendente.servidor}/api/extensao/parear`, {
      method: "POST", headers: { "content-type": "application/json", "x-nod-extensao": VERSAO },
      body: JSON.stringify({ codigo: pendente.codigo, nome: nomeDesteChrome(), plataforma: plataforma(), versao: VERSAO }),
    });
  } catch { return { ok: false, erro: "Não consegui falar com o nod. Confira a internet e tente de novo." }; }
  if (r.status === 404) { await recusarPendente(); return { ok: false, erro: "Esse código não vale mais. Volte ao nod e toque em Conectar de novo." }; }
  if (r.status === 429) return { ok: false, erro: "Muitas tentativas. Espere um minuto e tente de novo." };
  if (!r.ok) return { ok: false, erro: "O nod não aceitou a conexão. Tente de novo em instantes." };
  const c = await r.json().catch(() => null);
  if (!c || typeof c.chave !== "string" || typeof c.id !== "string") return { ok: false, erro: "O nod devolveu uma resposta que não entendi. Atualize a extensão e tente de novo." };
  await chrome.storage.local.set({ ligacao: { servidor: pendente.servidor, chave: c.chave, id: c.id, pessoa: typeof c.pessoa === "string" ? c.pessoa : "" }, parado: false });
  await chrome.storage.session.remove("pendente");
  usar = true;
  aoMudar();
  void ligar();
  return { ok: true };
}

async function esquecer() {
  await chrome.storage.local.remove("ligacao");
  estadoDaRede = "desligado";
  await soltarTudo();
  aoMudar();
}

/** "Desconectar" no menu: avisa o servidor (a chave morre lá) e esquece aqui. */
export async function desconectar() {
  const { ligacao } = await ler();
  if (ligacao) await pedir(ligacao, "sair", {}).catch(() => {});
  await esquecer();
}

/** "Parar tudo": os bots saem de todas as abas e não agem neste Chrome até a pessoa retomar. */
export async function parar() {
  await chrome.storage.local.set({ parado: true });
  await soltarTudo();
  aoMudar();
}
export async function retomar() {
  await chrome.storage.local.set({ parado: false });
  aoMudar();
}

export async function liberarSite(host) {
  const { liberados } = await ler();
  if (!liberados.includes(host)) await chrome.storage.local.set({ liberados: [...liberados, host].slice(-200) });
  const { bloqueios } = await chrome.storage.session.get("bloqueios").catch(() => ({}));
  if (Array.isArray(bloqueios)) await chrome.storage.session.set({ bloqueios: bloqueios.filter((b) => b.host !== host) });
  aoMudar();
}
export async function bloquearSite(host) {
  const { liberados } = await ler();
  await chrome.storage.local.set({ liberados: liberados.filter((h) => h !== host) });
  aoMudar();
}
/** O bot tentou um site protegido: o menu mostra, para a pessoa liberar se quiser. */
export async function anotarBloqueio(host, tipo) {
  const { bloqueios } = await chrome.storage.session.get("bloqueios").catch(() => ({}));
  const lista = (Array.isArray(bloqueios) ? bloqueios : []).filter((b) => b.host !== host);
  lista.push({ host, tipo, em: Date.now() });
  await chrome.storage.session.set({ bloqueios: lista.slice(-20) }).catch(() => {});
  aoMudar();
}

async function pedir(ligacao, caminho, corpo, sinal) {
  return fetch(`${ligacao.servidor}/api/extensao/${caminho}`, {
    method: "POST", signal: sinal,
    headers: { "content-type": "application/json", authorization: `Bearer ${ligacao.chave}`, "x-nod-extensao": VERSAO },
    body: JSON.stringify(corpo),
  });
}

async function responder(ligacao, resultado) {
  // A resposta é o que destrava o turno do bot: três tentativas antes de desistir (o servidor esgota o prazo sozinho).
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    try { const r = await pedir(ligacao, "resultado", resultado); if (r.ok || r.status === 400 || r.status === 401 || r.status === 413) return; } catch { /* rede: tenta de novo */ }
    await dormir(400 * (tentativa + 1));
  }
}

async function atender(ligacao, comando) {
  let resultado;
  try {
    if (comando.tipo !== "motor") throw new Falha("indisponivel", "esse pedido não é do Chrome da pessoa");
    const { parado } = await ler();
    if (parado) throw new Falha("recusado", "A pessoa parou os bots neste Chrome. Nada foi executado. Diga a ela, numa frase, que o Chrome dela está parado e que ela pode retomar pelo menu da extensão do nod.");
    const valor = await executar(comando);
    resultado = { id: comando.id, ok: true, ...(valor === undefined ? {} : { valor }) };
  } catch (e) {
    resultado = e instanceof Falha
      ? { id: comando.id, ok: false, motivo: e.motivo, detalhe: e.detalhe }
      : { id: comando.id, ok: false, motivo: "acao_falhou", detalhe: String(e instanceof Error ? e.message : e).slice(0, 500) };
  }
  await responder(ligacao, resultado);
}

function enfileirar(ligacao, comando) {
  const chave = String(comando.agenteId);
  const anterior = filas.get(chave) ?? Promise.resolve();
  const proxima = anterior.then(() => atender(ligacao, comando)).catch(() => {});
  filas.set(chave, proxima);
  void proxima.then(() => { if (filas.get(chave) === proxima) filas.delete(chave); });
}

/** O laço de puxar. Um por vez; o alarme do serviço chama de novo se o service worker dormiu. */
export async function ligar() {
  if (puxando) return;
  puxando = true;
  let falhas = 0;
  try {
    for (;;) {
      const { ligacao } = await ler();
      if (!ligacao) { estadoDaRede = "desligado"; return; }
      if (estadoDaRede === "desligado") { estadoDaRede = "ligando"; aoMudar(); }
      let r;
      try { r = await pedir(ligacao, "puxar", { recursos: RECURSOS }, AbortSignal.timeout(35_000)); }
      catch { r = null; }
      if (r && r.status === 401) { await esquecer(); return; }
      if (!r || !r.ok) {
        falhas++;
        if (estadoDaRede !== "sem_rede") { estadoDaRede = "sem_rede"; aoMudar(); }
        // definido em 2026-12-14: espera crescente até 20 s entre tentativas sem rede (ou com o servidor em deploy).
        await dormir(Math.min(20_000, 1_000 * 2 ** Math.min(falhas, 5)));
        continue;
      }
      falhas = 0;
      const c = await r.json().catch(() => null);
      const mudou = estadoDaRede !== "ligado" || (c && typeof c.usar === "boolean" && c.usar !== usar);
      estadoDaRede = "ligado";
      if (c && typeof c.usar === "boolean") usar = c.usar;
      if (mudou) aoMudar();
      for (const comando of Array.isArray(c?.comandos) ? c.comandos : []) enfileirar(ligacao, comando);
    }
  } finally { puxando = false; }
}

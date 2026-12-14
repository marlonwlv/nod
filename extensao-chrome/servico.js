/* global chrome */
// O service worker da extensão do nod. Duas coisas moram aqui:
// 1. "Trazer do meu Chrome" (cookies.js): os cookies de UM site, quando o app do nod no PC pede.
// 2. "Seu Chrome" (ADR-208): os bots usam abas deste Chrome, num grupo de abas do nod (ligacao.js + motor.js).

import { ligarCookies } from "./cookies.js";
import { anotarBloqueio, aoMudarLigacao, bloquearSite, confirmarPendente, desconectar, estado, guardarPendente, ler, liberarSite, ligar, parar, recusarPendente, retomar, servidorAceito } from "./ligacao.js";
import { configurarMotor, ouvirDepurador, restaurar } from "./motor.js";

const HOST_VALIDO = /^[a-z0-9.-]{1,253}$/;

ligarCookies();
ouvirDepurador();
configurarMotor({
  aoParar: () => { void parar(); },
  lerLiberados: async () => (await ler()).liberados,
  aoBloquear: (host, tipo) => { void anotarBloqueio(host, tipo); },
});
// O menu e a página de conexão, se abertos, redesenham.
aoMudarLigacao(() => { chrome.runtime.sendMessage({ tipo: "mudou" }).catch(() => {}); });

const acordar = () => { void restaurar().then(ligar); };
chrome.runtime.onStartup.addListener(acordar);
chrome.runtime.onInstalled.addListener(acordar);
// definido em 2026-12-14: a cada 30 s o alarme acorda o service worker e religa o laço de puxar, se ele dormiu.
chrome.alarms.create("vigia", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "vigia") acordar(); });
acordar();

/** A página de conexão, numa aba (uma só). */
async function abrirConexao() {
  const url = chrome.runtime.getURL("conectar.html");
  const abertas = await chrome.tabs.query({ url });
  if (abertas[0]?.id !== undefined) { await chrome.tabs.update(abertas[0].id, { active: true }); if (abertas[0].windowId !== undefined) await chrome.windows.update(abertas[0].windowId, { focused: true }).catch(() => {}); return; }
  await chrome.tabs.create({ url, active: true });
}

// O nod (a página do app, listada em `externally_connectable`) pergunta se a extensão está aqui e pede para conectar.
chrome.runtime.onMessageExternal.addListener((m, remetente, responder) => {
  const origem = remetente.origin ?? "";
  if (!servidorAceito(origem) || !m || typeof m.tipo !== "string") { responder({ ok: false }); return false; }
  if (m.tipo === "ola") {
    void estado().then((e) => responder({ ok: true, versao: e.versao, conectado: e.conectado && e.servidor === origem, parado: e.parado }));
    return true;
  }
  if (m.tipo === "parear" && typeof m.codigo === "string") {
    void guardarPendente(m.codigo, origem).then(async (ok) => { if (ok) await abrirConexao(); responder({ ok }); });
    return true;
  }
  responder({ ok: false });
  return false;
});

// O menu e a página de conexão (páginas da própria extensão).
const INTERNAS = {
  estado: () => estado(),
  confirmar: () => confirmarPendente(),
  recusar: async () => { await recusarPendente(); return { ok: true }; },
  codigo: async (m) => ({ ok: await guardarPendente(String(m.codigo ?? ""), String(m.servidor ?? "")) }),
  parar: async () => { await parar(); return { ok: true }; },
  retomar: async () => { await retomar(); return { ok: true }; },
  desconectar: async () => { await desconectar(); return { ok: true }; },
  liberar: async (m) => { if (typeof m.host === "string" && HOST_VALIDO.test(m.host)) await liberarSite(m.host); return { ok: true }; },
  bloquear: async (m) => { if (typeof m.host === "string" && HOST_VALIDO.test(m.host)) await bloquearSite(m.host); return { ok: true }; },
  conectar: async () => { await abrirConexao(); return { ok: true }; },
};
chrome.runtime.onMessage.addListener((m, remetente, responder) => {
  if (remetente.id !== chrome.runtime.id || !m || typeof m.tipo !== "string" || m.tipo === "mudou") return false;
  const acao = INTERNAS[m.tipo];
  if (!acao) { responder({ ok: false }); return false; }
  void acao(m).then(responder, () => responder({ ok: false }));
  return true;
});

// Alt+Shift+K: para tudo, de qualquer janela.
chrome.commands?.onCommand.addListener((comando) => { if (comando === "parar-tudo") void parar(); });

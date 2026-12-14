/* global chrome */
// O menu da extensão: como está a conexão, parar e retomar, e os sites protegidos (liberar e voltar a bloquear).

const el = (id) => document.getElementById(id);
const pedir = (tipo, mais = {}) => chrome.runtime.sendMessage({ tipo, ...mais });
const NOME_DO_TIPO = { banco: "banco", corretora: "corretora", cofre: "cofre de senhas", conta: "conta e login", governo: "governo" };

function linhaDeSite(host, legenda, rotulo, aoTocar) {
  const linha = document.createElement("div");
  linha.className = "linha";
  const meio = document.createElement("div");
  meio.className = "meio";
  const nome = document.createElement("p");
  nome.textContent = host;
  meio.append(nome);
  if (legenda) { const l = document.createElement("p"); l.className = "pequeno"; l.textContent = legenda; meio.append(l); }
  const botao = document.createElement("button");
  botao.textContent = rotulo;
  botao.addEventListener("click", aoTocar);
  linha.append(meio, botao);
  return linha;
}

async function desenhar() {
  const e = await pedir("estado");
  if (!e) return;
  el("versao").textContent = `v${e.versao}`;
  el("desconectado").hidden = e.conectado;
  el("conectado").hidden = !e.conectado;
  el("rodape").hidden = !e.conectado;
  if (e.conectado) {
    const ponto = el("ponto");
    ponto.className = `ponto ${e.parado ? "parado" : e.rede === "ligado" ? "ok" : "alerta"}`;
    el("situacao").textContent = e.parado ? "Bots parados neste Chrome" : e.rede === "ligado" ? "Chrome conectado" : e.rede === "sem_rede" ? "Sem falar com o nod" : "Conectando…";
    el("detalhe").textContent = e.parado ? "Nenhum bot age aqui até você retomar." : e.abas > 0 ? `${e.abas} ${e.abas === 1 ? "aba aberta" : "abas abertas"} por bots${e.pessoa ? ` · ${e.pessoa}` : ""}` : e.pessoa ? `Conta de ${e.pessoa}` : "Nenhum bot usando agora";
    el("avisoUsar").hidden = e.usar || e.parado;
    el("parar").hidden = e.parado;
    el("retomar").hidden = !e.parado;
  }
  const bloqueios = el("bloqueios");
  bloqueios.replaceChildren(...e.bloqueios.map((b) => linhaDeSite(b.host, NOME_DO_TIPO[b.tipo] ?? "site protegido", "Liberar", () => pedir("liberar", { host: b.host }).then(desenhar))));
  el("blocoBloqueios").hidden = e.bloqueios.length === 0;
  const liberados = el("liberados");
  liberados.replaceChildren(...e.liberados.map((h) => linhaDeSite(h, "", "Bloquear", () => pedir("bloquear", { host: h }).then(desenhar))));
  el("blocoLiberados").hidden = e.liberados.length === 0;
}

el("conectar").addEventListener("click", () => pedir("conectar").then(() => window.close()));
el("parar").addEventListener("click", () => pedir("parar").then(desenhar));
el("retomar").addEventListener("click", () => pedir("retomar").then(desenhar));
el("desconectar").addEventListener("click", () => pedir("desconectar").then(desenhar));
chrome.runtime.onMessage.addListener((m) => { if (m?.tipo === "mudou") void desenhar(); });
void desenhar();

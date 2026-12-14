/* global chrome */
// A página de conexão: o segundo toque do pareamento. Mostra o código que o nod gerou e o que os bots passam a poder
// fazer; só depois de "Conectar" a extensão troca o código pela chave.

const el = (id) => document.getElementById(id);
const pedir = (tipo, mais = {}) => chrome.runtime.sendMessage({ tipo, ...mais });
const SERVIDOR_PADRAO = "https://app.nodbot.ai";
let acabou = false;

async function desenhar() {
  if (acabou) return;
  const e = await pedir("estado");
  if (!e) return;
  const pendente = e.pendente;
  el("pedido").hidden = !pendente;
  el("acoes").hidden = !pendente;
  el("manual").hidden = !!pendente || e.conectado;
  el("feito").hidden = !!pendente || !e.conectado;
  el("oQueMuda").hidden = !pendente && e.conectado;
  if (pendente) {
    el("codigo").textContent = `${pendente.codigo.slice(0, 4)}-${pendente.codigo.slice(4)}`;
    el("servidor").textContent = pendente.servidor === SERVIDOR_PADRAO ? "Pedido por app.nodbot.ai" : `Pedido por ${new URL(pendente.servidor).host}`;
  }
}

el("confirmar").addEventListener("click", async () => {
  el("confirmar").disabled = true;
  el("confirmar").textContent = "Conectando…";
  el("erro").textContent = "";
  const r = await pedir("confirmar");
  el("confirmar").disabled = false;
  el("confirmar").textContent = "Conectar";
  if (!r?.ok) el("erro").textContent = r?.erro ?? "Não deu para conectar. Tente de novo.";
  await desenhar();
});
el("recusar").addEventListener("click", async () => { await pedir("recusar"); window.close(); });
el("usarCodigo").addEventListener("click", async () => {
  el("erro").textContent = "";
  const r = await pedir("codigo", { codigo: el("digitado").value, servidor: SERVIDOR_PADRAO });
  if (!r?.ok) el("erro").textContent = "Esse código não parece certo. Ele tem oito letras e números.";
  await desenhar();
});
el("digitado").addEventListener("keydown", (ev) => { if (ev.key === "Enter") el("usarCodigo").click(); });
chrome.runtime.onMessage.addListener((m) => { if (m?.tipo === "mudou") void desenhar(); });
void desenhar();

// Ensaio da extensão do nod contra um Chrome de verdade (ADR-208). Sobe um servidor mínimo com o MESMO canal e o MESMO
// motor remoto do nod (`criarCanalNavegador` + `criarMotorRemoto`, que confere a forma de cada resposta), abre o Chrome
// com a extensão carregada, pareia pela página de conexão e roda as operações numa página de teste.
// Uso: NOD_CHROME=<binário do Google Chrome> node scripts/extensao-chrome/ensaio.ts [pasta para os prints]
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { criarCanalNavegador } from "../../src/adapters/navegador/canal-maquina.ts";
import { criarMotorRemoto } from "../../src/adapters/navegador/motor-remoto.ts";
import { ID_DA_EXTENSAO_NOD } from "../../src/contracts/seu-chrome.ts";

const chrome = process.env.NOD_CHROME;
if (!chrome) throw new Error("defina NOD_CHROME com o binário do Google Chrome");
const saida = process.argv[2] ?? mkdtempSync(join(tmpdir(), "nod-ensaio-"));
mkdirSync(saida, { recursive: true });
const dormir = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

const escopo = { tenantId: "00000000-0000-4000-8000-000000000001", pessoaId: "00000000-0000-4000-8000-000000000002" };
const maquinaId = "00000000-0000-4000-8000-000000000003";
const CHAVE = "chave-do-ensaio";
const canal = criarCanalNavegador({ agora: Date.now });
const PAGINA = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Página de teste</title></head><body>
<h1>Cadastro</h1>
<form onsubmit="event.preventDefault(); document.getElementById('saida').textContent = 'Enviado: ' + document.getElementById('nome').value + (document.getElementById('aceito').checked ? ' (aceitou)' : '') + ' / ' + document.getElementById('plano').value">
<label>Nome <input id="nome" name="nome"></label>
<label>E-mail <input id="email" type="email" autocomplete="username"></label>
<label>Senha <input id="senha" type="password"></label>
<label><input id="aceito" type="checkbox"> Aceito os termos</label>
<label>Plano <select id="plano"><option value="a">Básico</option><option value="b">Completo</option></select></label>
<button type="submit">Enviar</button></form>
<button id="perguntar" onclick="document.getElementById('saida').textContent = confirm('Tem certeza?') ? 'Confirmou' : 'Cancelou'">Perguntar</button>
<a href="/pagina?segunda=1">Outra página</a>
<p id="saida"></p></body></html>`;

const corpo = (req: import("node:http").IncomingMessage) => new Promise<Record<string, unknown>>((ok) => { let t = ""; req.on("data", (c) => { t += c; }); req.on("end", () => { try { ok(JSON.parse(t || "{}")); } catch { ok({}); } }); });
const servidor = createServer(async (req, res) => {
  const json = (codigo: number, v: unknown) => { res.writeHead(codigo, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
  const url = req.url ?? "";
  if (url.startsWith("/pagina")) { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(PAGINA); return; }
  if (req.method !== "POST" || !url.startsWith("/api/extensao/")) { res.writeHead(404).end(); return; }
  if (req.headers.origin !== `chrome-extension://${ID_DA_EXTENSAO_NOD}`) { json(403, {}); return; }
  const c = await corpo(req);
  if (url === "/api/extensao/parear") { json(c.codigo === "ENSAIO12" ? 200 : 404, { id: maquinaId, chave: CHAVE, pessoa: "Pessoa do ensaio" }); return; }
  if (req.headers.authorization !== `Bearer ${CHAVE}`) { json(401, {}); return; }
  if (url === "/api/extensao/puxar") {
    const ate = Date.now() + 5_000;
    do {
      canal.presenca(escopo, maquinaId, { plataforma: "darwin", nome: "Chrome do ensaio", recursos: [...(Array.isArray(c.recursos) ? (c.recursos as string[]) : []), "usar"] });
      if (canal.temPara(escopo, maquinaId)) { json(200, { comandos: canal.puxar(escopo, maquinaId), usar: true }); return; }
      await dormir(100);
    } while (Date.now() < ate);
    json(200, { comandos: [], usar: true });
    return;
  }
  if (url === "/api/extensao/resultado") { json(200, { aceito: canal.resultado(escopo, maquinaId, c as never) }); return; }
  json(404, {});
});
await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
const porta = (servidor.address() as import("node:net").AddressInfo).port;
const base = `http://127.0.0.1:${porta}`;

const perfil = mkdtempSync(join(tmpdir(), "nod-ensaio-perfil-"));
// O Chrome de marca não aceita mais `--load-extension`: a extensão entra pelo CDP (`Extensions.loadUnpacked`), que só
// existe no canal por pipe (fd 3 e 4, mensagens JSON separadas por \0).
const filho = spawn(chrome, [...(process.env.NOD_ENSAIO_JANELA === "1" ? [] : ["--headless=new"]), `--user-data-dir=${perfil}`, "--remote-debugging-pipe", "--enable-unsafe-extension-debugging",
  "--no-first-run", "--no-default-browser-check", "--window-size=1100,800", "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
const paraOChrome = filho.stdio[3] as import("node:stream").Writable;
const doChrome = filho.stdio[4] as import("node:stream").Readable;
let seq = 0;
let resto = "";
const esperas = new Map<number, (m: { result?: Record<string, unknown>; error?: { message: string } }) => void>();
doChrome.setEncoding("utf8").on("data", (pedaco: string) => {
  resto += pedaco;
  for (let fim = resto.indexOf("\0"); fim !== -1; fim = resto.indexOf("\0")) {
    const m = JSON.parse(resto.slice(0, fim)) as { id?: number; result?: Record<string, unknown>; error?: { message: string } };
    resto = resto.slice(fim + 1);
    if (m.id !== undefined) { esperas.get(m.id)?.(m); esperas.delete(m.id); }
  }
});
function cdp(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
  const id = ++seq;
  return new Promise((ok, erro) => {
    const relogio = setTimeout(() => { esperas.delete(id); erro(new Error(`o Chrome não respondeu a ${method} em 20 s`)); }, 20_000);
    esperas.set(id, (m) => { clearTimeout(relogio); if (m.error) erro(new Error(`${method}: ${m.error.message}`)); else ok(m.result ?? {}); });
    paraOChrome.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
  });
}

/** Uma aba pelo CDP do próprio Chrome (só para tocar na página de conexão da extensão, como a pessoa faria). */
async function avaliarNaPagina(urlDaPagina: string, expressao: string): Promise<unknown> {
  const { targetId } = await cdp("Target.createTarget", { url: urlDaPagina }) as { targetId: string };
  const { sessionId } = await cdp("Target.attachToTarget", { targetId, flatten: true }) as { sessionId: string };
  await dormir(800);
  const r = await cdp("Runtime.evaluate", { expression: expressao, awaitPromise: true, returnByValue: true }, sessionId) as { result?: { value?: unknown }; exceptionDetails?: unknown };
  await cdp("Target.closeTarget", { targetId }).catch(() => {});
  if (r.exceptionDetails) throw new Error(`a página da extensão falhou: ${JSON.stringify(r.exceptionDetails).slice(0, 400)}`);
  return r.result?.value;
}

const passos: { passo: string; ok: boolean; detalhe: string }[] = [];
async function passo<T>(nome: string, fn: () => Promise<T>, resumir: (v: T) => string = (v) => JSON.stringify(v)?.slice(0, 160) ?? ""): Promise<T | undefined> {
  process.stderr.write(`… ${nome}\n`);
  try { const v = await fn(); passos.push({ passo: nome, ok: true, detalhe: resumir(v) }); return v; }
  catch (e) { passos.push({ passo: nome, ok: false, detalhe: e instanceof Error ? `${(e as { motivo?: string }).motivo ?? e.name}: ${e.message}` : String(e) }); return undefined; }
}
async function recusa(nome: string, fn: () => Promise<unknown>, motivo: string): Promise<void> {
  process.stderr.write(`… ${nome}\n`);
  try { await fn(); passos.push({ passo: nome, ok: false, detalhe: "passou, e devia ser recusado" }); }
  catch (e) { const m = (e as { motivo?: string }).motivo; passos.push({ passo: nome, ok: m === motivo, detalhe: `${m}: ${e instanceof Error ? e.message.slice(0, 140) : ""}` }); }
}

try {
  await passo("carregar a extensão", async () => { const r = await cdp("Extensions.loadUnpacked", { path: join(process.cwd(), "extensao-chrome") }); if (r.id !== ID_DA_EXTENSAO_NOD) throw new Error(`id inesperado: ${String(r.id)}`); await dormir(1500); return r.id; });
  const conectar = `chrome-extension://${ID_DA_EXTENSAO_NOD}/conectar.html`;
  await passo("parear pela página de conexão", async () => avaliarNaPagina(conectar,
    `(async () => { const a = await chrome.runtime.sendMessage({ tipo: "codigo", codigo: "ENSA-IO12", servidor: ${JSON.stringify(base)} }); const b = await chrome.runtime.sendMessage({ tipo: "confirmar" }); return { a, b }; })()`));
  for (let i = 0; i < 50 && !canal.ligada(escopo, maquinaId); i++) await dormir(200);
  await passo("a extensão está puxando", async () => { if (!canal.ligada(escopo, maquinaId)) throw new Error("sem presença"); return canal.ligadas(escopo)[0]!.recursos; });

  const motor = criarMotorRemoto({ canal, escopo, maquinaId, lugar: { tipo: "chrome", nome: "seu Chrome" } });
  const s = { agenteId: "00000000-0000-4000-8000-0000000000aa" };
  const ref = (refs: Record<string, { papel: string; nome: string }>, papel: string, nome: string) => {
    const achou = Object.entries(refs).find(([, r]) => r.papel === papel && r.nome.includes(nome));
    if (!achou) throw new Error(`sem ${papel} "${nome}" na leitura: ${JSON.stringify(refs).slice(0, 300)}`);
    return `@${achou[0]}`;
  };

  await passo("abrir", () => motor.abrir(s, `${base}/pagina`));
  const snap = await passo("snapshot", () => motor.snapshot(s), (v) => `${Object.keys(v.refs).length} refs, viewport ${v.viewport.w}x${v.viewport.h}, jpeg ${v.jpeg.length} chars\n${v.arvore}`);
  if (snap) {
    writeFileSync(join(saida, "1-snapshot.jpg"), Buffer.from(snap.jpeg, "base64"));
    await passo("preencher por ref", () => motor.preencher(s, ref(snap.refs, "textbox", "Nome"), "Maria da Silva"));
    await passo("obter valor", () => motor.obter(s, "valor", "#nome"));
    await passo("marcar", () => motor.marcar(s, ref(snap.refs, "checkbox", "Aceito"), true));
    await passo("selecionar", () => motor.selecionar(s, "#plano", ["Completo"]));
    await passo("clicar Enviar", () => motor.clicar(s, ref(snap.refs, "button", "Enviar")));
    await passo("texto do resultado", async () => { const t = await motor.texto(s, "#saida"); if (t !== "Enviado: Maria da Silva (aceitou) / b") throw new Error(`veio "${t}"`); return t; });
    await passo("campos de login", () => motor.camposDeLogin(s));
    await passo("digitar e tecla", async () => { await motor.clicar(s, "#email"); await motor.digitar(s, "#email", "a@b.co"); await motor.tecla(s, "Tab"); return motor.focado(s); });
    await passo("clicar Perguntar (abre confirm)", () => motor.clicar(s, ref(snap.refs, "button", "Perguntar")));
    await recusa("ler com a janela aberta", () => motor.ler(s), "acao_falhou");
    await passo("responder à janela", () => motor.dialogo(s, true));
    await passo("texto depois da janela", async () => { const t = await motor.texto(s, "#saida"); if (t !== "Confirmou") throw new Error(`veio "${t}"`); return t; });
  }
  await passo("ler", () => motor.ler(s, { soInterativos: false }), (v) => v.arvore.split("\n").length + " linhas");
  await passo("print", async () => { const p = await motor.print(s, { paginaInteira: true }); writeFileSync(join(saida, "2-print.jpg"), Buffer.from(p.jpeg, "base64")); return p.jpeg.length; });
  await passo("rolar e esperar", async () => { await motor.rolar(s, { direcao: "baixo", pixels: 200 }); return motor.esperar(s, { texto: "Cadastro" }); });
  await recusa("ref desconhecida", () => motor.clicar(s, "@e999"), "alvo_invalido");
  await passo("aba nova", async () => { await motor.abaNova(s, `${base}/pagina?segunda=1`); return motor.abas(s); });
  await passo("trocar e fechar aba", async () => { await motor.abaTrocar(s, "t1"); await motor.abaFechar(s, "t2"); return motor.abas(s); });
  await passo("histórico", async () => { await motor.abrir(s, `${base}/pagina?terceira=1`); await motor.historico(s, "voltar"); return motor.url(s); });
  await recusa("site protegido (banco)", () => motor.abrir(s, "https://www.itau.com.br/"), "recusado");
  await recusa("página do Chrome", () => motor.abrir(s, "chrome://settings"), "recusado");
  await recusa("baixar ainda não existe", () => motor.baixar(s, "#nome", "arquivo.txt"), "indisponivel");
  await passo("estado no menu", async () => avaliarNaPagina(`chrome-extension://${ID_DA_EXTENSAO_NOD}/popup.html`, `chrome.runtime.sendMessage({ tipo: "estado" })`));
  await passo("parar tudo", async () => avaliarNaPagina(`chrome-extension://${ID_DA_EXTENSAO_NOD}/popup.html`, `chrome.runtime.sendMessage({ tipo: "parar" })`));
  await recusa("ação com os bots parados", () => motor.ler(s), "recusado");
  await passo("retomar e ler", async () => { await avaliarNaPagina(`chrome-extension://${ID_DA_EXTENSAO_NOD}/popup.html`, `chrome.runtime.sendMessage({ tipo: "retomar" })`); return (await motor.ler(s)).url; });
  await passo("fechar", () => motor.fechar(s));
} finally {
  filho.kill("SIGKILL");
  servidor.close();
}
for (const p of passos) process.stdout.write(`${p.ok ? "ok  " : "FALHA"} ${p.passo}: ${p.detalhe}\n`);
const falhas = passos.filter((p) => !p.ok).length;
process.stdout.write(`\n${passos.length - falhas}/${passos.length} passos; prints em ${saida}\n`);
process.exit(falhas === 0 ? 0 : 1);

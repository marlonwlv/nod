/**
 * ADR-209 (definido em 2026-12-14): o teste de fumaça do navegador nativo. Sobe o Electron de verdade, o módulo
 * `desktop/navegador-nativo.ts` de verdade e o agent-browser de verdade (pelo motor do nod), contra páginas servidas
 * por um servidor local deste script. Nada aqui é falso além da contenção de rede (as páginas são de 127.0.0.1).
 *
 * Roda com: `node scripts/desktop/rodar-smoke-navegador-nativo.mjs` (empacota este arquivo e chama o Electron).
 */
import { app, BrowserWindow, webContents } from "electron";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as esperar } from "node:timers/promises";
import { criarNavegadorNativo } from "../../desktop/navegador-nativo.ts";
import { binarioAgentBrowser, criarMotorAgentBrowser, type SessaoNavegador } from "../../src/adapters/navegador/motor-agent-browser.ts";
import type { EventoVistaNativa } from "../../src/contracts/navegador-nativo.ts";

const PAGINA = `<!doctype html><meta charset="utf-8"><title>Fumaça</title>
<body style="margin:0;font:16px sans-serif">
<h1>Fumaça</h1>
<label>Nome <input id="nome" aria-label="Nome"></label>
<button id="ok" onclick="document.title='clicou:'+document.getElementById('nome').value">Enviar</button>
<button id="alerta" onclick="document.title='resposta:'+confirm('Pode?')">Perguntar</button>
<a id="nova" href="/outra" target="_blank" rel="opener">Abrir outra</a>
<a id="baixar" href="/arquivo.txt" download>Baixar arquivo</a>
<iframe src="/quadro" title="Quadro" style="width:300px;height:80px"></iframe>
<script>
  window.toques = 0; window.teclas = 0;
  addEventListener('mousedown', () => { window.toques++; });
  addEventListener('keydown', () => { window.teclas++; });
</script>`;
const OUTRA = `<!doctype html><meta charset="utf-8"><title>Outra</title><h1>Outra página</h1><script>document.body.dataset.abridor = String(!!window.opener)</script>`;
const QUADRO = `<!doctype html><meta charset="utf-8"><button onclick="this.textContent='dentro-ok'">Dentro</button>`;

const passos: { passo: string; ok: boolean; detalhe?: unknown }[] = [];
const anotar = (passo: string, ok: boolean, detalhe?: unknown): void => { passos.push({ passo, ok, ...(detalhe === undefined ? {} : { detalhe }) }); };
async function tentar<T>(passo: string, fn: () => Promise<T>, conferir?: (v: T) => boolean): Promise<T | null> {
  try {
    const v = await fn();
    anotar(passo, conferir ? conferir(v) : true, conferir ? v : undefined);
    return v;
  } catch (e) {
    anotar(passo, false, e instanceof Error ? `${e.message}${"detalhe" in e ? ` | ${String(e.detalhe)}` : ""}` : String(e));
    return null;
  }
}

async function rodar(): Promise<number> {
  const scratch = await mkdtemp(join(tmpdir(), "nod-nativo-smoke-"));
  app.setPath("userData", join(scratch, "app"));
  const servidor = createServer((req, res) => {
    if (req.url === "/arquivo.txt") { res.writeHead(200, { "content-type": "text/plain", "content-disposition": 'attachment; filename="arquivo.txt"' }); res.end("conteudo do arquivo"); return; }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(req.url === "/outra" ? OUTRA : req.url === "/quadro" ? QUADRO : PAGINA);
  });
  await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
  const endereco = servidor.address();
  const base = `http://127.0.0.1:${typeof endereco === "object" && endereco ? endereco.port : 0}`;

  // O caminho do soquete do agent-browser tem teto de 103 bytes; a pasta temporária do macOS sozinha já passa disso.
  const soquetes = await mkdtemp("/tmp/nns-");
  const janela = new BrowserWindow({ show: false, width: 1200, height: 800 });
  await janela.loadURL("data:text/html,<title>nod</title>");
  const eventos: EventoVistaNativa[] = [];
  const nativo = criarNavegadorNativo({ janela: () => janela, avisar: (e) => { eventos.push(e); }, nomeDoApp: "nod" });
  const motor = criarMotorAgentBrowser({
    dados: join(scratch, "navegadores"), segredo: randomBytes(32), binario: binarioAgentBrowser(), chrome: null,
    nativo: nativo.motor, dirSocket: soquetes, rede: async () => ({ argsChrome: [] }), buscar: fetch,
  });
  const s: SessaoNavegador = { agenteId: randomUUID() };
  const antes = new Set(webContents.getAllWebContents().map((w) => w.id));
  const daAba = () => webContents.getAllWebContents().filter((w) => !antes.has(w.id) && !w.isDestroyed() && w.getURL().startsWith(base));
  try {
    await tentar("abrir", () => motor.abrir(s, `${base}/`), (r) => r.titulo === "Fumaça");
    const leitura = await tentar("ler", () => motor.ler(s), (r) => /Enviar/.test(r.arvore) && /Nome/.test(r.arvore));
    const ref = (nome: RegExp): string => { const achado = Object.entries(leitura?.refs ?? {}).find(([, v]) => nome.test(v.nome)); return achado ? `@${achado[0]}` : "@nao-achei"; };
    await tentar("preencher", () => motor.preencher(s, ref(/Nome/), "Ada"));
    await tentar("clicar (bot, pessoa sem controle)", () => motor.clicar(s, ref(/Enviar/)));
    await tentar("titulo depois do clique", () => motor.obter(s, "titulo"), (t) => t === "clicou:Ada");
    await tentar("agente sem Electron", () => motor.avaliar(s, "navigator.userAgent"), (ua) => typeof ua === "string" && !/Electron|nod\//i.test(ua) && /Chrome\//.test(ua));
    await tentar("print", () => motor.print(s), (p) => p.jpeg.length > 2000);
    await tentar("snapshot", () => motor.snapshot(s), (r) => /Enviar/.test(r.arvore));
    await tentar("quadro (iframe)", async () => { const l = await motor.ler(s); return /Dentro/.test(l.arvore); }, (v) => v);

    // ---- a view na janela do nod, e a entrada da pessoa --------------------------------------------------------------
    const mostrou = nativo.colocar({ agenteId: s.agenteId, retangulo: { x: 100, y: 100, w: 640, h: 400 }, controle: false });
    anotar("colocar na janela", mostrou.mostrando === true, mostrou);
    const naJanela = () => janela.contentView.children.map((c) => c.getBounds());
    anotar("view no retângulo pedido", naJanela().some((b) => b.x === 100 && b.y === 100 && b.width === 640 && b.height === 400), naJanela());
    const [aba] = daAba();
    anotar("achei a aba", !!aba);
    if (aba) {
      const toquesAntes = await aba.executeJavaScript("window.toques") as number;
      aba.sendInputEvent({ type: "mouseDown", x: 50, y: 50, button: "left", clickCount: 1 });
      aba.sendInputEvent({ type: "mouseUp", x: 50, y: 50, button: "left", clickCount: 1 });
      aba.sendInputEvent({ type: "keyDown", keyCode: "a" });
      await esperar(300);
      const depois = await aba.executeJavaScript("({ toques: window.toques, teclas: window.teclas })") as { toques: number; teclas: number };
      anotar("pessoa sem controle não mexe", depois.toques === toquesAntes && depois.teclas === 0, { toquesAntes, depois });
      anotar("toque da pessoa vira evento", eventos.some((e) => e.tipo === "toque"), eventos);
      await tentar("clicar com a view visível", () => motor.clicar(s, ref(/Enviar/)));
      nativo.colocar({ agenteId: s.agenteId, retangulo: { x: 100, y: 100, w: 640, h: 400 }, controle: true });
      aba.sendInputEvent({ type: "mouseDown", x: 50, y: 50, button: "left", clickCount: 1 });
      aba.sendInputEvent({ type: "mouseUp", x: 50, y: 50, button: "left", clickCount: 1 });
      await esperar(300);
      const comControle = await aba.executeJavaScript("window.toques") as number;
      anotar("pessoa com controle mexe", comControle > depois.toques, { comControle, antes: depois.toques });
      nativo.colocar({ agenteId: s.agenteId, retangulo: { x: 100, y: 100, w: 640, h: 400 }, controle: false, destaque: { tipo: "aprovacao", caixa: { x: 10, y: 10, w: 100, h: 30 } } });
      await esperar(200);
      anotar("destaque não derruba", !aba.isDestroyed());
      // Área menor que o viewport que o bot fixou: a página segue no viewport dele, encolhida (escala), e o clique do bot
      // continua acertando.
      await tentar("viewport fixo do bot", () => motor.tamanho(s, 1280, 800));
      nativo.colocar({ agenteId: s.agenteId, retangulo: { x: 0, y: 0, w: 640, h: 400 }, controle: false });
      await tentar("preencher encolhida", () => motor.preencher(s, ref(/Nome/), "Leo"));
      await tentar("clicar encolhida", () => motor.clicar(s, ref(/Enviar/)));
      await tentar("titulo encolhida", () => motor.obter(s, "titulo"), (t) => t === "clicou:Leo");
      const largura = await tentar("viewport do bot preservado", () => motor.avaliar(s, "innerWidth"), (w) => w === 1280);
      anotar("view encolhida no retângulo", naJanela().some((b) => b.width === 640 && b.height === 400), { bounds: naJanela(), largura });
    }
    nativo.colocar({ agenteId: s.agenteId, retangulo: null, controle: false });
    anotar("guardar tira a view da janela", janela.contentView.children.length === 0, janela.contentView.children.length);
    await tentar("o bot segue com a view guardada", () => motor.obter(s, "titulo"), (t) => t === "clicou:Leo");

    // ---- janelas de confirmação, abas, downloads, tamanho ------------------------------------------------------------
    await tentar("clicar que abre confirm", async () => { try { await motor.clicar(s, ref(/Perguntar/)); } catch { /* a janela aberta pode recusar o clique: o que vale é o próximo passo */ } });
    await tentar("responder a janela", () => motor.dialogo(s, true));
    await tentar("resposta da janela", () => motor.obter(s, "titulo"), (t) => t === "resposta:true");
    await tentar("clicar link target=_blank", () => motor.clicar(s, ref(/Abrir outra/)));
    await esperar(800);
    const abas = await tentar("abas", () => motor.abas(s), (l) => l.length === 2);
    const outra = abas?.find((a) => /outra/.test(a.url));
    if (outra) {
      await tentar("trocar de aba", () => motor.abaTrocar(s, outra.id));
      await tentar("aba nova tem abridor", () => motor.avaliar(s, "document.body.dataset.abridor"), (v) => v === "true");
      await tentar("fechar aba", () => motor.abaFechar(s, outra.id));
      await tentar("sobrou uma aba", () => motor.abas(s), (l) => l.length === 1);
    }
    await tentar("aba nova pelo bot", () => motor.abaNova(s, `${base}/outra`));
    await tentar("duas abas", () => motor.abas(s), (l) => l.length === 2);
    await tentar("tamanho", () => motor.tamanho(s, 1024, 700));
    await tentar("viewport novo", () => motor.avaliar(s, "innerWidth"), (w) => w === 1024);
    await tentar("porta do stream", () => motor.portaDoStream(s), (p) => typeof p === "number" && p > 0);
    await tentar("historico voltar", async () => { await motor.abrir(s, `${base}/`); await motor.abrir(s, `${base}/outra`); await motor.historico(s, "voltar"); return motor.obter(s, "titulo"); }, (t) => t === "Fumaça");
    const l2 = await motor.ler(s).catch(() => null);
    const refBaixar = Object.entries(l2?.refs ?? {}).find(([, v]) => /Baixar/.test(v.nome));
    if (refBaixar) await tentar("baixar", () => motor.baixar(s, `@${refBaixar[0]}`, "arquivo.txt"), (a) => a.bytes === 19);
    else anotar("baixar", false, "sem ref");
    await tentar("cookies", async () => { await motor.definirCookies(s, [{ name: "c", value: "1", domain: "127.0.0.1", path: "/", expires: Math.floor(Date.now() / 1000) + 3600, secure: false, httpOnly: false, sameSite: "Lax" }]); return motor.avaliar(s, "document.cookie"); }, (c) => typeof c === "string" && c.includes("c=1"));
    await tentar("fechar", () => motor.fechar(s));
    await esperar(500);
    anotar("abas fecham com a sessão", daAba().length === 0, daAba().length);
    await tentar("reabrir guarda o login", async () => { await motor.abrir(s, `${base}/`); return motor.avaliar(s, "document.cookie"); }, (c) => typeof c === "string" && c.includes("c=1"));
    // A conexão com o app cai no meio (a janela do nod fechou, a conta saiu): o próximo comando do bot abre de novo.
    nativo.parar();
    await esperar(300);
    await tentar("depois de o app derrubar tudo, o bot abre de novo", () => motor.abrir(s, `${base}/outra`), (r) => r.titulo === "Outra");
    await tentar("e segue lendo", () => motor.ler(s), (l) => /Outra página/.test(l.arvore));
    await tentar("fechar de novo", () => motor.fechar(s));
  } finally {
    nativo.parar();
    servidor.close();
    janela.destroy();
    await rm(scratch, { recursive: true, force: true }).catch(() => undefined);
    await rm(soquetes, { recursive: true, force: true }).catch(() => undefined);
  }
  const falhas = passos.filter((p) => !p.ok);
  process.stdout.write(`${JSON.stringify({ ok: falhas.length === 0, total: passos.length, falhas, passos: passos.map((p) => `${p.ok ? "ok" : "FALHOU"} ${p.passo}`) }, null, 1)}\n`);
  return falhas.length === 0 ? 0 : 1;
}

app.on("window-all-closed", () => {});
void app.whenReady().then(rodar).then((codigo) => app.exit(codigo), (e: unknown) => { process.stderr.write(`${e instanceof Error ? e.stack ?? e.message : String(e)}\n`); app.exit(1); });

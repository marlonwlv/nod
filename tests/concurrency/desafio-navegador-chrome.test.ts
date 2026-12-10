// XUM-74: o detector tipado no Chrome de verdade. O motor real (agent-browser + Chromium do playwright) sobe com a vigia
// de permissões como script de início de página; a página local pede a localização, o Chrome sem janela nega sozinho e
// `DETECTAR_DESAFIO` lê a permissão negada. Também: o campo de código de uso único conta e o campo de cupom não conta.
// A contenção de rede (XUM-56) fica de fora: o site é local.
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { acharChrome } from "../../src/adapters/tela/capturador-cdp.ts";
import { criarMotorAgentBrowser, type MotorNavegador } from "../../src/adapters/navegador/motor-agent-browser.ts";
import { DETECTAR_DESAFIO } from "../../src/adapters/fundo/navegadores.ts";
import { classificarDesafio, lerSinaisDaPagina } from "../../src/domain/desafio-navegador.ts";

const chrome = ((): string | null => { try { return acharChrome() ?? null; } catch { return null; } })();
if (!chrome && process.env.NOD_QA_EXIGE_CHROME === "1") throw new Error("XUM-74: o CI precisa do Chrome (npx playwright install chromium)");
const descrever = chrome ? describe : describe.skip;

const PAGINAS: Record<string, string> = {
  "/local": `<!doctype html><title>Loja</title><button id="loc" onclick="navigator.geolocation.getCurrentPosition(() => document.title = 'pos', (e) => document.title = 'erro' + e.code)">Usar minha localização</button>`,
  "/codigo": `<!doctype html><title>Verificação</title><p>Enviamos um código por SMS.</p><label for="c">Código de verificação</label><input id="c" name="codigo" inputmode="numeric" maxlength="6" autocomplete="one-time-code">`,
  "/mfa": `<!doctype html><title>Entrar</title><input type="email" name="email"><input type="password" name="password"><label for="totpmfa">Enter your MFA Code:</label><input type="text" name="totpmfa" id="totpmfa" placeholder="123456">`,
  "/cupom": `<!doctype html><title>Carrinho</title><label for="p">Cupom de desconto</label><input id="p" name="cupom" maxlength="8" inputmode="numeric">`,
};

descrever("XUM-74: detecção tipada no Chromium real (agent-browser)", () => {
  let servidor: Server;
  let base = "";
  let motor: MotorNavegador;
  let dados = "";
  const s = { agenteId: `xum74-${randomBytes(4).toString("hex")}` };

  beforeAll(async () => {
    servidor = createServer((req, res) => {
      const html = PAGINAS[req.url ?? ""];
      res.writeHead(html ? 200 : 404, { "content-type": "text/html; charset=utf-8" }).end(html ?? "");
    });
    await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
    const porta = (servidor.address() as { port: number }).port;
    base = `http://127.0.0.1:${porta}`;
    dados = mkdtempSync(join(tmpdir(), "xum74-"));
    // ubuntu 24.04 (CI): o AppArmor trava o sandbox do Chrome; o job marca NOD_CAPTURA_SEM_SANDBOX=1 só nesse caso.
    motor = criarMotorAgentBrowser({ dados, segredo: randomBytes(32), chrome, rede: async () => ({ argsChrome: process.env.NOD_CAPTURA_SEM_SANDBOX === "1" ? ["--no-sandbox"] : [] }), quietude: false, dirSocket: mkdtempSync(join(tmpdir(), "xum74s-")) });
  }, 60_000);

  afterAll(async () => {
    await motor?.fechar(s).catch(() => undefined);
    await new Promise((ok) => servidor?.close(ok));
    if (dados) rmSync(dados, { recursive: true, force: true });
  });

  it("a localização pedida e negada pelo Chrome sem janela vira permissao/localizacao/negada", async () => {
    await motor.abrir(s, `${base}/local`);
    expect(lerSinaisDaPagina(await motor.avaliar(s, DETECTAR_DESAFIO))).toEqual({ captcha: null, codigo: false, permissoes: [] });
    await motor.clicar(s, "#loc");
    await motor.esperar(s, { ms: 300 });
    // A vigia só anota: a página recebeu o erro do Chrome como sempre (código 1, negado).
    expect(await motor.avaliar(s, "document.title")).toBe("erro1");
    const sinais = lerSinaisDaPagina(await motor.avaliar(s, DETECTAR_DESAFIO));
    expect(sinais.permissoes).toEqual([{ tipo: "localizacao", estado: "negada" }]);
    expect(classificarDesafio({ sinais })).toMatchObject({ tipo: "permissao", detalhe: "localizacao", estado: "negada", recuperacao: { caminho: "pessoa_decide_permissao" } });
    // A vigia não aparece para a página como propriedade enumerável nem como função trocada.
    expect(await motor.avaliar(s, "Object.keys(window).some((k) => /nod/i.test(k))")).toBe(false);
    expect(await motor.avaliar(s, "String(navigator.geolocation.getCurrentPosition)")).toContain("[native code]");
  }, 90_000);

  it("QA-459: a página não acha a vigia (nada no window, funções com toString, name, length e dono nativos, pilha limpa)", async () => {
    await motor.abrir(s, `${base}/local`);
    await motor.clicar(s, "#loc");
    await motor.esperar(s, { ms: 300 });
    // As checagens que qualquer script de página (ou antibot) roda; o motor avalia o texto como está, sem a ficha.
    const visto = await motor.avaliar(s, `(() => {
      const ts = Function.prototype.toString;
      const fs = [[Geolocation.prototype, "getCurrentPosition"], [Geolocation.prototype, "watchPosition"], [Notification, "requestPermission"], [MediaDevices.prototype, "getUserMedia"], [MediaDevices.prototype, "getDisplayMedia"], [Clipboard.prototype, "read"], [Clipboard.prototype, "readText"], [Navigator.prototype, "requestMIDIAccess"], [PushManager.prototype, "subscribe"]];
      const funcoes = fs.map(([dono, n]) => { const f = dono[n]; return [n, ts.call(f) === "function " + n + "() { [native code] }", f.name, f.length]; });
      let pilha = "";
      function sondaDaPagina() { navigator.geolocation.getCurrentPosition(); }
      try { sondaDaPagina(); } catch (e) { pilha = e.stack.split("\\n").slice(0, 2).join("|"); }
      let chute = "";
      try { navigator.geolocation.getCurrentPosition("${"0".repeat(32)}"); } catch (e) { chute = e.name; }
      return {
        simbolos: Object.getOwnPropertySymbols(window).map(String),
        nomes: Object.getOwnPropertyNames(window).filter((k) => /^_*nod|vigia|permissoes/.test(k)),
        chave: Symbol.for("nod.permissoes") in window,
        funcoes,
        toStringNativo: ts.call(ts) === "function toString() { [native code] }" && ts.call(Function.prototype.toString) === "function toString() { [native code] }",
        proprias: [navigator.geolocation.hasOwnProperty("getCurrentPosition"), navigator.hasOwnProperty("requestMIDIAccess"), navigator.mediaDevices.hasOwnProperty("getUserMedia")],
        pilha,
        chute,
      };
    })()`);
    expect(visto).toEqual({
      simbolos: [],
      nomes: [],
      chave: false,
      funcoes: [["getCurrentPosition", true, "getCurrentPosition", 1], ["watchPosition", true, "watchPosition", 1], ["requestPermission", true, "requestPermission", 0], ["getUserMedia", true, "getUserMedia", 0], ["getDisplayMedia", true, "getDisplayMedia", 0], ["read", true, "read", 0], ["readText", true, "readText", 0], ["requestMIDIAccess", true, "requestMIDIAccess", 0], ["subscribe", true, "subscribe", 0]],
      toStringNativo: true,
      proprias: [false, false, false],
      // O erro do argumento que falta sai como o nativo: a primeira linha da pilha já é a função da página.
      pilha: expect.stringMatching(/^TypeError: .*\|\s+at sondaDaPagina /),
      // Uma ficha chutada cai na função nativa (TypeError do Chrome), sem devolver o registro.
      chute: "TypeError",
    });
    // E o motor, que sabe a ficha deste bot, segue lendo o registro.
    expect(lerSinaisDaPagina(await motor.avaliar(s, DETECTAR_DESAFIO)).permissoes).toEqual([{ tipo: "localizacao", estado: "negada" }]);
  }, 90_000);

  it("o campo de código de uso único (e o MFA do login) conta como dois_fatores; o de cupom, não", async () => {
    await motor.abrir(s, `${base}/codigo`);
    expect(classificarDesafio({ sinais: lerSinaisDaPagina(await motor.avaliar(s, DETECTAR_DESAFIO)) })).toMatchObject({ tipo: "dois_fatores", detalhe: "campo_codigo" });
    // O login com senha e o campo "MFA Code" sem maxlength (o da authenticationtest.com/totpChallenge) também conta.
    await motor.abrir(s, `${base}/mfa`);
    expect(lerSinaisDaPagina(await motor.avaliar(s, DETECTAR_DESAFIO))).toMatchObject({ codigo: true });
    await motor.abrir(s, `${base}/cupom`);
    expect(lerSinaisDaPagina(await motor.avaliar(s, DETECTAR_DESAFIO))).toEqual({ captcha: null, codigo: false, permissoes: [] });
  }, 90_000);
});

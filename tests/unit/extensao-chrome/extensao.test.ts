import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { gerarJsDePagina } from "../../../scripts/extensao-chrome/gerar-js-de-pagina.ts";
import { JS_CAMPOS_LOGIN, JS_FOCADO, jsDescreverElemento } from "../../../src/adapters/navegador/motor-agent-browser.ts";
import { CHAVE_DA_EXTENSAO } from "../../../src/adapters/executor/chrome-da-pessoa.ts";
import { OPERACOES_MOTOR_NAVEGADOR } from "../../../src/contracts/navegador-maquina.ts";
import { ID_DA_EXTENSAO_NOD, RECURSOS_SEU_CHROME } from "../../../src/contracts/seu-chrome.ts";

/**
 * A extensão do nod (ADR-208) é JavaScript puro, sem build: estes testes conferem o que ela promete ao servidor sem
 * abrir um Chrome. O ensaio num Chrome de verdade é `scripts/extensao-chrome/ensaio.ts`.
 */
const PASTA = join(process.cwd(), "extensao-chrome");
const modulo = <T>(arquivo: string): Promise<T> => import(pathToFileURL(join(PASTA, arquivo)).href) as Promise<T>;
const texto = (arquivo: string): string => readFileSync(join(PASTA, arquivo), "utf8");

type No = { nodeId: string; ignored?: boolean; role?: { value: string }; name?: { value: string }; value?: { value: string }; properties?: { name: string; value: { value: unknown } }[]; childIds?: string[]; backendDOMNodeId?: number };
type Arvore = {
  montarArvore: (nos: No[], o?: { soInterativos?: boolean; raizBackendId?: number }) => { arvore: string; refs: Record<string, { papel: string; nome: string }>; backend: Record<string, number> };
  procurarNaArvore: (nos: No[], alvo: { por: string; valor: string; nome?: string }) => number | null;
};
type Sites = { hostDe: (url: string) => string | null; siteProtegido: (host: string | null, liberados?: string[]) => string | null; recusaDoSite: (url: string, liberados?: string[]) => { host: string | null; tipo: string | null; frase: string } | null };
type Motor = { OPERACOES_DA_EXTENSAO: string[]; lerTecla: (t: string) => { key: string; code: string; modifiers: number; text?: string; commands?: string[] } };
type JsDePagina = { JS_CAMPOS_LOGIN: string; JS_FOCADO: string; jsDescreverElemento: (p: { x: number; y: number } | null) => string };

const no = (nodeId: string, papel: string, nome: string, mais: Partial<No> = {}): No => ({ nodeId, role: { value: papel }, name: { value: nome }, backendDOMNodeId: Number(nodeId) * 10, ...mais });

describe("o manifesto", () => {
  const manifesto = JSON.parse(texto("manifest.json")) as { key: string; version: string; permissions: string[]; background: { service_worker: string }; action: { default_popup: string }; externally_connectable: { matches: string[] }; commands: Record<string, unknown>; icons: Record<string, string> };

  it("mantém a chave (e o id) da extensão de sempre e pede só o que usa", () => {
    expect(manifesto.key).toBe(CHAVE_DA_EXTENSAO);
    expect([...manifesto.permissions].sort()).toEqual(["alarms", "cookies", "debugger", "nativeMessaging", "storage", "tabGroups", "tabs"]);
    expect(manifesto.version).toMatch(/^\d+\.\d+\.\d+$/u);
  });

  it("só a página do nod fala com a extensão, e todo arquivo citado existe", () => {
    expect(manifesto.externally_connectable.matches).toEqual(["https://app.nodbot.ai/*", "https://*.nodbot.ai/*", "http://localhost/*", "http://127.0.0.1/*"]);
    for (const arquivo of [manifesto.background.service_worker, manifesto.action.default_popup, "conectar.html", "conectar.js", "popup.js", "nod.css", ...Object.values(manifesto.icons)]) expect(texto(arquivo).length).toBeGreaterThan(0);
    expect(Object.keys(manifesto.commands)).toEqual(["parar-tudo"]);
  });

  it("as páginas da extensão não têm script embutido (a política do Manifest V3 recusa)", () => {
    for (const pagina of ["popup.html", "conectar.html"]) {
      expect(texto(pagina)).not.toMatch(/<script(?![^>]*\bsrc=)/u);
      expect(texto(pagina)).not.toMatch(/\son[a-z]+=/u);
    }
  });
});

describe("o contrato com o servidor", () => {
  it("a extensão responde a todas as operações do motor, e só a elas", async () => {
    const { OPERACOES_DA_EXTENSAO } = await modulo<Motor>("motor.js");
    expect([...OPERACOES_DA_EXTENSAO].sort()).toEqual([...OPERACOES_MOTOR_NAVEGADOR].sort());
  });

  it("anuncia os recursos que o servidor conhece e fala com o id do contrato", () => {
    expect(texto("ligacao.js")).toContain(`const RECURSOS = ${JSON.stringify([...RECURSOS_SEU_CHROME])};`);
    expect(ID_DA_EXTENSAO_NOD).toMatch(/^[a-p]{32}$/u);
  });

  it("o JS de página é o mesmo texto do navegador do bot (arquivo gerado em dia)", async () => {
    expect(texto("js-de-pagina.js")).toBe(gerarJsDePagina());
    const m = await modulo<JsDePagina>("js-de-pagina.js");
    expect(m.JS_CAMPOS_LOGIN).toBe(JS_CAMPOS_LOGIN);
    expect(m.JS_FOCADO).toBe(JS_FOCADO);
    expect(m.jsDescreverElemento(null)).toBe(jsDescreverElemento(null));
    expect(m.jsDescreverElemento({ x: 12, y: 340 })).toBe(jsDescreverElemento({ x: 12, y: 340 }));
  });
});

describe("sites protegidos", () => {
  it("banco, corretora, cofre, conta e governo são recusados, com os subdomínios", async () => {
    const { siteProtegido, hostDe } = await modulo<Sites>("sites-protegidos.js");
    expect(siteProtegido(hostDe("https://www.itau.com.br/conta"))).toBe("banco");
    expect(siteProtegido(hostDe("https://app.binance.com/"))).toBe("corretora");
    expect(siteProtegido(hostDe("https://my.1password.com/"))).toBe("cofre");
    expect(siteProtegido(hostDe("https://accounts.google.com/signin"))).toBe("conta");
    expect(siteProtegido(hostDe("https://www.gov.br/receitafederal"))).toBe("governo");
    expect(siteProtegido(hostDe("https://mail.google.com/"))).toBeNull();
    // O sufixo casa por rótulo: "naoitau.com.br" não é o Itaú.
    expect(siteProtegido(hostDe("https://naoitau.com.br/"))).toBeNull();
  });

  it("bancos com domínio de topo próprio e o login da Apple também são protegidos", async () => {
    const { siteProtegido, hostDe } = await modulo<Sites>("sites-protegidos.js");
    // O internet banking do Bradesco mora em banco.bradesco e o Next em next.bradesco (QA-502).
    expect(siteProtegido(hostDe("https://banco.bradesco/html/classic/index.shtm"))).toBe("banco");
    expect(siteProtegido(hostDe("https://next.bradesco/"))).toBe("banco");
    expect(siteProtegido(hostDe("https://nic.itau/"))).toBe("banco");
    expect(siteProtegido(hostDe("https://idmsa.apple.com/appleauth/auth/signin"))).toBe("conta");
    expect(siteProtegido(hostDe("https://bradesco.exemplo.com/"))).toBeNull();
  });

  it("a pessoa libera um site por vez; página que não é da web nunca abre", async () => {
    const { recusaDoSite } = await modulo<Sites>("sites-protegidos.js");
    expect(recusaDoSite("https://www.itau.com.br/", [])).toMatchObject({ host: "www.itau.com.br", tipo: "banco" });
    expect(recusaDoSite("https://www.itau.com.br/", ["itau.com.br"])).toBeNull();
    expect(recusaDoSite("https://www.bradesco.com.br/", ["itau.com.br"])).toMatchObject({ tipo: "banco" });
    expect(recusaDoSite("chrome://settings", [])).toMatchObject({ host: null });
    expect(recusaDoSite("file:///etc/passwd", [])).toMatchObject({ host: null });
    expect(recusaDoSite("https://exemplo.com.br/", [])).toBeNull();
    expect(recusaDoSite("https://www.itau.com.br/", [])?.frase).toContain("Nada foi executado");
  });
});

describe("a leitura da página", () => {
  const nos: No[] = [
    no("1", "RootWebArea", "Cadastro", { childIds: ["2", "3", "4", "5", "6"] }),
    no("2", "heading", "Cadastro", { properties: [{ name: "level", value: { value: 1 } }] }),
    no("3", "textbox", "Nome", { value: { value: "Maria" } }),
    no("4", "checkbox", "Aceito os termos", { properties: [{ name: "checked", value: { value: "true" } }] }),
    no("5", "button", "Enviar", { properties: [{ name: "disabled", value: { value: true } }] }),
    no("6", "generic", "", { childIds: ["7"] }),
    no("7", "link", "Outra página"),
  ];

  it("só os interativos ganham linha e referência; o que está dentro de um contêiner genérico aparece", async () => {
    const { montarArvore } = await modulo<Arvore>("arvore.js");
    const lida = montarArvore(nos, { soInterativos: true });
    expect(lida.arvore.split("\n")).toEqual(['- textbox "Nome" [ref=e1]: Maria', '- checkbox "Aceito os termos" [ref=e2] [checked]', '- button "Enviar" [ref=e3] [disabled]', '- link "Outra página" [ref=e4]']);
    expect(lida.refs).toEqual({ e1: { papel: "textbox", nome: "Nome" }, e2: { papel: "checkbox", nome: "Aceito os termos" }, e3: { papel: "button", nome: "Enviar" }, e4: { papel: "link", nome: "Outra página" } });
    expect(lida.backend).toEqual({ e1: 30, e2: 40, e3: 50, e4: 70 });
  });

  it("a leitura completa traz a estrutura (o título com o nível)", async () => {
    const { montarArvore } = await modulo<Arvore>("arvore.js");
    const linhas = montarArvore(nos, { soInterativos: false }).arvore.split("\n");
    expect(linhas[0]).toMatch(/^- heading "Cadastro" \[ref=e1\] \[level=1\]$/u);
    expect(linhas).toHaveLength(5);
  });

  it("o campo de senha nunca mostra o valor", async () => {
    const { montarArvore } = await modulo<Arvore>("arvore.js");
    const senha = [no("1", "RootWebArea", "", { childIds: ["2"] }), no("2", "textbox", "Senha", { value: { value: "••••••" }, properties: [{ name: "protected", value: { value: true } }] })];
    expect(montarArvore(senha, { soInterativos: true }).arvore).toBe('- textbox "Senha" [ref=e1]');
    const soBolinhas = [no("1", "RootWebArea", "", { childIds: ["2"] }), no("2", "textbox", "Senha", { value: { value: "••••••" } })];
    expect(montarArvore(soBolinhas, { soInterativos: true }).arvore).toBe('- textbox "Senha" [ref=e1]');
  });

  it("procurar acha pelo papel e pelo nome, e pelo texto", async () => {
    const { procurarNaArvore } = await modulo<Arvore>("arvore.js");
    expect(procurarNaArvore(nos, { por: "papel", valor: "button", nome: "Enviar" })).toBe(50);
    expect(procurarNaArvore(nos, { por: "texto", valor: "Outra página" })).toBe(70);
    expect(procurarNaArvore(nos, { por: "rotulo", valor: "Nome" })).toBe(30);
    expect(procurarNaArvore(nos, { por: "papel", valor: "button", nome: "Cancelar" })).toBeNull();
  });
});

describe("as teclas", () => {
  it("lê tecla simples, com modificador e atalho de edição", async () => {
    const { lerTecla } = await modulo<Motor>("motor.js");
    expect(lerTecla("Enter")).toMatchObject({ key: "Enter", code: "Enter", modifiers: 0, text: "\r" });
    expect(lerTecla("Shift+Tab")).toMatchObject({ key: "Tab", modifiers: 8 });
    expect(lerTecla("Control+A")).toMatchObject({ key: "A", code: "KeyA", modifiers: 2, commands: ["selectAll"] });
    expect(lerTecla("a")).toMatchObject({ key: "a", code: "KeyA", text: "a" });
    expect(() => lerTecla("Hiper+X")).toThrow(/modificador desconhecido/u);
    expect(() => lerTecla("Entrar")).toThrow(/tecla desconhecida/u);
  });
});

describe("sem o app do nod no computador", () => {
  it("a porta nativa que cai lê o lastError: nada acende em chrome://extensions", async () => {
    const quedas: (() => void)[] = [];
    let lidos = 0;
    const chromeFalso = {
      runtime: {
        connectNative: () => ({ onMessage: { addListener: () => undefined }, onDisconnect: { addListener: (f: () => void) => quedas.push(f) }, postMessage: () => undefined }),
        get lastError() { lidos += 1; return { message: "Specified native messaging host not found." }; },
        onStartup: { addListener: () => undefined },
        onInstalled: { addListener: () => undefined },
      },
    };
    const antes = (globalThis as { chrome?: unknown }).chrome;
    (globalThis as { chrome?: unknown }).chrome = chromeFalso;
    try {
      const { ligarCookies } = await modulo<{ ligarCookies: () => void }>("cookies.js");
      ligarCookies();
      expect(quedas).toHaveLength(1);
      quedas[0]!();
      // O Chrome só reclama do lastError que ninguém leu dentro do callback.
      expect(lidos).toBe(1);
    } finally {
      (globalThis as { chrome?: unknown }).chrome = antes;
    }
  });
});

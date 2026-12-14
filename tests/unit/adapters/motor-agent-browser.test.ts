import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { alvoDoMotor, ARGS_CHROME_DO_BOT, cookieVale, LIMITE_NOME_BYTES, binarioAgentBrowser, CACHES_DO_PERFIL, chaveDoBot, criarMotorAgentBrowser, type ExecutorProcesso, FalhaNavegador, identificacaoComJanela, lerAbas, SESSAO_IDENTIDADE, lerLeitura, lerResposta, nomeDaSessao, sessaoDoAgentBrowser, nomeDeArquivo, pastaDoBot, caminhoDoSocket, dirSocketPadrao, LIMITE_CAMINHO_SOCKET, prepararDirSocket, snapshotCercado, lerIdentidadeSnapshot, ORCAMENTO_SNAPSHOT_MS, PRAZO_PRINT_SNAPSHOT_MS, abaTravou, falhaJanelaAberta, janelaDaFalha } from "../../../src/adapters/navegador/motor-agent-browser.ts";
import { criarMotorRemoto } from "../../../src/adapters/navegador/motor-remoto.ts";

/**
 * O motor do agent-browser com um executor falso: o argv, o env limpo e o parse das saídas medidas em 2026-11-20
 * (agent-browser 0.43.0 em example.com). Nunca sobe Chrome; o teste de fumaça de verdade é navegador-fumaca.test.ts.
 */
const A = "00000000-0000-4000-8000-00000000000a";
const SEGREDO = Buffer.alloc(32, 7);
const vida = { lifecycle: { launched: false, reused: true } };
const ok = (data: Record<string, unknown>) => JSON.stringify({ success: true, data: { ...vida, ...data }, error: null });

let dados: string;
let recebidos: { bin: string; args: readonly string[]; env: Readonly<Record<string, string>>; prazoMs: number }[];
let respostas: ((args: readonly string[]) => { codigo: number | null; saida: string; estourou?: boolean })[];

let identidades: (readonly string[])[] = [];
const UA_SEM_JANELA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/157.0.0.0 Safari/537.36";
const executor: ExecutorProcesso = async (p) => {
  // A sessão à parte que pergunta ao Chrome como ele se apresenta (uma vez por motor) fica fora da fila dos comandos.
  if (p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE))) { identidades.push(p.args); return { codigo: 0, saida: ok(p.args[0] === "eval" ? { result: UA_SEM_JANELA } : {}), erro: "", estourou: false }; }
  recebidos.push(p);
  const r = respostas.shift()?.(p.args) ?? { codigo: 0, saida: ok({}) };
  return { codigo: r.codigo, saida: r.saida, erro: "", estourou: r.estourou === true };
};
/**
 * Espera a condição ou o prazo (o que vier antes). Prova de "não aconteceu": sem a fila a condição chega em poucos ms;
 * com ela o prazo passa e o teste segue. A carga só pode esconder a mutação, nunca derrubar o código certo.
 */
async function chegouOuPrazo(cond: () => boolean, ms = 200): Promise<void> {
  const fim = Date.now() + ms;
  while (!cond() && Date.now() < fim) await new Promise((r) => setTimeout(r, 5));
}
const motor = (dirSocket?: string | null) => criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/agent-browser-falso", executor, chrome: "/chrome", dirSocket: dirSocket === undefined ? null : dirSocket });
const s = { agenteId: A };

beforeEach(async () => {
  dados = await mkdtemp(join(tmpdir(), "nod-navegador-"));
  recebidos = [];
  respostas = [];
  identidades = [];
});
afterEach(async () => { await rm(dados, { recursive: true, force: true }); });

describe("argv e ambiente", () => {
  it("todo comando leva a sessão do bot, --json e --no-webmcp; o env é limpo e traz perfil, chave e ociosidade", async () => {
    const antes = { DATABASE_URL: process.env.DATABASE_URL, NOD_CREDENTIAL_KEY: process.env.NOD_CREDENTIAL_KEY };
    process.env.DATABASE_URL = "postgres://segredo";
    process.env.NOD_CREDENTIAL_KEY = "nao-pode-vazar";
    try {
      respostas.push(() => ({ codigo: 0, saida: ok({ title: "Example Domain", url: "https://example.com/", targetId: "X" }) }));
      expect(await motor().abrir(s, "https://example.com")).toEqual({ url: "https://example.com/", titulo: "Example Domain", targetId: "X" });
    } finally {
      for (const [k, v] of Object.entries(antes)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
    const r = recebidos[0]!;
    expect(r.bin).toBe("/bin/agent-browser-falso");
    expect(r.args).toEqual(["open", "https://example.com", "--session", nomeDaSessao(A), "--json", "--no-webmcp"]);
    expect(r.env).not.toHaveProperty("DATABASE_URL");
    expect(r.env).not.toHaveProperty("NOD_CREDENTIAL_KEY");
    expect(r.env).toMatchObject({
      AGENT_BROWSER_SESSION: nomeDaSessao(A), AGENT_BROWSER_PROFILE: join(dados, pastaDoBot(A), "perfil"), AGENT_BROWSER_ENCRYPTION_KEY: chaveDoBot(SEGREDO, A),
      AGENT_BROWSER_STREAM_MAX_WIDTH: "1440", AGENT_BROWSER_STREAM_MAX_HEIGHT: "2400", AGENT_BROWSER_STREAM_QUALITY: "95", AGENT_BROWSER_SCREENSHOT_QUALITY: "95",
      AGENT_BROWSER_IDLE_TIMEOUT_MS: "600000", AGENT_BROWSER_NO_VERSION_CHECK: "1", AGENT_BROWSER_EXECUTABLE_PATH: "/chrome",
    });
    expect(Object.values(r.env).join("\n")).not.toContain(SEGREDO.toString("hex"));
  });

  // XUM-66: o incógnito é outra sessão do agent-browser, sem o perfil guardado nem a chave dele; nunca o mesmo Chrome.
  it("incógnito: sessão própria (-i), sem AGENT_BROWSER_PROFILE nem chave; o persistente segue com os dois", async () => {
    const m = motor();
    await m.abrir({ agenteId: A, perfil: "incognito" }, "https://example.com");
    await m.abrir(s, "https://example.org");
    const [inc, pers] = recebidos;
    expect(sessaoDoAgentBrowser({ agenteId: A, perfil: "incognito" })).toBe(`${nomeDaSessao(A)}-i`);
    expect(sessaoDoAgentBrowser({ agenteId: A })).toBe(nomeDaSessao(A));
    expect(inc!.args).toEqual(["open", "https://example.com", "--session", `${nomeDaSessao(A)}-i`, "--json", "--no-webmcp"]);
    expect(inc!.env.AGENT_BROWSER_SESSION).toBe(`${nomeDaSessao(A)}-i`);
    expect(inc!.env).not.toHaveProperty("AGENT_BROWSER_PROFILE");
    expect(inc!.env).not.toHaveProperty("AGENT_BROWSER_ENCRYPTION_KEY");
    // Os arquivos que o bot baixa seguem na pasta dele; a contenção de rede vale igual.
    expect(inc!.env.AGENT_BROWSER_DOWNLOAD_PATH).toBe(join(dados, pastaDoBot(A), "arquivos"));
    expect(inc!.env.AGENT_BROWSER_ARGS).toContain("--proxy-server=http://127.0.0.1:");
    expect(pers!.args).toContain(nomeDaSessao(A));
    expect(pers!.env).toMatchObject({ AGENT_BROWSER_SESSION: nomeDaSessao(A), AGENT_BROWSER_PROFILE: join(dados, pastaDoBot(A), "perfil"), AGENT_BROWSER_ENCRYPTION_KEY: chaveDoBot(SEGREDO, A) });
    // O nome do socket do incógnito ainda cabe no sun_path do Mac.
    expect(caminhoDoSocket(dirSocketPadrao("darwin", 501)!, sessaoDoAgentBrowser({ agenteId: A, perfil: "incognito" })).length).toBeLessThanOrEqual(LIMITE_CAMINHO_SOCKET);
  });

  it("incógnito e persistente não se esperam na fila: são sessões diferentes", async () => {
    let soltar!: () => void;
    const preso = new Promise<void>((r) => { soltar = r; });
    const vistos: string[] = [];
    const m = criarMotorAgentBrowser({ dados, segredo: SEGREDO, binario: "/bin/x", dirSocket: null, executor: async (p) => {
      if (p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE))) return { codigo: 0, saida: ok({}), erro: "", estourou: false };
      vistos.push(p.args[p.args.indexOf("--session") + 1]!);
      if (p.args.includes(nomeDaSessao(A))) await preso;
      return { codigo: 0, saida: ok({ url: "https://example.com/", title: "x" }), erro: "", estourou: false };
    } });
    const persistente = m.abrir(s, "https://example.com");
    await chegouOuPrazo(() => vistos.length === 1);
    await m.abrir({ agenteId: A, perfil: "incognito" }, "https://example.org");
    // O abrir incógnito terminou inteiro (com os comandos de espera da página) enquanto o persistente seguia preso.
    expect(vistos[0]).toBe(nomeDaSessao(A));
    expect(vistos.length).toBeGreaterThan(1);
    expect(vistos.slice(1).every((v) => v === `${nomeDaSessao(A)}-i`)).toBe(true);
    soltar();
    await persistente;
  });

  // 2026-11-22 (teste do dono): o IMDb devolvia 403 ao "HeadlessChrome"; o Chrome do bot se apresenta como ele mesmo com janela.
  it("sem a marca de automação e com a identificação que o próprio Chrome dá, sem o Headless (perguntada uma vez, à parte)", async () => {
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/agent-browser-falso", executor });
    await m.abrir(s, "https://example.com");
    await m.abrir(s, "https://example.org");
    expect(identidades.map((a) => a[0])).toEqual(["eval", "close"]);
    const comJanela = UA_SEM_JANELA.replace("HeadlessChrome/", "Chrome/");
    for (const r of recebidos) {
      expect(r.env).toMatchObject({ AGENT_BROWSER_USER_AGENT: comJanela });
      expect(r.env.AGENT_BROWSER_ARGS!.startsWith(`${ARGS_CHROME_DO_BOT.join(",")},--proxy-server=http://127.0.0.1:`)).toBe(true);
      expect(r.env.AGENT_BROWSER_ARGS).toContain(",--proxy-bypass-list=<-loopback>,");
    }
    expect(identificacaoComJanela(UA_SEM_JANELA)).toBe(comJanela);
    // Já com janela (ou não é Chrome): nada a trocar.
    expect(identificacaoComJanela(comJanela)).toBeNull();
    expect(identificacaoComJanela("curl/8.4.0")).toBeNull();
  });

  it("se a pergunta falha, segue com a identificação do agent-browser e só tira a marca de automação", async () => {
    const falha: ExecutorProcesso = async (p) => (p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE)) ? { codigo: 1, saida: "", erro: "x", estourou: false } : executor(p));
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/agent-browser-falso", executor: falha });
    await m.abrir(s, "https://example.com");
    expect(recebidos.at(-1)!.env).not.toHaveProperty("AGENT_BROWSER_USER_AGENT");
    expect(recebidos.at(-1)!.env.AGENT_BROWSER_ARGS!.startsWith(`${ARGS_CHROME_DO_BOT.join(",")},--proxy-server=http://127.0.0.1:`)).toBe(true);
    expect(ARGS_CHROME_DO_BOT[0]).toBe("--disable-blink-features=AutomationControlled");
  });


  it("a sessão só tem [A-Za-z0-9_-] e a chave é por bot, hex de 64, estável", () => {
    expect(nomeDaSessao("ab/../c d;rm")).toMatch(/^nod-[0-9a-f]{12}$/);
    expect(nomeDaSessao("ab/../c d;rm")).toBe(nomeDaSessao("abcdrm"));
    expect(nomeDaSessao(A)).toBe(nomeDaSessao(A));
    expect(nomeDaSessao(A)).not.toBe(nomeDaSessao("00000000-0000-4000-8000-00000000000b"));
    expect(() => nomeDaSessao("../")).toThrow(FalhaNavegador);
    expect(() => pastaDoBot("../")).toThrow(FalhaNavegador);
    expect(chaveDoBot(SEGREDO, A)).toMatch(/^[0-9a-f]{64}$/);
    expect(chaveDoBot(SEGREDO, A)).toBe(chaveDoBot(SEGREDO, A));
    expect(chaveDoBot(SEGREDO, A)).not.toBe(chaveDoBot(SEGREDO, "outro"));
    expect(chaveDoBot(Buffer.alloc(32, 8), A)).not.toBe(chaveDoBot(SEGREDO, A));
  });

  it("refs viram @eN; seletor passa como veio; nome de arquivo perde o caminho", () => {
    expect(alvoDoMotor("e3")).toBe("@e3");
    expect(alvoDoMotor("@e3")).toBe("@e3");
    expect(alvoDoMotor("button.pagar")).toBe("button.pagar");
    expect(nomeDeArquivo("../../etc/passwd")).toBe("passwd");
    expect(nomeDeArquivo(".bashrc")).toBe("bashrc");
  });

  it("QA-215: nome longo é cortado em bytes e mantém a extensão", () => {
    // navegador_pdf aceita nome de até 200 caracteres e acrescenta ".pdf": o corte não pode comer a extensão.
    const pdf = nomeDeArquivo(`${"Relatório de Faturamento ".repeat(8)}.pdf`);
    expect(pdf.endsWith(".pdf")).toBe(true);
    expect(Buffer.byteLength(pdf)).toBeLessThanOrEqual(LIMITE_NOME_BYTES);
    // 150 "ç" = 300 bytes: passa do teto de 255 bytes por nome do ext4/APFS (ENAMETOOLONG).
    const csv = nomeDeArquivo(`${"ç".repeat(150)}.csv`);
    expect(csv.endsWith(".csv")).toBe(true);
    expect(Buffer.byteLength(csv)).toBeLessThanOrEqual(LIMITE_NOME_BYTES);
    expect(csv).not.toContain("�");
    // Ponto longe do fim não é extensão; nome curto passa intacto.
    expect(Buffer.byteLength(nomeDeArquivo(`a.${"b".repeat(300)}`))).toBeLessThanOrEqual(LIMITE_NOME_BYTES);
    expect(nomeDeArquivo("nota fiscal 123.xml")).toBe("nota fiscal 123.xml");
  });

  it("QA-216: baixar/pdf com nome repetido não apaga o anterior; sem extensão, ela sai do conteúdo", async () => {
    // O executor falso faz o que o agent-browser faz: grava o conteúdo no caminho pedido (sem devolver o nome sugerido).
    const conteudos = [Buffer.from("%PDF-1.4 outubro"), Buffer.from("%PDF-1.4 novembro"), Buffer.from("%PDF-1.4 sem nome"), Buffer.from("texto puro")];
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/x", executor: async (p) => {
      if (p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE))) return { codigo: 0, saida: ok({}), erro: "", estourou: false };
      const caminho = p.args[0] === "download" ? p.args[2]! : p.args[1]!;
      if (p.args[0] === "download" || p.args[0] === "pdf") await writeFile(caminho, conteudos.shift() ?? Buffer.from("%PDF-1.4 pagina"));
      return { codigo: 0, saida: ok({ path: caminho }), erro: "", estourou: false };
    } });
    const pasta = join(dados, pastaDoBot(A), "arquivos");
    // XUM-58: cada download vira um recurso com id próprio; o mesmo nome não apaga o anterior (são dois ids).
    const a = await m.baixar(s, "e1", "fatura.pdf");
    const b = await m.baixar(s, "e2", "fatura.pdf");
    expect([a.nome, b.nome]).toEqual(["fatura.pdf", "fatura.pdf"]);
    expect(a.recurso!.id).not.toBe(b.recurso!.id);
    expect(await readFile(join(dados, pastaDoBot(A), "recursos", a.recurso!.id), "utf8")).toBe("%PDF-1.4 outubro");
    expect(await readFile(join(dados, pastaDoBot(A), "recursos", b.recurso!.id), "utf8")).toBe("%PDF-1.4 novembro");
    // Sem nome o nod manda "download-<ms>": a extensão vem da assinatura do PDF.
    expect((await m.baixar(s, "e3", "download-1795584067399")).nome).toBe("download-1795584067399.pdf");
    // Conteúdo sem assinatura conhecida fica com o nome que veio.
    expect((await m.baixar(s, "e4", "notas")).nome).toBe("notas");
    expect((await m.pdf(s, "fatura")).nome).toBe("fatura.pdf");
    // A pasta de downloads não guarda mais nada: o arquivo só se alcança pelo id.
    expect(await readdir(pasta)).toEqual([]);
  });

  it("QA-216: download que falha não deixa o arquivo reservado na pasta", async () => {
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/x", executor: async (p) => (p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE)) ? { codigo: 0, saida: ok({}), erro: "", estourou: false } : { codigo: 1, saida: JSON.stringify({ success: false, data: null, error: "Element not found" }), erro: "", estourou: false }) });
    await expect(m.baixar(s, "e9", "fatura.pdf")).rejects.toBeInstanceOf(FalhaNavegador);
    expect(await readdir(join(dados, pastaDoBot(A), "arquivos"))).toEqual([]);
  });

  it("o binário do pacote npm desta plataforma existe", () => {
    const bin = binarioAgentBrowser();
    expect(bin).not.toBeNull();
    expect(existsSync(bin!)).toBe(true);
    expect(binarioAgentBrowser("plan9-mips")).toBeNull();
  });
});

describe("upload seguro da pasta do bot (NOD-524)", () => {
  it("aceita arquivo regular do próprio bot e envia uma cópia privada com o nome original (XUM-58)", async () => {
    const raizBots = join(dados, "bots");
    const arquivo = join(raizBots, "Linkedinho", "video-matchmaker", "final", "matchmaker-leapy.mp4");
    await mkdir(dirname(arquivo), { recursive: true });
    await writeFile(arquivo, "video");
    const m = criarMotorAgentBrowser({ quietude: false, dados, raizBots, segredo: SEGREDO, binario: "/bin/agent-browser-falso", executor, dirSocket: null });
    const r = await m.enviarArquivo({ agenteId: A, pastaDoBot: "Linkedinho/video-matchmaker" }, "input[type=file]", [arquivo]);
    const upload = recebidos.find((x) => x.args[0] === "upload")!;
    expect(upload.args[1]).toBe("input[type=file]");
    const copia = String(upload.args[2]);
    expect(copia.startsWith(join(dados, pastaDoBot(A), "envios"))).toBe(true);
    expect(copia.endsWith("/matchmaker-leapy.mp4")).toBe(true);
    // O Chrome lê o arquivo quando o site envia o formulário: a cópia fica (até STAGING_TTL_MS ou fechar).
    expect(await readFile(copia, "utf8")).toBe("video");
    expect((await stat(copia)).mode & 0o777).toBe(0o600);
    expect((await stat(dirname(copia))).mode & 0o777).toBe(0o700);
    expect(r).toEqual([{ nome: "matchmaker-leapy.mp4", bytes: 5, sha256: createHash("sha256").update("video").digest("hex") }]);
  });

  it.each([
    ["fora", (raiz: string, fora: string) => fora],
    ["traversal", (raiz: string) => `${join(raiz, "Linkedinho")}/../fora.mp4`],
    ["symlink", (raiz: string) => join(raiz, "Linkedinho", "atalho.mp4")],
  ])("recusa %s e diz a pasta relativa, nunca o caminho do host (XUM-58)", async (_caso, caminho) => {
    const raizBots = join(dados, "bots");
    const raiz = join(raizBots, "Linkedinho");
    const fora = join(dados, "fora.mp4");
    await mkdir(raiz, { recursive: true });
    await writeFile(fora, "video");
    if (_caso === "symlink") await symlink(fora, join(raiz, "atalho.mp4"));
    const m = criarMotorAgentBrowser({ quietude: false, dados, raizBots, segredo: SEGREDO, binario: "/bin/agent-browser-falso", executor, dirSocket: null });
    const erro = await m.enviarArquivo({ agenteId: A, pastaDoBot: "Linkedinho/video-matchmaker" }, "input", [caminho(raizBots, fora)]).catch((e: unknown) => e);
    expect(erro).toMatchObject({ motivo: "recusado", detalhe: expect.stringContaining("Linkedinho/") });
    expect(String((erro as FalhaNavegador).detalhe)).not.toContain(dados);
    expect(recebidos.some((x) => x.args[0] === "upload")).toBe(false);
  });
});

describe("o disco do perfil (cenários 22/11, ponto 09)", () => {
  it("limpar tira os caches e mantém cookies, logins e dados dos sites; apagar tira a pasta do bot", async () => {
    const m = motor();
    const perfil = join(dados, pastaDoBot(A), "perfil");
    const { mkdir } = await import("node:fs/promises");
    for (const c of CACHES_DO_PERFIL) { await mkdir(join(perfil, c), { recursive: true }); await writeFile(join(perfil, c, "x"), "0".repeat(1000)); }
    await mkdir(join(perfil, "Default", "IndexedDB"), { recursive: true });
    await writeFile(join(perfil, "Default", "Cookies"), "c".repeat(100));
    await writeFile(join(perfil, "Default", "IndexedDB", "site"), "i".repeat(50));
    expect(await m.espaco!(s)).toBe(CACHES_DO_PERFIL.length * 1000 + 150);
    expect(await m.limparCache!(s)).toBe(150);
    expect(existsSync(join(perfil, "Default", "Cookies"))).toBe(true);
    expect(existsSync(join(perfil, "Default", "Cache"))).toBe(false);
    await m.apagarPerfil!(s);
    expect(existsSync(join(dados, pastaDoBot(A)))).toBe(false);
  });
});

describe("parse das saídas (medidas em 2026-11-20)", () => {
  it("snapshot -i: árvore e refs", () => {
    const l = lerLeitura({ origin: "https://example.com/", refs: { e1: { name: "Learn more", role: "link" }, x: { name: "?", role: "?" } }, snapshot: '- link "Learn more" [ref=e1]' });
    expect(l).toEqual({ url: "https://example.com/", arvore: '- link "Learn more" [ref=e1]', refs: { e1: { papel: "link", nome: "Learn more" } } });
  });

  it("tab: as abas com id, título, url e a ativa", () => {
    expect(lerAbas({ tabs: [{ active: false, tabId: "t1", title: "Example Domain", type: "page", url: "https://example.com/" }, { active: true, tabId: "t2", title: "example.org", type: "page", url: "https://example.org/" }, { tabId: "w", type: "service_worker" }] }))
      .toEqual([{ id: "t1", titulo: "Example Domain", url: "https://example.com/", ativa: false }, { id: "t2", titulo: "example.org", url: "https://example.org/", ativa: true }]);
  });

  it("falhas tipadas: ref inexistente, tempo esgotado, saída sem JSON", () => {
    expect(() => lerResposta(JSON.stringify({ success: false, data: null, error: "Unknown ref: e99" }), 1)).toThrow(expect.objectContaining({ motivo: "alvo_invalido", detalhe: "Unknown ref: e99" }));
    expect(() => lerResposta(JSON.stringify({ success: false, data: null, error: "Wait timed out after 25000ms" }), 1)).toThrow(expect.objectContaining({ motivo: "tempo_esgotado" }));
    expect(() => lerResposta("[agent-browser] launched browser\n✓ Example", 0)).toThrow(expect.objectContaining({ motivo: "acao_falhou" }));
    expect(lerResposta(`[agent-browser] launched browser\n${ok({ url: "https://a/" })}`, 0)).toMatchObject({ url: "https://a/" });
  });

  it("ler monta o snapshot com -i e -s; clicar manda a ref; o prazo estourado é tempo esgotado", async () => {
    const m = motor();
    respostas.push(() => ({ codigo: 0, saida: ok({ origin: "https://example.com/", refs: { e1: { name: "Learn more", role: "link" } }, snapshot: '- link "Learn more" [ref=e1]' }) }));
    expect((await m.ler(s, { dentro: "main" })).refs).toEqual({ e1: { papel: "link", nome: "Learn more" } });
    expect(recebidos[0]!.args.slice(0, 4)).toEqual(["snapshot", "-i", "-s", "main"]);
    await m.clicar(s, "e1");
    expect(recebidos[1]!.args.slice(0, 2)).toEqual(["click", "@e1"]);
    // XUM-69: a operação depois de uma ação pergunta antes se há janela do site aberta; sem janela, segue.
    respostas.push(() => ({ codigo: 0, saida: ok({ hasDialog: false }) }));
    respostas.push(() => ({ codigo: null, saida: "", estourou: true }));
    await expect(m.esperar(s, { texto: "Pronto" })).rejects.toMatchObject({ motivo: "tempo_esgotado" });
    expect(recebidos[2]!.args.slice(0, 2)).toEqual(["dialog", "status"]);
    expect(recebidos[3]!.args.slice(0, 3)).toEqual(["wait", "--text", "Pronto"]);
    expect(recebidos[3]!.prazoMs).toBeLessThanOrEqual(15_000);
  });

  it("serializa comandos da mesma sessão e timeout de ação não autoriza repetição", async () => {
    const iniciados: string[] = [];
    let liberarPrimeiro!: () => void;
    const primeiro = new Promise<void>((resolve) => { liberarPrimeiro = resolve; });
    let iniciouPrimeiro!: () => void;
    const primeiroIniciado = new Promise<void>((resolve) => { iniciouPrimeiro = resolve; });
    let numero = 0;
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/x", dirSocket: null, executor: async (p) => {
      if (p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE))) return { codigo: 0, saida: ok({}), erro: "", estourou: false };
      // XUM-69: a pergunta de janela aberta entre as operações não é um dos cliques contados aqui.
      if (p.args[0] === "dialog") return { codigo: 0, saida: ok({ hasDialog: false }), erro: "", estourou: false };
      iniciados.push(p.args[0]!);
      numero++;
      if (numero === 1) { iniciouPrimeiro(); await primeiro; }
      return numero === 2
        ? { codigo: null, saida: "", erro: "", estourou: true }
        : { codigo: 0, saida: ok({}), erro: "", estourou: false };
    } });
    const um = m.clicar(s, "e1");
    await primeiroIniciado;
    const dois = m.clicar(s, "e2");
    // Sem a fila o segundo clique chega ao executor logo depois do mkdir; com ela, só depois de o primeiro terminar.
    await chegouOuPrazo(() => iniciados.length > 1);
    expect(iniciados).toEqual(["click"]);
    liberarPrimeiro();
    await um;
    await expect(dois).rejects.toMatchObject({ motivo: "efeito_desconhecido", detalhe: expect.stringContaining("não repita") });
    expect(iniciados).toEqual(["click", "click"]);
  });

  it("cancela forte no prazo remoto e não inicia uma ação que venceu enquanto esperava a aba", async () => {
    const prazos: number[] = [];
    let agora = 1_000;
    let liberarPrimeiro!: () => void;
    const primeiro = new Promise<void>((resolve) => { liberarPrimeiro = resolve; });
    let iniciouPrimeiro!: () => void;
    const primeiroIniciado = new Promise<void>((resolve) => { iniciouPrimeiro = resolve; });
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/x", dirSocket: null, agora: () => agora, executor: async (p) => {
      if (p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE))) return { codigo: 0, saida: ok({}), erro: "", estourou: false };
      prazos.push(p.prazoMs);
      iniciouPrimeiro();
      await primeiro;
      return { codigo: 0, saida: ok({}), erro: "", estourou: false };
    } });
    const prazoEm = agora + 100;
    const um = m.clicar({ ...s, prazoEm }, "e1");
    await primeiroIniciado;
    const dois = m.clicar({ ...s, prazoEm }, "e2");
    agora = prazoEm + 1;
    liberarPrimeiro();
    await um;
    await expect(dois).rejects.toMatchObject({ motivo: "tempo_esgotado", detalhe: expect.stringContaining("nada foi executado") });
    expect(prazos).toHaveLength(1);
    expect(prazos[0]).toBeGreaterThan(0);
    expect(prazos[0]).toBeLessThanOrEqual(100);
  });

  // QA XUM-70 (mutante): o motor do servidor é quem liga o observador da fila; sem ele, a espera de uma operação atrás da
  // outra nunca chegava à telemetria (o app real mostra os eventos `fila`).
  it("QA: com aoFila, cada operação conta a espera na fila da sessão com o id do bot e quantas estavam na frente", async () => {
    const vistas: [string, number][] = [];
    let soltar!: () => void;
    const segura = new Promise<void>((r) => { soltar = r; });
    const m = criarMotorAgentBrowser({ dados, segredo: SEGREDO, binario: "/bin/x", dirSocket: null, aoFila: (rotulo, _ms, aFrente) => { vistas.push([rotulo, aFrente]); },
      executor: async (p) => {
        if (!p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE)) && p.args[0] === "click") await segura;
        return { codigo: 0, saida: ok({}), erro: "", estourou: false };
      },
    });
    const primeiro = m.clicar(s, "e1");
    const segundo = m.clicar(s, "e2");
    await chegouOuPrazo(() => vistas.length >= 1);
    soltar();
    await Promise.allSettled([primeiro, segundo]);
    expect(vistas).toEqual([[A, 0], [A, 1]]);
  });

  it("a fila é por operação inteira: um clique não entra entre o foco e o insertText do cofre; outra sessão não espera", async () => {
    const B = "00000000-0000-4000-8000-00000000000b";
    const eventos: string[] = [];
    let soltarFoco!: () => void;
    const foco = new Promise<void>((r) => { soltarFoco = r; });
    let focou!: () => void;
    const focando = new Promise<void>((r) => { focou = r; });
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/x", dirSocket: null,
      executor: async (p) => {
        if (p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE))) return { codigo: 0, saida: ok({}), erro: "", estourou: false };
        if (p.args.includes(nomeDaSessao(A))) eventos.push(p.args.slice(0, 2).join(" "));
        return { codigo: 0, saida: ok(p.args[0] === "stream" ? { enabled: true, port: 9 } : {}), erro: "", estourou: false };
      },
      relay: async (_porta, c) => { eventos.push(`relay ${String(c.action)}`); if (c.action === "focus") { focou(); await foco; } return true; },
    });
    const senha = m.inserirTexto(s, "@e1", "segredo");
    await focando;
    const clique = m.clicar(s, "e2");
    await m.clicar({ agenteId: B }, "e3");
    await chegouOuPrazo(() => eventos.includes("click @e2"));
    expect(eventos).not.toContain("click @e2");
    soltarFoco();
    await Promise.all([senha, clique]);
    expect(eventos).toEqual(["stream status", "relay focus", "relay keyboard", "click @e2"]);
  });

  /** Um motor cujo executor segura o primeiro comando de `A` que `segura` aceitar, até `soltar()`. */
  function motorQueSegura(segura: (args: readonly string[]) => boolean) {
    const eventos: string[] = [];
    let soltar!: () => void;
    const solto = new Promise<void>((r) => { soltar = r; });
    let comecou!: () => void;
    const comecando = new Promise<void>((r) => { comecou = r; });
    let segurou = false;
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/x", dirSocket: null, executor: async (p) => {
      if (p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE))) return { codigo: 0, saida: ok({}), erro: "", estourou: false };
      const daSessao = p.args.includes(nomeDaSessao(A)) ? "A" : "B";
      const sem = p.args.slice(0, p.args.indexOf("--session"));
      eventos.push(`${daSessao}: ${sem.join(" ")}`);
      if (daSessao === "A" && !segurou && segura(sem)) { segurou = true; comecou(); await solto; }
      const tabs = { tabs: [{ tabId: "t1", title: "A", url: "https://a.com/", active: false }, { tabId: "t2", title: "B", url: "https://b.com/", active: true }] };
      return { codigo: 0, saida: ok(sem[0] === "tab" && sem.length === 1 ? tabs : {}), erro: "", estourou: false };
    } });
    return { m, eventos, soltar, comecando };
  }

  it("abaNova concorrente com um clique: o clique não entra entre o `tab new` e a nova seleção da aba ativa", async () => {
    const { m, eventos, soltar, comecando } = motorQueSegura((a) => a[0] === "tab" && a[1] === "new");
    const aba = m.abaNova(s, "https://b.com/");
    await comecando;
    const clique = m.clicar(s, "e2");
    await chegouOuPrazo(() => eventos.includes("A: click @e2"));
    soltar();
    await Promise.all([aba, clique]);
    expect(eventos).toEqual(["A: tab new https://b.com/", "A: tab", "A: tab t2", "A: click @e2"]);
  });

  it("o clique por coordenada (move + down + up) não é intercalado por outro clique da mesma sessão", async () => {
    const { m, eventos, soltar, comecando } = motorQueSegura((a) => a[0] === "mouse" && a[1] === "move");
    const mouse = m.mouse(s, { acao: "clicar", x: 10, y: 20 });
    await comecando;
    const clique = m.clicar(s, "e2");
    await chegouOuPrazo(() => eventos.includes("A: click @e2"));
    soltar();
    await Promise.all([mouse, clique]);
    // XUM-69: a pergunta de janela aberta vem entre as operações, nunca no meio dos passos de uma.
    expect(eventos).toEqual(["A: mouse move 10 20", "A: mouse down left", "A: mouse up left", "A: dialog status", "A: click @e2"]);
  });

  it("outro bot não espera um comando em voo do primeiro: bots diferentes rodam em paralelo", async () => {
    const B = "00000000-0000-4000-8000-00000000000b";
    const { m, eventos, soltar, comecando } = motorQueSegura((a) => a[0] === "click");
    const deA = m.clicar(s, "e1");
    await comecando;
    let terminouB = false;
    const deB = m.clicar({ agenteId: B }, "e9").then(() => { terminouB = true; });
    await chegouOuPrazo(() => terminouB, 1_000);
    expect(terminouB).toBe(true);
    expect(eventos).toEqual(["A: click @e1", "B: click @e9"]);
    soltar();
    await Promise.all([deA, deB]);
  });

  it("timeout de navegar, preencher, procurar, enviar arquivo e avaliar é efeito desconhecido; o de leitura (até por eval) segue tempo esgotado", async () => {
    const m = motor();
    // XUM-69 (revisão): depois de um prazo estourado, a operação seguinte pergunta antes se há janela do site aberta.
    let primeiro = true;
    const estoura = () => {
      if (!primeiro) respostas.push(() => ({ codigo: 0, saida: ok({ hasDialog: false }) }));
      primeiro = false;
      respostas.push(() => ({ codigo: null, saida: "", estourou: true }));
    };
    const acoes: [string, () => Promise<unknown>][] = [
      ["abrir", () => m.abrir(s, "https://example.com")],
      ["preencher", () => m.preencher(s, "e1", "x")],
      ["procurar", () => m.procurar(s, { por: "texto", valor: "Comprar", acao: "clicar" })],
      ["avaliar", () => m.avaliar(s, "document.forms[0].submit()")],
      ["rolar", () => m.rolar(s, { direcao: "baixo" })],
      ["tamanho", () => m.tamanho(s, 800, 600)],
    ];
    for (const [nome, chamar] of acoes) {
      estoura();
      await expect(chamar(), nome).rejects.toMatchObject({ motivo: "efeito_desconhecido", detalhe: expect.stringContaining("não repita") });
    }
    const leituras: [string, () => Promise<unknown>][] = [
      ["ler", () => m.ler(s)],
      ["texto", () => m.texto(s)],
      ["url", () => m.url(s)],
      ["abas", () => m.abas(s)],
      ["focado", () => m.focado(s)],
      ["descreverElemento", () => m.descreverElemento(s, { x: 1, y: 2 })],
      ["camposDeLogin", () => m.camposDeLogin(s)],
    ];
    for (const [nome, chamar] of leituras) {
      estoura();
      await expect(chamar(), nome).rejects.toMatchObject({ motivo: "tempo_esgotado" });
    }
  });

  it("o timeout que o próprio daemon relata vira efeito desconhecido numa ação e segue tempo esgotado numa leitura", async () => {
    const m = motor();
    const timeout = () => respostas.push(() => ({ codigo: 1, saida: JSON.stringify({ success: false, data: null, error: "Timeout 25000ms exceeded" }) }));
    timeout();
    await expect(m.clicar(s, "e1")).rejects.toMatchObject({ motivo: "efeito_desconhecido" });
    // XUM-69 (revisão): o clique que estourou pode ter aberto uma janela; a operação seguinte pergunta antes.
    respostas.push(() => ({ codigo: 0, saida: ok({ hasDialog: false }) }));
    timeout();
    await expect(m.ler(s)).rejects.toMatchObject({ motivo: "tempo_esgotado" });
  });

  it("o prazo que acaba no meio de uma operação, depois de um passo com efeito, é efeito desconhecido (o mouse ficou apertado)", async () => {
    let agora = 1_000;
    const prazoEm = agora + 1_000;
    const feitos: string[] = [];
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/x", dirSocket: null, agora: () => agora, executor: async (p) => {
      if (p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE))) return { codigo: 0, saida: ok({}), erro: "", estourou: false };
      feitos.push(p.args.slice(0, 2).join(" "));
      if (p.args[1] === "down") agora = prazoEm;
      return { codigo: 0, saida: ok({}), erro: "", estourou: false };
    } });
    await expect(m.mouse({ ...s, prazoEm }, { acao: "clicar", x: 1, y: 1 })).rejects.toMatchObject({ motivo: "efeito_desconhecido" });
    expect(feitos).toEqual(["mouse move", "mouse down"]);
  });

  it("na máquina, o download que gasta o prazo inteiro ainda fecha o Chrome do bot: a limpeza não obedece ao prazo da ação (QA-207)", async () => {
    let agora = 1_000;
    const prazoEm = agora + 60_000;
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/x", dirSocket: null, agora: () => agora, executor: async (p) => {
      if (p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE))) return { codigo: 0, saida: ok({}), erro: "", estourou: false };
      recebidos.push(p);
      if (p.args[0] === "download") { agora = prazoEm; return { codigo: null, saida: "", erro: "", estourou: true }; }
      return { codigo: 0, saida: ok({}), erro: "", estourou: false };
    } });
    await expect(m.baixar({ ...s, prazoEm }, "e3", "grande.bin")).rejects.toMatchObject({ motivo: "tempo_esgotado", detalhe: expect.stringContaining("cancelado") });
    expect(recebidos.map((r) => r.args[0])).toEqual(["download", "close"]);
  });

  it("na máquina, o stream ligado para o relay volta a desligar mesmo se o prazo da ação acabou no meio (QA-209)", async () => {
    let agora = 1_000;
    const prazoEm = agora + 30_000;
    let ligado = false;
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/x", dirSocket: null, agora: () => agora,
      executor: async (p) => {
        if (p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE))) return { codigo: 0, saida: ok({}), erro: "", estourou: false };
        recebidos.push(p);
        if (p.args[0] === "stream" && p.args[1] === "enable") ligado = true;
        if (p.args[0] === "stream" && p.args[1] === "disable") ligado = false;
        return { codigo: 0, saida: ok(p.args[0] === "stream" ? { enabled: ligado, ...(ligado ? { port: 9 } : {}) } : {}), erro: "", estourou: false };
      },
      relay: async () => { agora = prazoEm + 1; return true; },
    });
    await m.inserirTexto({ ...s, prazoEm }, "@e1", "segredo");
    expect(ligado).toBe(false);
    expect(recebidos.at(-1)!.args.slice(0, 2)).toEqual(["stream", "disable"]);
  });

  it("baixar que estoura o prazo fecha o Chrome do bot e apaga o download pela metade (QA-207: seguia enchendo o disco)", async () => {
    const m = motor();
    // O agent-browser morre no prazo, mas o Chrome do bot já gravava o .crdownload e seguiria baixando.
    respostas.push(() => ({ codigo: null, saida: "", estourou: true }));
    const baixando = m.baixar(s, "e3", "grande.bin");
    await expect(baixando).rejects.toMatchObject({ motivo: "tempo_esgotado", detalhe: expect.stringContaining("cancelado") });
    expect(recebidos.map((r) => r.args[0])).toEqual(["download", "get", "close"]);
    expect(recebidos[0]!.args[0]).toBe("download");
    const arquivos = dirname(String(recebidos[0]!.args[2]));
    // O arquivo pela metade que existia antes do close sai; um arquivo pronto de antes fica.
    await mkdir(arquivos, { recursive: true });
    await writeFile(join(arquivos, "pronto.pdf"), "x");
    await writeFile(join(arquivos, "a1b2.crdownload"), "metade");
    respostas.push(() => ({ codigo: null, saida: "", estourou: true }));
    await expect(m.baixar(s, "e3", "grande.bin")).rejects.toMatchObject({ motivo: "tempo_esgotado" });
    expect(await readdir(arquivos)).toEqual(["pronto.pdf"]);
    // Outra falha do download não fecha o navegador.
    respostas.push(() => ({ codigo: 1, saida: JSON.stringify({ success: false, data: null, error: "Element not found" }) }));
    const antes = recebidos.length;
    await expect(m.baixar(s, "e9", "x.bin")).rejects.toBeInstanceOf(FalhaNavegador);
    expect(recebidos.slice(antes).map((r) => r.args[0])).toEqual(["download"]);
  });

  it("print lê o JPEG que o agent-browser gravou e apaga o arquivo", async () => {
    // O executor falso faz o que o agent-browser faz: grava o arquivo no caminho pedido e devolve `data.path`.
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/x", executor: async (p) => { if (p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE))) return { codigo: 0, saida: ok({}), erro: "", estourou: false }; recebidos.push(p); await writeFile(p.args[1]!, Buffer.from([0xff, 0xd8, 0xff])); return { codigo: 0, saida: ok({ path: p.args[1] }), erro: "", estourou: false }; } });
    expect(await m.print(s)).toEqual({ jpeg: Buffer.from([0xff, 0xd8, 0xff]).toString("base64") });
    expect(recebidos.at(-1)!.args[0]).toBe("screenshot");
    expect(await readdir(join(dados, pastaDoBot(A), "prints"))).toEqual([]);
  });

  it("snapshot cerca árvore e imagem pela mesma navegação, repete se ela mudar e incrementa a geração", async () => {
    let identidades = 0;
    let arvores = 0;
    let prints = 0;
    let dialogos = 0;
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/x", executor: async (p) => {
      if (p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE))) return { codigo: 0, saida: ok({}), erro: "", estourou: false };
      recebidos.push(p);
      if (p.args[0] === "eval") {
        identidades++;
        const pagina = identidades === 1 ? "a" : identidades <= 4 ? "b" : "c";
        return { codigo: 0, saida: ok({ result: { url: `https://${pagina}.example/`, documento: pagina, viewport: { w: pagina === "c" ? 900 : 800, h: 600 } } }), erro: "", estourou: false };
      }
      if (p.args[0] === "snapshot") {
        arvores++;
        return { codigo: 0, saida: ok({ origin: `https://${["a", "b", "c"][arvores - 1]}.example/`, snapshot: `- button ${arvores} [ref=e1]`, refs: { e1: { role: "button", name: String(arvores) } } }), erro: "", estourou: false };
      }
      if (p.args[0] === "dialog") {
        dialogos++;
        return { codigo: 0, saida: ok({ hasDialog: false, n: dialogos }), erro: "", estourou: false };
      }
      if (p.args[0] === "screenshot") {
        prints++;
        await writeFile(p.args[1]!, Buffer.from([0xff, 0xd8, 0xff, prints]));
        return { codigo: 0, saida: ok({ path: p.args[1] }), erro: "", estourou: false };
      }
      return { codigo: 0, saida: ok({}), erro: "", estourou: false };
    } });

    const b = await m.snapshot(s);
    expect(b).toMatchObject({ url: "https://b.example/", arvore: "- button 2 [ref=e1]", navigationGeneration: 1, viewport: { w: 800, h: 600 }, dialogos: [] });
    expect(b.snapshotId).toMatch(/^[0-9a-f-]{36}$/);
    expect(b.jpeg).toBe(Buffer.from([0xff, 0xd8, 0xff, 2]).toString("base64"));
    const c = await m.snapshot(s);
    expect(c).toMatchObject({ url: "https://c.example/", arvore: "- button 3 [ref=e1]", navigationGeneration: 2, viewport: { w: 900, h: 600 }, dialogos: [] });
    expect(c.snapshotId).not.toBe(b.snapshotId);
    expect(recebidos.map((r) => r.args[0])).toEqual(["dialog", "eval", "snapshot", "screenshot", "eval", "dialog", "eval", "snapshot", "screenshot", "eval", "dialog", "eval", "snapshot", "screenshot", "eval"]);
    expect(recebidos.filter((r) => r.args[0] === "screenshot").map((r) => r.prazoMs)).toEqual([PRAZO_PRINT_SNAPSHOT_MS, PRAZO_PRINT_SNAPSHOT_MS, PRAZO_PRINT_SNAPSHOT_MS]);
  });

  /** Um Chrome falso para o snapshot: `pagina()` diz em que documento ele está agora; `falhar` derruba um comando. */
  function motorDoSnapshot(pagina: () => string, falhar: (cmd: string) => string | null = () => null) {
    return criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/x", executor: async (p) => {
      if (p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE))) return { codigo: 0, saida: ok({}), erro: "", estourou: false };
      recebidos.push(p);
      const cmd = p.args[0]!;
      const erro = falhar(cmd);
      if (erro) return { codigo: 1, saida: JSON.stringify({ success: false, data: null, error: erro }), erro: "", estourou: false };
      const pg = pagina();
      if (cmd === "eval") return { codigo: 0, saida: ok({ result: { url: `https://${pg}.example/`, documento: pg, viewport: { w: 800, h: 600 } } }), erro: "", estourou: false };
      if (cmd === "snapshot") return { codigo: 0, saida: ok({ origin: `https://${pg}.example/`, snapshot: `- button ${pg} [ref=e1]`, refs: { e1: { role: "button", name: pg } } }), erro: "", estourou: false };
      if (cmd === "screenshot") { await writeFile(p.args[1]!, Buffer.from([0xff, 0xd8, 0xff])); return { codigo: 0, saida: ok({ path: p.args[1] }), erro: "", estourou: false }; }
      return { codigo: 0, saida: ok({}), erro: "", estourou: false };
    } });
  }

  it("snapshot: a navegação que derruba um comando no meio da captura repete, em vez de falhar a leitura", async () => {
    let pagina = "a";
    let prints = 0;
    const m = motorDoSnapshot(() => pagina, (cmd) => {
      if (cmd !== "screenshot" || prints++ > 0) return null;
      pagina = "b";
      return "Execution context was destroyed, most likely because of a navigation";
    });
    const r = await m.snapshot(s);
    expect(r).toMatchObject({ url: "https://b.example/", arvore: "- button b [ref=e1]", navigationGeneration: 1 });
    expect(recebidos.map((x) => x.args[0])).toEqual(["dialog", "eval", "snapshot", "screenshot", "eval", "dialog", "eval", "snapshot", "screenshot", "eval"]);
  });

  it("snapshot: o erro com a página parada sobe na hora (sem repetir), e a página que não assenta falha clara na 3ª tentativa", async () => {
    const parada = motorDoSnapshot(() => "a", (cmd) => (cmd === "snapshot" ? "Unsupported selector: ##" : null));
    await expect(parada.snapshot(s, { dentro: "##" })).rejects.toMatchObject({ motivo: "acao_falhou", detalhe: "Unsupported selector: ##" });
    expect(recebidos.filter((x) => x.args[0] === "snapshot")).toHaveLength(1);

    recebidos = [];
    let evals = 0;
    const inquieta = motorDoSnapshot(() => `p${evals++}`);
    await expect(inquieta.snapshot(s)).rejects.toMatchObject({ motivo: "acao_falhou", detalhe: expect.stringContaining("espere ela assentar") });
    expect(recebidos.filter((x) => x.args[0] === "screenshot")).toHaveLength(3);
  });

  it("snapshot: confirm aberto (trava árvore, eval e print) vira a frase com a janela e o caminho, sem tocar a página", async () => {
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/x", executor: async (p) => {
      if (p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE))) return { codigo: 0, saida: ok({}), erro: "", estourou: false };
      recebidos.push(p);
      if (p.args[0] === "dialog") return { codigo: 0, saida: ok({ hasDialog: true, type: "confirm", message: "Apagar o pedido?" }), erro: "", estourou: false };
      return { codigo: 1, saida: JSON.stringify({ success: false, data: null, error: "A JavaScript confirm dialog is blocking the page" }), erro: "", estourou: false };
    } });
    await expect(m.snapshot(s)).rejects.toMatchObject({ motivo: "acao_falhou", detalhe: 'uma janela do site está aberta (confirm: "Apagar o pedido?"): responda com navegador_dialogo e leia de novo' });
    expect(recebidos.map((r) => r.args[0])).toEqual(["dialog"]);
  });

  it("snapshot: a página que não assenta para no orçamento (antes do prazo de 60 s da fila), mesmo com o print lento", async () => {
    let relogio = 0;
    let identidades = 0;
    let prints = 0;
    const erro = await snapshotCercado({
      agora: () => relogio,
      orcamentoMs: ORCAMENTO_SNAPSHOT_MS,
      dialogos: async () => [],
      identidade: async () => { identidades++; return { url: "https://a.example/", viewport: { w: 800, h: 600 }, chave: `doc-${identidades}` }; },
      ler: async () => ({ url: "https://a.example/", arvore: "", refs: {} }),
      print: async () => { prints++; relogio += 25_000; return { jpeg: "/9j/AA" }; },
      geracao: () => 1,
    }).catch((e: unknown) => e);
    expect(erro).toMatchObject({ motivo: "acao_falhou", detalhe: expect.stringContaining("espere ela assentar") });
    expect(prints).toBe(2);
    expect(ORCAMENTO_SNAPSHOT_MS + PRAZO_PRINT_SNAPSHOT_MS).toBeLessThan(60_000);
  });

  it("XUM-53 (mutantes do QA): a identidade junta documento, URL e viewport, recusa viewport fora do teto, e a URL do snapshot é a dela", async () => {
    const id = (documento: string, w = 800, h = 600) => lerIdentidadeSnapshot({ url: "https://a.example/", documento, viewport: { w, h } }).chave;
    expect(id("1")).toBe(id("1"));
    expect(id("1")).not.toBe(id("2"));
    expect(id("1")).not.toBe(id("1", 900));
    expect(id("1")).not.toBe(id("1", 800, 700));
    for (const [w, h] of [[0, 600], [800, 0], [9000, 600]] as const) expect(() => id("1", w, h)).toThrow(FalhaNavegador);
    const r = await snapshotCercado({
      dialogos: async () => [],
      identidade: async () => ({ url: "https://depois.example/", viewport: { w: 800, h: 600 }, chave: "k" }),
      ler: async () => ({ url: "https://leitura-velha.example/", arvore: "", refs: {} }),
      print: async () => ({ jpeg: "/9j/AA" }),
      geracao: () => 1,
    });
    expect(r.url).toBe("https://depois.example/");
  });

  it("eval vai em base64; get url, stream status e abas", async () => {
    const m = motor();
    respostas.push(() => ({ codigo: 0, saida: ok({ origin: "https://a/", result: "Example Domain" }) }));
    expect(await m.avaliar(s, "document.title")).toBe("Example Domain");
    expect(recebidos[0]!.args.slice(0, 3)).toEqual(["eval", "-b", Buffer.from("document.title").toString("base64")]);
    respostas.push(() => ({ codigo: 0, saida: ok({ url: "https://www.iana.org/help/example-domains" }) }));
    expect(await m.url(s)).toBe("https://www.iana.org/help/example-domains");
    respostas.push(() => ({ codigo: 0, saida: ok({ connected: true, enabled: true, port: 53460, screencasting: false }) }));
    expect(await m.portaDoStream(s)).toBe(53460);
    respostas.push(() => ({ codigo: 0, saida: ok({ height: 18, width: 82, x: 599, y: 522.28 }) }));
    expect(await m.obter(s, "caixa", "@e1")).toEqual({ x: 599, y: 522.28, w: 82, h: 18 });
  });

  it("descreverElemento (T): o ponto entra como número no JS fixo; o resultado vira ElementoNaPagina; sem elemento, null", async () => {
    const m = motor();
    respostas.push(() => ({ codigo: 0, saida: ok({ result: { papel: "textbox", nome: "", rotulo: "Agência", tipo: "text", autocomplete: null, editavel: true } }) }));
    expect(await m.descreverElemento(s, { x: 40.5, y: 30 })).toEqual({ papel: "textbox", nome: "", rotulo: "Agência", tipo: "text", autocomplete: null, editavel: true });
    const js = Buffer.from(String(recebidos[0]!.args[2]), "base64").toString("utf8");
    expect(js).toContain("document.elementFromPoint(40.5, 30)");
    // O valor só é lido num input de botão (submit, button): nunca o de um campo de digitar.
    expect(js.match(/\.value\b/g)).toEqual([".value"]);
    expect(js).toContain("botaoInput ? e.value : e.innerText");
    expect(() => new Function(`return ${js}`)).not.toThrow();
    respostas.push(() => ({ codigo: 0, saida: ok({ result: null }) }));
    expect(await m.descreverElemento(s, null)).toBeNull();
    expect(Buffer.from(String(recebidos[1]!.args[2]), "base64").toString("utf8")).toContain("document.activeElement");
  });

  it("sem binário, o motor responde indisponível sem rodar nada", async () => {
    const sem = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "", executor });
    await expect(sem.ler(s)).rejects.toMatchObject({ motivo: "indisponivel" });
    expect(recebidos).toEqual([]);
    expect(sem.lugar).toEqual({ tipo: "nod" });
  });
});

// 2026-11-24: no Mac (app desktop), todo navegador_abrir falhava com "Session name 'nod-<uuid>' is too long. Socket path
// would be 104 bytes (max 103)". O socket do agent-browser 0.43.0 fica em <dir>/namespaces/nod/run/<sessão>.sock.
describe("socket do daemon cabe no sun_path do macOS", () => {
  const UUID = "991c1bb1-8a64-43ff-8a00-3c86f0d4deb8";
  const HOME_MAC = "/Users/marlonwanderllich";
  const TMPDIR_MAC = "/var/folders/t8/wzsw02kn58134qxsv33ynq240000gn/T/";

  it("reproduz o bug: o nome antigo sob ~/.agent-browser dava 104 bytes", () => {
    expect(Buffer.byteLength(caminhoDoSocket(join(HOME_MAC, ".agent-browser"), `nod-${UUID}`))).toBe(104);
  });

  it("com o nome novo e o diretório curto fica < 104 bytes, mesmo com HOME ou TMPDIR compridos do macOS", () => {
    const sessao = nomeDaSessao(UUID);
    expect(sessao).toMatch(/^nod-[0-9a-f]{12}$/);
    const dir = dirSocketPadrao("darwin", 501)!;
    expect(dir).toBe("/tmp/nod-ab-501");
    expect(Buffer.byteLength(caminhoDoSocket(dir, sessao))).toBeLessThanOrEqual(LIMITE_CAMINHO_SOCKET);
    // Sem o diretório curto (o padrão do agent-browser), só o nome curto já cabe no HOME e no TMPDIR típicos.
    expect(Buffer.byteLength(caminhoDoSocket(join(HOME_MAC, ".agent-browser"), sessao))).toBeLessThan(104);
    expect(Buffer.byteLength(caminhoDoSocket(join(TMPDIR_MAC, "agent-browser"), sessao))).toBeLessThan(104);
    expect(Buffer.byteLength(caminhoDoSocket(dir, nomeDaSessao("identidade")))).toBeLessThan(104);
  });

  it("a pasta do perfil continua a de antes (nod-<id>): os logins já salvos não se perdem", () => {
    expect(pastaDoBot(UUID)).toBe(`nod-${UUID}`);
    expect(pastaDoBot("identidade")).toBe("nod-identidade");
  });

  it("no Windows não define AGENT_BROWSER_SOCKET_DIR", () => {
    expect(dirSocketPadrao("win32", undefined)).toBeNull();
  });

  it("o env leva AGENT_BROWSER_SOCKET_DIR 0700 e a sessão curta; o perfil segue na pasta antiga", async () => {
    const dir = join(dados, "ab");
    await motor(dir).abrir(s, "https://example.com");
    const r = recebidos.at(-1)!;
    expect(r.env.AGENT_BROWSER_SOCKET_DIR).toBe(dir);
    expect(r.env.AGENT_BROWSER_SESSION).toBe(nomeDaSessao(A));
    expect(r.env.AGENT_BROWSER_PROFILE).toBe(join(dados, `nod-${A}`, "perfil"));
    if (process.platform !== "win32") expect((await stat(dir)).mode & 0o777).toBe(0o700);
  });

  it.skipIf(process.platform === "win32")("recusa diretório de socket que é link (fica o padrão do agent-browser)", async () => {
    const alvo = join(dados, "alvo");
    const link = join(dados, "link");
    await (await import("node:fs/promises")).mkdir(alvo);
    await symlink(alvo, link);
    expect(await prepararDirSocket(link)).toBeNull();
    await motor(link).abrir(s, "https://example.com");
    expect(recebidos.at(-1)!.env).not.toHaveProperty("AGENT_BROWSER_SOCKET_DIR");
  });

  // r207 (QA-208): a checagem era feita uma vez por processo. Se a limpeza do /tmp (macOS: 3 dias; systemd-tmpfiles: 10)
  // apaga a pasta com o motor vivo, quem a refaz é o agent-browser (medido no Chromium real: 0755) ou outro usuário que a
  // crie antes (link ou pasta dele), e os comandos do bot — inclusive o `fill` com a senha do cofre — vão ao socket de lá.
  it.skipIf(process.platform === "win32")("confere a pasta dos sockets a cada comando: apagada e trocada por link, sai do env", async () => {
    const fsp = await import("node:fs/promises");
    const dir = join(dados, "sock");
    const m = motor(dir);
    await m.abrir(s, "https://example.com");
    expect(recebidos.at(-1)!.env.AGENT_BROWSER_SOCKET_DIR).toBe(dir);
    await rm(dir, { recursive: true, force: true });
    const alheia = join(dados, "alheia");
    await fsp.mkdir(alheia, { mode: 0o777 });
    await symlink(alheia, dir);
    await m.abrir(s, "https://example.com");
    expect(recebidos.at(-1)!.env).not.toHaveProperty("AGENT_BROWSER_SOCKET_DIR");
  });

  it.skipIf(process.platform === "win32")("a pasta apagada volta 0700 no comando seguinte", async () => {
    const dir = join(dados, "sock2");
    const m = motor(dir);
    await m.abrir(s, "https://example.com");
    await rm(dir, { recursive: true, force: true });
    await m.url(s).catch(() => undefined);
    expect(((await stat(dir)).mode & 0o777).toString(8)).toBe("700");
  });
});

describe("baixar: o download direto quando o do agent-browser falha (QA do navegador no Windows, 2026-11-25)", () => {
  const falha = (erro: string) => () => ({ codigo: 1, saida: JSON.stringify({ success: false, data: null, error: erro }) });
  const respondeA = (args: readonly string[]) => {
    if (args[0] === "get" && args[1] === "attr") return { codigo: 0, saida: ok({ origin: "https://www.exemplo.com.br/docs/", value: "relatorio.pdf" }) };
    if (args[0] === "cookies") return { codigo: 0, saida: ok({ cookies: [{ name: "sessao", value: "abc", domain: ".exemplo.com.br", path: "/", secure: true }, { name: "outro", value: "x", domain: "outro.com", path: "/" }] }) };
    return { codigo: 0, saida: ok({}) };
  };

  it("\"Download was canceled\": segue o href do alvo com os cookies do perfil que valem para o site e vira recurso (XUM-58)", async () => {
    respostas.push(falha("Download was canceled"), respondeA, respondeA);
    const pedidos: { url: string; cookie: string | null }[] = [];
    const buscar = (async (url: string, init?: RequestInit) => {
      pedidos.push({ url, cookie: new Headers(init?.headers).get("cookie") });
      return new Response(Buffer.from("%PDF-1.4 teste"), { status: 200, headers: { "content-length": "14" } });
    }) as typeof fetch;
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/agent-browser-falso", executor, chrome: "/chrome", dirSocket: null, buscar });
    const r = await m.baixar(s, "@e5", "relatorio.pdf");
    expect(r).toMatchObject({ nome: "relatorio.pdf", bytes: 14, recurso: { nome: "relatorio.pdf", mime: "application/pdf", bytes: 14 } });
    expect(pedidos).toEqual([{ url: "https://www.exemplo.com.br/docs/relatorio.pdf", cookie: "sessao=abc" }]);
    expect((await stat(join(dados, pastaDoBot(A), "recursos", r.recurso!.id))).size).toBe(14);
  });

  it("redirecionamento para a rede de dentro é recusado; alvo inválido não cai no download direto", async () => {
    respostas.push(falha("Download was canceled"), respondeA, respondeA);
    const buscar = (async () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest" } })) as typeof fetch;
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/agent-browser-falso", executor, chrome: "/chrome", dirSocket: null, buscar });
    await expect(m.baixar(s, "@e5", "x.pdf")).rejects.toMatchObject({ motivo: "acao_falhou", detalhe: expect.stringMatching(/endereço que o navegador do bot não abre/) });
    respostas.push(falha("Unknown ref: e99"));
    await expect(m.baixar(s, "@e99", "x.pdf")).rejects.toMatchObject({ motivo: "alvo_invalido" });
  });

  it("corpo sem content-length (chunked) para no teto de 200 MB sem ler o resto e não deixa arquivo pela metade (QA Nod r216)", async () => {
    respostas.push(falha("Download was canceled"), respondeA, respondeA);
    const MB = 1024 * 1024;
    let lidos = 0;
    const corpo = new ReadableStream<Uint8Array>({
      pull(ctl) {
        if (lidos >= 1024 * MB) { ctl.close(); return; }
        lidos += MB;
        ctl.enqueue(new Uint8Array(MB));
      },
    });
    const buscar = (async () => new Response(corpo, { status: 200 })) as typeof fetch;
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/agent-browser-falso", executor, chrome: "/chrome", dirSocket: null, buscar });
    await expect(m.baixar(s, "@e5", "grande.pdf")).rejects.toMatchObject({ motivo: "acao_falhou", detalhe: expect.stringMatching(/200 MB/) });
    // Na main o `arrayBuffer()` lia o GB inteiro antes de olhar o tamanho.
    expect(lidos).toBeLessThanOrEqual(202 * MB);
    expect(existsSync(join(dados, pastaDoBot(A), "arquivos", "grande.pdf"))).toBe(false);
  });

  it("cookieVale: domínio com e sem ponto, caminho e seguro só em https", () => {
    const u = new URL("https://app.exemplo.com.br/a/b");
    expect(cookieVale({ domain: ".exemplo.com.br", path: "/" }, u)).toBe(true);
    expect(cookieVale({ domain: "app.exemplo.com.br", path: "/a" }, u)).toBe(true);
    expect(cookieVale({ domain: "exemplo.com", path: "/" }, u)).toBe(false);
    expect(cookieVale({ domain: "app.exemplo.com.br", path: "/c" }, u)).toBe(false);
    expect(cookieVale({ domain: "app.exemplo.com.br", path: "/", secure: true }, new URL("http://app.exemplo.com.br/"))).toBe(false);
  });

  it("cookieVale: cookie só do site não vai ao subdomínio e caminho casa por segmento, como no Chrome (QA r217)", () => {
    // Formato real do `cookies` no Chromium: "lvh.me" (sem Domain=) e ".lvh.me" (Domain=lvh.me).
    const sub = new URL("http://a.lvh.me/arquivo.pdf");
    expect(cookieVale({ domain: "lvh.me", path: "/" }, sub)).toBe(false);
    expect(cookieVale({ domain: ".lvh.me", path: "/" }, sub)).toBe(true);
    expect(cookieVale({ domain: "lvh.me", path: "/" }, new URL("http://lvh.me/x"))).toBe(true);
    expect(cookieVale({ domain: "lvh.me", path: "/conta" }, new URL("http://lvh.me/contas-falsas"))).toBe(false);
    expect(cookieVale({ domain: "lvh.me", path: "/conta" }, new URL("http://lvh.me/conta"))).toBe(true);
    expect(cookieVale({ domain: "lvh.me", path: "/conta" }, new URL("http://lvh.me/conta/x"))).toBe(true);
    expect(cookieVale({ domain: "lvh.me", path: "/conta/" }, new URL("http://lvh.me/conta/x"))).toBe(true);
  });
});

describe("abas: o stream acompanha a aba nova (QA do navegador no Windows, 2026-11-25)", () => {
  it("depois de abrir ou fechar, seleciona de novo a aba ativa; se a lista falhar, a aba nova continua aberta", async () => {
    const lista = () => ({ codigo: 0, saida: ok({ tabs: [{ tabId: "t1", title: "A", url: "https://a.com/", active: false }, { tabId: "t2", title: "B", url: "https://b.com/", active: true }] }) });
    respostas.push(() => ({ codigo: 0, saida: ok({}) }), lista, () => ({ codigo: 0, saida: ok({}) }));
    await motor().abaNova(s, "https://b.com/");
    expect(recebidos.map((r) => r.args.slice(0, 3))).toEqual([["tab", "new", "https://b.com/"], ["tab", "--session", nomeDaSessao(A)], ["tab", "t2", "--session"]]);
    recebidos = [];
    respostas.push(() => ({ codigo: 0, saida: ok({}) }), () => ({ codigo: 1, saida: JSON.stringify({ success: false, data: null, error: "falhou" }) }));
    await expect(motor().abaFechar(s, "t1")).resolves.toBeUndefined();
    expect(recebidos.map((r) => r.args[1])).toEqual(["close", "--session"]);
  });
});

describe("NOD-507: abrir com nova_aba seleciona de novo a aba ativa (como o abaNova)", () => {
  it("tab new → tab → tab t2; sem nova_aba, só o open", async () => {
    const lista = () => ({ codigo: 0, saida: ok({ tabs: [{ tabId: "t1", title: "LinkedIn", url: "https://www.linkedin.com/feed/", active: false }, { tabId: "t2", title: "WhatsApp", url: "https://web.whatsapp.com/", active: true }] }) });
    respostas.push(() => ({ codigo: 0, saida: ok({ url: "https://web.whatsapp.com/", title: "WhatsApp" }) }), lista, () => ({ codigo: 0, saida: ok({}) }));
    expect(await motor().abrir(s, "https://web.whatsapp.com/", true)).toEqual({ url: "https://web.whatsapp.com/", titulo: "WhatsApp" });
    expect(recebidos.map((r) => r.args.slice(0, 3))).toEqual([["tab", "new", "https://web.whatsapp.com/"], ["tab", "--session", nomeDaSessao(A)], ["tab", "t2", "--session"]]);
    recebidos = [];
    respostas.push(() => ({ codigo: 0, saida: ok({ url: "https://example.com/", title: "Example" }) }));
    await motor().abrir(s, "https://example.com/");
    expect(recebidos.map((r) => r.args[0])).toEqual(["open"]);
  });
});

// XUM-56: o Chrome do bot só sobe preso à contenção de rede; sem ela de pé, não sobe (falha fechada).
describe("contenção de rede do Chrome do bot", () => {
  it("todo comando leva os argumentos da contenção, a mesma para todos os bots, criada uma vez", async () => {
    let criadas = 0;
    const exec: ExecutorProcesso = async (p) => { recebidosRede.push(p.env.AGENT_BROWSER_ARGS ?? ""); return { codigo: 0, saida: JSON.stringify({ success: true, data: { url: "https://example.com/", title: "x" }, error: null }), erro: "", estourou: false }; };
    const recebidosRede: string[] = [];
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/x", executor: exec, dirSocket: null, rede: async () => { criadas++; return { argsChrome: ["--proxy-server=http://127.0.0.1:4999", "--proxy-bypass-list=<-loopback>"] }; } });
    await m.abrir({ agenteId: "00000000-0000-4000-8000-0000000000a1" }, "https://example.com");
    await m.abrir({ agenteId: "00000000-0000-4000-8000-0000000000a2" }, "https://example.com");
    expect(criadas).toBe(1);
    expect(recebidosRede.length).toBeGreaterThan(0);
    for (const a of recebidosRede) expect(a.endsWith(",--proxy-server=http://127.0.0.1:4999,--proxy-bypass-list=<-loopback>")).toBe(true);
  });

  it("se a contenção não sobe, nenhum Chrome sobe e o erro diz por quê; o próximo comando tenta de novo", async () => {
    let tentativas = 0;
    const chamados: string[][] = [];
    const exec: ExecutorProcesso = async (p) => { chamados.push([...p.args]); return { codigo: 0, saida: JSON.stringify({ success: true, data: {}, error: null }), erro: "", estourou: false }; };
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/x", executor: exec, dirSocket: null, rede: async () => { tentativas++; throw new Error("EADDRINUSE"); } });
    const s1 = { agenteId: "00000000-0000-4000-8000-0000000000a3" };
    await expect(m.abrir(s1, "https://example.com")).rejects.toMatchObject({ motivo: "indisponivel" });
    await expect(m.abrir(s1, "https://example.com")).rejects.toBeInstanceOf(FalhaNavegador);
    expect(chamados).toEqual([]);
    expect(tentativas).toBeGreaterThanOrEqual(2);
  });
});

describe("XUM-69: janela do site aberta e aba travada (medido no Chromium real)", () => {
  it("depois de uma ação, a operação seguinte pergunta se abriu janela e, aberta, falha na hora com a frase que o portão reconhece", async () => {
    const m = motor();
    await m.clicar(s, "@e1");
    respostas.push(() => ({ codigo: 0, saida: ok({ hasDialog: true, type: "confirm", message: "Continuar mesmo?" }) }));
    const e = await m.avaliar(s, "1").catch((x: unknown) => x);
    expect(janelaDaFalha(e)).toEqual({ tipo: "confirm", mensagem: "Continuar mesmo?", textoPadrao: null });
    // O eval preso não chegou ao agent-browser (antes: 30 s de espera e "ok").
    expect(recebidos.map((r) => r.args.slice(0, 2).join(" "))).toEqual(["click @e1", "dialog status"]);
    // A janela continua marcada até a resposta; responder não pergunta antes.
    respostas.push(() => ({ codigo: 0, saida: ok({ hasDialog: true, type: "confirm", message: "Continuar mesmo?" }) }));
    await expect(m.avaliar(s, "1")).rejects.toMatchObject({ motivo: "acao_falhou" });
    await m.dialogo(s, false);
    await m.avaliar(s, "1");
    // Respondida, a página volta a rodar JS (e pode abrir outra): a operação seguinte pergunta de novo.
    expect(recebidos.map((r) => r.args.slice(0, 2).join(" ")).slice(-4)).toEqual(["dialog status", "dialog dismiss", "dialog status", "eval -b"]);
  });

  it("revisão: a janela que abre logo depois de responder a outra (confirm em cadeia) é vista na hora", async () => {
    const m = motor();
    await m.clicar(s, "@e1");
    respostas.push(() => ({ codigo: 0, saida: ok({ hasDialog: true, type: "confirm", message: "Apagar?" }) }));
    await expect(m.avaliar(s, "1")).rejects.toMatchObject({ motivo: "acao_falhou" });
    await m.dialogo(s, true);
    respostas.push(() => ({ codigo: 0, saida: ok({ hasDialog: true, type: "confirm", message: "Tem certeza mesmo?" }) }));
    const e = await m.avaliar(s, "1").catch((x: unknown) => x);
    expect(janelaDaFalha(e)).toMatchObject({ tipo: "confirm", mensagem: "Tem certeza mesmo?" });
  });

  it("revisão: o comando que estoura o prazo (o eval do bot que clicou num botão com confirm) também marca: a operação seguinte pergunta antes", async () => {
    const m = motor();
    respostas.push(() => ({ codigo: null, saida: "", estourou: true }));
    await expect(m.avaliar(s, "document.querySelector('#apagar').click()")).rejects.toMatchObject({ motivo: "efeito_desconhecido" });
    respostas.push(() => ({ codigo: 0, saida: ok({ hasDialog: true, type: "confirm", message: "Apagar?" }) }));
    const e = await m.clicar(s, "@e1").catch((x: unknown) => x);
    expect(janelaDaFalha(e)).toMatchObject({ tipo: "confirm", mensagem: "Apagar?" });
    // O clique não chegou ao agent-browser: com a janela aberta ele esperaria o prazo inteiro.
    expect(recebidos.map((r) => r.args.slice(0, 2).join(" "))).toEqual(["eval -b", "dialog status"]);
  });

  it("sem janela a marca sai: só a primeira operação depois da ação pergunta; leitura e eval não marcam", async () => {
    const m = motor();
    await m.avaliar(s, "1");
    await m.texto(s, "#x");
    await m.clicar(s, "@e1");
    await m.texto(s, "#x");
    await m.texto(s, "#x");
    expect(recebidos.map((r) => r.args[0])).toEqual(["eval", "get", "click", "dialog", "get", "get"]);
  });

  it("a frase da janela atravessa a ponte só pelo texto (o app da máquina não manda campos a mais)", () => {
    const daMaquina = new FalhaNavegador("acao_falhou", falhaJanelaAberta({ tipo: "prompt", mensagem: 'Seu nome (ou "apelido")?', textoPadrao: null }).detalhe);
    expect(janelaDaFalha(daMaquina)).toMatchObject({ tipo: "prompt", mensagem: 'Seu nome (ou "apelido")?' });
    expect(janelaDaFalha(new FalhaNavegador("acao_falhou", "Unknown ref: e9"))).toBeNull();
    expect(janelaDaFalha(new FalhaNavegador("alvo_invalido", falhaJanelaAberta({ tipo: "confirm", mensagem: "x", textoPadrao: null }).detalhe))).toBeNull();
  });

  it("as frases do agent-browser para a aba cujo processo caiu viram aba travada; as outras não", () => {
    expect(abaTravou(new FalhaNavegador("acao_falhou", "Cannot switch to tab t2: tab is not responding and did not recover after activation"))).toBe(true);
    expect(abaTravou(new FalhaNavegador("acao_falhou", "Target crashed"))).toBe(true);
    expect(abaTravou(new FalhaNavegador("acao_falhou", "Element '@e7' is covered by <button#capa>"))).toBe(false);
    expect(abaTravou(new Error("tab is not responding"))).toBe(false);
  });

  it("o motor da máquina respeita o prazo absoluto da sessão (a sonda curta antes do clique)", async () => {
    const prazos: number[] = [];
    const remoto = criarMotorRemoto({
      canal: { enviar: async (_e: unknown, _m: unknown, _p: unknown, prazoMs: number) => { prazos.push(prazoMs); return { id: "x", ok: true, valor: null }; }, ligadas: () => [] } as unknown as Parameters<typeof criarMotorRemoto>[0]["canal"],
      escopo: { tenantId: "t", pessoaId: "p" },
      maquinaId: "m",
      lugar: { tipo: "maquina", maquinaId: "m", nome: "Linux" },
    });
    await remoto.avaliar({ ...s, prazoEm: Date.now() + 8_000 }, "1");
    await remoto.avaliar(s, "1");
    expect(prazos[0]).toBeGreaterThan(7_000);
    expect(prazos[0]).toBeLessThanOrEqual(8_000);
    expect(prazos[1]).toBe(30_000);
  });

  it("revisão: no motor da máquina, o prazo que venceu na fila não vai à máquina e diz que nada foi executado", async () => {
    const prazos: number[] = [];
    const remoto = criarMotorRemoto({
      canal: { enviar: async (_e: unknown, _m: unknown, _p: unknown, prazoMs: number) => { prazos.push(prazoMs); return { id: "x", ok: true, valor: null }; }, ligadas: () => [] } as unknown as Parameters<typeof criarMotorRemoto>[0]["canal"],
      escopo: { tenantId: "t", pessoaId: "p" },
      maquinaId: "m",
      lugar: { tipo: "maquina", maquinaId: "m", nome: "Linux" },
    });
    await expect(remoto.avaliar({ ...s, prazoEm: Date.now() - 1 }, "1")).rejects.toMatchObject({ motivo: "tempo_esgotado", detalhe: expect.stringMatching(/nada foi executado/) });
    expect(prazos).toEqual([]);
  });
});

describe("XUM-67: recursos, congelar e descarregar pelo CDP do perfil", () => {
  it("vão ao CDP do perfil do próprio bot, sem rodar comando do agent-browser", async () => {
    const perfis: string[] = [];
    const feitos: string[] = [];
    let comandos = 0;
    const m = criarMotorAgentBrowser({
      dados, segredo: SEGREDO, binario: "/bin/agent-browser-falso",
      executor: async () => { comandos++; return { codigo: 0, saida: ok({}), erro: "", estourou: false }; },
      cdp: (perfil) => {
        perfis.push(perfil);
        return {
          recursos: async () => ({ cpuSeg: 3, memoriaBytes: 10, alvos: [] }),
          ciclo: async (alvo, estado) => { feitos.push(`${estado}:${alvo}`); return true; },
          descarregar: async (alvo) => { feitos.push(`blank:${alvo}`); return true; },
        };
      },
    });
    const s = { agenteId: "11111111-1111-4111-8111-111111111111" };
    expect(await m.recursos!(s)).toEqual({ cpuSeg: 3, memoriaBytes: 10, alvos: [] });
    expect(await m.congelarAba!(s, "T2", true)).toBe(true);
    expect(await m.congelarAba!(s, "T2", false)).toBe(true);
    expect(await m.descarregarAba!(s, "T3")).toBe(true);
    expect(feitos).toEqual(["frozen:T2", "active:T2", "blank:T3"]);
    expect(new Set(perfis)).toEqual(new Set([join(dados, pastaDoBot(s.agenteId), "perfil")]));
    expect(comandos).toBe(0);
  });
});

describe("XUM-64: a ação volta com a página assentada", () => {
  /** Um agent-browser falso que responde pela forma do comando: o eval da quietude, a rede do CDP e o diálogo. */
  function falso(o: { rede?: () => unknown[]; evalFalha?: boolean; dialogo?: boolean } = {}) {
    const cmds: string[] = [];
    const exec: ExecutorProcesso = async (p) => {
      if (p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE))) return { codigo: 0, saida: ok({ result: UA_SEM_JANELA }), erro: "", estourou: false };
      const fim = p.args.indexOf("--session");
      const a = p.args.slice(0, fim);
      let nome = a.join(" ");
      if (a[0] === "eval") {
        const js = Buffer.from(a[2] ?? "", "base64").toString("utf8");
        nome = js.includes("if (true) { if (q)") ? "quietude:desligar" : js.includes("if (true) q.ultima") ? "quietude:iniciar" : js.includes("nod.quietude") ? "quietude:ler" : "eval";
        cmds.push(nome);
        if (o.evalFalha && nome.startsWith("quietude:")) return { codigo: 1, saida: JSON.stringify({ success: false, data: null, error: "Unknown command" }), erro: "", estourou: false };
        if (nome === "quietude:desligar") return { codigo: 0, saida: ok({ result: true }), erro: "", estourou: false };
        return { codigo: 0, saida: ok({ result: { documento: "1.5", pronto: "complete", quietoMs: 900, agora: 10, terminados: [] } }), erro: "", estourou: false };
      }
      cmds.push(nome);
      if (nome === "network requests") return { codigo: 0, saida: ok({ requests: o.rede?.() ?? [] }), erro: "", estourou: false };
      if (nome === "dialog status") return { codigo: 0, saida: ok({ hasDialog: o.dialogo === true }), erro: "", estourou: false };
      return { codigo: 0, saida: ok({}), erro: "", estourou: false };
    };
    return { exec, cmds };
  }
  const comQuietude = (exec: ExecutorProcesso, agora?: () => number) => criarMotorAgentBrowser({ dados, segredo: SEGREDO, binario: "/bin/x", dirSocket: null, executor: exec, ...(agora ? { agora } : {}) });

  it("clicar: linha de base, o clique, o diálogo, duas leituras quietas e o observador desligado; volta estável", async () => {
    const f = falso();
    const a = await comQuietude(f.exec).clicar(s, "@e3");
    expect(a).toMatchObject({ estavel: true });
    expect(f.cmds).toEqual(["quietude:iniciar", "network requests", "click @e3", "dialog status", "quietude:ler", "network requests", "quietude:ler", "network requests", "network requests --clear", "quietude:desligar"]);
  });

  it("as leituras da quietude são leitura: timeout nelas não vira efeito desconhecido do clique", async () => {
    let n = 0;
    const exec: ExecutorProcesso = async (p) => {
      if (p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE))) return { codigo: 0, saida: ok({}), erro: "", estourou: false };
      n++;
      if (p.args[0] === "click") return { codigo: 0, saida: ok({}), erro: "", estourou: false };
      // Tudo da quietude estoura (um diálogo travou o eval): o clique já aconteceu e volta sem erro.
      return { codigo: null, saida: "", erro: "", estourou: true };
    };
    await expect(comQuietude(exec).clicar(s, "@e3")).resolves.toBeUndefined();
    expect(n).toBe(2);
  });

  it("agent-browser que não sabe medir (o eval da base falha): o clique roda e volta sem assentamento, sem laço", async () => {
    const f = falso({ evalFalha: true });
    expect(await comQuietude(f.exec).clicar(s, "@e3")).toBeUndefined();
    expect(f.cmds).toEqual(["quietude:iniciar", "click @e3"]);
  });

  it("na máquina, o teto respeita o prazo da fila: com 2,5 s restantes a requisição aberta não passa do prazo", async () => {
    let agora = 1_000_000;
    const pendente = [{ requestId: "n", url: "https://loja.exemplo.com/api", resourceType: "Fetch", timestamp: 1 }];
    let base = true;
    const f = falso({ rede: () => (base ? [] : pendente) });
    const m = comQuietude(async (p) => { const r = await f.exec(p); if (p.args[0] === "click") base = false; agora += 100; return r; }, () => agora);
    const prazoEm = agora + 2_500;
    const a = await m.clicar({ ...s, prazoEm }, "@e3");
    expect(a).toMatchObject({ estavel: false, motivo: "rede", pendentes: 1 });
    expect(agora).toBeLessThanOrEqual(prazoEm);
  });

  it("revisão: esperar sem argumentos com um alert/confirm aberto (o eval falha) diz diálogo, não sem medida", async () => {
    const f = falso({ evalFalha: true, dialogo: true });
    expect(await comQuietude(f.exec).esperar(s, {})).toEqual({ estavel: false, ms: 0, motivo: "dialogo" });
    expect(await comQuietude(falso({ evalFalha: true }).exec).esperar(s, {})).toEqual({ estavel: false, ms: 0, motivo: "sem_sinal" });
  });

  it("revisão: cada leitura da quietude leva só o que sobra do teto, não os 3 s inteiros do comando", async () => {
    let agora = 1_000_000;
    let base = true;
    const prazos: number[] = [];
    const f = falso({ rede: () => (base ? [] : [{ requestId: "n", url: "https://loja.exemplo.com/api", resourceType: "Fetch", timestamp: 1 }]) });
    const m = comQuietude(async (p) => {
      const r = await f.exec(p);
      if (p.args[0] === "click") base = false;
      if (f.cmds[f.cmds.length - 1] === "quietude:ler") prazos.push(p.prazoMs);
      agora += 400;
      return r;
    }, () => agora);
    expect(await m.clicar(s, "@e3")).toMatchObject({ estavel: false, motivo: "rede" });
    expect(Math.max(...prazos)).toBeLessThanOrEqual(3_000);
    expect(prazos[prazos.length - 1]).toBeLessThan(3_000);
  });

  it("esperar sem argumentos mede a página sem limpar a rede; com ms, segue o wait de tempo; mover o ponteiro não espera", async () => {
    const f = falso();
    const m = comQuietude(f.exec);
    expect(await m.esperar(s, {})).toMatchObject({ estavel: true });
    // A base do esperar não limpa (o que já estava no ar conta); só a página assentada limpa, no fim.
    expect(f.cmds.indexOf("network requests --clear")).toBe(f.cmds.length - 2);
    expect(f.cmds.filter((c) => c === "click @e3")).toEqual([]);
    f.cmds.length = 0;
    expect(await m.esperar(s, { ms: 300 })).toBeUndefined();
    expect(f.cmds).toEqual(["wait 300"]);
    f.cmds.length = 0;
    expect(await m.mouse(s, { acao: "mover", x: 1, y: 2 })).toBeUndefined();
    expect(f.cmds).toEqual(["mouse move 1 2"]);
  });

  it("diálogo aberto depois do clique: volta na hora com o motivo, sem ler a página", async () => {
    const f = falso({ dialogo: true });
    expect(await comQuietude(f.exec).clicar(s, "@e3")).toMatchObject({ estavel: false, motivo: "dialogo" });
    expect(f.cmds.filter((c) => c === "quietude:ler")).toEqual([]);
  });

  it("abrir volta com o assentamento e lê o título depois de assentar quando o open veio sem", async () => {
    const f = falso();
    const exec: ExecutorProcesso = async (p) => (p.args[0] === "get" && p.args[1] === "title" ? { codigo: 0, saida: ok({ title: "Filmes de 2024" }), erro: "", estourou: false } : f.exec(p));
    const r = await comQuietude(exec).abrir(s, "https://www.imdb.com/");
    expect(r).toMatchObject({ titulo: "Filmes de 2024", assentamento: { estavel: true } });
  });
});

describe("o navegador nativo do app (ADR-209)", () => {
  type Nativo = NonNullable<Parameters<typeof criarMotorAgentBrowser>[0]["nativo"]>;
  const montarNativo = (x: Partial<Nativo> = {}) => {
    const importados: { agenteId: string; cookies: readonly { name: string }[] }[] = [];
    const esperas: { caminho: string; ok: (bytes: number) => void; falhar: (e: Error) => void; cancelado: boolean }[] = [];
    const nativo: Nativo = {
      agente: "Mozilla/5.0 Chrome/142.0.0.0 Safari/537.36",
      endereco: async () => ({ url: "ws://127.0.0.1:4321/ficha", cabecalhos: { Authorization: "Bearer senha-do-relay" } }),
      importarCookies: async (quem, cookies) => { importados.push({ agenteId: quem.agenteId, cookies }); return cookies.length; },
      limparCache: async () => undefined,
      apagar: async () => undefined,
      esperarDownload: (_quem, caminho) => {
        let ok: (bytes: number) => void = () => undefined;
        let falhar: (e: Error) => void = () => undefined;
        const fim = new Promise<number>((a, b) => { ok = a; falhar = b; });
        const espera = { caminho, ok, falhar, cancelado: false };
        esperas.push(espera);
        return { fim, cancelar: () => { espera.cancelado = true; falhar(new Error("cancelado")); } };
      },
      ...x,
    };
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/agent-browser-falso", executor, chrome: "/chrome", dirSocket: null, nativo });
    return { m, importados, esperas };
  };

  it("o agent-browser se conecta às abas do app: --cdp, a sessão à parte e a senha só no ambiente", async () => {
    const { m } = montarNativo();
    respostas.push(() => ({ codigo: 0, saida: ok({ title: "Example Domain", url: "https://example.com/" }) }));
    await m.abrir(s, "https://example.com");
    const r = recebidos[0]!;
    expect(r.args).toEqual(["open", "https://example.com", "--cdp", "ws://127.0.0.1:4321/ficha", "--session", `${sessaoDoAgentBrowser(s)}-n`, "--json", "--no-webmcp"]);
    expect(r.args.join(" ")).not.toContain("senha-do-relay");
    expect(JSON.parse(r.env.AGENT_BROWSER_CDP_HEADERS!)).toEqual({ Authorization: "Bearer senha-do-relay" });
    // Sem Chrome próprio: nem perfil em disco, nem chave, nem executável, nem a pergunta de identidade ao Chrome sem janela.
    for (const k of ["AGENT_BROWSER_PROFILE", "AGENT_BROWSER_ENCRYPTION_KEY", "AGENT_BROWSER_EXECUTABLE_PATH", "AGENT_BROWSER_ARGS", "AGENT_BROWSER_USER_AGENT"]) expect(r.env, k).not.toHaveProperty(k);
    expect(identidades).toEqual([]);
  });

  it("quem já usava traz os cookies do perfil antigo uma vez só; sem perfil antigo, não há o que trazer", async () => {
    const semPerfil = montarNativo();
    respostas.push(() => ({ codigo: 0, saida: ok({ title: "t", url: "https://example.com/" }) }));
    await semPerfil.m.abrir(s, "https://example.com");
    expect(semPerfil.importados).toEqual([]);
    expect(recebidos).toHaveLength(1);

    recebidos = [];
    await mkdir(join(dados, pastaDoBot(A), "perfil"), { recursive: true });
    const comPerfil = montarNativo();
    respostas.push(
      () => ({ codigo: 0, saida: ok({ cookies: [{ name: "sid", value: "1", domain: ".exemplo.test", path: "/", expires: 1900000000, secure: true, httpOnly: true, sameSite: "None" }, { name: "sem-valor", domain: "x" }] }) }),
      () => ({ codigo: 0, saida: ok({}) }),
      () => ({ codigo: 0, saida: ok({ title: "t", url: "https://example.com/" }) }),
      () => ({ codigo: 0, saida: ok({ url: "https://example.com/" }) }),
    );
    await comPerfil.m.abrir(s, "https://example.com");
    await comPerfil.m.url(s);
    // A leitura acontece antes do primeiro comando, e uma vez só neste processo (o segundo comando não repete).
    const comandos = recebidos.map((r) => r.args[0]);
    expect(comandos.slice(0, 3)).toEqual(["cookies", "close", "open"]);
    expect(comandos.filter((c) => c === "cookies" || c === "close")).toEqual(["cookies", "close"]);
    expect(comandos).toContain("get");
    // A leitura do perfil antigo usa a sessão antiga (com perfil e chave), nunca a do app.
    expect(recebidos[0]!.args).toContain(sessaoDoAgentBrowser(s));
    expect(recebidos[0]!.args).not.toContain("--cdp");
    expect(recebidos[0]!.env).toHaveProperty("AGENT_BROWSER_PROFILE");
    expect(comPerfil.importados).toEqual([{ agenteId: A, cookies: [{ name: "sid", value: "1", domain: ".exemplo.test", path: "/", expires: 1900000000, secure: true, httpOnly: true, sameSite: "None" }] }]);
    expect(existsSync(join(dados, pastaDoBot(A), "nativo-migrado"))).toBe(true);

    // Outro processo (o app reabriu): a marca no disco impede a segunda leitura.
    recebidos = [];
    const depois = montarNativo();
    respostas.push(() => ({ codigo: 0, saida: ok({ title: "t", url: "https://example.com/" }) }));
    await depois.m.abrir(s, "https://example.com");
    expect(recebidos.map((r) => r.args[0])).toEqual(["open"]);
    expect(depois.importados).toEqual([]);
  });

  it("baixar: o app recebe o arquivo do clique (o `download` do agent-browser não serve a um navegador que ele não abriu)", async () => {
    const { m, esperas } = montarNativo();
    respostas.push(() => {
      const e = esperas.at(-1)!;
      void writeFile(e.caminho, "%PDF-1.7 conteudo").then(() => e.ok(17));
      return { codigo: 0, saida: ok({}) };
    });
    const salvo = await m.baixar(s, "e5", "fatura.pdf");
    expect(recebidos[0]!.args.slice(0, 2)).toEqual(["click", "@e5"]);
    expect(recebidos.some((r) => r.args[0] === "download")).toBe(false);
    expect(salvo).toMatchObject({ nome: "fatura.pdf", bytes: 17 });
    expect(esperas[0]!.cancelado).toBe(false);
  });

  it("baixar que falha desarma a espera, não fecha as abas e não deixa o nome reservado na pasta", async () => {
    const { m, esperas } = montarNativo();
    respostas.push(() => ({ codigo: 1, saida: JSON.stringify({ success: false, data: null, error: "Element not found" }) }), () => ({ codigo: 0, saida: ok({}) }));
    await expect(m.baixar(s, "e5", "fatura.pdf")).rejects.toBeInstanceOf(FalhaNavegador);
    expect(esperas[0]!.cancelado).toBe(true);
    expect(recebidos.some((r) => r.args[0] === "close")).toBe(false);
    expect(await readdir(join(dados, pastaDoBot(A), "arquivos"))).toEqual([]);
  });
});

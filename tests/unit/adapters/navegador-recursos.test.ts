import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { criarMotorAgentBrowser, type ExecutorProcesso, FalhaNavegador, nomeDaSessao, pastaDoBot, SESSAO_IDENTIDADE } from "../../../src/adapters/navegador/motor-agent-browser.ts";
import { executarOperacao, lerValor } from "../../../src/adapters/navegador/operacoes-remotas.ts";
import { cabecaTemChavePrivada, lerManifesto, mimeDoRecurso, mimeServido, podarRecursos, RECURSO_FATIA_BYTES, RECURSO_TTL_MS, recursoPeloNome, RECURSOS_POR_BOT, SELETOR_ARQUIVO_TTL_MS, seletorVale, STAGING_TTL_MS, tamanhoLegivel } from "../../../src/domain/navegador-recursos.ts";

/**
 * XUM-58 (benchmark XUM-51): download/PDF como recurso com id, mime, sha256 e validade, sem caminho do host; upload por
 * handle com staging privado. O motor roda com um executor falso que grava o arquivo como o agent-browser grava.
 */
const A = "00000000-0000-4000-8000-00000000058a";
const OUTRO = "00000000-0000-4000-8000-00000000058b";
const SEGREDO = Buffer.alloc(32, 58);
const ok = (data: Record<string, unknown>) => JSON.stringify({ success: true, data: { lifecycle: { launched: false, reused: true }, ...data }, error: null });
/** O marcador montado em partes: o gitleaks do CI não confunde o caso de teste com uma chave de verdade. */
const PK = ["PRIVATE", "KEY"].join(" ");
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

let dados: string;
let agora: number;
let conteudos: Buffer[];
let comandos: (readonly string[])[];
const executor: ExecutorProcesso = async (p) => {
  if (p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE))) return { codigo: 0, saida: ok({}), erro: "", estourou: false };
  comandos.push(p.args);
  if (p.args[0] === "download") await writeFile(p.args[2]!, conteudos.shift() ?? Buffer.from("x"));
  if (p.args[0] === "pdf") await writeFile(p.args[1]!, conteudos.shift() ?? Buffer.from("%PDF-1.7 pagina"));
  return { codigo: 0, saida: ok({}), erro: "", estourou: false };
};
const motor = (raizBots?: string) => criarMotorAgentBrowser({ dados, segredo: SEGREDO, binario: "/bin/agent-browser-falso", executor, dirSocket: null, agora: () => agora, ...(raizBots ? { raizBots } : {}) });
const s = { agenteId: A };

beforeEach(async () => {
  dados = await mkdtemp(join(tmpdir(), "nod-recursos-"));
  agora = Date.UTC(2026, 11, 7, 20, 0, 0);
  conteudos = [];
  comandos = [];
});
afterEach(async () => { await rm(dados, { recursive: true, force: true }); });

describe("domínio: mime, validade, poda, seletor e chave privada", () => {
  it("o mime sai dos bytes; o nome só desempata ZIP de escritório e texto; HTML/SVG e o desconhecido viram bytes crus", () => {
    expect(mimeDoRecurso(Buffer.from("%PDF-1.7"), "fatura.txt", 8)).toBe("application/pdf");
    expect(mimeDoRecurso(Buffer.from("PK\x03\x04resto"), "planilha.xlsx", 10)).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(mimeDoRecurso(Buffer.from("PK\x03\x04resto"), "pacote.zip", 10)).toBe("application/zip");
    expect(mimeDoRecurso(Buffer.from("a;b\n1;2\n"), "dados.csv", 8)).toBe("text/csv");
    expect(mimeDoRecurso(Buffer.from("olá"), "nota", 4)).toBe("text/plain");
    expect(mimeDoRecurso(Buffer.from("<html><script>alert(1)</script>"), "pagina.html", 31)).toBe("application/octet-stream");
    expect(mimeDoRecurso(Buffer.from("<svg onload=x>"), "logo.svg", 14)).toBe("application/octet-stream");
    expect(mimeDoRecurso(Buffer.from([0, 1, 2, 3]), "x.bin", 4)).toBe("application/octet-stream");
    // Um PDF com nome .html continua PDF (os bytes mandam); o mime fora da lista sai como bytes.
    expect(mimeDoRecurso(Buffer.from("%PDF-1.7"), "x.html", 8)).toBe("application/pdf");
    expect(mimeServido("text/html")).toBe("application/octet-stream");
    expect(mimeServido("application/pdf")).toBe("application/pdf");
  });

  it("poda: o vencido e o que passa do teto saem; ficam os mais novos", () => {
    const r = (id: string, expiraEm: number) => ({ id, expiraEm });
    const { ficam, saem } = podarRecursos([r("a", 10), r("b", 300), r("c", 200), r("d", 400)], 100, 2);
    expect(ficam.map((x) => x.id)).toEqual(["d", "b"]);
    expect(saem.map((x) => x.id).sort()).toEqual(["a", "c"]);
    expect(recursoPeloNome([{ nome: "f.pdf", expiraEm: 50 }, { nome: "f.pdf", expiraEm: 300 }, { nome: "g.pdf", expiraEm: 400 }], "f.pdf", 100)).toEqual({ nome: "f.pdf", expiraEm: 300 });
    expect(recursoPeloNome([{ nome: "f.pdf", expiraEm: 50 }], "f.pdf", 100)).toBeNull();
  });

  it("o seletor interceptado vale na mesma URL e geração da sessão, dentro de 2 min", () => {
    const sel = { url: "https://site/a", geracao: 3, alvo: "[data-nod-file]", em: 1_000 };
    const aqui = { url: "https://site/a", geracao: 3 };
    expect(seletorVale(sel, aqui, 1_000 + SELETOR_ARQUIVO_TTL_MS - 1)).toBe(true);
    expect(seletorVale(sel, aqui, 1_000 + SELETOR_ARQUIVO_TTL_MS)).toBe(false);
    expect(seletorVale(sel, { ...aqui, url: "https://site/b" }, 1_001)).toBe(false);
    expect(seletorVale(sel, { ...aqui, geracao: 4 }, 1_001)).toBe(false);
    expect(seletorVale(null, aqui, 1_001)).toBe(false);
  });

  it("chave privada pelo conteúdo; o manifesto torto não vira recurso; tamanho legível", () => {
    expect(cabecaTemChavePrivada("-----BEGIN OPENSSH " + PK + "-----\nabc")).toBe(true);
    expect(cabecaTemChavePrivada("-----BEGIN RSA " + PK + "-----")).toBe(true);
    expect(cabecaTemChavePrivada("-----BEGIN " + PK + "-----")).toBe(true);
    expect(cabecaTemChavePrivada("PuTTY-User-Key-File-3: ssh-ed25519")).toBe(true);
    expect(cabecaTemChavePrivada("-----BEGIN PUBLIC KEY-----")).toBe(false);
    const bom = { id: "3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", nome: "f.pdf", mime: "application/pdf", bytes: 3, sha256: "a".repeat(64), expiraEm: 1, origem: "download" };
    expect(lerManifesto(bom)).toEqual(bom);
    expect(lerManifesto({ ...bom, nome: "../etc/passwd" })).toBeNull();
    expect(lerManifesto({ ...bom, id: "../x" })).toBeNull();
    expect(lerManifesto({ ...bom, caminho: "/home/x" })).toEqual(bom);
    expect(tamanhoLegivel(820)).toBe("820 bytes");
    expect(tamanhoLegivel(12 * 1024)).toBe("12 KB");
    expect(tamanhoLegivel(3.4 * 1024 * 1024)).toBe("3,4 MB");
  });
});

describe("motor: download e PDF viram recurso", () => {
  it("baixar devolve id, mime pelos bytes, sha256 e validade; o arquivo fica 0600 numa pasta 0700, sem caminho no retorno", async () => {
    conteudos.push(Buffer.from("%PDF-1.4 fatura de dezembro"));
    const r = await motor().baixar(s, "@e3", "fatura.pdf");
    const rec = r.recurso!;
    expect(rec).toEqual({ id: expect.stringMatching(/^[0-9a-f-]{36}$/), nome: "fatura.pdf", mime: "application/pdf", bytes: 27, sha256: sha("%PDF-1.4 fatura de dezembro"), expiraEm: agora + RECURSO_TTL_MS, origem: "download" });
    expect(JSON.stringify(r)).not.toContain(dados);
    const dir = join(dados, pastaDoBot(A), "recursos");
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    expect((await stat(join(dir, rec.id))).mode & 0o777).toBe(0o600);
    expect((await stat(join(dir, `${rec.id}.json`))).mode & 0o777).toBe(0o600);
    expect(await readdir(join(dados, pastaDoBot(A), "arquivos"))).toEqual([]);
  });

  it("lerRecurso devolve fatias de 4 MiB e o hash; vencido, id torto ou de outro bot não abre", async () => {
    const grande = Buffer.alloc(RECURSO_FATIA_BYTES + 10, 7);
    conteudos.push(grande);
    const m = motor();
    const rec = (await m.baixar(s, "@e3", "grande.bin")).recurso!;
    const f1 = await m.lerRecurso!(s, rec.id, 0);
    expect(f1).toMatchObject({ total: grande.byteLength, sha256: sha(grande) });
    expect(Buffer.from(f1.base64, "base64").byteLength).toBe(RECURSO_FATIA_BYTES);
    const f2 = await m.lerRecurso!(s, rec.id, RECURSO_FATIA_BYTES);
    expect(Buffer.from(f2.base64, "base64").byteLength).toBe(10);
    await expect(m.lerRecurso!(s, rec.id, grande.byteLength)).rejects.toMatchObject({ motivo: "alvo_invalido" });
    await expect(m.lerRecurso!(s, "../../perfil/Default/Cookies", 0)).rejects.toMatchObject({ motivo: "alvo_invalido" });
    // Outro bot não tem esse recurso na pasta dele.
    await expect(m.lerRecurso!({ agenteId: OUTRO }, rec.id, 0)).rejects.toMatchObject({ motivo: "alvo_invalido" });
    agora += RECURSO_TTL_MS;
    await expect(m.lerRecurso!(s, rec.id, 0)).rejects.toMatchObject({ motivo: "alvo_invalido", detalhe: expect.stringMatching(/24 h/) });
  });

  it("XUM-54: baixar, PDF, envio e leitura de recurso esperam a operação em voo da mesma sessão (fila por aba)", async () => {
    let soltar!: () => void;
    const preso = new Promise<void>((r) => { soltar = r; });
    let prendeu!: () => void;
    const clicando = new Promise<void>((r) => { prendeu = r; });
    const vistos: string[] = [];
    const m = criarMotorAgentBrowser({ quietude: false, dados, segredo: SEGREDO, binario: "/bin/x", dirSocket: null, agora: () => agora, executor: async (p) => {
      if (p.args.includes(nomeDaSessao(SESSAO_IDENTIDADE))) return { codigo: 0, saida: ok({}), erro: "", estourou: false };
      vistos.push(p.args[0]!);
      if (p.args[0] === "click") { prendeu(); await preso; }
      return executor(p);
    } });
    conteudos.push(Buffer.from("%PDF-1.4 base"));
    const rec = (await m.baixar(s, "@e1", "base.pdf")).recurso!;
    vistos.length = 0;
    const clique = m.clicar(s, "@e2");
    await clicando;
    let leu = false;
    const leitura = m.lerRecurso!(s, rec.id, 0).then((f) => { leu = true; return f; });
    const outras = [m.baixar(s, "@e3", "outro.pdf"), m.pdf(s, "pagina"), m.enviarArquivo(s, "@e4", [rec.id])];
    // Sem a fila, a leitura do recurso termina e o download/PDF/upload chegam ao executor com o clique ainda em voo.
    await new Promise((r) => setTimeout(r, 100));
    expect(vistos).toEqual(["click"]);
    expect(leu).toBe(false);
    soltar();
    await clique;
    expect((await leitura).sha256).toBe(sha("%PDF-1.4 base"));
    await Promise.all(outras);
    // XUM-69: a operação seguinte ao clique pergunta uma vez se ele abriu uma janela do site (`dialog status`).
    expect(vistos).toEqual(["click", "dialog", "download", "pdf", "upload"]);
  });

  it("o arquivo trocado no disco depois do download não sai (tamanho diferente do manifesto)", async () => {
    conteudos.push(Buffer.from("%PDF-1.4 original"));
    const m = motor();
    const rec = (await m.baixar(s, "@e3", "f.pdf")).recurso!;
    await writeFile(join(dados, pastaDoBot(A), "recursos", rec.id), "%PDF-1.4 trocado por outro maior");
    await expect(m.lerRecurso!(s, rec.id, 0)).rejects.toMatchObject({ motivo: "recusado" });
  });

  it("a varredura tira o vencido e mantém o teto por bot", async () => {
    const m = criarMotorAgentBrowser({ dados, segredo: SEGREDO, binario: "/bin/agent-browser-falso", executor, dirSocket: null, agora: () => agora, maxRecursos: 3 });
    conteudos.push(Buffer.from("velho"));
    const velho = (await m.baixar(s, "@e1", "velho.txt")).recurso!;
    agora += RECURSO_TTL_MS + 1;
    const novos = [];
    for (let i = 0; i < 5; i++) { conteudos.push(Buffer.from(`n${i}`)); agora += 1; novos.push((await m.pdf(s, `p${i}`)).recurso!.id); }
    const dir = join(dados, pastaDoBot(A), "recursos");
    const nomes = await readdir(dir);
    expect(nomes.filter((n) => n.endsWith(".json")).map((n) => n.slice(0, -5)).sort()).toEqual(novos.slice(-3).sort());
    expect(RECURSOS_POR_BOT).toBe(50);
    expect(nomes).not.toContain(velho.id);
  });

  it("pela ponte: a máquina executa, o servidor confere a forma; recurso torto vira o formato antigo", async () => {
    conteudos.push(Buffer.from("%PDF-1.4 x"));
    const m = motor();
    const bruto = await executarOperacao(m, s, "baixar", ["@e3", "x.pdf"]);
    const lido = lerValor("baixar", JSON.parse(JSON.stringify(bruto))) as { recurso?: { id: string } };
    expect(lido.recurso?.id).toMatch(/^[0-9a-f-]{36}$/);
    const fatia = lerValor("lerRecurso", JSON.parse(JSON.stringify(await executarOperacao(m, s, "lerRecurso", [lido.recurso!.id, 0])))) as { base64: string };
    expect(Buffer.from(fatia.base64, "base64").toString()).toBe("%PDF-1.4 x");
    await expect(executarOperacao(m, s, "lerRecurso", ["../x", 0])).rejects.toMatchObject({ motivo: "alvo_invalido" });
    expect(lerValor("baixar", { nome: "x.pdf", bytes: 3, recurso: { id: "../x", caminho: "/etc" } })).toEqual({ nome: "x.pdf", bytes: 3 });
    expect(() => lerValor("lerRecurso", { total: 1, sha256: "z", base64: "AA==" })).toThrow(FalhaNavegador);
  });
});

describe("motor: upload por handle com staging privado", () => {
  it("o id de um download vai ao site como cópia privada com o nome original; o nome do download também serve", async () => {
    conteudos.push(Buffer.from("%PDF-1.4 contrato"));
    const m = motor();
    const rec = (await m.baixar(s, "@e3", "contrato.pdf")).recurso!;
    const enviados = await m.enviarArquivo(s, "[data-nod-file]", [rec.id]);
    expect(enviados).toEqual([{ nome: "contrato.pdf", bytes: 17, sha256: rec.sha256 }]);
    const up = comandos.find((c) => c[0] === "upload")!;
    expect(String(up[2]).endsWith("/contrato.pdf")).toBe(true);
    expect(String(up[2]).startsWith(join(dados, pastaDoBot(A), "envios"))).toBe(true);
    expect(await readFile(String(up[2]), "utf8")).toBe("%PDF-1.4 contrato");
    expect(await m.enviarArquivo(s, "[data-nod-file]", ["contrato.pdf"])).toEqual(enviados);
  });

  it("o recurso trocado no disco (mesmo tamanho) não vai ao site: o hash da cópia tem de ser o do manifesto", async () => {
    conteudos.push(Buffer.from("%PDF-1.4 original"));
    const m = motor();
    const rec = (await m.baixar(s, "@e3", "f.pdf")).recurso!;
    await writeFile(join(dados, pastaDoBot(A), "recursos", rec.id), "%PDF-1.4 trocado!");
    await expect(m.enviarArquivo(s, "input", [rec.id])).rejects.toMatchObject({ motivo: "recusado" });
    await expect(m.enviarArquivo(s, "input", ["f.pdf"])).rejects.toMatchObject({ motivo: "recusado" });
    expect(comandos.some((c) => c[0] === "upload")).toBe(false);
    expect(await readdir(join(dados, pastaDoBot(A), "envios"))).toEqual([]);
  });

  it("dois arquivos com o mesmo nome no mesmo envio não se sobrescrevem", async () => {
    conteudos.push(Buffer.from("um"), Buffer.from("dois"));
    const m = motor();
    const a = (await m.baixar(s, "@e1", "f.txt")).recurso!;
    const b = (await m.baixar(s, "@e2", "f.txt")).recurso!;
    const r = await m.enviarArquivo(s, "input", [a.id, b.id]) as { nome: string }[];
    expect(r.map((x) => x.nome)).toEqual(["f.txt", "f-2.txt"]);
  });

  it.each([
    ["fullchain com a chave depois de 9 KB de certificados", "-----BEGIN CERTIFICATE-----\n" + "A".repeat(9 * 1024) + "\n-----END CERTIFICATE-----\n-----BEGIN RSA " + PK + "-----\nMIIE\n-----END RSA " + PK + "-----\n"],
    ["chave PGP", "-----BEGIN PGP " + PK + " BLOCK-----\nlQOYBF\n-----END PGP " + PK + " BLOCK-----\n"],
    ["chave SSH2 (RFC 4716)", "---- BEGIN SSH2 ENCRYPTED " + PK + " ----\nP2/56w\n---- END SSH2 ENCRYPTED " + PK + " ----\n"],
    ["marcador partido na fronteira de 64 KiB", "x".repeat(65_536 - 20) + "-----BEGIN OPENSSH " + PK + "-----\nb3Bl\n"],
  ])("QA-336: recusa %s", async (_caso, conteudo) => {
    const raizBots = join(dados, "bots");
    await mkdir(join(raizBots, "Ada"), { recursive: true });
    await writeFile(join(raizBots, "Ada", "bundle.pem.txt"), conteudo);
    const m = motor(raizBots);
    await expect(m.enviarArquivo({ agenteId: A, pastaDoBot: "Ada" }, "input", ["bundle.pem.txt"])).rejects.toMatchObject({ motivo: "recusado", detalhe: expect.stringMatching(/chave privada/) });
    expect(comandos.some((c) => c[0] === "upload")).toBe(false);
  });

  it("recusa chave privada pelo conteúdo, mesmo com nome inocente, e não deixa staging", async () => {
    const raizBots = join(dados, "bots");
    await mkdir(join(raizBots, "Ada"), { recursive: true });
    await writeFile(join(raizBots, "Ada", "notas.txt"), "-----BEGIN OPENSSH " + PK + "-----\nb3BlbnNzaC1rZXk=\n");
    const m = motor(raizBots);
    await expect(m.enviarArquivo({ agenteId: A, pastaDoBot: "Ada" }, "input", ["notas.txt"])).rejects.toMatchObject({ motivo: "recusado", detalhe: expect.stringMatching(/chave privada/) });
    expect(comandos.some((c) => c[0] === "upload")).toBe(false);
    expect(await readdir(join(dados, pastaDoBot(A), "envios"))).toEqual([]);
  });

  it("o id vencido não envia; o upload que falha apaga a cópia; o staging velho e o de quem fechou somem", async () => {
    conteudos.push(Buffer.from("abc"));
    const m = motor();
    const rec = (await m.baixar(s, "@e1", "a.txt")).recurso!;
    const falhar: ExecutorProcesso = async (p) => (p.args[0] === "upload" ? { codigo: 1, saida: JSON.stringify({ success: false, data: null, error: "Element not found" }), erro: "", estourou: false } : executor(p));
    const quebrado = criarMotorAgentBrowser({ dados, segredo: SEGREDO, binario: "/bin/x", executor: falhar, dirSocket: null, agora: () => agora });
    await expect(quebrado.enviarArquivo(s, "input", [rec.id])).rejects.toMatchObject({ motivo: "alvo_invalido" });
    expect(await readdir(join(dados, pastaDoBot(A), "envios"))).toEqual([]);

    await m.enviarArquivo(s, "input", [rec.id]);
    const [pastaEnvio] = await readdir(join(dados, pastaDoBot(A), "envios"));
    const velho = new Date(agora - STAGING_TTL_MS - 1);
    await utimes(join(dados, pastaDoBot(A), "envios", pastaEnvio!), velho, velho);
    await m.enviarArquivo(s, "input", [rec.id]);
    expect(await readdir(join(dados, pastaDoBot(A), "envios"))).not.toContain(pastaEnvio);
    await m.fechar(s);
    expect(existsSync(join(dados, pastaDoBot(A), "envios"))).toBe(false);

    agora += RECURSO_TTL_MS;
    await expect(m.enviarArquivo(s, "input", [rec.id])).rejects.toMatchObject({ motivo: "alvo_invalido" });
  });

  it("o erro do agent-browser que ecoa o caminho do envio, do download ou do PDF chega sem o caminho do host", async () => {
    conteudos.push(Buffer.from("abc"));
    const rec = (await motor().baixar(s, "@e1", "a.txt")).recurso!;
    // O agent-browser repete o caminho que recebeu ("Failed to write <caminho>"); o erro longo é cortado no meio do caminho.
    const ecoa: ExecutorProcesso = async (p) => {
      const caminho = ["upload", "download"].includes(p.args[0]!) ? p.args[2]! : p.args[0] === "pdf" ? p.args[1]! : null;
      if (!caminho) return executor(p);
      const erro = `Failed to write ${caminho}: permission denied`;
      return { codigo: 1, saida: JSON.stringify({ success: false, data: null, error: p.args[0] === "pdf" ? `${"x".repeat(500 - 20)} ${caminho}` : erro }), erro: "", estourou: false };
    };
    const m = criarMotorAgentBrowser({ dados, segredo: SEGREDO, binario: "/bin/x", executor: ecoa, dirSocket: null, agora: () => agora });
    const falhas = await Promise.all([m.enviarArquivo(s, "input", [rec.id]), m.baixar(s, "@e2", "b.txt"), m.pdf(s, "pagina")].map((p) => p.then(() => null, (e: unknown) => e as FalhaNavegador)));
    for (const f of falhas) {
      expect(f).toBeInstanceOf(FalhaNavegador);
      expect(f!.detalhe).not.toContain(dados.slice(0, 8));
    }
    expect(falhas[0]!.detalhe).toContain("a pasta do navegador");
  });
});

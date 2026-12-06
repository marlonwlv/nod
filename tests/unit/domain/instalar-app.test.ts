import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { lerReferenciaGithub, nomeNaPilula, pacoteDoAppDto, permissoesParaGravar, prepararInstalacao, urlDoPacote } from "../../../src/domain/instalar-app.ts";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const inbox = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  formato: 1, tipo: "app", slug: "marlonwlv/inbox", nome: "Inbox", descricao: "Tudo o que os bots esperam de você.", autor: { nome: "Marlon" },
  versao: "1.0.0", nodMinimo: "1.0.0-rc.17", preco: { modelo: "gratis" },
  permissoes: [{ id: "conversa.ler", motivo: "Listar as perguntas." }, { id: "conversa.escrever", motivo: "Responder daqui." }, { id: "quadro.ler", motivo: "Ver as tarefas que perguntaram." }],
  apps_conectados: [], ferramentas: [], telas: [{ id: "principal", titulo: "Inbox", html: "<p>oi</p>" }], ...extra,
});

describe("ADA-351: a referência do repositório", () => {
  it("aceita dono/repo, a pasta e a URL do GitHub", () => {
    expect(lerReferenciaGithub("marlonwlv/nod-app-inbox")).toEqual({ dono: "marlonwlv", nome: "nod-app-inbox", pasta: null, repo: "marlonwlv/nod-app-inbox" });
    expect(lerReferenciaGithub("https://github.com/MarlonWLV/nod-app-inbox.git")?.repo).toBe("marlonwlv/nod-app-inbox");
    expect(lerReferenciaGithub("github.com/a/b/tree/main/apps/inbox")).toMatchObject({ pasta: "apps/inbox", repo: "a/b/apps/inbox" });
    expect(lerReferenciaGithub("a/b/nod-pacote.json")?.pasta).toBeNull();
  });
  it("recusa outro host, esquema, .. e lixo", () => {
    for (const t of ["https://gitlab.com/a/b", "file:///etc/passwd", "a/../b", "a/b/../../c", "a", "", "a b/c", "git@github.com:a/b", 42]) expect(lerReferenciaGithub(t)).toBeNull();
  });
  it("a URL é sempre a do raw do GitHub, branch padrão", () => {
    const r = lerReferenciaGithub("a/b/x");
    expect(r && urlDoPacote(r)).toBe("https://raw.githubusercontent.com/a/b/HEAD/x/nod-pacote.json");
  });
});

describe("ADA-351: preparar a instalação", () => {
  const o = { versaoNod: "1.0.0-rc.17", sha256 };
  it("o app de terceiro com tela passa, com o hash e as permissões em frase do nod", () => {
    const r = prepararInstalacao(inbox(), o);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.pronto.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(r.pronto.permissoes.map((p) => p.id)).toEqual(["conversa.escrever", "conversa.ler", "quadro.ler"]);
    expect(r.pronto.permissoes.find((p) => p.id === "conversa.ler")).toMatchObject({ motivo: "Listar as perguntas.", frase: expect.stringContaining("perguntas") });
  });
  it("recusa o que o passo 1 não instala, com a frase do motivo", () => {
    expect(prepararInstalacao({ ...inbox(), nodMinimo: "9.0.0" }, o)).toMatchObject({ ok: false, motivo: expect.stringContaining("9.0.0") });
    expect(prepararInstalacao(inbox({ preco: { modelo: "unico", centavos: 100, moeda: "BRL" } }), o)).toMatchObject({ ok: false, motivo: expect.stringContaining("pago") });
    expect(prepararInstalacao(inbox({ apps_conectados: [{ slug: "gmail", nivel: "ler", motivo: "x" }] }), o)).toMatchObject({ ok: false, motivo: expect.stringContaining("conector") });
    expect(prepararInstalacao(inbox({ extra: 1 }), o)).toMatchObject({ ok: false, motivo: expect.stringContaining("não é válido") });
    expect(prepararInstalacao({ ...inbox(), telas: [{ id: "principal", titulo: "x", html: "a".repeat(1100 * 1024) }] }, o)).toMatchObject({ ok: false, motivo: expect.stringContaining("KB") });
  });
});

describe("ADA-351: a página e a faixa de permissões", () => {
  const r = prepararInstalacao(inbox(), { versaoNod: "1.0.0-rc.17", sha256 });
  if (!r.ok) throw new Error("pacote de teste inválido");
  const { telas: _telas, ...manifesto } = r.pronto.pacote;
  it("a página só considera dadas as permissões que o pacote pede", () => {
    const dto = pacoteDoAppDto({ repo: "marlonwlv/nod-app-inbox", manifesto: manifesto as Record<string, unknown>, dadas: ["conversa.ler", "arquivos.ler"] });
    expect(dto).toMatchObject({ slug: "marlonwlv/inbox", versao: "1.0.0", autor: "Marlon", dadas: ["conversa.ler"] });
  });
  it("permitir só o que é pedido; responder já inclui ver", () => {
    expect(permissoesParaGravar(r.pronto.permissoes, ["conversa.escrever"], [])).toEqual(["conversa.escrever", "conversa.ler"]);
    expect(permissoesParaGravar(r.pronto.permissoes, ["arquivos.ler"], [])).toBeNull();
    expect(permissoesParaGravar(r.pronto.permissoes, [7], [])).toBeNull();
  });
  it("o nome na pílula cabe em 20", () => {
    expect(nomeNaPilula("Inbox")).toBe("Inbox");
    expect(nomeNaPilula("Um nome comprido demais para a pílula").length).toBeLessThanOrEqual(20);
  });
});

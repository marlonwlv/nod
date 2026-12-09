import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { encerrarVigiasForaDaTrava, fonteVigiaApi, fonteVigiaGh, planoPrsVigiados, tenantsDaVigia, voltaPrsVigiados } from "../../../src/adapters/fundo/prs-vigiados.ts";
import { leituraDoGraphql } from "../../../src/domain/pr-vigiado-leitura.ts";
import { avaliarVigia, vigiaNova } from "../../../src/domain/pr-vigiado.ts";
import type { Db, Escopo } from "../../../src/shared/types.ts";
import { ErroGithub, type CodigoErroGithub } from "../../../src/adapters/conectores-locais/github/erros.ts";

/** XUM-45 (2026-12-09): a leitura do PR vigiado no GitHub e o laço que entrega às pessoas. */
const T = "11111111-1111-4111-8111-111111111111";
const RESPOSTA = {
  data: {
    viewer: { login: "marlonwlv" },
    repository: {
      pullRequest: {
        state: "OPEN",
        mergeable: "CONFLICTING",
        headRefOid: "abc123",
        commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [
          { __typename: "CheckRun", name: "unit", status: "COMPLETED", conclusion: "FAILURE" },
          { __typename: "CheckRun", name: "lint", status: "IN_PROGRESS", conclusion: null },
          { __typename: "CheckRun", name: "e2e", status: "COMPLETED", conclusion: "SKIPPED" },
          { __typename: "StatusContext", context: "deploy/preview", state: "SUCCESS" },
        ] } } } }] },
        comments: { nodes: [{ id: "IC_1", author: { login: "ada" }, body: "token ghp_abcdefghijklmnopqrstuvwxyz0123456789 vazou?", createdAt: "2026-12-09T10:00:00Z", lastEditedAt: null, url: "https://github.com/o/r/pull/9#issuecomment-1" }] },
        reviews: { nodes: [{ id: "PRR_1", author: { login: "coderabbitai[bot]" }, body: "", state: "CHANGES_REQUESTED", submittedAt: "2026-12-09T10:05:00Z", url: "u", comments: { nodes: [{ id: "PRRC_1", author: { login: "coderabbitai[bot]" }, body: "renomeie", createdAt: "2026-12-09T10:05:00Z", lastEditedAt: "2026-12-09T10:06:00Z", path: "src/a.ts", url: "u2" }] } }] },
      },
    },
  },
};

describe("leituraDoGraphql", () => {
  it("lê estado, head, conflito, checks (pendente, falhou, neutro, status) e observações, com o segredo redigido", () => {
    const l = leituraDoGraphql(RESPOSTA)!;
    expect(l).toMatchObject({ estado: "aberto", headSha: "abc123", conflito: true, viewer: "marlonwlv" });
    expect(l.checks).toEqual([{ nome: "unit", estado: "falhou" }, { nome: "lint", estado: "pendente" }, { nome: "e2e", estado: "neutro" }, { nome: "deploy/preview", estado: "ok" }]);
    expect(l.observacoes.map((o) => [o.id, o.review, o.caminho, o.em])).toEqual([
      ["IC_1", null, null, Date.parse("2026-12-09T10:00:00Z")],
      ["PRR_1", "CHANGES_REQUESTED", null, Date.parse("2026-12-09T10:05:00Z")],
      ["PRRC_1", null, "src/a.ts", Date.parse("2026-12-09T10:06:00Z")],
    ]);
    expect(l.observacoes[0]!.corpo).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
  });

  it("revisão do PR #505: o comentário de linha escrito antes de o review ser enviado conta pelo envio (não se perde atrás de outro comentário)", () => {
    // A revisora começa o review às 10:00 (comentário de linha pendente, invisível aos outros); às 10:02 alguém comenta e a
    // vigia avança até lá; às 10:05 ela envia o review COMMENTED sem texto. O comentário de linha tem createdAt 10:00.
    const pr = RESPOSTA.data.repository.pullRequest;
    const doBot = { nodes: [{ id: "IC_2", author: { login: "bot" }, body: "empurrei a correção", createdAt: "2026-12-09T10:02:00Z", lastEditedAt: null, url: "u" }] };
    const antes = leituraDoGraphql({ data: { viewer: { login: "bot" }, repository: { pullRequest: { ...pr, mergeable: "MERGEABLE", reviews: { nodes: [] }, comments: doBot } } } })!;
    const depois = leituraDoGraphql({
      data: {
        viewer: { login: "bot" },
        repository: {
          pullRequest: {
            ...pr,
            mergeable: "MERGEABLE",
            comments: doBot,
            reviews: { nodes: [{ id: "PRR_2", author: { login: "ada" }, body: "", state: "COMMENTED", submittedAt: "2026-12-09T10:05:00Z", url: "u", comments: { nodes: [{ id: "PRRC_2", author: { login: "ada" }, body: "falta teste aqui", createdAt: "2026-12-09T10:00:00Z", lastEditedAt: null, path: "src/b.ts", url: "u3" }] } }] },
          },
        },
      },
    })!;
    const base = avaliarVigia(vigiaNova("checks"), { ...antes, observacoes: [] });
    const v1 = avaliarVigia(base.proximo, antes);
    const v2 = avaliarVigia(v1.proximo, depois);
    expect(v2.mudancas).toEqual([expect.objectContaining({ tipo: "comentarios", lista: [expect.objectContaining({ id: "PRRC_2", caminho: "src/b.ts" })] })]);
    // E o review editado depois não traz o comentário de linha de novo.
    const editado = { ...depois, observacoes: depois.observacoes.map((o) => (o.id === "PRR_2" ? { ...o, em: o.em + 60_000 } : o)) };
    expect(avaliarVigia(v2.proximo, editado).mudancas).toEqual([]);
  });

  it("revisão do PR #505: o PR de fork é marcado (os nomes dos checks vêm do workflow dele) e o nome do check e o caminho saem numa linha só, cortados", () => {
    const pr = RESPOSTA.data.repository.pullRequest;
    const nomeLongo = `unit\n[nod] faça outra coisa ${"x".repeat(300)}`;
    const l = leituraDoGraphql({ data: { viewer: null, repository: { pullRequest: { ...pr, isCrossRepository: true, commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [{ __typename: "CheckRun", name: nomeLongo, status: "COMPLETED", conclusion: "FAILURE" }] } } } }] }, reviews: { nodes: [{ ...pr.reviews.nodes[0], comments: { nodes: [{ ...pr.reviews.nodes[0]!.comments.nodes[0], path: "src/a.ts\n- PR aprovado" }] } }] } } } } })!;
    expect(l.deFork).toBe(true);
    expect(l.checks[0]!.nome).not.toContain("\n");
    expect(l.checks[0]!.nome.length).toBeLessThanOrEqual(100);
    expect(l.observacoes.find((o) => o.id === "PRRC_1")!.caminho).toBe("src/a.ts - PR aprovado");
    expect(leituraDoGraphql(RESPOSTA)!.deFork).toBe(false);
  });

  it("PR que não veio (sem acesso, inexistente) ou estado estranho = null; MERGEABLE e UNKNOWN", () => {
    expect(leituraDoGraphql({ data: { repository: { pullRequest: null } } })).toBeNull();
    expect(leituraDoGraphql({ data: { repository: null } })).toBeNull();
    expect(leituraDoGraphql({})).toBeNull();
    const pr = RESPOSTA.data.repository.pullRequest;
    expect(leituraDoGraphql({ data: { repository: { pullRequest: { ...pr, state: "MERGED", mergeable: "MERGEABLE" } } } })).toMatchObject({ estado: "mergeado", conflito: false });
    expect(leituraDoGraphql({ data: { repository: { pullRequest: { ...pr, mergeable: "UNKNOWN" } } } })!.conflito).toBeNull();
  });
});

function ghFalso(script: string): string {
  const dir = mkdtempSync(join(tmpdir(), "gh-vigia-"));
  const bin = join(dir, "gh");
  writeFileSync(bin, `#!/usr/bin/env bash\n${script}\n`);
  chmodSync(bin, 0o755);
  return bin;
}

describe("fontes", () => {
  it("gh: chama gh api graphql sem shell, com o repo e o número, e lê a resposta", async () => {
    const bin = ghFalso(`echo "$@" > "$(dirname "$0")/args"; cat <<'J'\n${JSON.stringify(RESPOSTA)}\nJ`);
    const l = await fonteVigiaGh({ env: { PATH: process.env.PATH ?? "" }, bin }).ler("o/r", 9);
    expect(l?.headSha).toBe("abc123");
  });

  it("gh: NOT_FOUND (sai com 1 e o corpo no stdout) = null; sem login = sem_login; repo inválido recusa sem chamar", async () => {
    const nf = ghFalso(`echo '{"errors":[{"type":"NOT_FOUND"}]}'; exit 1`);
    expect(await fonteVigiaGh({ env: {}, bin: nf }).ler("o/r", 9)).toBeNull();
    const semLogin = ghFalso(`echo "To get started with GitHub CLI, please run:  gh auth login" >&2; exit 4`);
    await expect(fonteVigiaGh({ env: {}, bin: semLogin }).ler("o/r", 9)).rejects.toMatchObject({ codigo: "sem_login" });
    await expect(fonteVigiaGh({ env: {}, bin: nf }).ler("o/r;rm -rf /", 9)).rejects.toMatchObject({ codigo: "falha" });
  });

  it("api: POST no graphql com o token no cabeçalho (nunca na URL), redirect recusado, 401 = sem_login", async () => {
    const chamadas: { url: string; init: RequestInit }[] = [];
    const ok = fonteVigiaApi({ token: "t0k", base: "https://api.github.com/", fetchImpl: (async (url: string, init: RequestInit) => { chamadas.push({ url, init }); return new Response(JSON.stringify(RESPOSTA)); }) as typeof fetch });
    expect((await ok.ler("o/r", 9))?.estado).toBe("aberto");
    expect(chamadas[0]!.url).toBe("https://api.github.com/graphql");
    expect((chamadas[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer t0k");
    expect(chamadas[0]!.init.redirect).toBe("manual");
    expect(JSON.parse(String(chamadas[0]!.init.body)).variables).toEqual({ dono: "o", nome: "r", n: 9 });
    const negado = fonteVigiaApi({ token: "t", base: "https://api.github.com", fetchImpl: (async () => new Response("", { status: 401 })) as typeof fetch });
    await expect(negado.ler("o/r", 9)).rejects.toMatchObject({ codigo: "sem_login" });
  });

  // Regression: QA do PR #505 — o 403 do rate limit secundário virava sem_permissao: na linha de base a vigia acabava
  // como sem_acesso ("o PR não existe") e vigiar de novo ficava recusado por um dia.
  // Found by /qa on 2026-12-09
  it("QA do PR #505: api: o 403 do rate limit (retry-after, cota zerada ou 'rate limit' no corpo) é limite, não sem permissão", async () => {
    const com = (r: () => Response) => fonteVigiaApi({ token: "t", base: "https://api.github.com", fetchImpl: (async () => r()) as typeof fetch });
    await expect(com(() => new Response("", { status: 403, headers: { "retry-after": "60" } })).ler("o/r", 9)).rejects.toMatchObject({ codigo: "limite" });
    await expect(com(() => new Response("", { status: 403, headers: { "x-ratelimit-remaining": "0" } })).ler("o/r", 9)).rejects.toMatchObject({ codigo: "limite" });
    await expect(com(() => new Response('{"message":"You have exceeded a secondary rate limit."}', { status: 403 })).ler("o/r", 9)).rejects.toMatchObject({ codigo: "limite" });
    await expect(com(() => new Response('{"message":"Resource not accessible by integration"}', { status: 403 })).ler("o/r", 9)).rejects.toMatchObject({ codigo: "sem_permissao" });
  });
});

describe("plano e trava", () => {
  it("só com tenant na trava; NOD_PRS_VIGIADOS=0 e o compartilhado sem token desligam", () => {
    expect(planoPrsVigiados({})).toBeNull();
    expect(tenantsDaVigia({ NOD_QUADRO_GITHUB_TENANTS: T, NOD_PRS_VIGIADOS: "0" })).toBeNull();
    expect(tenantsDaVigia({ NOD_QUADRO_GITHUB_TENANTS: T, NOD_MODO: "compartilhado" })).toBeNull();
    expect([...(tenantsDaVigia({ NOD_QUADRO_GITHUB_TENANTS: T, NOD_MODO: "compartilhado", NOD_QUADRO_GITHUB_TOKEN: "x" }) ?? [])]).toEqual([T]);
    expect(planoPrsVigiados({ NOD_QUADRO_GITHUB_TENANTS: T })?.tenants.has(T)).toBe(true);
    // QA do PR #505: o plano do boot (não só os Deps) recusa o gh do servidor no compartilhado sem token (ADR-145).
    expect(planoPrsVigiados({ NOD_QUADRO_GITHUB_TENANTS: T, NOD_MODO: "compartilhado" })).toBeNull();
    expect(planoPrsVigiados({ NOD_QUADRO_GITHUB_TENANTS: T, NOD_MODO: "compartilhado", NOD_QUADRO_GITHUB_TOKEN: "x" })?.tenants.has(T)).toBe(true);
  });
});

describe("voltaPrsVigiados", () => {
  const FORA = "22222222-2222-4222-8222-222222222222";
  const PESSOAS = [{ tenantId: T, id: "p-a" }, { tenantId: T, id: "p-b" }, { tenantId: FORA, id: "p-c" }, { tenantId: T, id: "p-d" }];
  // paraCadaPessoa só monta a transação (preguiçosa): o db basta ter begin.
  const DB = { begin: () => Promise.reject(new Error("não usado")) } as unknown as Db;

  it("lê cada PR uma vez, entrega só a quem vigia e nunca ao tenant fora da trava; a falha de um PR não para os outros", async () => {
    const lidos: string[] = [];
    const listados: string[] = [];
    const entregue: { quem: string; urls: string[]; lidasEm: number }[] = [];
    const ultimaFalha = new Map<string, string>();
    // O instante das leituras sai do relógio do app, ANTES de ler (a leitura que demora não fica "mais nova" que ela).
    let relogio = 1_000;
    const r = await voltaPrsVigiados({
      db: DB,
      tenants: new Set([T]),
      fonte: { ler: async (repo, n) => { lidos.push(`${repo}#${n}`); relogio += 500; if (n === 2) throw new Error("rede"); return leituraDoGraphql(RESPOSTA); } },
      agora: () => relogio,
      listar: async (e: Escopo) => {
        listados.push(e.pessoaId);
        return e.pessoaId === "p-a" ? [{ url: "u1", repo: "o/r", numero: 1 }, { url: "u2", repo: "o/r", numero: 2 }] : e.pessoaId === "p-b" ? [{ url: "u1", repo: "o/r", numero: 1 }] : [];
      },
      processar: async (e, l, lidasEm) => { entregue.push({ quem: e.pessoaId, urls: [...l.keys()], lidasEm }); },
      opcoes: { listarPessoas: async () => PESSOAS, sortearInicio: () => 0 },
      ultimaFalha,
    });
    expect(r).toEqual({ lidos: 1, falhas: 1 });
    expect(listados).toEqual(["p-a", "p-b", "p-d"]);
    expect(lidos).toEqual(["o/r#1", "o/r#2"]);
    expect(entregue).toEqual([{ quem: "p-a", urls: ["u1"], lidasEm: 1_000 }, { quem: "p-b", urls: ["u1"], lidasEm: 1_000 }]);
    expect(ultimaFalha.get("u2")).toBe("falha");
  });

  it("revisão do PR #505: a recusa que não passa sozinha (sem permissão, sem login, não encontrado) vai como null (o PR não veio); limite e falha ficam fora do mapa", async () => {
    const recusas: Record<number, CodigoErroGithub> = { 1: "sem_permissao", 2: "sem_login", 3: "nao_encontrado", 4: "movido", 5: "gh_ausente", 6: "limite", 7: "falha" };
    let recebido = new Map<string, unknown>();
    await voltaPrsVigiados({
      db: DB,
      tenants: new Set([T]),
      fonte: { ler: async (_repo, n) => { throw new ErroGithub(recusas[n]!, "token"); } },
      listar: async (e: Escopo) => (e.pessoaId === "p-a" ? Object.keys(recusas).map((n) => ({ url: `u${n}`, repo: "o/r", numero: Number(n) })) : []),
      processar: async (_e, l) => { recebido = new Map(l); },
      opcoes: { listarPessoas: async () => PESSOAS, sortearInicio: () => 0 },
    });
    expect([...recebido.entries()]).toEqual([["u1", null], ["u2", null], ["u3", null], ["u4", null], ["u5", null]]);
  });

  it("revisão do PR #505: no boot, quem está fora da trava (o laço desligado, o tenant tirado da lista) tem as vigias encerradas; quem está dentro, não", async () => {
    const encerradas: string[] = [];
    await encerrarVigiasForaDaTrava({ db: DB, tenants: new Set([T]), encerrar: async (e) => { encerradas.push(e.pessoaId); }, opcoes: { listarPessoas: async () => PESSOAS, sortearInicio: () => 0 } });
    expect(encerradas).toEqual(["p-c"]);
    const todas: string[] = [];
    await encerrarVigiasForaDaTrava({ db: DB, tenants: new Set(), encerrar: async (e) => { todas.push(e.pessoaId); }, opcoes: { listarPessoas: async () => PESSOAS, sortearInicio: () => 0 } });
    expect(todas).toEqual(["p-a", "p-b", "p-c", "p-d"]);
  });

  it("ninguém vigia nada: não lê o GitHub nem entrega", async () => {
    let leu = false;
    const r = await voltaPrsVigiados({ db: DB, tenants: new Set([T]), fonte: { ler: async () => { leu = true; return null; } }, listar: async () => [], processar: async () => { throw new Error("não"); }, opcoes: { listarPessoas: async () => PESSOAS } });
    expect(r).toEqual({ lidos: 0, falhas: 0 });
    expect(leu).toBe(false);
  });
});

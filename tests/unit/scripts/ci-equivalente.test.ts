import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CHECKS_OBRIGATORIOS, decidir, lerFatos, type Fatos, type JobDoRun, type RunDoCi } from "../../../scripts/ci/ci-equivalente.ts";

const raiz = fileURLToPath(new URL("../../..", import.meta.url));
const SHA = "a".repeat(40);
const HEAD = "b".repeat(40);

const jobsVerdes = (): JobDoRun[] => [
  ...CHECKS_OBRIGATORIOS.map((name) => ({ name, conclusion: "success" })),
  { name: "equivalente", conclusion: "skipped" },
  { name: "windows", conclusion: "skipped" },
  { name: "navegador 1/2", conclusion: "success" },
];
const run = (extra: Partial<RunDoCi> = {}): RunDoCi => ({ id: 7, path: ".github/workflows/ci.yml", event: "pull_request", status: "completed", conclusion: "success", head_sha: HEAD, ...extra });

function fatos(extra: Partial<Fatos> = {}): Fatos {
  return {
    sha: SHA,
    arvoreDoCommit: "t1",
    prs: [{ number: 42, merged_at: "2026-12-02T03:00:00Z", merge_commit_sha: SHA, base: { ref: "main" }, head: { sha: HEAD } }],
    arvoreDoHead: "t1",
    headContemPai: true,
    runs: [run()],
    jobs: { 7: jobsVerdes() },
    ...extra,
  };
}

describe("ci-equivalente: a CI da main só pula com a CI do PR provando o mesmo código", () => {
  it("merge squash de um PR em dia com a main, com a CI do head verde: dispensa", () => {
    expect(decidir(fatos())).toMatchObject({ dispensar: true, pr: 42, run: 7 });
  });

  it("a árvore do merge difere do head (a main andou depois da CI do PR): roda", () => {
    expect(decidir(fatos({ arvoreDoHead: "t0" }))).toMatchObject({ dispensar: false, pr: 42 });
    expect(decidir(fatos({ arvoreDoHead: null })).dispensar).toBe(false);
    expect(decidir(fatos({ arvoreDoCommit: null })).dispensar).toBe(false);
  });

  it("push direto, revert ou PR que não é deste merge: roda", () => {
    expect(decidir(fatos({ prs: [] })).dispensar).toBe(false);
    const pr = fatos().prs[0]!;
    expect(decidir(fatos({ prs: [{ ...pr, merged_at: null }] })).dispensar).toBe(false);
    expect(decidir(fatos({ prs: [{ ...pr, merge_commit_sha: "c".repeat(40) }] })).dispensar).toBe(false);
    expect(decidir(fatos({ prs: [{ ...pr, base: { ref: "rebuild/x" } }] })).dispensar).toBe(false);
    // dois PRs dizendo que são este merge: ambíguo, roda
    expect(decidir(fatos({ prs: [pr, { ...pr, number: 43 }] })).dispensar).toBe(false);
  });

  it("a árvore bate mas o head não contém a main de antes do merge (a CI do PR testou outra base): roda", () => {
    // O run de pull_request testa o merge do head com a main DA HORA do run. Com um revert na main entre o run e o merge,
    // o squash pode ter a árvore do head sem que esse código, sozinho, tenha passado na CI.
    expect(decidir(fatos({ headContemPai: false }))).toMatchObject({ dispensar: false, pr: 42 });
    expect(decidir(fatos({ headContemPai: null })).dispensar).toBe(false);
  });

  it("o run do PR rascunho (tudo skipped, conclusão success) não vale", () => {
    const pulados = jobsVerdes().map((j) => ({ ...j, conclusion: "skipped" }));
    expect(decidir(fatos({ jobs: { 7: pulados } })).dispensar).toBe(false);
  });

  it("cada obrigatório tem de ter passado; um job falho ou cancelado derruba, mesmo com a conclusão do run success", () => {
    for (const nome of CHECKS_OBRIGATORIOS) {
      expect(decidir(fatos({ jobs: { 7: jobsVerdes().filter((j) => j.name !== nome) } })).dispensar).toBe(false);
    }
    for (const conclusion of ["failure", "cancelled", "timed_out", null]) {
      expect(decidir(fatos({ jobs: { 7: [...jobsVerdes(), { name: "windows", conclusion }] } })).dispensar).toBe(false);
    }
    expect(decidir(fatos({ jobs: {} })).dispensar).toBe(false);
  });

  it("o run tem de ser do ci.yml, de pull_request, completo e verde, no head do PR", () => {
    for (const extra of [{ path: ".github/workflows/outro.yml" }, { event: "push" }, { status: "in_progress" }, { conclusion: "failure" }, { head_sha: "d".repeat(40) }]) {
      expect(decidir(fatos({ runs: [run(extra)] })).dispensar).toBe(false);
    }
    // um run vermelho e um verde no mesmo head (o rerun): vale o verde
    expect(decidir(fatos({ runs: [run({ id: 6, conclusion: "failure" }), run()], jobs: { 6: [], 7: jobsVerdes() } })).dispensar).toBe(true);
  });

  it("lerFatos: a API que falha vira 'não sei' e a decisão roda a suíte", async () => {
    const falha = (async () => new Response("{}", { status: 500 })) as unknown as typeof fetch;
    const f = await lerFatos("marlonwlv/nod", SHA, "x", falha);
    expect(f).toMatchObject({ arvoreDoCommit: null, prs: [] });
    expect(decidir(f).dispensar).toBe(false);
  });

  it("lerFatos: monta os fatos pelos endpoints certos", async () => {
    const pedidos: string[] = [];
    const PAI = "e".repeat(40);
    const respostas: Record<string, unknown> = {
      [`git/commits/${SHA}`]: { tree: { sha: "t1" }, parents: [{ sha: PAI }] },
      [`commits/${SHA}/pulls`]: fatos().prs,
      [`git/commits/${HEAD}`]: { tree: { sha: "t1" } },
      [`compare/${PAI}...${HEAD}?per_page=1`]: { status: "ahead" },
      [`actions/workflows/ci.yml/runs?event=pull_request&head_sha=${HEAD}&per_page=20`]: { workflow_runs: [run()] },
      "actions/runs/7/jobs?per_page=100": { jobs: jobsVerdes() },
    };
    const buscarCom = (r: Record<string, unknown>) =>
      (async (url: string) => {
        const caminho = url.replace("https://api.github.com/repos/marlonwlv/nod/", "");
        pedidos.push(caminho);
        return caminho in r ? Response.json(r[caminho]) : new Response("{}", { status: 404 });
      }) as unknown as typeof fetch;
    const f = await lerFatos("marlonwlv/nod", SHA, "x", buscarCom(respostas));
    expect(decidir(f)).toMatchObject({ dispensar: true, pr: 42, run: 7 });
    expect(pedidos).toEqual(Object.keys(respostas));
    // O head que não contém o pai (a main andou, ou um revert) ou a comparação que falha: roda.
    for (const status of ["diverged", "behind"]) {
      const g = await lerFatos("marlonwlv/nod", SHA, "x", buscarCom({ ...respostas, [`compare/${PAI}...${HEAD}?per_page=1`]: { status } }));
      expect(decidir(g).dispensar, status).toBe(false);
    }
    const semCompare = { ...respostas };
    delete semCompare[`compare/${PAI}...${HEAD}?per_page=1`];
    expect(decidir(await lerFatos("marlonwlv/nod", SHA, "x", buscarCom(semCompare))).dispensar).toBe(false);
    expect(decidir(await lerFatos("marlonwlv/nod", SHA, "x", buscarCom({ ...respostas, [`git/commits/${SHA}`]: { tree: { sha: "t1" }, parents: [] } }))).dispensar).toBe(false);
  });

  it("os checks obrigatórios são jobs do ci.yml, e todo job da suíte depende do `equivalente`", () => {
    const ci = readFileSync(`${raiz}/.github/workflows/ci.yml`, "utf8");
    for (const nome of CHECKS_OBRIGATORIOS) {
      const id = nome.startsWith("e2e ") ? "concorrencia" : nome;
      expect(ci, nome).toMatch(new RegExp(`^  ${id}:`, "m"));
    }
    expect(ci).toMatch(/name: e2e \$\{\{ matrix\.fatia \}\}\/2/);
    // Os jobs de topo (os que não dependem de outro job da suíte) pulam com a dispensa; os outros herdam o pulo.
    const jobs = [...ci.slice(ci.indexOf("\njobs:\n")).matchAll(/^ {2}([a-z-]+):\n((?: {4}.*\n|\n)*)/gm)].map((m) => ({ id: m[1]!, corpo: m[2]! }));
    const suite = jobs.filter((j) => j.id !== "equivalente");
    expect(suite.length).toBeGreaterThan(8);
    for (const j of suite) {
      const needs = /^ {4}needs: (.*)$/m.exec(j.corpo)?.[1] ?? "";
      const dependeDeOutro = needs.replace("equivalente", "").match(/[a-z]/);
      if (dependeDeOutro) continue;
      expect(needs, j.id).toContain("equivalente");
      expect(j.corpo, j.id).toContain("needs.equivalente.outputs.dispensar != 'true'");
    }
  });

  it("todo job com `needs` traz uma função de status no `if`: o `equivalente` pulado no PR não pode pular a cadeia", () => {
    // No PR, no manual e no noturno o `equivalente` fica `skipped`. Sem `!cancelled()`/`always()` o `if` ganha um
    // `success()` implícito, que olha a cadeia INTEIRA de `needs` (docs do Actions: "a failure or skip applies to all jobs
    // in the dependency chain"; actions/runner#491): o desktop-smoke e o windows pulavam em todo PR, mesmo com o filtro
    // dizendo roda=true. Quem depende de um job que pode pular confere o `result` dele.
    const ci = readFileSync(`${raiz}/.github/workflows/ci.yml`, "utf8");
    const jobs = [...ci.slice(ci.indexOf("\njobs:\n")).matchAll(/^ {2}([a-z-]+):\n((?: {4}.*\n|\n)*)/gm)].map((m) => ({ id: m[1]!, corpo: m[2]! }));
    const comNeeds = jobs.filter((j) => /^ {4}needs: /m.test(j.corpo));
    expect(comNeeds.map((j) => j.id)).toEqual(expect.arrayContaining(["desktop-smoke", "windows", "navegador"]));
    for (const j of comNeeds) {
      const se = /^ {4}if: (.*)$/m.exec(j.corpo)?.[1] ?? "";
      expect(se, j.id).toMatch(/!cancelled\(\)|always\(\)/);
      const deps = (/^ {4}needs: (.*)$/m.exec(j.corpo)?.[1] ?? "").replace(/[[\]]/g, "").split(",").map((d) => d.trim()).filter((d) => d && d !== "equivalente");
      // Um `needs` além do equivalente: o `if` (ou um passo, como o `navegador`) tem de exigir o sucesso dele.
      for (const d of deps) expect(j.corpo, `${j.id} → ${d}`).toContain(`needs.${d}.result`);
    }
  });
});

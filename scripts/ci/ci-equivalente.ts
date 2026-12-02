/**
 * definido em 2026-12-02 ("CI só no lançamento", aprovado pelo Marlon): uma CI por lançamento. No push à `main`, o job
 * `equivalente` do ci.yml roda este script; se ele prova que o commit é o merge squash de um PR cuja CI passou com
 * exatamente o mesmo código, os jobs da suíte pulam, o run do `ci` fecha verde em segundos e o `deploy.yml` segue. Sem
 * prova, a suíte roda inteira na `main`, como antes.
 *
 * A prova (todas as condições, pela API do GitHub, com o GITHUB_TOKEN só de leitura):
 *   1. o commit da `main` é o `merge_commit_sha` de UM PR mesclado na `main` (push direto, revert pela tela ou merge
 *      de fora do PR não passam);
 *   2. a árvore do commit é IGUAL à árvore do head do PR E o head CONTÉM o pai do commit (a `main` de antes do merge):
 *      o PR estava em dia com a `main` no merge, então o squash é byte a byte o código que a CI do PR testou (a CI do PR
 *      roda no merge do head com a `main` da hora do run; com o head já contendo essa `main`, os dois têm a mesma
 *      árvore). Se a `main` andou depois da CI do PR, a suíte roda. Só a árvore não basta: com um revert na `main` entre
 *      o run e o merge, o squash tem a árvore do head, mas a CI testou o head junto com o que o revert tirou;
 *   3. um run do workflow `ci` (.github/workflows/ci.yml) de `pull_request` para esse head terminou `success`, com
 *      cada check obrigatório da proteção da `main` em `success` (não `skipped`: o run do PR rascunho pula tudo e também
 *      fecha `success`) e nenhum job fora de `success`/`skipped` (os filtrados, windows e desktop, podem pular).
 *
 * Falha da API, resposta estranha ou qualquer dúvida = `dispensar=false` (a suíte roda). O script nunca sai com erro:
 * o pior caso é a CI de sempre.
 */
import { appendFileSync } from "node:fs";

/** Os checks obrigatórios da proteção da `main` (Settings → Branches). O teste confere que cada um é um job do ci.yml. */
export const CHECKS_OBRIGATORIOS = ["lint-typecheck", "unit", "integracao", "e2e 1/2", "e2e 2/2", "navegador", "gitleaks"] as const;

export const WORKFLOW_DO_CI = ".github/workflows/ci.yml";

export type PrDoCommit = { number: number; merged_at: string | null; merge_commit_sha: string | null; base: { ref: string }; head: { sha: string } };
export type RunDoCi = { id: number; path: string; event: string; status: string; conclusion: string | null; head_sha: string; html_url?: string };
export type JobDoRun = { name: string; conclusion: string | null };

export type Fatos = {
  sha: string;
  arvoreDoCommit: string | null;
  prs: PrDoCommit[];
  arvoreDoHead: string | null;
  /** O head do PR contém o pai do commit (compare pai...head = ahead/identical); null = não deu para saber. */
  headContemPai: boolean | null;
  runs: RunDoCi[];
  jobs: Record<number, JobDoRun[]>;
};

export type Decisao = { dispensar: boolean; motivo: string; pr?: number; run?: number };

/** O PR mesclado na `main` cujo squash é este commit (exatamente um). */
export function prDoMerge(sha: string, prs: PrDoCommit[]): PrDoCommit | null {
  const casam = prs.filter((p) => p.merged_at && p.merge_commit_sha === sha && p.base.ref === "main");
  return casam.length === 1 ? casam[0]! : null;
}

/** O run do PR vale como a CI da `main` só se cada obrigatório passou de fato e nada falhou ou foi cancelado. */
export function runCompleto(run: RunDoCi, jobs: JobDoRun[] | undefined): boolean {
  if (run.path !== WORKFLOW_DO_CI || run.event !== "pull_request" || run.status !== "completed" || run.conclusion !== "success") return false;
  if (!jobs || jobs.length === 0) return false;
  if (jobs.some((j) => j.conclusion !== "success" && j.conclusion !== "skipped")) return false;
  return CHECKS_OBRIGATORIOS.every((nome) => jobs.some((j) => j.name === nome && j.conclusion === "success"));
}

export function decidir(f: Fatos): Decisao {
  const pr = prDoMerge(f.sha, f.prs);
  if (!pr) return { dispensar: false, motivo: "o commit não é o merge squash de um PR na main (push direto, revert ou PR não achado)" };
  if (!f.arvoreDoCommit || !f.arvoreDoHead) return { dispensar: false, motivo: `não li a árvore do commit ou do head do PR #${pr.number}`, pr: pr.number };
  if (f.arvoreDoCommit !== f.arvoreDoHead) return { dispensar: false, motivo: `a árvore do merge difere do head do PR #${pr.number}: o PR não estava em dia com a main`, pr: pr.number };
  if (f.headContemPai !== true) return { dispensar: false, motivo: `o head do PR #${pr.number} não contém a main de antes do merge (ou não deu para conferir): a CI do PR testou outra base`, pr: pr.number };
  const run = f.runs.filter((r) => r.head_sha === pr.head.sha).find((r) => runCompleto(r, f.jobs[r.id]));
  if (!run) return { dispensar: false, motivo: `nenhum run do ci do PR #${pr.number} no head ${pr.head.sha.slice(0, 9)} passou com todos os obrigatórios`, pr: pr.number };
  return { dispensar: true, motivo: `o PR #${pr.number} passou na CI (run ${run.id}) com a mesma árvore deste commit`, pr: pr.number, run: run.id };
}

/** Lê os fatos pela API REST. Cada leitura que falha vira "não sei" (null ou lista vazia), e a decisão roda a suíte. */
export async function lerFatos(repo: string, sha: string, token: string, buscar: typeof fetch = fetch): Promise<Fatos> {
  const api = async <T>(caminho: string): Promise<T | null> => {
    const r = await buscar(`https://api.github.com/repos/${repo}/${caminho}`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
    });
    return r.ok ? ((await r.json()) as T) : null;
  };
  const commit = await api<{ tree: { sha: string }; parents?: { sha: string }[] }>(`git/commits/${sha}`);
  const prs = (await api<PrDoCommit[]>(`commits/${sha}/pulls`)) ?? [];
  const pr = prDoMerge(sha, prs);
  const fatos: Fatos = { sha, arvoreDoCommit: commit?.tree.sha ?? null, prs, arvoreDoHead: null, headContemPai: null, runs: [], jobs: {} };
  if (!pr) return fatos;
  fatos.arvoreDoHead = (await api<{ tree: { sha: string } }>(`git/commits/${pr.head.sha}`))?.tree.sha ?? null;
  // O primeiro pai do squash (ou do merge commit) é a main de antes do merge. "ahead"/"identical" = o head a contém.
  const pai = commit?.parents?.[0]?.sha;
  if (pai) {
    const comparacao = await api<{ status: string }>(`compare/${pai}...${pr.head.sha}?per_page=1`);
    fatos.headContemPai = comparacao ? comparacao.status === "ahead" || comparacao.status === "identical" : null;
  }
  const runs = await api<{ workflow_runs: RunDoCi[] }>(`actions/workflows/ci.yml/runs?event=pull_request&head_sha=${pr.head.sha}&per_page=20`);
  fatos.runs = runs?.workflow_runs ?? [];
  for (const run of fatos.runs.filter((r) => r.conclusion === "success")) {
    fatos.jobs[run.id] = (await api<{ jobs: JobDoRun[] }>(`actions/runs/${run.id}/jobs?per_page=100`))?.jobs ?? [];
  }
  return fatos;
}

async function principal(): Promise<void> {
  const { GITHUB_REPOSITORY: repo, GITHUB_SHA: sha, GITHUB_TOKEN: token, GITHUB_OUTPUT: saida, GITHUB_STEP_SUMMARY: resumo } = process.env;
  let decisao: Decisao;
  try {
    if (!repo || !sha || !token) throw new Error("faltam GITHUB_REPOSITORY, GITHUB_SHA ou GITHUB_TOKEN");
    // A associação commit → PR pode chegar alguns segundos depois do push: três leituras, 10 s entre elas.
    for (let tentativa = 1; ; tentativa++) {
      decisao = decidir(await lerFatos(repo, sha, token));
      if (decisao.pr !== undefined || tentativa === 3) break;
      await new Promise((r) => setTimeout(r, 10_000));
    }
  } catch (e) {
    decisao = { dispensar: false, motivo: `erro ao conferir (${(e as Error).message}); a suíte roda` };
  }
  const linha = decisao.dispensar ? `CI da main dispensada: ${decisao.motivo}.` : `CI da main roda inteira: ${decisao.motivo}.`;
  process.stdout.write(`${linha}\n`);
  if (saida) appendFileSync(saida, `dispensar=${decisao.dispensar}\n`);
  if (resumo) appendFileSync(resumo, `### Uma CI por lançamento\n\n${linha}\n`);
}

if (process.argv[1]?.endsWith("ci-equivalente.ts")) await principal();

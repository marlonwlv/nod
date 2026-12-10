import { redigirSegredos } from "./segredos.ts";
import type { CheckLido, EstadoCheck, LeituraPrVigiado, ObservacaoLida } from "./pr-vigiado.ts";

/**
 * A leitura de um PR vigiado no GitHub (definido em 2026-12-09, XUM-45): uma consulta GraphQL só, a mesma pelo token do
 * servidor (fetch) e pelo `gh api graphql` da máquina. Puro: quem chama é o adaptador (src/adapters/fundo/prs-vigiados.ts).
 * Corpo de comentário é dado de fora: entra redigido (redigirSegredos) e cortado; título e corpo do PR nem são pedidos.
 */
export const CONSULTA_PR_VIGIADO = `query($dono:String!,$nome:String!,$n:Int!){viewer{login}repository(owner:$dono,name:$nome){pullRequest(number:$n){state mergeable isCrossRepository headRefOid commits(last:1){nodes{commit{statusCheckRollup{contexts(first:100){nodes{__typename ... on CheckRun{name status conclusion} ... on StatusContext{context state}}}}}}}comments(last:50){nodes{id author{login} body createdAt lastEditedAt url}}reviews(last:30){nodes{id author{login} body state submittedAt url comments(first:30){nodes{id author{login} body createdAt lastEditedAt path url}}}}}}}`;

/** definido em 2026-12-09: o corpo de cada comentário guardado na leitura (a volta mostra 200; o resto é folga). */
const CORPO_MAX = 2_000;
/**
 * definido em 2026-12-09 (revisão do PR #505): o nome de check e o caminho de arquivo vêm de fora (no PR de fork, o
 * workflow é o do PR) e entram numa linha da volta: uma linha só, sem controle, cortados. 100 cobre os nomes reais.
 */
const NOME_MAX = 100;
const umaLinha = (s: string): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, NOME_MAX);

const texto = (v: unknown): string | null => (typeof v === "string" ? v : null);
const quando = (v: unknown): number | null => {
  const t = typeof v === "string" ? Date.parse(v) : Number.NaN;
  return Number.isFinite(t) ? t : null;
};
const autor = (v: unknown): string | null => texto((v as { login?: unknown } | null | undefined)?.login);
const nos = (v: unknown): unknown[] => {
  const n = (v as { nodes?: unknown } | null | undefined)?.nodes;
  return Array.isArray(n) ? n : [];
};

function estadoDoCheck(c: Record<string, unknown>): EstadoCheck {
  if (c.__typename === "StatusContext") {
    const s = texto(c.state);
    return s === "SUCCESS" ? "ok" : s === "ERROR" || s === "FAILURE" ? "falhou" : "pendente";
  }
  if (texto(c.status) !== "COMPLETED") return "pendente";
  const k = texto(c.conclusion);
  if (k === "SUCCESS") return "ok";
  if (k === "NEUTRAL" || k === "SKIPPED" || k === "STALE" || k === null) return "neutro";
  return "falhou";
}

function observacao(v: unknown, extra: { review?: string | null; caminho?: string | null; enviadoEm?: number | null } = {}): ObservacaoLida | null {
  const o = (v ?? {}) as Record<string, unknown>;
  const id = texto(o.id);
  // O comentário editado conta de novo pela edição (o T3 usa editedAt ?? createdAt).
  const proprio = quando(o.lastEditedAt) ?? quando(o.submittedAt) ?? quando(o.createdAt);
  // Revisão do PR #505: o comentário de linha nasce no review pendente (createdAt de quando foi escrito, invisível aos
  // outros) e só aparece quando o review é enviado. Conta pelo envio (submittedAt do review, não a edição dele): senão um
  // comentário qualquer lido nesse meio-tempo avançava a vigia e o de linha ficava para trás, perdido.
  const em = proprio === null ? null : Math.max(proprio, extra.enviadoEm ?? Number.NEGATIVE_INFINITY);
  if (!id || em === null) return null;
  const caminho = extra.caminho ?? texto(o.path);
  return {
    id,
    autor: autor(o.author),
    corpo: redigirSegredos((texto(o.body) ?? "").slice(0, CORPO_MAX)),
    em,
    url: texto(o.url),
    caminho: caminho === null ? null : umaLinha(caminho),
    review: extra.review ?? null,
  };
}

/** A resposta da CONSULTA_PR_VIGIADO → a leitura; null = o PR não veio (não existe ou sem acesso). */
export function leituraDoGraphql(corpo: unknown): LeituraPrVigiado | null {
  const dados = (corpo as { data?: { viewer?: unknown; repository?: { pullRequest?: unknown } | null } } | null)?.data;
  const pr = dados?.repository?.pullRequest as Record<string, unknown> | null | undefined;
  if (!pr || typeof pr !== "object") return null;
  const estado = pr.state === "MERGED" ? "mergeado" : pr.state === "CLOSED" ? "fechado" : pr.state === "OPEN" ? "aberto" : null;
  if (!estado) return null;
  const rollup = (nos(pr.commits)[0] as { commit?: { statusCheckRollup?: { contexts?: unknown } | null } } | undefined)?.commit?.statusCheckRollup;
  const checks: CheckLido[] = nos(rollup?.contexts).flatMap((c) => {
    const o = (c ?? {}) as Record<string, unknown>;
    const cru = texto(o.name) ?? texto(o.context);
    const nome = cru === null ? "" : umaLinha(cru);
    return nome ? [{ nome, estado: estadoDoCheck(o) }] : [];
  });
  const observacoes: ObservacaoLida[] = [];
  for (const c of nos(pr.comments)) {
    const o = observacao(c);
    if (o) observacoes.push(o);
  }
  for (const r of nos(pr.reviews)) {
    const rv = (r ?? {}) as Record<string, unknown>;
    const o = observacao(rv, { review: texto(rv.state) ?? "COMMENTED" });
    if (o) observacoes.push(o);
    for (const c of nos(rv.comments)) {
      const l = observacao(c, { enviadoEm: quando(rv.submittedAt) });
      if (l) observacoes.push(l);
    }
  }
  const unicas = [...new Map(observacoes.map((o) => [o.id, o])).values()];
  return {
    estado,
    headSha: texto(pr.headRefOid),
    conflito: pr.mergeable === "CONFLICTING" ? true : pr.mergeable === "MERGEABLE" ? false : null,
    checks,
    observacoes: unicas,
    viewer: autor(dados?.viewer),
    deFork: pr.isCrossRepository === true,
  };
}

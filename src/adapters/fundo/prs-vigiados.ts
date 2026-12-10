import { execFile } from "node:child_process";
import { CONSULTA_PR_VIGIADO, leituraDoGraphql } from "../../domain/pr-vigiado-leitura.ts";
import type { LeituraPrVigiado } from "../../domain/pr-vigiado.ts";
import { repoValido } from "../../domain/prs-da-tarefa.ts";
import { log } from "../../obs/log.ts";
import type { Db, Escopo } from "../../shared/types.ts";
import { codigoDoStatus, ErroGithub } from "../conectores-locais/github/erros.ts";
import { logarTickLento, paraCadaPessoa, type OpcoesLaco } from "./escopos-de-fundo.ts";
import { baseDaApi, limiteNo403, PRAZO_GH_MS, tenantsQueSincronizam } from "./prs-do-quadro.ts";

/**
 * O laço dos PRs vigiados (definido em 2026-12-09, XUM-45, o modelo do T3 Code). A cada 30 s: lista as vigias ativas de
 * cada pessoa dos tenants permitidos, lê cada PR uma vez (uma consulta GraphQL: estado, head, conflito, checks, reviews e
 * comentários, e o login de quem lê) e entrega as leituras a cada pessoa (processarPrsVigiados). Sem webhook nem stream:
 * o Nod ainda não recebe evento do GitHub, como o laço do quadro (NOD-421); 30 s é o mesmo ritmo dele.
 *
 * Credencial: a mesma do laço do quadro e a mesma trava de tenants (ADR-145) — NOD_QUADRO_GITHUB_TOKEN pela API e, sem
 * ele, o `gh` desta máquina (nunca no modo compartilhado). NOD_PRS_VIGIADOS=0 desliga.
 */
export const INTERVALO_PRS_VIGIADOS_MS = 30_000;
/** definido em 2026-12-09: um PR com 50 comentários e 30 reviews de 30 comentários cabe com folga; acima, falha. */
const TETO_RESPOSTA = 4 * 1024 * 1024;

export type FonteVigia = { ler(repo: string, numero: number): Promise<LeituraPrVigiado | null> };

function corpoDaResposta(texto: string): LeituraPrVigiado | null {
  let corpo: { errors?: { type?: string }[] };
  try {
    corpo = JSON.parse(texto);
  } catch {
    throw new ErroGithub("falha", "gh");
  }
  if (corpo.errors?.length) {
    const tipo = corpo.errors[0]?.type;
    if (tipo === "NOT_FOUND") return null;
    throw new ErroGithub(tipo === "RATE_LIMITED" ? "limite" : tipo === "FORBIDDEN" ? "sem_permissao" : "falha", "gh");
  }
  return leituraDoGraphql(corpo);
}

/** `gh api graphql` por execFile (nunca shell); o repo já foi validado. */
export function fonteVigiaGh(o: { env: Record<string, string>; bin?: string; prazoMs?: number }): FonteVigia {
  const bin = o.bin ?? "gh";
  return {
    ler(repo, numero) {
      if (!repoValido(repo) || !Number.isSafeInteger(numero) || numero <= 0) return Promise.reject(new ErroGithub("falha", "gh"));
      const [dono, nome] = repo.split("/") as [string, string];
      const argv = ["api", "graphql", "-f", `query=${CONSULTA_PR_VIGIADO}`, "-F", `dono=${dono}`, "-F", `nome=${nome}`, "-F", `n=${numero}`];
      return new Promise((resolver, rejeitar) => {
        execFile(bin, argv, { env: o.env, timeout: o.prazoMs ?? PRAZO_GH_MS, maxBuffer: TETO_RESPOSTA, shell: false, windowsHide: true, encoding: "utf8" }, (e, stdout, stderr) => {
          if (e) {
            const err = e as { code?: string | number | null; killed?: boolean };
            if (err.code === "ENOENT") return rejeitar(new ErroGithub("gh_ausente", "gh"));
            if (err.code === 4 || /gh auth login|not logged in|authentication required/i.test(stderr)) return rejeitar(new ErroGithub("sem_login", "gh"));
            if (/rate limit/i.test(stderr)) return rejeitar(new ErroGithub("limite", "gh"));
            // O `gh api graphql` sai com 1 e o corpo de erro no stdout (NOT_FOUND): o corpo decide.
            if (stdout.trim().startsWith("{")) {
              try {
                return resolver(corpoDaResposta(stdout));
              } catch (x) {
                return rejeitar(x);
              }
            }
            const status = /\(HTTP (\d{3})\)/.exec(stderr)?.[1];
            return rejeitar(new ErroGithub(status ? codigoDoStatus(Number(status)) : "falha", "gh"));
          }
          try {
            resolver(corpoDaResposta(stdout));
          } catch (x) {
            rejeitar(x);
          }
        });
      });
    },
  };
}

/** A mesma consulta pela API, com o token do servidor (só leitura); redirect recusado, token fora da URL e do log. */
export function fonteVigiaApi(o: { token: string; base: string; prazoMs?: number; fetchImpl?: typeof fetch }): FonteVigia {
  const base = o.base.replace(/\/+$/, "");
  const f = o.fetchImpl ?? fetch;
  return {
    async ler(repo, numero) {
      if (!repoValido(repo) || !Number.isSafeInteger(numero) || numero <= 0) throw new ErroGithub("falha", "token");
      const [dono, nome] = repo.split("/") as [string, string];
      let resp: Response;
      try {
        resp = await f(`${base}/graphql`, {
          method: "POST",
          headers: { authorization: `Bearer ${o.token}`, "content-type": "application/json", "user-agent": "nod" },
          body: JSON.stringify({ query: CONSULTA_PR_VIGIADO, variables: { dono, nome, n: numero } }),
          redirect: "manual",
          signal: AbortSignal.timeout(o.prazoMs ?? PRAZO_GH_MS),
        });
      } catch {
        throw new ErroGithub("falha", "token");
      }
      if (resp.status >= 300 && resp.status < 400) throw new ErroGithub("movido", "token");
      // QA do PR #505: o 403 do rate limit (secundário ou cota zerada) é limite, como no laço do quadro (mesma credencial).
      // Lido como sem_permissao, ele ia para RECUSA_QUE_NAO_PASSA e acabava a vigia nova como sem_acesso.
      if (!resp.ok) throw new ErroGithub(codigoDoStatus(resp.status, resp.status === 403 && (await limiteNo403(resp))), "token");
      const bytes = await resp.arrayBuffer();
      if (bytes.byteLength > TETO_RESPOSTA) throw new ErroGithub("falha", "token");
      return corpoDaResposta(new TextDecoder("utf-8").decode(bytes));
    },
  };
}

export type PlanoPrsVigiados = { fonte: FonteVigia; tenants: ReadonlySet<string> };

/**
 * O que o boot faz com o ambiente: sem tenant na trava, sem credencial (compartilhado sem token) ou com
 * NOD_PRS_VIGIADOS=0, nada (null): vigiar_pr fica fora do catálogo. Senão, a fonte e os tenants.
 */
export function planoPrsVigiados(env: Readonly<Record<string, string | undefined>>): PlanoPrsVigiados | null {
  if (env.NOD_PRS_VIGIADOS === "0") return null;
  const tenants = tenantsQueSincronizam(env);
  if (tenants.size === 0) return null;
  const token = env.NOD_QUADRO_GITHUB_TOKEN?.trim();
  if (token) {
    const base = baseDaApi(env);
    if (base === null) return null;
    log("info", "prs_vigiados_ligado", { jeito: "token", tenants: tenants.size });
    return { fonte: fonteVigiaApi({ token, base }), tenants };
  }
  if (env.NOD_MODO === "compartilhado") return null;
  const envGh = Object.fromEntries(["PATH", "HOME", "USER", "GH_TOKEN", "GH_HOST", "GH_CONFIG_DIR"].flatMap((k) => (env[k] ? [[k, env[k]!]] : [])));
  log("info", "prs_vigiados_ligado", { jeito: env.GH_TOKEN?.trim() ? "gh_token" : "gh", tenants: tenants.size });
  return { fonte: fonteVigiaGh({ env: envGh }), tenants };
}

/** Os tenants que vigiam PRs (o mesmo critério do plano, sem montar a fonte nem logar): o que os Deps levam. */
export function tenantsDaVigia(env: Readonly<Record<string, string | undefined>>): ReadonlySet<string> | null {
  if (env.NOD_PRS_VIGIADOS === "0") return null;
  const tenants = tenantsQueSincronizam(env);
  if (tenants.size === 0) return null;
  if (env.NOD_QUADRO_GITHUB_TOKEN?.trim()) return baseDaApi(env) === null ? null : tenants;
  return env.NOD_MODO === "compartilhado" ? null : tenants;
}

export type AlvoLido = { url: string; repo: string; numero: number };

/**
 * Revisão do PR #505: as recusas que não passam sozinhas (o PR não existe ou foi movido, a credencial não vê o repo — SAML,
 * token sem o repo —, o gh sem login ou ausente) dizem o mesmo que o NOT_FOUND: o PR não veio (null). Na linha de base isso
 * acaba a vigia avisando o bot (`sem_acesso`), em vez de ela ficar 7 dias segurando a task sem ler nada. Limite e falha
 * seguem fora do mapa: a vigia espera a próxima volta.
 */
const RECUSA_QUE_NAO_PASSA: ReadonlySet<string> = new Set(["sem_permissao", "sem_login", "nao_encontrado", "movido", "gh_ausente"]);

/**
 * Uma volta: as vigias de cada pessoa permitida, a leitura de cada PR uma vez (um que falha não impede os outros; o
 * código vai ao log quando muda) e a entrega às pessoas que vigiam algo. O PR que falhou fica fora do mapa: a vigia
 * espera a próxima volta.
 */
export async function voltaPrsVigiados(p: {
  db: Db;
  fonte: FonteVigia;
  tenants: ReadonlySet<string>;
  listar: (escopo: Escopo) => Promise<AlvoLido[]>;
  /** `lidasEm`: o instante em que as leituras começaram (a vigia gravada depois dele não volta ao passado). */
  processar: (escopo: Escopo, leituras: ReadonlyMap<string, LeituraPrVigiado | null>, lidasEm: number) => Promise<void>;
  opcoes?: OpcoesLaco;
  ultimaFalha?: Map<string, string>;
  /** O relógio do app (o mesmo que grava `lido_em`); padrão, o da máquina. */
  agora?: () => number;
}): Promise<{ lidos: number; falhas: number }> {
  if (p.tenants.size === 0) return { lidos: 0, falhas: 0 };
  const porPessoa: { escopo: Escopo; alvos: AlvoLido[] }[] = [];
  await paraCadaPessoa(p.db, async (escopo) => {
    if (!p.tenants.has(escopo.tenantId.toLowerCase())) return;
    const alvos = await p.listar(escopo);
    if (alvos.length > 0) porPessoa.push({ escopo, alvos });
  }, p.opcoes);
  if (porPessoa.length === 0) return { lidos: 0, falhas: 0 };
  const leituras = new Map<string, LeituraPrVigiado | null>();
  const lidasEm = (p.agora ?? Date.now)();
  let falhas = 0;
  for (const a of new Map(porPessoa.flatMap((x) => x.alvos).map((a) => [a.url, a])).values()) {
    try {
      leituras.set(a.url, await p.fonte.ler(a.repo, a.numero));
      p.ultimaFalha?.delete(a.url);
    } catch (e) {
      falhas++;
      const codigo = e instanceof ErroGithub ? e.codigo : "falha";
      if (RECUSA_QUE_NAO_PASSA.has(codigo)) leituras.set(a.url, null);
      if (p.ultimaFalha?.get(a.url) !== codigo) log("aviso", "prs_vigiados_leitura_falhou", { repo: a.repo, numero: a.numero, codigo });
      p.ultimaFalha?.set(a.url, codigo);
    }
  }
  const quem = new Set(porPessoa.map((x) => `${x.escopo.tenantId}|${x.escopo.pessoaId}`));
  await paraCadaPessoa(p.db, async (escopo) => {
    if (quem.has(`${escopo.tenantId}|${escopo.pessoaId}`)) await p.processar(escopo, leituras, lidasEm);
  }, p.opcoes);
  return { lidos: leituras.size, falhas };
}

/**
 * Revisão do PR #505: uma passada no boot pelas pessoas cujo tenant o laço não lê (todas, com o laço desligado) para
 * encerrar as vigias que ninguém mais leria. Só no boot: a trava e a credencial só mudam com outro processo.
 */
export async function encerrarVigiasForaDaTrava(p: { db: Db; tenants: ReadonlySet<string>; encerrar: (escopo: Escopo) => Promise<void>; opcoes?: OpcoesLaco }): Promise<void> {
  await paraCadaPessoa(p.db, async (escopo) => {
    if (!p.tenants.has(escopo.tenantId.toLowerCase())) await p.encerrar(escopo);
  }, p.opcoes);
}

/** A passada do boot em segundo plano (não segura o "no ar"); `parar` espera ela acabar, como os laços. */
export function iniciarFaxinaPrsVigiados(p: Parameters<typeof encerrarVigiasForaDaTrava>[0]): { parar(): Promise<void> } {
  const rodando = encerrarVigiasForaDaTrava(p).catch((e: unknown) => log("erro", "faxina_prs_vigiados_falhou", { erro: e instanceof Error ? e.name : "desconhecido" }));
  return { parar: async () => { await rodando; } };
}

export function iniciarLacoPrsVigiados(p: Omit<Parameters<typeof voltaPrsVigiados>[0], "ultimaFalha"> & { intervaloMs?: number }): { parar(): Promise<void> } {
  const intervalo = p.intervaloMs ?? INTERVALO_PRS_VIGIADOS_MS;
  const ultimaFalha = new Map<string, string>();
  let rodando = false;
  let emVoo: Promise<unknown> | null = null;
  const tick = async () => {
    if (rodando) return;
    rodando = true;
    const inicio = Date.now();
    try {
      await voltaPrsVigiados({ ...p, ultimaFalha });
    } catch (e) {
      log("erro", "laco_prs_vigiados_falhou", { erro: e instanceof Error ? e.name : "desconhecido" });
    } finally {
      rodando = false;
      logarTickLento("prs_vigiados", Date.now() - inicio, intervalo);
    }
  };
  const timer = setInterval(() => {
    if (rodando) return;
    emVoo = tick().finally(() => {
      emVoo = null;
    });
  }, intervalo);
  return {
    async parar() {
      clearInterval(timer);
      if (emVoo) await emVoo;
    },
  };
}

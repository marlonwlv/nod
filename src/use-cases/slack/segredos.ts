import type { ChavesDoTenant } from "../../adapters/cofre/chaves-do-tenant.ts";
import type { ClienteSlack, CredenciaisDoApp } from "../../contracts/cliente-slack.ts";
import { ErroDeDominio } from "../../domain/erro.ts";
import { guardarItem, lerValorParaEntrega, revogarItem, type DepsDoCofre } from "../cofre-envelope.ts";

/**
 * ADR-200: os segredos do Slack moram no cofre (ADR-195), nunca nas tabelas do Slack nem no bot.
 *
 * - O App Configuration Token da pessoa (e o refresh) vale para todos os bots dela: a pessoa gera uma vez por workspace.
 *   Antes de cada chamada de manifesto, `tokenDeConfiguracao` renova sozinho quando falta menos de 1 h para vencer.
 * - Por bot: o client secret e o signing secret (do `apps.manifest.create`) e o bot token `xoxb` (da instalação).
 *
 * Os itens são do tipo `chave`, app `slack`, dono a pessoa. O nome leva o id do bot para um item por bot.
 */
export const APP_DO_COFRE_SLACK = "slack";
export const NOME_CONFIG = "SLACK_APP_CONFIG_TOKEN";
export const NOME_CONFIG_REFRESH = "SLACK_APP_CONFIG_REFRESH";
const nomeDoBot = (tipo: "BOT_TOKEN" | "SIGNING_SECRET" | "CLIENT_SECRET", agenteId: string) => `SLACK_${tipo}:${agenteId}`;

const MARGEM_RENOVACAO_MS = 3_600_000;

async function guardar(deps: DepsDoCofre, chaves: ChavesDoTenant, nome: string, valor: string, publico: Record<string, unknown> = {}) {
  await guardarItem(deps, chaves, { tipo: "chave", nome, app: APP_DO_COFRE_SLACK, valor, dono: "pessoa", publico });
}

async function ler(deps: DepsDoCofre, chaves: ChavesDoTenant, nome: string, onde: string): Promise<{ valor: string; publico: Record<string, unknown> } | null> {
  const item = await deps.repos.cofre.itemVivo({ tipo: "chave", nome, dono: "pessoa" });
  if (!item) return null;
  const { valor } = await lerValorParaEntrega(deps, chaves, { itemId: item.id, onde, espacarUso: true });
  return { valor, publico: item.publico };
}

export async function guardarTokenDeConfiguracao(deps: DepsDoCofre, chaves: ChavesDoTenant, t: { token: string; refreshToken: string; expiraEm: number }): Promise<void> {
  await guardar(deps, chaves, NOME_CONFIG, t.token, { expiraEm: t.expiraEm });
  await guardar(deps, chaves, NOME_CONFIG_REFRESH, t.refreshToken);
}

export async function temTokenDeConfiguracao(deps: DepsDoCofre): Promise<boolean> {
  return (await deps.repos.cofre.itemVivo({ tipo: "chave", nome: NOME_CONFIG_REFRESH, dono: "pessoa" })) !== null;
}

/**
 * O token de configuração pronto para usar: renova pelo refresh quando falta menos de 1 h (ou já venceu). Sem token
 * guardado, ou com o refresh recusado pelo Slack, `slack_sem_config`: o cartão de colar o token volta só nessa hora.
 */
export async function tokenDeConfiguracao(deps: DepsDoCofre, chaves: ChavesDoTenant, cliente: ClienteSlack): Promise<string> {
  // Quem chega depois espera quem está girando e lê o par novo (o refresh antigo já não vale no Slack).
  await deps.repos.slack.travarConfiguracao();
  const atual = await ler(deps, chaves, NOME_CONFIG, "slack.manifesto");
  const expiraEm = typeof atual?.publico.expiraEm === "number" ? atual.publico.expiraEm : 0;
  if (atual && expiraEm - deps.agora() > MARGEM_RENOVACAO_MS) return atual.valor;
  const refresh = await ler(deps, chaves, NOME_CONFIG_REFRESH, "slack.renovar");
  if (!refresh) throw new ErroDeDominio("slack_sem_config");
  let novo;
  try {
    novo = await cliente.rotacionarTokenDeConfiguracao(refresh.valor, deps.agora());
  } catch (e) {
    throw new ErroDeDominio("slack_sem_config", { cause: e });
  }
  await guardarTokenDeConfiguracao(deps, chaves, novo);
  return novo.token;
}

export async function guardarCredenciaisDoApp(deps: DepsDoCofre, chaves: ChavesDoTenant, agenteId: string, c: CredenciaisDoApp): Promise<void> {
  await guardar(deps, chaves, nomeDoBot("CLIENT_SECRET", agenteId), c.clientSecret);
  await guardar(deps, chaves, nomeDoBot("SIGNING_SECRET", agenteId), c.signingSecret);
}

export async function guardarBotToken(deps: DepsDoCofre, chaves: ChavesDoTenant, agenteId: string, botToken: string): Promise<void> {
  await guardar(deps, chaves, nomeDoBot("BOT_TOKEN", agenteId), botToken);
}

export async function signingSecret(deps: DepsDoCofre, chaves: ChavesDoTenant, agenteId: string): Promise<string | null> {
  return (await ler(deps, chaves, nomeDoBot("SIGNING_SECRET", agenteId), "slack.eventos"))?.valor ?? null;
}

export async function clientSecret(deps: DepsDoCofre, chaves: ChavesDoTenant, agenteId: string): Promise<string | null> {
  return (await ler(deps, chaves, nomeDoBot("CLIENT_SECRET", agenteId), "slack.instalar"))?.valor ?? null;
}

export async function botToken(deps: DepsDoCofre, chaves: ChavesDoTenant, agenteId: string): Promise<string | null> {
  return (await ler(deps, chaves, nomeDoBot("BOT_TOKEN", agenteId), "slack.responder"))?.valor ?? null;
}

/** Remover o bot do Slack revoga os segredos dele (o token de configuração da pessoa fica: serve aos outros bots). */
export async function revogarSegredosDoBot(deps: DepsDoCofre, agenteId: string): Promise<number> {
  let n = 0;
  for (const tipo of ["BOT_TOKEN", "SIGNING_SECRET", "CLIENT_SECRET"] as const) {
    const item = await deps.repos.cofre.itemVivo({ tipo: "chave", nome: nomeDoBot(tipo, agenteId), dono: "pessoa" });
    if (item) {
      await revogarItem(deps, { itemId: item.id });
      n++;
    }
  }
  return n;
}

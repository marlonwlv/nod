import { segredoDeTroca } from "./conta-provisoria.ts";
import { abrirLoopback, paginaDoLoopback, type Loopback } from "./loopback.ts";

/**
 * ADA-338 (ADR-200 "OAuth no app"): "Levar ao Slack", "Instalar no Slack" e "Atualizar no Slack" de dentro do app, igual
 * no Mac e no Windows. O consentimento do Slack abre no navegador do sistema, que não tem o cookie do app; então, como o
 * Google no app (ADR-157 §3):
 *  1. a página pede `abrir()`: o processo principal abre a porta de volta (127.0.0.1) e devolve porta e estado;
 *  2. a página pede ao servidor o link do Slack com porta, estado e o desafio do segredo de troca (x-nod-app-desafio);
 *  3. a página passa o link a `ir()`: o processo principal confere que é o consentimento do Slack voltando ao servidor
 *     conectado, abre no navegador do sistema, espera o código no loopback e o troca em
 *     `POST /api/slack/instalar/trocar` (sem Origin) com a PROVA, que nunca saiu deste processo. Só aí o servidor instala.
 * Revisão (/codex): cada `abrir()` gera um par prova/desafio NOVO, só deste pedido. O desafio passa pelo slack.com dentro
 * do state; com o segredo de troca fixo do app, quem visse um link poderia montar outro state com o mesmo desafio.
 */
export type ResultadoSlackApp = "conectado" | "cancelado" | "recusado" | "sem_resposta" | "falhou";

/** O state vale 10 min no servidor; o loopback espera o mesmo (o pedido ao admin que demora mais termina pelo Reenviar). */
export const PRAZO_SLACK_APP_MS = 10 * 60_000;

export type PonteSlackApp = {
  abrir(): Promise<{ porta: number; estado: string; desafio: string } | null>;
  ir(url: unknown): Promise<{ resultado: ResultadoSlackApp }>;
  cancelar(): void;
};

const PARAMS_DO_SLACK = new Set(["client_id", "scope", "redirect_uri", "state"]);

/**
 * O link que a página manda abrir tem de ser o consentimento do Slack (https://slack.com/oauth/v2/authorize) com a volta
 * no servidor conectado (`/api/slack/instalar/retorno`) e só os parâmetros que o servidor põe. Outra coisa não abre.
 */
export function urlDoSlackApp(servidor: string, url: unknown): string | null {
  if (typeof url !== "string" || url.length > 4_000) return null;
  try {
    const base = new URL(servidor);
    const u = new URL(url);
    if (u.protocol !== "https:" || u.host !== "slack.com" || u.pathname !== "/oauth/v2/authorize" || u.username || u.password || u.hash) return null;
    const chaves = [...u.searchParams.keys()];
    // Cada parâmetro uma vez só: com chave repetida, `get()` leria só a primeira (revisão /codex).
    if (chaves.length !== PARAMS_DO_SLACK.size || new Set(chaves).size !== chaves.length || chaves.some((k) => !PARAMS_DO_SLACK.has(k))) return null;
    const volta = new URL(u.searchParams.get("redirect_uri") ?? "");
    if (volta.origin !== base.origin || volta.pathname !== "/api/slack/instalar/retorno" || volta.search) return null;
    if (!u.searchParams.get("state") || !u.searchParams.get("client_id")) return null;
    return u.toString();
  } catch {
    return null;
  }
}

const ERROS_DO_RETORNO = new Set<ResultadoSlackApp>(["cancelado", "recusado"]);

export function criarSlackNoApp(o: {
  servidor(): string | null;
  abrirExterno(url: string): Promise<void>;
  fetchImpl?: typeof fetch;
  prazoMs?: number;
  registrar?(evento: string, dados: Record<string, string>): void;
}): PonteSlackApp {
  let pendente: Loopback | null = null;
  let par: { prova: string; desafio: string } | null = null;
  const registrar = o.registrar ?? (() => undefined);
  return {
    async abrir() {
      pendente?.fechar();
      pendente = null;
      if (!o.servidor()) return null;
      par = segredoDeTroca();
      pendente = await abrirLoopback({
        prazoMs: o.prazoMs ?? PRAZO_SLACK_APP_MS,
        paginaOk: paginaDoLoopback("Pronto", "Pode fechar esta aba e voltar ao app do nod."),
        paginaErro: paginaDoLoopback("Pedido inválido", "Volte ao app do nod e clique em Levar ao Slack de novo."),
      });
      return { porta: pendente.porta, estado: pendente.estado, desafio: par.desafio };
    },
    async ir(url) {
      const l = pendente;
      const prova = par?.prova ?? null;
      const servidor = o.servidor();
      const destino = servidor ? urlDoSlackApp(servidor, url) : null;
      if (!l || !prova || !servidor || !destino) {
        registrar("slack_app_recusado", { motivo: !l ? "sem_loopback" : "url" });
        l?.fechar();
        if (pendente === l) pendente = null;
        return { resultado: "falhou" };
      }
      let volta: URLSearchParams;
      try {
        await o.abrirExterno(destino);
        volta = await l.retorno;
      } catch {
        l.fechar();
        return { resultado: "sem_resposta" };
      } finally {
        if (pendente === l) pendente = null;
      }
      const erro = volta.get("erro");
      if (erro) return { resultado: ERROS_DO_RETORNO.has(erro as ResultadoSlackApp) ? (erro as ResultadoSlackApp) : "recusado" };
      const codigo = volta.get("codigo");
      if (!codigo || codigo.length > 300) return { resultado: "falhou" };
      let r: Response;
      try {
        r = await (o.fetchImpl ?? fetch)(new URL("/api/slack/instalar/trocar", servidor), {
          method: "POST",
          redirect: "error",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ codigo, prova }),
          signal: AbortSignal.timeout(20_000),
        });
      } catch {
        return { resultado: "falhou" };
      }
      if (r.status === 403) return { resultado: "recusado" };
      if (!r.ok) return { resultado: "falhou" };
      const corpo = (await r.json().catch(() => null)) as { resultado?: unknown } | null;
      return { resultado: corpo?.resultado === "conectado" ? "conectado" : "falhou" };
    },
    cancelar() {
      pendente?.fechar();
      pendente = null;
    },
  };
}

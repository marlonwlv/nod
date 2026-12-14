import type { PareamentoSeuChrome } from "../../src/contracts/seu-chrome.ts";

/**
 * A conversa da página do nod com a extensão do nod no Chrome (ADR-208). O Chrome só entrega `chrome.runtime.sendMessage`
 * a uma página listada no `externally_connectable` da extensão; fora do Chrome (ou no app do nod), ele não existe e a
 * pessoa conecta digitando o código na própria extensão.
 */
export type ExtensaoNoNavegador =
  /** Ainda perguntando. */
  | "verificando"
  /** Este navegador não fala com extensões do Chrome (Safari, Firefox, o app do nod). */
  | "sem_chrome"
  /** É um Chrome, e a extensão não respondeu: não está instalada (ou está desligada). */
  | "ausente"
  | "instalada";

/** O que a tela guarda fora do servidor: a extensão neste navegador e o código de pareamento em curso. */
export type TelaSeuChrome = {
  extensao: ExtensaoNoNavegador;
  /** A extensão deste navegador já está conectada a esta conta. */
  esteConectado: boolean;
  pareamento: PareamentoSeuChrome | null;
  /** A extensão recebeu o código e abriu a página de confirmação (false = a pessoa digita o código lá). */
  entregue: boolean;
  erro: string | null;
};

export const TELA_SEU_CHROME_INICIAL: TelaSeuChrome = { extensao: "verificando", esteConectado: false, pareamento: null, entregue: false, erro: null };

type RespostaDaExtensao = { ok?: boolean; versao?: string; conectado?: boolean; parado?: boolean };
type RuntimeDoChrome = { sendMessage?: (id: string, mensagem: unknown, aoResponder: (r: RespostaDaExtensao | undefined) => void) => void; lastError?: unknown };
const runtime = (): RuntimeDoChrome | null => (globalThis as { chrome?: { runtime?: RuntimeDoChrome } }).chrome?.runtime ?? null;

function mandar(extensaoId: string, mensagem: unknown): Promise<RespostaDaExtensao | null> {
  const r = runtime();
  if (!r?.sendMessage) return Promise.resolve(null);
  return new Promise((resolver) => {
    // definido em 2026-12-14: a extensão responde em milissegundos; 1,5 s sem resposta = não está aqui.
    const relogio = setTimeout(() => resolver(null), 1_500);
    try {
      r.sendMessage!(extensaoId, mensagem, (resposta) => {
        clearTimeout(relogio);
        // Ler `lastError` evita o aviso do Chrome quando a extensão não existe.
        void runtime()?.lastError;
        resolver(resposta && resposta.ok === true ? resposta : null);
      });
    } catch { clearTimeout(relogio); resolver(null); }
  });
}

/** A extensão do nod está neste navegador? */
export async function perguntarExtensao(extensaoId: string): Promise<{ extensao: ExtensaoNoNavegador; esteConectado: boolean }> {
  if (!runtime()?.sendMessage) return { extensao: "sem_chrome", esteConectado: false };
  const r = await mandar(extensaoId, { tipo: "ola" });
  return r ? { extensao: "instalada", esteConectado: r.conectado === true } : { extensao: "ausente", esteConectado: false };
}

/** Entrega o código à extensão, que abre a página de confirmação. false = ela não recebeu. */
export async function entregarCodigo(extensaoId: string, codigo: string): Promise<boolean> {
  return (await mandar(extensaoId, { tipo: "parear", codigo })) !== null;
}

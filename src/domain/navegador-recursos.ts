/**
 * XUM-58 (benchmark XUM-51): os arquivos do navegador do bot como recursos. O download (e o PDF) vira
 * `{id, nome, mime, bytes, sha256, expiraEm}` com dono e validade; o upload entra por handle (o id de um recurso do bot ou
 * um arquivo da pasta dele) e passa por um staging privado. Puro: sem `node:*`, `agora` por parâmetro.
 */
import type { RecursoArquivoNavegador } from "../contracts/navegador-arquivos.ts";
import { farejarMidia, pareceTextoUtf8 } from "./midia.ts";

/** definido em 2026-12-07 (XUM-58): o recurso vale 24 h; depois o id não abre e o arquivo sai do disco na próxima varredura. */
export const RECURSO_TTL_MS = 24 * 60 * 60_000;
/** definido em 2026-12-07 (XUM-58): até 50 recursos por bot; o mais antigo sai quando entra o 51º. */
export const RECURSOS_POR_BOT = 50;
/**
 * definido em 2026-12-07 (XUM-58): a rota lê o recurso em fatias de 4 MiB. Pela ponte, a fatia vai em base64 (~5,4 MiB) e
 * cabe no teto de 16 MiB do resultado (`CORPO_MAX_RESULTADO_COMPUTADOR`).
 */
export const RECURSO_FATIA_BYTES = 4 * 1024 * 1024;
/**
 * definido em 2026-12-07 (XUM-58): o seletor de arquivo interceptado num clique vale 2 min e uma vez só, na mesma URL.
 * Depois disso o bot clica de novo (o input do site pode ter sido trocado).
 */
export const SELETOR_ARQUIVO_TTL_MS = 2 * 60_000;
/**
 * definido em 2026-12-07 (XUM-58): a cópia privada de um envio fica 1 h. O Chrome lê o arquivo do input só quando o site
 * envia o formulário (o `upload` só aponta o caminho); apagar logo depois do `upload` quebrava o envio.
 */
export const STAGING_TTL_MS = 60 * 60_000;

/** O id de um recurso: UUID v4 minúsculo (o `randomUUID` do Node). Qualquer outra forma não é um handle. */
export const ID_RECURSO = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const ehIdDeRecurso = (v: string): boolean => ID_RECURSO.test(v);

/** Os mimes que a rota devolve como são; o resto sai como `application/octet-stream` (sempre como anexo). */
export const MIMES_SERVIDOS = new Set([
  "application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp", "application/zip", "text/plain", "text/csv",
  "application/json", "text/markdown", "audio/mpeg", "audio/mp4", "audio/wav", "audio/ogg", "video/mp4", "video/quicktime", "video/webm",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

const OFFICE: Readonly<Record<string, string>> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
const TEXTO_POR_EXTENSAO: Readonly<Record<string, string>> = { csv: "text/csv", json: "application/json", md: "text/markdown", markdown: "text/markdown", txt: "text/plain" };
/** Texto que executa no navegador quando aberto (HTML, SVG, XML): nunca sai com tipo de texto, só como bytes. */
const TEXTO_ATIVO = new Set(["html", "htm", "xhtml", "svg", "xml", "js", "mjs"]);

const extensao = (nome: string): string => {
  const p = nome.lastIndexOf(".");
  return p > 0 ? nome.slice(p + 1).toLowerCase() : "";
};

/**
 * O mime do recurso pelos BYTES (a cabeça do arquivo), nunca só pelo nome que o site sugeriu. O nome só desempata o que os
 * bytes não dizem: o ZIP que é docx/xlsx/pptx e o texto que é CSV/JSON/markdown. Texto ativo (HTML, SVG) e o que não se
 * reconhece saem como `application/octet-stream`.
 */
export function mimeDoRecurso(cabeca: Uint8Array, nome: string, tamanho: number): string {
  const ext = extensao(nome);
  const midia = farejarMidia(cabeca);
  if (midia === "application/zip") return OFFICE[ext] ?? midia;
  if (midia) return midia;
  if (!TEXTO_ATIVO.has(ext) && pareceTextoUtf8(cabeca, cabeca.byteLength < tamanho)) return TEXTO_POR_EXTENSAO[ext] ?? "text/plain";
  return "application/octet-stream";
}

/** O tipo que a rota manda no `content-type`: o do recurso, se está na lista; senão bytes crus. */
export function mimeServido(mime: string): string {
  return MIMES_SERVIDOS.has(mime) ? mime : "application/octet-stream";
}

export const recursoVale = (r: Pick<RecursoArquivoNavegador, "expiraEm">, agora: number): boolean => r.expiraEm > agora;

/**
 * Os recursos que ficam (dentro da validade, os `max` mais novos) e os que saem. A ordem é pelo `expiraEm` (todos nascem com o
 * mesmo TTL, então é a ordem de chegada); empate pelo id, para a escolha não depender da ordem do disco.
 */
export function podarRecursos<T extends Pick<RecursoArquivoNavegador, "id" | "expiraEm">>(lista: readonly T[], agora: number, max = RECURSOS_POR_BOT): { ficam: T[]; saem: T[] } {
  const validos = lista.filter((r) => recursoVale(r, agora)).sort((a, b) => b.expiraEm - a.expiraEm || (a.id < b.id ? -1 : 1));
  const ficam = validos.slice(0, Math.max(0, max));
  const ids = new Set(ficam.map((r) => r.id));
  return { ficam, saem: lista.filter((r) => !ids.has(r.id)) };
}

/** O recurso mais novo e válido com este nome (o bot que se refere ao download pelo nome, como antes). */
export function recursoPeloNome<T extends Pick<RecursoArquivoNavegador, "nome" | "expiraEm">>(lista: readonly T[], nome: string, agora: number): T | null {
  return lista.filter((r) => r.nome === nome && recursoVale(r, agora)).sort((a, b) => b.expiraEm - a.expiraEm)[0] ?? null;
}

/**
 * O seletor de arquivo interceptado (a URL, a geração da sessão e quando): vale na mesma URL e na mesma geração da
 * `BrowserSession` (ADR-202: trocar de aba, target, viewport ou navegar invalida, como as refs), dentro do prazo.
 */
export type SeletorArquivo = { url: string; geracao: number; alvo: string; em: number };
export function seletorVale(s: SeletorArquivo | null, onde: { url: string; geracao: number }, agora: number): s is SeletorArquivo {
  return s !== null && s.url === onde.url && s.geracao === onde.geracao && agora - s.em >= 0 && agora - s.em < SELETOR_ARQUIVO_TTL_MS;
}

/**
 * O trecho mostra uma chave privada (PEM, OpenSSH, PGP, SSH2/RFC 4716, PuTTY)? O upload recusa mesmo com nome inocente: o
 * nome é a primeira barreira (`credentials`, `id_*`), o conteúdo a segunda. Revisto em 2026-12-08 (QA-336): o motor confere
 * o arquivo INTEIRO (o fullchain com a chave depois de 8 KB de certificados passava) e os formatos PGP e SSH2 entraram.
 */
export function cabecaTemChavePrivada(cabeca: string): boolean {
  return /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|---- BEGIN SSH2 (?:ENCRYPTED )?PRIVATE KEY ----|PuTTY-User-Key-File-\d/.test(cabeca);
}
/** definido em 2026-12-08 (QA-336): o trecho do pedaço anterior que entra no seguinte (o maior marcador tem 41 bytes). */
export const SOBRA_MARCADOR_CHAVE = 64;

/**
 * XUM-58: o texto (o erro do agent-browser, que repete o caminho que recebeu) com cada raiz do host trocada pelo rótulo.
 * A raiz mais longa primeiro, para a pasta do bot não sair como "a pasta de dados/nod-…".
 */
export function trocarCaminhos(texto: string, raizes: readonly (readonly [string, string])[]): string {
  let t = texto;
  for (const [raiz, rotulo] of [...raizes].filter(([r]) => r.length > 1).sort((a, b) => b[0].length - a[0].length)) t = t.split(raiz).join(rotulo);
  return t;
}

/** O tamanho legível (pt-BR) para o aviso do download: "820 bytes", "12 KB", "3,4 MB". */
export function tamanhoLegivel(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1).replace(".", ",")} MB`;
}

/** O manifesto gravado ao lado do arquivo, conferido: o que não tem a forma de um recurso é lixo (o motor apaga). */
export function lerManifesto(v: unknown): RecursoArquivoNavegador | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "string" || !ehIdDeRecurso(o.id)) return null;
  if (typeof o.nome !== "string" || !o.nome || o.nome.length > 255 || /[\\/]/.test(o.nome)) return null;
  if (typeof o.mime !== "string" || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(o.mime)) return null;
  if (typeof o.bytes !== "number" || !Number.isSafeInteger(o.bytes) || o.bytes < 0) return null;
  if (typeof o.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(o.sha256)) return null;
  if (typeof o.expiraEm !== "number" || !Number.isFinite(o.expiraEm)) return null;
  if (o.origem !== "download" && o.origem !== "pdf") return null;
  return { id: o.id, nome: o.nome, mime: o.mime, bytes: o.bytes, sha256: o.sha256, expiraEm: o.expiraEm, origem: o.origem };
}

import { readFileSync } from "node:fs";
import { TETO_INSTALAR_BYTES } from "../../domain/instalar-app.ts";

/**
 * ADA-351: busca o `nod-pacote.json` de um repositório público do GitHub (o gerir_apps instalar), fora da transação do
 * turno. Só o raw do GitHub (a URL vem de `urlDoPacote`, nunca do bot), sem seguir redirect, com teto de bytes e de tempo.
 * Nada de credencial: o repositório é público e o pacote nunca leva segredo (ADR-164).
 */

export type ResultadoBusca = { ok: true; bruto: unknown; versaoNod: string } | { ok: false; erro: string };
const ORIGEM = "https://raw.githubusercontent.com/";
const PRAZO_MS = 10_000;

/** A versão deste nod (o package.json da raiz, lido uma vez). */
export function versaoDoNod(): string {
  try {
    const p = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as { version?: unknown };
    return typeof p.version === "string" ? p.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

export function criarBuscadorDePacotes(o: { buscar?: typeof fetch; versaoNod?: string } = {}): { buscar(url: string): Promise<ResultadoBusca> } {
  const buscarHttp = o.buscar ?? fetch;
  const versaoNod = o.versaoNod ?? versaoDoNod();
  return {
    async buscar(url) {
      if (!url.startsWith(ORIGEM)) return { ok: false, erro: "só repositórios do GitHub" };
      let r: Response;
      try {
        r = await buscarHttp(url, { redirect: "manual", signal: AbortSignal.timeout(PRAZO_MS), headers: { accept: "application/json, text/plain" } });
      } catch {
        return { ok: false, erro: "o GitHub não respondeu" };
      }
      if (r.status === 404) return { ok: false, erro: "não achei o nod-pacote.json (o repositório é público e tem o arquivo na raiz ou na pasta indicada?)" };
      if (r.status >= 300 && r.status < 400) return { ok: false, erro: "o endereço redireciona; confira o nome do repositório" };
      if (!r.ok) return { ok: false, erro: `o GitHub respondeu ${r.status}` };
      if (Number(r.headers.get("content-length") ?? "0") > TETO_INSTALAR_BYTES) return { ok: false, erro: `o pacote passa de ${TETO_INSTALAR_BYTES / 1024} KB` };
      const partes: Uint8Array[] = [];
      let n = 0;
      const leitor = r.body?.getReader();
      if (leitor) {
        for (;;) {
          let lido: Awaited<ReturnType<typeof leitor.read>>;
          try {
            lido = await leitor.read();
          } catch {
            return { ok: false, erro: "a leitura do pacote caiu no meio" };
          }
          if (lido.done) break;
          n += lido.value.byteLength;
          if (n > TETO_INSTALAR_BYTES) {
            await leitor.cancel().catch(() => undefined);
            return { ok: false, erro: `o pacote passa de ${TETO_INSTALAR_BYTES / 1024} KB` };
          }
          partes.push(lido.value);
        }
      }
      try {
        return { ok: true, bruto: JSON.parse(Buffer.concat(partes).toString("utf8")) as unknown, versaoNod };
      } catch {
        return { ok: false, erro: "o nod-pacote.json não é um JSON válido" };
      }
    },
  };
}

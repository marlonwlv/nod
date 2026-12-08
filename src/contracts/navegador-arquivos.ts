/**
 * XUM-58: o arquivo que o navegador do bot baixou (ou salvou em PDF) vira um recurso com id: a pessoa baixa pela rota
 * autenticada (`GET /agentes/:id/navegador/arquivos/:aid`) e o bot o envia a um site pelo id (o handle). Nunca leva o
 * caminho do host. `sha256` em hex; `expiraEm` em ms (depois disso o id não abre mais). Só tipos.
 */
export type RecursoArquivoNavegador = { id: string; nome: string; mime: string; bytes: number; sha256: string; expiraEm: number; origem: "download" | "pdf" };
/** O que o aviso "Download" da vista leva do recurso (o hash fica com o bot e a rota). */
export type ArquivoDoAviso = Pick<RecursoArquivoNavegador, "id" | "nome" | "mime" | "bytes" | "expiraEm">;

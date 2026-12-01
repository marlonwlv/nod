// ADR-200: o erro do cliente do Slack mora no adapter (src/contracts não tem lógica, EMENDA 26).
/**
 * Erro da Web API do Slack: `codigo` é o `error` da resposta (`invalid_auth`, `ratelimited`, `channel_not_found`…).
 * `tentarDepoisS` vem do `Retry-After` de um 429.
 */
export class ErroSlack extends Error {
  readonly codigo: string;
  readonly tentarDepoisS: number | null;
  constructor(codigo: string, tentarDepoisS: number | null = null) {
    super(`slack: ${codigo}`);
    this.name = "ErroSlack";
    this.codigo = codigo;
    this.tentarDepoisS = tentarDepoisS;
  }
}

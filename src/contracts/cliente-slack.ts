/**
 * ADR-200: a porta para a Web API do Slack. O adapter real (src/adapters/slack/cliente.ts) fala HTTP com slack.com; o
 * falso (src/adapters/slack/falso.ts) guarda o que foi chamado, para os testes e o e2e. Nenhum token sai desta porta
 * para log ou trilha.
 */
export type CredenciaisDoApp = { clientId: string; clientSecret: string; signingSecret: string };

export type AppCriado = { appId: string; credenciais: CredenciaisDoApp; urlInstalacao: string | null };

export type TokenDeConfiguracao = { token: string; refreshToken: string; expiraEm: number };

export type Instalacao = {
  botToken: string;
  appId: string;
  teamId: string;
  teamNome: string;
  botUserId: string;
  escopos: string[];
  /** O usuário do Slack que instalou (o dono): liga o Slack dele ao nod sem cartão extra. */
  instaladoPor: string;
};

export type MensagemDaThread = { user: string | null; botId: string | null; texto: string; ts: string };
export type InfoCanal = { nome: string; proposito: string; topico: string; privado: boolean };

export interface ClienteSlack {
  criarApp(tokenConfig: string, manifesto: Record<string, unknown>): Promise<AppCriado>;
  atualizarApp(tokenConfig: string, appId: string, manifesto: Record<string, unknown>): Promise<void>;
  apagarApp(tokenConfig: string, appId: string): Promise<void>;
  rotacionarTokenDeConfiguracao(refreshToken: string, agora: number): Promise<TokenDeConfiguracao>;
  trocarCodigoOAuth(e: { clientId: string; clientSecret: string; code: string; redirectUri: string }): Promise<Instalacao>;
  postarMensagem(botToken: string, m: { canal: string; texto: string; threadTs: string | null }): Promise<{ ts: string }>;
  mensagensDaThread(botToken: string, canal: string, threadTs: string, limite: number): Promise<MensagemDaThread[]>;
  nomeDoUsuario(botToken: string, userId: string): Promise<string>;
  infoDoCanal(botToken: string, canalId: string): Promise<InfoCanal>;
  listarCanais(botToken: string): Promise<{ id: string; nome: string; privado: boolean }[]>;
}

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

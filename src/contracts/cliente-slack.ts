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
  /** ADA-338: o manifesto atual do app (`apps.manifest.export`), para atualizar sem perder o endereço de eventos. */
  exportarManifesto(tokenConfig: string, appId: string): Promise<Record<string, unknown>>;
  apagarApp(tokenConfig: string, appId: string): Promise<void>;
  /**
   * ADA-341: o ícone do app (`apps.icon.set`, PNG de 512 a 2000 px), com o token de configuração do app que criamos.
   * Vale para o app já instalado, sem reinstalar.
   */
  definirIcone(tokenConfig: string, appId: string, png: Uint8Array): Promise<void>;
  rotacionarTokenDeConfiguracao(refreshToken: string, agora: number): Promise<TokenDeConfiguracao>;
  trocarCodigoOAuth(e: { clientId: string; clientSecret: string; code: string; redirectUri: string }): Promise<Instalacao>;
  postarMensagem(botToken: string, m: { canal: string; texto: string; threadTs: string | null }): Promise<{ ts: string }>;
  mensagensDaThread(botToken: string, canal: string, threadTs: string, limite: number): Promise<MensagemDaThread[]>;
  nomeDoUsuario(botToken: string, userId: string): Promise<string>;
  infoDoCanal(botToken: string, canalId: string): Promise<InfoCanal>;
  listarCanais(botToken: string): Promise<{ id: string; nome: string; privado: boolean }[]>;
  /** ADA-338 (agente de IA, `assistant:write`): os prompts do painel ao abrir uma conversa. */
  definirPromptsSugeridos(botToken: string, p: { canal: string; threadTs: string; prompts: readonly { title: string; message: string }[] }): Promise<void>;
  /** ADA-338: o "está pensando…" do painel; some sozinho quando o bot responde na thread. */
  definirStatus(botToken: string, p: { canal: string; threadTs: string; status: string }): Promise<void>;
}

/** ADR-200: os estados do app do Slack de um bot (a máquina de estados mora em src/domain/slack/estado-instalacao.ts). */
export const ESTADOS_SLACK = ["criando", "aguardando_instalacao", "pendente_admin", "conectado", "removido_no_slack", "negado", "erro"] as const;
export type EstadoSlack = (typeof ESTADOS_SLACK)[number];

/** Opção A (D1): quem fala com o bot no Slack, onde e quando ele responde. */
export type QuemFala = "time" | "escolhidas" | "so_eu";
export type OndeFala = "workspace" | "alguns_canais";
export type ModoResposta = "so_mencoes" | "seguir_thread";

/** ADR-200: o app do Slack de um bot, como a tela e os casos de uso o veem. Segredos nunca entram aqui (moram no cofre). */
export type AppSlack = {
  id: string;
  agenteId: string;
  estado: EstadoSlack;
  /** 8 caracteres da metade aleatória do token `sk_`, só para mostrar mascarado. */
  prefixo: string;
  appId: string | null;
  teamId: string | null;
  teamNome: string | null;
  botUserId: string | null;
  clientId: string | null;
  /** O usuário do Slack de quem instalou (o dono), que sempre fala com o bot. */
  instaladoPor: string | null;
  escopos: string[];
  quemFala: QuemFala;
  ondeFala: OndeFala;
  modoResposta: ModoResposta;
  pedidoAdminEm: number | null;
  ultimoEventoEm: number | null;
  criadoEm: number;
};

export type CanalSlack = { canalId: string; nome: string; privado: boolean };
export type PessoaSlack = { slackUserId: string; nome: string; pessoaNodId: string | null; liberadaEm: number };
export type ThreadSlack = { id: string; appId: string; canalId: string; chaveThread: string; conversaId: string; dm: boolean; canalNome: string | null };

export const DESFECHOS_EVENTO_SLACK = ["rodou", "ignorado", "fila_cheia", "pedir_liberacao", "canal_fora", "desconectado"] as const;
export type DesfechoEventoSlack = (typeof DESFECHOS_EVENTO_SLACK)[number];

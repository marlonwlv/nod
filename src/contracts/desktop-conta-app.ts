/**
 * ADA-242 (ADR-157 §3–4): os métodos da ponte da jornada A. Mora fora de desktop.ts pelo gatilho de 200 linhas da
 * EMENDA 26, como desktop-barra.ts. Os canais ficam em CANAIS_DESKTOP, com os outros.
 */
export type ResultadoGoogleConta = "convertida" | "escolher" | "recusado" | "sessao" | "sem_resposta" | "falhou";
export type PonteGoogleConta = {
  abrir(): Promise<{ porta: number; estado: string } | null>;
  ir(url: string): Promise<{ resultado: ResultadoGoogleConta }>;
  cancelar(): Promise<void>;
};

/** ADA-338 (ADR-200 "OAuth no app"): Levar/Instalar/Atualizar no Slack pelo app, com loopback e troca com prova. */
export type ResultadoSlackNoApp = "conectado" | "cancelado" | "recusado" | "sem_resposta" | "falhou";
export type PonteSlackNoApp = {
  /** O loopback e o desafio (SHA-256) da prova nova deste pedido; a prova fica no processo principal. */
  abrir(): Promise<{ porta: number; estado: string; desafio: string } | null>;
  ir(url: string): Promise<{ resultado: ResultadoSlackNoApp }>;
  cancelar(): Promise<void>;
};

/** Opcionais: o app instalado antes desta versão não tem, e a web confere. */
export type PonteContaNoApp = {
  /**
   * "Continuar com Google" para conta dentro do app (Mac e Windows). `abrir` abre a porta de volta no 127.0.0.1; `ir`
   * abre a URL do servidor no navegador do sistema, espera a volta e troca o código com a prova do processo principal.
   * Ausente: a página só oferece o código por e-mail no app.
   */
  googleConta?: PonteGoogleConta;
  /**
   * ADA-338: o consentimento do Slack abre no navegador do sistema, que não tem o cookie do app. Ausente (app antigo): a
   * página segue pelo caminho da web, como antes desta versão.
   */
  slackNoApp?: PonteSlackNoApp;
  /** "Já vi a tela Este computador", guardado nesta máquina. */
  esteComputador?: { jaViu(): Promise<boolean>; marcar(): Promise<void> };
};

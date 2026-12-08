import type { CapacidadeConector, Conector } from "./conector.ts";
import type { JeitoGithub } from "./github.ts";
import type { FrameSse, TipoFrame } from "./frame.ts";
import type { MotivoNegacao, MotivoPasse } from "./motivos.ts";
import type { PlanoTurno } from "./plano-turno.ts";
import type { ServicosLinear } from "./quadro-importacao.ts";
import type { ServicoRevisor } from "./revisao.ts";
import type { Rotina } from "./rotina.ts";
import type { LeituraDisco, NivelPressao, ServicoDasMaquinas } from "./trabalho.ts";

/** Identidade derivada do token de turno — o remetente nunca vem do texto (ADR-024). `IdentidadeSemTurno`: o que `cunhar` recebe. */
export type IdentidadeDeTurno = { turnoId: string; tenantId: string; pessoaId: string; agenteId: string };
export type IdentidadeSemTurno = Omit<IdentidadeDeTurno, "turnoId">;

/** definido em 2026-10-26 (NOD-374): `causa` = o app respondeu 401/403 à sonda (reconectar; re-sondar não resolve). */
export type ResultadoSonda = { ok: true; ferramentas: CapacidadeConector[] } | { ok: false; motivo: MotivoNegacao; causa?: "acesso_recusado" };

/**
 * Contrato `Services` completo (EMENDA 18). Genérico em `Trx` porque src/contracts não importa nada de fora (nem src/shared/types.ts); src/use-cases/tipos.ts fixa `Services = ServicesNod<Tx>`.
 * Fatias: planos/conectores/tokenTurno ← L5; interruptor ← L6; rotinas/sala ← L7; barramento ← L8;
 * catcher ← L4/L3; relogio ← L9 (relogio-sistema). L9 compõe.
 */
export interface ServicesNod<Trx> extends ServicosLinear {
  workspaces?: {
    id(i: { tenantId: string; pessoaId: string; conversaId: string }): Promise<string | null>;
    /** Pasta onde o harness abre e as que ele alcança; null quando não há projeto autorizado. */
    pastasDoHarness(i: { tenantId: string; pessoaId: string; conversaId: string }): Promise<{ ativa: string; aprovadas: string[] } | null>;
  };
  /**
   * definido em 2026-09-24 (ADR-048, revisto no mesmo dia): o GitHub pelo gh que a PESSOA já tem logado
   * no próprio Mac (anunciado pelo app ao conectar; no modo local, o deste processo e só para a dona
   * da máquina). null = o GitHub não nasce sozinho; segue pelo card de conexão.
   */
  github?: {
    /** O gh já logado no Mac conectado da pessoa do contexto: o registro automático nasce dele. */
    prontoSemConfiguracao(): Promise<Extract<JeitoGithub, "gh"> | null>;
    /**
     * Só no modo local (o servidor É o Mac): executa um item aprovado pelo gh desta máquina, se ela é da
     * dona (`escopo`). null = esta máquina não pode; o item espera o Mac da dona pela ponte.
     */
    executarNaMaquina?(escopo: { tenantId: string; pessoaId: string }, capacidade: string, argumentos: Record<string, unknown>): Promise<{ conteudo: string; isError: boolean } | null>;
  };
  computadores?: {
    /** NOD-96 (ADR-122): true = o computador da pessoa no motor; false = o docker por bot (só o vínculo 'por_bot' vale). */
    porPessoa?: boolean;
    /** definido em 2026-11-25: o computador só roda numa máquina Linux da pessoa (o motor; src/use-cases/computador-tem-lugar.ts). */
    soNoLinux?: boolean;
    executarAprovado(p: { tenantId: string; pessoaId: string; agenteId: string; turnoId: string; acaoId: string }): Promise<void>;
    /** ADR-083 (S5): o título do trabalho (ou "a conversa") que segura o computador que este turno pediu; null = não espera. */
    esperandoPor?(turnoId: string): string | null;
  };
  /**
   * ADR-190 (2026-11-20): o navegador do bot (adapters/fundo/navegadores.ts). `disponivel` = algum lugar roda o Chrome
   * agora (o plano oferece as navegador_*); `executarAprovado` roda a ação cifrada no item da decisão.
   */
  navegadores?: {
    disponivel(): boolean;
    /** `lembrar` (A3): a pessoa deixou marcado "Não perguntar de novo para …" (o `sempre` do cartão). */
    executarAprovado(p: { tenantId: string; pessoaId: string; agenteId: string; turnoId: string; acaoId: string; acao: string; lembrar?: boolean }): Promise<void>;
  };
  /**
   * ADR-197 (2026-11-26): o computador da pessoa (adapters/fundo/seu-computador.ts). `disponivel(pessoa)` = um Mac ou PC
   * dela atende agora (o plano oferece as seu_computador_*); `executarAprovado` grava a liberação do app que o cartão pediu.
   */
  seuComputador?: {
    disponivel(escopo: { tenantId: string; pessoaId: string }): { plataforma: "darwin" | "win32"; nome: string } | null;
    /** `lembrar` = "Sempre no {app}"; sem ele, "Permitir desta vez". */
    executarAprovado(p: { tenantId: string; pessoaId: string; agenteId: string; turnoId: string; acaoId: string; acao: string; lembrar?: boolean }): Promise<void>;
  };
  /**
   * definido em 2026-10-07 (ADR-083): o que só o processo sabe dos trabalhos — a última ferramenta de cada turno vivo
   * (o "último passo" da faixa) e a pressão de memória dos Macs da pessoa (#194). Ausente = nada a mostrar.
   */
  trabalhosVivos?: {
    ultimaFerramenta(turnoId: string): string | null;
    /** NOD-350: "2 subagentes trabalhando · 1 não terminou" (ou "Os 2 subagentes voltaram"); ganha da ferramenta no último passo. */
    resumoSubagentes?(turnoId: string): string | null;
    /**
     * ADR-085: com o pior processador e a maior carga por núcleo entre os Macs vivos dela (null = nenhum mandou). #219: e
     * o pior disco, com a histerese, e se algum app o mede. ADR-091: o maior uso da CPU e a pior fila (null = sem app novo).
     */
    memoria(pessoaId: string): { nivel: NivelPressao; totalMb: number; processador?: NivelPressao | null; carga?: number | null; uso?: number | null; fila?: NivelPressao | null; disco?: LeituraDisco | null; discoNivel?: NivelPressao | null; discoSuportado?: boolean; discoAcabaEmMs?: number | null } | null;
    /** ADR-085: a pessoa trocou o "uso do Mac" (gravado) — o puxar relê na próxima vez em vez de esperar o cache. */
    trocouUsoDoMac?(pessoaId: string): void;
  };
  /** A tela fala por máquina (2026-10-09): a leitura e o nome de cada máquina (trabalho.ts). Ausente = só a junta. */ maquinas?: ServicoDasMaquinas;
  /** ADA-13 (ADR-150): o importador do Canvas, fora da tx; ausente = importar recusa. */
  canvas?: { importar(url: string): Promise<import("./ferramentas-canvas.ts").ResultadoImportarCanvas> };
  /**
   * ADA-351: a busca do nod-pacote.json de um repositório público do GitHub (o gerir_apps instalar), fora da tx. Devolve o
   * JSON interpretado e a versão deste nod (o `nodMinimo` do pacote é comparado com ela); ausente = instalar recusa.
   */
  pacotes?: { buscar(url: string): Promise<{ ok: true; bruto: unknown; versaoNod: string } | { ok: false; erro: string }> };
  /**
   * ADA-252 (ADR-201): o serviço do workspace do time, o mesmo das rotas de Ajustes › Pessoas, para o gerir_workspace. Só com
   * NOD_WORKSPACES=1; abre a própria transação, então o chat o chama como efeito, fora da tx do turno (NOD-263, NOD-266).
   */
  workspaceDoTime?: import("./ferramentas-workspace-time.ts").ServicoWorkspaceDoTime;
  /** ADR-115 (2026-10-18): o revisor do Automático (revisao.ts). Ausente ou `config.ligado: false` = a decisão de hoje. */
  revisor?: ServicoRevisor;
  /** NOD-84 (ADR-139): a cifra do endereço do webhook; ausente = modo local. */
  webhooks?: { cifrar(texto: string): string };
  relogio: () => number;
  tokenTurno: {
    /** definido em 2026-09-16 (L9, pendência L5 §2): cunhar RECEBE a identidade — `autorizar` a devolve, logo ela entra aqui. */
    cunhar(turnoId: string, identidade: IdentidadeSemTurno): string;
    autorizar(token: string): IdentidadeDeTurno | null;
    revogar(turnoId: string): void;
  };
  planos: {
    emitir(trx: Trx, turnoId: string, machineId: string): Promise<PlanoTurno>;
    /** O plano emitido para um turno vivo (GET /api/interno/plano); null sem token/plano. */
    buscar(turnoId: string): PlanoTurno | null;
  };
  /** `semMensagem` (2026-09-28, ADR-050): as rotinas do perfil nascem pela confirmação dele, que escreve UMA linha com todas. */
  rotinas: { ativar(trx: Trx, propostaId: string, opcoes?: { semMensagem?: boolean }): Promise<Rotina> };
  conectores: {
    /** `contexto.rotina` (ADR-048): só turno de rotina pode usar o GitHub App da organização. Ausente = interativo. `somenteLeitura` (NOD-157): readOnlyHint da ferramenta; ausente = escrita, que só repete em 429. */
    chamar(conectorId: string, tool: string, args: Record<string, unknown>, contexto?: { rotina: boolean; somenteLeitura?: boolean }): Promise<{ conteudo: string; isError: boolean }>;
    // orcamentoMs (NOD-208): teto da sonda http inteira. manterVivos (NOD-374): não derruba o cliente vivo de outra chamada em curso. env (NOD-50): sonda este env candidato no lugar do guardado.
    sondar(conector: Conector, opcoes?: { orcamentoMs?: number; manterVivos?: boolean; env?: Record<string, string> }): Promise<ResultadoSonda>;
    descartar?(conectorId: string): Promise<void>; // NOD-50: fecha os clientes vivos (a chave mudou; o próximo uso sobe com o env novo)
  };
  interruptor: {
    registrar(turnoId: string, fn: () => Promise<void>): void;
    interromper(turnoId: string): Promise<boolean>;
  };
  /** `tipo` é rótulo snake_case ('plano_recebido', 'tool_use'), nunca prosa: CHECK catcher_registros_tipo (^[a-z_]+$) na 0002. */
  catcher: { registrar(trx: Trx, turnoId: string, tipo: string, dados: Record<string, unknown>): Promise<void> };
  sala: {
    encaminhar(trx: Trx, p: { turnoId: string; paraAgente: string; motivo: string }): Promise<{ ok: true }>;
    passar(trx: Trx, p: { turnoId: string; motivo: MotivoPasse }): Promise<{ ok: true }>;
    /** pedir_a_bot (ADR-058) para quem só tem o turnoId. */
    pedir(trx: Trx, p: { turnoId: string; agente: string; pedido: string; contexto?: string }): Promise<{ tarefaId: string }>;
  };
  barramento: /** null = um `turno.delta` guardado para sair junto com os próximos (src/services/barramento.ts, juntarDeltasMs). */ { publicar(pessoaId: string, tipo: TipoFrame, dados: Record<string, unknown>): FrameSse | null };
}

export type { CasoNod, ContextoFerramenta, SaidaCasoDeUso, UseCasesNod } from "./servicos-casos-nod.ts";
export { USE_CASE_POR_FERRAMENTA } from "./servicos-mapa.ts";

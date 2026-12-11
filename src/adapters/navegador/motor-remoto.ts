import type { LugarNavegador } from "../../contracts/navegador-do-bot.ts";
import type { OperacaoMotorNavegador } from "../../contracts/navegador-maquina.ts";
import type { Escopo } from "../../shared/types.ts";
import type { CanalNavegador } from "./canal-maquina.ts";
import { contadorDeGeracoes, FalhaNavegador, JS_IDENTIDADE_SNAPSHOT, lerIdentidadeSnapshot, snapshotCercado, type AbaMotor, type ArquivoEnviado, type ArquivoSalvo, type FatiaRecurso, type CamposDeLogin, type LeituraNavegador, type MotorNavegador, type RefLida, type SessaoNavegador, type SnapshotNavegador } from "./motor-agent-browser.ts";
import type { ElementoNaPagina } from "../../domain/navegador-ensinar.ts";
import type { Assentamento } from "../../domain/navegador-quietude.ts";
import { lerValor } from "./operacoes-remotas.ts";
import { criarFilaPorAba, type ObservadorFila } from "./fila-por-aba.ts";

/**
 * O `MotorNavegador` de um lugar fora do servidor (ADR-190, decisão 5): o Mac da pessoa pelo app, ou uma máquina sempre
 * ligada dela pelo motor. Cada chamada vira um comando na fila da máquina (`canal-maquina.ts`); lá, o mesmo
 * `criarMotorAgentBrowser` executa (`src/adapters/executor/navegador.ts`) e a resposta volta pela ponte. O portão não vê a
 * diferença: a falha da máquina chega como a `FalhaNavegador` do motor local.
 *
 * `portaDoStream` é null: a vista ao vivo de um lugar remoto vem do WebSocket que a máquina abre (`vivo-maquina.ts`).
 */

/** definido em 2026-11-20: os mesmos prazos do motor local (30 s comum, 60 s ao abrir e baixar, 12 s no esperar). */
const PRAZO_COMUM_MS = 30_000;
const PRAZO_LONGO_MS = 60_000;
const PRAZO_ESPERAR_MS = 12_000;
/**
 * O snapshot (XUM-53) é longo: um só comando faz identidade, árvore, diálogo, print e identidade de novo, e repete até
 * três vezes se a página mudar no meio. Com o prazo comum, o servidor desistia enquanto a máquina ainda capturava (e a
 * fila do bot lá seguia presa nele); antes eram duas idas de 30 s, a leitura e o print.
 */
const LONGOS: ReadonlySet<OperacaoMotorNavegador> = new Set(["abrir", "historico", "abaNova", "baixar", "pdf", "snapshot"]);

export function prazoDaOperacao(op: OperacaoMotorNavegador): number {
  if (op === "esperar") return PRAZO_ESPERAR_MS;
  return LONGOS.has(op) ? PRAZO_LONGO_MS : PRAZO_COMUM_MS;
}

/** XUM-66: a recusa da aba anônima numa máquina com o app de antes (o bot lê; nunca abre o perfil guardado no lugar). */
export const INCOGNITO_SEM_SUPORTE = "o app do nod nesta máquina é anterior à aba anônima; nada foi aberto. Peça à pessoa para atualizar o app, ou abra no perfil do bot (persistente)";

export function criarMotorRemoto(o: { canal: CanalNavegador; escopo: Escopo; maquinaId: string; lugar: LugarNavegador; aoFila?: ObservadorFila }): MotorNavegador {
  // A aba ativa pertence à sessão remota. Serializar aqui impede que dois prazos comecem juntos no servidor e que o
  // segundo comando seja entregue enquanto o primeiro ainda pode estar produzindo efeito na máquina.
  // XUM-70: a espera na fila do servidor (antes de o comando ir à máquina) vai à telemetria do portão.
  const naFila = criarFilaPorAba(o.aoFila ? { observar: o.aoFila } : {});
  async function chamar(op: OperacaoMotorNavegador, s: SessaoNavegador, args: readonly unknown[]): Promise<unknown> {
    return naFila(s.agenteId, async () => {
      // XUM-69: o prazo absoluto da sessão (a sonda curta antes do clique) vale aqui como no motor local: o que venceu
      // esperando a vez não vai à máquina (como o `naVez` do motor local).
      if (s.prazoEm !== undefined && s.prazoEm <= Date.now()) throw new FalhaNavegador("tempo_esgotado", "o prazo venceu na fila; nada foi executado");
      const prazo = s.prazoEm === undefined ? prazoDaOperacao(op) : Math.min(prazoDaOperacao(op), s.prazoEm - Date.now());
      // XUM-66: o app de antes ignoraria o `perfil` e abriria o perfil guardado do bot. Sem o anúncio, nada vai.
      if (s.perfil === "incognito" && !atende("perfil_incognito")) throw new FalhaNavegador("indisponivel", INCOGNITO_SEM_SUPORTE);
      const r = await o.canal.enviar(o.escopo, o.maquinaId, { tipo: "motor", agenteId: s.agenteId, ...(s.pastaDoBot ? { pastaDoBot: s.pastaDoBot } : {}), ...(s.perfil === "incognito" ? { perfil: "incognito" } : {}), operacao: op, args }, prazo);
      if (!r.ok) throw new FalhaNavegador(r.motivo, r.detalhe);
      return lerValor(op, r.valor);
    }, s.agenteId);
  }
  const vazio = async (op: OperacaoMotorNavegador, s: SessaoNavegador, args: readonly unknown[]) => { await chamar(op, s, args); };
  /** XUM-64: a ação que volta com o assentamento da página da máquina (já conferido por `lerValor`). */
  const acao = async (op: OperacaoMotorNavegador, s: SessaoNavegador, args: readonly unknown[]) => (await chamar(op, s, args)) as Assentamento | undefined;
  /** A máquina anunciou que conhece a operação `snapshot` (XUM-53); o app de antes descarta o comando sem responder. */
  const atende = (recurso: string) => o.canal.ligadas(o.escopo).some((x) => x.maquinaId === o.maquinaId && x.recursos.includes(recurso));
  const atendeSnapshot = () => atende("snapshot");
  const geracoes = contadorDeGeracoes();

  return {
    lugar: o.lugar,
    abrir: async (s, url, novaAba) => (await chamar("abrir", s, [url, novaAba === true])) as { url: string; titulo: string; targetId?: string; assentamento?: Assentamento },
    ler: async (s, l) => (await chamar("ler", s, [l ?? {}])) as LeituraNavegador,
    snapshot: async (s, l) => {
      if (atendeSnapshot()) return (await chamar("snapshot", s, [l ?? {}])) as SnapshotNavegador;
      // App antigo: o mesmo cerco, com operações que ele já tem (várias idas à fila, sem os diálogos, mas nunca misturado).
      return snapshotCercado({
        identidade: async () => lerIdentidadeSnapshot(await chamar("avaliar", s, [JS_IDENTIDADE_SNAPSHOT])),
        ler: async () => (await chamar("ler", s, [l ?? {}])) as LeituraNavegador,
        dialogos: async () => [],
        print: async () => (await chamar("print", s, [{}])) as { jpeg: string },
        geracao: (chave) => geracoes.proxima(s.agenteId, chave),
      });
    },
    clicar: (s, alvo, duplo) => acao("clicar", s, [alvo, duplo === true]),
    preencher: (s, alvo, t) => acao("preencher", s, [alvo, t]),
    digitar: (s, alvo, t) => acao("digitar", s, [alvo, t]),
    tecla: (s, t) => acao("tecla", s, [t]),
    rolar: (s, r) => acao("rolar", s, [r]),
    esperar: (s, e) => acao("esperar", s, [e]),
    print: async (s, p) => (await chamar("print", s, [p ?? {}])) as { jpeg: string },
    texto: async (s, alvo) => (await chamar("texto", s, [alvo ?? null])) as string,
    obter: (s, oQue, alvo, nome) => chamar("obter", s, [oQue, alvo ?? null, nome ?? null]),
    estilos: async (s, alvo) => (await chamar("estilos", s, [alvo])) as Record<string, string>,
    selecionar: (s, alvo, opcoes) => acao("selecionar", s, [alvo, [...opcoes]]),
    marcar: (s, alvo, marcado) => acao("marcar", s, [alvo, marcado]),
    passarMouse: (s, alvo) => acao("passarMouse", s, [alvo]),
    arrastar: (s, de, para) => acao("arrastar", s, [de, para]),
    mouse: (s, m) => acao("mouse", s, [m]),
    historico: (s, qual) => acao("historico", s, [qual]),
    abas: async (s) => (await chamar("abas", s, [])) as AbaMotor[],
    abaNova: (s, url) => vazio("abaNova", s, [url ?? null]),
    abaTrocar: (s, id) => vazio("abaTrocar", s, [id]),
    abaFechar: (s, id) => vazio("abaFechar", s, [id ?? null]),
    quadro: (s, alvo) => vazio("quadro", s, [alvo]),
    dialogo: (s, aceitar, t) => acao("dialogo", s, [aceitar, t ?? null]),
    baixar: async (s, alvo, nome) => (await chamar("baixar", s, [alvo, nome])) as ArquivoSalvo,
    enviarArquivo: async (s, alvo, nomes) => (await chamar("enviarArquivo", s, [alvo, [...nomes]])) as ArquivoEnviado[] | undefined,
    pdf: async (s, nome) => (await chamar("pdf", s, [nome])) as ArquivoSalvo,
    lerRecurso: async (s, id, inicio) => (await chamar("lerRecurso", s, [id, inicio])) as FatiaRecurso,
    procurar: (s, p) => acao("procurar", s, [p]),
    avaliar: (s, expressao) => chamar("avaliar", s, [expressao]),
    focado: async (s) => (await chamar("focado", s, [])) as RefLida | null,
    descreverElemento: async (s, ponto) => (await chamar("descreverElemento", s, [ponto])) as ElementoNaPagina | null,
    url: async (s) => (await chamar("url", s, [])) as string,
    camposDeLogin: async (s) => (await chamar("camposDeLogin", s, [])) as CamposDeLogin,
    // O texto (segredo do cofre do nod, código do SMS) vai à máquina no corpo do comando, pela ponte (HTTPS + chave da
    // máquina); lá entra pelo relay local, como aqui.
    inserirTexto: (s, alvo, t) => vazio("inserirTexto", s, [alvo, t]),
    definirCookies: (s, cookies) => vazio("definirCookies", s, [cookies.map((c) => ({ ...c }))]),
    portaDoStream: async () => null,
    tamanho: (s, w, h) => vazio("tamanho", s, [w, h]),
    fechar: (s) => vazio("fechar", s, []),
  };
}

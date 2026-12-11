import type { ContaLivre, EstadoContaNaMaquina, IaComConta } from "../contracts/contas-ia.ts";
import { IAS_COM_CONTA } from "../contracts/contas-ia.ts";
import type { IdHarness } from "../contracts/harness.ts";
import type { EpochMs } from "../contracts/ids.ts";
import { PRAZO_SEM_HORARIO_MS } from "./contas-da-ia.ts";
import { noNa } from "./desvios-da-conversa.ts";

/**
 * As contas de IA da pessoa em todas as máquinas (definido em 2026-10-13, ADR-102). Puro: `agora` por parâmetro, o
 * sha256 da impressão é feito por quem chama (ADR-018).
 *
 * As regras da ADR-101 continuam, agora com uma lista só (Claude e ChatGPT intercalados), e desde 2026-10-16 (ADR-108)
 * a lista é a FILA: cada conta tem "na fila" (`entraNaTrocaAutomatica`, para toda conta, pessoal ou corporativa) e o
 * "Perguntar antes"/"Trocar sozinho" saiu.
 *  1. Por IA, a conta em uso é a primeira da IA NA FILA (na ordem da pessoa) logada na máquina do turno e livre; senão a
 *     escolhida pela pessoa ("Seguir com"), se livre — conta fora da fila só entra assim; senão, se nenhuma conta da IA
 *     logada nesta máquina está na fila, a primeira dela aqui, para a pessoa nunca ficar sem IA (E4; é o que a máquina
 *     fazia antes da fila); senão nenhuma — a pessoa decide.
 *  2. Entre IAs, vale a posição da conta em uso de cada uma: a lista intercalada decide quem responde. Passar de um
 *     provedor para o outro só vale no Automático (bot com IA fixa nunca troca de IA, R2).
 *  3. O limite é da conta, não da máquina.
 *  4. XUM-78 (07/12/2026, emenda da ADR-108): a fila é a única ordem. No limite, segue a próxima conta livre da fila, seja
 *     de qual provedor for; nenhuma preferência escondida pela mesma IA, e a ordem própria do bot não reordena as IAs por
 *     cima da fila (ela só vale sem conta anunciada na máquina, no escolherHarness).
 */

export type ContaDaPessoa = {
  id: string;
  ia: IaComConta;
  apelido: string;
  plano: string | null;
  corporativa: boolean;
  posicao: number;
  entraNaTrocaAutomatica: boolean;
  noLimiteAte: EpochMs | null;
  removidaEm: EpochMs | null;
};

export type VinculoDaConta = { contaId: string; maquinaId: string; estado: EstadoContaNaMaquina; sairPedidoEm: EpochMs | null };

/** O texto que vira a impressão (sha256 hex): a mesma conta na mesma pessoa dá o mesmo hash em qualquer máquina. */
export function textoDaImpressaoDaConta(p: { pessoaId: string; ia: IaComConta; email: string; orgId: string | null }): string {
  return `nod-conta-v1\n${p.pessoaId}\n${p.ia}\n${p.email.trim().toLowerCase()}\n${(p.orgId ?? "").trim().toLowerCase()}`;
}

export const IMPRESSAO = /^[0-9a-f]{64}$/;

export const ehIaComConta = (v: unknown): v is IaComConta => typeof v === "string" && (IAS_COM_CONTA as readonly string[]).includes(v);

const livre = (c: Pick<ContaDaPessoa, "noLimiteAte">, agora: EpochMs) => c.noLimiteAte === null || c.noLimiteAte <= agora;
/**
 * ADR-108 (R1/E2): "na fila" vale para toda conta. A 1ª conta de cada IA nasce na fila; a 2ª em diante nasce fora e só
 * entra quando a pessoa liga (com o aviso dos termos de uso, ADR-101 §4). NOD-308: a corporativa segue a mesma regra.
 */
export const naFila = (c: Pick<ContaDaPessoa, "entraNaTrocaAutomatica">): boolean => c.entraNaTrocaAutomatica;
const emOrdem = <T extends ContaDaPessoa>(contas: readonly T[]): T[] => contas.filter((c) => c.removidaEm === null).sort((a, b) => a.posicao - b.posicao);

/**
 * A conta em uso de uma IA entre as logadas na máquina (já em ordem). null = nenhuma utilizável sem a pessoa decidir.
 * Sem conta da IA na fila nesta máquina, vale a primeira dela aqui (E4); com alguma, conta fora da fila só entra pela
 * escolha da pessoa (o consentimento dos termos é por conta, ADR-101 §4).
 */
function contaEmUsoDaIa<T extends ContaDaPessoa>(daIa: readonly T[], p: { escolhida: string | null; agora: EpochMs }): T | null {
  const daFila = daIa.find((c) => naFila(c) && livre(c, p.agora));
  if (daFila) return daFila;
  const escolhida = daIa.find((c) => c.id === p.escolhida);
  if (escolhida && livre(escolhida, p.agora)) return escolhida;
  const [primeira] = daIa;
  if (!daIa.some(naFila) && primeira && livre(primeira, p.agora)) return primeira;
  return null;
}

export type ContaDoTurno<T extends ContaDaPessoa = ContaDaPessoa> = {
  /** A conta de cada IA que tem conta logada na máquina (null = nenhuma utilizável agora). */
  porIa: Partial<Record<IaComConta, T | null>>;
  /** A ordem das IAs para o escolherHarness: as com conta em uso, pela posição dela na fila (XUM-78: nunca pela do bot). */
  ordemIas: IdHarness[];
  /** IAs com conta nesta máquina mas nenhuma utilizável agora: entram no `noLimite` do escolherHarness. */
  iasSemConta: IaComConta[];
};

/**
 * A conta do próximo turno numa máquina. null = a máquina não anunciou conta nenhuma (motor ou app antigo, ou ainda sem
 * login): o turno segue como hoje, sem `plano.conta`.
 */
export function contaDoTurno<T extends ContaDaPessoa>(p: {
  contas: readonly T[];
  /** Os ids das contas `pronta` na máquina do turno, sem saída pedida. */
  naMaquina: ReadonlySet<string>;
  escolhidas: Partial<Record<IaComConta, string>>;
  agora: EpochMs;
}): ContaDoTurno<T> | null {
  const lista = emOrdem(p.contas).filter((c) => p.naMaquina.has(c.id));
  if (lista.length === 0) return null;
  const porIa: Partial<Record<IaComConta, T | null>> = {};
  for (const ia of IAS_COM_CONTA) {
    const daIa = lista.filter((c) => c.ia === ia);
    if (daIa.length > 0) porIa[ia] = contaEmUsoDaIa(daIa, { escolhida: p.escolhidas[ia] ?? null, agora: p.agora });
  }
  const comConta = IAS_COM_CONTA.filter((ia) => porIa[ia]);
  const naOrdem = [...comConta].sort((a, b) => porIa[a]!.posicao - porIa[b]!.posicao);
  const iasSemConta = IAS_COM_CONTA.filter((ia) => porIa[ia] === null);
  return { porIa, ordemIas: naOrdem, iasSemConta };
}

export type DecisaoDoLimiteDaConta =
  /**
   * `soDaIa` (XUM-78): a troca olhou só as contas da IA (bot em "Uma IA só", ou o fundo que não troca de IA) — a linha diz
   * "próxima do ChatGPT na fila", não "próxima da fila".
   */
  | { tipo: "trocou"; para: ContaDaPessoa; soDaIa?: boolean }
  /**
   * XUM-78: a próxima da fila é de outra IA. `mesmaIa` = a conta livre da mesma IA que vem depois na fila, para quem não
   * pode trocar de IA (o fundo sem task, NOD-224; a task sem a outra IA pronta na máquina dela): segue nela.
   */
  | { tipo: "outra_ia"; para: ContaDaPessoa; mesmaIa: ContaDaPessoa | null }
  | { tipo: "perguntar"; livres: ContaLivre[] }
  | { tipo: "todas_no_limite"; voltaEm: EpochMs | null };

/**
 * A conta `contaId` bateu no limite até `ate` (o horário do fornecedor; sem ele, 1 h). XUM-78 (emenda da ADR-108): segue
 * a FILA — a conta em uso de cada IA na máquina (a primeira dela na fila livre, ou a escolhida) e, entre elas, a de menor
 * posição: da mesma IA é "trocou", de outra é "outra_ia" (só no Automático). Antes a mesma IA vinha primeiro mesmo com
 * outra IA antes dela na fila — a regra escondida que esta emenda tirou. Com `iaFixa` (bot em "Uma IA só", R2), só as
 * contas dela contam, na ordem da fila: nunca troca de IA. Senão pergunta com as contas livres (na máquina, noutra máquina
 * ou em nenhuma: "Entrar com ela aqui"). Nenhuma livre: todas no limite, com a volta mais cedo.
 */
export function decidirLimiteDaConta(p: {
  contas: readonly ContaDaPessoa[];
  naMaquina: ReadonlySet<string>;
  /** As contas `pronta` noutra máquina da pessoa (id → a máquina), para "Rodar no <nome> desta vez". */
  noutraMaquina: ReadonlyMap<string, { id: string; nome: string }>;
  escolhidas: Partial<Record<IaComConta, string>>;
  /**
   * A IA fixa do bot (R2); null/ausente = Automático. definido em 2026-10-15 (NOD-283, decisão da NOD-224): o bot tem a
   * IA fixa — nunca `outra_ia`, e só contas da mesma IA em `livres` (sem conta livre dela, espera e diz a hora). Quem
   * chama também filtra as contas (contasDaIaDoTurno).
   */
  iaFixa?: IaComConta | null;
  contaId: string;
  ate: EpochMs | null;
  agora: EpochMs;
}): { contas: ContaDaPessoa[]; decisao: DecisaoDoLimiteDaConta } {
  const ate = p.ate ?? p.agora + PRAZO_SEM_HORARIO_MS;
  const contas = p.contas.map((c) => (c.id === p.contaId ? { ...c, noLimiteAte: ate } : c));
  const conta = contas.find((c) => c.id === p.contaId);
  if (!conta) return { contas, decisao: { tipo: "todas_no_limite", voltaEm: ate } };
  const daIaFixa = (c: ContaDaPessoa) => !p.iaFixa || c.ia === p.iaFixa;
  // R2: com a IA fixa, as contas das outras IAs nem entram na conta (nem como "livres").
  const naMaquina = p.iaFixa ? new Set([...p.naMaquina].filter((id) => contas.find((c) => c.id === id)?.ia === p.iaFixa)) : p.naMaquina;
  // A conta que acabou de atingir o limite deixa de ser escolhida. Uma escolha de OUTRA conta da IA continua valendo:
  // ela foi explícita e pode ser justamente a próxima conta livre fora da fila (NOD-401, revisão rodada 5).
  const escolhidas = { ...p.escolhidas };
  if (escolhidas[conta.ia] === conta.id) delete escolhidas[conta.ia];
  const proximo = contaDoTurno({ contas, naMaquina, escolhidas, agora: p.agora });
  // `ordemIas` já vem pela posição da conta em uso de cada IA: a primeira é a próxima da fila (a que parou não é livre).
  const [daFila] = (proximo?.ordemIas ?? []).map((ia) => proximo!.porIa[ia as IaComConta]).filter((c): c is ContaDaPessoa => !!c && c.id !== conta.id);
  const mesmaIa = proximo?.porIa[conta.ia] ?? null;
  if (daFila && daFila.ia === conta.ia) return { contas, decisao: { tipo: "trocou", para: daFila, ...(p.iaFixa ? { soDaIa: true } : {}) } };
  if (daFila) return { contas, decisao: { tipo: "outra_ia", para: daFila, mesmaIa: mesmaIa && mesmaIa.id !== conta.id ? mesmaIa : null } };
  const livres: ContaLivre[] = emOrdem(contas)
    .filter((c) => c.id !== conta.id && livre(c, p.agora) && daIaFixa(c))
    .map((c) => ({ id: c.id, apelido: c.apelido, ia: c.ia, naMaquina: naMaquina.has(c.id), outraMaquina: p.noutraMaquina.get(c.id) ?? null }));
  if (livres.length > 0) return { contas, decisao: { tipo: "perguntar", livres } };
  const voltas = emOrdem(contas).filter(daIaFixa).map((c) => c.noLimiteAte).filter((t): t is number => t !== null && t > p.agora);
  return { contas, decisao: { tipo: "todas_no_limite", voltaEm: voltas.length > 0 ? Math.min(...voltas) : null } };
}

/**
 * ADR-108 (R4): quando a IA `ia` volta a servir pela lista — pela MESMA regra da conta em uso (`contaEmUsoDaIa`): a
 * primeira conta dela na fila que sai do limite, a escolhida, ou, sem conta da IA na fila, a primeira dela. Revisão do PR
 * 2 (C2): com `naMaquina`, só as contas logadas na máquina-alvo contam (uma conta livre só noutra máquina não traz a IA de
 * volta para o bot). null = alguma já serve, ou nenhuma das que contam diz quando volta, ou a IA não tem conta ali.
 */
export function voltaDaIa(contas: readonly ContaDaPessoa[], ia: IaComConta, agora: EpochMs, p: { naMaquina?: ReadonlySet<string>; escolhida?: string | null } = {}): EpochMs | null {
  const daIa = emOrdem(contas).filter((c) => c.ia === ia && (!p.naMaquina || p.naMaquina.has(c.id)));
  if (daIa.length === 0 || contaEmUsoDaIa(daIa, { escolhida: p.escolhida ?? null, agora }) !== null) return null;
  const candidatas = [...(daIa.some(naFila) ? daIa.filter(naFila) : daIa.slice(0, 1)), ...daIa.filter((c) => c.id === p.escolhida)];
  const voltas = candidatas.map((c) => c.noLimiteAte).filter((t): t is number => t !== null && t > agora);
  return voltas.length > 0 ? Math.min(...voltas) : null;
}

/**
 * Revisão do PR 2 (I4): a fila da IA voltou a ter conta livre entre as contas dadas (com `naMaquina`, só as logadas nela)?
 * Sem conta da IA na fila, false (a escolhida fora da fila é o único caminho, e fica).
 */
export function filaLivre(contas: readonly ContaDaPessoa[], ia: IaComConta, agora: EpochMs, naMaquina?: ReadonlySet<string>): boolean {
  return emOrdem(contas).some((c) => c.ia === ia && naFila(c) && livre(c, agora) && (!naMaquina || naMaquina.has(c.id)));
}

/** A ordem das IAs da pessoa derivada da lista (suposição 3 da ADR-102): a primeira aparição de cada IA, depois as outras. */
export function ordemIasDaLista(contas: readonly ContaDaPessoa[], padrao: readonly IdHarness[]): IdHarness[] {
  const vistas: IdHarness[] = [];
  for (const c of emOrdem(contas)) if (!vistas.includes(c.ia)) vistas.push(c.ia);
  return [...vistas, ...padrao.filter((ia) => !vistas.includes(ia))];
}

/**
 * definido em 2026-10-15 (NOD-283, CA 10): o vínculo marcado `sem_acesso` em `semAcessoEm` segue assim quando a máquina
 * anuncia a conta `pronta` sem um login mais novo (o app anterior anuncia `pronta` pela conferência de login). Um login
 * depois da marca é intenção da pessoa: volta a valer o que a máquina diz.
 */
export function vinculoSegueSemAcesso(semAcessoEm: EpochMs | null, anunciado: EstadoContaNaMaquina, logadaEm: EpochMs): boolean {
  return semAcessoEm !== null && anunciado === "pronta" && logadaEm <= semAcessoEm;
}

/**
 * O que fazer com uma conta anunciada por uma máquina (R4 da revisão): conta nova → criar; existente → atualizar o
 * vínculo; removida e logada ANTES da remoção → pedir saída (a máquina não tinha recebido o pedido); removida e logada
 * depois → voltar à lista (um login novo é intenção da pessoa).
 */
export function decidirAnuncio(existente: Pick<ContaDaPessoa, "removidaEm"> | null, logadaEm: EpochMs): "criar" | "atualizar" | "voltar" | "sair" {
  if (!existente) return "criar";
  if (existente.removidaEm === null) return "atualizar";
  return logadaEm > existente.removidaEm ? "voltar" : "sair";
}

/** O apelido de uma conta nova sem sugestão: "Conta N", N = a posição dela na lista. */
export const apelidoPadrao = (posicao: number): string => `Conta ${posicao}`;

/** "Claude" / "ChatGPT" — o provedor como a conversa o chama (o mesmo de `nomeDaConta`). */
export const nomeDoProvedorDaConta = (ia: IaComConta): string => (ia === "claude-cli" ? "Claude" : "ChatGPT");
const nomeDaIaDaConta = nomeDoProvedorDaConta;

/** "Claude · Lumen" — como a conversa e a tela chamam a conta. */
export const nomeDaConta = (c: { ia: IaComConta; apelido: string }): string => `${nomeDoProvedorDaConta(c.ia)} · ${c.apelido}`;

/**
 * XUM-77 (07/12, pedido do Marlon): o alcance do "todas no limite". A decisão olha só as IAs que podem pegar o turno (a
 * fixa do bot, ou as prontas na máquina), então "Todas as suas contas" mentia quando outro provedor ainda tinha saldo.
 * - `provedor`: as contas desta IA acabaram, mas `outra` (a primeira conta livre de outro provedor, na ordem da lista) tem
 *   saldo — a frase diz o provedor e a nota oferece seguir nele;
 * - `unica`: a pessoa só tem esta conta;
 * - `todas`: todos os provedores conectados estão no limite.
 * `daIa` = quantas contas desta IA a pessoa tem (singular/plural da frase).
 */
export type AlcanceDoLimite =
  | { tipo: "provedor"; ia: IaComConta; daIa: number; outra: ContaDaPessoa }
  | { tipo: "unica"; ia: IaComConta }
  | { tipo: "todas" };

export function alcanceDoLimite(contas: readonly ContaDaPessoa[], ia: IaComConta, agora: EpochMs): AlcanceDoLimite {
  const ativas = emOrdem(contas);
  const outra = ativas.find((c) => c.ia !== ia && livre(c, agora));
  const daIa = ativas.filter((c) => c.ia === ia).length;
  if (outra) return { tipo: "provedor", ia, daIa: Math.max(1, daIa), outra };
  if (ativas.length <= 1) return { tipo: "unica", ia };
  return { tipo: "todas" };
}

/**
 * XUM-77: a conta do outro provedor que dá para usar agora (a primeira livre de outra IA, na ordem da lista), ou null.
 * QA-342 (QA do #506): com `prontas`, só a que está pronta numa máquina viva da pessoa — a conta sem login em toda
 * máquina não é saída: o botão "Responder com…" recusava e a linha da tarefa mandava trocar para uma IA que não roda.
 */
export function outraContaComSaldo(contas: readonly ContaDaPessoa[], ia: IaComConta, agora: EpochMs, prontas?: ReadonlySet<string>): ContaDaPessoa | null {
  return emOrdem(contas).find((c) => c.ia !== ia && livre(c, agora) && (!prontas || prontas.has(c.id))) ?? null;
}

/** XUM-77: o outro provedor com saldo (a IA de `outraContaComSaldo`), ou null. */
export function outraIaComSaldo(contas: readonly ContaDaPessoa[], ia: IaComConta, agora: EpochMs, prontas?: ReadonlySet<string>): IaComConta | null {
  return outraContaComSaldo(contas, ia, agora, prontas)?.ia ?? null;
}

/** A frase de "nenhuma conta serve" pelo alcance: o provedor quando outro tem saldo; "Todas" só quando todos acabaram. */
export function fraseDoAlcance(a: AlcanceDoLimite | null, voltaEm: EpochMs | null, quandoVolta: (t: EpochMs) => string): string {
  const volta = (primeira: boolean) => (voltaEm !== null ? `. ${primeira ? "A primeira volta" : "Volta"} ${quandoVolta(voltaEm)}` : "");
  if (a?.tipo === "unica") return `Sua conta do ${nomeDoProvedorDaConta(a.ia)} está no limite${volta(false)}.`;
  if (a?.tipo === "provedor") {
    return a.daIa === 1
      ? `Sua conta do ${nomeDoProvedorDaConta(a.ia)} está no limite${volta(false)}.`
      : `Suas contas do ${nomeDoProvedorDaConta(a.ia)} estão no limite${volta(true)}.`;
  }
  return `Todas as suas contas estão no limite${volta(true)}.`;
}

/**
 * A frase da conversa (ADR-102 suposição 2: a conta pelo apelido). `quando` dá a hora ("14:00") e `quandoVolta` a hora
 * com a preposição ("às 14:00"). ADR-108 (R7) e XUM-78: a troca é uma linha leve — quem acabou, de qual IA, quando
 * (`acabouEm`, o instante do limite) e para onde seguiu pela fila.
 */
export function fraseDoLimiteDaConta(
  de: { ia: IaComConta; apelido: string },
  d: DecisaoDoLimiteDaConta,
  p: { maquina: string | null; quando: (t: EpochMs) => string; quandoVolta: (t: EpochMs) => string; voltaEm: EpochMs | null; origem?: string; acabouEm?: EpochMs; alcance?: AlcanceDoLimite | null },
): string {
  // Lote B (2026-11-22): o artigo pela máquina ("no MacBook", "na VM"), não sempre "na".
  const onde = p.maquina ? ` ${noNa(p.maquina)}` : "";
  const noLimite = `${nomeDaConta(de)} no limite${onde}${p.voltaEm !== null ? ` até ${p.quando(p.voltaEm)}` : ""}.`;
  // NOD-284 (suposição da NOD-230, 2026-10-15): a sala não refaz sozinha a fala cortada — nunca "Seguindo com" ali.
  if ((d.tipo === "trocou" || d.tipo === "outra_ia") && p.origem === "sala") return `${noLimite} Fale de novo para seguir com ${nomeDaConta(d.para)}.`;
  // XUM-78 (Paper D5, J2-1/3/4): uma linha só, na mesma IA ou noutra — quem acabou (e de qual IA), quando e para onde foi
  // pela fila: "Pessoal (ChatGPT) acabou às 14:02 → seguindo no Claude · Marlon, próxima da fila". Olhando só as contas da IA
  // (bot em "Uma IA só"), "próxima do ChatGPT na fila". A volta da conta que parou fica no aviso de cota.
  if (d.tipo === "trocou" || d.tipo === "outra_ia") {
    const proxima = d.tipo === "trocou" && d.soDaIa ? `próxima do ${nomeDaIaDaConta(d.para.ia)} na fila` : "próxima da fila";
    return `${de.apelido} (${nomeDaIaDaConta(de.ia)}) acabou${p.acabouEm !== undefined ? ` às ${p.quando(p.acabouEm)}` : ""} → seguindo no ${nomeDaConta(d.para)}, ${proxima}`;
  }
  if (d.tipo === "perguntar") {
    const aqui = d.livres.filter((c) => c.naMaquina);
    if (aqui.length > 0) return `${noLimite} Seguir com ${aqui.length === 1 ? nomeDaConta(aqui[0]!) : "outra conta"}?`;
    const [primeira] = d.livres;
    return `${noLimite} ${nomeDaConta(primeira!)} está livre, mas ${p.maquina ? `não está ${noNa(p.maquina)}` : "não está nesta máquina"}.`;
  }
  // XUM-77: sem o alcance (quem chama não tem a lista inteira), vale a frase de antes.
  return fraseDoAlcance(p.alcance ?? null, d.voltaEm, p.quandoVolta);
}

import type { ColunaQuadro, OpQuadro, TarefaQuadro } from "../contracts/quadro.ts";
import { falaMaisRecente, type Fala } from "./fala-da-pessoa.ts";

const normalizar = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim().replace(/\s+/g, " ");
const nomeEtapa = (s: string) => normalizar(s).replace(/^['"«]|['"»]$/g, "").replace(/s$/, "");
const AMBIGUA = "não consegui determinar a seleção coletiva com segurança: pergunte qual etapa, quadro ou exceção a pessoa quis; nada foi aprovado";
export type AprovacaoColetiva = { fala: Fala; ids: ReadonlySet<string> } | { erro: string } | null;

/** Definido em 2026-12-02: seleção fechada, feita só sobre a fala confiável e a foto sob trava do quadro.
 * Não interpreta conteúdo de descrições, reply ou resposta do modelo. Gramática desconhecida falha fechado.
 */
export function aprovacaoColetiva(e: {
  falas: readonly Fala[]; permitida: boolean; quadro?: { nome: string; padrao: boolean; atualizadoEm?: number; nomeUnico?: boolean };
  colunas: readonly ColunaQuadro[]; tarefas: readonly TarefaQuadro[];
  codigos: ReadonlyMap<string, string>; ops: readonly OpQuadro[];
}): AprovacaoColetiva {
  const f = falaMaisRecente(e.falas);
  if (!f) return null;
  const texto = normalizar(f.texto);
  // Mesmo uma frase incompleta/negativa não pode cair no caminho de citação da exceção.
  // QA-242: "aprova todas" (as citadas na conversa), "ADA-2 aprovado, valeu por todas" e "menos mal" seguem o caminho
  // comum. Coletiva é "todas/tudo" + etapa/coluna, ou uma exceção com código (essa falha fechado se sair da gramática).
  const coletiva = (t: string) =>
    (/\b(todas|todos|tudo)\b/.test(t) && /\b(etapa|coluna)\b/.test(t)) ||
    (/\b(exceto|menos|excecao)\b[^.!?]*#?\b[a-z][a-z0-9]*-\d+/.test(t) && /\b(aprov[a-z]*|etapa|coluna)\b/.test(t));
  if (!coletiva(texto)) return e.falas.some((x) => coletiva(normalizar(x.texto))) ? { erro: "há uma fala posterior à seleção coletiva; confirme qual pedido vale antes de aprovar" } : null;
  if (!e.permitida) return { erro: "a seleção por etapa só vale na conversa da pessoa sem conteúdo externo além do próprio quadro" };
  const m = /^(?:pode |podem |quero que voce )?(?:aprovar|aprove|aprova|aprovo) (?:todas|todos)(?: as tarefas| os cards)?(?: que estao| que est[aã]o)? (?:na|da) (?:etapa|coluna)(?: de)? (.+?)(?:\s*,?\s+(?:exceto|menos|com excecao d[ae])\s+(.+))?[.!]?$/.exec(texto);
  if (!m) return { erro: AMBIGUA };
  const local = m[1]!.split(" do quadro ");
  if (local.length > 2) return { erro: AMBIGUA };
  if (e.quadro && (local[1] ? (e.quadro.nomeUnico === false || normalizar(local[1]) !== normalizar(e.quadro.nome)) : !e.quadro.padrao)) return { erro: "a fala não identifica este quadro; pergunte em qual quadro aprovar a etapa" };
  if (e.quadro?.atualizadoEm !== undefined && e.quadro.atualizadoEm >= f.criadoEm) return { erro: "o quadro mudou depois da fala; confira a seleção com a pessoa antes de aprovar" };
  const cols = e.colunas.filter((c) => nomeEtapa(c.nome) === nomeEtapa(local[0]!));
  if (cols.length !== 1 || cols[0]!.grupo === "feito" || cols[0]!.grupo === "fechado") return { erro: AMBIGUA };
  const excluidas = new Set<string>();
  if (m[2]) {
    // Só a justificativa conhecida é neutra. Outro parêntese pode conter uma restrição adicional.
    const lista = m[2].replace(/\s*\(ainda nao vi (?:a evidencia|o video)\)\s*$/, "").replace(/[.!]$/, "").trim();
    if (!/^#?[a-z][a-z0-9]*-\d+(?:(?:\s*,\s*|\s+e\s+)#?[a-z][a-z0-9]*-\d+)*$/.test(lista)) return { erro: AMBIGUA };
    for (const codigo of lista.match(/#?[a-z][a-z0-9]*-\d+/g) ?? []) {
      const matches = e.tarefas.filter((t) => normalizar(e.codigos.get(t.id) ?? "") === codigo.replace(/^#/, "") || (t.linearId && normalizar(t.linearId) === codigo.replace(/^#/, "")));
      if (matches.length !== 1) return { erro: AMBIGUA };
      excluidas.add(matches[0]!.id);
    }
  }
  const selecionadas = e.tarefas.filter((t) => (t.status === "voce" ? t.voltarPara : t.status) === cols[0]!.id && !excluidas.has(t.id));
  if (!selecionadas.length) return { erro: "nenhuma tarefa corresponde à etapa e às exceções; nada foi aprovado" };
  // Conservador: qualquer edição posterior, mesmo sem mudar coluna, pede uma fala nova. Não incorpora entradas novas.
  if (selecionadas.some((t) => t.criadoEm >= f.criadoEm || t.mudadoEm >= f.criadoEm)) return { erro: "o conjunto da etapa mudou depois da fala; confira o quadro com a pessoa antes de aprovar" };
  const ids = new Set(selecionadas.map((t) => t.id));
  const recebidas = new Set<string>();
  for (const op of e.ops) {
    if (op.tipo !== "responder" || !op.pela_fala || op.avancar || (op.mensagem_id && op.mensagem_id !== f.id)) return { erro: "aprovação coletiva só registra respostas: use responder com pela_fala true e avancar false para todo o conjunto, sem outros passos" };
    const ts = e.tarefas.filter((t) => t.id === op.tarefa || normalizar(e.codigos.get(t.id) ?? "") === normalizar(op.tarefa) || (t.linearId && normalizar(t.linearId) === normalizar(op.tarefa)));
    const t = ts.length === 1 ? ts[0] : null;
    if (!t || !ids.has(t.id) || recebidas.has(t.id)) return { erro: "o lote inclui tarefa excluída, repetida ou fora da etapa; nada foi aprovado" };
    recebidas.add(t.id);
  }
  if (recebidas.size !== ids.size) return { erro: "envie todas as tarefas da etapa, menos as exceções, no mesmo lote; nada foi aprovado" };
  return { fala: f, ids };
}

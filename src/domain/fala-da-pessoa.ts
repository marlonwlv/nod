/**
 * definido em 2026-11-07 (ADA-15, ADR-154): a aprovação da pessoa presa à fala dela. Puro: recebe as falas que o
 * servidor já filtrou (texto da própria pessoa, confiável, sem procuração, na conversa do turno, que abriu o turno ou
 * entrou nele) e escolhe a que autoriza o passo numa tarefa: posterior à pergunta do card e citando a tarefa.
 */

import type { AlvoPeloContexto } from "./contexto-da-conversa.ts";

/**
 * XUM-24: `respondeA` = a mensagem que a fala citou (o "Responder" da barra), já filtrada pelo servidor (desta conversa,
 * da pessoa ou deste bot num turno dela sem nada de fora). As tarefas dela são o alvo da fala que não cita o código.
 */
export type Fala = { id: string; conversaId: string; texto: string; criadoEm: number; respondeA?: { mensagemId: string; texto: string } | null };

/** NOD-516: a fala do turno que autoriza pelo contexto: a mais recente (é ela que pede; as de antes já tiveram resposta). */
export const falaMaisRecente = (falas: readonly Fala[]): Fala | null => falas.reduce<Fala | null>((m, f) => (!m || f.criadoEm >= m.criadoEm ? f : m), null);

/** O que identifica a tarefa na fala: o código (ex.: ADA-2) e o item do Linear (ex.: NOD-12). */
export type CitacoesDaTarefa = { codigo: string; linearId: string | null };

const escapar = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** O código com a forma PREFIXO-NÚMERO (ADA-2, NOD-12): o que a fala pode citar abreviado ou numa lista. */
const FORMA_PREFIXO_NUMERO = /^([\p{L}]{1,10})-(\d{1,7})$/u;
/**
 * Entre um número e o seguinte de uma lista: vírgula, "e", "/", "&" ou "+" ("35, 38 e 40", "35/38", "35 & 38"). Revisão do
 * PR #470: os espaços da frente são um `\s*` só (o "e" exige espaço antes pelo lookbehind); com `\s*` seguido de `\s+e`
 * ou `\s*[/&+]`, um trecho longo de espaços voltava em cada divisão (quadrático, 60 mil espaços ~7 s).
 */
const SEPARADOR_DA_LISTA = String.raw`\s*(?:,\s*(?:e\s+)?|(?<=\s)e\s+|[/&+]\s*)`;

/**
 * definido em 2026-12-03 (quadro aceita pedido feito na tarefa): os números que a fala cita para um prefixo, como a pessoa
 * escreve. `XUM-35`, `xum 35`, `xum35` e as listas `xum 35,38 e 40`, `XUM-35/38`, `XUM-35, XUM-38 e 40` citam 35, 38 e
 * 40. O prefixo tem fronteira (`AXUM 3` não é XUM-3) e o número também (`xum 35` não cita XUM-3). Sem o hífen (`xum 35`),
 * só o prefixo de 3 letras ou mais: o curto confunde com palavra ("de 3", "ze 1"); com ele, `ZE-1, 2 e 3` vale. Puro.
 */
export function numerosCitados(texto: string, prefixo: string): Set<number> {
  const p = escapar(prefixo.trim());
  const junto = [...prefixo.trim()].length >= 3 ? String.raw`[-\s]?` : "-";
  const numeros = new Set<number>();
  const mencao = new RegExp(String.raw`(?<![\p{L}\p{N}_-])${p}${junto}(\d{1,7})(?![\p{N}\p{L}_])((?:${SEPARADOR_DA_LISTA}(?:${p}${junto})?\d{1,7}(?![\p{N}\p{L}_]))*)`, "giu");
  for (const m of texto.matchAll(mencao)) {
    numeros.add(Number(m[1]));
    for (const n of (m[2] ?? "").matchAll(/\d{1,7}/g)) numeros.add(Number(n[0]));
  }
  return numeros;
}

/**
 * A fala cita a tarefa pelo código ou pelo item do Linear, sem diferenciar caixa e com fronteira: `ADA-21` não casa
 * `ADA-2`, e `XADA-2` também não. O `#` da frente (`#ADA-2`) vale. 2026-12-03: o código PREFIXO-NÚMERO vale também
 * abreviado e em lista, como a pessoa escreve ("aprovar xum 35,38 e 40" cita XUM-35, XUM-38 e XUM-40; numerosCitados).
 */
export function citaTarefa(texto: string, c: CitacoesDaTarefa): boolean {
  const alvos = [c.codigo, c.linearId].filter((x): x is string => typeof x === "string" && x.trim() !== "" && !x.startsWith("#"));
  return alvos.some((a) => {
    const forma = FORMA_PREFIXO_NUMERO.exec(a.trim());
    if (forma) return numerosCitados(texto, forma[1]!).has(Number(forma[2]));
    return new RegExp(`(?<![\\p{L}\\p{N}_-])${escapar(a.trim())}(?![\\p{N}\\p{L}_])`, "iu").test(texto);
  });
}

export const ERROS_FALA = {
  // 2026-12-03: a fala na tela da tarefa (e a volta marcada que continua o pedido dela) também vale; o bot nunca pede uma
  // frase pronta na conversa principal.
  semFala: "pela_fala só vale no turno em que a pessoa falou com você (na conversa ou escrevendo na tarefa), e este turno não tem fala dela. Não peça que ela mande uma frase pronta: diga o que sugere e faça quando ela pedir",
  naoEDaPessoa: "a fala não é da pessoa nesta conversa (mensagem_id de outra conversa, de outro turno ou de outro autor)",
  anterior: "a fala da pessoa é anterior à pergunta do card: ela ainda não respondeu",
  // NOD-516: a fala que não cita a tarefa vale pelo contexto da conversa (contexto-da-conversa.ts); este erro só sai
  // quando não há contexto (turno com conteúdo de fora além do próprio quadro). Nunca "peça citando o código".
  naoCita: (codigo: string) => `a fala da pessoa não diz qual tarefa e este turno leu conteúdo de fora (página, e-mail, outra pessoa), então o contexto da conversa não vale: confirme com ela, numa pergunta com as opções (pedir_a_pessoa), se é ${codigo}`,
  ambigua: (codigo: string) => `mais de uma fala da pessoa cita ${codigo}: pergunte a ela qual vale, ou passe mensagem_id`,
  jaUsada: (codigo: string) => `a fala da pessoa já foi usada em ${codigo}: uma fala vale um passo por tarefa (para responder e seguir, use avancar no mesmo responder); para outro passo, pergunte a ela`,
} as const;

export type EscolhaDaFala = { ok: true; fala: Fala } | { ok: false; erro: string };

/**
 * Escolhe a fala que autoriza o passo. `perguntaEm` = quando a tarefa foi posta em Com você/Bloqueado (null = não
 * espera resposta: aí qualquer fala do turno serve, ex.: "ADA-2 pode ir para Feito"). Com `mensagemId`, só aquela.
 * `usadas` = as falas que já autorizaram um passo nesta tarefa (o histórico): uma fala vale um passo por tarefa (revisão
 * do PR #696). Sem isso, depois de a tarefa sair da espera (`perguntaEm` null), a mesma fala autorizaria passos
 * repetidos e contraditórios, no mesmo turno ou num turno re-enfileirado com a mesma mensagem de origem.
 */
export function escolherFala(e: { falas: readonly Fala[]; citacoes: CitacoesDaTarefa; perguntaEm: number | null; mensagemId?: string | null; usadas?: ReadonlySet<string>; peloContexto?: AlvoPeloContexto | null; pelaResposta?: ((f: Fala) => AlvoPeloContexto | null) | null }): EscolhaDaFala {
  if (e.falas.length === 0) return { ok: false, erro: ERROS_FALA.semFala };
  const depois = (f: Fala) => e.perguntaEm === null || f.criadoEm > e.perguntaEm;
  const cita = (f: Fala) => citaTarefa(f.texto, e.citacoes);
  const usada = (f: Fala) => e.usadas?.has(f.id) === true;
  // NOD-516: nenhuma fala cita a tarefa, mas ela está no contexto da conversa ("cancela essa" logo depois de o bot citar
  // a tarefa): vale a fala mais recente da pessoa no turno. Fora do contexto (ou ambígua), o erro traz as opções.
  const semCitar = (candidatas: readonly Fala[]): EscolhaDaFala => {
    // XUM-24: a fala que responde a uma mensagem aponta as tarefas dela, antes de "a última citada na conversa": "Aprovado"
    // em resposta ao "Gravei o vídeo da XUM-16" é a XUM-16. Vale a resposta mais recente cuja mensagem cita tarefas.
    if (e.pelaResposta) {
      const porResposta = [...candidatas].sort((a, b) => b.criadoEm - a.criadoEm).map((f) => ({ f, r: e.pelaResposta!(f) })).find((x) => x.r !== null);
      if (porResposta) {
        if (!porResposta.r!.ok) return { ok: false, erro: porResposta.r!.erro };
        const f = porResposta.f;
        if (!depois(f)) return { ok: false, erro: ERROS_FALA.anterior };
        if (usada(f)) return { ok: false, erro: ERROS_FALA.jaUsada(e.citacoes.codigo) };
        return { ok: true, fala: f };
      }
    }
    if (!e.peloContexto) return { ok: false, erro: ERROS_FALA.naoCita(e.citacoes.codigo) };
    if (!e.peloContexto.ok) return { ok: false, erro: e.peloContexto.erro };
    const f = falaMaisRecente(candidatas);
    if (!f) return { ok: false, erro: ERROS_FALA.semFala };
    if (!depois(f)) return { ok: false, erro: ERROS_FALA.anterior };
    if (usada(f)) return { ok: false, erro: ERROS_FALA.jaUsada(e.citacoes.codigo) };
    return { ok: true, fala: f };
  };
  if (e.mensagemId) {
    const f = e.falas.find((x) => x.id === e.mensagemId);
    if (!f) return { ok: false, erro: ERROS_FALA.naoEDaPessoa };
    if (!cita(f)) return semCitar([f]);
    if (!depois(f)) return { ok: false, erro: ERROS_FALA.anterior };
    if (usada(f)) return { ok: false, erro: ERROS_FALA.jaUsada(e.citacoes.codigo) };
    return { ok: true, fala: f };
  }
  const citam = e.falas.filter(cita);
  if (citam.length === 0) return semCitar(e.falas);
  const posteriores = citam.filter(depois);
  if (posteriores.length === 0) return { ok: false, erro: ERROS_FALA.anterior };
  const validas = posteriores.filter((f) => !usada(f));
  if (validas.length === 0) return { ok: false, erro: ERROS_FALA.jaUsada(e.citacoes.codigo) };
  if (validas.length > 1) return { ok: false, erro: ERROS_FALA.ambigua(e.citacoes.codigo) };
  return { ok: true, fala: validas[0]! };
}

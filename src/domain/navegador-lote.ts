/**
 * XUM-73 (scripts em lote com sandbox): o que um lote do navegador pode fazer, quanto pode gastar e como conta o que fez.
 * Puro.
 *
 * definido em 2026-12-10 (benchmark XUM-51: o `run_script` do OpenBot agrupa passos num QuickJS sem rede, arquivo,
 * módulo nem processo, com teto de memória, passos e tempo): `navegador_rodar_script` aceita, além dos `passos` fixos,
 * um `codigo` em JavaScript que roda num sandbox (QuickJS em WASM, `adapters/navegador/sandbox-lote.ts`) sem DOM
 * vivo. O código decide (laço, filtro, condição) e fala com a página só por `nav.<ferramenta>(args)`; cada chamada
 * passa pelo mesmo portão de uma chamada direta (aprovação, controle da pessoa, CAPTCHA, segredo na página).
 *
 * Política de efeitos: o lote declara o teto do que vai fazer, e o portão recusa, antes do Chrome, o que passar dele.
 *  - `leitura`: só lê a página que já está aberta (ler, texto, obter, estilos, esperar, avaliar só leitura);
 *  - `navegar`: lê e muda de página sem mexer no site (abrir, rolar, voltar, abas, iframe);
 *  - `acoes`: também clica, preenche, envia, baixa e sobe arquivo, cada passo pela aprovação de sempre.
 * O `codigo` começa em `leitura` (quem quer agir declara); os `passos` começam em `acoes`, o comportamento de antes.
 */
import type { NomeFerramentaNavegador } from "../contracts/ferramentas-navegador.ts";

export const EFEITOS_DO_LOTE = ["leitura", "navegar", "acoes"] as const;
export type EfeitosDoLote = (typeof EFEITOS_DO_LOTE)[number];

/** Ferramentas que não entram num lote (nem lote dentro de lote): pedem a pessoa ou só fazem sentido sozinhas. */
export const FORA_DO_LOTE: ReadonlySet<string> = new Set(["navegador_buscar", "navegador_usar", "navegador_rodar_script", "navegador_entrar", "navegador_pedir_ajuda", "navegador_tarefa_ensinada", "navegador_combinar"]);
/** No `codigo`, o print também fica de fora: a imagem não tem o que fazer dentro do sandbox. */
const FORA_DO_CODIGO: ReadonlySet<string> = new Set(["navegador_ver"]);

/** `leitura`: o que só lê a página aberta. `navegador_avaliar` segue com a trava de só leitura dela. */
const DE_LEITURA: ReadonlySet<string> = new Set(["navegador_ler", "navegador_ver", "navegador_esperar", "navegador_texto", "navegador_obter", "navegador_estilos", "navegador_avaliar"]);
/** `navegar`: muda de página ou de aba sem mexer no que o site guarda. */
const DE_NAVEGAR: ReadonlySet<string> = new Set([...DE_LEITURA, "navegador_abrir", "navegador_rolar", "navegador_historico", "navegador_abas", "navegador_quadro"]);

/** O nível mínimo que uma ferramenta exige (o que não é de leitura nem de navegação é ação). */
export function nivelDaFerramenta(ferramenta: string): EfeitosDoLote {
  if (DE_LEITURA.has(ferramenta)) return "leitura";
  if (DE_NAVEGAR.has(ferramenta)) return "navegar";
  return "acoes";
}

const ORDEM: Readonly<Record<EfeitosDoLote, number>> = { leitura: 0, navegar: 1, acoes: 2 };

export type VeredictoDoLote = { ok: true } | { ok: false; erro: "fora_do_lote" | "fora_dos_efeitos"; motivo: string };

/** Se a ferramenta roda neste lote, com estes efeitos declarados. */
export function permitidaNoLote(ferramenta: string, efeitos: EfeitosDoLote, modo: "passos" | "codigo"): VeredictoDoLote {
  if (FORA_DO_LOTE.has(ferramenta) || (modo === "codigo" && FORA_DO_CODIGO.has(ferramenta))) {
    return { ok: false, erro: "fora_do_lote", motivo: `${ferramenta} não roda num lote${modo === "codigo" && FORA_DO_CODIGO.has(ferramenta) ? " de código (a imagem não entra no sandbox; chame fora do lote)" : ""}` };
  }
  const precisa = nivelDaFerramenta(ferramenta);
  if (ORDEM[precisa] > ORDEM[efeitos]) {
    return { ok: false, erro: "fora_dos_efeitos", motivo: `${ferramenta} precisa de efeitos "${precisa}", e o lote declarou "${efeitos}"` };
  }
  return { ok: true };
}

export const efeitosValidos = (v: unknown): v is EfeitosDoLote => (EFEITOS_DO_LOTE as readonly unknown[]).includes(v);

/**
 * Os limites de um lote. definido em 2026-12-10:
 *  - `prazoMs` 150 s de relógio para o lote inteiro: abaixo dos 240 s que o cliente do executor espera uma ferramenta do
 *    navegador (`cliente-nod.ts`), com folga para a última ação em curso (até 60 s, um `abrir`). Vale para os `passos`
 *    também, que antes podiam somar 20 × 30 s e estourar o cliente com a ação já feita e sem resposta;
 *  - `chamadasMax` 60 chamadas ao navegador por lote de código (os `passos` seguem com 20);
 *  - `cpuMs` 2 s de CPU dentro do sandbox (o tempo esperando o Chrome não conta): um laço sem fim para em 2 s. Medido em
 *    2026-12-10: a tabela de 240 linhas em 13 chamadas gasta 20–40 ms com o WASM aquecido e 120 ms no primeiro lote do
 *    processo (240 ms com a máquina ocupada); a medida é de relógio, então a folga cobre a máquina dividida;
 *  - `memoriaBytes` 16 MB e `pilhaBytes` 256 KB no QuickJS (medido em 2026-12-10: com 512 KB, a recursão sem fim estoura
 *    antes a pilha do Node num worker do vitest, fora do QuickJS; com até 384 KB, o QuickJS para com `stack overflow`);
 *    `codigoMax` 8.000 caracteres;
 *  - `resultadoMax` 20.000 caracteres do `return` em JSON; `logsMax` 50 linhas de `console.log`, 4.000 caracteres.
 */
export const LIMITES_DO_LOTE = {
  prazoMs: 150_000,
  chamadasMax: 60,
  passosMax: 20,
  cpuMs: 2_000,
  memoriaBytes: 16 * 1024 * 1024,
  pilhaBytes: 256 * 1024,
  codigoMax: 8_000,
  resultadoMax: 20_000,
  logsMax: 50,
  logsCaracteresMax: 4_000,
} as const;

export type LimitesDoLote = { -readonly [K in keyof typeof LIMITES_DO_LOTE]: number };

/** Os tipos de parada do lote. Os de cima param sem o código poder capturar; `execucao` é a exceção que o código não tratou. */
export const PARADAS_DO_LOTE = ["limite", "politica", "pessoa", "sintaxe", "execucao"] as const;
export type ParadaDoLote = (typeof PARADAS_DO_LOTE)[number];

/** Um passo, como volta no resumo: sem o conteúdo inteiro (o código já o recebeu; o bot recebe o `resultado`). */
export type PassoDoLote = { n: number; ferramenta: NomeFerramentaNavegador | string; ok: boolean; ms: number; erro?: string };

/**
 * Ferramentas no `nav` do sandbox, sem o prefixo (`nav.ler`, `nav.clicar`). Entram todas as que rodam num lote de código,
 * inclusive as acima dos efeitos declarados: chamar uma delas para o lote com o motivo, em vez de `não é função`.
 */
export function nomesNoSandbox(ferramentas: readonly string[]): Record<string, string> {
  const nomes: Record<string, string> = {};
  for (const f of ferramentas) {
    if (!f.startsWith("navegador_") || permitidaNoLote(f, "acoes", "codigo").ok === false) continue;
    nomes[f.slice("navegador_".length)] = f;
  }
  return nomes;
}

/** O que o bot lê quando o lote para, por tipo. */
export const INSTRUCAO_DA_PARADA: Readonly<Record<ParadaDoLote, string>> = {
  limite: "O lote passou de um limite e parou ali. O que já rodou está em passos; divida o trabalho em lotes menores ou faça o resto fora do lote.",
  politica: "Esta chamada não cabe no lote como foi declarado e nada dela rodou. Declare efeitos maiores (navegar ou acoes) se fizer sentido, ou chame a ferramenta fora do lote.",
  pessoa: "O lote parou porque a página precisa da pessoa (aprovação, controle ou desafio). Os passos seguintes não rodaram; quando voltar, leia a página antes de seguir.",
  sintaxe: "O código não compila. Corrija a linha indicada e rode de novo; nada rodou.",
  execucao: "O código lançou um erro que não tratou. O que já rodou está em passos; use try/catch para seguir depois de uma ação que pode falhar.",
};

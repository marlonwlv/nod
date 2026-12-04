import type { TipoDecisao } from "../contracts/decisao.ts";
import type { CapacidadesHarness } from "../contracts/harness.ts";
import type { MotivoInterrupcao } from "../contracts/motivos.ts";
import type { ModoTurno } from "../contracts/plano-turno.ts";
import { ESTADOS_ABERTOS_TRABALHO, type EstadoTrabalho, type OrigemTrabalho, type TrabalhoDto } from "../contracts/trabalho.ts";
import type { EstadoTurno, OrigemTurno } from "../contracts/turno.ts";

/**
 * Regras puras dos trabalhos (definido em 2026-10-07, ADR-083, épico #188). Quem lê o banco e grava é o caso de uso
 * (src/use-cases/trabalhos.ts); aqui só decisão.
 */

/** CHECK trabalho_titulo da 0063. */
export const TITULO_TRABALHO_MAX = 200;

/** Estados em que o trabalho acabou: o `depois_de` de outro libera, e a linha vai para "Terminados hoje". */
export const ESTADOS_FINAIS_TRABALHO = ["terminado", "parado", "falhou"] as const satisfies readonly EstadoTrabalho[];

export function trabalhoAberto(estado: EstadoTrabalho): boolean {
  return (ESTADOS_ABERTOS_TRABALHO as readonly EstadoTrabalho[]).includes(estado);
}

export function trabalhoFinal(estado: EstadoTrabalho): boolean {
  return (ESTADOS_FINAIS_TRABALHO as readonly EstadoTrabalho[]).includes(estado);
}

/**
 * definido em 2026-10-07: a primeira linha não vazia, sem espaço repetido, cortada em 80 caracteres com reticências (a
 * faixa e a linha do chat têm uma linha só). Vazio vira "Trabalho". É a regra do último passo e do nome da rotina; o
 * título do trabalho é `tituloDoTrabalho`, que também recusa o que não tem letra.
 */
export function linhaCurta(texto: string): string {
  const primeira = texto.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).find((l) => l !== "") ?? "";
  if (primeira === "") return "Trabalho";
  return primeira.length > 80 ? `${cortar(primeira, 79).trimEnd()}…` : primeira;
}

/**
 * O último passo que vem da fala do bot: a primeira linha como texto corrido, depois `linhaCurta` (validação de
 * 2026-11-17: o cartão das tarefas, a tela Tarefas e o painel mostravam "**1.509 palavras**" e "`pao.md`" crus, porque a
 * fala é markdown e a linha é texto). Tira título, citação, item de lista, régua, cerca de código, link, código em linha
 * e ênfase; não mexe em snake_case nem em "2 * 3".
 */
export function linhaDaFala(texto: string): string {
  for (const l of texto.split("\n")) {
    const limpa = semMarcacao(l).replace(/\s+/g, " ").trim();
    if (limpa !== "") return linhaCurta(limpa);
  }
  return linhaCurta("");
}

function semMarcacao(linha: string): string {
  const s = linha.trim();
  if (/^([-*_])(\s*\1){2,}$/u.test(s) || /^(```|~~~)/u.test(s)) return "";
  return s
    .replace(/^(?:>\s?)+/u, "")
    .replace(/^#{1,6}\s+(.*?)\s*#*$/u, "$1")
    .replace(/^(?:[-*+•]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?/u, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/gu, "$1")
    .replace(/\[([^\]]+)\]\([^)\s]*\)/gu, "$1")
    .replace(/`([^`]+)`/gu, "$1")
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/gu, "$2")
    .replace(/~~(?=\S)(.+?)(?<=\S)~~/gu, "$1")
    .replace(/(^|[^\p{L}\p{N}*])\*(?=\S)([^*]+?)(?<=\S)\*(?![\p{L}\p{N}*])/gu, "$1$2")
    .replace(/(^|[^\p{L}\p{N}_])_(?=\S)([^_]+?)(?<=\S)_(?![\p{L}\p{N}_])/gu, "$1$2");
}

/**
 * Os primeiros `n` caracteres (unidades UTF-16) sem partir um par substituto: a letra fora do plano básico ("𝐀", o CJK
 * da extensão B) cortada ao meio deixava meia letra no título, que o UTF-8 do Postgres e do JSON trocam por "�".
 * definido em 2026-10-18 (revisão do PR 5).
 */
function cortar(texto: string, n: number): string {
  if (texto.length <= n) return texto;
  const ultimo = texto.charCodeAt(n - 1);
  return texto.slice(0, ultimo >= 0xd800 && ultimo <= 0xdbff ? n - 1 : n);
}

const TEM_LETRA = /\p{L}/u;

// definido em 2026-10-18 (revisão do PR 5): caractere de controle (o NUL que o Postgres recusa em `text` e em `jsonb`, o que
// derrubava o `abrir_frentes` inteiro) vira espaço, menos a quebra de linha; o invisível de formatação (inversão de
// direção U+202E, espaço de largura zero) e o preenchimento do hangul, que conta como letra e dava um título em branco,
// saem. O ZWJ fica: une as sequências de emoji.
const CONTROLE = /[\p{Cc}]/gu;
const INVISIVEL = /[\p{Cf}\u115F\u1160\u3164\uFFA0]/gu;
function semInvisiveis(texto: string): string {
  return texto.replace(CONTROLE, (c) => (c === "\n" ? "\n" : " ")).replace(INVISIVEL, (c) => (c === "\u200D" ? c : ""));
}

/**
 * O título do trabalho: a `linhaCurta` do que o bot ou a pessoa escreveu. revisto em 2026-10-18 (plano chat limpo, PR 5):
 * título sem letra ("??", "...", só emoji) cai no reserva — o "??" que o modelo mandou (o `minLength 1` aceita) virava a
 * linha da frente.
 */
export function tituloDoTrabalho(texto: string, reserva = "Trabalho"): string {
  return tituloOuNada(texto) ?? reserva;
}

/** A regra de `tituloDoTrabalho` sem o reserva: null quando o texto não tem letra (o título do lote é opcional). */
export function tituloOuNada(texto: string): string | null {
  const visivel = semInvisiveis(texto);
  const linha = linhaCurta(visivel);
  return TEM_LETRA.test(linha) && visivel.trim() !== "" ? linha : null;
}

/** definido em 2026-10-18 (plano chat limpo, PR 5): o título provisório tem até 6 palavras e 40 caracteres. */
export const PALAVRAS_TITULO_PROVISORIO = 6;
export const CARACTERES_TITULO_PROVISORIO = 40;
/** O reserva do título provisório, quando a mensagem não tem letra (só link, emoji, "??" ou nada). */
export const TITULO_PROVISORIO_RESERVA = "Tarefa da conversa";

// A saudação do começo ("Oi", "Bom dia", "E aí", "Tudo bem?"), com o vocativo curto que vem depois ("Oi Nina,").
// revisto em 2026-10-18 (QA do PR 5): também a do espanhol ("Hola, ¿puedes arreglar…" dava "Hola, ¿puedes arreglar el
// login"), com o "¿"/"¡" de abertura, que sai como a outra pontuação.
const SAUDACAO = /^(oi+|h?ol[aá]|opa|e a[ií]|eai|fala|salve|hey|hi|hello|bom dia|boa tarde|boa noite|buenos d[ií]as|buenas tardes|buenas noches|buenas|tudo (?:bem|bom|certo|joia|jóia)|beleza|blz)(?=[\s,.!?;:…¡¿]|$)[\s,.!?;:…¡¿]*/iu;
// revisto em 2026-10-18 (revisão do PR 5): "fala", "salve" e "hello" também são verbo ou palavra do pedido ("Salve o
// arquivo em PDF", "Fala sobre o projeto", "Hello world em Rust"): só são saudação seguidas de pontuação, do fim ou de um
// vocativo ("Fala Nina, …"). E o vocativo não começa por palavra de ligação ("Oi, as planilhas, …" não perde "as planilhas").
const SAUDACAO_AMBIGUA = new Set(["fala", "salve", "hello"]);
const VOCATIVO = /^(?:@?([\p{L}\p{N}_-]+)(?:\s+[\p{L}\p{N}_-]+)?)\s*[,!]+\s*/u;
const LINK = /\b(?:https?:\/\/|www\.)\S+/giu;
// O que sobra do link em markdown ("[veja aqui](" depois que o link saiu) vira espaço; a ênfase ("**Urgente**",
// "`deploy`") só sai.
const RESTO_DE_LINK = /\]\(|[[\]]/gu;
const ENFASE = /[*`]+/gu;
// Fim de oração: ponto, exclamação, interrogação, reticências, ponto e vírgula ou dois-pontos seguidos de espaço (ou no
// fim), a pontuação de largura cheia do chinês e do japonês (sem espaço depois) e a quebra de linha. "v1.2" e "12:30" não
// cortam.
// revisto em 2026-12-02 (nomes das tarefas): as reticências fecham a oração também coladas na palavra seguinte, como a
// pessoa escreve na conversa ("Senti falta do link do drive...e tb achei" dava o título "Senti falta do link do drive...e").
const FIM_DE_ORACAO = /\.{2,}|…|[.!?;:](?=\s|$)|[。！？；：]|\n/gu;
// A pontuação do fim sai por laço (`semPontuacaoNoFim`), não por /[…]+$/: com a âncora no fim o regex é quadrático numa
// sequência longa de pontuação no meio do texto (medido em 2026-10-18 na guarda do teste: razão 16 com a entrada 4x).
const PONTUACAO = /[\s.,;:!?¡¿…\-–—"'“”‘’()[\]*_`。！？；：，、「」『』（）]/u;
const PONTUACAO_INICIAL = /^[\s.,;:!?¡¿…\-–—"'“”‘’()[\]*_`#>。！？；：，、「」『』（）]+/u;
// Palavra de ligação que não fecha título ("Refazer os roteiros de" → "Refazer os roteiros"); as do espanhol e do inglês
// entram desde a revisão do PR 5 (2026-10-18: "arregla el login y" acabava no "y").
const LIGACAO = new Set([
  "a", "o", "as", "os", "ao", "aos", "de", "da", "do", "das", "dos", "e", "ou", "em", "no", "na", "nos", "nas", "para", "pra", "pro", "com", "por", "pelo", "pela", "que", "um", "uma", "se", "mas",
  // revisto em 2026-12-02 (nomes das tarefas): "Veja o v1.2 às 12:30 sem" acabava no "sem".
  "sem", "às", "até", "como", "quando", "porque",
  "y", "el", "la", "los", "las", "del", "al", "con", "en", "and", "the", "of", "to", "an", "for", "with", "or", "in", "on",
]);

// Emoji (com o seletor de variação e o ZWJ das sequências) sai do título: não é palavra.
// revisto em 2026-10-18 (revisão do PR 5): também o tom de pele, as bandeiras (indicadores regionais) e as tags
// ("👍🏽 refazer" deixava "🏽 refazer").
const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}]|\p{Emoji_Modifier}|\p{Regional_Indicator}|[\u{E0020}-\u{E007F}]/gu;

function semPontuacaoNoFim(texto: string): string {
  let fim = texto.length;
  while (fim > 0 && PONTUACAO.test(texto.charAt(fim - 1))) fim--;
  return texto.slice(0, fim);
}

/** Espaço junto e sem pontuação nas pontas. */
function aparar(texto: string): string {
  return semPontuacaoNoFim(texto.replace(/\s+/g, " ").replace(PONTUACAO_INICIAL, ""));
}

function semSaudacao(texto: string): string {
  let t = texto.replace(PONTUACAO_INICIAL, "");
  for (let i = 0; i < 3; i++) {
    const m = SAUDACAO.exec(t);
    if (!m) break;
    const resto = t.slice(m[0].length);
    const v = VOCATIVO.exec(resto);
    const vocativo = v && !LIGACAO.has((v[1] ?? "").toLowerCase()) ? v[0] : null;
    // "Salve o arquivo": sem pontuação depois, sem vocativo e com mais texto, é o pedido, não a saudação.
    if (SAUDACAO_AMBIGUA.has((m[1] ?? "").toLowerCase()) && !/[,.!?;:…]/u.test(m[0]) && resto.trim() !== "" && vocativo === null) break;
    t = (vocativo ? resto.slice(vocativo.length) : resto).replace(PONTUACAO_INICIAL, "");
  }
  return t;
}

/**
 * As linhas que dizem o pedido: sem as de dentro de um bloco de código (```) e sem as citadas ("> …"), salvo quando só há
 * citação (ou só código). definido em 2026-10-18 (revisão do PR 5): "```ts" virava o título "Ts" e a citação tomava o lugar do pedido.
 */
function linhasDoPedido(texto: string): string[] {
  const proprias: string[] = [];
  const citadas: string[] = [];
  const codigo: string[] = [];
  let noCodigo = false;
  for (const bruta of texto.split("\n")) {
    const l = bruta.trim();
    // A cerca abre ou fecha o bloco; "```npm test``` falhou" (fechada na mesma linha) é texto.
    if (l.startsWith("```") && !l.includes("```", 3)) {
      noCodigo = !noCodigo;
      continue;
    }
    if (l === "") continue;
    (noCodigo ? codigo : l.startsWith(">") ? citadas : proprias).push(l);
  }
  return proprias.length > 0 ? proprias : citadas.length > 0 ? citadas : codigo;
}

/**
 * A primeira oração com letra. Oração sem letra ("??") é pulada; o rótulo curto antes de dois-pontos ("Bug: o login
 * quebra", "Pedido: refazer o hero") fica com o que vem depois — uma vez só, para o laço seguir linear. revisto em
 * 2026-10-18 (revisão do PR 5): antes, "Bug: …" dava o título "Bug", e o "??\nFaz o deploy. Depois…" pegava a mensagem
 * inteira.
 */
function primeiraOracao(corpo: string): string {
  FIM_DE_ORACAO.lastIndex = 0;
  let inicio = 0;
  let rotulo = true;
  // revisto em 2026-12-02 (nomes das tarefas): a oração de abertura ("Ta...", "Quero fazer uma mudança importante aqui",
  // "É, tem uma tarefa para você") é pulada quando vem outra depois — uma vez cada, para o laço seguir linear.
  let abertura = true;
  for (;;) {
    const m = FIM_DE_ORACAO.exec(corpo);
    const ate = m ? m.index : corpo.length;
    const oracao = aparar(corpo.slice(inicio, ate));
    const ehRotulo = rotulo && m !== null && (m[0] === ":" || m[0] === "：") && TEM_LETRA.test(oracao) && oracao.split(" ").length < 3;
    const ehAbertura = abertura && m !== null && TEM_LETRA.test(oracao) && ehOracaoDeAbertura(oracao) && TEM_LETRA.test(corpo.slice(ate + m[0].length));
    if (ehRotulo) rotulo = false;
    else if (ehAbertura) {
      abertura = false;
      inicio = ate + m[0].length;
    } else if (TEM_LETRA.test(oracao) || !m) return oracao;
    else inicio = ate + m[0].length;
  }
}

/**
 * definido em 2026-12-02 (nomes das tarefas, pedido com o print da tela Tarefas): o que a pessoa diz antes do
 * pedido e que, sozinho, não diz o que fazer. A muleta ("Ta", "Boa", "Pronto", "Entendi", "Desculpe"), o nome do bot
 * chamado com reticências ("Bot...", "Chefe...") e o anúncio de que vem um pedido ("Quero fazer uma mudança importante
 * aqui", "Tem uma tarefa para você", "Mais uma task").
 */
const MULETA = /^(?:[ée]h?|ah|hm+|hum+|t[aá]|ok(?:ay)?|okk+|pronto|boa|beleza|show|certo|entendi|ent[aã]o+|vamos l[aá]|[óo]timo(?: trabalho)?|perfeito|massa|legal|valeu|obrigad[oa]|desculp[ae]|cara|olha|bom|enfim|ali[aá]s|sim|n[aã]o|claro|isso|exato|blz|tranquilo|top)$/iu;
const ANUNCIO = /^(?:(?:[ée]h?\s+)?(?:eu\s+)?(?:quero|queria|preciso|gostaria\s+de|vou)\s+(?:fazer|pedir|te\s+pedir|passar|te\s+passar)\s+(?:uma?|mais\s+uma?|outra|outro)(?:\s+[\p{L}]+){0,3}?(?:\s+(?:aqui|agora|para\s+(?:você|voce|vc)|pra\s+(?:você|voce|vc)))?|(?:[ée]h?\s+)?(?:tem|tenho|temos)\s+(?:uma?|mais\s+uma?|outra|outro)\s+(?:tarefa|task|coisa|pedido|demanda)(?:\s+(?:para|pra)\s+(?:você|voce|vc))?|mais\s+uma?\s+(?:tarefa|task|coisa|demanda|pedido)(?:\s+[\p{L}]+){0,3}?)$/iu;

function ehOracaoDeAbertura(oracao: string): boolean {
  const o = oracao.replace(/\s+/g, " ").trim();
  return MULETA.test(o) || ANUNCIO.test(o);
}

// O pedido educado do começo, que não é o que fazer: "Você poderia investigar…" → "Investigar…"; "Consegue fazer uma
// release" → "Fazer uma release"; "Preciso que você revise" → "Revise"; "Bora me ajudar a planejar" → "Planejar".
const PEDIDO_EDUCADO = /^(?:(?:ser[aá]|ssera)\s+que\s+)?(?:(?:eu\s+)?(?:acho|creio)\s+que\s+)?(?:(?:por\s+favor|pfv|pf)[\s,]+)?(?:(?:(?:(?:você|voce|vc|tu)\s+)?(?:poderia|pode|podia|consegue|conseguiria|conseguir[aá]|consegui)\s+(?:me\s+)?(?:(?:ajudar|ajuda)\s+(?:a|com)\s+)?|(?:eu\s+)?(?:preciso|quero|queria|gostaria)\s+que\s+(?:(?:você|voce|vc|tu)\s+)?|(?:bora\s+)?(?:me\s+)?(?:ajud[ae]r?|ajuda)\s+(?:a|com)\s+|bora\s+(?:me\s+ajudar\s+a\s+)?))?(?:(?:por\s+favor|pfv|pf)[\s,]+)?/iu;
// O advérbio ou a conjunção solta do começo ("agora monte", "mas tenta", "e o bot-hq", "enquanto isso faça").
const LIGACAO_DO_COMECO = /^(?:agora|ent[aã]o|a[ií]|mas|e|enquanto\s+isso|depois|tamb[eé]m|tb)\s+(?=\p{L})/iu;
// A muleta, o nome chamado com reticências e a numeração do começo ("Ta...", "Boa....", "Bot...", "Desculpe ..",
// "1- ", "2) "); a muleta só sai com pontuação depois ("Ok, faz" sai; "Boa parte do texto" fica).
const MULETA_DO_COMECO = /^(?:\d{1,2}\s*[-–)]\s+|[\p{L}][\p{L}\p{N}_-]*\s*(?:\.{2,}|…)\s*|(?:[\p{L}]+(?:\s+[\p{L}]+)?)\s*[,!]+\s+(?=\p{L}))/u;

/** Tira, num laço curto, a muleta, o nome chamado, o pedido educado e a ligação do começo (definido em 2026-12-02). */
function semRodeio(texto: string): string {
  let t = texto;
  for (let i = 0; i < 4; i++) {
    const antes = t;
    const m = MULETA_DO_COMECO.exec(t);
    if (m) {
      const cabeca = m[0].replace(/[\s,!.…]+$/u, "").trim();
      // "Hoje, refaça" e "Oi, as planilhas" ficam: só sai a muleta conhecida, o nome com reticências e a numeração.
      const ehReticencias = /(?:\.{2,}|…)\s*$/u.test(m[0]);
      const ehNumero = /^\d/u.test(m[0]);
      if (ehReticencias || ehNumero || MULETA.test(cabeca)) t = t.slice(m[0].length);
    }
    t = t.replace(PEDIDO_EDUCADO, "").replace(LIGACAO_DO_COMECO, "").replace(PONTUACAO_INICIAL, "");
    if (t === antes) break;
  }
  return TEM_LETRA.test(t) ? t : texto;
}

/**
 * O título provisório da frente que nasce da rede de 2 min (definido em 2026-10-18, plano chat limpo, PR 5): a frente da
 * rede é o turno do dono promovido, e o título vinha da mensagem crua da pessoa ("Os resultados estão ficando muito
 * bons, mas…", até 80 caracteres). Agora: sem links, código, citação e a saudação do começo, a primeira oração com letra,
 * até 6 palavras e 40 caracteres, sem palavra de ligação nem pontuação no fim, com a primeira letra maiúscula. Sem letra,
 * "Frente da conversa". Fica o provisório até o fim: nenhum modelo renomeia a frente da rede (decisão 16 do plano).
 */
/**
 * O pedido que o "Abrir task com isto" da fala manda (`textoAbrirTask` em web/telas/acoes-da-fala.ts, ADR-113):
 * "Abre uma task com isto: «começo da fala…»". definido em 2026-10-18 (rebase do PR 5 sobre o #392): o título sai do
 * assunto citado; sem isso, a primeira oração dava "Abre uma task com isto".
 */
const PEDIDO_TASK_DA_FALA = /^Abre uma (?:task|tarefa) com isto: «([^»]+)»$/u;

export function tituloProvisorio(texto: string): string {
  texto = PEDIDO_TASK_DA_FALA.exec(texto.trim())?.[1] ?? texto;
  const limpo = linhasDoPedido(semInvisiveis(texto).replace(LINK, " ").replace(EMOJI, " ")).join("\n").replace(RESTO_DE_LINK, " ").replace(ENFASE, "");
  const corpo = semRodeio(semSaudacao(limpo.replace(ENTRE_PARENTESES, "")));
  const frase = semRodeio(primeiraOracao(corpo));
  if (!TEM_LETRA.test(frase)) return TITULO_PROVISORIO_RESERVA;
  // A vírgula fecha a oração quando o que vem antes já diz algo (3 palavras ou mais): "Faz o deploy, depois roda os
  // testes" → "Faz o deploy". Antes disso ela é vocativo ou aposto e fica ("Hoje, refaça os roteiros").
  // revisto em 2026-12-02 (nomes das tarefas): o " e " e o " mas " também fecham, com 3 palavras antes, quando a frase não cabe
  // ("Revise o PR #845 e veja se a CI passou" → "Revise o PR #845"); a que cabe fica inteira ("Eu dei um oi e funcionou").
  const virgula = frase.indexOf(", ");
  const cabe = frase.split(" ").length <= PALAVRAS_TITULO_PROVISORIO && frase.length <= CARACTERES_TITULO_PROVISORIO;
  const e = cabe ? -1 : frase.indexOf(" e ");
  const mas = cabe ? -1 : frase.indexOf(" mas ");
  const corte = [virgula, e, mas].filter((i) => i > 0 && frase.slice(0, i).split(" ").length >= 3).sort((x, y) => x - y)[0];
  const base = corte === undefined ? frase : frase.slice(0, corte);
  return comInicialMaiuscula(nasPalavras(base, PALAVRAS_TITULO_PROVISORIO)) ?? TITULO_PROVISORIO_RESERVA;
}

/** Até `palavras` palavras e 40 caracteres, sem palavra de ligação nem pontuação no fim; null sem letra. */
function nasPalavras(base: string, palavras: number): string | null {
  // Junta do começo enquanto cabe (linear: tirar do fim e medir de novo seria quadrático numa frase longa).
  const p: string[] = [];
  let tamanho = -1;
  for (const w of base.split(" ")) {
    if (w === "") continue;
    if (p.length >= palavras || (p.length > 0 && tamanho + 1 + w.length > CARACTERES_TITULO_PROVISORIO)) break;
    p.push(w);
    tamanho += 1 + w.length;
  }
  while (p.length > 1 && LIGACAO.has(semPontuacaoNoFim(p.at(-1)!.toLowerCase()))) p.pop();
  let titulo = semPontuacaoNoFim(p.join(" "));
  if (titulo.length > CARACTERES_TITULO_PROVISORIO) titulo = semPontuacaoNoFim(cortar(titulo, CARACTERES_TITULO_PROVISORIO));
  return TEM_LETRA.test(titulo) ? titulo : null;
}

function comInicialMaiuscula(titulo: string | null): string | null {
  if (titulo === null) return null;
  // "ß" e "ﬁ" viram duas letras na maiúscula e passariam dos 40: ficam como estão.
  const inicial = titulo.charAt(0).toLocaleUpperCase("pt-BR");
  return (inicial.length === 1 ? inicial : titulo.charAt(0)) + titulo.slice(1);
}

/**
 * O nome da tarefa que um bot dá (definido em 2026-12-02, pedido com o print da tela Tarefas): o `titulo` do
 * `abrir_frentes`, o `titulo_do_lote` e o título do card do quadro quando ele vira trabalho chegavam longos e cheios de
 * enfeite ("Épico 1: Bot do time dentro do Slack (e depois do Teams)", "Slack: bot do nod aparece como agente de IA (em
 * \"Todos os agentes\")") e a tela cortava em 80 com reticências. A regra, a mesma da descrição das ferramentas: até 40
 * caracteres dizendo o resultado, sem o prefixo genérico ("Épico 1:", "Bug:", "Task:") nem o código do começo
 * ("NOD-12"), sem parênteses, colchetes, aspas, crase, link e emoji, sem saudação nem pedido educado ("Você poderia").
 * O que passa de 40 corta numa emenda da frase (" e ", ", ", " / ", " — ", "; ") e, sem emenda, na palavra, sem
 * ligação no fim e sem reticências. null quando não sobra letra (quem chama cai no reserva).
 */
export const CARACTERES_NOME_DA_TAREFA = CARACTERES_TITULO_PROVISORIO;
const PREFIXO_GENERICO = /^(?:[ée]pico|epic|bug|task|tarefa|card|frente|feature|feat|fix|hotfix|melhoria|pedido|ajuste|chore|story|hist[oó]ria)(?:\s*#?\d+)?\s*[:\-–—·|]\s*/iu;
const CODIGO_NO_COMECO = /^\[?[A-Z][A-Z0-9]{1,9}-\d{1,6}\]?(?:\s*[:\-–—·|]\s*|\s+)(?!(?:e|ou)\s|,)/u;
// Sem `\s*` na frente: numa sequência longa de espaços antes de um "(" sem par, cada espaço varreria a sequência inteira.
const ENTRE_PARENTESES = /\([^()\n]*\)|\[[^[\]\n]*\]/gu;
const ASPAS = /["“”«»`]|(?<!\p{L})['‘’]|['‘’](?!\p{L})/gu;
const EMENDA = /\s+(?:e|ou|mas)\s+|\s*[,;:]\s+|\s+[/|—–-]\s+/gu;

export function nomeDaTarefa(texto: string): string | null {
  const linha = semInvisiveis(texto).split("\n").map((l) => l.trim()).find((l) => TEM_LETRA.test(l)) ?? "";
  // O link sai antes (o "[texto](url)" de markdown vira o texto); dois passes tiram o parêntese de dentro de outro
  // ("(a (b))") e o colchete de etiqueta ("[ENG · em revisão]"); o que sobrar sem par sai com as aspas.
  let t = linha.replace(/\[([^[\]\n]+)\]\([^()\s]*\)/gu, "$1").replace(LINK, " ").replace(EMOJI, " ");
  t = t.replace(ENTRE_PARENTESES, "").replace(ENTRE_PARENTESES, "").replace(/[()]/gu, " ").replace(RESTO_DE_LINK, " ").replace(ENFASE, "").replace(ASPAS, "");
  t = aparar(t);
  for (let i = 0; i < 3; i++) {
    const antes = t;
    t = aparar(t.replace(CODIGO_NO_COMECO, "").replace(PREFIXO_GENERICO, ""));
    if (t === antes) break;
  }
  t = aparar(semRodeio(semSaudacao(t))).replace(/\s*(?:\.{2,}|…)$/u, "");
  if (!TEM_LETRA.test(t)) return null;
  return comInicialMaiuscula(t.length <= CARACTERES_NOME_DA_TAREFA ? t : naEmenda(t));
}

/**
 * O título do trabalho que um bot nomeia (frente, task, card do quadro que vira trabalho): `nomeDaTarefa`, e sem letra
 * depois de limpar, a regra antiga (`tituloDoTrabalho`, com o reserva). definido em 2026-12-02 (nomes das tarefas).
 */
export function nomeDoTrabalho(texto: string, reserva = "Trabalho"): string {
  return nomeDaTarefa(texto) ?? tituloDoTrabalho(texto, reserva);
}

/** O maior começo até 40 caracteres que acaba numa emenda da frase e já diz algo (2 palavras e 20 caracteres). */
function naEmenda(t: string): string | null {
  EMENDA.lastIndex = 0;
  let melhor: string | null = null;
  for (let m = EMENDA.exec(t); m && m.index <= CARACTERES_NOME_DA_TAREFA; m = EMENDA.exec(t)) {
    const antes = semPontuacaoNoFim(t.slice(0, m.index));
    if (antes.length >= 20 && antes.split(" ").length >= 2) melhor = antes;
  }
  return melhor ? nasPalavras(melhor, Number.MAX_SAFE_INTEGER) : nasPalavras(t, Number.MAX_SAFE_INTEGER);
}

/**
 * A pasta do trabalho dentro da pasta do bot (convenção da ADR-065: `~/nod/<bot>/<repo>-<task>`). definido em
 * 2026-10-07: o slug do título mais os 6 primeiros caracteres do id — dois trabalhos com o mesmo título nunca
 * dividem pasta (critério 2 da #192). Só [a-z0-9-], até 40 caracteres antes do sufixo.
 */
export function slugDoTrabalho(titulo: string, id: string): string {
  const base = titulo
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  const sufixo = id.replace(/[^a-z0-9]/gi, "").slice(0, 6).toLowerCase();
  return `${base === "" ? "task" : base}-${sufixo}`;
}

/** `~/nod/<pastaDoBot>/<slug>`, a forma que `trabalhos.pasta` guarda e a tela mostra. */
export function pastaDoTrabalho(pastaDoBot: string, titulo: string, id: string): string {
  return `~/nod/${pastaDoBot}/${slugDoTrabalho(titulo, id)}`;
}

/** O caminho relativo a `~/nod` que o plano leva em `pastaDoBot` (o driver faz `join(home, "nod", …)`). */
export function pastaRelativa(pasta: string): string | null {
  const m = /^~\/nod\/(.+)$/.exec(pasta);
  return m?.[1] ?? null;
}

/**
 * O que se sabe de um trabalho para decidir o estado dele, lido de uma vez (trabalhosRepo.fatos). `ultimo` é o
 * turno terminal mais recente; `decisaoPendente`: alguma decisão pendente (pergunta, aprovação, acesso, "Retomar")
 * de um turno dele.
 */
export type FatosTrabalho = {
  estadoAtual: EstadoTrabalho;
  iniciado: boolean;
  /** Turnos rodando com o Parar já pedido (o processo ainda está acabando). */
  parando: number;
  despachando: number;
  pendentes: number;
  /** O trabalho de `depois_de` ("Fazer depois da …") ainda não acabou: o turno na fila espera por ele. */
  esperandoOutro: boolean;
  decisaoPendente: boolean;
  /**
   * definido em 2026-10-08 (revisão do épico, S3): pedidos a colegas (`pedir_a_bot`) feitos por um turno do trabalho que
   * ainda não voltaram — handoff sem peer_ask da mesma tarefa, a regra de `pedidosEmAberto` (entregar-resposta-peer.ts).
   * A resposta vira a continuação do trabalho: até lá ele está trabalhando, não terminou.
   */
  aguardandoColega: boolean;
  /** ADR-086 (revisão do #212): uma volta marcada ("me chame às 16:00") ainda por vir. Não é fila: fica abaixo da decisão. */
  aguardandoDespertar?: boolean;
  /**
   * definido em 2026-10-12 (ADR-099, parte 2): um comando que o trabalho deixou esperando (`esperar_comando`) ainda roda na
   * máquina. Como a volta marcada, não é fila: o fim dele acorda o trabalho.
   */
  aguardandoComando?: boolean;
  /** ADR-192 (emenda 5): o trabalho está `parado` (a pessoa apertou Parar). Lido junto com os fatos (fatosDeVarios). */
  paradoPelaPessoa?: boolean;
  ultimo: { estado: EstadoTurno; motivo: MotivoInterrupcao | null } | null;
  /**
   * NOD-264 (C21): a última pergunta à pessoa (decisão que não é "Retomar") venceu sem resposta e foi feita pelo último
   * turno terminal. Sem turno vivo, o trabalho falhou com o motivo `pergunta_vencida` — não "terminou" com a pergunta.
   */
  perguntaVencida?: boolean;
  /** NOD-282 (G5): com `perguntaVencida`, o tipo da decisão que venceu (a aprovação tem texto próprio no resumo). */
  vencidaTipo?: TipoDecisao;
};

/** NOD-264 (C21): o motivo da frente que acabou porque a pergunta à pessoa venceu sem resposta. */
export const MOTIVO_PERGUNTA_VENCIDA = "pergunta_vencida" as const;

/**
 * A tabela de estados da #192, derivada dos fatos (definido em 2026-10-07). Derivar em vez de transicionar evento a
 * evento deixa um lugar só para a regra: quem muda um turno ou uma decisão de um trabalho chama a sincronização e o
 * estado sai daqui.
 *
 * - turno com o Parar pedido e ainda acabando, sem outro na fila: `parado` (a renovação seguinte o encerra);
 * - turno rodando: `rodando`, ou `precisa_de_voce` se ele parou numa decisão (a aprovação dentro do turno) — ou segue
 *   `fechado_ocioso` se a memória já mandou soltar essa espera (#194) e o processo está acabando;
 * - turno na fila: `rodando` se o trabalho já começou, senão `na_fila`; esperando o `depois_de`, sempre `na_fila`
 *   (revisto em 2026-10-08: "Fazer depois" com a task já começada a devolve à fila — fazerDepois);
 * - nada vivo e já `parado`: continua `parado` (revisão do épico, S1, 2026-10-08) — nem a decisão que sobrou nem o
 *   desfecho do turno que acabou depois do Parar o reabrem; só um turno novo (a pessoa escreveu na task) o tira daí;
 * - nada vivo e decisão pendente: `precisa_de_voce` (ou continua `fechado_ocioso`, #194);
 * - nada vivo e pedido a colega sem resposta, uma volta marcada (ADR-086) ou um comando esperando (ADR-099): `rodando`
 *   (S3) — a resposta, a volta ou o fim do comando chegam como turno do trabalho;
 * - nada vivo nem pendente: o desfecho do último turno — concluído `terminado`, parado pela pessoa `parado`, o resto
 *   `falhou` (máquina sumiu sem "Retomar", IA indisponível, erro).
 */
export function estadoDoTrabalho(f: FatosTrabalho): EstadoTrabalho {
  if (f.parando > 0 && f.despachando === 0 && f.pendentes === 0) return "parado";
  if (f.despachando > 0) return f.decisaoPendente ? (f.estadoAtual === "fechado_ocioso" ? "fechado_ocioso" : "precisa_de_voce") : "rodando";
  if (f.pendentes > 0) return f.iniciado && !f.esperandoOutro ? "rodando" : "na_fila";
  if (f.estadoAtual === "parado") return "parado";
  if (f.decisaoPendente) return f.estadoAtual === "fechado_ocioso" ? "fechado_ocioso" : "precisa_de_voce";
  if (f.perguntaVencida) return "falhou";
  if (f.aguardandoColega || f.aguardandoDespertar || f.aguardandoComando) return "rodando";
  if (f.ultimo === null) return "na_fila";
  if (f.ultimo.estado === "concluido") return "terminado";
  if (f.ultimo.motivo === "parado_pela_pessoa") return "parado";
  return "falhou";
}

/** Pelo que um trabalho aberto espera sem trabalhar: um colega, um comando (`esperar_comando`) ou a volta marcada. */
export type EsperaDoTrabalho = "colega" | "comando" | "volta";

/**
 * definido em 2026-10-12 (ADR-099, parte 1, "esperar não é trabalhar"): o trabalho `rodando` sem turno vivo que só espera
 * — um colega responder (ADR-084) ou a hora da volta (ADR-086) — está esperando, não trabalhando. O estado gravado continua
 * `rodando` (o CHECK de `trabalhos.estado` e quem o lê não mudam); a espera é derivada na leitura, dos campos que o
 * `TrabalhoDto` já traz. A volta conta mesmo depois da hora enquanto ninguém a pegou: sem turno vivo não há trabalho.
 * A web repete a regra em `foraDoMac` (web/lib/trabalhos.ts; tests/unit/web/trabalhos.test.ts confere as duas).
 * Motivo: em 11/10 a tela dizia "Trabalhando · 13" com um trabalhando de fato. Revisto em 2026-10-12 (ADR-099, parte 5):
 * a espera de um comando (`esperar_comando`) também é espera, em todo lugar.
 */
export function esperaDoTrabalho(t: Pick<TrabalhoDto, "estado" | "turnoVivoId"> & { esperandoColega?: TrabalhoDto["esperandoColega"]; esperandoComando?: TrabalhoDto["esperandoComando"]; acordaEm?: number | null }): EsperaDoTrabalho | null {
  if (t.estado !== "rodando" || t.turnoVivoId) return null;
  if (t.esperandoColega) return "colega";
  if (t.esperandoComando) return "comando";
  return t.acordaEm ? "volta" : null;
}

/**
 * Quem pode abrir task (`abrir_task`, #193): a conversa (turno sem trabalho) e o trabalho de rotina sem mãe
 * (profundidade 1: a rotina abre, as filhas não). Trabalho da pessoa, de colega ou da rede não abre: ele já é a task.
 * revisto em 2026-11-10 (merge da ADA-16 com a ADA-232/ADA-28, ADR-163): o trabalho da tarefa do quadro (origem
 * `quadro`) abre, como abria o turno da tarefa antes de ter trabalho próprio — a frente nasce da tarefa (`tarefa_id`).
 */
export function podeAbrirTask(trabalho: { origem: OrigemTrabalho; trabalhoMaeId: string | null } | null): boolean {
  return trabalho === null || ((trabalho.origem === "rotina" || trabalho.origem === "quadro") && trabalho.trabalhoMaeId === null);
}

/**
 * definido em 2026-10-08 (revisão do épico, S12, decisão do Marlon): uma execução de rotina abre no máximo isto de tasks;
 * a seguinte é recusada com instrução. Sem teto por bot — o limite é a máquina (ADR-083 §4).
 */
export const TETO_TASKS_POR_EXECUCAO_DE_ROTINA = 10;

/** `mandar_para_task` é da conversa coordenadora: só turno sem trabalho repassa a uma task. */
export function podeMandarParaTask(trabalho: unknown): boolean {
  return trabalho === null || trabalho === undefined;
}

/**
 * definido em 2026-10-07 (ADR-083 §4, #194): sob pressão amarela (ou pior), a task que espera a pessoa DENTRO do turno
 * há mais disto solta a espera: o turno encerra, o processo fecha e a decisão segue pendente, voltando por --resume.
 */
export const FECHAR_OCIOSA_SOB_PRESSAO_MS = 5 * 60_000;

/** A espera de uma decisão dentro do turno deve ser solta para liberar memória? Só com a máquina sob pressão. */
export function soltarPorMemoria(p: { nivel: "verde" | "amarela" | "vermelha" | null; esperandoDesde: number; agora: number }): boolean {
  return (p.nivel === "amarela" || p.nivel === "vermelha") && p.agora - p.esperandoDesde > FECHAR_OCIOSA_SOB_PRESSAO_MS;
}

/** definido em 2026-10-07 (ADR-083 §2): a resposta de conversa que passa disto trabalhando vira task sozinha. */
export const REDE_MS = 120_000;

/**
 * ADR-187 (validação de 2026-11-17): a fala da pessoa que o turno absorveu e o bot não leu há isto (ele esperava um
 * subagente) promove o turno antes dos 2 min. Medido no mesmo dia: "quanto é dois mais dois?" esperou 80 s pela rede; com
 * 15 s e a renovação de 20 s, 24 s. Com 8 s e o long-poll voltando no prazo (ponte-interna, `naoLidas`), a promoção sai
 * uns 9 s depois da fala.
 */
export const REDE_NAO_LIDA_MS = 8_000;

/**
 * A rede de 2 min (#193): só o turno do dono com a pessoa (nada de sala, ligação, rotina ou colega), sem trabalho,
 * rodando há REDE_MS, que já chamou ao menos uma ferramenta. `redeMs` existe só para o e2e (ausente, vale REDE_MS).
 * revisto em 2026-10-12 (ADR-099, I8): também a retomada do dono em modo conversa, e com harness que bifurca OU que nem
 * retoma sessão (o dono segue com o histórico). As capacidades são as declaradas do harness; quem escolhe entre bifurcar
 * e largar a sessão é a máquina (`seguimentoNaRede`, domain/frente.ts).
 * revisto em 2026-11-17 (ADR-187): `naoLidaHaMs` (há quanto tempo a fala absorvida mais antiga espera leitura) promove
 * antes, a partir de REDE_NAO_LIDA_MS — a conversa larga o pedido e responde a pessoa já.
 */
export function promoveNaRede(p: { origem: OrigemTurno; modo?: ModoTurno | null; trabalhoId: string | null | undefined; estado: EstadoTurno; despachadoHaMs: number; fezFerramenta: boolean; capacidades: CapacidadesHarness; redeMs?: number; naoLidaHaMs?: number | null }): boolean {
  const doDono = p.origem === "conversa" || (p.origem === "retomada" && p.modo === "conversa");
  const naHora = p.despachadoHaMs >= (p.redeMs ?? REDE_MS) || (p.naoLidaHaMs ?? -1) >= REDE_NAO_LIDA_MS;
  return doDono && !p.trabalhoId && p.estado === "despachando" && naHora && p.fezFerramenta && (p.capacidades.bifurcaSessao || !p.capacidades.retomaSessao);
}

/**
 * ADR-187 §3 (validação de 2026-11-17): o aviso que a sessão do turno promovido recebe quando a rede devolve à conversa as
 * falas que ele ainda não tinha lido. Elas já estão escritas na sessão; sem o aviso, a tarefa respondia de novo ("2 + 2 =
 * 4.") e a resposta chegava à conversa junto com a entrega. Cada fala vai cortada em 120 caracteres.
 */
export function avisoDasFalasDevolvidas(falas: readonly string[]): string {
  const citadas = falas.map((f) => `«${linhaCurtaDe(f, 120)}»`).join(", ");
  return `[aviso do nod] Este pedido seguiu em segundo plano. A conversa com a pessoa já respondeu a ${falas.length === 1 ? "esta mensagem" : "estas mensagens"}: ${citadas}. Não responda a ${falas.length === 1 ? "ela" : "elas"} aqui; siga só com o pedido.`;
}

function linhaCurtaDe(texto: string, max: number): string {
  const t = texto.replace(/\s+/g, " ").trim();
  return t.length > max ? `${cortar(t, max - 1).trimEnd()}…` : t;
}

/** O que a linha "Abriu a task …" diz por origem (texto da mensagem `sistema`; a web desenha pelo payload). */
export function textoTrabalhoAberto(titulo: string, origem: OrigemTrabalho): string {
  // revisto em 2026-10-12 (ADR-099, I8): a rede promove a frente, não mais a task.
  // ADR-187 §7 (2026-11-18): a tarefa que a pessoa abriu pela tela (as do bot abrem pela linha `frentes_abertas`).
  return origem === "rede" ? `Virou a tarefa ${titulo}` : origem === "pessoa" ? `Você abriu a tarefa ${titulo}` : `Abriu a tarefa ${titulo}`;
}

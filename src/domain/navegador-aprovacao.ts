import type { ModoAprovacao } from "../contracts/agente.ts";
import { mesmoDestino, mesmoSite } from "./navegador-cofre.ts";

/**
 * Aprovação no navegador do bot (ADR-190, quadro "A" do Paper): pede só no ponto sem volta. Puro.
 *
 * definido em 2026-11-20 (decisão do Marlon: manter a aprovação do nod sem pesar na experiência; nightly e OpenMausBot
 * não pedem nada): a ação ganha uma CLASSE a partir do alvo que o servidor resolveu da última leitura (papel e nome
 * acessível do botão, nunca o texto que o modelo diz), e a classe decide com o modo do bot.
 */
export const CLASSES_ACAO_NAVEGADOR = ["livre", "enviar", "apagar", "pagar", "seguranca"] as const;
export type ClasseAcaoNavegador = (typeof CLASSES_ACAO_NAVEGADOR)[number];

/**
 * O alvo como o servidor o conhece: papel e nome acessível da referência, e o site (host) da aba. `opaco`: o servidor
 * não consegue ver o que o clique atinge (quadro de outro site sob o pixel, seletor que a página não resolve).
 */
export type AlvoResolvido = { papel: string; nome: string; host: string; opaco?: boolean };

/**
 * Palavras do rótulo de um botão ou link que fazem dele um ponto sem volta. Comparadas sem acento e em minúsculas, como
 * palavra inteira (ou expressão). Português e inglês, os idiomas dos sites que as pessoas do nod usam.
 * definido em 2026-11-20: a lista é a do quadro A; o que não casa é livre (o revisor do automático continua olhando os
 * envios).
 */
const PALAVRAS: Readonly<Record<Exclude<ClasseAcaoNavegador, "livre">, readonly string[]>> = {
  // XUM-82 (definido em 2026-12-10): "assinar" sozinho saiu daqui. Num site de assinatura "Assinar para aprovar" é assinatura de
  // documento e caía em pagar, que pede decisão em qualquer modo (a única aprovação de um bot em modo total, 09/12). Só a
  // assinatura COMERCIAL é dinheiro: as expressões abaixo, ou "assinar" com um valor no rótulo (`ehAssinaturaComercial`).
  pagar: ["pagar", "comprar", "finalizar compra", "finalizar pedido", "confirmar pagamento", "confirmar compra", "assinar plano", "assinar o plano", "assinar agora e pagar", "assinar premium", "fazer assinatura", "iniciar assinatura", "contratar", "efetuar pagamento", "fazer pedido", "checkout", "pay", "buy", "purchase", "place order", "subscribe", "pix", "transferir", "doar", "donate"],
  apagar: ["apagar", "excluir", "remover", "deletar", "cancelar assinatura", "cancelar pedido", "cancelar conta", "encerrar conta", "delete", "remove", "cancel subscription", "cancel order", "close account", "esvaziar lixeira", "descartar"],
  seguranca: ["alterar senha", "trocar senha", "mudar senha", "redefinir senha", "alterar e-mail", "trocar e-mail", "alterar email", "trocar email", "autenticacao em dois fatores", "verificacao em duas etapas", "change password", "reset password", "change email", "two-factor", "2fa", "desativar seguranca"],
  // XUM-82: assinar um documento é um compromisso que sai da pessoa, como um envio: pede no manual, vai ao revisor no
  // automático e passa no total.
  enviar: ["enviar", "publicar", "postar", "responder", "responder a todos", "compartilhar", "convidar", "agendar envio", "send", "post", "publish", "reply", "share", "invite", "tweet", "submit", "enviar mensagem", "enviar e-mail", "confirmar envio", "concluir inscricao", "inscrever", "assinar", "assine", "assinar documento", "sign", "sign document"],
};

/**
 * XUM-82: "Assinar por R$ 29,90/mês" é dinheiro; "Assinar para aprovar" não.
 * QA-457 (r541): o botão final de checkout de streaming e SaaS quase nunca traz o preço ("Assinar", "Assinar agora", "Assine
 * já", "Confirmar assinatura"). Sem sinal de documento, "assinar"/"assinatura" é tratado como dinheiro: no total o menu promete
 * que "pagamento de verdade" ainda passa pela pessoa. Documento é dito no rótulo ("documento", "contrato", "para aprovar") ou
 * pelo site de assinatura eletrônica.
 */
const DOCUMENTO_NO_ROTULO = /\b(documento|documentos|contrato|contratos|termo|termos|para aprovar|assine aqui|assinar aqui|digitalmente|eletronicamente|com certificado|document|documents|contract|envelope|digitally)\b/u;
const SITES_DE_ASSINATURA_ELETRONICA = ["docusign.net", "docusign.com", "clicksign.com", "d4sign.com.br", "zapsign.com.br", "autentique.com.br", "adobesign.com", "echosign.com", "documents.adobe.com", "dropboxsign.com", "hellosign.com", "assinador.iti.br", "gov.br"];
function ehDeAssinaturaEletronica(host: string): boolean {
  const h = host.toLowerCase();
  return SITES_DE_ASSINATURA_ELETRONICA.some((s) => h === s || h.endsWith(`.${s}`));
}
function ehAssinaturaComercial(rotuloSemAcento: string, rotuloOriginal: string, host: string): boolean {
  if (/\b(assinar|assine|sign up)\b/u.test(rotuloSemAcento) && valorDoRotulo(rotuloOriginal) !== null) return true;
  if (!/\b(assinar|assine|assinatura|subscription)\b/u.test(rotuloSemAcento)) return false;
  if (/\b(cancelar|cancel)\b/u.test(rotuloSemAcento)) return false;
  return !DOCUMENTO_NO_ROTULO.test(rotuloSemAcento) && !ehDeAssinaturaEletronica(host);
}

/**
 * Revisão do XUM-82 (definido em 2026-12-10): com "sign" em enviar, "Sign in with Google", "Sign out" e "Sign up" viravam
 * envio (pergunta no manual, revisor no automático) no meio do login. Entrar e sair da conta não são assinatura: essas
 * expressões saem do rótulo antes das palavras (o resto do rótulo ainda conta: "Sign in and pay" é pagar).
 */
const SIGN_DA_CONTA = /\bsign[\s-]*(in|up|out|on|off)\b/gu;

/** Ordem de gravidade: o rótulo "Pagar e enviar" é pagar. */
const ORDEM: readonly Exclude<ClasseAcaoNavegador, "livre">[] = ["pagar", "seguranca", "apagar", "enviar"];

export function semAcento(texto: string): string {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function contemExpressao(rotulo: string, expressao: string): boolean {
  const r = ` ${rotulo.replace(/[^a-z0-9$-]+/g, " ").trim()} `;
  const e = ` ${expressao.replace(/[^a-z0-9$-]+/g, " ").trim()} `;
  return r.includes(e);
}

/** Papéis que disparam algo ao clicar. Campo, caixa de seleção e texto nunca são ponto sem volta sozinhos. */
const PAPEIS_DE_ACAO = new Set(["button", "link", "menuitem", "tab", "option", "switch", "botao", "submit"]);

export function classificarAlvo(alvo: AlvoResolvido | null): ClasseAcaoNavegador {
  if (!alvo) return "livre";
  // XUM-57 (definido em 2026-12-07): o que o servidor não vê pode ser o botão de pagar de um quadro de pagamento
  // (PayPal, carteira) — conta como o pior caso que a pessoa ainda pode aprovar: pagar, com a pergunta dizendo o que é.
  if (alvo.opaco) return "pagar";
  if (!PAPEIS_DE_ACAO.has(alvo.papel.toLowerCase())) return "livre";
  const rotulo = semAcento(alvo.nome);
  if (ehAssinaturaComercial(rotulo, alvo.nome, alvo.host)) return "pagar";
  const semConta = rotulo.replace(SIGN_DA_CONTA, " ");
  for (const classe of ORDEM) if (PALAVRAS[classe].some((p) => contemExpressao(semConta, semAcento(p)))) return classe;
  return "livre";
}

/** Gravidade para comparar alvos: o mais grave decide quando um seletor casa com vários elementos. */
const GRAVIDADE: Readonly<Record<ClasseAcaoNavegador, number>> = { livre: 0, enviar: 1, apagar: 2, seguranca: 3, pagar: 4 };

/**
 * XUM-57: um seletor CSS pode casar com vários elementos e a busca por papel pega o primeiro que o motor achar; o portão
 * classifica todos e fica com o mais grave (o clique pode cair em qualquer um). Lista vazia: null.
 */
export function alvoMaisGrave(alvos: readonly AlvoResolvido[]): AlvoResolvido | null {
  let pior: AlvoResolvido | null = null;
  let gravidade = -1;
  for (const a of alvos) {
    const g = GRAVIDADE[classificarAlvo(a)];
    if (g > gravidade) { pior = a; gravidade = g; }
  }
  return pior;
}

/** Uma ação do navegador que chega ao servidor: a ferramenta e o alvo resolvido (quando há). */
export type AcaoNavegador = { ferramenta: string; alvo: AlvoResolvido | null; tecla?: string };

/**
 * A tecla aciona o elemento focado? Enter e espaço, também com modificador (Control+Enter envia no Gmail e no Slack).
 * XUM-57: antes só "Enter" sozinho contava, e o atalho com modificador passava livre.
 */
export function teclaAciona(tecla: string): boolean {
  return /^(?:(?:control|ctrl|meta|cmd|command|shift|alt|option)\+)*(?:enter|numpadenter|return|space| )$/i.test(tecla.trim() || tecla);
}

/**
 * Só o que dispara o que o rótulo promete pede: clicar (pela referência, pelo seletor CSS, pela busca, pelo pixel ou
 * pelo clique que baixa) e Enter/espaço no focado. Preencher, rolar e ler nunca pedem. XUM-57 (definido em 2026-12-07):
 * a classe é a MESMA para todos os caminhos até o elemento; o que muda é só como o servidor o resolve (a referência da
 * leitura, o elemento que o seletor acha, o elemento sob o ponto). `navegador_avaliar` não clica: só roda leitura
 * (`navegador-script-leitura.ts`).
 */
const CLIQUES: ReadonlySet<string> = new Set(["navegador_clicar", "navegador_procurar", "navegador_pixel", "navegador_baixar"]);
export function classificarAcao(acao: AcaoNavegador): ClasseAcaoNavegador {
  if (CLIQUES.has(acao.ferramenta)) return classificarAlvo(acao.alvo);
  if (acao.ferramenta === "navegador_tecla" && acao.tecla && teclaAciona(acao.tecla)) return classificarAlvo(acao.alvo);
  return "livre";
}

/**
 * Respostas que valem de antemão (A2, A3): um teto para pagar num site e destinos de envio que a pessoa liberou.
 * `pagarAte` em centavos; o valor da ação vem do rótulo ("Pagar R$ 3.780") quando dá para ler.
 */
export type LiberacoesNavegador = {
  pagar: readonly { host: string; ateCentavos: number }[];
  enviar: readonly { host: string; destino: string }[];
};

export const SEM_LIBERACOES: LiberacoesNavegador = { pagar: [], enviar: [] };

/** O valor em centavos escrito no rótulo (R$ 3.780,00 · R$3.780 · $ 12.50), ou null. */
export function valorDoRotulo(rotulo: string): number | null {
  const m = rotulo.match(/(?:R\$|US\$|\$|€)\s*([0-9](?:[0-9.,\s]*[0-9])?)/);
  if (!m?.[1]) return null;
  const n = m[1].replace(/\s/g, "");
  // O último separador seguido de exatamente 2 dígitos é o decimal; os outros são de milhar.
  const dec = n.match(/[.,]([0-9]{2})$/);
  const inteiro = (dec ? n.slice(0, -3) : n).replace(/[.,]/g, "");
  const v = Number(inteiro) * 100 + (dec ? Number(dec[1]) : 0);
  return Number.isFinite(v) ? v : null;
}

export type DecisaoNavegador =
  /** Segue sem perguntar. */
  | { tipo: "passa"; motivo: "livre" | "modo" | "liberado_antes" }
  /** Para e pergunta na pílula, na conversa e no celular (A1). touchId: dinheiro pede a passkey (ADR-177). */
  | { tipo: "pede"; classe: Exclude<ClasseAcaoNavegador, "livre" | "seguranca">; touchId: boolean; podeLembrar: boolean }
  /** O revisor do automático decide (só envios). */
  | { tipo: "revisor" }
  /** Senha, e-mail e segurança da conta: a pessoa faz (assume). */
  | { tipo: "pessoa_faz" };

/**
 * A tabela do quadro A. Pagar pede SEMPRE com Touch ID (ADR-177: dinheiro nunca sem você), a não ser que a pessoa tenha
 * dado um teto para aquele site e o valor caiba nele. Segurança da conta é sempre da pessoa. Apagar pede no manual e no
 * automático; enviar pede no manual, vai ao revisor no automático (que pergunta só com destino novo ou conteúdo sensível),
 * e nenhum dos dois pede no total.
 */
export function decidirNoNavegador(p: { modo: ModoAprovacao; classe: ClasseAcaoNavegador; host: string; rotulo: string; destino: string | null; liberacoes: LiberacoesNavegador; revisorLigado: boolean }): DecisaoNavegador {
  const { classe } = p;
  if (classe === "livre") return { tipo: "passa", motivo: "livre" };
  if (classe === "seguranca") return { tipo: "pessoa_faz" };
  if (classe === "pagar") {
    const valor = valorDoRotulo(p.rotulo);
    // definido em 2026-11-20 (A2): o teto vale para o site (o domínio registrável), não só para o host exato da aba.
    const teto = p.liberacoes.pagar.find((l) => mesmoSite(l.host, p.host));
    if (teto && valor !== null && valor <= teto.ateCentavos) return { tipo: "passa", motivo: "liberado_antes" };
    return { tipo: "pede", classe: "pagar", touchId: true, podeLembrar: false };
  }
  if (p.modo === "total") return { tipo: "passa", motivo: "modo" };
  if (classe === "apagar") return { tipo: "pede", classe: "apagar", touchId: false, podeLembrar: false };
  // enviar
  const destino = p.destino;
  if (destino && p.liberacoes.enviar.some((l) => mesmoSite(l.host, p.host) && mesmoDestino(l.destino, destino))) return { tipo: "passa", motivo: "liberado_antes" };
  if (p.modo === "automatico") return p.revisorLigado ? { tipo: "revisor" } : { tipo: "passa", motivo: "modo" };
  return { tipo: "pede", classe: "enviar", touchId: false, podeLembrar: p.destino !== null };
}

/** A pergunta da pílula (A1): curta, com o rótulo do próprio site. */
export function perguntaDaAcao(classe: Exclude<ClasseAcaoNavegador, "livre" | "seguranca">, rotulo: string, host: string, para: string | null = null): string {
  const site = siteLegivel(host);
  const r = rotulo.trim().replace(/\s+/g, " ").slice(0, 80);
  // A3 (Paper XZJ-0): no envio com o destino visto na página, a pergunta diz para quem ("Enviar para Pedro no …?").
  // Conferência de 2026-11-21: o botão é muitas vezes só "Enviar"; o Paper pede "Enviar a mensagem para Pedro…".
  const oQue = /^(enviar|send)$/iu.test(r) ? "Enviar a mensagem" : r;
  if (classe === "enviar" && para) return `${oQue} para ${para.trim().slice(0, 80)} no ${site}?`;
  return `${r} no ${site}?`;
}

/** "www.tap.pt" → "tap.pt"; o host cru quando não dá. */
export function siteLegivel(host: string): string {
  return host.replace(/^www\./, "") || host;
}

/**
 * As liberações guardadas (`navegador_preferencias.liberacoes`, 0180) como o portão as usa: o que não tem o formato
 * (host vazio, teto negativo ou fracionado, destino vazio) cai fora em vez de virar uma liberação larga.
 */
export function lerLiberacoes(cru: unknown): LiberacoesNavegador {
  const o = typeof cru === "object" && cru !== null && !Array.isArray(cru) ? (cru as Record<string, unknown>) : {};
  const lista = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x)) : []);
  const host = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : "");
  return {
    pagar: lista(o.pagar).flatMap((l) => (host(l.host) && typeof l.ateCentavos === "number" && Number.isSafeInteger(l.ateCentavos) && l.ateCentavos >= 0 ? [{ host: host(l.host), ateCentavos: l.ateCentavos }] : [])),
    enviar: lista(o.enviar).flatMap((l) => (host(l.host) && typeof l.destino === "string" && l.destino.trim() ? [{ host: host(l.host), destino: l.destino.trim() }] : [])),
  };
}

/** definido em 2026-11-20: até 100 tetos e 100 destinos por bot (a coluna tem 64 KiB; nenhuma pessoa chega perto). */
export const LIBERACOES_MAX = 100;

/**
 * Uma resposta de antemão nova junta-se às guardadas (A2, A3): o teto de um site troca o anterior do mesmo site; o
 * destino que já estava não repete. As mais novas ficam, as mais velhas saem acima do teto da lista.
 */
export function juntarLiberacoes(atual: LiberacoesNavegador, nova: { pagar?: { host: string; ateCentavos: number }; enviar?: { host: string; destino: string } }): LiberacoesNavegador {
  const teto = nova.pagar;
  const pagar = teto ? [...atual.pagar.filter((l) => !mesmoSite(l.host, teto.host)), { host: teto.host.toLowerCase(), ateCentavos: teto.ateCentavos }] : [...atual.pagar];
  const novoDestino = nova.enviar;
  const enviar = novoDestino && !atual.enviar.some((l) => mesmoSite(l.host, novoDestino.host) && mesmoDestino(l.destino, novoDestino.destino))
    ? [...atual.enviar, { host: novoDestino.host.toLowerCase(), destino: novoDestino.destino.trim() }]
    : [...atual.enviar];
  return { pagar: pagar.slice(-LIBERACOES_MAX), enviar: enviar.slice(-LIBERACOES_MAX) };
}

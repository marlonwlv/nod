/**
 * ADR-208 (definido em 2026-12-14): o navegador nativo do bot no app. Com o computador da pessoa ligado, a página do
 * bot é uma view de verdade dentro da janela do nod (como o T3 Code e o app do Claude), e não uma imagem transmitida.
 * Aqui mora só o que a janela web e o processo principal combinam: onde a view fica e o que ela avisa de volta.
 *
 * A página manda o retângulo da área da imagem a cada mudança (tamanho, rolagem, algo por cima); o processo principal
 * confere o remetente e os números e põe a view ali. `retangulo: null` guarda a view (o bot segue trabalhando nela).
 */

/** Um retângulo em CSS px da janela do app (a origem é o canto de cima à esquerda da página). */
export type RetanguloNativo = { x: number; y: number; w: number; h: number };

/** O que a página destaca por cima do site: o botão da aprovação (azul) ou o alvo do passo do bot (verde). */
export type DestaqueNativo = { tipo: "aprovacao" | "passo"; caixa: RetanguloNativo };

export type PedidoVistaNativa = {
  agenteId: string;
  /** Onde a view fica; null = guardada (a vista fechou, algo cobriu a área, a tela pede a imagem). */
  retangulo: RetanguloNativo | null;
  /** true = a pessoa está no controle (o mouse e o teclado dela chegam ao site); false = só o bot mexe. */
  controle: boolean;
  /** Em px do viewport do site (os mesmos da `caixa` do passo e do pedido). */
  destaque?: DestaqueNativo | null;
};

/** `mostrando`: a view deste bot está na janela agora; false = este app não tem o navegador deste bot (vale a imagem). */
export type RespostaVistaNativa = { mostrando: boolean };

export type EventoVistaNativa =
  /** A pessoa tocou na view sem estar no controle (a tela mostra "Assumir para mexer", ou assume se o bot a espera). */
  | { agenteId: string; tipo: "toque"; x: number; y: number }
  /** ⌘⇧A com o foco no site: devolver o controle. */
  | { agenteId: string; tipo: "devolver" }
  /** O navegador deste bot abriu ou fechou neste app: a página manda o retângulo de novo. */
  | { agenteId: string; tipo: "mudou" };

/** O que a janela web do app ganha (opcional: o app de antes desta versão não tem, e a web confere antes de chamar). */
export type PonteNavegadorNativo = {
  navegadorNativoColocar?(pedido: PedidoVistaNativa): Promise<RespostaVistaNativa>;
  aoNavegadorNativo?(fn: (evento: EventoVistaNativa) => void): void;
};

export const CANAIS_NAVEGADOR_NATIVO = {
  colocar: "nod:navegador-nativo-colocar",
  evento: "nod:navegador-nativo-evento",
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** definido em 2026-12-14: nenhuma tela passa de 16384 px num lado; acima disso é erro de conta, não um tamanho. */
const LADO_MAX = 16_384;

function lerRetangulo(v: unknown, ladoMinimo: number): RetanguloNativo | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as Record<string, unknown>;
  const n = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && Math.abs(x) <= LADO_MAX;
  if (!n(r.x) || !n(r.y) || !n(r.w) || !n(r.h) || r.w < ladoMinimo || r.h < ladoMinimo) return null;
  return { x: r.x, y: r.y, w: r.w, h: r.h };
}

/** O pedido que veio da página, conferido; null = forma estranha (o processo principal não mexe em nada). */
export function lerPedidoVistaNativa(v: unknown): PedidoVistaNativa | null {
  if (typeof v !== "object" || v === null) return null;
  const p = v as Record<string, unknown>;
  if (typeof p.agenteId !== "string" || !UUID.test(p.agenteId) || typeof p.controle !== "boolean") return null;
  // definido em 2026-12-14: abaixo de 80 px num lado a view não mostra nada útil; a página guarda em vez de mandar.
  const retangulo = p.retangulo === null ? null : lerRetangulo(p.retangulo, 80);
  if (p.retangulo !== null && !retangulo) return null;
  let destaque: DestaqueNativo | null = null;
  if (p.destaque !== undefined && p.destaque !== null) {
    const d = p.destaque as Record<string, unknown>;
    const caixa = lerRetangulo(d.caixa, 1);
    if ((d.tipo !== "aprovacao" && d.tipo !== "passo") || !caixa) return null;
    destaque = { tipo: d.tipo, caixa };
  }
  return { agenteId: p.agenteId, retangulo, controle: p.controle, destaque };
}

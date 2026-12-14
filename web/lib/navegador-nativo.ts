import type { VistaNavegador } from "../../src/contracts/navegador-do-bot.ts";
import type { DestaqueNativo, EventoVistaNativa, PedidoVistaNativa, PonteNavegadorNativo, RetanguloNativo } from "../../src/contracts/navegador-nativo.ts";
import { retanguloDaImagem } from "./navegador-vista.ts";

/**
 * ADR-209 (definido em 2026-12-14): o lado da página do navegador nativo. No app, com o navegador do bot no computador
 * da pessoa, o site aparece como uma view de verdade por cima da área da imagem. Aqui mora a conta pura: quando o site
 * aparece, em que retângulo, e quando algo da tela do nod está por cima (aí a view sai e a imagem transmitida, que
 * continua chegando por baixo, aparece no lugar).
 */

/** De quanto em quanto a vista confere o retângulo e o que está por cima (a view não acompanha o layout sozinha). */
export const MS_CONFERIR_NATIVO = 250;
/** Mesmo sem mudança, o pedido vai de novo neste intervalo (outra vista do mesmo bot pode ter guardado a view). */
export const MS_REPETIR_NATIVO = 1_000;
/** Abaixo disto num lado a view não mostra nada útil (o mesmo piso que o processo principal confere). */
export const LADO_MINIMO_NATIVO = 80;

type VistaDoSite = Pick<VistaNavegador, "estado" | "segredoNaPagina" | "lugar" | "controle" | "pedido" | "passo" | "gravacao">;

/**
 * O site de verdade aparece? Só com o navegador no computador da pessoa (`lugar.tipo === "mac"`: no servidor e na
 * máquina com motor o navegador segue sem janela), ligado, e sem segredo na página (a tela esconde a imagem enquanto um
 * cofre preenche a senha; a view também sai). "Terminou" mostra a imagem esmaecida de sempre, até a pessoa assumir.
 * Enquanto a pessoa ensina (a gravação), vale a imagem: os passos dela são lidos pelo caminho da imagem.
 */
export function vistaMostraOSite(v: VistaDoSite | null): boolean {
  if (!v || v.segredoNaPagina || v.gravacao || v.lugar.tipo !== "mac") return false;
  if (v.estado === "ao_vivo" || v.estado === "rede_fraca") return true;
  return v.estado === "terminou" && v.controle === "pessoa";
}

/** Onde a view fica: a área da imagem dentro do palco (encostada em cima, como a imagem), em px da página. */
export function retanguloDoSite(palco: { x: number; y: number; w: number; h: number }, viewport: { w: number; h: number }): RetanguloNativo | null {
  const r = retanguloDaImagem({ w: palco.w, h: palco.h }, viewport);
  const ret = { x: Math.round(palco.x + r.x), y: Math.round(palco.y + r.y), w: Math.round(r.w), h: Math.round(r.h) };
  return ret.w < LADO_MINIMO_NATIVO || ret.h < LADO_MINIMO_NATIVO ? null : ret;
}

/** Nove pontos do retângulo (cantos, meios e centro, 2 px para dentro): onde a vista confere se algo está por cima. */
export function pontosDeAmostra(r: RetanguloNativo): { x: number; y: number }[] {
  const xs = [r.x + 2, r.x + r.w / 2, r.x + r.w - 2];
  const ys = [r.y + 2, r.y + r.h / 2, r.y + r.h - 2];
  return ys.flatMap((y) => xs.map((x) => ({ x, y })));
}

/**
 * Algo cobre a área? `noPonto` devolve o elemento de cima naquele ponto (o `elementFromPoint`; null = fora da janela).
 * Um menu, uma folha ou um aviso do nod por cima da vista, ou a vista rolada para fora, e a view sai: ela fica sempre
 * acima da página inteira, e taparia o que a pessoa abriu.
 */
export function areaCoberta(r: RetanguloNativo, palco: { contains(n: unknown): boolean }, noPonto: (x: number, y: number) => unknown): boolean {
  return pontosDeAmostra(r).some((p) => { const e = noPonto(p.x, p.y); return !e || !palco.contains(e); });
}

/** O que a view destaca por cima do site: o botão da aprovação, ou o alvo do passo do bot (mirar e clicar). */
export function destaqueDaVista(v: Pick<VistaNavegador, "controle" | "pedido" | "passo"> | null): DestaqueNativo | null {
  if (!v) return null;
  if (v.pedido?.tipo === "aprovacao" && v.pedido.caixa) return { tipo: "aprovacao", caixa: { ...v.pedido.caixa } };
  const p = v.passo;
  if (p?.caixa && v.controle !== "pessoa" && (p.tipo === "mirar" || p.tipo === "clicar")) return { tipo: "passo", caixa: { ...p.caixa } };
  return null;
}

export function pedidoDaVista(e: { agenteId: string; visivel: boolean; vista: VistaDoSite | null; retangulo: RetanguloNativo | null; coberta: boolean }): PedidoVistaNativa {
  const mostra = e.visivel && !e.coberta && !!e.retangulo && vistaMostraOSite(e.vista);
  return { agenteId: e.agenteId, retangulo: mostra ? e.retangulo : null, controle: mostra && e.vista?.controle === "pessoa", destaque: mostra ? destaqueDaVista(e.vista) : null };
}

// A ponte do app aceita um ouvinte só (o preload troca o anterior); as vistas montadas dividem este.
const ouvintes = new Map<string, Set<(e: EventoVistaNativa) => void>>();
const pontesLigadas = new WeakSet<object>();

/** Assina os avisos da view deste bot (toque sem controle, devolver, abriu/fechou). Devolve o desfazer. */
export function assinarNavegadorNativo(ponte: PonteNavegadorNativo, agenteId: string, fn: (e: EventoVistaNativa) => void): () => void {
  if (!ponte.aoNavegadorNativo) return () => undefined;
  if (!pontesLigadas.has(ponte)) {
    pontesLigadas.add(ponte);
    ponte.aoNavegadorNativo((evento) => { for (const f of [...(ouvintes.get(evento.agenteId) ?? [])]) f(evento); });
  }
  const meus = ouvintes.get(agenteId) ?? new Set();
  ouvintes.set(agenteId, meus);
  meus.add(fn);
  return () => { meus.delete(fn); if (!meus.size) ouvintes.delete(agenteId); };
}

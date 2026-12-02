/**
 * ADA-339: o ícone do app do Slack a partir do avatar do bot no nod (o personagem, com a forma e a cor dele). Puro: devolve
 * os pixels RGBA de um quadrado; quem codifica em PNG é src/services/png.ts. O Slack pede de 512 a 2000 px
 * (`apps.icon.set`, erro `invalid_icon_size`).
 *
 * Desenho no design system: fundo chapado (a superfície elevada do tema claro; grafite para o bot creme, que sumiria no
 * claro), o corpo na cor do agente e os olhos vazados, como o mascote da web. Sem gradiente, sem sombra.
 */
import type { CorAgente, FormaAgente } from "../../contracts/agente.ts";
import { FORMAS_DO_ICONE } from "./formas-do-icone.ts";

export const LADO_MINIMO_ICONE = 512;
export const LADO_MAXIMO_ICONE = 2000;
export const LADO_PADRAO_ICONE = 512;

/** As cores do agente (web/tokens.css, --agent-*), as mesmas do mascote (web/estilos.css, .c-* → --mascote-cor). */
export const COR_DO_AGENTE: Record<CorAgente, string> = {
  "c-red": "#e8483f", "c-pink": "#e152b0", "c-purple": "#8b5cf6", "c-blue": "#3b93f0", "c-teal": "#2fbfa0", "c-green": "#3ecf8e",
  "c-orange": "#f08a24", "c-black": "#0a0a0c", "c-brown": "#8b5e3c", "c-amber": "#f0b429", "c-gray": "#a3a3a3", "c-cream": "#f1efe9",
  "c-magenta": "#ff309b", "c-indigo": "#5865f2",
};
/** --surface-raised do tema claro. */
const FUNDO_CLARO = "#f1f1f1";
/** --base (grafite). */
const FUNDO_GRAFITE = "#1c1c1c";
/** O corpo (raio 100 no motor) ocupa esta fração do lado: o Slack arredonda os cantos e corta a borda nos avatares pequenos. */
const OCUPACAO = 0.66;
/** Sub-linhas por linha de pixel (o antisserrilhado vertical; o horizontal é a cobertura exata do trecho). */
const SUB = 4;

export function fundoDoIcone(cor: CorAgente): string {
  return cor === "c-cream" ? FUNDO_GRAFITE : FUNDO_CLARO;
}

/**
 * A "aparência" do bot no Slack: o que, mudando, pede ícone novo. A rota compara com a do último envio para não
 * reenviar o mesmo ícone (o `apps.icon.set` é Tier 2).
 */
export function chaveDoIcone(a: { forma: FormaAgente; cor: CorAgente }): string {
  return `${a.forma}|${a.cor}|v1`;
}

type Ponto = [number, number];
type Matriz = readonly [number, number, number, number, number, number];

export function pixelsDoIcone(a: { forma: FormaAgente; cor: CorAgente }, lado = LADO_PADRAO_ICONE): Uint8Array {
  if (!Number.isInteger(lado) || lado < LADO_MINIMO_ICONE || lado > LADO_MAXIMO_ICONE) throw new RangeError(`lado fora de ${LADO_MINIMO_ICONE}..${LADO_MAXIMO_ICONE}`);
  const forma = FORMAS_DO_ICONE[a.forma] ?? FORMAS_DO_ICONE["shape-square"];
  const escala = (lado * OCUPACAO) / 200;
  const centro = lado / 2;
  const paraTela: Matriz = [escala, 0, 0, escala, centro, centro];
  const corpo = cobertura(achatar(forma.corpo, paraTela), lado);
  const olhos = cobertura(forma.olhos.flatMap((o) => achatar(o.d, compor(paraTela, o.matriz))), lado);
  const fundo = rgb(fundoDoIcone(a.cor));
  const tinta = rgb(COR_DO_AGENTE[a.cor] ?? COR_DO_AGENTE["c-gray"]);
  const px = new Uint8Array(lado * lado * 4);
  for (let i = 0; i < lado * lado; i++) {
    const alfa = Math.min(1, corpo[i]!) * (1 - Math.min(1, olhos[i]!));
    for (let c = 0; c < 3; c++) px[i * 4 + c] = Math.round(fundo[c]! + (tinta[c]! - fundo[c]!) * alfa);
    px[i * 4 + 3] = 255;
  }
  return px;
}

function rgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** m1 · m2 (aplica m2 primeiro), matrizes SVG (a b c d e f). */
function compor(m1: Matriz, m2: Matriz): Matriz {
  const [a, b, c, d, e, f] = m1;
  const [A, B, C, D, E, F] = m2;
  return [a * A + c * B, b * A + d * B, a * C + c * D, b * C + d * D, a * E + c * F + e, b * E + d * F + f];
}

const aplicar = (m: Matriz, [x, y]: Ponto): Ponto => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/**
 * O path em polígonos fechados (um por subpath), já na tela. Cobre o que o motor escreve: M, L, C, A e Z absolutos (e
 * os relativos, por garantia). Curvas viram segmentos curtos o bastante para 2000 px.
 */
export function achatar(d: string, m: Matriz): Ponto[][] {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) ?? [];
  const poligonos: Ponto[][] = [];
  let atual: Ponto[] = [];
  let p: Ponto = [0, 0];
  let inicio: Ponto = [0, 0];
  let cmd = "";
  let i = 0;
  const num = () => Number(tokens[i++]);
  const fechar = () => {
    if (atual.length > 2) poligonos.push(atual.map((q) => aplicar(m, q)));
    atual = [];
  };
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i]!)) cmd = tokens[i++]!;
    const rel = cmd === cmd.toLowerCase();
    const base = (x: number, y: number): Ponto => (rel ? [p[0] + x, p[1] + y] : [x, y]);
    switch (cmd.toUpperCase()) {
      case "M": {
        fechar();
        p = base(num(), num());
        inicio = p;
        atual.push(p);
        cmd = rel ? "l" : "L";
        break;
      }
      case "L":
        p = base(num(), num());
        atual.push(p);
        break;
      case "C": {
        const c1 = base(num(), num());
        const c2 = base(num(), num());
        const fim = base(num(), num());
        const n = 8;
        for (let k = 1; k <= n; k++) {
          const t = k / n;
          const u = 1 - t;
          atual.push([
            u * u * u * p[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * fim[0],
            u * u * u * p[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * fim[1],
          ]);
        }
        p = fim;
        break;
      }
      case "A": {
        const rx = num(), ry = num(), rot = num(), grande = num(), varre = num();
        const fim = base(num(), num());
        atual.push(...arco(p, fim, rx, ry, rot, grande !== 0, varre !== 0));
        p = fim;
        break;
      }
      case "Z":
        p = inicio;
        fechar();
        break;
      default:
        // Comando que o motor não escreve: para aqui em vez de desenhar errado.
        i = tokens.length;
    }
  }
  fechar();
  return poligonos;
}

/** O arco elíptico do SVG (do ponto atual ao fim) em pontos, pela conversão para o centro (SVG 1.1, F.6.5). */
function arco(p0: Ponto, p1: Ponto, rxIn: number, ryIn: number, rotGraus: number, grande: boolean, varre: boolean): Ponto[] {
  let rx = Math.abs(rxIn), ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0 || (p0[0] === p1[0] && p0[1] === p1[1])) return [p1];
  const fi = (rotGraus * Math.PI) / 180;
  const cos = Math.cos(fi), sen = Math.sin(fi);
  const dx = (p0[0] - p1[0]) / 2, dy = (p0[1] - p1[1]) / 2;
  const x1 = cos * dx + sen * dy, y1 = -sen * dx + cos * dy;
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  const k = (grande === varre ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cx1 = (k * rx * y1) / ry, cy1 = (-k * ry * x1) / rx;
  const cx = cos * cx1 - sen * cy1 + (p0[0] + p1[0]) / 2, cy = sen * cx1 + cos * cy1 + (p0[1] + p1[1]) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let dt = ang((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!varre && dt > 0) dt -= 2 * Math.PI;
  if (varre && dt < 0) dt += 2 * Math.PI;
  const n = Math.max(4, Math.ceil(Math.abs(dt) / (Math.PI / 24)));
  const pts: Ponto[] = [];
  for (let j = 1; j <= n; j++) {
    const t = t1 + (dt * j) / n;
    pts.push([cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sen, cy + rx * Math.cos(t) * sen + ry * Math.sin(t) * cos]);
  }
  pts[pts.length - 1] = p1;
  return pts;
}

/**
 * A cobertura (0..1) de cada pixel pela união dos polígonos, regra não-zero (a do SVG por padrão). Varredura por
 * sub-linha: os trechos dentro somam a fração exata de cada pixel que cobrem na horizontal.
 */
function cobertura(poligonos: Ponto[][], lado: number): Float32Array {
  const acc = new Float32Array(lado * lado);
  const arestas: { x0: number; y0: number; x1: number; y1: number; dir: number }[] = [];
  for (const pol of poligonos) {
    for (let k = 0; k < pol.length; k++) {
      const a = pol[k]!, b = pol[(k + 1) % pol.length]!;
      if (a[1] === b[1]) continue;
      arestas.push(a[1] < b[1] ? { x0: a[0], y0: a[1], x1: b[0], y1: b[1], dir: 1 } : { x0: b[0], y0: b[1], x1: a[0], y1: a[1], dir: -1 });
    }
  }
  const peso = 1 / SUB;
  const cruzamentos: { x: number; dir: number }[] = [];
  for (let linha = 0; linha < lado; linha++) {
    for (let s = 0; s < SUB; s++) {
      const y = linha + (s + 0.5) / SUB;
      cruzamentos.length = 0;
      for (const e of arestas) {
        if (y < e.y0 || y >= e.y1) continue;
        cruzamentos.push({ x: e.x0 + ((y - e.y0) / (e.y1 - e.y0)) * (e.x1 - e.x0), dir: e.dir });
      }
      if (cruzamentos.length < 2) continue;
      cruzamentos.sort((p, q) => p.x - q.x);
      let enrolamento = 0;
      for (let c = 0; c < cruzamentos.length - 1; c++) {
        enrolamento += cruzamentos[c]!.dir;
        if (enrolamento !== 0) somarTrecho(acc, linha * lado, lado, cruzamentos[c]!.x, cruzamentos[c + 1]!.x, peso);
      }
    }
  }
  return acc;
}

function somarTrecho(acc: Float32Array, base: number, lado: number, xa: number, xb: number, peso: number): void {
  const a = Math.max(0, xa), b = Math.min(lado, xb);
  if (b <= a) return;
  const ia = Math.floor(a), ib = Math.floor(b);
  if (ia === ib) {
    acc[base + ia]! += (b - a) * peso;
    return;
  }
  acc[base + ia]! += (ia + 1 - a) * peso;
  for (let x = ia + 1; x < ib; x++) acc[base + x]! += peso;
  if (ib < lado) acc[base + ib]! += (b - ib) * peso;
}

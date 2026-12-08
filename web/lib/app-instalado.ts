import type { SuaVezDto } from "../../src/contracts/api.ts";
import type { QuadroDto } from "../../src/contracts/quadro.ts";
import { CSP_ARTEFATO, jsonParaScript } from "./artefato.ts";
import { esc } from "./escape.ts";

/**
 * ADA-351 (passo 1 do estudo dos mods, ADR-164): a página de um app de terceiro instalado de um repositório. Funções PURAS
 * (o documento do iframe, o filtro do postMessage, a lista de pendências), para o teste provar o isolamento sem DOM.
 *
 * O HTML é do terceiro e NÃO é confiável: roda no mesmo iframe do artefato (ADR-051) — `sandbox="allow-scripts"` sem
 * allow-same-origin, CSP sem rede — e só fala com o nod pela ponte `window.nod`, que POSTA pedidos ao pai. O pai confere
 * cada pedido contra as permissões que a pessoa deu na faixa nativa da página (fora do iframe) e responde só para a janela
 * deste iframe. O app não decide aprovação: o que não é pergunta com texto ("aprovar", "dar acesso", os cards) só abre no
 * nod, onde o card de verdade está (phishing visual, §5.5 do estudo).
 *
 * A ponte (versão 1):
 *  - `nod.tema`: os tokens do design system (cores, fonte, raio) e o modo (claro/escuro), para o app seguir o nod;
 *  - `nod.ler("pendencias")` → `{ itens: PendenciaDoApp[] }` (pede `conversa.ler` e/ou `quadro.ler`);
 *  - `nod.responder(id, texto)` → `{ ok: true }` (pede `conversa.escrever` para pergunta e `quadro.escrever` para tarefa);
 *  - `nod.abrir(id)`: leva a pessoa ao card no nod (sem permissão: só navega dentro do nod);
 *  - o evento `nod:mudou` no `window` quando a fila muda (o app relê).
 */

export const VERSAO_PONTE = 1 as const;
/** Os tokens que o app recebe em `nod.tema.cores` (nomes sem o `--`). */
export const TOKENS_DO_TEMA = [
  "surface", "surface-side", "surface-raised", "surface-selected", "line", "line-strong", "ink", "ink-2", "ink-3", "action", "on-action",
  "signal", "on-signal", "signal-soft", "aguardando", "aguardando-ponto", "aguardando-soft", "success", "success-soft", "danger", "danger-soft", "warning", "warning-soft",
  "font-sans", "font-mono", "raio-8", "raio-12", "raio-16", "raio-full",
] as const;
export type TemaDoApp = { modo: "claro" | "escuro"; cores: Record<string, string> };

/** Uma pendência como o app a recebe: só o necessário para listar e responder (nada de rascunho, item ou payload). */
export type PendenciaDoApp = {
  /** `d:<decisão>` ou `t:<quadro>:<tarefa>`. */
  id: string;
  tipo: "pergunta" | "aprovacao" | "pedido" | "tarefa";
  bot: string;
  texto: string;
  opcoes?: string[];
  recomendada?: number;
  /** Desde quando espera (epoch ms). */
  desde: number;
  /** Responde-se com texto pela ponte (pergunta e tarefa); o resto só abre no nod. */
  respondivel: boolean;
  /** "Tarefa ADA-12 · título" ou "rotina", quando ajuda a localizar. */
  contexto?: string;
};

export type PedidoDoApp =
  | { n: number; tipo: "ler"; o_que: "pendencias" }
  | { n: number; tipo: "responder"; id: string; texto: string }
  | { n: number; tipo: "abrir"; id: string };

export const TETO_RESPOSTA = 4000;
const ID_PENDENCIA = /^(?:d:[0-9a-f-]{36}|t:[0-9a-f-]{36}:[0-9a-f-]{36})$/;

/** O script que roda ANTES do HTML do app: `window.nod` (não reatribuível), sem WebRTC, link inerte. */
export function ponteDoApp(tema: TemaDoApp): string {
  return `(function(){"use strict";var pai=window.parent;var n=0;var espera={};
function enviar(m){try{pai.postMessage(m,"*")}catch(e){}}
function pedir(m){return new Promise(function(ok,falha){n+=1;m.n=n;espera[n]={ok:ok,falha:falha};enviar(m)})}
window.addEventListener("message",function(ev){if(ev.source!==pai)return;var d=ev.data;if(!d||typeof d!=="object")return;
if(d.nod==="mudou"){try{window.dispatchEvent(new Event("nod:mudou"))}catch(e){}return}
if(d.nod!=="resposta"||typeof d.n!=="number")return;var p=espera[d.n];if(!p)return;delete espera[d.n];if(d.ok)p.ok(d.dados);else{var er=new Error(String(d.erro||"falhou"));er.codigo=d.erro;p.falha(er)}});
var tema=${jsonParaScript(tema)};
var api={versao:${VERSAO_PONTE},tema:Object.freeze(tema),
ler:function(o){return pedir({nod:"pedido",tipo:"ler",o_que:String(o)})},
responder:function(id,texto){return pedir({nod:"pedido",tipo:"responder",id:String(id),texto:String(texto)})},
abrir:function(id){return pedir({nod:"pedido",tipo:"abrir",id:String(id)})}};
Object.defineProperty(window,"nod",{value:Object.freeze(api),writable:false,configurable:false});
["RTCPeerConnection","webkitRTCPeerConnection","RTCDataChannel"].forEach(function(k){try{Object.defineProperty(window,k,{value:undefined,writable:false,configurable:false})}catch(e){}});
document.addEventListener("click",function(e){var a=e.target&&e.target.closest?e.target.closest("a[href]"):null;if(a&&(a.getAttribute("href")||"").charAt(0)!=="#")e.preventDefault()},true);
})();`;
}

/** O srcdoc: a CSP sem rede e a ponte no <head>, antes de qualquer byte do app (como o artefato). */
export function documentoDoApp(html: string, tema: TemaDoApp): string {
  const vars = Object.entries(tema.cores).map(([k, v]) => `--nod-${k}:${v.replace(/[;{}<>]/g, "")}`).join(";");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="x-dns-prefetch-control" content="off"><meta http-equiv="Content-Security-Policy" content="${esc(CSP_ARTEFATO)}"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="${tema.modo === "escuro" ? "dark" : "light"}"><style>:root{${vars}}</style><script>${ponteDoApp(tema)}</script></head><body>${html}</body></html>`;
}

/**
 * O filtro do postMessage: só a janela DESTE iframe (origem opaca "null"), só os três pedidos da ponte, com a forma e os
 * tetos conferidos. O resto é descartado em silêncio.
 */
export function lerPedidoDoApp(ev: { source: unknown; origin: string; data: unknown }, janela: unknown): PedidoDoApp | null {
  if (janela === null || janela === undefined || ev.source !== janela || ev.origin !== "null") return null;
  const d = ev.data as { nod?: unknown; n?: unknown; tipo?: unknown; o_que?: unknown; id?: unknown; texto?: unknown } | null;
  if (!d || typeof d !== "object" || Array.isArray(d) || d.nod !== "pedido") return null;
  if (typeof d.n !== "number" || !Number.isInteger(d.n) || d.n < 1 || d.n > 1e9) return null;
  if (d.tipo === "ler") return d.o_que === "pendencias" ? { n: d.n, tipo: "ler", o_que: "pendencias" } : null;
  if (typeof d.id !== "string" || !ID_PENDENCIA.test(d.id)) return null;
  if (d.tipo === "abrir") return { n: d.n, tipo: "abrir", id: d.id };
  if (d.tipo === "responder" && typeof d.texto === "string" && d.texto.trim() && d.texto.length <= TETO_RESPOSTA) return { n: d.n, tipo: "responder", id: d.id, texto: d.texto.trim() };
  return null;
}

/** A permissão que o pedido exige (null = nenhuma: abrir só navega no nod). */
export function permissaoDoPedido(p: PedidoDoApp): string[] | null {
  if (p.tipo === "abrir") return null;
  if (p.tipo === "ler") return ["conversa.ler", "quadro.ler"];
  return [p.id.startsWith("t:") ? "quadro.escrever" : "conversa.escrever"];
}

/** O pedido passa? `ler` basta uma das duas leituras; responder, a escrita do tipo. */
export function pedidoPermitido(p: PedidoDoApp, dadas: readonly string[]): boolean {
  const precisa = permissaoDoPedido(p);
  if (!precisa) return true;
  return p.tipo === "ler" ? precisa.some((x) => dadas.includes(x)) : precisa.every((x) => dadas.includes(x));
}

const TIPOS_PERGUNTA = new Set(["pergunta", "falta_de_dado", "permissao"]);
const TIPOS_APROVACAO = new Set(["aprovacao", "acesso", "credencial", "gate_rotina", "retomar_turno"]);
const ms = (iso: string): number => { const t = Date.parse(iso); return Number.isFinite(t) ? t : 0; };

/**
 * A fila que o app vê: as decisões abertas de "Sua vez" (com `conversa.ler`) e as tarefas do quadro que perguntaram à
 * pessoa (com `quadro.ler`), da mais antiga à mais nova. Vencidas ficam de fora (não se respondem mais).
 */
export function pendenciasParaApp(p: { suaVez: SuaVezDto | null; quadros: readonly QuadroDto[]; nomes: ReadonlyMap<string, string>; dadas: readonly string[] }): PendenciaDoApp[] {
  const saida: PendenciaDoApp[] = [];
  if (p.dadas.includes("conversa.ler") && p.suaVez) {
    for (const i of p.suaVez.itens) {
      if (i.estadoColuna === "vencido") continue;
      const d = i.decisao;
      // A espera de uma tarefa (ADA-28) aparece pela tarefa, quando o quadro também é lido; senão, pela decisão.
      if (d.tarefaId && p.dadas.includes("quadro.ler")) continue;
      const pergunta = TIPOS_PERGUNTA.has(d.tipo);
      const item: PendenciaDoApp = {
        id: `d:${d.id}`,
        tipo: pergunta ? "pergunta" : TIPOS_APROVACAO.has(d.tipo) ? "aprovacao" : "pedido",
        bot: i.agenteNome,
        texto: (pergunta ? i.pedido?.texto : null) ?? d.frase,
        desde: ms(d.criadoEm),
        respondivel: pergunta,
      };
      if (pergunta && i.pedido?.opcoes?.length) item.opcoes = [...i.pedido.opcoes];
      if (pergunta && i.pedido?.recomendada !== undefined) item.recomendada = i.pedido.recomendada;
      if (i.pedido?.origem === "rotina") item.contexto = "rotina";
      saida.push(item);
    }
  }
  if (p.dadas.includes("quadro.ler")) {
    for (const q of p.quadros) {
      for (const t of q.tarefas) {
        if (!t.esperaPessoa || !t.pergunta || (t.decide && !t.decide.voce)) continue;
        saida.push({
          id: `t:${q.id}:${t.id}`,
          tipo: "tarefa",
          bot: (t.agenteId ? p.nomes.get(t.agenteId) : null) ?? t.agenteNome ?? p.nomes.get(q.agenteId) ?? "bot",
          texto: t.pergunta,
          desde: t.mudadoEm,
          respondivel: true,
          contexto: `Tarefa ${t.codigo ?? ""} · ${t.titulo}`.replace("Tarefa  · ", "Tarefa · "),
        });
      }
    }
  }
  return saida.sort((a, b) => a.desde - b.desde);
}

/** De um id da ponte ao alvo no nod. */
export function alvoDaPendencia(id: string): { tipo: "decisao"; decisaoId: string } | { tipo: "tarefa"; quadroId: string; tarefaId: string } | null {
  if (!ID_PENDENCIA.test(id)) return null;
  const partes = id.split(":");
  return partes[0] === "d" ? { tipo: "decisao", decisaoId: partes[1] ?? "" } : { tipo: "tarefa", quadroId: partes[1] ?? "", tarefaId: partes[2] ?? "" };
}

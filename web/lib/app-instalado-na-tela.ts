/**
 * ADA-351: a página de um app instalado de um pacote (fonte "pacote", forma "html"). Mora num host estável, como a do
 * Canvas: o frame do quadro não regrava o iframe. Em volta do iframe, só UI do núcleo: o topo (nome, autor, versão,
 * repositório) e a faixa de permissões ("instalar não concede nada", ADR-164), que pede cada permissão do pacote fora do
 * iframe. A ponte (`web/lib/app-instalado.ts`) recebe os pedidos do app, confere a permissão e responde só para ele.
 */
import type { SuaVezDto } from "../../src/contracts/api.ts";
import type { AppDto, PacoteDoAppDto } from "../../src/contracts/apps.ts";
import type { QuadroDto } from "../../src/contracts/quadro.ts";
import type { Api } from "./api.ts";
import { SANDBOX_ARTEFATO } from "./artefato.ts";
import { alvoDaPendencia, documentoDoApp, lerPedidoDoApp, pedidoPermitido, pendenciasParaApp, TOKENS_DO_TEMA, type PedidoDoApp, type TemaDoApp } from "./app-instalado.ts";
import { esc } from "./escape.ts";

export interface AppInstaladoNaTela {
  /** Põe a página no host (idempotente: o mesmo app no mesmo host só atualiza o topo e a faixa). */
  montar(host: HTMLElement, agenteId: string, app: AppDto): void;
  /** Uma decisão ou uma tarefa mudou: avisa o app à vista (`nod:mudou`), que relê. */
  aoFrame(frame: { tipo: string }): void;
}

export type DepsAppInstalado = {
  api: () => Api | null;
  /** Abre a decisão no nod (a conversa do bot, onde o card de verdade está). */
  abrirDecisao: (d: { agenteId: string; conversaId: string; decisaoId: string }) => void;
  /** Abre a tarefa no quadro do dono. */
  abrirTarefa: (donoId: string, tarefaId: string, quadroId: string) => void;
};

/** Os tokens do tema como o documento os resolve agora (claro ou escuro). */
export function temaDoDocumento(doc: Document): TemaDoApp {
  const win = doc.defaultView;
  const css = win ? win.getComputedStyle(doc.documentElement) : null;
  const cores: Record<string, string> = {};
  for (const t of TOKENS_DO_TEMA) {
    const v = css?.getPropertyValue(`--${t}`).trim();
    if (v) cores[t] = v;
  }
  const tema = doc.documentElement.dataset["theme"];
  const escuro = tema === "dark" || (tema !== "light" && !!win?.matchMedia?.("(prefers-color-scheme: dark)").matches);
  return { modo: escuro ? "escuro" : "claro", cores };
}

/** A faixa de permissões (UI do núcleo, fora do iframe): o que falta permitir, com a frase do nod e o motivo do app. */
export function htmlDaFaixa(nome: string, p: PacoteDoAppDto, adiada: boolean): string {
  const faltam = p.permissoes.filter((x) => !p.dadas.includes(x.id)).sort((a, b) => ordemDaPermissao(a.id) - ordemDaPermissao(b.id));
  if (!faltam.length) {
    // Tudo dado: uma linha curta (o detalhe de cada uma ficou na faixa, quando a pessoa permitiu).
    return p.dadas.length ? `<p class="ai-dadas">${esc(nome)} tem ${p.dadas.length === 1 ? "a permissão" : `as ${p.dadas.length} permissões`} que pediu, só para você. <button type="button" class="pg-link" data-ai="revogar">Tirar as permissões</button></p>` : "";
  }
  if (adiada) return `<p class="ai-dadas">${esc(nome)} está sem permissão e não mostra nada. <button type="button" class="pg-link" data-ai="mostrar">Ver o que ele pede</button></p>`;
  const itens = faltam.map((x) => `<li><span class="ai-perm">${esc(x.frase)}</span>${x.motivo ? `<span class="ai-motivo">“${esc(x.motivo)}”, diz o app</span>` : ""}</li>`).join("");
  return `<div class="ai-faixa" role="region" aria-label="Permissões de ${esc(nome)}"><p class="ai-faixa-tit">${esc(nome)} pede para:</p><ul class="ai-lista">${itens}</ul><p class="ai-faixa-pe">Vale só para você, nesta página. Dá para tirar quando quiser.</p><div class="ai-acoes"><button type="button" class="bt ai-bt ai-bt-sim" data-ai="permitir">Permitir</button><button type="button" class="bt ai-bt" data-ai="adiar">Agora não</button></div></div>`;
}

/**
 * O topo é só a origem do app (o título é da tela dele): de onde veio, a versão, o autor e que é da comunidade. Fica fora
 * do iframe, então o app não o imita nem o esconde.
 */
export function htmlDoTopo(app: AppDto, p: PacoteDoAppDto): string {
  const origem = ["App da comunidade", p.repo, p.versao ? `v${p.versao}` : "", p.autor ? `de ${p.autor}` : ""].filter(Boolean).join(" · ");
  return `<header class="ai-topo"><h2 class="qd-sr" id="ai-tit-${esc(app.id)}">${esc(app.nome)}</h2><p class="ai-origem">${esc(origem)}</p></header>`;
}

/** Ver vem antes de responder na faixa (a ordem em que a pessoa pensa). */
const ordemDaPermissao = (id: string): number => (id.endsWith(".ler") ? 0 : 1);

type Montado = { host: HTMLElement; agenteId: string; app: AppDto; iframe: HTMLIFrameElement | null; adiada: boolean; carregando: boolean };

export function criarAppInstaladoNaTela(doc: Document, deps: DepsAppInstalado): AppInstaladoNaTela {
  let atual: Montado | null = null;
  let timerMudou: ReturnType<typeof setTimeout> | null = null;

  const pacote = (): PacoteDoAppDto | null => atual?.app.pacote ?? null;

  function responder(n: number, ok: boolean, carga: { dados?: unknown; erro?: string }): void {
    atual?.iframe?.contentWindow?.postMessage({ nod: "resposta", n, ok, ...carga }, "*");
  }

  function desenharFaixa(): void {
    if (!atual) return;
    const p = pacote();
    const faixa = atual.host.querySelector<HTMLElement>(":scope .ai-faixa-lugar");
    if (faixa && p) faixa.innerHTML = htmlDaFaixa(atual.app.nome, p, atual.adiada);
  }

  async function lerPendencias(api: Api, dadas: readonly string[]): Promise<unknown> {
    const [suaVez, quadros] = await Promise.all([
      dadas.includes("conversa.ler") ? api.suaVez(false).catch(() => null as SuaVezDto | null) : Promise.resolve(null),
      dadas.includes("quadro.ler")
        ? api.quadros().then((r) => Promise.all(r.quadros.map((q) => api.quadroPorId(q.id).then((x) => x.quadro).catch(() => null)))).catch(() => [] as (QuadroDto | null)[])
        : Promise.resolve([] as (QuadroDto | null)[]),
    ]);
    const qs = quadros.filter((q): q is QuadroDto => q !== null);
    const nomes = new Map<string, string>();
    for (const i of suaVez?.itens ?? []) nomes.set(i.decisao.agenteId, i.agenteNome);
    return { itens: pendenciasParaApp({ suaVez, quadros: qs, nomes, dadas }) };
  }

  async function atender(p: PedidoDoApp): Promise<void> {
    const api = deps.api();
    const pac = pacote();
    if (!api || !pac || !atual) return responder(p.n, false, { erro: "indisponivel" });
    if (!pedidoPermitido(p, pac.dadas)) {
      // Sem a permissão: a faixa volta à vista (mesmo depois de "Agora não"), e o app recebe o motivo.
      atual.adiada = false;
      desenharFaixa();
      return responder(p.n, false, { erro: "sem_permissao" });
    }
    try {
      if (p.tipo === "ler") return responder(p.n, true, { dados: await lerPendencias(api, pac.dadas) });
      const alvo = alvoDaPendencia(p.id);
      if (!alvo) return responder(p.n, false, { erro: "nao_encontrado" });
      if (p.tipo === "abrir") {
        if (alvo.tipo === "tarefa") {
          const q = await api.quadroPorId(alvo.quadroId).catch(() => null);
          if (q) deps.abrirTarefa(q.quadro.agenteId, alvo.tarefaId, alvo.quadroId);
        } else {
          const sv = await api.suaVez(false).catch(() => null);
          const item = sv?.itens.find((i) => i.decisao.id === alvo.decisaoId);
          if (!item) return responder(p.n, false, { erro: "nao_encontrado" });
          deps.abrirDecisao({ agenteId: item.decisao.agenteId, conversaId: item.decisao.conversaId, decisaoId: item.decisao.id });
        }
        return responder(p.n, true, { dados: { ok: true } });
      }
      // responder: a pergunta com texto (as outras decisões só abrem no nod) ou a pergunta da tarefa.
      if (alvo.tipo === "tarefa") await api.responderNoQuadro(alvo.quadroId, alvo.tarefaId, p.texto);
      else {
        const sv = await api.suaVez(false);
        const item = sv.itens.find((i) => i.decisao.id === alvo.decisaoId);
        if (!item || !["pergunta", "falta_de_dado", "permissao"].includes(item.decisao.tipo)) return responder(p.n, false, { erro: "so_no_nod" });
        await api.responder(alvo.decisaoId, p.texto);
      }
      return responder(p.n, true, { dados: { ok: true } });
    } catch {
      return responder(p.n, false, { erro: "falhou" });
    }
  }

  function aoMensagem(ev: MessageEvent): void {
    if (!atual?.iframe) return;
    const p = lerPedidoDoApp(ev, atual.iframe.contentWindow);
    if (p) void atender(p);
  }
  doc.defaultView?.addEventListener("message", aoMensagem);

  async function permitir(revogar: boolean): Promise<void> {
    const api = deps.api();
    const m = atual;
    const p = pacote();
    if (!api || !m || !p) return;
    try {
      const r = await api.permitirApp(m.agenteId, m.app.id, revogar ? { revogar: true } : { permitir: p.permissoes.map((x) => x.id) });
      if (atual !== m) return;
      m.app = r.app;
      m.adiada = false;
      desenharFaixa();
      m.iframe?.contentWindow?.postMessage({ nod: "mudou" }, "*");
    } catch {
      const lugar = m.host.querySelector<HTMLElement>(":scope .ai-faixa-lugar");
      lugar?.insertAdjacentHTML("beforeend", '<p class="ai-dadas" role="alert">Não deu para salvar agora. Tente de novo.</p>');
    }
  }

  async function carregarTela(m: Montado): Promise<void> {
    const api = deps.api();
    if (!api) return;
    m.carregando = true;
    const lugar = m.host.querySelector<HTMLElement>(":scope .ai-tela");
    try {
      const { tela } = await api.telaDoApp(m.agenteId, m.app.id);
      if (atual !== m || !lugar) return;
      const f = doc.createElement("iframe");
      f.className = "ai-quadro";
      f.setAttribute("sandbox", SANDBOX_ARTEFATO);
      f.setAttribute("referrerpolicy", "no-referrer");
      f.title = tela.titulo || m.app.nome;
      // Navegação por script dentro do iframe: no 2º load o pai fecha (o app só tem a página dele, como o artefato).
      let cargas = 0;
      f.addEventListener("load", () => { cargas += 1; if (cargas > 1) { f.remove(); lugar.innerHTML = '<p class="pg-app-linha">O app tentou sair da página e foi fechado.</p>'; } });
      f.srcdoc = documentoDoApp(tela.html, temaDoDocumento(doc));
      lugar.replaceChildren(f);
      m.iframe = f;
    } catch {
      if (atual === m && lugar) lugar.innerHTML = '<p class="pg-app-linha">Não deu para abrir o app agora. <button type="button" class="pg-link" data-ai="recarregar">Tentar de novo</button></p>';
    } finally {
      m.carregando = false;
    }
  }

  function ligar(host: HTMLElement): void {
    if (host.dataset["aiLigado"] === "1") return;
    host.dataset["aiLigado"] = "1";
    host.addEventListener("click", (ev) => {
      const b = (ev.target as HTMLElement | null)?.closest<HTMLElement>("[data-ai]");
      if (!b || !atual) return;
      const acao = b.dataset["ai"];
      if (acao === "permitir") void permitir(false);
      else if (acao === "revogar") void permitir(true);
      else if (acao === "adiar") { atual.adiada = true; desenharFaixa(); }
      else if (acao === "mostrar") { atual.adiada = false; desenharFaixa(); }
      else if (acao === "recarregar") void carregarTela(atual);
    });
  }

  return {
    montar(host, agenteId, app) {
      const p = app.pacote;
      if (!p) return;
      ligar(host);
      if (atual && atual.host === host && atual.app.id === app.id && host.querySelector(":scope .ai-pagina")) {
        // O mesmo app: o iframe fica; o topo e a faixa seguem o que o servidor diz (renomeou, permitiu noutro aparelho).
        const mudouPermissao = atual.app.pacote?.dadas.join(",") !== p.dadas.join(",");
        atual.app = app;
        const topo = host.querySelector<HTMLElement>(":scope .ai-topo");
        if (topo) topo.outerHTML = htmlDoTopo(app, p);
        desenharFaixa();
        if (mudouPermissao) atual.iframe?.contentWindow?.postMessage({ nod: "mudou" }, "*");
        return;
      }
      atual = { host, agenteId, app, iframe: null, adiada: false, carregando: false };
      host.innerHTML = `<section class="pg-app ai-pagina" aria-labelledby="ai-tit-${esc(app.id)}" data-app="${esc(app.id)}">${htmlDoTopo(app, p)}<div class="ai-faixa-lugar"></div><div class="ai-tela"><div class="pg-esq" aria-hidden="true"><i></i><i></i><i></i></div></div></section>`;
      desenharFaixa();
      void carregarTela(atual);
    },
    aoFrame(frame) {
      if (!atual?.iframe || !/^(decisao\.|quadro\.mudou$)/.test(frame.tipo)) return;
      if (timerMudou) return;
      timerMudou = setTimeout(() => { timerMudou = null; atual?.iframe?.contentWindow?.postMessage({ nod: "mudou" }, "*"); }, 400);
    },
  };
}

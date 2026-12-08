import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { acharChrome } from "../../src/adapters/tela/capturador-cdp.ts";
import { abrirChrome, avaliar, type Cdp } from "../../scripts/carga-tela/cdp.ts";

/**
 * NOD-416 (ADR-144) no Chrome de verdade, com o CSS e o JS do app e uma API falsa na página (sem servidor):
 *  - o "+" da coluna (NOD-460) cria pelo título; o card cai no Backlog com o código do quadro (ADA-1), o título e o responsável;
 *  - o link (`?tarefa=ADA-1`, aqui o `abrirTarefa` que o main chama) abre a tarefa em tela cheia, e o código vai para a URL;
 *  - Status e Responsável mudam na tarefa aberta; o histórico mostra quem e quando. Pelo teclado (revisão do PR #623,
 *    WCAG 3.2.2), a seta só escolhe: vale no Enter ou ao sair do campo; com o mouse, na hora. Quando a mudança faz o bot
 *    começar, o recibo diz "Ada começou", com Desfazer;
 *  - o seletor da linha Quadro (P3 do Paper, 04/12): o clique num quadro move, chama a API, volta ao quadro e diz o
 *    código novo; a URL perde o código.
 * Sem Chrome na máquina, o teste é pulado; no CI (NOD_QA_EXIGE_CHROME=1) a falta é erro.
 */

const RAIZ = new URL("../../", import.meta.url);
const chrome = ((): string | null => { try { return acharChrome() ?? null; } catch { return null; } })();
if (!chrome && process.env.NOD_QA_EXIGE_CHROME === "1") throw new Error("NOD-416: o CI precisa do Chrome para provar a tarefa (npx playwright install chromium)");
const descrever = chrome ? describe : describe.skip;

const ENTRADA = `
import { criarQuadroNaTela } from "./web/lib/quadro-na-tela.ts";
import { ErroApi } from "./web/lib/erro-api.ts";
import { comColunas } from "./web/lib/colunas.ts";
const agora = 1_700_000_000_000;
const chamadas = [];
const urls = [];
let n = 0;
const nomes = { a: "Ada", c: "Caio" };
const q = { id: "q1", agenteId: "a", prefixo: "ADA", meta: null, prazo: null, cumpridoEm: null, resumo: null, criadoEm: agora, atualizadoEm: agora, metaDesde: agora,
  agenteNome: "Ada", ultimoLote: null, feitas: 0, total: 0, tarefas: [] };
const q2 = { ...structuredClone(q), id: "q2", agenteId: "c", prefixo: "CA", agenteNome: "Caio" };
const historico = new Map();
const lote = (ids) => ({ id: "L" + (++n), quadroId: "q1", autor: { tipo: "pessoa" }, resumo: "mudou", tarefaIds: ids, desfeitoEm: null, criadoEm: agora });
const anotar = (id, e) => historico.set(id, [...(historico.get(id) ?? []), { id: "h" + historico.size + Math.random(), autor: "pessoa", autorAgenteId: null, autorNome: null, criadoEm: agora, ...e }]);
const mutacao = (ids, comecaram = []) => { q.total = q.tarefas.length; const l = lote(ids); q.ultimoLote = l; return { ok: true, quadro: structuredClone(q), lote: l, comecaram, desfeito: false }; };
const api = {
  quadro: async (a) => ({ quadro: structuredClone(a === "c" ? q2 : q) }),
  conversa: async () => ({ mensagens: [] }),
  enviar: async () => ({ ok: true }),
  responderTarefa: async () => mutacao([]),
  desfazerLoteQuadro: async () => mutacao([]),
  criarQuadro: async () => mutacao([]),
  editarQuadro: async () => mutacao([]),
  removerQuadro: async () => mutacao([]),
  criarTarefa: async (a, campos) => {
    chamadas.push(["criar", campos]);
    // Revisão do PR #645: o teste segura a criação para provar que o Enter duplo não cria duas.
    if (window.__segurarCriar) await window.__segurarCriar;
    const i = q.tarefas.length + 1;
    const t = { id: "t" + i, quadroId: "q1", titulo: campos.titulo, descricao: "", status: campos.status ?? "backlog", voltarPara: null, agenteId: "a", ordem: i, linearId: null, linearUrl: null, prUrl: null,
      pergunta: null, resposta: null, deFora: false, turnoId: null, criadoEm: agora, mudadoEm: agora, terminadaEm: null, execucao: null, agenteNome: "Ada", numero: i,
      codigo: "ADA-" + i, branch: "ada-" + i + "-revisar-a-copy" };
    q.tarefas.push(t);
    anotar(t.id, { campo: "criada", de: null, para: "backlog", deNome: null, paraNome: "Backlog" });
    return mutacao([t.id]);
  },
  mudarTarefa: async (a, id, campos) => {
    chamadas.push(["mudar", id, campos]);
    // Revisão 5 do PR #623: o teste segura a resposta para provar a trava (uma mudança por vez).
    if (window.__segurar) await window.__segurar;
    const t = q.tarefas.find((x) => x.id === id);
    if (campos.status) { anotar(id, { campo: "status", de: t.status, para: campos.status, deNome: "Backlog", paraNome: "A fazer" }); t.status = campos.status; }
    if (campos.agente !== undefined) { anotar(id, { campo: "agente", de: t.agenteId, para: campos.agente, deNome: nomes[t.agenteId] ?? null, paraNome: nomes[campos.agente] ?? null }); t.agenteId = campos.agente; t.agenteNome = nomes[campos.agente] ?? null; }
    t.mudadoEm++;
    // Como o servidor: A fazer com responsável começa (o recibo diz quem começou).
    const comecou = t.status === "afazer" && t.agenteId ? [{ tarefaId: id, agenteId: t.agenteId, agenteNome: nomes[t.agenteId], turnoId: "turno" + n }] : [];
    return mutacao([id], comecou);
  },
  moverTarefa: async (a, id, destino) => {
    chamadas.push(["mover", id, destino]);
    // Revisão 2 do PR #623: o primeiro mover perde a corrida (409 com o motivo da lista branca); o segundo vai.
    if (!window.__moverDeCara && chamadas.filter((c) => c[0] === "mover").length === 1) {
      const e = new ErroApi(409, "estado_invalido", "Isso não pode ser feito agora. Atualize a página e tente de novo.");
      e.motivo = "mudou_de_quadro";
      throw e;
    }
    const movida = q.tarefas.find((x) => x.id === id);
    q.tarefas = q.tarefas.filter((x) => x.id !== id);
    q2.tarefas.push({ ...movida, quadroId: "q2", numero: 1, codigo: "CA-1", branch: "ca-1" });
    return { ok: true, quadro: null, lote: null, comecaram: [], desfeito: false, movida: { tarefaId: id, codigo: "CA-1", codigoAntigo: "ADA-1" } };
  },
  historicoTarefa: async (a, id) => ({ historico: structuredClone(historico.get(id) ?? []) }),
  quadros: async () => ({ quadros: [{ id: "q1", agenteId: "a", agenteNome: "Ada", prefixo: "ADA" }, { id: "q2", agenteId: "c", agenteNome: "Caio", prefixo: "CA" }] }),
  // NOD-460 (0149): o Exibir guardado por quadro e a gravação (\`__exibirFalha\` = o servidor recusa).
  preferencias: async () => ({ quadroExibir: structuredClone(window.__exibirGuardado ?? {}) }),
  exibirQuadro: async (quadroId, e) => {
    chamadas.push(["exibir", quadroId, e]);
    if (window.__exibirFalha) throw new ErroApi(500, "erro_interno", "falhou");
    return { quadroExibir: { [quadroId]: e } };
  },
};
window.__chamadas = chamadas;
window.__q2 = q2;
window.__api = api;
// Revisão 7 do PR #623: Em revisão passa para o Caio (ADR-142, a passagem do NOD-417).
window.__comPassagem = () => { q.colunas = comColunas(q).colunas.map((c) => (c.id === "revisao" ? { ...c, responsavel: "c", responsavelNome: "Caio" } : c)); };
window.__segurarMudancas = () => { window.__segurar = new Promise((ok) => { window.__soltar = () => { window.__segurar = null; ok(); }; }); };
window.__urls = urls;
window.__montar = () => {
  document.getElementById("timeline").innerHTML = "<p>conversa</p>";
  document.getElementById("composer").innerHTML = "<textarea></textarea>";
  const t = criarQuadroNaTela(document, { reduzido: () => true, dados: { api: () => api, agente: (id) => (nomes[id] ? { avatar: "", nome: nomes[id] } : null), hora: () => "10:00", recolherEm: 60_000, juntarEm: 10,
    confirmar: (texto) => { chamadas.push(["confirmar", texto]); return true; },
    agentes: () => [{ id: "a", nome: "Ada" }, { id: "c", nome: "Caio" }],
    naUrl: (codigo) => urls.push(codigo),
    irParaTarefa: (ag, id) => (window.__ida ? window.__ida(ag, id) : false) } });
  t.sincronizar({ chave: "c1", nome: "Ada", agenteId: "a" });
  t.trocar("quadro");
  window.__q = t;
};
// QA do PR #623 (D4): como o main, \`irParaTarefa\` leva à conversa do bot destino (o sincronizar com a chave dele) e
// abre a tarefa pelo mesmo caminho do link.
window.__montarComIda = () => {
  window.__montar();
  const t = window.__q;
  window.__idas = [];
  // Revisão 8 do PR #623: \`__sumirNoDestino\` simula a corrida em que a tarefa sai do destino antes de a tela chegar.
  window.__ida = (ag, id) => { window.__idas.push([ag, id]); if (window.__sumirNoDestino) window.__q2.tarefas = []; t.sincronizar({ chave: "c-" + ag, nome: nomes[ag], agenteId: ag }); t.abrirTarefa(ag, id); return true; };
};
// Revisão 5 do PR #623: como no boot do app, a conversa já está à vista, mas o quadro ainda não está liberado (as
// preferências chegam depois da frota): o sincronizar vem com chave nula.
window.__montarSemFlag = () => {
  document.getElementById("timeline").innerHTML = "<p>conversa</p>";
  document.getElementById("composer").innerHTML = "<textarea></textarea>";
  const t = criarQuadroNaTela(document, { reduzido: () => true, dados: { api: () => api, agente: (id) => (nomes[id] ? { avatar: "", nome: nomes[id] } : null), hora: () => "10:00", recolherEm: 60_000, juntarEm: 10,
    agentes: () => [{ id: "a", nome: "Ada" }, { id: "c", nome: "Caio" }],
    naUrl: (codigo) => urls.push(codigo) } });
  t.sincronizar({ chave: null, nome: "Ada", agenteId: null });
  window.__q = t;
};
`;

async function pagina(dir: string): Promise<string> {
  const js = await build({ stdin: { contents: ENTRADA, resolveDir: fileURLToPath(RAIZ), loader: "ts" }, bundle: true, format: "iife", write: false, logLevel: "silent" });
  let html = readFileSync(new URL("web/index.html", RAIZ), "utf8");
  html = html.replace(/<link rel="stylesheet" href="\/([\w-]+\.css)" \/>/g, (_, f: string) => `<style>${readFileSync(new URL(`web/${f}`, RAIZ), "utf8")}</style>`);
  html = html.replace(/<script type="module" src="\/main.ts"><\/script>/, () => `<script>${js.outputFiles[0]!.text}</script>`);
  const arq = join(dir, "tarefa.html");
  writeFileSync(arq, html);
  return pathToFileURL(arq).href;
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

descrever("NOD-416 no Chrome real: criar, abrir pelo link, mudar status e responsável, mudar de quadro", () => {
  let cdp: Cdp;
  let dir: string;
  let url: string;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "nod416-"));
    url = await pagina(dir);
    process.env.CARGA_CHROME = chrome!;
    ({ cdp } = await abrirChrome(9000 + (process.pid % 400), join(dir, "perfil")));
    await cdp.enviar("Page.enable");
  }, 120_000);
  afterAll(() => { cdp?.fechar(); rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 100 }); });

  const ate = async (expr: string, ms = 5000): Promise<void> => {
    for (let i = 0; i < ms / 50; i++) { if (await avaliar<boolean>(cdp, `!!(${expr})`)) return; await esperar(50); }
    throw new Error(`não chegou: ${expr}`);
  };
  const texto = (sel: string) => avaliar<string>(cdp, `document.querySelector(${JSON.stringify(sel)})?.textContent ?? ""`);
  const chamadas = () => avaliar<unknown[][]>(cdp, "window.__chamadas");
  const tecla = async (key: string, code: string, keyCode: number): Promise<void> => {
    for (const type of ["rawKeyDown", "keyUp"]) await cdp.enviar("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
  };
  /** P5 do Paper (07/12): abre o seletor da propriedade (o foco vai à busca, ou ao item atual na Prioridade). */
  const abrirSeletor = async (qual: string): Promise<void> => {
    await avaliar(cdp, `document.querySelector("#ta-sel-${qual}").click()`);
    await ate(`document.querySelector('.ta-sel-pop[data-sel="${qual}"]')?.contains(document.activeElement)`);
  };
  /** Com o mouse: abre o seletor e clica no item (vale na hora). */
  const escolherNoSeletor = async (qual: string, valor: string): Promise<void> => {
    await abrirSeletor(qual);
    await avaliar(cdp, `document.querySelector('.ta-sel-op[data-sel="${qual}"][data-valor="${valor}"]').click()`);
  };
  /** O valor que o botão da propriedade mostra (o aria-label: "Status: A fazer"). */
  const noBotao = (qual: string) => avaliar<string>(cdp, `document.querySelector("#ta-sel-${qual}")?.getAttribute("aria-label") ?? ""`);
  const mudancas = async () => (await chamadas()).filter((c) => c[0] === "mudar").map((c) => c[2]);
  /** Paper K6-a: o Backlog começa recolhido mesmo com tarefa; a tarefa criada sem status cai nele e a pessoa o abre. */
  const abrirBacklog = async (): Promise<void> => {
    const tira = `#quadro .qd-so-largo .qd-col-tira[data-act="abrir-coluna"][data-status="backlog"]`;
    await ate(`document.querySelector('${tira}') || document.querySelector('#quadro [data-act="abrir-tarefa"][data-id="t1"]')`);
    if (await avaliar<boolean>(cdp, `!!document.querySelector('${tira}')`)) await avaliar(cdp, `document.querySelector('${tira}').click()`);
  };

  it("a jornada da tarefa pela tela", async () => {
    await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.enviar("Page.navigate", { url });
    await ate("window.__montar");
    await avaliar(cdp, "window.__montar()");
    // NOD-460 / quadro minimalista (PR #723): no computador o "+" do Backlog abre o modal de Nova tarefa (o do Multica)
    // já na coluna dele, com o foco no título; o campo no topo da coluna ficou só no celular.
    const mais = `#quadro .qd-so-largo [data-act="col-nova-tarefa"][data-status="backlog"]`;
    // O Backlog vazio começa recolhido (tira, sem "+"): abre a coluna antes.
    await ate(`document.querySelector('#quadro .qd-so-largo [data-act="abrir-coluna"][data-status="backlog"]')`);
    if (!(await avaliar<boolean>(cdp, `!!document.querySelector('${mais}')`))) await avaliar(cdp, `document.querySelector('#quadro .qd-so-largo [data-act="abrir-coluna"][data-status="backlog"]').click()`);
    await ate(`document.querySelector('${mais}')`);
    await avaliar(cdp, `document.querySelector('${mais}').click()`);
    await ate(`document.activeElement?.id === "qm-nt-tit"`);
    expect(await avaliar<string>(cdp, `document.querySelector('.qm-modal [data-nt="coluna"]').value`)).toBe("backlog");
    // Esc fecha o modal e o foco volta ao "+".
    await tecla("Escape", "Escape", 27);
    await ate(`!document.querySelector(".qm-modal") && document.activeElement?.matches('${mais}')`);
    await avaliar(cdp, `document.querySelector('${mais}').click()`);
    await ate(`document.activeElement?.id === "qm-nt-tit"`);

    // Cai no Backlog, com o código do quadro, o título e o responsável; o Backlog que a pessoa abriu segue aberto
    // depois da 1ª tarefa (o padrão muda e a alternância o recolheria, como o fecharNova já tratava no campo inline).
    await avaliar(cdp, `(() => { const t = document.querySelector("#qm-nt-tit"); t.value = "Revisar a copy"; t.dispatchEvent(new Event("input", { bubbles: true })); })()`);
    await avaliar(cdp, `document.querySelector('[data-form="nova-tarefa-modal"]').requestSubmit()`);
    await ate(`document.querySelector('#quadro .qd-so-largo [data-act="abrir-tarefa"][data-id="t1"]')`);
    expect((await chamadas())[0]).toEqual(["criar", { titulo: "Revisar a copy", status: "backlog", agente: null, prioridade: "sem" }]);
    const card = await avaliar<string>(cdp, `document.querySelector('#quadro .qd-so-largo [data-act="abrir-tarefa"][data-id="t1"]').closest(".qd-col").textContent`);
    expect(card).toContain("Backlog");
    expect(card).toContain("ADA-1");
    expect(card).toContain("Revisar a copy");
    expect(card).toContain("Ada");
    // Criou (sem o "Criar outra"): o modal fecha e o foco volta ao "+" que o abriu.
    await ate(`!document.querySelector(".qm-modal") && document.activeElement?.matches('${mais}')`);
    // Revisão 2 do PR #623: o recibo vem da resposta (a coluna onde caiu e quem começou), não de um "no Backlog" fixo.
    expect(await texto("#qc-faixa")).toContain("Revisar a copy: em Backlog. Ninguém começou.");

    // O link: a tarefa abre em tela cheia, o código vai para a URL e o histórico carrega.
    await avaliar(cdp, `window.__q.abrirTarefa("a", "t1")`);
    await ate(`document.querySelector("#quadro .qd-tarefa .qd-id")`);
    expect(await texto("#quadro .qd-tarefa .qd-id")).toBe("ADA-1");
    expect(await avaliar<unknown[]>(cdp, "window.__urls")).toEqual(["ADA-1"]);
    await ate(`/criou em Backlog/.test(document.querySelector("#quadro .qd-hist")?.textContent ?? "")`);
    expect(await texto("#quadro .qd-branch")).toBe("ada-1-revisar-a-copy");

    // Status pelo teclado (WCAG 3.2.2; P5 do Paper, 07/12): o seletor abre com a busca; digitar filtra e o destaque vai ao
    // que bate, mas nada sai até o Enter.
    await abrirSeletor("status");
    expect(await avaliar<string>(cdp, `document.activeElement?.id ?? ""`)).toBe("ta-sel-busca");
    await avaliar(cdp, `(() => { const i = document.querySelector("#ta-sel-busca"); i.value = "a faz"; i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
    await ate(`document.querySelector(".ta-sel-destaque")?.dataset.valor === "afazer"`);
    await esperar(300);
    expect(await mudancas()).toEqual([]);
    await tecla("Enter", "Enter", 13);
    await ate(`window.__chamadas.some((c) => c[0] === "mudar" && c[2].status === "afazer")`);
    await ate(`/Status: Backlog → A fazer/.test(document.querySelector("#quadro .qd-hist")?.textContent ?? "")`);
    expect(await texto("#quadro .qd-hist")).toContain("Você");
    // A fazer com responsável: o bot começou. O recibo diz quem, com o Desfazer do lote.
    expect(await texto("#qc-faixa")).toContain("Ada começou");
    expect(await avaliar<boolean>(cdp, `!!document.querySelector('#qc-faixa [data-act="qc-desfazer"]')`)).toBe(true);

    // Responsável pelo teclado: a seta só anda o destaque (do atual, Ada, para Caio); o Enter aplica. Na tarefa em A fazer,
    // Caio começa. O foco volta ao botão.
    await abrirSeletor("agente");
    await ate(`document.querySelector(".ta-sel-destaque")?.dataset.valor === "a"`);
    await tecla("ArrowDown", "ArrowDown", 40);
    await ate(`document.querySelector(".ta-sel-destaque")?.dataset.valor === "c"`);
    await esperar(300);
    expect(await mudancas()).toEqual([{ status: "afazer" }]);
    await tecla("Enter", "Enter", 13);
    await ate(`/Responsável: Ada → Caio/.test(document.querySelector("#quadro .qd-hist")?.textContent ?? "")`);
    expect(await mudancas()).toEqual([{ status: "afazer" }, { agente: "c" }]);
    expect(await texto("#qc-faixa")).toContain("Caio começou");
    await ate(`document.activeElement?.id === "ta-sel-agente"`);

    // Com o mouse (o clique no item): vale na hora. Backlog não começa ninguém: o recibo de sempre.
    await escolherNoSeletor("status", "backlog");
    await ate(`window.__chamadas.filter((c) => c[0] === "mudar").length === 3`);
    // 2026-11-10 (#725, reciboDeMover em web/lib/colunas.ts): o recibo do mover é "<título> foi para <coluna>", com
    // "; <bot> começa" só quando aciona. Backlog não aciona nem passa: só o destino.
    await ate(`/Revisar a copy foi para Backlog/.test(document.querySelector("#qc-faixa")?.textContent ?? "")`);
    expect(await texto("#qc-faixa")).not.toContain("começou");
    // ADR-162: "Precisa de você" não é coluna (não está no Status). Esc fecha o seletor e devolve o foco ao botão.
    await abrirSeletor("status");
    expect(await avaliar<boolean>(cdp, `!!document.querySelector('.ta-sel-op[data-valor="backlog"]') && !document.querySelector('.ta-sel-op[data-valor="voce"]')`)).toBe(true);
    await tecla("Escape", "Escape", 27);
    await ate(`!document.querySelector(".ta-sel-pop") && document.activeElement?.id === "ta-sel-status"`);

    // Revisão 6 do PR #623: a região viva já está no rodapé, vazia, antes de qualquer anúncio (criada junto com o texto,
    // nem todo leitor de tela a lê).
    expect(await avaliar<string | null>(cdp, `document.querySelector("#quadro > .qc-wrap > .qd-anuncio[role=status][aria-live=polite]")?.textContent ?? null`)).toBe("");
    // P3 do Paper (04/12): a linha Quadro abre o seletor (a busca focada); o atual vem marcado e não move; o clique num
    // outro quadro é o mover.
    const destino = `document.querySelector('[data-act="mover-quadro"][data-destino="q2"]')`;
    await avaliar(cdp, `document.querySelector('[data-act="quadro-mover"]').click()`);
    await ate(destino);
    expect(await avaliar<boolean>(cdp, `!document.querySelector('[data-act="mover-quadro"][data-destino="q1"]') && !!document.querySelector('.ta-mover-atual[aria-current="true"]')`)).toBe(true);
    expect(await avaliar<boolean>(cdp, `document.activeElement?.matches('.ta-mover-in') ?? false`)).toBe(true);
    // A busca filtra ali mesmo (o foco fica no campo); um termo que nada bate diz isso.
    await avaliar(cdp, `(() => { const i = document.querySelector('.ta-mover-in'); i.value = 'zzz'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    expect(await avaliar<boolean>(cdp, `${destino}.hidden && !document.querySelector('.ta-mover-nada').hidden`)).toBe(true);
    await avaliar(cdp, `(() => { const i = document.querySelector('.ta-mover-in'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    expect((await chamadas()).some((c) => c[0] === "mover")).toBe(false);
    // O primeiro perde a corrida: a faixa diz o porquê do servidor (não "Não deu" genérico) e a tarefa segue aberta.
    await avaliar(cdp, `${destino}.click()`);
    await ate(`/outra mudança levou o card/.test(document.querySelector("#qc-faixa")?.textContent ?? "")`);
    expect(await texto("#qc-faixa")).toContain("Não deu para mudar o card de quadro: outra mudança levou o card para outro quadro antes. Relendo.");
    expect(await avaliar<boolean>(cdp, `!!document.querySelector("#quadro .qd-tarefa")`)).toBe(true);
    await avaliar(cdp, `document.querySelector('[data-act="quadro-mover"]').click()`);
    await ate(destino);
    await avaliar(cdp, `${destino}.click()`);
    await ate(`!document.querySelector("#quadro .qd-tarefa") && window.__chamadas.filter((c) => c[0] === "mover").length === 2`);
    const ch = await chamadas();
    expect(ch.filter((c) => c[0] === "mover")).toEqual([["mover", "t1", "q2"], ["mover", "t1", "q2"]]);
    expect(ch.some((c) => c[0] === "confirmar")).toBe(false);
    expect(await texto("#qc-faixa")).toContain("como CA-1 (ADA-1 continua abrindo)");
    // Revisão 5 do PR #623 (a11y): a tarefa saiu da tela; o foco vai para o quadro, e o leitor de tela ouve para onde foi.
    await ate(`document.querySelector("#quadro .qd-conteudo")?.contains(document.activeElement)`);
    // O texto entra no quadro de animação seguinte, na mesma região que já existia.
    await ate(`/foi para o quadro de Caio/.test(document.querySelector("#quadro > .qc-wrap > .qd-anuncio")?.textContent ?? "")`);
    expect(await avaliar<number>(cdp, `document.querySelectorAll("#quadro .qd-anuncio").length`)).toBe(1);
    expect(await texto("#quadro .qd-sr[role=status]")).toContain("Revisar a copy foi para o quadro de Caio como CA-1");
    expect((await avaliar<unknown[]>(cdp, "window.__urls")).at(-1)).toBeNull();
    expect(await avaliar<boolean>(cdp, `!document.querySelector('#quadro [data-id="t1"]')`)).toBe(true);
  }, 60_000);

  it("2026-11-10 (o handoff do Multica): o Status da tarefa aberta numa coluna com responsável passa pelo diálogo e aciona", async () => {
    await cdp.enviar("Page.navigate", { url });
    await ate("window.__montar");
    await avaliar(cdp, "window.__comPassagem()");
    await avaliar(cdp, `window.__api.criarTarefa("a", { titulo: "Passa" })`);
    await avaliar(cdp, "window.__montar()");
    await abrirBacklog();
    await ate(`document.querySelector('#quadro [data-act="abrir-tarefa"][data-id="t1"]')`);
    await avaliar(cdp, `window.__q.abrirTarefa("a", "t1")`);
    await ate(`document.querySelector("#ta-sel-status")`);
    // Escolher Em revisão manda a mudança na hora (sem sem_iniciar) e o recibo diz quem começa; o Desfazer é a rede.
    await escolherNoSeletor("status", "revisao");
    await ate(`document.querySelector("dialog#qd-handoff[open]")`);
    await avaliar(cdp, `document.querySelector("#qd-handoff [data-ho='mover']").click()`);
    await ate(`window.__chamadas.some((c) => c[0] === "mudar")`);
    expect(await mudancas()).toEqual([{ status: "revisao" }]);
    expect(await avaliar<boolean>(cdp, `!document.querySelector("#quadro .qd-t-soltar, #quadro .qd-soltar")`)).toBe(true);
    await ate(`/Caio começa/.test(document.querySelector("#qc-faixa")?.textContent ?? "")`);
  }, 30_000);

  it("revisão 5 do PR #623: com uma mudança no ar, a outra é descartada e o seletor mostra o valor de verdade", async () => {
    await cdp.enviar("Page.navigate", { url });
    await ate("window.__montar");
    await avaliar(cdp, `window.__api.criarTarefa("a", { titulo: "Trava" })`);
    await avaliar(cdp, "window.__montar()");
    await abrirBacklog();
    await ate(`document.querySelector('#quadro [data-act="abrir-tarefa"][data-id="t1"]')`);
    await avaliar(cdp, `window.__q.abrirTarefa("a", "t1")`);
    await ate(`document.querySelector("#ta-sel-status")`);
    await avaliar(cdp, "window.__segurarMudancas()");
    await escolherNoSeletor("status", "afazer");
    await ate(`window.__chamadas.some((c) => c[0] === "mudar")`);
    // A segunda escolha chega com a primeira no ar: não sai, e o botão não pode mentir (segue com Ada).
    await escolherNoSeletor("agente", "c");
    await ate(`!document.querySelector(".ta-sel-pop")`, 2000);
    expect(await noBotao("agente")).toBe("Responsável: Ada");
    expect(await mudancas()).toEqual([{ status: "afazer" }]);
    await avaliar(cdp, "window.__soltar()");
    await ate(`document.querySelector("#ta-sel-status")?.getAttribute("aria-label") === "Status: A fazer"`);
    expect(await noBotao("agente")).toBe("Responsável: Ada");
  }, 30_000);

  it("NOD-460: o Exibir guardado no servidor vale ao abrir, e mudar grava só o deste quadro (a falha avisa e a tela fica com o novo)", async () => {
    await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.enviar("Page.navigate", { url });
    await ate("window.__montar");
    await avaliar(cdp, `window.__exibirGuardado = { q1: { recolhidas: false, compacto: true }, q2: { recolhidas: true, compacto: false } }`);
    await avaliar(cdp, `window.__api.criarTarefa("a", { titulo: "Uma", status: "afazer" })`);
    await avaliar(cdp, "window.__montar()");
    // Compacto e sem as colunas recolhidas (o Backlog vazio nasce recolhido: some).
    await ate(`document.querySelector("#quadro .qd-compacto")`);
    expect(await avaliar<boolean>(cdp, `!document.querySelector('#quadro .qd-so-largo [data-act="abrir-coluna"][data-status="backlog"]')`)).toBe(true);
    // Quadro minimalista (PR #723): o Exibir mora no popover das Opções; Paper C (04/12): as Opções abrem pelo pé do funil.
    await avaliar(cdp, `document.querySelector('#quadro [data-act="fil-abrir"]').click()`);
    await ate(`document.querySelector('#qm-pop-fil [data-act="op-abrir"]')`);
    await avaliar(cdp, `document.querySelector('#qm-pop-fil [data-act="op-abrir"]').click()`);
    await ate(`document.querySelector('#qm-pop-op [data-act="exibir-alternar"][data-chave="compacto"]')`);
    await avaliar(cdp, `document.querySelector('#qm-pop-op [data-act="exibir-alternar"][data-chave="compacto"]').click()`);
    await ate(`!document.querySelector("#quadro .qd-compacto")`);
    await ate(`window.__chamadas.some((c) => c[0] === "exibir")`);
    // O PUT leva só o que mudou (o servidor junta por cima do guardado, raio-x.repo.ts).
    expect((await chamadas()).filter((c) => c[0] === "exibir")).toEqual([["exibir", "q1", { compacto: false }]]);
    // O servidor recusa: a faixa avisa, e a tela fica com o que a pessoa escolheu.
    await avaliar(cdp, "window.__exibirFalha = true");
    await avaliar(cdp, `document.querySelector('#qm-pop-op [data-act="exibir-alternar"][data-chave="recolhidas"]').click()`);
    await ate(`document.querySelector("#qc-faixa")?.textContent.includes("Não consegui guardar as opções do quadro")`);
    await ate(`document.querySelector('#quadro .qd-so-largo [data-act="abrir-coluna"][data-status="backlog"]')`);
    await avaliar(cdp, "window.__exibirFalha = false; window.__exibirGuardado = null");
  }, 30_000);

  // Quadro minimalista (PR #723): a criação é o modal de Nova tarefa, o Exibir virou as Opções e os chips dos agentes
  // viraram a pílula de quem está no quadro; as setas andam no menu do quadro. A intenção de cada passo é a mesma.
  it("revisão do PR #645: Enter duplo cria uma tarefa só, a busca espera a composição (IME), clicar num filtro com as Opções abertas filtra, e as setas andam no menu", async () => {
    await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.enviar("Page.navigate", { url });
    await ate("window.__montar");
    await avaliar(cdp, `window.__api.criarTarefa("a", { titulo: "Uma", status: "afazer" })`);
    await avaliar(cdp, "window.__chamadas.length = 0");
    await avaliar(cdp, "window.__montar()");
    const mais = `#quadro .qd-so-largo [data-act="col-nova-tarefa"][data-status="afazer"]`;
    await ate(`document.querySelector('${mais}')`);
    await avaliar(cdp, `document.querySelector('${mais}').click()`);
    await ate(`document.activeElement?.id === "qm-nt-tit"`);
    // Enter duplo com a criação no ar: uma chamada só.
    await avaliar(cdp, `window.__soltarCriar = null; window.__segurarCriar = new Promise((r) => { window.__soltarCriar = r; }); 0`);
    await avaliar(cdp, `(() => { const t = document.querySelector("#qm-nt-tit"); t.value = "Dupla"; t.dispatchEvent(new Event("input", { bubbles: true })); })()`);
    await avaliar(cdp, `document.querySelector('[data-form="nova-tarefa-modal"]').requestSubmit()`);
    await avaliar(cdp, `document.querySelector('[data-form="nova-tarefa-modal"]')?.requestSubmit()`);
    await avaliar(cdp, "window.__soltarCriar(); window.__segurarCriar = null");
    await ate(`[...document.querySelectorAll('#quadro .qd-so-largo [data-act="abrir-tarefa"]')].some((b) => b.textContent.includes("Dupla"))`);
    expect((await chamadas()).filter((c) => c[0] === "criar")).toHaveLength(1);
    expect((await chamadas()).find((c) => c[0] === "criar")?.[1]).toMatchObject({ titulo: "Dupla", status: "afazer" });
    // E não mostra um erro que não houve: o modal fecha sem o aviso.
    await esperar(100);
    expect(await avaliar<boolean>(cdp, `!document.querySelector(".qm-nt-erro") && !document.querySelector(".qm-modal")`)).toBe(true);

    // IME: o input no meio da composição não filtra; o compositionend filtra.
    const busca = `document.querySelector("#qd-busca")`;
    await avaliar(cdp, `(() => { const b = ${busca}; b.value = "zz"; b.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true })); })()`);
    await esperar(150);
    expect(await avaliar<boolean>(cdp, `!document.querySelector("#quadro .qd-vazio-1")`)).toBe(true);
    await avaliar(cdp, `${busca}.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "zz" }))`);
    await ate(`document.querySelector("#quadro .qd-vazio-1")?.textContent.includes("zz")`);
    await avaliar(cdp, `document.querySelector('#quadro .qd-vazio-1 [data-act="busca-limpar"]').click()`);
    await ate(`!document.querySelector("#quadro .qd-vazio-1")`);

    // Paper K6-a: o filtro por pessoa saiu da barra (ele mora no funil, campo Responsável).
    expect(await avaliar<boolean>(cdp, `!document.querySelector('#quadro .qm-pes')`)).toBe(true);

    // Setas, Home e End andam entre os itens do menu do quadro.
    await avaliar(cdp, `document.querySelector('#quadro [data-act="qmenu-abrir"]').click()`);
    await ate(`document.querySelector('#qm-pop-quadro [role^="menuitem"]')`);
    const itens = `[...document.querySelectorAll('#qm-pop-quadro [role^="menuitem"]')]`;
    await avaliar(cdp, `${itens}[0].focus()`);
    await tecla("ArrowDown", "ArrowDown", 40);
    expect(await avaliar<boolean>(cdp, `document.activeElement === ${itens}[1]`)).toBe(true);
    await tecla("Home", "Home", 36);
    expect(await avaliar<boolean>(cdp, `document.activeElement === ${itens}[0]`)).toBe(true);
    await tecla("End", "End", 35);
    expect(await avaliar<boolean>(cdp, `document.activeElement === ${itens}.at(-1)`)).toBe(true);
    await tecla("Escape", "Escape", 27);
    await ate(`!document.querySelector("#qm-pop-quadro")`);
  }, 30_000);

  it("revisão 5 do PR #623: o link abre a tarefa mesmo quando o quadro é liberado depois (as preferências chegam por último)", async () => {
    await cdp.enviar("Page.navigate", { url });
    await ate("window.__montarSemFlag");
    await avaliar(cdp, `window.__api.criarTarefa("a", { titulo: "Do link" })`);
    await avaliar(cdp, "window.__montarSemFlag()");
    // O main chama abrirTarefa logo depois de navegar para a conversa, ainda sem a flag do quadro.
    await avaliar(cdp, `window.__q.abrirTarefa("a", "t1")`);
    await esperar(100);
    expect(await avaliar<boolean>(cdp, `!document.querySelector("#quadro .qd-tarefa")`)).toBe(true);
    // As preferências chegam: o render sincroniza com o quadro liberado, e o pedido guardado abre a tarefa.
    await avaliar(cdp, `window.__q.sincronizar({ chave: "c1", nome: "Ada", agenteId: "a" })`);
    await ate(`document.querySelector("#quadro .qd-tarefa .qd-id")`);
    expect(await texto("#quadro .qd-tarefa .qd-id")).toBe("ADA-1");
    expect(await avaliar<string>(cdp, "window.__q.modo()")).toBe("quadro");
    expect(await avaliar<unknown[]>(cdp, "window.__urls")).toEqual(["ADA-1"]);
  }, 30_000);

  it("revisão 7 do PR #623: o link de uma tarefa que não está no quadro abre o quadro e anuncia \"Card não encontrado neste quadro.\"", async () => {
    await cdp.enviar("Page.navigate", { url });
    await ate("window.__montarSemFlag");
    await avaliar(cdp, `window.__api.criarTarefa("a", { titulo: "Fica" })`);
    await avaliar(cdp, "window.__montarSemFlag()");
    await avaliar(cdp, `window.__q.abrirTarefa("a", "nao-existe")`);
    await avaliar(cdp, `window.__q.sincronizar({ chave: "c1", nome: "Ada", agenteId: "a" })`);
    await ate(`/Card não encontrado neste quadro\\./.test(document.querySelector("#quadro > .qc-wrap > .qd-anuncio[role=status]")?.textContent ?? "")`);
    expect(await avaliar<string>(cdp, "window.__q.modo()")).toBe("quadro");
    expect(await avaliar<boolean>(cdp, `!document.querySelector("#quadro .qd-tarefa")`)).toBe(true);
    expect(await avaliar<unknown[]>(cdp, "window.__urls")).toEqual([]);
  }, 30_000);

  it("revisão 5 do PR #623: o link guardado é esquecido quando a pessoa vai para outra conversa antes da flag", async () => {
    await cdp.enviar("Page.navigate", { url });
    await ate("window.__montarSemFlag");
    await avaliar(cdp, `window.__api.criarTarefa("a", { titulo: "Do link" })`);
    await avaliar(cdp, "window.__montarSemFlag()");
    await avaliar(cdp, `window.__q.abrirTarefa("a", "t1")`);
    await avaliar(cdp, `window.__q.sincronizar({ chave: "c2", nome: "Caio", agenteId: "c" })`);
    await avaliar(cdp, `window.__q.sincronizar({ chave: "c1", nome: "Ada", agenteId: "a" })`);
    await esperar(200);
    expect(await avaliar<string>(cdp, "window.__q.modo()")).toBe("conversa");
    expect(await avaliar<unknown[]>(cdp, "window.__urls")).toEqual([]);
  }, 30_000);

  it("QA do PR #623 (D4): mover leva a pessoa até a tarefa, aberta no quadro destino com o código novo; o seletor não corta o nome", async () => {
    await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.enviar("Page.navigate", { url });
    await ate("window.__montarComIda");
    await avaliar(cdp, "window.__moverDeCara = true");
    await avaliar(cdp, `window.__api.criarTarefa("a", { titulo: "Revisar a copy" })`);
    await avaliar(cdp, "window.__montarComIda()");
    await abrirBacklog();
    await ate(`document.querySelector('#quadro [data-act="abrir-tarefa"][data-id="t1"]')`);
    await avaliar(cdp, `window.__q.abrirTarefa("a", "t1")`);
    // Item 4 (P3 do Paper, 04/12): o seletor da linha Quadro mostra o quadro e o bot inteiros (nada cortado).
    const destino = `document.querySelector('[data-act="mover-quadro"][data-destino="q2"]')`;
    await ate(`document.querySelector('[data-act="quadro-mover"]')`);
    await avaliar(cdp, `document.querySelector('[data-act="quadro-mover"]').click()`);
    await ate(destino);
    expect(await avaliar<string>(cdp, `${destino}.querySelector('.ta-mover-bot').textContent`)).toBe("Caio");
    expect(await avaliar<boolean>(cdp, `(() => { const q = ${destino}.querySelector('.ta-mover-q'); return q.scrollWidth <= q.clientWidth; })()`)).toBe(true);
    await avaliar(cdp, `${destino}.click()`);
    // Item 2: a tela vai para o quadro do Caio com a tarefa aberta, o código novo na URL e o aviso de onde ela está.
    await ate(`document.querySelector("#quadro .qd-tarefa .qd-id")?.textContent === "CA-1"`);
    expect(await avaliar<unknown[]>(cdp, "window.__idas")).toEqual([["c", "t1"]]);
    expect((await avaliar<unknown[]>(cdp, "window.__urls")).at(-1)).toBe("CA-1");
    expect(await avaliar<string>(cdp, "window.__q.modo()")).toBe("quadro");
    await ate(`/foi para o quadro de Caio como CA-1/.test(document.querySelector("#qc-faixa")?.textContent ?? "")`);
    await ate(`/foi para o quadro de Caio como CA-1/.test(document.querySelector("#quadro > .qc-wrap > .qd-anuncio")?.textContent ?? "")`);
  }, 30_000);

  it("revisão 8 do PR #623: se a tarefa saiu do destino antes de a tela chegar (corrida), o aviso do mover também é dito, com o \"não encontrada\"", async () => {
    await cdp.enviar("Page.navigate", { url });
    await ate("window.__montarComIda");
    await avaliar(cdp, "window.__moverDeCara = true; window.__sumirNoDestino = true");
    await avaliar(cdp, `window.__api.criarTarefa("a", { titulo: "Revisar a copy" })`);
    await avaliar(cdp, "window.__montarComIda()");
    await abrirBacklog();
    await ate(`document.querySelector('#quadro [data-act="abrir-tarefa"][data-id="t1"]')`);
    await avaliar(cdp, `window.__q.abrirTarefa("a", "t1")`);
    await ate(`document.querySelector('[data-act="quadro-mover"]')`);
    await avaliar(cdp, `document.querySelector('[data-act="quadro-mover"]').click()`);
    await ate(`document.querySelector('[data-act="mover-quadro"][data-destino="q2"]')`);
    await avaliar(cdp, `document.querySelector('[data-act="mover-quadro"][data-destino="q2"]').click()`);
    const anuncio = `document.querySelector("#quadro > .qc-wrap > .qd-anuncio[role=status]")?.textContent ?? ""`;
    await ate(`/foi para o quadro de Caio como CA-1.*Card não encontrado neste quadro\\./.test(${anuncio})`);
    await ate(`/foi para o quadro de Caio como CA-1/.test(document.querySelector("#qc-faixa")?.textContent ?? "")`);
    expect(await avaliar<unknown[]>(cdp, "window.__idas")).toEqual([["c", "t1"]]);
    expect(await avaliar<string>(cdp, "window.__q.modo()")).toBe("quadro");
    expect(await avaliar<boolean>(cdp, `!document.querySelector("#quadro .qd-tarefa")`)).toBe(true);
  }, 30_000);
});

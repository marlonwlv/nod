import { once } from "node:events";
import type { ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { acharChrome } from "../../src/adapters/tela/capturador-cdp.ts";
import { abrirChrome, avaliar, type Cdp } from "../../scripts/carga-tela/cdp.ts";

// UI real do quadro, API sintética: nenhuma ação chega a um card ou executor real.
const raiz = new URL("../../", import.meta.url);
const chrome = acharChrome();
if (!chrome && process.env.NOD_QA_EXIGE_CHROME === "1") throw new Error("Chrome obrigatório");
const entrada = `
import { criarQuadroNaTela } from './web/lib/quadro-na-tela.ts';
import { COLUNAS_PADRAO, colunasDto } from './src/domain/colunas.ts';
const agora = Date.now();
const nome = 'Bot de teste com nome muito longo para revisar entregas e execuções';
const tarefa = { id: 't1', quadroId: 'q1', titulo: 'XUM-38 · Painel lateral organizado', descricao: 'Ambiente sintético: 29 execuções, 15 entregas. Nenhum card real é alterado.', status: 'fazendo', agenteId: 'a', ordem: 1, linearId: null, linearUrl: null, prUrl: 'https://github.com/example/project/pull/38', pergunta: null, resposta: null, deFora: false, turnoId: null, criadoEm: agora, mudadoEm: agora, terminadaEm: null, execucao: null, agenteNome: nome, numero: 38, codigo: 'XUM-38', branch: 'frente/' + 'painel-lateral-com-conteudo-longo-'.repeat(6) };
const q = { id: 'q1', agenteId: 'a', prefixo: 'XUM', nome: 'Quadro de testes com nome longo para conferir a quebra das propriedades', meta: null, prazo: null, cumpridoEm: null, resumo: null, criadoEm: agora, atualizadoEm: agora, metaDesde: agora, agenteNome: nome, ultimoLote: null, feitas: 0, total: 1, colunas: colunasDto(COLUNAS_PADRAO), tarefas: [tarefa] };
const comentarios = Array.from({length:15}, (_,i) => ({ id: 'c'+i, tarefaId:'t1', autor:{tipo:'agente',agenteId:'a'}, autorNome: nome, texto: 'Resumo completo da execução ' + i + ': ' + 'conferindo conteúdo extenso '.repeat(8) + ' https://example.org/' + 'entrega-com-caminho-longo-'.repeat(5) + i, criadoEm: agora-i*60000, apagado:false, responderA:null, acionados:[], editadoEm:null }));
const runs = Array.from({length:29}, (_,i) => ({ turnoId:'r'+i, turnoAtual:'r'+i, agenteId:'a', agenteNome:nome, comentarioId:'c'+(i%15), execucao:null, estado:i>25 ? (i===28?'fila':'rodando') : ['concluido','falhou','cancelado'][i%3], esperando:i===27, espera:i===27?{tipo:'outro',texto:'Esperando a validação com um resumo suficientemente longo para ocupar várias linhas',em:null,prUrl:null,podeAcordar:false}:null, criadoEm:agora-(30-i)*3600000, comecouEm:agora-(30-i)*3600000, terminouEm:i>25?null:agora-(29-i)*3600000, custoUsd:24.98, tokens:14000, ultimaFrase:'Conferindo entregas', motivo:i%3===1?'Falha sintética com explicação completa '.repeat(8):null, origem:'comentario' }));
window.__chamadas = [];
const api = { quadro:async()=>({quadro:structuredClone(q)}), preferencias:async()=>({}), conversa:async()=>({mensagens:[]}), comentariosDaTarefa:async()=>({comentarios,runs,atividade:[],criadaPor:null}), historicoTarefa:async()=>({historico:[{id:'h1',autor:'pessoa',autorNome:'Pessoa de teste',criadoEm:agora,campo:'status',de:'backlog',para:'fazendo'}]}), trabalhosDaTarefa:async()=>({execucoes:[],recados:[],conversaId:null,semAgente:false}), cancelarTurno:async(...args)=>{window.__chamadas.push(['parar',...args]);return {ok:true};}, editarComentario:async(...args)=>{window.__chamadas.push(['repetir',...args]);return {quadro:q};} };
const tela = criarQuadroNaTela(document,{reduzido:()=>true,dados:{api:()=>api,agente:()=>({avatar:'<span class="qd-anel">T</span>',nome}),hora:()=> '10:00',recolherEm:60000,juntarEm:10,agentes:()=>[{id:'a',nome}],confirmar:()=>true}});
tela.sincronizar({chave:'c1',nome,agenteId:'a'});
tela.trocar('quadro');
window.__abrir = () => tela.abrirTarefa('a','t1');
`;

describe.skipIf(!chrome)("XUM-38: geometria da lateral da tarefa no Chrome", () => {
  let cdp: Cdp;
  let dir: string;
  let processo: ChildProcess;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "lateral-layout-"));
    const js = await build({ stdin: { contents: entrada, resolveDir: fileURLToPath(raiz), loader: "ts" }, bundle: true, format: "iife", write: false, logLevel: "silent" });
    let html = readFileSync(new URL("web/index.html", raiz), "utf8");
    html = html.replace(/<link rel="stylesheet" href="\/([\w-]+\.css)" \/>/g, (_, f: string) => `<style>${readFileSync(new URL(`web/${f}`, raiz), "utf8")}</style>`);
    html = html.replace(/<script type="module" src="\/main.ts"><\/script>/, () => `<script>${js.outputFiles[0]!.text}</script>`);
    writeFileSync(join(dir, "app.html"), html);
    if (process.env.LATERAL_EVIDENCIA) writeFileSync(join(process.env.LATERAL_EVIDENCIA, "app.html"), html);
    process.env.CARGA_CHROME = chrome!;
    ({ cdp, chrome: processo } = await abrirChrome(0, join(dir, "perfil")));
    await cdp.enviar("Page.navigate", { url: pathToFileURL(join(dir, "app.html")).href });
    await esperar("window.__abrir");
    await avaliar(cdp, "window.__abrir()");
    // 2026-12-04 (T1 do Paper): o Registro começa recolhido ("3 · rodando"); a geometria é a dele aberto.
    await esperar("document.querySelector('.qd-lado [data-act=\"lado-sec\"][data-sec=\"reg\"]')");
    await avaliar(cdp, "document.querySelector('.qd-lado [data-act=\"lado-sec\"][data-sec=\"reg\"]').click()");
    await esperar("document.querySelector('.qd-lado .ta-reg')");
  }, 30000);
  afterAll(async () => {
    if (processo && processo.exitCode === null) { const saiu = once(processo, "exit"); cdp.fechar(); await saiu; }
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 100 });
  });
  async function esperar(expr: string) {
    for (let i = 0; i < 100; i++) {
      if (await avaliar(cdp, `!!(${expr})`)) return;
      await new Promise((r) => setTimeout(r, 30)); // polling de estado, sem decidir ordem por tempo
    }
    throw new Error(`Não apareceu: ${expr}`);
  }
  async function medir(seletor = ".qd-lado") {
    return avaliar<string[]>(cdp, `(() => {
      const erros=[]; const lado=document.querySelector(${JSON.stringify(seletor)});
      for(const lista of lado.querySelectorAll('.ta-regs, .ta-ents')) {
        const itens=[...lista.children];
        itens.forEach((item,i)=>{
          const b=item.getBoundingClientRect();
          if(i && b.top < itens[i-1].getBoundingClientRect().bottom-1) erros.push('itens sobrepostos');
          for(const filho of item.querySelectorAll('.ta-reg-txt, .ta-reg-hora, .ta-reg-ac, a')) {
            const f=filho.getBoundingClientRect();
            if(f.bottom>b.bottom+1 || f.top<b.top-1) erros.push('conteúdo fora da altura do registro');
            if(f.right>lado.getBoundingClientRect().right+1 || f.left<lado.getBoundingClientRect().left-1) erros.push('conteúdo fora da largura');
          }
        });
      }
      for(const txt of lado.querySelectorAll('.ta-reg-txt')) {
        const vis=[...txt.children].filter(e=>e.getBoundingClientRect().height);
        vis.forEach((e,i)=>{if(i && e.getBoundingClientRect().top<vis[i-1].getBoundingClientRect().bottom-1)erros.push('texto interno sobreposto');});
      }
      const secs=[...lado.querySelectorAll('.qd-lado-sec')];
      secs.forEach((s,i)=>{if(i && s.getBoundingClientRect().top<secs[i-1].getBoundingClientRect().bottom-1)erros.push('seções sobrepostas');});
      if(lado.scrollWidth>lado.clientWidth+1)erros.push('overflow lateral');
      return erros;
    })()`);
  }
  for (const width of [1440, 1024, 720]) {
    it(`sem sobreposição com largura ${width}`, async () => {
      await cdp.enviar("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: false });
      await avaliar(cdp, "new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))");
      expect(await medir()).toEqual([]);
    });
  }
  it("detalhes completos por teclado cabem no registro e não cobrem o próximo", async () => {
    await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: 1024, height: 1000, deviceScaleFactor: 1, mobile: false });
    await avaliar(cdp, "document.querySelector('.qd-lado .ta-reg-detalhe summary').focus()");
    for (const type of ["rawKeyDown", "keyUp"]) await cdp.enviar("Input.dispatchKeyEvent", { type, key: " ", code: "Space", windowsVirtualKeyCode: 32 });
    expect(await avaliar(cdp, "document.querySelector('.qd-lado .ta-reg-detalhe').open")).toBe(true);
    expect(await avaliar(cdp, "document.querySelector('.qd-lado .ta-reg-detalhe p').textContent.length")).toBeGreaterThan(200);
    expect(await medir()).toEqual([]);
    await avaliar(cdp, "document.querySelector('.qd-lado .ta-reg-detalhe').open=false; document.activeElement.blur()");
  });
  it("zoom de 200% mantém os registros no fluxo", async () => {
    await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await avaliar(cdp, "document.documentElement.style.zoom='2'");
    try { expect(await medir()).toEqual([]); } finally { await avaliar(cdp, "document.documentElement.style.zoom='1'"); }
  });
  it("recolhe, expande, mostra todas as entregas e abre todos os 29 runs", async () => {
    const clicar = async (s: string) => {
      const p = await avaliar<{ x: number; y: number }>(cdp, `(() => { const e=document.querySelector(${JSON.stringify(s)}); e.scrollIntoView({block:'center'}); const b=e.getBoundingClientRect(); return {x:b.x+b.width/2,y:b.y+b.height/2}; })()`);
      for (const type of ["mousePressed", "mouseReleased"]) await cdp.enviar("Input.dispatchMouseEvent", { type, ...p, button: "left", clickCount: 1 });
    };
    await clicar('.qd-lado [data-act="lado-sec"][data-sec="reg"]');
    await esperar("!document.querySelector('.qd-lado .ta-reg')");
    await clicar('.qd-lado [data-act="lado-sec"][data-sec="reg"]');
    await esperar("document.querySelector('.qd-lado .ta-reg')");
    await avaliar(cdp, "document.querySelector('.qd-lado .ta-reg-detalhe').open=true");
    await clicar('.qd-lado [data-act="entregas-todas"]');
    await esperar("document.querySelectorAll('.qd-lado .ta-ents li').length === 15");
    expect(await avaliar(cdp, "document.querySelectorAll('.qd-lado .ta-ents li').length")).toBe(15);
    expect(await medir()).toEqual([]);
    expect(await avaliar(cdp, "document.querySelector('.qd-lado .ta-reg-detalhe').open")).toBe(true);
    await clicar('.qd-lado [data-act="entregas-todas"]');
    await esperar("document.querySelectorAll('.qd-lado .ta-ents li').length === 4");
    await clicar('.qd-lado [data-act="runs-abrir"]');
    expect(await avaliar(cdp, "document.querySelector('#ta-runs').open")).toBe(true);
    expect(await avaliar(cdp, "document.querySelectorAll('#ta-runs .ta-reg').length")).toBe(29);
    expect(await medir("#ta-runs")).toEqual([]);
    await clicar('[data-act="runs-fechar"]');
    await clicar('.qd-lado [data-act="run-parar"]');
    await clicar('.qd-lado [data-act="run-parar"]');
    await esperar("window.__chamadas.some(x=>x[0]==='parar')");
    await clicar('.qd-lado [data-act="run-repetir"]');
    await esperar("window.__chamadas.some(x=>x[0]==='repetir')");
  });
  it("celular 390px mantém a vista própria da tarefa sem overflow", async () => {
    await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await cdp.enviar("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await avaliar(cdp, "window.__abrir()");
    await esperar("document.querySelector('.qd-tarefa-cel')");
    expect(await avaliar(cdp, "document.querySelector('.qd-tarefa-cel').getBoundingClientRect().height")).toBeGreaterThan(100);
    expect(await avaliar(cdp, "document.querySelector('.qd-tarefa-cel').scrollWidth <= document.querySelector('.qd-tarefa-cel').clientWidth+1")).toBe(true);
  });
});

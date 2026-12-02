/** XUM-37: Chrome real, renderizadores/CSS de produção, dados sintéticos. Sem servidor/banco/modelo.
 * mise exec -- node scripts/qa-spinners.ts <pasta-de-saida> <numero-do-PR>
 * Gera frames e manifesto temporal para ffmpeg, além das medições de fase em JSON.
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { buildSync } from "esbuild";
import { abrirChrome, avaliar } from "./carga-tela/cdp.ts";

const pasta = resolve(process.argv[2] ?? "../evidencias");
const pr = process.argv[3] ?? "draft";
mkdirSync(pasta, { recursive: true });
const css = [...readFileSync("web/index.html", "utf8").matchAll(/href="\/([^"]+\.css)"/g)].map(m => `web/${m[1]}`).filter(existsSync).map(p => readFileSync(p, "utf8")).join("\n");
const codigo = buildSync({ stdin: { contents: `
import { estadoInicial } from "./web/estado/reducer.ts";
import { renderTelaTarefas } from "./web/telas/tela-tarefas.ts";
import { ANEL_RODANDO, ANEL_FILA } from "./web/telas/icones-da-tarefa.ts";
import { ligarSpinnersSincronizados } from "./web/lib/spinners-sincronizados.ts";
const agora = Date.now();
const bots = ["alfa", "beta"].map(id => ({id, nome: "Bot " + id, conversaId: "c-" + id, ownerId: "p", cor: "c-purple", forma: "shape-circle", titulo: "", descricao: "", confirmado: true}));
const trabalhos = Array.from({length: 6}, (_, i) => ({id: "t" + i, agenteId: bots[i % 2].id, conversaId: bots[i % 2].conversaId, titulo: ["Revisar a interface", "Ampliar os testes", "Preparar a documentação", "Conferir as alterações", "Aguardar a próxima execução", "Aguardar uma resposta"][i], origem: "pessoa", estado: "rodando", acordaEm: i < 4 ? null : agora + 60000, criadoEm: agora - 120000, iniciadoEm: agora - 60000, terminadoEm: null, turnoVivoId: i < 4 ? "turno" : null, ultimoPasso: i < 4 ? "Rodou um comando" : null}));
const estado = {...estadoInicial, agora, sessao: {tenantId: "t", pessoaId: "p"}, frota: {agentes: bots}, trabalhos: {trabalhos, pressao: null, memoriaTotalMb: null, donos: bots.map(b => ({estado: {agenteId:b.id, principal:"trabalhando", frentes:2, conversaTrabalhando:false, esperandoVoce:0, esperando:0, fila:1, motivoEspera:null, desde:agora-60000}, esperas:[], fila:[]}))}};
const main = document.querySelector("main");
const quadro = '<div style="display:flex;gap:50px;padding:30px"><span class="qd-av qd-av-rodando" style="width:24px;height:24px">A</span><span class="qd-av qd-av-rodando" style="width:24px;height:24px">B</span></div>';
globalThis.iniciar = (sincronizar) => {
  if (sincronizar) ligarSpinnersSincronizados();
  main.innerHTML = renderTelaTarefas(estado);
  const linhas = [...main.querySelectorAll(".tf-tarefa")];
  linhas.slice(1).forEach((el, i) => { const pai = el.parentElement; el.remove(); setTimeout(() => pai.appendChild(el), (i + 1) * 239); });
};
globalThis.agrupar = () => { main.innerHTML = renderTelaTarefas(estado, {tipo:"trabalhos", porBot:true}); };
globalThis.filtrar = () => { main.innerHTML = renderTelaTarefas(estado, {tipo:"trabalhos", bot:"alfa"}); };
globalThis.voltar = () => { main.innerHTML = renderTelaTarefas(estado); const linha=main.querySelector('.tf-tarefa'); const pai=linha.parentElement; linha.remove(); setTimeout(()=>pai.appendChild(linha),239); };
globalThis.quadro = () => {main.innerHTML = '<h1>Anéis do quadro e consumidores compartilhados</h1>' + quadro + '<p>Abas / cartão / menu</p><div id="compartilhados" style="display:flex;gap:50px">' + ANEL_RODANDO + ANEL_FILA + '</div>'; const segundo=main.querySelectorAll('.qd-av')[1]; const pai=segundo.parentElement; segundo.remove(); setTimeout(()=>{pai.appendChild(segundo); document.querySelector('#compartilhados').insertAdjacentHTML('beforeend', ANEL_RODANDO)},239);};
`, resolveDir: process.cwd(), loader: "ts" }, bundle: true, write: false, format: "iife" }).outputFiles[0]!.text;
const perfil = mkdtempSync(join(tmpdir(), "nod-qa-spinners-"));
const { cdp, chrome } = await abrirChrome(0, perfil);
const medicoes: unknown[] = [];
try {
  await cdp.enviar("Page.enable");
  await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  let indice = 0;
  const frames: { arquivo: string; tempo: number }[] = [];
  cdp.ouvir("Page.screencastFrame", p => {
    const arquivo = `frame-${String(indice++).padStart(5, "0")}.jpg`;
    writeFileSync(join(pasta, arquivo), Buffer.from(p.data as string, "base64"));
    frames.push({arquivo, tempo: (p.metadata as {timestamp:number}).timestamp});
    void cdp.enviar("Page.screencastFrameAck", {sessionId:p.sessionId});
  });
  await cdp.enviar("Page.startScreencast", { format:"jpeg", quality:90, maxWidth:1440, maxHeight:900, everyNthFrame:2 });
  const esperar = (ms: number) => new Promise(ok => setTimeout(ok, ms));
  for (const depois of [false, true]) {
    const pagina = `<!doctype html><meta charset="utf-8"><style>${css}\nbody{display:block;overflow:auto}main{max-width:1060px;margin:100px auto 0}.prova{position:fixed;top:0;left:0;right:0;padding:18px;background:var(--surface);border-bottom:1px solid var(--line);font-size:20px}#etapa{font-size:14px;margin-top:8px}</style><div class="prova">XUM-37 · Sincronizar spinners · PR #${pr} · ${depois ? "DEPOIS — relógio compartilhado" : "ANTES — início por montagem"}<div id="etapa">Renderizadores reais · dados sintéticos · linhas entram a cada 239 ms</div></div><main></main>`;
    await avaliar(cdp, `document.open();document.write(${JSON.stringify(pagina)});document.close()`);
    await avaliar(cdp, codigo);
    await avaliar(cdp, `iniciar(${depois})`);
    for (let i = 0; i < 3; i++) {
      await esperar(1500);
      medicoes.push({depois, etapa:"lista", amostra: await avaliar(cdp, `[...document.querySelectorAll('.pf-anel')].map(el=>({inicio:el.getAnimations()[0]?.startTime, fase:el.getAnimations()[0]?.effect.getComputedTiming().progress, transform:getComputedStyle(el).transform}))`)});
    }
    if (depois) {
      for (const [fn, texto] of [["agrupar", "Agrupar por bot"], ["filtrar", "Filtrar um bot"], ["voltar", "Voltar à lista e remontar uma linha"]]) {
        await avaliar(cdp, `document.getElementById('etapa').textContent=${JSON.stringify(texto)};${fn}()`);
        await esperar(1800);
      }
    }
    await avaliar(cdp, "document.getElementById('etapa').textContent='Anéis do quadro: segundo avatar entra 239 ms depois';quadro()");
    await esperar(3000);
  }
  await cdp.enviar("Page.stopScreencast");
  writeFileSync(join(pasta, "medicoes.json"), JSON.stringify(medicoes, null, 2));
  writeFileSync(join(pasta, "frames.txt"), frames.map((f,i) => `file '${f.arquivo}'\nduration ${Math.max(0.001, (frames[i+1]?.tempo ?? f.tempo + 0.1) - f.tempo)}`).join("\n"));
} finally {
  cdp.fechar(); chrome.kill();
  await new Promise(ok => setTimeout(ok, 200));
  rmSync(perfil, {recursive:true,force:true});
}

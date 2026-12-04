import { createServer } from 'vite';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { strict as assert } from 'node:assert';
import { abrirChrome, avaliar } from '../../carga-tela/cdp.ts';
const base = process.env.XUM35_BASE === '1';
const destino = resolve(process.env.XUM35_SAIDA ?? '../runtime/transicoes', base ? 'antes' : 'depois');
await mkdir(destino, { recursive: true });
const shaAtual = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
const sha = base ? '578516eb1' : shaAtual;
const css = [...(await readFile('web/index.html', 'utf8')).matchAll(/<link rel="stylesheet" href="([^"]+)" \/>/g)].map(m => `<link rel="stylesheet" href="/web${m[1]}">`).join('');
const arquivos = ['web/telas/conversa.ts', 'web/chat.css'];
const server = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0 }, plugins: [{ name: 'prova-base', enforce: 'pre', configureServer(server) { server.middlewares.use('/prova', (_req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(`<!doctype html><html><head><meta charset="utf-8">${css}</head><body><p id="cenario">XUM35 · PR461 · ${base ? 'ANTES' : 'DEPOIS'} · ${sha} · eventos simulados</p><div id="timeline" class="timeline" style="height:420px;overflow:auto;max-width:650px;margin:60px auto"><div id="timeline-historico"></div><div id="timeline-ao-vivo"></div></div><script type="module" src="/tests/unit/web/react/xum35-cenario.tsx"></script></body></html>`); }); }, load(id) {
  if (!base) return;
  if (id.endsWith('/web/lib/transicao-do-indicador.ts')) return 'export const prepararTransicaoDoIndicador = () => () => {};';
  const p = arquivos.find(p => id === resolve(p));
  if (p) return execFileSync('git', ['show', `578516eb1:${p}`], { encoding: 'utf8' });
} }] });

await server.listen();
const { cdp, chrome } = await abrirChrome(0, resolve(destino, 'chrome'));
let foto = 0;
const gravar = async (ms: number) => {
  // Cadência só da gravação: nenhuma decisão de entrega depende dela.
  const fim = Date.now() + ms;
  do {
    const png = await cdp.enviar<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    await writeFile(resolve(destino, `${String(foto++).padStart(4, '0')}.png`), Buffer.from(png.data, 'base64'));
    await new Promise(r => setTimeout(r, 40));
  } while (Date.now() < fim);
};
const resultados: unknown[] = [];
try {
  for (const caso of ['duas-falas', 'ferramenta-sem-fala', 'parada', 'rajada', 'rolagem', 'reduced-motion']) {
    await cdp.enviar('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: caso === 'reduced-motion' ? 'reduce' : 'no-preference' }] });
    await cdp.enviar('Page.navigate', { url: `${server.resolvedUrls!.local[0]}prova` });
    for (let i = 0; i < 200 && !await avaliar(cdp, '!!window.prova'); i++) await new Promise(r => setTimeout(r, 50));
    if (caso === 'rolagem') await avaliar(cdp, 'prova.historico()');
    await avaliar(cdp, `document.getElementById('cenario').textContent += ' · ${caso}'; prova.iniciar()`);
    await gravar(450);
    await avaliar(cdp, 'prova.observar(); prova.ferramenta()');
    await gravar(250);
    const troca = await avaliar<{ mesmoRotulo: boolean }>(cdp, 'prova.resultado()');
    if (!base) assert.equal(troca.mesmoRotulo, true, 'rótulo não remonta');
    await avaliar(cdp, 'prova.observar()');
    if (caso !== 'ferramenta-sem-fala') {
      const primeira = await avaliar<{ antes: number; depois: number; scrollAntes: number; scrollDepois: number; primeiroPreservado: boolean; opacidade: string }>(cdp, 'prova.fala(1)');
      if (!base) {
        assert.equal(primeira.opacidade, '1', 'balão visível já');
        assert.equal(primeira.primeiroPreservado, true, 'histórico preservado');
        assert.equal(primeira.scrollAntes, primeira.scrollDepois, 'scroll preservado');
        if (caso !== 'reduced-motion') assert.ok(Math.abs(primeira.antes - primeira.depois) < 1, 'posição contínua no primeiro quadro');
      }
      if (caso !== 'rajada') await gravar(240);
      await avaliar(cdp, 'prova.fala(2); prova.reconectar()'); await gravar(240);
    }
    const meio = await avaliar<{ mesmoIndicador: boolean; mensagens: string[]; amostras: { y: number }[] }>(cdp, 'prova.resultado()');
    if (!base) assert.equal(meio.mesmoIndicador, true, 'indicador não remonta na fala/reconexão');
    await avaliar(cdp, `prova.fim('${caso === 'parada' ? 'turno.interrompido' : 'turno.encerrado'}')`);
    const fim = await avaliar<{ indicadores: number; mensagens: string[] }>(cdp, 'prova.resultado()');
    if (!base) assert.equal(fim.indicadores, 0, 'encerramento não promete texto novo');
    await gravar(300);
    await avaliar(cdp, 'prova.tardio()');
    const tarde = await avaliar<{ indicadores: number; mensagens: string[] }>(cdp, 'prova.resultado()');
    if (!base) assert.equal(tarde.indicadores, 0);
    assert.equal(tarde.mensagens.length, caso === 'ferramenta-sem-fala' ? 0 : caso === 'rolagem' ? 22 : 2);
    resultados.push({ caso, troca, meio, fim, tarde });
  }
  await writeFile(resolve(destino, 'resultado.json'), JSON.stringify({ base, sha, resultados }, null, 2));
  process.stdout.write(`OK: ${base ? 'antes' : 'depois'}, seis cenários\n`);
} finally { cdp.fechar(); chrome.kill(); await server.close(); }

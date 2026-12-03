import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { loadavg, freemem } from 'node:os';
import { abrirChrome, avaliar, type Cdp } from '../carga-tela/cdp.ts';
import { entrar, CONFIG, urlWeb } from '../carga-tela/comum.ts';
const ds = JSON.parse(readFileSync(`${CONFIG.saida}/datasets.json`, 'utf8')) as {
    n: number;
    agenteId: string;
}[];
const s = await entrar('Pessoa de carga');
const samples = Number(process.env.AMOSTRAS ?? 10);
const result = [];
const wait = async (c: Cdp, expr: string) => { for (let i = 0; i < 600; i++) {
    if (await avaliar(c, expr))
        return;
    await new Promise(r => setTimeout(r, 100));
} throw Error(`não pronto: ${expr}`); };
for (const d of ds.filter(d => !process.env.CARGA_TAMANHO || d.n === Number(process.env.CARGA_TAMANHO))) {
    const { cdp } = await abrirChrome(0, `${CONFIG.saida}/chrome-${process.argv[2]}-${d.n}-${process.pid}`);
    const rows: Record<string,unknown>[] = [];
    const video = process.env.CARGA_VIDEO;
    const frames: {file:string;timestamp:number}[] = [];
    try {
        for (const domain of ['Page', 'Runtime', 'Network', 'Performance'])
            await cdp.enviar(`${domain}.enable`);
        await cdp.enviar('Emulation.setFocusEmulationEnabled', { enabled: true });
        await cdp.enviar('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
        const [name, ...value] = s.cookie.split('=');
        await cdp.enviar('Network.setCookie', { name, value: value.join('='), domain: '127.0.0.1', path: '/', httpOnly: true });
        await cdp.enviar('Page.addScriptToEvaluateOnNewDocument', { source: `window.__lt=[];new PerformanceObserver(l=>window.__lt.push(...l.getEntries().map(e=>({start:e.startTime,duration:e.duration})))).observe({type:'longtask',buffered:true});` });
        let frame = 0;
        if (video) {
            mkdirSync(video, { recursive: true });
            cdp.ouvir('Page.screencastFrame', p => {
                const file = `frame-${String(frame++).padStart(6, '0')}.jpg`;
                writeFileSync(`${video}/${file}`, Buffer.from(String(p.data), 'base64'));
                frames.push({ file, timestamp: (p.metadata as {
                        timestamp: number;
                    }).timestamp });
                void cdp.enviar('Page.screencastFrameAck', { sessionId: p.sessionId });
            });
        }
        for (let i = 0; i < samples; i++) {
            await cdp.enviar('Page.navigate', { url: urlWeb() });
            const bot = `[data-act="abrir-conversa"][data-agente="${d.agenteId}"]`;
            await wait(cdp, `!!document.querySelector('${bot}')`);
            await avaliar(cdp, `document.querySelector('${bot}').click()`);
            await wait(cdp, `document.querySelector('#cabecalho')?.innerText.includes('Carga quadro ${d.n}') && !!document.querySelector('#cabecalho [data-act="pagina"][data-pg-id="tarefas"]')`);
            await avaliar(cdp, `document.querySelector('#cabecalho [data-act="pagina"][data-pg-id="conversa"]').click()`);
            await new Promise(r => setTimeout(r, 500));
            if (video) {
                await avaliar(cdp, `(()=>{const b=document.createElement('div');b.textContent='XUM-39 · Quadro rápido com muitas tarefas · ${process.argv[2]} · ${d.n} tarefas';b.style='position:fixed;top:0;left:0;z-index:999999;background:#111;color:white;padding:12px;font:16px sans-serif';document.body.append(b);})()`);
                await cdp.enviar('Page.startScreencast', { format: 'jpeg', quality: 75, maxWidth: 1440, maxHeight: 900, everyNthFrame: 1 });
            }
            for (const kind of ['primeira', 'retorno']) {
                if (kind === 'retorno') {
                    await avaliar(cdp, `document.querySelector('#cabecalho [data-act="pagina"][data-pg-id="conversa"]').click()`);
                    await new Promise(r => setTimeout(r, 500));
                }
                const entry = await avaliar<Record<string, unknown>>(cdp, `(async()=>{
    performance.clearResourceTimings();const start=performance.now();
    document.querySelector('#cabecalho [data-act="pagina"][data-pg-id="tarefas"]').click();
    const count=()=>document.querySelectorAll('#quadro li.qd-card[data-tarefa]').length;
    await new Promise((resolve,reject)=>{const tick=()=>{if(count()===${d.n - Math.floor(d.n / 4)})resolve();else if(performance.now()-start>90000)reject(Error('cards incompletos: '+count()));else setTimeout(tick,16);};tick();});
    await new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
    const painted=performance.now();
    const probe=document.querySelector('#quadro li.qd-card [data-act], #quadro li.qd-card button');
    const interaction=performance.now();probe?.focus();await new Promise(r=>requestAnimationFrame(r));
    const usable=performance.now();await new Promise(r=>setTimeout(r,100));
    const gets=performance.getEntriesByType('resource').filter(e=>e.name.includes('${d.agenteId}') && e.startTime>=start && /\\/quadro(\\?[^/]*)?$/.test(e.name));
    return {paintMs:painted-start,usableMs:usable-start,inputFrameMs:usable-interaction,cards:count(),longtasks:window.__lt.filter(e=>e.start>=start&&e.start<usable),gets:gets.map(e=>({ms:e.duration,ttfb:e.responseStart-e.requestStart,bytes:e.decodedBodySize})),heap:performance.memory?.usedJSHeapSize};
   })()`);
                rows.push({ kind, ...entry });
                writeFileSync(`${CONFIG.saida}/${process.argv[2]}-${d.n}-amostras.json`,JSON.stringify(rows,null,2));
            }
        }
        if (video) {
            await new Promise(r => setTimeout(r, 1000));
            await cdp.enviar('Page.stopScreencast');
            writeFileSync(`${video}/frames.json`, JSON.stringify(frames));
        }
        const entry = { n: d.n, load: loadavg(), free: freemem(), rows };
        result.push(entry);
        writeFileSync(`${CONFIG.saida}/${process.argv[2]}-tela.json`, JSON.stringify(result, null, 2));
        process.stdout.write(JSON.stringify({ n: d.n, rows: rows.length, load: entry.load }) + '\n');
    }
    catch (e) {
        if(video) {
            await cdp.enviar('Page.stopScreencast');
            writeFileSync(`${video}/frames.json`,JSON.stringify(frames));
        }
        writeFileSync(`${CONFIG.saida}/${process.argv[2]}-${d.n}-falha.json`,JSON.stringify({n:d.n,concluidas:rows,erro:String(e),load:loadavg()}));
        const shot = await cdp.enviar<{data:string}>('Page.captureScreenshot', {format:'png'});
        writeFileSync(`${CONFIG.saida}/${process.argv[2]}-${d.n}-erro.png`,Buffer.from(shot.data,'base64'));
        writeFileSync(`${CONFIG.saida}/${process.argv[2]}-${d.n}-erro.json`,JSON.stringify(await avaliar(cdp,`({text:document.body.innerText,resources:performance.getEntriesByType('resource').map(r=>({name:r.name,duration:r.duration}))})`)));
        throw e;
    }
    finally {
        cdp.fechar();
    }
}

import { readFileSync, writeFileSync } from 'node:fs';
import { loadavg, freemem } from 'node:os';
import postgres from 'postgres';
import { entrar, CONFIG, urlWeb } from '../carga-tela/comum.ts';
const porta = Number(process.env.CARGA_BANCO_PORTA);
if (!Number.isInteger(porta) || porta < 1024 || porta > 65535 || porta === 5434) throw new Error("use porta de banco efêmero explícita");
const datasets = JSON.parse(readFileSync(`${CONFIG.saida}/datasets.json`, 'utf8')) as {
    n: number;
    agenteId: string;
}[];
const sql = postgres(`postgres://postgres@127.0.0.1:${Number(process.env.CARGA_BANCO_PORTA)}/nod`, { onnotice: () => { } });
const s = await entrar('Pessoa de carga');
const samples = Number(process.env.AMOSTRAS ?? 10);
const result = [];
const processo = () => {
    const pid = process.env.CARGA_PID;
    if (!pid)
        return null;
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8').split(' ');
    const status = readFileSync(`/proc/${pid}/status`, 'utf8');
    return { cpuTicks: Number(stat[13]) + Number(stat[14]), rssKb: Number(status.match(/VmRSS:\s+(\d+)/)?.[1]), peakRssKb: Number(status.match(/VmHWM:\s+(\d+)/)?.[1]) };
};
for (const d of datasets.filter(d => !process.env.CARGA_TAMANHO || d.n === Number(process.env.CARGA_TAMANHO))) {
    for (const concurrent of [1, 4]) {
        await sql `select pg_stat_statements_reset()`;
        const rows = [];
        const initial = { load: loadavg(), free: freemem(), processo: processo() };
        const start = performance.now();
        for (let i = 0; i < samples; i++) {
            rows.push(...await Promise.all(Array.from({ length: concurrent }, async () => {
                const t = performance.now();
                const r = await fetch(`${urlWeb()}/api/t/${s.tenantId}/agentes/${d.agenteId}/quadro`, { headers: { cookie: s.cookie } });
                const text = await r.text();
                const end = performance.now();
                if (!r.ok)
                    return { ms: end - t, status: r.status, bytes: Buffer.byteLength(text), cards: -1 };
                const q = JSON.parse(text).quadro;
                if (q.tarefas.length !== d.n)
                    throw new Error('tarefas faltando');
                return { ms: end - t, status: r.status, bytes: Buffer.byteLength(text), cards: q.tarefas.length, movimentos: q.tarefas.reduce((n: number, t: {
                        movimentos: unknown[];
                    }) => n + t.movimentos.length, 0) };
            })));
        }
        const queries = await sql `select query,calls,total_exec_time,rows from pg_stat_statements where dbid=(select oid from pg_database where datname='nod') order by total_exec_time desc`;
        const entry = { initial, processo: processo(), n: d.n, concurrent, elapsed: performance.now() - start, load: loadavg(), free: freemem(), rows, queries };
        result.push(entry);
        writeFileSync(`${CONFIG.saida}/${process.argv[2] ?? 'http'}.json`, JSON.stringify(result, null, 2));
        process.stdout.write(JSON.stringify({ n: d.n, concurrent, ms: rows.map(r => Math.round(r.ms)), top: queries.slice(0, 3).map(q => ({ query: String(q.query).slice(0, 90), calls: q.calls, ms: q.total_exec_time })) }) + '\n');
    }
}
await sql.end();

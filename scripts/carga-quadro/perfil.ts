import { readFileSync, writeFileSync } from 'node:fs';
import postgres from 'postgres';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
const porta = Number(process.env.CARGA_BANCO_PORTA);
if (!Number.isInteger(porta) || porta < 1024 || porta > 65535 || porta === 5434) throw new Error("use porta de banco efêmero explícita");
const repo = resolve(process.env.CARGA_REPO ?? '.');
const { abrirTxEscopada } = await import(`${repo}/src/db/tx.ts`) as typeof import('../../src/db/tx.ts');
const { criarRepos } = await import(`${repo}/src/repositories/index.ts`) as typeof import('../../src/repositories/index.ts');
const { montarQuadro } = await import(`${repo}/src/use-cases/quadro.ts`) as typeof import('../../src/use-cases/quadro.ts');
import { entrar, CONFIG } from '../carga-tela/comum.ts';
const s = await entrar('Pessoa de carga');
const ds = JSON.parse(readFileSync(`${CONFIG.saida}/datasets.json`, 'utf8')) as {
    n: number;
    quadroId: string;
}[];
const queries: {
    query: string;
    params: unknown[];
}[] = [];
const db = postgres(`postgres://nod_app:nod@127.0.0.1:${process.env.CARGA_BANCO_PORTA}/nod`, { prepare: false, onnotice: () => { }, debug: (_c, q, p) => { queries.push({ query: q, params: p }); } });
const out: {
    n: number;
    ms: number;
    cpu: NodeJS.CpuUsage;
    rss: number;
    queries: number;
    bytes: number;
    sha256: string;
}[] = [];
for (const d of ds) {
    await abrirTxEscopada(db, s)(async (tx) => {
        const repos = criarRepos(tx, s);
        const q = await repos.quadros.buscar(d.quadroId);
        if (!q)
            throw Error('quadro');
        queries.length = 0;
        const start = performance.now();
        const cpu = process.cpuUsage();
        const dto = await montarQuadro({ repos, escopo: s, agora: () => Date.parse('2026-12-03T00:00:00Z') }, q);
        const captured = queries.slice();
        out.push({ n: d.n, ms: performance.now() - start, cpu: process.cpuUsage(cpu), rss: process.memoryUsage().rss, queries: captured.length, bytes: Buffer.byteLength(JSON.stringify(dto)), sha256: createHash('sha256').update(JSON.stringify(dto)).digest('hex') });
        if (d.n === 2000) {
            const expensive = captured.filter(x => x.query.includes('as frase'));
            for (const [i, x] of expensive.entries()) {
                const plan = await tx.unsafe('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + x.query, x.params as never[]);
                writeFileSync(`${CONFIG.saida}/${process.argv[2]}-plan-${i}.json`, JSON.stringify(plan, null, 2));
            }
        }
    });
}
writeFileSync(`${CONFIG.saida}/${process.argv[2]}-perfil.json`, JSON.stringify(out, null, 2));
process.stdout.write(JSON.stringify(out) + '\n');
await db.end();

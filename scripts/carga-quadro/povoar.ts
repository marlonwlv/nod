// Banco sintético exclusivo. A porta diária e destinos remotos são recusados.
import postgres from 'postgres';
import { writeFileSync } from 'node:fs';
import { api, CONFIG, urlWeb, type Sessao } from '../carga-tela/comum.ts';
import { validarDestino, pessoaSintetica } from './seguranca.ts';
const porta = Number(process.env.CARGA_BANCO_PORTA);
if (!porta || porta === 5434)
    throw new Error('use porta efêmera explícita');
const sql = postgres(`postgres://postgres@127.0.0.1:${porta}/nod`, { onnotice: () => { } });
// Recusa portas diárias antes de abrir uma sessão; nunca usa fallback de identidade.
validarDestino(porta, CONFIG.apiPorta, { regime: 'efemero', porta });
const modo = await (await fetch(`${urlWeb()}/api/sessao/modo`)).json() as { pessoas: {id: string; nome: string}[] };
const pessoaId = pessoaSintetica(modo.pessoas);
const identidades = await sql<{id: string}[]>`select id from pessoas where id=${pessoaId} and nome='Pessoa de carga'`;
if (identidades.length !== 1) throw new Error('API e banco não compartilham a identidade sintética');
const login = await fetch(`${urlWeb()}/api/sessao/entrar`, {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({pessoaId})});
if (!login.ok) throw new Error(`login: ${login.status}`);
const s: Sessao = { ...await login.json() as Omit<Sessao, 'cookie'>, cookie: (login.headers.get('set-cookie') ?? '').split(';')[0]! };
const ambiente = await api<{regime:string;porta:number|null}>(s, 'GET', 'ambiente');
validarDestino(porta, CONFIG.apiPorta, ambiente);
await api(s, 'PUT', 'preferencias', { experimentos: { quadro: true } });
const datasets = [];
for (const n of [50, 500, 2000]) {
    const b = await api<{
        agente: {
            id: string;
            conversaId: string;
        };
    }>(s, 'POST', 'agentes', { dono: 'pessoa', nome: `Carga quadro ${n}` });
    const frota = await api<{
        agentes: {
            id: string;
            conversaId: string;
        }[];
    }>(s, 'GET', 'frota');
    const agente = frota.agentes.find(a => a.id === b.agente.id)!;
    const r = await api<{
        quadro: {
            id: string;
        };
    }>(s, 'POST', `agentes/${agente.id}/quadro`, { nome: `Carga ${n}` });
    const q = r.quadro.id;
    await sql.begin(async (tx) => {
        await tx `insert into quadro_tarefas (tenant_id,owner_id,quadro_id,titulo,descricao,status,ordem,numero,agente_id)
      select ${s.tenantId},${s.pessoaId},${q},'Tarefa sintética '||i,repeat('Descrição sintética. ',40),
      (array['backlog','revisao','bloqueado','feito'])[1+(i%4)],i,i,${agente.id} from generate_series(1,${n}) i`;
        await tx `insert into quadro_comentarios (tenant_id,owner_id,quadro_id,tarefa_id,autor,texto)
      select t.tenant_id,t.owner_id,t.quadro_id,t.id,'pessoa',repeat('Comentário sintético. ',30)
      from quadro_tarefas t cross join generate_series(1,10) g where t.quadro_id=${q}`;
        await tx `insert into quadro_movimentos (tenant_id,owner_id,quadro_id,tarefa_id,tipo,de,para,autor)
      select t.tenant_id,t.owner_id,t.quadro_id,t.id,'mover','backlog','revisao','pessoa'
      from quadro_tarefas t cross join generate_series(1,6) g where t.quadro_id=${q}`;
        const ts = await tx<{
            id: string;
        }[]> `select id from quadro_tarefas where quadro_id=${q} order by ordem`;
        // Três trabalhos concluídos por tarefa; a última cadeia tem uma retomada concluída.
        for (const t of ts) {
            const roots = await tx<{
                id: string;
            }[]> `insert into turnos (tenant_id,owner_id,conversa_id,agente_id,origem,estado,entrada_texto,entrada_confianca,prazo_em,modelo)
        select ${s.tenantId},${s.pessoaId},${agente.conversaId},${agente.id},'conversa','concluido','Carga sintética','confiavel',now(),'catcher' from generate_series(1,3) returning id`;
            for (const [i, root] of roots.entries()) {
                await tx `insert into quadro_execucoes (tenant_id,owner_id,tarefa_id,numero,origem,turno_id,desfecho,tratada_em)
          values (${s.tenantId},${s.pessoaId},${t.id},${i + 1},'inicio',${root.id},'concluido',now())`;
            }
            const root = roots[2]!.id;
            await tx `insert into turnos (tenant_id,owner_id,conversa_id,agente_id,origem,estado,entrada_texto,entrada_confianca,prazo_em,modelo,retoma_turno_id)
        values (${s.tenantId},${s.pessoaId},${agente.conversaId},${agente.id},'retomada','concluido','Carga sintética','confiavel',now(),'catcher',${root})`;
            await tx `update quadro_tarefas set turno_id=${root} where id=${t.id}`;
            await tx `insert into mensagens (tenant_id,owner_id,conversa_id,turno_id,autor_tipo,autor_id,conta_de_execucao,executor,locality,locality_reason,decidido_por,regra_versao,kind,texto,confianca)
        select ${s.tenantId},${s.pessoaId},${agente.conversaId},${root},'agente',${agente.id},${s.pessoaId},'catcher','local','tudo_local_nesta_rodada','regra:localidade',1,'texto',repeat('Resultado sintético. ',50),'nao_confiavel' from generate_series(1,5)`;
        }
    });
    datasets.push({ n, agenteId: agente.id, conversaId: agente.conversaId, quadroId: q });
    process.stdout.write(`povoado ${n}\n`);
}
await sql `analyze`;
writeFileSync(`${CONFIG.saida}/datasets.json`, JSON.stringify(datasets, null, 2));
await sql.end();

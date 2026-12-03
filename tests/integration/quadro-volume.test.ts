import { expect, it } from "vitest";
import { montarQuadro } from "../../src/use-cases/quadro.ts";
import { depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { PESSOA_MARLON, TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";
const escopo = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_MARLON };
describeIntegracao("quadro volumoso", () => {
    it("preserva movimentos e ordem sem procurar cada movimento de novo para cada tarefa", async () => {
        await withRollback(escopo, async (trx) => {
            const b = await agenteComConversa(trx, escopo, { nome: "Autor sintético" });
            const { deps, repos } = depsSobre(trx, escopo);
            const [q] = await trx<{
                id: string;
            }[]> `insert into quadros (tenant_id,owner_id,agente_id,meta) values (${escopo.tenantId},${escopo.pessoaId},${b.agenteId},'Volume') returning id`;
            await trx `insert into quadro_tarefas (tenant_id,owner_id,quadro_id,titulo,status,ordem)
   select ${escopo.tenantId},${escopo.pessoaId},${q!.id},'Tarefa '||i,'backlog',i from generate_series(1,40) i`;
            await trx `insert into quadro_movimentos (tenant_id,owner_id,quadro_id,tarefa_id,tipo,de,para,autor,autor_agente_id,agente_antes,agente_depois,criado_em)
   select t.tenant_id,t.owner_id,t.quadro_id,t.id,'mover','afazer','backlog','agente',${b.agenteId},${b.agenteId},${b.agenteId},now() from quadro_tarefas t cross join generate_series(1,6) g where t.quadro_id=${q!.id}`;
            const quadro = (await repos.quadros.buscar(q!.id))!;
            const esperado = await montarQuadro(deps, quadro);
            let lidos = 0;
            let quantidade = 0;
            const original = repos.quadros.ultimosMovimentos;
            const contado = { ...deps, repos: { ...repos, quadros: { ...repos.quadros, ultimosMovimentos: async (...args: Parameters<typeof original>) => {
                            const ms = await original(...args);
                            quantidade = ms.length;
                            return ms.map(m => ({ ...m, get tarefaId() { lidos++; return m.tarefaId; } }));
                        } } } };
            const atual = await montarQuadro(contado, quadro);
            expect(atual).toEqual(esperado);
            expect(atual.tarefas).toHaveLength(40);
            expect(atual.tarefas.every(t => t.movimentos?.length === 6)).toBe(true);
            for (const tarefa of atual.tarefas) {
              // Timestamp fixo no fixture: o desempate documentado é id descendente.
              const movimentos = tarefa.movimentos!;
              expect(movimentos.map(m => m.id)).toEqual([...movimentos.map(m => m.id)].sort().reverse());
              for (const m of movimentos) {
                expect(m.tarefaId).toBe(tarefa.id);
                expect([m.autorNome, m.agenteAntesNome, m.agenteDepoisNome]).toEqual(Array(3).fill("Autor sintético"));
              }
            }
            // Orçamento de operações, sem limite de tempo: no máximo oito leituras do id por movimento,
            // independentemente de quantas tarefas há. O filtro por tarefa fazia pelo menos 40.
            expect(lidos).toBeLessThanOrEqual(quantidade * 8);
        });
    });
  it("mantém cada cadeia isolada no lote, inclusive raiz ausente e repetida", async () => {
    await withRollback(escopo, async (trx) => {
      const b = await agenteComConversa(trx, escopo);
      const { repos } = depsSobre(trx, escopo);
      const roots = await trx<{id:string}[]>`
        insert into turnos (tenant_id,owner_id,conversa_id,agente_id,origem,estado,entrada_texto,entrada_confianca,prazo_em,modelo)
        select ${escopo.tenantId},${escopo.pessoaId},${b.conversaId},${b.agenteId},'conversa','concluido','Raiz','confiavel',now(),'catcher'
        from generate_series(1,12) returning id`;
      for (const [i, root] of roots.entries()) {
        const [child] = await trx<{id:string}[]>`
          insert into turnos (tenant_id,owner_id,conversa_id,agente_id,origem,estado,entrada_texto,entrada_confianca,prazo_em,modelo,retoma_turno_id)
          values (${escopo.tenantId},${escopo.pessoaId},${b.conversaId},${b.agenteId},'retomada','concluido','Filho','confiavel',now(),'catcher',${root.id}) returning id`;
        await trx`
          insert into mensagens (tenant_id,owner_id,conversa_id,turno_id,autor_tipo,autor_id,conta_de_execucao,executor,locality,locality_reason,decidido_por,regra_versao,kind,texto,confianca)
          values (${escopo.tenantId},${escopo.pessoaId},${b.conversaId},${child!.id},'agente',${b.agenteId},${escopo.pessoaId},'catcher','local','tudo_local_nesta_rodada','regra:localidade',1,'texto',${`Resultado ${i}`},'nao_confiavel')`;
      }
      const ids = roots.map(r => r.id);
      const lote = await repos.quadroExecucoes.desfechos([...ids, ids[0]!, '00000000-0000-0000-0000-000000000000']);
      expect(lote.size).toBe(roots.length);
      for (const [i, root] of roots.entries()) {
        expect(lote.get(root.id)?.ultimaFrase).toBe(`Resultado ${i}`);
        expect(lote.get(root.id)?.turnoAtual).not.toBe(root.id);
        expect(lote.get(root.id)).toEqual((await repos.quadroExecucoes.desfechos([root.id])).get(root.id));
      }
      expect(await repos.quadroExecucoes.desfechos([])).toEqual(new Map());
    });
  });

});

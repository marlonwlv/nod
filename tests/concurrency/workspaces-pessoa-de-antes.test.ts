import { expect, it } from "vitest";
import type { Escopo } from "../../src/shared/types.ts";
import type { Quem } from "../../src/use-cases/conta.ts";
import { emailNovo, ip } from "../helpers/conta-mundo.ts";
import { dbDono } from "../helpers/db-dono.ts";
import { MARLON } from "../helpers/deps-l6.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";
import { mundoWs, pessoaComConta } from "../helpers/workspaces-mundo.ts";

/**
 * ADA-252 × ADR-030: a pessoa de antes das contas (e-mail do login em `pessoas`, sem conta) é convidada para um workspace.
 * nod_app só lê `pessoas`: o dono a cria e COMMITA num tenant próprio e a apaga no fim; o serviço roda sob withRollback.
 */
describeIntegracao("workspace do time: a pessoa do login de antes recebe o convite", () => {
  it("o convite chega no chat dela e no seletor; ao entrar, a conta nasce e ela fica membro", async () => {
    const email = emailNovo();
    const t: Escopo = { tenantId: crypto.randomUUID(), pessoaId: crypto.randomUUID() };
    await dbDono`insert into tenants (id, nome) values (${t.tenantId}, 'Time de antes')`;
    await dbDono`insert into pessoas (tenant_id, id, nome, iniciais, email) values (${t.tenantId}, ${t.pessoaId}, 'Rafa', 'RA', ${email})`;
    try {
      await withRollback(MARLON, async (trx) => {
        const m = mundoWs(trx);
        const marlon = await pessoaComConta(m, "Marlon");
        const leapy = await m.w.criar(marlon, { nome: "Leapy", endereco: `leapy-${crypto.randomUUID().slice(0, 6)}` });
        const r = await m.w.convidar(leapy.sessao.escopo, { emails: email });
        expect(r.envios[0]?.resultado).toBe("enviado");
        expect(m.avisos.find((a) => a.payload.tipo === "convite")?.escopo).toEqual(t);
        const rafa: Quem = { escopo: t, sid: crypto.randomUUID(), ip: ip(), aparelho: "x" };
        const sel = await m.w.seletor(rafa, []);
        const c = sel.contas[0]!.convites[0]!;
        expect(c).toMatchObject({ workspace: "Leapy", origem: "convite" });
        const sid = await trx<{ id: string }[]>`insert into sessoes (tenant_id, pessoa_id, origem) values (${t.tenantId}, ${t.pessoaId}, 'web') returning id`;
        const entrou = await m.w.aceitar({ ...rafa, sid: sid[0]!.id }, { conviteId: c.id });
        expect(entrou.tenantId).toBe(leapy.tenantId);
        expect((await m.w.estado(entrou.sessao.escopo)).membros.map((x) => x.email)).toContain(email);
      });
    } finally {
      await dbDono`delete from pessoas where tenant_id = ${t.tenantId}`;
      await dbDono`delete from tenants where id = ${t.tenantId}`;
    }
  });

  it("revisão: a pessoa de antes sai do time e o dono de antes exclui o workspace (a conta nasce antes de desligar)", async () => {
    const tenantId = crypto.randomUUID();
    const rafa: Escopo = { tenantId, pessoaId: crypto.randomUUID() };
    const bia: Escopo = { tenantId, pessoaId: crypto.randomUUID() };
    await dbDono`insert into tenants (id, nome) values (${tenantId}, 'Time de antes')`;
    // A primeira pessoa do tenant nasce dona (pessoas_viram_membros); a segunda, membro.
    await dbDono`insert into pessoas (tenant_id, id, nome, iniciais, email) values (${tenantId}, ${rafa.pessoaId}, 'Rafa', 'RA', ${emailNovo()})`;
    await dbDono`insert into pessoas (tenant_id, id, nome, iniciais, email) values (${tenantId}, ${bia.pessoaId}, 'Bia', 'BI', ${emailNovo()})`;
    try {
      await withRollback(MARLON, async (trx) => {
        const m = mundoWs(trx);
        const sessao = async (e: Escopo): Promise<Quem> => {
          const [s] = await trx<{ id: string }[]>`insert into sessoes (tenant_id, pessoa_id, origem) values (${e.tenantId}, ${e.pessoaId}, 'web') returning id`;
          return { escopo: e, sid: s!.id, ip: ip(), aparelho: "x" };
        };
        const saiu = await m.w.sair(await sessao(bia), {});
        expect(saiu.sessao.escopo.tenantId).not.toBe(tenantId);
        const r = await m.w.excluir(await sessao(rafa), { confirmacao: "Time de antes" });
        expect(r.sessao.escopo.tenantId).not.toBe(tenantId);
      });
    } finally {
      await dbDono`delete from pessoas where tenant_id = ${tenantId}`;
      await dbDono`delete from tenants where id = ${tenantId}`;
    }
  });
});

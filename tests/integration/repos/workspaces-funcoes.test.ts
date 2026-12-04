import { createHash, randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import type { Tx } from "../../../src/shared/types.ts";
import { db } from "../../helpers/db.ts";
import { withRollbackDono } from "../../helpers/db-dono.ts";
import { describeIntegracao } from "../../helpers/integracao.ts";

/**
 * ADA-252 (ADR-201): as funções do dono da 0191, chamadas como nod_app (o pool de teste), numa transação desfeita.
 * São o único caminho de escrita em tenants, pessoas, membros e na remoção de conta_pessoas.
 */
const DESFAZER: unique symbol = Symbol("desfazer");
async function desfeita(fn: (tx: Tx) => Promise<void>): Promise<void> {
  await db.begin(async (tx) => { await fn(tx); throw DESFAZER; }).catch((e: unknown) => { if (e !== DESFAZER) throw e; });
}
const hash = (t: string) => createHash("sha256").update(t).digest();

async function conta(tx: Tx, email = `p-${randomUUID().slice(0, 8)}@empresa-${randomUUID().slice(0, 6)}.com.br`): Promise<{ id: string; email: string }> {
  const [c] = await tx<{ id: string }[]>`insert into contas (email) values (${email}) returning id`;
  return { id: c!.id, email };
}
async function criar(tx: Tx, contaId: string, nome = "Leapy", endereco: string | null = `w-${randomUUID().slice(0, 8)}`, pessoal = false) {
  const [r] = await tx<{ o_status: string; o_tenant_id: string; o_pessoa_id: string }[]>`
    select * from nod_criar_workspace(${contaId}, ${nome}, ${endereco}, 'Marlon W', 'MW', ${pessoal})`;
  return r!;
}
async function convidar(tx: Tx, tenant: string, por: string, e: { tipo: "email" | "link"; email?: string; papel?: string; limite?: number; expira?: string }) {
  const token = randomUUID();
  await tx`insert into convites (tenant_id, tipo, email, papel, token_hash, criado_por, expira_em, limite)
    values (${tenant}, ${e.tipo}, ${e.email ?? null}, ${e.papel ?? "membro"}, ${hash(token)}, ${por},
            ${new Date(e.expira ?? "2999-01-01")}, ${e.tipo === "link" ? (e.limite ?? 10) : null})`;
  return token;
}
async function aceitar(tx: Tx, token: string, contaId: string, nome = "Rafa Lima") {
  const [r] = await tx<{ o_status: string; o_tenant_id: string | null; o_pessoa_id: string | null }[]>`
    select * from nod_aceitar_convite(${hash(token)}, ${contaId}, ${nome}, 'RL')`;
  return r!;
}
const papel = async (tx: Tx, tenant: string, pessoa: string) =>
  (await tx<{ p: string | null }[]>`select nod_papel_no_workspace(${tenant}, ${pessoa}) as p`)[0]?.p ?? null;

describeIntegracao("workspaces: funções do dono (0191)", () => {
  it("criar workspace: tenant com endereço, pessoa sem e-mail, ligada à conta e dona; endereço repetido é recusado", async () => {
    await desfeita(async (tx) => {
      const c = await conta(tx);
      const end = `leapy-${randomUUID().slice(0, 6)}`;
      const w = await criar(tx, c.id, "Leapy", end);
      expect(w.o_status).toBe("ok");
      const [t] = await tx`select nome, endereco, pessoal from tenants where id = ${w.o_tenant_id}`;
      expect(t).toEqual({ nome: "Leapy", endereco: end, pessoal: false });
      const [p] = await tx`select email from pessoas where tenant_id = ${w.o_tenant_id} and id = ${w.o_pessoa_id}`;
      expect(p).toEqual({ email: null });
      expect(await papel(tx, w.o_tenant_id, w.o_pessoa_id)).toBe("dono");
      const [l] = await tx`select conta_id from conta_pessoas where tenant_id = ${w.o_tenant_id} and pessoa_id = ${w.o_pessoa_id}`;
      expect(l?.conta_id).toBe(c.id);
      const outra = await conta(tx);
      expect((await criar(tx, outra.id, "Outro", end)).o_status).toBe("endereco_em_uso");
      expect((await criar(tx, outra.id, "Outro", "-ruim-")).o_status).toBe("entrada_invalida");
      expect((await criar(tx, outra.id, "", null)).o_status).toBe("entrada_invalida");
    });
  });

  it("o Pessoal é um só por conta: pedir de novo devolve o mesmo", async () => {
    await desfeita(async (tx) => {
      const c = await conta(tx);
      const a = await criar(tx, c.id, "Pessoal", null, true);
      const b = await criar(tx, c.id, "Pessoal", null, true);
      expect(b).toEqual(a);
    });
  });

  it("a mesma conta em dois tenants: o índice de e-mail das pessoas não trava (as pessoas nascem sem e-mail)", async () => {
    await desfeita(async (tx) => {
      const dono = await conta(tx);
      const rafa = await conta(tx);
      const leapy = await criar(tx, dono.id, "Leapy");
      await criar(tx, rafa.id, "Pessoal", null, true);
      const token = await convidar(tx, leapy.o_tenant_id, leapy.o_pessoa_id, { tipo: "email", email: rafa.email });
      const r = await aceitar(tx, token, rafa.id);
      expect(r.o_status).toBe("ok");
      const ligadas = await tx`select tenant_id from conta_pessoas where conta_id = ${rafa.id}`;
      expect(ligadas).toHaveLength(2);
      expect(await papel(tx, leapy.o_tenant_id, r.o_pessoa_id!)).toBe("membro");
    });
  });

  it("aceitar: convite de e-mail só vale para a conta desse e-mail; aceitar duas vezes não duplica; vencido e cancelado", async () => {
    await desfeita(async (tx) => {
      const dono = await conta(tx);
      const rafa = await conta(tx);
      const bia = await conta(tx);
      const w = await criar(tx, dono.id);
      const token = await convidar(tx, w.o_tenant_id, w.o_pessoa_id, { tipo: "email", email: rafa.email, papel: "admin" });
      expect((await aceitar(tx, token, bia.id)).o_status).toBe("outro_email");
      const ok = await aceitar(tx, token, rafa.id);
      expect(ok.o_status).toBe("ok");
      expect(await papel(tx, w.o_tenant_id, ok.o_pessoa_id!)).toBe("admin");
      const de_novo = await aceitar(tx, token, rafa.id);
      expect(de_novo).toMatchObject({ o_status: "ja_membro", o_pessoa_id: ok.o_pessoa_id });
      // Vencido.
      const venc = await convidar(tx, w.o_tenant_id, w.o_pessoa_id, { tipo: "email", email: bia.email, expira: "2000-01-01" });
      expect((await aceitar(tx, venc, bia.id)).o_status).toBe("vencido");
      // Cancelado e inexistente: a mesma resposta.
      await tx`update convites set estado = 'cancelado', resolvido_em = now() where token_hash = ${hash(venc)}`;
      expect((await aceitar(tx, venc, bia.id)).o_status).toBe("invalido");
      expect((await aceitar(tx, randomUUID(), bia.id)).o_status).toBe("invalido");
    });
  });

  it("link: qualquer conta até o limite; depois, esgotado", async () => {
    await desfeita(async (tx) => {
      const dono = await conta(tx);
      const w = await criar(tx, dono.id);
      const token = await convidar(tx, w.o_tenant_id, w.o_pessoa_id, { tipo: "link", limite: 2 });
      expect((await aceitar(tx, token, (await conta(tx)).id)).o_status).toBe("ok");
      expect((await aceitar(tx, token, (await conta(tx)).id)).o_status).toBe("ok");
      expect((await aceitar(tx, token, (await conta(tx)).id)).o_status).toBe("esgotado");
    });
  });

  it("a pessoa de antes (login Google, com e-mail e sem conta) no mesmo tenant é reaproveitada, não duplicada", async () => {
    await withRollbackDono(async (tx) => {
      const dono = await conta(tx);
      const w = await criar(tx, dono.id);
      const legado = randomUUID();
      const email = `legado-${randomUUID().slice(0, 8)}@empresa.com.br`;
      await tx`insert into pessoas (tenant_id, id, nome, iniciais, email) values (${w.o_tenant_id}, ${legado}, 'Ana', 'A', ${email})`;
      const ana = await conta(tx, email);
      const t = await convidar(tx, w.o_tenant_id, w.o_pessoa_id, { tipo: "email", email });
      const r = await aceitar(tx, t, ana.id);
      expect(r).toMatchObject({ o_status: "ok", o_pessoa_id: legado });
      expect(await papel(tx, w.o_tenant_id, legado)).toBe("membro");
    });
  });

  it("papéis: admin troca membro↔admin, ninguém mexe no dono; membro não troca nada", async () => {
    await desfeita(async (tx) => {
      const dono = await conta(tx);
      const w = await criar(tx, dono.id);
      const t1 = await convidar(tx, w.o_tenant_id, w.o_pessoa_id, { tipo: "link", limite: 5 });
      const rafa = await aceitar(tx, t1, (await conta(tx)).id);
      const bia = await aceitar(tx, t1, (await conta(tx)).id);
      const mudar = async (ator: string, alvo: string, p: string) =>
        (await tx<{ r: string }[]>`select nod_mudar_papel(${w.o_tenant_id}, ${ator}, ${alvo}, ${p}) as r`)[0]!.r;
      expect(await mudar(bia.o_pessoa_id!, rafa.o_pessoa_id!, "admin")).toBe("nao_permitido");
      expect(await mudar(w.o_pessoa_id, rafa.o_pessoa_id!, "admin")).toBe("ok");
      expect(await mudar(rafa.o_pessoa_id!, bia.o_pessoa_id!, "admin")).toBe("ok");
      expect(await mudar(rafa.o_pessoa_id!, w.o_pessoa_id, "membro")).toBe("nao_permitido");
      expect(await mudar(w.o_pessoa_id, rafa.o_pessoa_id!, "dono")).toBe("entrada_invalida");
      const [ev] = await tx`select count(*)::int as n from eventos_workspace where tenant_id = ${w.o_tenant_id} and tipo = 'papel'`;
      expect(ev?.n).toBe(2);
    });
  });

  it("passar a posse: só o dono; um dono por workspace; admin assume a posse só de workspace sem dono", async () => {
    await desfeita(async (tx) => {
      const dono = await conta(tx);
      const w = await criar(tx, dono.id);
      const t = await convidar(tx, w.o_tenant_id, w.o_pessoa_id, { tipo: "link", papel: "admin" });
      const rafa = await aceitar(tx, t, (await conta(tx)).id);
      const posse = async (ator: string, alvo: string) => (await tx<{ r: string }[]>`select nod_passar_posse(${w.o_tenant_id}, ${ator}, ${alvo}) as r`)[0]!.r;
      expect(await posse(rafa.o_pessoa_id!, rafa.o_pessoa_id!)).toBe("nao_permitido");
      expect(await posse(w.o_pessoa_id, rafa.o_pessoa_id!)).toBe("ok");
      expect(await papel(tx, w.o_tenant_id, rafa.o_pessoa_id!)).toBe("dono");
      expect(await papel(tx, w.o_tenant_id, w.o_pessoa_id)).toBe("admin");
      const [n] = await tx`select count(*)::int as n from membros where tenant_id = ${w.o_tenant_id} and papel = 'dono'`;
      expect(n?.n).toBe(1);
    });
  });

  it("remover e sair: o dono não é removido; o dono sozinho não sai; o dono que sai passa a posse; a ligação some", async () => {
    await desfeita(async (tx) => {
      const dono = await conta(tx);
      const w = await criar(tx, dono.id);
      const desligar = async (ator: string, alvo: string, suc: string | null = null) =>
        (await tx<{ o_status: string; o_conta_id: string | null }[]>`select * from nod_desligar_membro(${w.o_tenant_id}, ${ator}, ${alvo}, ${suc})`)[0]!;
      expect((await desligar(w.o_pessoa_id, w.o_pessoa_id)).o_status).toBe("sozinho");
      const t = await convidar(tx, w.o_tenant_id, w.o_pessoa_id, { tipo: "link" });
      const rafaConta = await conta(tx);
      const rafa = await aceitar(tx, t, rafaConta.id);
      const bia = await aceitar(tx, t, (await conta(tx)).id);
      expect((await desligar(rafa.o_pessoa_id!, w.o_pessoa_id)).o_status).toBe("nao_permitido");
      expect((await desligar(rafa.o_pessoa_id!, bia.o_pessoa_id!)).o_status).toBe("nao_permitido");
      expect((await desligar(w.o_pessoa_id, w.o_pessoa_id)).o_status).toBe("precisa_sucessor");
      const saiu = await desligar(w.o_pessoa_id, w.o_pessoa_id, rafa.o_pessoa_id!);
      expect(saiu).toEqual({ o_status: "ok", o_conta_id: dono.id });
      expect(await papel(tx, w.o_tenant_id, rafa.o_pessoa_id!)).toBe("dono");
      expect(await papel(tx, w.o_tenant_id, w.o_pessoa_id)).toBeNull();
      expect(await tx`select 1 from conta_pessoas where conta_id = ${dono.id} and tenant_id = ${w.o_tenant_id}`).toHaveLength(0);
      const removida = await desligar(rafa.o_pessoa_id!, bia.o_pessoa_id!);
      expect(removida.o_status).toBe("ok");
      // A pessoa fica (os dados dela também), só sem conta e sem papel.
      expect(await tx`select 1 from pessoas where tenant_id = ${w.o_tenant_id} and id = ${bia.o_pessoa_id}`).toHaveLength(1);
    });
  });

  it("ajustar: dono e admin renomeiam e mudam o endereço; endereço repetido; membro não ajusta", async () => {
    await desfeita(async (tx) => {
      const dono = await conta(tx);
      const w = await criar(tx, dono.id);
      const outro = await criar(tx, (await conta(tx)).id, "Outro", `ocupado-${randomUUID().slice(0, 6)}`);
      const [o] = await tx<{ endereco: string }[]>`select endereco from tenants where id = ${outro.o_tenant_id}`;
      const t = await convidar(tx, w.o_tenant_id, w.o_pessoa_id, { tipo: "link" });
      const rafa = await aceitar(tx, t, (await conta(tx)).id);
      const ajustar = async (ator: string, nome: string | null, end: string | null) =>
        (await tx<{ r: string }[]>`select nod_ajustar_workspace(${w.o_tenant_id}, ${ator}, ${nome}, ${end}) as r`)[0]!.r;
      expect(await ajustar(rafa.o_pessoa_id!, "Leapy 2", null)).toBe("nao_permitido");
      expect(await ajustar(w.o_pessoa_id, "Leapy Edtech", null)).toBe("ok");
      expect(await ajustar(w.o_pessoa_id, null, o!.endereco)).toBe("endereco_em_uso");
      const [t2] = await tx`select nome from tenants where id = ${w.o_tenant_id}`;
      expect(t2?.nome).toBe("Leapy Edtech");
    });
  });

  it("excluir: só o dono, com o nome digitado; ninguém mais entra e o convite aberto cai", async () => {
    await desfeita(async (tx) => {
      const dono = await conta(tx);
      const w = await criar(tx, dono.id, "Leapy");
      const t = await convidar(tx, w.o_tenant_id, w.o_pessoa_id, { tipo: "link" });
      const rafa = await aceitar(tx, t, (await conta(tx)).id);
      const excluir = async (ator: string, nome: string) =>
        tx<{ o_status: string; o_pessoa_id: string | null; o_conta_id: string | null }[]>`select * from nod_excluir_workspace(${w.o_tenant_id}, ${ator}, ${nome})`;
      expect((await excluir(rafa.o_pessoa_id!, "Leapy"))[0]?.o_status).toBe("nao_permitido");
      expect((await excluir(w.o_pessoa_id, "leapy"))[0]?.o_status).toBe("nome_diferente");
      const ok = await excluir(w.o_pessoa_id, "Leapy");
      expect(ok.map((l) => l.o_status)).toEqual(["ok", "ok"]);
      expect(ok.find((l) => l.o_pessoa_id === w.o_pessoa_id)?.o_conta_id).toBe(dono.id);
      expect(ok.find((l) => l.o_pessoa_id === rafa.o_pessoa_id)?.o_conta_id).toBeTruthy();
      expect(await tx`select 1 from conta_pessoas where tenant_id = ${w.o_tenant_id}`).toHaveLength(0);
      expect(await papel(tx, w.o_tenant_id, w.o_pessoa_id)).toBeNull();
      expect((await aceitar(tx, t, (await conta(tx)).id)).o_status).toBe("invalido");
    });
  });

  it("domínio: liga o domínio do próprio e-mail; provedor público e domínio de outro workspace são recusados", async () => {
    await desfeita(async (tx) => {
      const dom = `empresa-${randomUUID().slice(0, 6)}.com.br`;
      const dono = await conta(tx, `marlon@${dom}`);
      const w = await criar(tx, dono.id);
      const ligar = async (ator: string, l: boolean, tenant = w.o_tenant_id) =>
        (await tx<{ o_status: string; o_dominio: string | null }[]>`select * from nod_ligar_dominio(${tenant}, ${ator}, ${l})`)[0]!;
      expect(await ligar(w.o_pessoa_id, true)).toEqual({ o_status: "ok", o_dominio: dom });
      const [d] = await tx<{ d: string }[]>`select nod_dominio_do_workspace(${w.o_tenant_id}) as d`;
      expect(d?.d).toBe(dom);
      // Uma conta nova do mesmo domínio vê o workspace e entra como membro.
      const caio = await conta(tx, `caio@${dom}`);
      expect(await tx`select o_tenant_id from nod_workspaces_do_dominio(${caio.id})`).toEqual([{ o_tenant_id: w.o_tenant_id }]);
      const [e] = await tx<{ o_status: string; o_pessoa_id: string }[]>`select * from nod_entrar_por_dominio(${caio.id}, ${w.o_tenant_id}, 'Caio', 'C')`;
      expect(e?.o_status).toBe("ok");
      expect(await papel(tx, w.o_tenant_id, e!.o_pessoa_id)).toBe("membro");
      // Outro workspace de alguém do mesmo domínio não pega o domínio.
      const w2 = await criar(tx, (await conta(tx, `bia@${dom}`)).id, "Outro");
      expect((await ligar(w2.o_pessoa_id, true, w2.o_tenant_id)).o_status).toBe("dominio_em_uso");
      // Provedor público.
      const g = await criar(tx, (await conta(tx, `alguem-${randomUUID().slice(0, 6)}@gmail.com`)).id, "G");
      expect((await ligar(g.o_pessoa_id, true, g.o_tenant_id)).o_status).toBe("dominio_publico");
      // Desligar.
      expect((await ligar(w.o_pessoa_id, false)).o_status).toBe("ok");
      expect(await tx`select 1 from nod_workspaces_do_dominio(${(await conta(tx, `zeca@${dom}`)).id})`).toHaveLength(0);
    });
  });

  it("revisão: o domínio que o admin ligou NÃO abre o login de antes (nod_admitir_pessoa só lê as linhas do env)", async () => {
    await desfeita(async (tx) => {
      const dom = `empresa-${randomUUID().slice(0, 6)}.com.br`;
      const dono = await conta(tx, `marlon@${dom}`);
      const w = await criar(tx, dono.id);
      const [l] = await tx<{ o_status: string }[]>`select * from nod_ligar_dominio(${w.o_tenant_id}, ${w.o_pessoa_id}, true)`;
      expect(l?.o_status).toBe("ok");
      // O Google de antes das contas (ADR-030, sem bilhete) com e-mail desse domínio: nenhuma pessoa nasce no workspace
      // com e-mail, sem conta, sem evento e sem aviso ao dono. A entrada pelo domínio do admin é só nod_entrar_por_dominio.
      expect(await tx`select * from nod_admitir_pessoa(${`intrusa@${dom}`}, 'Intrusa', 'IN')`).toHaveLength(0);
      expect(await tx`select 1 from pessoas where tenant_id = ${w.o_tenant_id} and email is not null`).toHaveLength(0);
    });
  });

  it("revisão: um domínio do admin por workspace; o segundo admin, de outro domínio, não liga outro e o desligar funciona", async () => {
    await desfeita(async (tx) => {
      const domA = `a-${randomUUID().slice(0, 6)}.com.br`;
      const domB = `b-${randomUUID().slice(0, 6)}.com.br`;
      const w = await criar(tx, (await conta(tx, `marlon@${domA}`)).id);
      const bia = await conta(tx, `bia@${domB}`);
      const t = await convidar(tx, w.o_tenant_id, w.o_pessoa_id, { tipo: "link", papel: "admin" });
      const e = await aceitar(tx, t, bia.id, "Bia");
      expect(e.o_status).toBe("ok");
      const ligar = async (ator: string, l: boolean) =>
        (await tx<{ o_status: string; o_dominio: string | null }[]>`select * from nod_ligar_dominio(${w.o_tenant_id}, ${ator}, ${l})`)[0]!;
      expect(await ligar(w.o_pessoa_id, true)).toEqual({ o_status: "ok", o_dominio: domA });
      expect((await ligar(e.o_pessoa_id!, true)).o_status).toBe("dominio_em_uso");
      expect(await ligar(e.o_pessoa_id!, false)).toEqual({ o_status: "ok", o_dominio: domA });
      expect(await tx`select 1 from nod_workspaces_do_dominio(${(await conta(tx, `zeca@${domA}`)).id})`).toHaveLength(0);
    });
  });
});

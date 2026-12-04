import { expect, it } from "vitest";
import { WORKSPACES } from "../../src/db/schema/workspaces.ts";
import { db } from "../helpers/db.ts";
import { describeIntegracao } from "../helpers/integracao.ts";

/**
 * ADA-252 (ADR-201), contra o CATÁLOGO: as tabelas novas do workspace ficam sem RLS (exceção em gate-rls.ts), então o
 * que as protege é o privilégio exato do nod_app; e a escrita em tenants, pessoas, membros e conta_pessoas só passa
 * pelas funções do dono. Um GRANT "para simplificar" aparece aqui.
 */
describeIntegracao("gate: workspaces (0191)", () => {
  it("nod_app tem exatamente os privilégios declarados em cada tabela do workspace", async () => {
    for (const [tabela, esperados] of Object.entries(WORKSPACES.privilegios)) {
      const tem: string[] = [];
      for (const priv of WORKSPACES.todos) {
        const [r] = await db`select has_table_privilege('nod_app', ${tabela}, ${priv}) as tem`;
        if (r?.tem) tem.push(priv);
      }
      expect(tem.sort(), tabela).toEqual([...esperados].sort());
    }
  });

  it("nod_app só atualiza as colunas declaradas", async () => {
    for (const [tabela, colunas] of Object.entries(WORKSPACES.colunasAtualizaveis)) {
      const linhas = await db<{ coluna: string }[]>`
        select column_name as coluna from information_schema.column_privileges
        where grantee = 'nod_app' and table_name = ${tabela} and privilege_type = 'UPDATE'`;
      expect(linhas.map((l) => l.coluna).sort(), tabela).toEqual([...colunas].sort());
    }
  });

  it("nod_app não escreve em membros, tenants nem pessoas, e não apaga conta_pessoas", async () => {
    // eslint-disable-next-line no-restricted-syntax -- a palavra é NOME de privilégio consultado, não comando
    for (const priv of ["INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
      for (const tabela of ["membros", "tenants", "pessoas"]) {
        const [r] = await db`select has_table_privilege('nod_app', ${tabela}, ${priv}) as tem`;
        expect(r?.tem, `${tabela} ${priv}`).toBe(false);
      }
    }
     
    const [d] = await db`select has_table_privilege('nod_app', 'conta_pessoas', 'DELETE') as tem`;
    expect(d?.tem).toBe(false);
  });

  it("cada função é do dono, SECURITY DEFINER, com search_path fixo, e só nod_app (e o dono) a executa", async () => {
    for (const fn of WORKSPACES.funcoes) {
      const [f] = await db<{ dono: string; definer: boolean; config: string[] | null; acl: string[] | null }[]>`
        select r.rolname as dono, p.prosecdef as definer, p.proconfig as config, p.proacl::text[] as acl
        from pg_proc p join pg_roles r on r.oid = p.proowner where p.oid = ${fn}::regprocedure`;
      expect(f?.dono, fn).toBe("nod_dono");
      expect(f?.definer, fn).toBe(true);
      expect((f?.config ?? []).some((c) => c.startsWith("search_path=") && c.includes("pg_catalog") && c.endsWith("pg_temp")), fn).toBe(true);
      expect((f?.acl ?? []).filter((a) => a.startsWith("=")), fn).toEqual([]);
      expect((f?.acl ?? []).map((a) => a.split("=")[0]).sort(), fn).toEqual(["nod_app", "nod_dono"]);
      const [poda] = await db`select has_function_privilege('nod_poda', ${fn}, 'EXECUTE') as tem`;
      expect(poda?.tem, fn).toBe(false);
    }
  });

  it("a função interna de ligar a conta não é executável pelo nod_app", async () => {
    const [r] = await db`select has_function_privilege('nod_app', ${WORKSPACES.interna}, 'EXECUTE') as tem`;
    expect(r?.tem).toBe(false);
  });

  it("o índice de e-mail das pessoas continua global (o login de antes acha uma pessoa só)", async () => {
    const [i] = await db<{ def: string }[]>`select pg_get_indexdef('pessoas_email_unico'::regclass) as def`;
    expect(i?.def).toMatch(/\(lower\(email\)\) WHERE \(email IS NOT NULL\)/);
  });
});

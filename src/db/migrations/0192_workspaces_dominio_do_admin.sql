-- definido em 2026-12-01 (revisão do PR #427, ADA-252, ADR-201): o domínio que o admin liga no workspace é só dele.
--
-- 1. nod_admitir_pessoa (0052) lia toda linha de dominios_admitidos. Com a 0191, o domínio que o admin liga também mora
--    ali (origem 'admin'), e o login Google de antes das contas (sem bilhete, ADR-030) passava a criar, no workspace do
--    time, uma pessoa COM e-mail, sem conta, sem evento no histórico e sem aviso ao dono. A entrada pelo domínio do admin
--    é só nod_entrar_por_dominio (conta provada, pessoa sem e-mail, ADR-201 §2): a admissão de antes volta a ler só as
--    linhas que o boot iguala a NOD_ADMISSAO_DOMINIOS (origem 'env').
-- 2. Um domínio do admin por workspace. Dois admins de domínios diferentes ligavam dois, e o desligar
--    (DELETE … RETURNING INTO em nod_ligar_dominio) falhava com mais de uma linha: ninguém conseguia desligar. Com o
--    índice, o segundo domínio cai no unique_violation que a função já traduz para dominio_em_uso.
--
-- Só adição: o corpo da função é o da 0052 com o filtro de origem na consulta do domínio.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION nod_admitir_pessoa(p_email text, p_nome text, p_iniciais text)
RETURNS TABLE (o_tenant_id uuid, o_pessoa_id uuid, o_criada boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_nome text := btrim(coalesce(p_nome, ''));
  v_iniciais text := btrim(coalesce(p_iniciais, ''));
  v_tenant uuid;
  v_id uuid;
BEGIN
  -- Um '@' só, 254 caracteres no máximo (RFC 5321). O CHECK pessoas_email_formato (0006) continua valendo.
  IF length(v_email) > 254 OR v_email !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+$' THEN RETURN; END IF;
  IF length(v_nome) NOT BETWEEN 1 AND 80 OR length(v_iniciais) NOT BETWEEN 1 AND 3 THEN RETURN; END IF;

  SELECT d.tenant_id INTO v_tenant FROM public.dominios_admitidos d WHERE d.dominio = split_part(v_email, '@', 2) AND d.origem = 'env';
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO public.pessoas (tenant_id, id, nome, iniciais, email)
  VALUES (v_tenant, gen_random_uuid(), v_nome, v_iniciais, v_email)
  ON CONFLICT (lower(email)) WHERE email IS NOT NULL DO NOTHING
  RETURNING pessoas.id INTO v_id;

  IF v_id IS NOT NULL THEN
    RETURN QUERY SELECT v_tenant, v_id, true;
    RETURN;
  END IF;
  RETURN QUERY SELECT p.tenant_id, p.id, false FROM public.pessoas p WHERE lower(p.email) = v_email;
END
$$;

CREATE UNIQUE INDEX dominios_admitidos_um_do_admin ON dominios_admitidos (tenant_id) WHERE origem = 'admin';

-- ROLLBACK:
-- -- A função volta ao corpo da 0052 tirando só o filtro de origem da definição atual (recriá-la daqui perderia os
-- -- comentários internos, que a convenção do rollback não deixa escrever).
-- DROP INDEX dominios_admitidos_um_do_admin;
-- DO $r$
-- DECLARE
--   d text := pg_get_functiondef('nod_admitir_pessoa(text, text, text)'::regprocedure);
-- BEGIN
--   d := replace(d, ' AND d.origem = ''env''', '');
--   EXECUTE d;
-- END;
-- $r$;

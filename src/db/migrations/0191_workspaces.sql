-- definido em 2026-12-01 (ADA-252, ADR-201): o workspace é o próprio tenant; uma conta entra em vários.
--
-- A ADR-124 já separa a conta (global) da pessoa (uma por tenant, em conta_pessoas). Esta migração só acrescenta o que
-- falta para um time usar o mesmo tenant: papéis (membros), convites por e-mail e por link, o histórico do workspace, o
-- endereço e a exclusão do tenant, o "último usado" de cada ligação e o domínio da empresa ligado pelo admin.
--
-- O índice pessoas_email_unico (0006) NÃO muda: a pessoa que nasce por workspace, convite ou domínio ligado pelo admin
-- nasce com `pessoas.email` nulo. O e-mail de quem é membro vem da conta (contas.email, por conta_pessoas). Assim o login
-- de antes (ADR-030, buscarPorEmail) continua achando uma pessoa só, e a mesma conta entra em quantos tenants quiser.
--
-- `tenants`, `pessoas` e `conta_pessoas` continuam sem escrita do nod_app fora do que já tinha (ADR-003): criar
-- workspace, aceitar convite, mudar papel, tirar alguém, renomear e excluir passam por funções do dono, estreitas, que
-- conferem o papel de quem pede. As tabelas novas são globais como as da conta (exceção nomeada em gate-rls.ts) e o
-- nod_app só tem os privilégios que o código usa (tests/conformidade/workspaces.test.ts).
--
-- Só adição. O código anterior não lê nada daqui; tudo atrás de NOD_WORKSPACES (desligada por padrão).
SET LOCAL lock_timeout = '5s';

-- ------------------------------------------------------------------------------------------------ tenants
-- Endereço (nodbot.ai/w/<endereco>): minúsculas, dígitos e hífen, 3 a 40, sem hífen nas pontas. Os de antes ficam nulos.
ALTER TABLE tenants ADD COLUMN endereco text;
ALTER TABLE tenants ADD CONSTRAINT tenants_endereco_formato
  CHECK (endereco IS NULL OR endereco ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$');
CREATE UNIQUE INDEX tenants_endereco_unico ON tenants (endereco) WHERE endereco IS NOT NULL;
ALTER TABLE tenants ADD COLUMN criado_em timestamptz;
ALTER TABLE tenants ALTER COLUMN criado_em SET DEFAULT clock_timestamp();
-- Excluído (ADA-274): ninguém mais entra. Os dados ficam até a purga (fora deste épico, ADR-126 §6).
ALTER TABLE tenants ADD COLUMN excluido_em timestamptz;

-- O login cai no workspace usado por último (pessoaDaConta). Nasce nulo: cai no primeiro ligado, como antes.
ALTER TABLE conta_pessoas ADD COLUMN ultimo_uso_em timestamptz;
GRANT UPDATE (ultimo_uso_em) ON conta_pessoas TO nod_app;

-- ------------------------------------------------------------------------------------------------ membros
-- Papel de cada pessoa no tenant. Um dono só por workspace (passar a posse troca os dois). Não existe papel Convidado.
CREATE TABLE membros (
  tenant_id uuid NOT NULL,
  pessoa_id uuid NOT NULL,
  papel text NOT NULL,
  entrou_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, pessoa_id),
  -- CASCADE: a purga da ADR-126 apaga as pessoas do tenant pessoal; o papel vai junto.
  FOREIGN KEY (tenant_id, pessoa_id) REFERENCES pessoas (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT membros_papel CHECK (papel IN ('dono', 'admin', 'membro'))
);
CREATE UNIQUE INDEX membros_um_dono ON membros (tenant_id) WHERE papel = 'dono';
REVOKE ALL ON membros FROM PUBLIC;
GRANT SELECT ON membros TO nod_app;

-- Quem já existe vira membro. Tenant de uma pessoa só: ela é a dona. Tenant com várias pessoas: todas admin e sem dono
-- (a migração não sabe quem criou o time; um admin assume a posse em Ajustes › Pessoas, nod_assumir_posse).
INSERT INTO membros (tenant_id, pessoa_id, papel, entrou_em)
SELECT p.tenant_id, p.id,
       CASE WHEN count(*) OVER (PARTITION BY p.tenant_id) = 1 THEN 'dono' ELSE 'admin' END,
       coalesce(p.criada_em, clock_timestamp())
  FROM pessoas p;

-- Pessoa nova (seed, admissão por domínio, espaço provisório, e as funções abaixo) já nasce membro. A primeira de um
-- tenant sem dono é a dona; as outras, membro. As funções deste arquivo ajustam o papel logo depois.
CREATE FUNCTION nod_membro_ao_nascer()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO public.membros (tenant_id, pessoa_id, papel)
  VALUES (NEW.tenant_id, NEW.id,
          CASE WHEN EXISTS (SELECT 1 FROM public.membros m WHERE m.tenant_id = NEW.tenant_id) THEN 'membro' ELSE 'dono' END)
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;
CREATE TRIGGER pessoas_viram_membros
  AFTER INSERT ON pessoas
  FOR EACH ROW EXECUTE FUNCTION nod_membro_ao_nascer();

-- ------------------------------------------------------------------------------------------------ convites
-- Convite por e-mail (vale só para a conta desse e-mail) ou por link (qualquer conta, até `limite` pessoas). O token vai
-- só no e-mail ou no link; aqui fica o HMAC dele. Vale 7 dias por padrão (o link escolhe 1, 7 ou 30).
-- `pedido_em`: quem recebeu um convite vencido pediu outro (o dono vê "1 pedido" no seletor).
CREATE TABLE convites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  tipo text NOT NULL,
  email text,
  papel text NOT NULL,
  token_hash bytea NOT NULL,
  criado_por uuid NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  expira_em timestamptz NOT NULL,
  limite integer,
  usos integer NOT NULL DEFAULT 0,
  estado text NOT NULL DEFAULT 'aberto',
  resolvido_em timestamptz,
  lembrete_em timestamptz,
  reenviado_em timestamptz,
  pedido_em timestamptz,
  CONSTRAINT convites_tipo CHECK (tipo IN ('email', 'link')),
  CONSTRAINT convites_email CHECK (
    (tipo = 'email' AND email IS NOT NULL AND email = lower(email) AND length(email) <= 254 AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' AND limite IS NULL)
    OR (tipo = 'link' AND email IS NULL AND limite BETWEEN 1 AND 500)
  ),
  CONSTRAINT convites_papel CHECK (papel IN ('admin', 'membro')),
  CONSTRAINT convites_hash CHECK (octet_length(token_hash) = 32),
  CONSTRAINT convites_usos CHECK (usos >= 0 AND (limite IS NULL OR usos <= limite)),
  CONSTRAINT convites_estado CHECK (estado IN ('aberto', 'aceito', 'recusado', 'cancelado')),
  CONSTRAINT convites_resolvido CHECK ((estado = 'aberto') = (resolvido_em IS NULL)),
  FOREIGN KEY (tenant_id, criado_por) REFERENCES pessoas (tenant_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX convites_hash_unico ON convites (token_hash);
-- Um convite aberto por e-mail em cada workspace (convidar de novo reenvia o mesmo) e um link aberto por workspace.
CREATE UNIQUE INDEX convites_email_aberto ON convites (tenant_id, email) WHERE tipo = 'email' AND estado = 'aberto';
CREATE UNIQUE INDEX convites_link_aberto ON convites (tenant_id) WHERE tipo = 'link' AND estado = 'aberto';
CREATE INDEX convites_para_o_email ON convites (email) WHERE estado = 'aberto';
CREATE INDEX convites_do_workspace ON convites (tenant_id, criado_em DESC);
REVOKE ALL ON convites FROM PUBLIC;
GRANT SELECT, INSERT ON convites TO nod_app;
GRANT UPDATE (estado, resolvido_em, lembrete_em, reenviado_em, pedido_em, expira_em, token_hash) ON convites TO nod_app;

-- ------------------------------------------------------------------------------------------------ histórico
-- Uma linha por evento (Ajustes › Pessoas › Histórico). Só ids, papel e o e-mail convidado (que o admin digitou).
CREATE TABLE eventos_workspace (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  em timestamptz NOT NULL DEFAULT clock_timestamp(),
  tipo text NOT NULL,
  ator_id uuid,
  alvo_id uuid,
  alvo_email text,
  papel text,
  CONSTRAINT eventos_workspace_tipo CHECK (tipo IN (
    'criou', 'convidou', 'link_criado', 'link_desligado', 'convite_cancelado', 'convite_reenviado', 'entrou', 'recusou',
    'papel', 'posse', 'removeu', 'saiu', 'renomeou', 'endereco', 'dominio_ligado', 'dominio_desligado', 'excluiu'
  )),
  CONSTRAINT eventos_workspace_papel CHECK (papel IS NULL OR papel IN ('dono', 'admin', 'membro')),
  CONSTRAINT eventos_workspace_email CHECK (alvo_email IS NULL OR length(alvo_email) <= 254)
);
CREATE INDEX eventos_workspace_do_tenant ON eventos_workspace (tenant_id, em DESC);
REVOKE ALL ON eventos_workspace FROM PUBLIC;
GRANT SELECT, INSERT ON eventos_workspace TO nod_app;

-- ------------------------------------------------------------------------------------------------ domínio da empresa
-- O admin liga "quem tem e-mail @empresa entra sozinho" (emenda da ADR-030). A linha do admin é dele: o boot só mexe
-- nas linhas de origem 'env' (sincronizarDominiosAdmitidos).
ALTER TABLE dominios_admitidos ADD COLUMN origem text NOT NULL DEFAULT 'env';
ALTER TABLE dominios_admitidos ADD CONSTRAINT dominios_admitidos_origem CHECK (origem IN ('env', 'admin'));

-- ------------------------------------------------------------------------------------------------ funções do dono
-- Todas SECURITY DEFINER com search_path fixo. Devolvem um código (texto) em vez de levantar erro: o app traduz.

-- O papel de quem pede (null = não é membro, ou o workspace foi excluído).
CREATE FUNCTION nod_papel_no_workspace(p_tenant uuid, p_pessoa uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT m.papel FROM public.membros m JOIN public.tenants t ON t.id = m.tenant_id
   WHERE m.tenant_id = p_tenant AND m.pessoa_id = p_pessoa AND t.excluido_em IS NULL;
$$;
REVOKE ALL ON FUNCTION nod_papel_no_workspace(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nod_papel_no_workspace(uuid, uuid) TO nod_app;

-- Liga a conta a uma pessoa nova (ou à pessoa de antes, com o mesmo e-mail e sem conta) num tenant. Sem GRANT: só as
-- funções abaixo chamam. Já membro: devolve a mesma pessoa com o_novo = false (aceitar duas vezes não duplica).
CREATE FUNCTION nod_ligar_conta_ao_workspace(p_conta uuid, p_tenant uuid, p_papel text, p_nome text, p_iniciais text)
RETURNS TABLE (o_pessoa_id uuid, o_novo boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_email text;
  v_pessoa uuid;
BEGIN
  SELECT cp.pessoa_id INTO v_pessoa FROM public.conta_pessoas cp WHERE cp.conta_id = p_conta AND cp.tenant_id = p_tenant;
  IF FOUND THEN
    RETURN QUERY SELECT v_pessoa, false;
    RETURN;
  END IF;
  SELECT c.email INTO v_email FROM public.contas c WHERE c.id = p_conta;
  -- A pessoa de antes das contas (login Google, ADR-030) com o mesmo e-mail neste tenant: é ela, não outra.
  SELECT p.id INTO v_pessoa FROM public.pessoas p
   WHERE p.tenant_id = p_tenant AND p.email IS NOT NULL AND lower(p.email) = v_email
     AND NOT EXISTS (SELECT 1 FROM public.conta_pessoas cp WHERE cp.tenant_id = p.tenant_id AND cp.pessoa_id = p.id);
  IF v_pessoa IS NULL THEN
    v_pessoa := gen_random_uuid();
    INSERT INTO public.pessoas (tenant_id, id, nome, iniciais, email) VALUES (p_tenant, v_pessoa, p_nome, p_iniciais, NULL);
  ELSE
    INSERT INTO public.membros (tenant_id, pessoa_id, papel) VALUES (p_tenant, v_pessoa, 'membro') ON CONFLICT DO NOTHING;
  END IF;
  INSERT INTO public.conta_pessoas (tenant_id, pessoa_id, conta_id, ultimo_uso_em) VALUES (p_tenant, v_pessoa, p_conta, clock_timestamp());
  UPDATE public.membros SET papel = p_papel WHERE tenant_id = p_tenant AND pessoa_id = v_pessoa AND papel <> 'dono' AND p_papel <> 'dono';
  RETURN QUERY SELECT v_pessoa, true;
END
$$;
REVOKE ALL ON FUNCTION nod_ligar_conta_ao_workspace(uuid, uuid, text, text, text) FROM PUBLIC;

-- Criar workspace (ADA-249) ou o Pessoal de uma conta (quem sai levando os bots e não tem Pessoal). Códigos:
-- ok | endereco_em_uso | entrada_invalida | sem_conta. O Pessoal é um só por conta: pedir outro devolve o mesmo.
CREATE FUNCTION nod_criar_workspace(p_conta uuid, p_nome text, p_endereco text, p_pessoa_nome text, p_pessoa_iniciais text, p_pessoal boolean)
RETURNS TABLE (o_status text, o_tenant_id uuid, o_pessoa_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_nome text := btrim(coalesce(p_nome, ''));
  v_endereco text := nullif(lower(btrim(coalesce(p_endereco, ''))), '');
  v_pnome text := btrim(coalesce(p_pessoa_nome, ''));
  v_pini text := btrim(coalesce(p_pessoa_iniciais, ''));
  v_tenant uuid := gen_random_uuid();
  v_pessoa uuid;
BEGIN
  IF length(v_nome) NOT BETWEEN 1 AND 60 OR length(v_pnome) NOT BETWEEN 1 AND 80 OR length(v_pini) NOT BETWEEN 1 AND 3 THEN
    RETURN QUERY SELECT 'entrada_invalida'::text, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.contas WHERE id = p_conta) THEN
    RETURN QUERY SELECT 'sem_conta'::text, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  IF p_pessoal THEN
    -- Um Pessoal por conta: a corrida de dois pedidos faz fila na trava da conta.
    PERFORM 1 FROM public.contas WHERE id = p_conta FOR UPDATE;
    SELECT cp.tenant_id, cp.pessoa_id INTO v_tenant, v_pessoa FROM public.conta_pessoas cp JOIN public.tenants t ON t.id = cp.tenant_id
     WHERE cp.conta_id = p_conta AND t.pessoal AND t.excluido_em IS NULL LIMIT 1;
    IF FOUND THEN
      RETURN QUERY SELECT 'ok'::text, v_tenant, v_pessoa;
      RETURN;
    END IF;
    v_tenant := gen_random_uuid();
    v_endereco := NULL;
  END IF;
  BEGIN
    INSERT INTO public.tenants (id, nome, pessoal, endereco) VALUES (v_tenant, v_nome, p_pessoal, v_endereco);
  EXCEPTION
    WHEN unique_violation THEN
      RETURN QUERY SELECT 'endereco_em_uso'::text, NULL::uuid, NULL::uuid;
      RETURN;
    WHEN check_violation THEN
      RETURN QUERY SELECT 'entrada_invalida'::text, NULL::uuid, NULL::uuid;
      RETURN;
  END;
  -- O tenant é novo e vazio: a primeira pessoa nasce dona (trigger pessoas_viram_membros).
  SELECT l.o_pessoa_id INTO v_pessoa FROM public.nod_ligar_conta_ao_workspace(p_conta, v_tenant, 'dono', v_pnome, v_pini) l;
  INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id) VALUES (v_tenant, 'criou', v_pessoa);
  RETURN QUERY SELECT 'ok'::text, v_tenant, v_pessoa;
END
$$;
REVOKE ALL ON FUNCTION nod_criar_workspace(uuid, text, text, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nod_criar_workspace(uuid, text, text, text, text, boolean) TO nod_app;

-- Aceitar um convite (ADA-251), pelo hash do token. Códigos: ok | ja_membro | invalido | vencido | outro_email |
-- esgotado. "invalido" cobre o que não existe, o cancelado, o recusado e o workspace excluído (a mesma resposta: o
-- link não diz se o workspace existe). A trava do convite serializa dois aceites do mesmo link.
CREATE FUNCTION nod_aceitar_convite(p_hash bytea, p_conta uuid, p_nome text, p_iniciais text)
RETURNS TABLE (o_status text, o_tenant_id uuid, o_pessoa_id uuid, o_convite_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_c public.convites%ROWTYPE;
  v_email text;
  v_pessoa uuid;
  v_novo boolean;
  v_nome text := btrim(coalesce(p_nome, ''));
  v_ini text := btrim(coalesce(p_iniciais, ''));
BEGIN
  SELECT * INTO v_c FROM public.convites WHERE token_hash = p_hash FOR UPDATE;
  IF NOT FOUND OR v_c.estado IN ('cancelado', 'recusado')
     OR NOT EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = v_c.tenant_id AND t.excluido_em IS NULL AND NOT t.pessoal) THEN
    RETURN QUERY SELECT 'invalido'::text, NULL::uuid, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  SELECT c.email INTO v_email FROM public.contas c WHERE c.id = p_conta;
  IF v_email IS NULL THEN
    RETURN QUERY SELECT 'invalido'::text, NULL::uuid, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  -- Já membro: entra direto, mesmo com o convite vencido ou já usado (ADA-251 J5-1).
  SELECT cp.pessoa_id INTO v_pessoa FROM public.conta_pessoas cp WHERE cp.conta_id = p_conta AND cp.tenant_id = v_c.tenant_id;
  IF FOUND THEN
    RETURN QUERY SELECT 'ja_membro'::text, v_c.tenant_id, v_pessoa, v_c.id;
    RETURN;
  END IF;
  IF v_c.tipo = 'email' AND v_c.email <> v_email THEN
    RETURN QUERY SELECT 'outro_email'::text, v_c.tenant_id, NULL::uuid, v_c.id;
    RETURN;
  END IF;
  IF v_c.estado = 'aceito' THEN
    RETURN QUERY SELECT 'invalido'::text, NULL::uuid, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  IF v_c.expira_em <= clock_timestamp() THEN
    RETURN QUERY SELECT 'vencido'::text, v_c.tenant_id, NULL::uuid, v_c.id;
    RETURN;
  END IF;
  IF v_c.tipo = 'link' AND v_c.usos >= v_c.limite THEN
    RETURN QUERY SELECT 'esgotado'::text, v_c.tenant_id, NULL::uuid, v_c.id;
    RETURN;
  END IF;
  IF length(v_nome) NOT BETWEEN 1 AND 80 OR length(v_ini) NOT BETWEEN 1 AND 3 THEN
    RETURN QUERY SELECT 'invalido'::text, NULL::uuid, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  SELECT l.o_pessoa_id, l.o_novo INTO v_pessoa, v_novo FROM public.nod_ligar_conta_ao_workspace(p_conta, v_c.tenant_id, v_c.papel, v_nome, v_ini) l;
  IF v_c.tipo = 'email' THEN
    UPDATE public.convites SET estado = 'aceito', resolvido_em = clock_timestamp() WHERE id = v_c.id;
  ELSE
    UPDATE public.convites SET usos = usos + 1 WHERE id = v_c.id;
  END IF;
  INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id, alvo_id, papel) VALUES (v_c.tenant_id, 'entrou', v_pessoa, v_c.criado_por, v_c.papel);
  RETURN QUERY SELECT 'ok'::text, v_c.tenant_id, v_pessoa, v_c.id;
END
$$;
REVOKE ALL ON FUNCTION nod_aceitar_convite(bytea, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nod_aceitar_convite(bytea, uuid, text, text) TO nod_app;

-- Domínio da empresa: os workspaces em que a conta pode entrar sozinha pelo domínio do e-mail (e ainda não entrou).
CREATE FUNCTION nod_workspaces_do_dominio(p_conta uuid)
RETURNS TABLE (o_tenant_id uuid, o_nome text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT t.id, t.nome FROM public.contas c
    JOIN public.dominios_admitidos d ON d.dominio = split_part(c.email, '@', 2) AND d.origem = 'admin'
    JOIN public.tenants t ON t.id = d.tenant_id AND t.excluido_em IS NULL AND NOT t.pessoal
   WHERE c.id = p_conta
     AND NOT EXISTS (SELECT 1 FROM public.conta_pessoas cp WHERE cp.conta_id = c.id AND cp.tenant_id = t.id);
$$;
REVOKE ALL ON FUNCTION nod_workspaces_do_dominio(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nod_workspaces_do_dominio(uuid) TO nod_app;

-- Entrar pelo domínio (como membro). Códigos: ok | ja_membro | invalido.
CREATE FUNCTION nod_entrar_por_dominio(p_conta uuid, p_tenant uuid, p_nome text, p_iniciais text)
RETURNS TABLE (o_status text, o_pessoa_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_pessoa uuid;
  v_novo boolean;
  v_nome text := btrim(coalesce(p_nome, ''));
  v_ini text := btrim(coalesce(p_iniciais, ''));
BEGIN
  SELECT cp.pessoa_id INTO v_pessoa FROM public.conta_pessoas cp WHERE cp.conta_id = p_conta AND cp.tenant_id = p_tenant;
  IF FOUND THEN
    RETURN QUERY SELECT 'ja_membro'::text, v_pessoa;
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.nod_workspaces_do_dominio(p_conta) w WHERE w.o_tenant_id = p_tenant)
     OR length(v_nome) NOT BETWEEN 1 AND 80 OR length(v_ini) NOT BETWEEN 1 AND 3 THEN
    RETURN QUERY SELECT 'invalido'::text, NULL::uuid;
    RETURN;
  END IF;
  SELECT l.o_pessoa_id, l.o_novo INTO v_pessoa, v_novo FROM public.nod_ligar_conta_ao_workspace(p_conta, p_tenant, 'membro', v_nome, v_ini) l;
  INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id, papel) VALUES (p_tenant, 'entrou', v_pessoa, 'membro');
  RETURN QUERY SELECT 'ok'::text, v_pessoa;
END
$$;
REVOKE ALL ON FUNCTION nod_entrar_por_dominio(uuid, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nod_entrar_por_dominio(uuid, uuid, text, text) TO nod_app;

-- Trocar o papel de alguém (admin ou membro). Dono e admin trocam; ninguém muda o papel do dono por aqui (só passando a
-- posse). Códigos: ok | nao_permitido | nao_encontrado | entrada_invalida.
CREATE FUNCTION nod_mudar_papel(p_tenant uuid, p_ator uuid, p_alvo uuid, p_papel text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_ator text;
  v_alvo text;
BEGIN
  IF p_papel NOT IN ('admin', 'membro') THEN RETURN 'entrada_invalida'; END IF;
  -- A trava do tenant serializa as mudanças de papel do mesmo workspace (perdeu o admin com a confirmação aberta, 254 J2-5).
  PERFORM 1 FROM public.tenants WHERE id = p_tenant AND excluido_em IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN 'nao_encontrado'; END IF;
  SELECT papel INTO v_ator FROM public.membros WHERE tenant_id = p_tenant AND pessoa_id = p_ator;
  IF v_ator IS NULL OR v_ator NOT IN ('dono', 'admin') THEN RETURN 'nao_permitido'; END IF;
  SELECT papel INTO v_alvo FROM public.membros WHERE tenant_id = p_tenant AND pessoa_id = p_alvo;
  IF v_alvo IS NULL THEN RETURN 'nao_encontrado'; END IF;
  IF v_alvo = 'dono' THEN RETURN 'nao_permitido'; END IF;
  IF v_alvo = p_papel THEN RETURN 'ok'; END IF;
  UPDATE public.membros SET papel = p_papel WHERE tenant_id = p_tenant AND pessoa_id = p_alvo;
  INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id, alvo_id, papel) VALUES (p_tenant, 'papel', p_ator, p_alvo, p_papel);
  RETURN 'ok';
END
$$;
REVOKE ALL ON FUNCTION nod_mudar_papel(uuid, uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nod_mudar_papel(uuid, uuid, uuid, text) TO nod_app;

-- Passar a posse (só o dono): o alvo vira dono e quem passou vira admin. Assumir a posse: um admin de um workspace sem
-- dono (os times de antes desta migração) vira o dono. Códigos: ok | nao_permitido | nao_encontrado.
CREATE FUNCTION nod_passar_posse(p_tenant uuid, p_ator uuid, p_alvo uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_ator text;
  v_alvo text;
BEGIN
  PERFORM 1 FROM public.tenants WHERE id = p_tenant AND excluido_em IS NULL AND NOT pessoal FOR UPDATE;
  IF NOT FOUND THEN RETURN 'nao_encontrado'; END IF;
  SELECT papel INTO v_ator FROM public.membros WHERE tenant_id = p_tenant AND pessoa_id = p_ator;
  SELECT papel INTO v_alvo FROM public.membros WHERE tenant_id = p_tenant AND pessoa_id = p_alvo;
  IF p_alvo = p_ator THEN
    IF v_ator <> 'admin' OR EXISTS (SELECT 1 FROM public.membros WHERE tenant_id = p_tenant AND papel = 'dono') THEN RETURN 'nao_permitido'; END IF;
    UPDATE public.membros SET papel = 'dono' WHERE tenant_id = p_tenant AND pessoa_id = p_ator;
    INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id, alvo_id, papel) VALUES (p_tenant, 'posse', p_ator, p_ator, 'dono');
    RETURN 'ok';
  END IF;
  IF v_ator IS DISTINCT FROM 'dono' THEN RETURN 'nao_permitido'; END IF;
  IF v_alvo IS NULL THEN RETURN 'nao_encontrado'; END IF;
  UPDATE public.membros SET papel = 'admin' WHERE tenant_id = p_tenant AND pessoa_id = p_ator;
  UPDATE public.membros SET papel = 'dono' WHERE tenant_id = p_tenant AND pessoa_id = p_alvo;
  INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id, alvo_id, papel) VALUES (p_tenant, 'posse', p_ator, p_alvo, 'dono');
  RETURN 'ok';
END
$$;
REVOKE ALL ON FUNCTION nod_passar_posse(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nod_passar_posse(uuid, uuid, uuid) TO nod_app;

-- Tirar alguém do workspace (ADA-254): remover (o ator é outro) ou sair (o ator é o próprio). O dono não é removido; o
-- dono que sai passa a posse a `p_sucessor` na mesma transação. Sozinho no workspace, não sai (exclui o workspace).
-- Desliga a conta da pessoa (conta_pessoas) e apaga o e-mail do login de antes, para nenhum caminho de entrada achar a
-- pessoa de novo; a pessoa e os dados dela ficam (o app leva os bots para o Pessoal e revoga sessões e chaves).
-- Códigos: ok | nao_permitido | nao_encontrado | precisa_sucessor | sozinho.
CREATE FUNCTION nod_desligar_membro(p_tenant uuid, p_ator uuid, p_alvo uuid, p_sucessor uuid)
RETURNS TABLE (o_status text, o_conta_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_ator text;
  v_alvo text;
  v_suc text;
  v_conta uuid;
BEGIN
  PERFORM 1 FROM public.tenants WHERE id = p_tenant AND excluido_em IS NULL AND NOT pessoal FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'nao_encontrado'::text, NULL::uuid;
    RETURN;
  END IF;
  SELECT papel INTO v_ator FROM public.membros WHERE tenant_id = p_tenant AND pessoa_id = p_ator;
  SELECT papel INTO v_alvo FROM public.membros WHERE tenant_id = p_tenant AND pessoa_id = p_alvo;
  IF v_ator IS NULL OR v_alvo IS NULL THEN
    RETURN QUERY SELECT 'nao_encontrado'::text, NULL::uuid;
    RETURN;
  END IF;
  IF p_ator <> p_alvo THEN
    IF v_ator NOT IN ('dono', 'admin') OR v_alvo = 'dono' THEN
      RETURN QUERY SELECT 'nao_permitido'::text, NULL::uuid;
      RETURN;
    END IF;
    INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id, alvo_id, papel) VALUES (p_tenant, 'removeu', p_ator, p_alvo, v_alvo);
  ELSE
    IF v_alvo = 'dono' THEN
      IF NOT EXISTS (SELECT 1 FROM public.membros WHERE tenant_id = p_tenant AND pessoa_id <> p_alvo) THEN
        RETURN QUERY SELECT 'sozinho'::text, NULL::uuid;
        RETURN;
      END IF;
      SELECT papel INTO v_suc FROM public.membros WHERE tenant_id = p_tenant AND pessoa_id = p_sucessor AND pessoa_id <> p_alvo;
      IF v_suc IS NULL THEN
        RETURN QUERY SELECT 'precisa_sucessor'::text, NULL::uuid;
        RETURN;
      END IF;
      UPDATE public.membros SET papel = 'membro' WHERE tenant_id = p_tenant AND pessoa_id = p_alvo;
      UPDATE public.membros SET papel = 'dono' WHERE tenant_id = p_tenant AND pessoa_id = p_sucessor;
      INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id, alvo_id, papel) VALUES (p_tenant, 'posse', p_ator, p_sucessor, 'dono');
    END IF;
    INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id, alvo_id, papel) VALUES (p_tenant, 'saiu', p_ator, p_alvo, v_alvo);
  END IF;
  DELETE FROM public.membros WHERE tenant_id = p_tenant AND pessoa_id = p_alvo;
  DELETE FROM public.conta_pessoas WHERE tenant_id = p_tenant AND pessoa_id = p_alvo RETURNING conta_id INTO v_conta;
  UPDATE public.pessoas SET email = NULL WHERE tenant_id = p_tenant AND id = p_alvo;
  RETURN QUERY SELECT 'ok'::text, v_conta;
END
$$;
REVOKE ALL ON FUNCTION nod_desligar_membro(uuid, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nod_desligar_membro(uuid, uuid, uuid, uuid) TO nod_app;

-- Renomear e mudar o endereço (ADA-274): dono e admin. Nome e endereço nulos ficam como estão.
-- Códigos: ok | nao_permitido | nao_encontrado | endereco_em_uso | entrada_invalida.
CREATE FUNCTION nod_ajustar_workspace(p_tenant uuid, p_ator uuid, p_nome text, p_endereco text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_papel text;
  v_t public.tenants%ROWTYPE;
  v_nome text := nullif(btrim(coalesce(p_nome, '')), '');
  v_end text := nullif(lower(btrim(coalesce(p_endereco, ''))), '');
BEGIN
  SELECT * INTO v_t FROM public.tenants WHERE id = p_tenant AND excluido_em IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN 'nao_encontrado'; END IF;
  SELECT papel INTO v_papel FROM public.membros WHERE tenant_id = p_tenant AND pessoa_id = p_ator;
  IF v_papel IS NULL OR v_papel NOT IN ('dono', 'admin') THEN RETURN 'nao_permitido'; END IF;
  IF v_nome IS NOT NULL AND length(v_nome) > 60 THEN RETURN 'entrada_invalida'; END IF;
  IF v_end IS NOT NULL AND v_t.pessoal THEN RETURN 'entrada_invalida'; END IF;
  BEGIN
    UPDATE public.tenants SET nome = coalesce(v_nome, nome), endereco = coalesce(v_end, endereco) WHERE id = p_tenant;
  EXCEPTION
    WHEN unique_violation THEN RETURN 'endereco_em_uso';
    WHEN check_violation THEN RETURN 'entrada_invalida';
  END;
  IF v_nome IS NOT NULL AND v_nome <> v_t.nome THEN
    INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id) VALUES (p_tenant, 'renomeou', p_ator);
  END IF;
  IF v_end IS NOT NULL AND v_end IS DISTINCT FROM v_t.endereco THEN
    INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id) VALUES (p_tenant, 'endereco', p_ator);
  END IF;
  RETURN 'ok';
END
$$;
REVOKE ALL ON FUNCTION nod_ajustar_workspace(uuid, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nod_ajustar_workspace(uuid, uuid, text, text) TO nod_app;

-- Excluir o workspace (ADA-274): só o dono, com o nome digitado igual. O Pessoal não se exclui por aqui (é a conta,
-- ADR-126). Marca excluido_em, desliga todas as contas e devolve quem era membro (o app revoga sessões e chaves e avisa
-- cada um no chat do Nod). Os dados ficam até a purga. Códigos (na primeira linha, sem pessoa): nao_permitido |
-- nao_encontrado | nome_diferente; ok vem uma linha por membro.
CREATE FUNCTION nod_excluir_workspace(p_tenant uuid, p_ator uuid, p_confirmacao text)
RETURNS TABLE (o_status text, o_pessoa_id uuid, o_conta_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_t public.tenants%ROWTYPE;
BEGIN
  SELECT * INTO v_t FROM public.tenants WHERE id = p_tenant AND excluido_em IS NULL FOR UPDATE;
  IF NOT FOUND OR v_t.pessoal THEN
    RETURN QUERY SELECT 'nao_encontrado'::text, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.membros WHERE tenant_id = p_tenant AND pessoa_id = p_ator AND papel = 'dono') THEN
    RETURN QUERY SELECT 'nao_permitido'::text, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  IF btrim(coalesce(p_confirmacao, '')) <> v_t.nome THEN
    RETURN QUERY SELECT 'nome_diferente'::text, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  UPDATE public.tenants SET excluido_em = clock_timestamp(), endereco = NULL WHERE id = p_tenant;
  UPDATE public.convites SET estado = 'cancelado', resolvido_em = clock_timestamp() WHERE tenant_id = p_tenant AND estado = 'aberto';
  DELETE FROM public.dominios_admitidos WHERE tenant_id = p_tenant AND origem = 'admin';
  INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id) VALUES (p_tenant, 'excluiu', p_ator);
  RETURN QUERY
    WITH soltas AS (DELETE FROM public.conta_pessoas WHERE tenant_id = p_tenant RETURNING pessoa_id, conta_id)
    SELECT 'ok'::text, m.pessoa_id, s.conta_id FROM public.membros m LEFT JOIN soltas s ON s.pessoa_id = m.pessoa_id
     WHERE m.tenant_id = p_tenant;
  UPDATE public.pessoas SET email = NULL WHERE tenant_id = p_tenant;
END
$$;
REVOKE ALL ON FUNCTION nod_excluir_workspace(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nod_excluir_workspace(uuid, uuid, text) TO nod_app;

-- Domínio da empresa (ADA-274): dono ou admin liga o domínio do PRÓPRIO e-mail (prova de que é da empresa); um domínio
-- é de um workspace só. Provedores públicos ficam fora (lista no domínio do app e aqui). Códigos: ok | nao_permitido |
-- dominio_em_uso | dominio_publico | nao_encontrado.
CREATE FUNCTION nod_ligar_dominio(p_tenant uuid, p_ator uuid, p_ligar boolean)
RETURNS TABLE (o_status text, o_dominio text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_papel text;
  v_dominio text;
BEGIN
  PERFORM 1 FROM public.tenants WHERE id = p_tenant AND excluido_em IS NULL AND NOT pessoal FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'nao_encontrado'::text, NULL::text;
    RETURN;
  END IF;
  SELECT papel INTO v_papel FROM public.membros WHERE tenant_id = p_tenant AND pessoa_id = p_ator;
  IF v_papel IS NULL OR v_papel NOT IN ('dono', 'admin') THEN
    RETURN QUERY SELECT 'nao_permitido'::text, NULL::text;
    RETURN;
  END IF;
  IF NOT p_ligar THEN
    DELETE FROM public.dominios_admitidos WHERE tenant_id = p_tenant AND origem = 'admin' RETURNING dominio INTO v_dominio;
    IF v_dominio IS NOT NULL THEN
      INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id) VALUES (p_tenant, 'dominio_desligado', p_ator);
    END IF;
    RETURN QUERY SELECT 'ok'::text, v_dominio;
    RETURN;
  END IF;
  SELECT split_part(c.email, '@', 2) INTO v_dominio FROM public.conta_pessoas cp JOIN public.contas c ON c.id = cp.conta_id
   WHERE cp.tenant_id = p_tenant AND cp.pessoa_id = p_ator;
  IF v_dominio IS NULL THEN
    RETURN QUERY SELECT 'nao_permitido'::text, NULL::text;
    RETURN;
  END IF;
  IF v_dominio IN ('gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'yahoo.com.br',
                   'icloud.com', 'me.com', 'proton.me', 'protonmail.com', 'uol.com.br', 'bol.com.br', 'terra.com.br', 'msn.com', 'aol.com') THEN
    RETURN QUERY SELECT 'dominio_publico'::text, v_dominio;
    RETURN;
  END IF;
  BEGIN
    INSERT INTO public.dominios_admitidos (dominio, tenant_id, origem) VALUES (v_dominio, p_tenant, 'admin');
  EXCEPTION WHEN unique_violation THEN
    IF EXISTS (SELECT 1 FROM public.dominios_admitidos WHERE dominio = v_dominio AND tenant_id = p_tenant) THEN
      RETURN QUERY SELECT 'ok'::text, v_dominio;
    ELSE
      RETURN QUERY SELECT 'dominio_em_uso'::text, v_dominio;
    END IF;
    RETURN;
  END;
  INSERT INTO public.eventos_workspace (tenant_id, tipo, ator_id) VALUES (p_tenant, 'dominio_ligado', p_ator);
  RETURN QUERY SELECT 'ok'::text, v_dominio;
END
$$;
REVOKE ALL ON FUNCTION nod_ligar_dominio(uuid, uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nod_ligar_dominio(uuid, uuid, boolean) TO nod_app;

-- O domínio ligado no workspace (para os Ajustes). O nod_app não lê dominios_admitidos.
CREATE FUNCTION nod_dominio_do_workspace(p_tenant uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT d.dominio FROM public.dominios_admitidos d WHERE d.tenant_id = p_tenant AND d.origem = 'admin' LIMIT 1;
$$;
REVOKE ALL ON FUNCTION nod_dominio_do_workspace(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nod_dominio_do_workspace(uuid) TO nod_app;

-- ROLLBACK:
-- -- O código anterior não lê nada daqui. Os workspaces criados, os convites aceitos e as ligações de conta ficam como
-- -- tenants, pessoas e conta_pessoas comuns (a conta entra no primeiro ligado, como antes).
-- DROP FUNCTION nod_dominio_do_workspace(uuid);
-- DROP FUNCTION nod_ligar_dominio(uuid, uuid, boolean);
-- DROP FUNCTION nod_excluir_workspace(uuid, uuid, text);
-- DROP FUNCTION nod_ajustar_workspace(uuid, uuid, text, text);
-- DROP FUNCTION nod_desligar_membro(uuid, uuid, uuid, uuid);
-- DROP FUNCTION nod_passar_posse(uuid, uuid, uuid);
-- DROP FUNCTION nod_mudar_papel(uuid, uuid, uuid, text);
-- DROP FUNCTION nod_entrar_por_dominio(uuid, uuid, text, text);
-- DROP FUNCTION nod_workspaces_do_dominio(uuid);
-- DROP FUNCTION nod_aceitar_convite(bytea, uuid, text, text);
-- DROP FUNCTION nod_criar_workspace(uuid, text, text, text, text, boolean);
-- DROP FUNCTION nod_ligar_conta_ao_workspace(uuid, uuid, text, text, text);
-- DROP FUNCTION nod_papel_no_workspace(uuid, uuid);
-- DELETE FROM dominios_admitidos WHERE origem = 'admin';
-- ALTER TABLE dominios_admitidos DROP CONSTRAINT dominios_admitidos_origem;
-- ALTER TABLE dominios_admitidos DROP COLUMN origem;
-- DROP TABLE eventos_workspace;
-- DROP TABLE convites;
-- DROP TRIGGER pessoas_viram_membros ON pessoas;
-- DROP FUNCTION nod_membro_ao_nascer();
-- DROP TABLE membros;
-- REVOKE UPDATE (ultimo_uso_em) ON conta_pessoas FROM nod_app;
-- ALTER TABLE conta_pessoas DROP COLUMN ultimo_uso_em;
-- ALTER TABLE tenants DROP COLUMN excluido_em;
-- ALTER TABLE tenants DROP COLUMN criado_em;
-- DROP INDEX tenants_endereco_unico;
-- ALTER TABLE tenants DROP CONSTRAINT tenants_endereco_formato;
-- ALTER TABLE tenants DROP COLUMN endereco;

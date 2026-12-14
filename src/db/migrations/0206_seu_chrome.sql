-- definido em 2026-12-14 (ADR-208, "O bot usa o Chrome da pessoa"): os Chromes que a pessoa conectou pela extensão do nod.
-- Uma linha por Chrome pareado: `hash` é o SHA-256 da chave que só a extensão guarda (o mesmo molde de maquina_tokens,
-- ADR-031: o escopo viaja na chave, o servidor só tem o hash). `usar` = "Os bots usam este Chrome" (a pessoa desliga sem
-- desconectar). `revogado_em` = "Desconectar": a chave para de valer na hora. Da pessoa, nunca da equipe: `privado`.
-- Só adição: tabela nova; o servidor antigo não a lê.
SET LOCAL lock_timeout = '5s';

CREATE TABLE seu_chrome_extensoes (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  nome text NOT NULL CONSTRAINT seu_chrome_extensoes_nome CHECK (char_length(btrim(nome)) BETWEEN 1 AND 80),
  plataforma text NOT NULL CONSTRAINT seu_chrome_extensoes_plataforma CHECK (plataforma IN ('darwin', 'win32', 'linux')),
  versao text NOT NULL CONSTRAINT seu_chrome_extensoes_versao CHECK (char_length(versao) BETWEEN 1 AND 20),
  hash bytea NOT NULL CONSTRAINT seu_chrome_extensoes_hash_tamanho CHECK (octet_length(hash) = 32),
  usar boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  visto_em timestamptz,
  revogado_em timestamptz
);
SELECT nod_escopar_tabela('seu_chrome_extensoes');
ALTER TABLE seu_chrome_extensoes ADD PRIMARY KEY (tenant_id, id);
ALTER TABLE seu_chrome_extensoes ADD CHECK (visibility = 'privado');
ALTER TABLE seu_chrome_extensoes ADD CONSTRAINT seu_chrome_extensoes_hash_unico UNIQUE (tenant_id, hash);
CREATE INDEX seu_chrome_extensoes_da_pessoa ON seu_chrome_extensoes (tenant_id, owner_id, criado_em DESC);

-- ROLLBACK:
-- -- Tabela nova, nada a referencia: apagá-la desfaz a migração (cada Chrome conectado precisa parear de novo).
-- DROP TABLE seu_chrome_extensoes;

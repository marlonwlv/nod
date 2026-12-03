-- definido em 2026-12-02 (ADA-338, ADR-200 "OAuth no app"): o state do OAuth de instalação do Slack passa a ser de uso
-- único, e o "Levar ao Slack" pelo app do Mac e do Windows ganha a volta por loopback com troca com prova (o mesmo
-- desenho do Google no app, ADR-157 §3).
--
-- `slack_oauth_estados`: uma linha por link de consentimento emitido. `nonce_hash` é o SHA-256 do nonce que vai no state
-- assinado; o retorno do Slack só vale se consumir a linha (`usado_em` nulo → agora), então um state reaproveitado é
-- recusado mesmo dentro dos 10 min. No modo `app`, o retorno não instala nada: guarda o `code` do Slack cifrado com uma
-- chave derivada do client secret do app (`code_cifrado`) e entrega ao loopback um código nosso de uso único
-- (`codigo_hash`, 60 s); só a troca com a prova (SHA-256 = `desafio`) do processo principal do app instala.
-- Só adição: tabela nova, vazia; o código anterior não a lê.
SET LOCAL lock_timeout = '5s';

CREATE TABLE slack_oauth_estados (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  app_id uuid NOT NULL,
  nonce_hash bytea NOT NULL,
  modo text NOT NULL,
  desafio text,
  expira_em timestamptz NOT NULL,
  usado_em timestamptz,
  codigo_hash bytea,
  code_cifrado text,
  codigo_expira_em timestamptz,
  trocado_em timestamptz,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT slack_oauth_estados_modo CHECK (modo IN ('web', 'app')),
  CONSTRAINT slack_oauth_estados_nonce CHECK (octet_length(nonce_hash) = 32),
  CONSTRAINT slack_oauth_estados_codigo CHECK (codigo_hash IS NULL OR octet_length(codigo_hash) = 32),
  CONSTRAINT slack_oauth_estados_desafio CHECK ((modo = 'app') = (desafio IS NOT NULL) AND (desafio IS NULL OR desafio ~ '^[A-Za-z0-9_-]{43}$')),
  CONSTRAINT slack_oauth_estados_code CHECK (code_cifrado IS NULL OR char_length(code_cifrado) <= 2000)
);
SELECT nod_escopar_tabela('slack_oauth_estados');
ALTER TABLE slack_oauth_estados ADD PRIMARY KEY (tenant_id, id);
ALTER TABLE slack_oauth_estados ADD FOREIGN KEY (tenant_id, app_id) REFERENCES slack_apps (tenant_id, id);
ALTER TABLE slack_oauth_estados ADD CONSTRAINT slack_oauth_estados_nonce_unico UNIQUE (tenant_id, nonce_hash);
CREATE UNIQUE INDEX slack_oauth_estados_codigo_unico ON slack_oauth_estados (tenant_id, codigo_hash) WHERE codigo_hash IS NOT NULL;
CREATE INDEX slack_oauth_estados_velhos ON slack_oauth_estados (tenant_id, app_id, criado_em);

-- ROLLBACK:
-- SET LOCAL lock_timeout = '5s';
-- DROP TABLE IF EXISTS slack_oauth_estados;

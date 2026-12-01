-- definido em 2026-12-01 (ADA-318, ADR-200): o bot do time dentro do Slack. Um app do Slack por bot; cada DM e cada
-- thread do Slack vira uma conversa própria do bot; o acesso (quem fala e onde) fica separado das pessoas do nod.
-- Tudo atrás da flag `canal.slack` (desligada): as tabelas nascem vazias e o código anterior não as lê.
--
-- `slack_apps`: um vivo por bot (índice único parcial). `hash` é o SHA-256 do token `sk_` do endereço de eventos
-- (bytea de 32, comparado em tempo constante no Node, como a 0130); os segredos do Slack (client secret, signing secret,
-- xoxb) moram no cofre (ADR-195), nunca aqui. `team_id`/`app_id`/`bot_user_id` chegam na instalação.
-- `slack_canais` e `slack_pessoas`: os canais e as pessoas do Slack liberados (Opção A, D1).
-- `slack_threads`: (app, canal, thread) → a conversa do bot; o UNIQUE garante uma conversa por thread sob concorrência.
-- `slack_eventos`: o `event_id` do Slack; o UNIQUE é o dedupe dos reenvios (X-Slack-Retry-Num). A poda (72 h) é do repo.
-- Só adição: tabelas novas.
SET LOCAL lock_timeout = '5s';

CREATE TABLE slack_apps (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  agente_id uuid NOT NULL,
  estado text NOT NULL DEFAULT 'criando',
  hash bytea NOT NULL,
  prefixo text NOT NULL,
  app_id text,
  team_id text,
  team_nome text,
  bot_user_id text,
  client_id text,
  instalado_por text,
  escopos text[] NOT NULL DEFAULT '{}',
  quem_fala text NOT NULL DEFAULT 'so_eu',
  onde_fala text NOT NULL DEFAULT 'workspace',
  modo_resposta text NOT NULL DEFAULT 'so_mencoes',
  pedido_admin_em timestamptz,
  ultimo_evento_em timestamptz,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  removido_em timestamptz,
  CONSTRAINT slack_apps_estado CHECK (estado IN ('criando', 'aguardando_instalacao', 'pendente_admin', 'conectado', 'removido_no_slack', 'negado', 'erro')),
  CONSTRAINT slack_apps_quem_fala CHECK (quem_fala IN ('time', 'escolhidas', 'so_eu')),
  CONSTRAINT slack_apps_onde_fala CHECK (onde_fala IN ('workspace', 'alguns_canais')),
  CONSTRAINT slack_apps_modo CHECK (modo_resposta IN ('so_mencoes', 'seguir_thread')),
  CONSTRAINT slack_apps_hash_tamanho CHECK (octet_length(hash) = 32),
  CONSTRAINT slack_apps_prefixo_curto CHECK (length(prefixo) = 8),
  CONSTRAINT slack_apps_ids_curtos CHECK (
    (app_id IS NULL OR char_length(app_id) <= 40) AND (team_id IS NULL OR char_length(team_id) <= 40)
    AND (bot_user_id IS NULL OR char_length(bot_user_id) <= 40) AND (client_id IS NULL OR char_length(client_id) <= 80)
    AND (instalado_por IS NULL OR char_length(instalado_por) <= 40) AND (team_nome IS NULL OR char_length(team_nome) <= 200)),
  CONSTRAINT slack_apps_escopos CHECK (cardinality(escopos) <= 40)
);
SELECT nod_escopar_tabela('slack_apps');
ALTER TABLE slack_apps ADD PRIMARY KEY (tenant_id, id);
ALTER TABLE slack_apps ADD FOREIGN KEY (tenant_id, agente_id) REFERENCES agentes (tenant_id, id);
ALTER TABLE slack_apps ADD CONSTRAINT slack_apps_hash_unico UNIQUE (tenant_id, hash);
CREATE UNIQUE INDEX slack_apps_um_vivo ON slack_apps (tenant_id, agente_id) WHERE removido_em IS NULL;

CREATE TABLE slack_canais (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  app_id uuid NOT NULL,
  canal_id text NOT NULL,
  nome text NOT NULL,
  privado boolean NOT NULL DEFAULT false,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT slack_canais_ids CHECK (char_length(canal_id) BETWEEN 1 AND 40 AND char_length(nome) BETWEEN 1 AND 200)
);
SELECT nod_escopar_tabela('slack_canais');
ALTER TABLE slack_canais ADD PRIMARY KEY (tenant_id, id);
ALTER TABLE slack_canais ADD FOREIGN KEY (tenant_id, app_id) REFERENCES slack_apps (tenant_id, id);
ALTER TABLE slack_canais ADD CONSTRAINT slack_canais_um_por_app UNIQUE (tenant_id, app_id, canal_id);

CREATE TABLE slack_pessoas (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  app_id uuid NOT NULL,
  slack_user_id text NOT NULL,
  nome text NOT NULL,
  pessoa_nod_id uuid,
  liberada_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT slack_pessoas_ids CHECK (char_length(slack_user_id) BETWEEN 1 AND 40 AND char_length(nome) BETWEEN 1 AND 200)
);
SELECT nod_escopar_tabela('slack_pessoas');
ALTER TABLE slack_pessoas ADD PRIMARY KEY (tenant_id, id);
ALTER TABLE slack_pessoas ADD FOREIGN KEY (tenant_id, app_id) REFERENCES slack_apps (tenant_id, id);
ALTER TABLE slack_pessoas ADD CONSTRAINT slack_pessoas_uma_por_app UNIQUE (tenant_id, app_id, slack_user_id);

CREATE TABLE slack_threads (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  app_id uuid NOT NULL,
  canal_id text NOT NULL,
  chave_thread text NOT NULL,
  conversa_id uuid NOT NULL,
  dm boolean NOT NULL,
  canal_nome text,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT slack_threads_ids CHECK (char_length(canal_id) BETWEEN 1 AND 40 AND char_length(chave_thread) BETWEEN 1 AND 40
    AND (canal_nome IS NULL OR char_length(canal_nome) <= 200))
);
SELECT nod_escopar_tabela('slack_threads');
ALTER TABLE slack_threads ADD PRIMARY KEY (tenant_id, id);
ALTER TABLE slack_threads ADD FOREIGN KEY (tenant_id, app_id) REFERENCES slack_apps (tenant_id, id);
ALTER TABLE slack_threads ADD FOREIGN KEY (tenant_id, conversa_id) REFERENCES conversas (tenant_id, id);
ALTER TABLE slack_threads ADD CONSTRAINT slack_threads_uma_por_thread UNIQUE (tenant_id, app_id, canal_id, chave_thread);
CREATE UNIQUE INDEX slack_threads_por_conversa ON slack_threads (tenant_id, conversa_id);

CREATE TABLE slack_eventos (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  app_id uuid NOT NULL,
  event_id text NOT NULL,
  em timestamptz NOT NULL DEFAULT clock_timestamp(),
  desfecho text NOT NULL,
  turno_id uuid,
  -- Quem escreveu, só no pedido de liberação (o cartão C2 da dona mostra quem pediu).
  quem text,
  CONSTRAINT slack_eventos_quem CHECK (quem IS NULL OR quem ~ '^[A-Z0-9]{2,40}$'),
  CONSTRAINT slack_eventos_desfecho CHECK (desfecho IN ('rodou', 'ignorado', 'fila_cheia', 'pedir_liberacao', 'canal_fora', 'desconectado')),
  CONSTRAINT slack_eventos_id CHECK (char_length(event_id) BETWEEN 1 AND 100)
);
SELECT nod_escopar_tabela('slack_eventos');
ALTER TABLE slack_eventos ADD PRIMARY KEY (tenant_id, id);
ALTER TABLE slack_eventos ADD FOREIGN KEY (tenant_id, app_id) REFERENCES slack_apps (tenant_id, id);
ALTER TABLE slack_eventos ADD CONSTRAINT slack_eventos_dedupe UNIQUE (tenant_id, app_id, event_id);
CREATE INDEX slack_eventos_recentes ON slack_eventos (tenant_id, app_id, em DESC);

-- ROLLBACK:
-- SET LOCAL lock_timeout = '5s';
-- DROP TABLE IF EXISTS slack_eventos;
-- DROP TABLE IF EXISTS slack_threads;
-- DROP TABLE IF EXISTS slack_pessoas;
-- DROP TABLE IF EXISTS slack_canais;
-- DROP TABLE IF EXISTS slack_apps;

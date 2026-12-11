-- definido em 2026-12-10 (ADR-205, fase 1): a Autonomia do quadro mede quanto do processo sai sem a pessoa.
-- - `autonomia_casos`: uma linha por tarefa que terminou depois de ter andado. `sequencia` é a enésima vez que a tarefa
--   terminou (reabrir e terminar de novo é outro caso); o UNIQUE impede contar duas vezes numa retomada. Só ids, enum e
--   relógio: nenhum texto livre (ADR-004).
-- - `autonomia_periodos`: os contadores de cada período do balanço. A escrita soma na linha (upsert por quadro e
--   início); a leitura da faixa é uma linha, sem agregação (a lição da saturação do banco em 2026-11).
-- A cadência do balanço (`quadros.cadencia`) é jsonb; nulo = o padrão (toda semana, na sexta).
-- Só adição: o servidor antigo no ar não lê nem escreve nada disto.
SET LOCAL lock_timeout = '5s';

CREATE TABLE autonomia_casos (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  quadro_id uuid NOT NULL,
  tarefa_id uuid NOT NULL,
  sequencia integer NOT NULL CHECK (sequencia >= 1),
  resultado text NOT NULL CHECK (resultado IN ('sozinha', 'conferida', 'corrigida', 'falhou')),
  agente_id uuid,
  periodo_inicio timestamptz NOT NULL,
  terminado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  corrigido_em timestamptz
);
SELECT nod_escopar_tabela('autonomia_casos');
ALTER TABLE autonomia_casos ADD PRIMARY KEY (tenant_id, id);
ALTER TABLE autonomia_casos ADD FOREIGN KEY (tenant_id, quadro_id) REFERENCES quadros (tenant_id, id) ON DELETE CASCADE;
CREATE UNIQUE INDEX autonomia_casos_da_tarefa ON autonomia_casos (tenant_id, tarefa_id, sequencia);
-- A lista do painel: os casos do período em curso, do mais novo ao mais antigo.
CREATE INDEX autonomia_casos_do_quadro ON autonomia_casos (tenant_id, quadro_id, terminado_em DESC);

CREATE TABLE autonomia_periodos (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  quadro_id uuid NOT NULL,
  inicio timestamptz NOT NULL,
  fim timestamptz NOT NULL,
  sozinhas integer NOT NULL DEFAULT 0 CHECK (sozinhas >= 0),
  conferidas integer NOT NULL DEFAULT 0 CHECK (conferidas >= 0),
  corrigidas integer NOT NULL DEFAULT 0 CHECK (corrigidas >= 0),
  falharam integer NOT NULL DEFAULT 0 CHECK (falharam >= 0),
  CHECK (fim > inicio)
);
SELECT nod_escopar_tabela('autonomia_periodos');
ALTER TABLE autonomia_periodos ADD PRIMARY KEY (tenant_id, id);
ALTER TABLE autonomia_periodos ADD FOREIGN KEY (tenant_id, quadro_id) REFERENCES quadros (tenant_id, id) ON DELETE CASCADE;
CREATE UNIQUE INDEX autonomia_periodos_do_quadro ON autonomia_periodos (tenant_id, quadro_id, inicio);

ALTER TABLE quadros ADD COLUMN cadencia jsonb;

-- O sinal "a pessoa decidiu um pedido desta tarefa": o índice que existe (0157) só cobre as decisões abertas.
CREATE INDEX decisoes_decididas_da_tarefa ON decisoes (tenant_id, tarefa_id) WHERE tarefa_id IS NOT NULL AND estado = 'decidida';

-- ROLLBACK:
-- SET LOCAL lock_timeout = '5s';
-- DROP INDEX decisoes_decididas_da_tarefa;
-- ALTER TABLE quadros DROP COLUMN cadencia;
-- DROP TABLE autonomia_periodos;
-- DROP TABLE autonomia_casos;

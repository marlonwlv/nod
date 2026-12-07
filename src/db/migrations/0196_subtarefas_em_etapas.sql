-- definido em 2026-12-04 (ADR-202, regras 2 e 3 do REA da issue do Multica): subtarefas em etapas e bloqueios.
--
-- - mae_id: a tarefa-mãe (um nível só: a subtarefa não tem subtarefas; o domínio confere). Zera sozinho quando a mãe sai
--   (SET NULL só da coluna, PG ≥ 15).
-- - etapa: a etapa da subtarefa na mãe (1, 2, 3…). A etapa N espera as de número menor terminarem (a tarefa aberta mostra
--   "começa quando a etapa N−1 terminar"); nula = etapa 1.
-- - bloqueada_por: os bloqueios marcados à mão ("Começa quando estas terminarem"); os da etapa vêm da ordem das etapas e
--   não ficam aqui. O status não muda sozinho (o Multica também não muda).
--
-- Só adição: o servidor antigo não lê as colunas novas (o default cobre o insert dele).
SET LOCAL lock_timeout = '5s';

ALTER TABLE quadro_tarefas
  ADD COLUMN mae_id uuid,
  ADD COLUMN etapa smallint CHECK (etapa BETWEEN 1 AND 20),
  ADD COLUMN bloqueada_por uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE quadro_tarefas ADD CONSTRAINT quadro_tarefa_mae_fk FOREIGN KEY (tenant_id, mae_id)
  REFERENCES quadro_tarefas (tenant_id, id) ON DELETE SET NULL (mae_id) NOT VALID;
ALTER TABLE quadro_tarefas VALIDATE CONSTRAINT quadro_tarefa_mae_fk;
CREATE INDEX quadro_tarefas_subtarefas ON quadro_tarefas (tenant_id, mae_id) WHERE mae_id IS NOT NULL;

-- ROLLBACK:
-- SET LOCAL lock_timeout = '5s';
-- DROP INDEX quadro_tarefas_subtarefas;
-- ALTER TABLE quadro_tarefas DROP CONSTRAINT quadro_tarefa_mae_fk;
-- ALTER TABLE quadro_tarefas DROP COLUMN bloqueada_por, DROP COLUMN etapa, DROP COLUMN mae_id;

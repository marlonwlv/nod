-- definido em 2026-12-04 (ADR-202, regra 8 do REA da issue do Multica): a tarefa marcada como duplicada de outra. Ela fica
-- Cancelada com o vínculo (a tarefa aberta mostra a faixa "Duplicada de NOD-510 …" e a original lista as duplicadas);
-- sair de Cancelado tira a marca (o domínio zera o campo).
--
-- O vínculo zera sozinho quando a original some (SET NULL só da coluna, PG ≥ 15). Só adição: o servidor antigo não lê a
-- coluna nova, e a FK nasce NOT VALID + VALIDATE sobre a coluna nova (toda nula).
SET LOCAL lock_timeout = '5s';

ALTER TABLE quadro_tarefas ADD COLUMN duplicada_de uuid;
ALTER TABLE quadro_tarefas ADD CONSTRAINT quadro_tarefa_duplicada_fk FOREIGN KEY (tenant_id, duplicada_de)
  REFERENCES quadro_tarefas (tenant_id, id) ON DELETE SET NULL (duplicada_de) NOT VALID;
ALTER TABLE quadro_tarefas VALIDATE CONSTRAINT quadro_tarefa_duplicada_fk;
CREATE INDEX quadro_tarefas_duplicadas ON quadro_tarefas (tenant_id, duplicada_de) WHERE duplicada_de IS NOT NULL;

-- ROLLBACK:
-- SET LOCAL lock_timeout = '5s';
-- DROP INDEX quadro_tarefas_duplicadas;
-- ALTER TABLE quadro_tarefas DROP CONSTRAINT quadro_tarefa_duplicada_fk;
-- ALTER TABLE quadro_tarefas DROP COLUMN duplicada_de;

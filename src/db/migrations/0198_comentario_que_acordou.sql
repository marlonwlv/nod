-- definido em 2026-12-04 (ADR-203, regras 2 e 3): o comentário do sistema que acordou o responsável (a etapa fechou, os
-- bloqueios terminaram). A tarefa aberta o mostra como "nod" com o relógio e "acordou Dante"; a marca também evita acordar
-- duas vezes pela mesma etapa.
--
-- Só adição: o servidor antigo não lê a coluna nova (o default cobre o insert dele).
SET LOCAL lock_timeout = '5s';

ALTER TABLE quadro_comentarios ADD COLUMN despertou boolean NOT NULL DEFAULT false;

-- ROLLBACK:
-- SET LOCAL lock_timeout = '5s';
-- ALTER TABLE quadro_comentarios DROP COLUMN despertou;

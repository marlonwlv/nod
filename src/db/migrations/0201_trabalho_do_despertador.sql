-- definido em 2026-12-04 (ADR-202, regra 1): o trabalho da tarefa que um despertador abriu tem a origem própria
-- (`despertador`), para o Registro de execução dizer "despertador" (e não "nova tentativa") e a linha dos turnos sem
-- novidade dizer de onde vieram. O servidor antigo nunca grava a origem nova; ler, ele lê como texto.
SET LOCAL lock_timeout = '5s';

ALTER TABLE quadro_execucoes DROP CONSTRAINT quadro_execucoes_origem_check;
ALTER TABLE quadro_execucoes ADD CONSTRAINT quadro_execucoes_origem_check
  CHECK (origem IN ('inicio', 'resposta', 'comentario', 'repetir', 'automatica', 'recado', 'despertador')) NOT VALID;
ALTER TABLE quadro_execucoes VALIDATE CONSTRAINT quadro_execucoes_origem_check;

-- ROLLBACK:
-- SET LOCAL lock_timeout = '5s';
-- UPDATE quadro_execucoes SET origem = 'automatica' WHERE origem = 'despertador';
-- ALTER TABLE quadro_execucoes DROP CONSTRAINT quadro_execucoes_origem_check;
-- ALTER TABLE quadro_execucoes ADD CONSTRAINT quadro_execucoes_origem_check
--   CHECK (origem IN ('inicio', 'resposta', 'comentario', 'repetir', 'automatica', 'recado'));

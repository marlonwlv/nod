-- definido em 2026-12-04 (ADR-202, regra 10 do REA da issue do Multica): seguir a tarefa em dois níveis. A chave é a
-- pessoa (uuid em texto) e o valor, "tudo" (os avisos de sempre e cada comentário de bot), "importante" (os avisos de
-- sempre: o padrão de quem não escolheu) ou "nao" (só o que precisa da pessoa: a pergunta). A tarefa aberta mostra
-- "Seguindo" e "Você e mais N seguem".
--
-- Só adição: o servidor antigo não lê a coluna nova (o default cobre o insert dele).
SET LOCAL lock_timeout = '5s';

ALTER TABLE quadro_tarefas ADD COLUMN seguir jsonb NOT NULL DEFAULT '{}'::jsonb;

-- ROLLBACK:
-- SET LOCAL lock_timeout = '5s';
-- ALTER TABLE quadro_tarefas DROP COLUMN seguir;

-- definido em 2026-12-04 (P2b do Paper "Tarefa aberta · a partir do Multica"): a pergunta do bot na tarefa leva as
-- respostas prontas (até 4, a recomendada em primeiro), como o pedir_a_pessoa do chat. A tela as mostra presas acima do
-- campo enquanto a tarefa espera a pessoa. Nulo = a pergunta não tem opções (ou não há pergunta). O servidor antigo não
-- lê nem grava a coluna.
SET LOCAL lock_timeout = '5s';

ALTER TABLE quadro_tarefas ADD COLUMN IF NOT EXISTS pergunta_opcoes jsonb
  CHECK (pergunta_opcoes IS NULL OR (jsonb_typeof(pergunta_opcoes) = 'object' AND jsonb_typeof(pergunta_opcoes -> 'opcoes') = 'array'));

-- ROLLBACK:
-- SET LOCAL lock_timeout = '5s';
-- ALTER TABLE quadro_tarefas DROP COLUMN IF EXISTS pergunta_opcoes;

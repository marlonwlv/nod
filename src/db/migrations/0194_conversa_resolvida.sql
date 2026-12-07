-- definido em 2026-12-04 (ADR-203, regra 7 do REA da issue do Multica): a thread de comentários da tarefa pode ser dada
-- como resolvida. A tarefa aberta recolhe a thread resolvida numa barra ("Conversa resolvida “…” · 4 respostas") e a
-- reabre no clique; a pessoa e os bots resolvem e reabrem (o resolved_at do Multica). Só na raiz da thread.
--
-- Só adição: o servidor antigo no ar não lê a coluna nova (nula = aberta, o comportamento de antes).
SET LOCAL lock_timeout = '5s';

ALTER TABLE quadro_comentarios ADD COLUMN resolvida_em timestamptz;

-- ROLLBACK:
-- SET LOCAL lock_timeout = '5s';
-- ALTER TABLE quadro_comentarios DROP COLUMN resolvida_em;

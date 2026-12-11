-- definido em 2026-12-10 (ADR-205, emenda 3): o cartão "o balanço fechou" em Sua vez é derivado da linha do período que
-- já fechou; a pessoa o tira da tela, e essa marca mora na própria linha. Nulo = ainda à vista.
-- Só adição: o servidor antigo no ar não lê nem escreve a coluna.
SET LOCAL lock_timeout = '5s';

ALTER TABLE autonomia_periodos ADD COLUMN dispensado_em timestamptz;

-- ROLLBACK:
-- SET LOCAL lock_timeout = '5s';
-- ALTER TABLE autonomia_periodos DROP COLUMN dispensado_em;

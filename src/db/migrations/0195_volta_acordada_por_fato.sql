-- definido em 2026-12-07 (XUM-45, "Espera de CI sem intervenção", recorte aprovado pelo Marlon): a volta por evento que o
-- varredor acordou porque o fato aconteceu (a CI do PR terminou, o PR mergeou, ficou com conflito, a outra tarefa chegou)
-- trouxe novidade. O alarme de três voltas sem novidade (ADR-099 §5) contava essas voltas como "nada novo" quando o bot
-- marcava a próxima (corrigiu, empurrou e esperou a CI de novo): uma espera de CI legítima virava decisão da pessoa.
--
-- `acordou_por_fato_em` é gravado só pelo varredor e só quando o fato aconteceu; o prazo máximo (24 h), a folga da CI sem
-- nenhum check e o "Acordar agora" da tela não o gravam, e continuam contando no alarme.
--
-- Só adição: o código anterior não lê a coluna (nula para todas as voltas de antes).
SET LOCAL lock_timeout = '5s';

ALTER TABLE turnos ADD COLUMN acordou_por_fato_em timestamptz;

-- ROLLBACK:
-- SET LOCAL lock_timeout = '5s';
-- ALTER TABLE turnos DROP COLUMN acordou_por_fato_em;

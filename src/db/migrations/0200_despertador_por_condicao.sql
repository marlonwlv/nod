-- definido em 2026-12-04 (ADR-202, regra 1, fase 2): o despertador por condição (o "Acontecer" do Paper T3). Ele acorda
-- quando a condição passa a valer: o PR da tarefa passou nos testes (`pr_ci_ok`), foi mergeado (`pr_mergeado`), ficou com
-- conflito (`pr_conflito`) ou a tarefa entrou numa coluna (`status:<coluna>`). `vale`: uma vez (apaga ao disparar) ou sempre
-- que acontecer (de novo a cada vez que volta a valer). `ate` é o prazo; `ao_vencer`: acorda (dispara com o aviso do prazo)
-- ou encerra (apaga em silêncio). `ultimo`: o valor da condição na volta anterior (dispara na passagem de falso a verdadeiro).
-- Só adição: a 0199 ainda não foi para a main; o servidor antigo não lê a tabela.
SET LOCAL lock_timeout = '5s';

ALTER TABLE quadro_despertadores DROP CONSTRAINT quadro_despertadores_tipo_check;
ALTER TABLE quadro_despertadores ADD CONSTRAINT quadro_despertadores_tipo_check CHECK (tipo IN ('horario', 'repeticao', 'condicao'));
ALTER TABLE quadro_despertadores
  ADD COLUMN condicao text CHECK (condicao IS NULL OR condicao IN ('pr_ci_ok', 'pr_mergeado', 'pr_conflito') OR condicao ~ '^status:[a-z0-9_-]{1,60}$'),
  ADD COLUMN vale text NOT NULL DEFAULT 'uma_vez' CHECK (vale IN ('uma_vez', 'sempre')),
  ADD COLUMN ao_vencer text NOT NULL DEFAULT 'encerra' CHECK (ao_vencer IN ('acorda', 'encerra')),
  ADD COLUMN ultimo boolean NOT NULL DEFAULT false;
ALTER TABLE quadro_despertadores ADD CONSTRAINT quadro_despertador_condicao CHECK ((tipo = 'condicao') = (condicao IS NOT NULL));

-- ROLLBACK:
-- SET LOCAL lock_timeout = '5s';
-- DELETE FROM quadro_despertadores WHERE tipo = 'condicao';
-- ALTER TABLE quadro_despertadores DROP CONSTRAINT quadro_despertador_condicao;
-- ALTER TABLE quadro_despertadores DROP COLUMN ultimo, DROP COLUMN ao_vencer, DROP COLUMN vale, DROP COLUMN condicao;
-- ALTER TABLE quadro_despertadores DROP CONSTRAINT quadro_despertadores_tipo_check;
-- ALTER TABLE quadro_despertadores ADD CONSTRAINT quadro_despertadores_tipo_check CHECK (tipo IN ('horario', 'repeticao'));

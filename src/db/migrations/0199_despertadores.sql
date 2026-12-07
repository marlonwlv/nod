-- definido em 2026-12-04 (ADR-203, regra 1, fase 2): os despertadores da tarefa criados à parte (a volta marcada de um run
-- já aparecia como despertador, fase 1). Um despertador acorda o bot `agente_id` para fazer `pedido` na tarefa:
-- - `horario`: uma vez em `proximo_em`;
-- - `repeticao`: a cada `a_cada_min` minutos, até `ate` (nulo = sem fim), no máximo `teto` vezes (nulo = sem teto).
-- O laço do servidor (a cada minuto) dispara o que venceu: comentário do sistema na tarefa e o turno do bot (ou a carona no
-- turno que já espera). Disparar demais (8 vezes em 20 min) pausa com o motivo (`pausado`); "Retomar" tira a pausa.
-- `criado_por`: o bot que criou em nome da pessoa (o "criado por Dante, em seu nome"); nulo = a pessoa.
-- Só adição: o servidor antigo no ar não lê nem escreve esta tabela.
SET LOCAL lock_timeout = '5s';

CREATE TABLE quadro_despertadores (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tarefa_id uuid NOT NULL,
  agente_id uuid NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('horario', 'repeticao')),
  pedido text NOT NULL CHECK (length(pedido) BETWEEN 1 AND 500),
  a_cada_min integer CHECK (a_cada_min IS NULL OR a_cada_min BETWEEN 5 AND 10080),
  ate timestamptz,
  teto integer CHECK (teto IS NULL OR teto BETWEEN 1 AND 500),
  proximo_em timestamptz NOT NULL,
  disparos integer NOT NULL DEFAULT 0,
  recentes timestamptz[] NOT NULL DEFAULT '{}',
  pausado text CHECK (pausado IS NULL OR length(pausado) <= 120),
  criado_por uuid,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((tipo = 'repeticao') = (a_cada_min IS NOT NULL))
);
SELECT nod_escopar_tabela('quadro_despertadores');
ALTER TABLE quadro_despertadores ADD PRIMARY KEY (tenant_id, id);
ALTER TABLE quadro_despertadores ADD FOREIGN KEY (tenant_id, tarefa_id) REFERENCES quadro_tarefas (tenant_id, id) ON DELETE CASCADE;
CREATE INDEX quadro_despertadores_da_tarefa ON quadro_despertadores (tenant_id, tarefa_id);
-- O laço passa a cada minuto só pelo que pode disparar.
CREATE INDEX quadro_despertadores_vencendo ON quadro_despertadores (tenant_id, owner_id, proximo_em) WHERE pausado IS NULL;

-- ROLLBACK:
-- SET LOCAL lock_timeout = '5s';
-- DROP TABLE quadro_despertadores;

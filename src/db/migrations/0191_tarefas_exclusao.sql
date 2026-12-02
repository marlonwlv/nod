-- definido em 2026-12-02 (NOD-516): excluir tarefas do quadro pela conversa vira o card 'tarefas_exclusao' (a lista das
-- tarefas, um clique: Excluir / Agora não), como o 'quadro_exclusao' (0143). Só adição de valor de enum; o valor novo não
-- é usado nesta transação. O servidor antigo no ar não lê nem escreve o valor novo.
SET LOCAL lock_timeout = '5s';

ALTER TYPE kind_proposta ADD VALUE IF NOT EXISTS 'tarefas_exclusao';
ALTER TYPE tipo_decisao ADD VALUE IF NOT EXISTS 'tarefas_exclusao';

-- ROLLBACK:
-- -- Antes, apague as propostas/decisões 'tarefas_exclusao' (delete from decisoes where tipo = 'tarefas_exclusao';
-- -- delete from propostas where kind = 'tarefas_exclusao'): com alguma linha usando o valor, o cast falha e a transação
-- -- inteira volta. Rode o bloco numa transação só (`psql -1 -v ON_ERROR_STOP=1`). Padrão da 0135/0143.
-- DROP INDEX propostas_acesso_de_rotina_aberta;
-- ALTER TYPE kind_proposta RENAME TO kind_proposta_0191;
-- CREATE TYPE kind_proposta AS ENUM ('perfil', 'rotina', 'acesso', 'pasta', 'rotina_atualizacao', 'rotina_exclusao', 'bot', 'lote_bots', 'credencial', 'colunas_quadro', 'quadro_exclusao', 'app', 'importacao_linear', 'assumir_quadro', 'rotina_execucao', 'decisoes_exportacao');
-- ALTER TABLE propostas ALTER COLUMN kind TYPE kind_proposta USING kind::text::kind_proposta;
-- DROP TYPE kind_proposta_0191;
-- CREATE UNIQUE INDEX propostas_acesso_de_rotina_aberta
--   ON propostas (tenant_id, owner_id, agente_id, (payload->>'conector'))
--   WHERE kind = 'acesso' AND estado = 'pendente' AND payload ? 'rotinaId';
-- ALTER TYPE tipo_decisao RENAME TO tipo_decisao_0191;
-- CREATE TYPE tipo_decisao AS ENUM ('aprovacao', 'acesso', 'retomar_turno', 'gate_rotina', 'perfil', 'rotina', 'pergunta',
--   'falta_de_dado', 'permissao', 'rotina_atualizacao', 'rotina_exclusao', 'bot', 'lote_bots', 'credencial', 'colunas_quadro',
--   'quadro_exclusao', 'app', 'importacao_linear', 'assumir_quadro', 'rotina_execucao', 'decisoes_exportacao');
-- ALTER TABLE decisoes ALTER COLUMN tipo TYPE tipo_decisao USING tipo::text::tipo_decisao;
-- DROP TYPE tipo_decisao_0191;

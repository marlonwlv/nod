-- definido em 2026-12-01 (ADA-318, ADR-200): os códigos de erro do bot no Slack. `slack_so_compartilhado` (400): o
-- servidor do Mac não tem endereço público (D2). `slack_sem_config` (409): falta o App Configuration Token da pessoa (ou o
-- refresh foi recusado). `slack_recusou` (502): o Slack recusou a chamada. Sozinho nesta migração porque um valor novo de
-- enum não pode ser usado na mesma transação que o criou (como na 0131).
ALTER TYPE codigo_erro ADD VALUE IF NOT EXISTS 'slack_so_compartilhado';
ALTER TYPE codigo_erro ADD VALUE IF NOT EXISTS 'slack_sem_config';
ALTER TYPE codigo_erro ADD VALUE IF NOT EXISTS 'slack_recusou';

-- ROLLBACK:
-- -- codigo_erro não é tipo de coluna nem de função: basta recriar sem os valores (modelo da 0131).
-- ALTER TYPE codigo_erro RENAME TO codigo_erro_0190;
-- CREATE TYPE codigo_erro AS ENUM ('nao_encontrado', 'entrada_invalida', 'escopo_vazio', 'limite_atingido', 'nao_permitido',
--   'estado_invalido', 'executor_indisponivel', 'fuso_invalido', 'cron_sem_futuro', 'sala_tamanho', 'http_toca_dado_pessoal',
--   'env_placeholder_chave_nova', 'dono_imutavel', 'texto_vazio', 'conector_indisponivel', 'integracao_nao_configurada',
--   'integracao_autenticacao', 'nod_protegido', 'mudou_depois', 'cota_provisorio', 'webhook_so_compartilhado');
-- DROP TYPE codigo_erro_0190;

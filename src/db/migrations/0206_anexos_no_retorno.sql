-- definido em 2026-12-13 (XUM-88): o resultado da tarefa volta ao chat. A tarefa aberta por um pedido no chat anexa os
-- arquivos dela (PDF, imagem, vídeo) na fala final da própria tarefa, que mora na tela da tarefa e não aparece no chat.
-- O chat recebia só "Entregue · Ver" e a fala do bot dizendo "está anexado acima", sem anexo nenhum.
--
-- Agora o mesmo anexo (a mesma linha, sem copiar os bytes) aparece também na mensagem que fecha o pedido no chat:
-- `retorno_turno_id` é o turno do retorno do lote que vai levá-lo (gravado no fecho do lote) e `retorno_mensagem_id` é a
-- fala desse turno que o mostra (gravada no assentar). O anexo continua preso à fala da tarefa (`mensagem_id`) e ao card.
--
-- Os dois vínculos zeram sozinhos (SET NULL só da coluna, PG ≥ 15): apagar o turno ou a fala não leva o anexo.
-- Só adição: o código anterior não lê as colunas novas, e as FKs nascem NOT VALID + VALIDATE sobre colunas novas (nulas).
SET LOCAL lock_timeout = '5s';

ALTER TABLE anexos
  ADD COLUMN retorno_turno_id uuid,
  ADD COLUMN retorno_mensagem_id uuid;

ALTER TABLE anexos ADD CONSTRAINT anexo_retorno_turno_fk FOREIGN KEY (tenant_id, retorno_turno_id)
  REFERENCES turnos (tenant_id, id) ON DELETE SET NULL (retorno_turno_id) NOT VALID;
ALTER TABLE anexos VALIDATE CONSTRAINT anexo_retorno_turno_fk;
ALTER TABLE anexos ADD CONSTRAINT anexo_retorno_mensagem_fk FOREIGN KEY (tenant_id, retorno_mensagem_id)
  REFERENCES mensagens (tenant_id, id) ON DELETE SET NULL (retorno_mensagem_id) NOT VALID;
ALTER TABLE anexos VALIDATE CONSTRAINT anexo_retorno_mensagem_fk;

-- O assentar do retorno acha os anexos do turno; a leitura da conversa, os da fala; e o SET NULL das FKs.
CREATE INDEX anexos_do_retorno ON anexos (tenant_id, retorno_turno_id) WHERE retorno_turno_id IS NOT NULL;
CREATE INDEX anexos_na_fala_do_retorno ON anexos (tenant_id, retorno_mensagem_id) WHERE retorno_mensagem_id IS NOT NULL;

-- ROLLBACK:
-- -- O código anterior não lê as colunas; o anexo continua na fala da tarefa e no card (some do fechamento no chat).
-- SET LOCAL lock_timeout = '5s';
-- DROP INDEX anexos_na_fala_do_retorno;
-- DROP INDEX anexos_do_retorno;
-- ALTER TABLE anexos DROP CONSTRAINT anexo_retorno_mensagem_fk;
-- ALTER TABLE anexos DROP CONSTRAINT anexo_retorno_turno_fk;
-- ALTER TABLE anexos DROP COLUMN retorno_mensagem_id;
-- ALTER TABLE anexos DROP COLUMN retorno_turno_id;

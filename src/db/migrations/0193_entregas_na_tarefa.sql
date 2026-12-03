-- definido em 2026-12-03 (XUM-40): o que o bot entrega numa tarefa do quadro (vídeo, imagem, gif, PDF, markdown, zip) fica
-- guardado pelo próprio nod e ligado ao card, e não num branch do GitHub que some quando o branch é apagado.
--
-- É a mesma mídia do bot da ADR-126 (`anexos`, origem 'bot'): o `anexar_midia` sobe o arquivo da pasta do bot no turno, e o
-- `gerir_quadro comentar {anexos}` prende os arquivos ao card (`quadro_tarefa_id`) e ao comentário que os entregou
-- (`quadro_comentario_id`). A tela do card mostra as Entregas (player, miniatura, markdown renderizado, download) e o
-- comentário com os arquivos; os bytes saem por uma rota do card que confere a tarefa a cada leitura.
--
-- Os dois vínculos zeram sozinhos (SET NULL só da coluna, PG ≥ 15): apagar o card ou o comentário não leva o anexo, que
-- continua na fala do chat. O varredor da mídia solta (turno que não assentou) não apaga o que está preso a um card.
--
-- Só adição: o código anterior não lê as colunas novas, e a FK nasce NOT VALID + VALIDATE sobre colunas novas (todas nulas).
SET LOCAL lock_timeout = '5s';

ALTER TABLE anexos
  ADD COLUMN quadro_tarefa_id uuid,
  ADD COLUMN quadro_comentario_id uuid,
  ADD COLUMN entregue_em timestamptz;

-- Preso ao card: só a mídia do bot, sempre com o carimbo (o mesmo UPDATE grava os três). A volta não é exigida: o SET NULL
-- das FKs zera só a coluna da FK (o carimbo e o comentário ficam), e um CHECK de ida e volta fazia excluir a tarefa, o
-- quadro ou o bot com uma entrega falhar (revisão do PR #468; teste em tests/integration/entregas-na-tarefa.test.ts).
ALTER TABLE anexos ADD CONSTRAINT anexo_entrega CHECK (
  quadro_tarefa_id IS NULL OR (entregue_em IS NOT NULL AND origem = 'bot')) NOT VALID;
ALTER TABLE anexos VALIDATE CONSTRAINT anexo_entrega;

ALTER TABLE anexos ADD CONSTRAINT anexo_tarefa_fk FOREIGN KEY (tenant_id, quadro_tarefa_id)
  REFERENCES quadro_tarefas (tenant_id, id) ON DELETE SET NULL (quadro_tarefa_id) NOT VALID;
ALTER TABLE anexos VALIDATE CONSTRAINT anexo_tarefa_fk;
ALTER TABLE anexos ADD CONSTRAINT anexo_comentario_fk FOREIGN KEY (tenant_id, quadro_comentario_id)
  REFERENCES quadro_comentarios (tenant_id, id) ON DELETE SET NULL (quadro_comentario_id) NOT VALID;
ALTER TABLE anexos VALIDATE CONSTRAINT anexo_comentario_fk;

-- As Entregas do card (a leitura da tarefa aberta) e o SET NULL das FKs.
CREATE INDEX anexos_da_tarefa ON anexos (tenant_id, quadro_tarefa_id, entregue_em) WHERE quadro_tarefa_id IS NOT NULL;
CREATE INDEX anexos_do_comentario ON anexos (tenant_id, quadro_comentario_id) WHERE quadro_comentario_id IS NOT NULL;

-- ROLLBACK:
-- -- O código anterior não lê as colunas; o anexo continua na fala do chat (o vínculo com o card se perde).
-- DROP INDEX anexos_do_comentario;
-- DROP INDEX anexos_da_tarefa;
-- ALTER TABLE anexos DROP CONSTRAINT anexo_comentario_fk;
-- ALTER TABLE anexos DROP CONSTRAINT anexo_tarefa_fk;
-- ALTER TABLE anexos DROP CONSTRAINT anexo_entrega;
-- ALTER TABLE anexos DROP COLUMN entregue_em;
-- ALTER TABLE anexos DROP COLUMN quadro_comentario_id;
-- ALTER TABLE anexos DROP COLUMN quadro_tarefa_id;

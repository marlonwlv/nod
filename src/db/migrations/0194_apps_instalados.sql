-- definido em 2026-12-06 (ADA-351, passo 1 do estudo dos mods, ADR-164): o app de terceiro instalado pelo chat a partir de
-- um repositório público do GitHub ("instala o app dono/repo"). Ele vira uma página do bot como os apps de hoje
-- (apps_do_bot), com fonte 'pacote' e forma 'html': a tela do pacote roda no iframe sem rede do artefato (ADR-051).
--
-- pacote: o nod-pacote.json validado por lerPacote no momento da instalação (as telas inclusive); pacote_hash: o sha256 do
-- JSON canônico, o gatilho da ADR-164 para a atualização; pacote_repo: de onde veio (dono/repo[/pasta]).
-- permissoes_dadas: o que a pessoa permitiu, na faixa nativa da página (fora do iframe). Instalar não concede nada: nasce
-- vazio, e cada permissão pedida pelo pacote só vale depois do Permitir.
--
-- Só adição: o código anterior não lê as colunas novas nem grava fonte 'pacote'; os CHECKs de fonte e forma são trocados
-- por versões que aceitam também os valores novos.
SET LOCAL lock_timeout = '5s';

ALTER TABLE apps_do_bot
  ADD COLUMN pacote jsonb CHECK (pacote IS NULL OR jsonb_typeof(pacote) = 'object'),
  ADD COLUMN pacote_hash text CHECK (pacote_hash IS NULL OR pacote_hash ~ '^[0-9a-f]{64}$'),
  ADD COLUMN pacote_repo text CHECK (pacote_repo IS NULL OR length(pacote_repo) BETWEEN 3 AND 200),
  ADD COLUMN permissoes_dadas text[] NOT NULL DEFAULT '{}' CHECK (cardinality(permissoes_dadas) <= 30);

ALTER TABLE apps_do_bot DROP CONSTRAINT apps_do_bot_fonte_check;
ALTER TABLE apps_do_bot ADD CONSTRAINT apps_do_bot_fonte_check CHECK (fonte IN ('tarefas', 'conector', 'arquivo', 'bot', 'pacote'));
ALTER TABLE apps_do_bot DROP CONSTRAINT apps_do_bot_forma_check;
ALTER TABLE apps_do_bot ADD CONSTRAINT apps_do_bot_forma_check CHECK (forma IN ('lista', 'quadro', 'painel', 'doc', 'html'));
-- O app de pacote sempre leva o pacote e o hash, e só ele os leva.
ALTER TABLE apps_do_bot ADD CONSTRAINT apps_do_bot_app_de_pacote CHECK ((fonte = 'pacote') = (pacote IS NOT NULL AND pacote_hash IS NOT NULL AND forma = 'html'));

-- ROLLBACK:
-- -- O código anterior não conhece fonte 'pacote': os apps instalados saem antes de os CHECKs antigos voltarem (o dado de
-- -- origem é o repositório público, que continua lá).
-- SET LOCAL lock_timeout = '5s';
-- DELETE FROM apps_do_bot WHERE fonte = 'pacote';
-- ALTER TABLE apps_do_bot DROP CONSTRAINT apps_do_bot_app_de_pacote;
-- ALTER TABLE apps_do_bot DROP CONSTRAINT apps_do_bot_forma_check;
-- ALTER TABLE apps_do_bot ADD CONSTRAINT apps_do_bot_forma_check CHECK (forma IN ('lista', 'quadro', 'painel', 'doc'));
-- ALTER TABLE apps_do_bot DROP CONSTRAINT apps_do_bot_fonte_check;
-- ALTER TABLE apps_do_bot ADD CONSTRAINT apps_do_bot_fonte_check CHECK (fonte IN ('tarefas', 'conector', 'arquivo', 'bot'));
-- ALTER TABLE apps_do_bot DROP COLUMN permissoes_dadas;
-- ALTER TABLE apps_do_bot DROP COLUMN pacote_repo;
-- ALTER TABLE apps_do_bot DROP COLUMN pacote_hash;
-- ALTER TABLE apps_do_bot DROP COLUMN pacote;

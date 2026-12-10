-- definido em 2026-12-09 (XUM-45, "Espera de CI sem intervenção", modelo do T3 Code aprovado pelo Marlon): o PR que um bot
-- vigia. A vigia é da task (ou da conversa, no turno sem task), não do card do quadro: `vigiar_pr` grava a linha e o laço
-- de fundo lê o PR (CI, conflito, merge, reviews e comentários) e acorda o bot na mesma sessão quando algo muda. Ela
-- sobrevive aos pushes e só acaba com `parar_de_vigiar_pr` (ou o Parar), o merge ou o fechamento do PR, a task parada pela
-- pessoa, 10 acordadas seguidas só por comentário (o freio de laço entre bots do T3), 7 dias sem mudança ou o PR que a
-- credencial do servidor não lê na primeira leitura (`sem_acesso`: não existe, número errado, repo de fora). `desligada`: o
-- laço deixou de ler a conta (NOD_PRS_VIGIADOS=0, o tenant saiu da trava) e o boot encerra as vigias que ficariam presas.
--
-- `segura`: a vigia mantém a task esperando (a CI ainda roda, ou `ate = 'merge'`); sem isso a task fica como terminou e
-- só volta quando algo muda. `novidades`: o que mudou e ainda não foi entregue (havia um turno vivo na cadeia).
--
-- Só adição: o servidor antigo não lê a tabela.
SET LOCAL lock_timeout = '5s';

CREATE TABLE prs_vigiados (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  agente_id uuid NOT NULL,
  conversa_id uuid NOT NULL,
  trabalho_id uuid,
  -- o turno que pediu a vigia (quem acorda é o último turno da task, ou da conversa do bot sem task).
  turno_raiz_id uuid NOT NULL,
  url text NOT NULL CHECK (char_length(url) <= 300),
  repo text NOT NULL CHECK (repo ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
  numero integer NOT NULL CHECK (numero > 0),
  ate text NOT NULL DEFAULT 'checks' CHECK (ate IN ('checks', 'merge')),
  motivo text NOT NULL CHECK (char_length(motivo) BETWEEN 1 AND 300),
  linha_base boolean NOT NULL DEFAULT true,
  estado text CHECK (estado IS NULL OR estado IN ('aberto', 'mergeado', 'fechado')),
  head_sha text CHECK (head_sha IS NULL OR char_length(head_sha) <= 64),
  conflito boolean,
  checks_pendentes boolean NOT NULL DEFAULT false,
  ci_contada boolean NOT NULL DEFAULT false,
  falhados text[] NOT NULL DEFAULT '{}',
  observacoes_ate timestamptz,
  observacoes_ids text[] NOT NULL DEFAULT '{}',
  so_comentario integer NOT NULL DEFAULT 0 CHECK (so_comentario >= 0),
  segura boolean NOT NULL DEFAULT true,
  novidades jsonb,
  criado_em timestamptz NOT NULL DEFAULT now(),
  lido_em timestamptz,
  mudou_em timestamptz NOT NULL DEFAULT now(),
  encerrado_em timestamptz,
  motivo_fim text CHECK (motivo_fim IS NULL OR motivo_fim IN ('parada', 'mergeado', 'fechado', 'esgotou', 'prazo', 'task_parada', 'sem_acesso', 'desligada')),
  CONSTRAINT pr_vigiado_fim CHECK ((encerrado_em IS NULL) = (motivo_fim IS NULL))
);
SELECT nod_escopar_tabela('prs_vigiados');
ALTER TABLE prs_vigiados ADD PRIMARY KEY (tenant_id, id);
ALTER TABLE prs_vigiados ADD FOREIGN KEY (tenant_id, turno_raiz_id) REFERENCES turnos (tenant_id, id) ON DELETE CASCADE;

-- Uma vigia ativa por PR em cada task (ou na conversa do bot, sem task): vigiar de novo atualiza a que existe.
CREATE UNIQUE INDEX prs_vigiados_ativo_por_alvo ON prs_vigiados (tenant_id, agente_id, (coalesce(trabalho_id, conversa_id)), (lower(repo)), numero) WHERE encerrado_em IS NULL;
-- O laço lê as ativas da pessoa; os fatos do trabalho leem as que seguram a task.
CREATE INDEX prs_vigiados_ativos ON prs_vigiados (tenant_id, owner_id) WHERE encerrado_em IS NULL;
CREATE INDEX prs_vigiados_por_trabalho ON prs_vigiados (tenant_id, trabalho_id) WHERE encerrado_em IS NULL;

-- ROLLBACK:
-- SET LOCAL lock_timeout = '5s';
-- DROP TABLE prs_vigiados;

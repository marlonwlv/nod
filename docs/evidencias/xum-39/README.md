# XUM-39 — carregamento do quadro

Em investigação. Baseline: `522598f2`, origin/main no início do ensaio.

Plano de commits:
1. Instrumentar um banco efêmero com 50/500/2000 tarefas, dez comentários, três trabalhos, uma retomada e seis movimentos por tarefa; medir HTTP, SQL e Chrome real.
2. Corrigir somente gargalos demonstrados e preservar DTO, escopo/RLS e comportamento; testes de regressão e crescimento estrutural.
3. Repetir as medidas no mesmo banco, registrar limitações, revisar e gravar evidência do app.

Áreas: scripts/carga-quadro, montagem de quadro e consultas que o perfil demonstrar caras. Sem alteração planejada no painel do card (XUM-38), sem copiar commits de outra frente. Nenhuma ação nova, migração ou mudança de permissão prevista. Riscos: semântica de cadeias retomadas, custo de consultas sob RLS, variação de CPU da máquina compartilhada. Não inferir queda do servidor de uma demora.

O ambiente é PostgreSQL local exclusivo, porta 5549; não há carga em produção. API com login stub e catcher. Os dados são sintéticos, não exportados do serviço.

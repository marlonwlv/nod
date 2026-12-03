# Benchmark do quadro (XUM-39)

Somente contra Postgres/API locais descartáveis. Não usar o banco diário (5434), dados reais ou produção.
Node 24.19.0, PostgreSQL 16 com `pg_stat_statements` e Chrome do cache Playwright (ou `CARGA_CHROME`).
Os scripts reutilizam login stub e CDP de `scripts/carga-tela`.

## Preparação

1. Crie um banco exclusivo com `npm run db:efemero:up -- quadro-volume 5549` ou um cluster `initdb` local. No segundo caso aplique `infra/postgres/init/*`, migre e rode o seed usando as URLs da porta exclusiva.
2. No Docker padrão, exporte `PGPASSWORD=postgres` para as conexões administrativas dos scripts (credencial do banco descartável). Habilite `shared_preload_libraries=pg_stat_statements`, reinicie **somente esse Postgres** e execute `CREATE EXTENSION IF NOT EXISTS pg_stat_statements` no banco `nod` como administrador.
3. No seed descartável, use uma única identidade chamada `Pessoa de carga`. O gerador recusa fallback, API diária e divergência da porta/regime do banco informado pela API. Prepare uma cópia da baseline (`git archive 522598f2`) e as dependências; compile a web uma vez (`npx vite build`). Use esse mesmo build nas duas versões: esta mudança é só no servidor.
4. Suba uma API de cada vez em 8993, com `NOD_LOGIN=stub`, `NOD_BANCO_AMBIENTE=efemero`, `NOD_EXECUTOR=catcher`, `NOD_VOZ_STT=falso`, `NOD_VOZ_TTS=falso`, `NOD_HOME` exclusivo, `NOD_STATIC_DIR` apontando ao build, segredo de sessão local e URLs `DATABASE_URL`/`DATABASE_URL_DONO` da porta 5549.

```bash
export CARGA_BANCO_PORTA=5549 CARGA_API_PORTA=8993
export CARGA_SAIDA="$PWD/../evidence"
mkdir -p "$CARGA_SAIDA"
# UMA vez, no banco novo. Cria e salva os IDs dos datasets.
node scripts/carga-quadro/povoar.ts
# Execute sequencialmente, sem testes/build simultâneos. Preserve banco, build e configurações.
AMOSTRAS=10 node scripts/carga-quadro/http.ts before-http
CARGA_REPO=/caminho/absoluto/baseline node scripts/carga-quadro/perfil.ts before
AMOSTRAS=10 node scripts/carga-quadro/tela.ts before
# Pare a baseline, suba o candidato no mesmo endereço e repita:
AMOSTRAS=10 node scripts/carga-quadro/http.ts after-http
CARGA_REPO="$PWD" node scripts/carga-quadro/perfil.ts after
AMOSTRAS=10 node scripts/carga-quadro/tela.ts after
```

`http.ts` mede leitura completa e tamanho do JSON, valida quantidade de tarefas, registra movimentos, carga/memória da máquina e estatísticas SQL (incluem laços de fundo). `CARGA_PID` opcional registra ticks de CPU/RSS da API. São dez pedidos seriais e dez lotes de quatro pedidos por dataset. Não são quatro pessoas/tenants diferentes.

`perfil.ts` mede uma montagem por dataset com tempo fixo e hash do DTO inteiro: compare hashes antes/depois. Registra CPU do Node, RSS e número de consultas, além do EXPLAIN ANALYZE da consulta de desfechos. Esse perfil único não é uma distribuição de latência.

`tela.ts` mede dez recarregamentos do shell e dez retornos Conversa → Tarefas em cada tamanho, com cache normal do Chrome. O término exige TODOS os cards abertos esperados no DOM (38/375/1500; Feito fica recolhido), um frame e uma tentativa de foco. Registra tarefas longas, heap e recursos HTTP. Não equivale a cache de disco/DB frio nem prova interação de arrasto. A validação HTTP/hash inclui também as tarefas Feito.

Para vídeo separado (não misturar seus tempos nas tabelas):

```bash
CARGA_TAMANHO=2000 AMOSTRAS=1 CARGA_VIDEO="$CARGA_SAIDA/video-before" node scripts/carga-quadro/tela.ts video-before
```

Os JPEGs e `frames.json` conservam timestamps do screencast; converta com ffmpeg usando durações entre frames, sem acelerar. A faixa identifica a tarefa e a versão. `NOD_CAPTURA_SEM_SANDBOX=1` só em ambientes que bloqueiam o sandbox do Chrome.

Limitações: máquina compartilhada, banco aquecido, pequena amostra para p95, histórias sintéticas concluídas (não tempestade de SSE nem execução de modelos). Use testes de regressão para permissões, corridas e ações; não deduza queda/OOM a partir de latência.

Se uma abertura não completar em 90 s, o roteiro falha e salva screenshot, texto/recursos da página e amostras concluídas. Isso é censura/falha, não uma amostra rápida nem zero; não calcule percentis descartando essas falhas. Cada dataset também salva amostras incrementalmente. O vídeo é salvo mesmo no erro.

# XUM-39 — quadro com muitas tarefas

Baseline `522598f2` (origin/main no início do trabalho); candidato no PR #466. Ensaio em 2026-12-03, sem carga em produção, sem merge/deploy.

## Resultado e causa

A consulta de desfechos materializava todas as cadeias e revarria esse conjunto por raiz. No plano anterior havia 7.996.000 linhas descartadas nos filtros do CTE e 20.400.000 no scan de turnos. O `LATERAL` mantém a recursão por raiz e permite buscas pelos índices existentes. Não é redução de round trips: a montagem continua com 22 consultas. O agrupamento de movimentos passou de filtrar todos os movimentos por tarefa para uma passagem e um Map.

EXPLAIN ANALYZE (uma amostra, 2.000 raízes): 7.839,674 ms → 200,323 ms. Sem migração, cache novo, alteração de permissão/RLS, DTO ou frontend. O PR #467 (XUM-38) foi consultado: seus arquivos de interface não se sobrepõem a esta mudança.

## Dataset e método

Mesmo Postgres 16.15 exclusivo em 5549, mesmo banco durante todas as versões, Node 24.19.0, mesmo build web e Chrome headless desktop 1440×900. API local 8993, login stub/catcher, sem modelos pagos. Máquina compartilhada: 8 CPUs lógicas, 32.105 MiB RAM. Cache de banco/OS aquecido; não é teste de cache frio. Nenhum teste/build nosso rodou junto das medições.

| Quadro | Tarefas | Comentários | Trabalhos | Turnos (com retomadas) | Movimentos | Mensagens de resultados |
|---|---:|---:|---:|---:|---:|---:|
| 50 | 50 | 500 | 150 | 200 | 300 | 250 |
| 500 | 500 | 5000 | 1500 | 2000 | 3000 | 2500 |
| 2000 | 2000 | 20000 | 6000 | 8000 | 12000 | 10000 |

Totais conferidos no banco: 2.550 tarefas, 25.500 comentários, 7.650 trabalhos, 10.200 turnos, 15.300 movimentos e 12.750 mensagens de resultado (mais 9 mensagens de inicialização). Há bots de seed e dois bots vazios de tentativas de preparação anteriores; o banco inteiro permaneceu o mesmo. Histórias concluídas, com uma retomada por tarefa; decisões/esperas/corridas são cobertas pelos testes, não por esse gerador.

Percentis por nearest rank (`ceil(n*p)`), em milissegundos. HTTP: dez pedidos seriais e dez lotes de quatro pedidos simultâneos (40 amostras); mesma pessoa/tenant. Chrome: dez primeiras aberturas após recarregar o shell e dez retornos Conversa → Tarefas. O marco é todos os cards abertos esperados no DOM, frame pintado e tentativa de foco — não só um spinner. Feito está recolhido: 38/375/1.500 cards visíveis; HTTP e hash incluem todas as tarefas. Não mede desde o primeiro byte do HTML nem inclui login.

## HTTP (p50 / p95)

| Tarefas | Simultâneos | Antes (ms) | Depois (ms) | Load 1 min antes | Load 1 min depois |
|---|---:|---:|---:|---:|---:|
| 50 | 1 | 131 / 179 | 135 / 192 | 3.99–3.99 | 5.88–5.88 |
| 50 | 4 | 137 / 184 | 161 / 280 | 3.99–3.99 | 5.88–6.37 |
| 500 | 1 | 526 / 842 | 269 / 357 | 3.99–4.15 | 6.37–6.37 |
| 500 | 4 | 618 / 711 | 466 / 718 | 4.15–4.43 | 6.37–6.18 |
| 2000 | 1 | 6569 / 7491 | 915 / 1061 | 4.43–3.65 | 6.18–7.56 |
| 2000 | 4 | 11266 / 14745 | 2305 / 3627 | 3.65–8.37 | 7.56–9.79 |

Em 2.000 tarefas, p95 caiu 85,8% no serial e 75,4% com quatro pedidos. **Regressões observadas:** 50 tarefas piorou nesta rodada; p95 de 500 com quatro pedidos ficou praticamente igual, ligeiramente maior. Carga da máquina variou e não há isolamento de CPU: não atribuímos essas diferenças pequenas só ao código nem prometemos um SLA.

## Chrome (quadro utilizável, p50 / p95)

| Tarefas | Entrada | Antes (ms) | Depois (ms) |
|---|---|---:|---:|
| 50 | primeira | 576 / 1407 | 423 / 526 |
| 50 | retorno | 190 / 301 | 141 / 269 |
| 500 | primeira | 2317 / 5047 | 2230 / 2654 |
| 500 | retorno | 1665 / 3075 | 1435 / 2928 |
| 2000 | primeira | sem percentil: abertura falhou | 14560 / 20526 |
| 2000 | retorno | sem percentil: abertura falhou | 18519 / 24616 |

O quadro de 2.000 tarefas falhou na abertura em três tentativas da baseline (rodada principal, reprodução isolada e vídeo); cada roteiro esperou 90 s sem cards. A reprodução isolada capturou GETs cancelados em ~10 s e a tela “Não consegui abrir o quadro”. O servidor continuou respondendo à saúde. Não tratamos falhas como zero nem calculamos um p95 excluindo-as; retorno não foi medido nesse tamanho na baseline. Os vídeos são ensaios separados e seus tempos não entram nos percentis.

| Tarefas | Versão | Maior long task (ms) | Heap máximo (MiB) | Load ao fim |
|---|---|---:|---:|---:|
| 50 | antes | 349 | 51.0 | 11.70 |
| 500 | antes | 2430 | 80.0 | 10.98 |
| 50 | depois | 224 | 53.7 | 9.64 |
| 500 | depois | 1262 | 120.9 | 7.31 |
| 2000 | depois | 14271 | 143.3 | 3.51 |

Long tasks e custo de render continuam presentes: esta entrega não virtualiza a grade nem reduz payload. Navegação/scroll/mobile/ações exigem os testes abaixo; o marco de foco do benchmark não substitui QA de arrasto.

## Integridade, SQL, CPU e memória

| Tarefas | Bytes DTO antes = depois | Consultas antes = depois | CPU Node antes/depois (ms) | RSS antes/depois (MiB) | Hash completo igual |
|---|---:|---:|---:|---:|---|
| 50 | 212664 | 22 | 99.0 / 104.3 | 137.9 / 137.8 | sim |
| 500 | 2117264 | 22 | 193.0 / 151.2 | 142.9 / 148.9 | sim |
| 2000 | 8474773 | 22 | 977.4 / 432.3 | 193.9 / 192.8 | sim |

CPU/RSS acima são de uma montagem instrumentada por tamanho, não p50/p95 nem pico da aplicação. Os HTTP brutos guardam estatísticas do Postgres (incluem laços de fundo); não confundir soma de chamadas SQL de fundo com número de consultas da montagem. Payload HTTP de quadro inclui envelope adicional. Todos os retornos HTTP tiveram status 200, contagem esperada e seis movimentos por tarefa; hashes do DTO inteiro são idênticos, inclusive informações dos trabalhos e contagens de comentários.

## Quedas em produção

Leitura somente: recorte de 200 registros entre 2026-12-02 22:45:36 UTC e 2026-12-03 01:43:26 UTC, com 197 `tx_longa` (5.005–55.849 ms) e três recusas. O recorte é filtrado e não mede incidência global; não correlaciona todas as transações com a rota do quadro. Não há prova de OOM, reinício ou queda de processo nesse material. Logs brutos privados ficaram fora do PR. O timeout/reconexão reproduzido é um efeito demonstrado da latência, não prova da causa das quedas relatadas.

## Reprodução e arquivos

Roteiro em [scripts/carga-quadro](../../../scripts/carga-quadro/README.md). Resultados brutos JSON nesta pasta; UUIDs sintéticos em planos foram substituídos por marcador. Comparação completa em [vídeo](evidencia.mp4), baseline primeiro, candidato depois, sem aceleração. A última imagem permanece pelo tempo sem alteração até o encerramento da gravação.

## Controle adicional do quadro pequeno

Repetição independente de 50 tarefas, 20 pedidos seriais e 20 lotes de quatro, API reiniciada por versão. Não substitui a rodada principal.

| Versão | Simultâneos | p50 / p95 (ms) | Load inicial/final |
|---|---:|---:|---:|
| control-before-http | 1 | 98 / 124 | 2.99 / 2.99 |
| control-before-http | 4 | 120 / 152 | 2.99 / 3.07 |
| control-after-http | 1 | 93 / 123 | 3.14 / 3.14 |
| control-after-http | 4 | 108 / 152 | 3.14 / 3.69 |

## Validação e revisão

`npm run typecheck` e ESLint dos arquivos alterados passaram. Integração: 121 testes únicos verdes nos cinco arquivos `quadro-volume`, `quadro-execucoes`, `quadro-montar-lote`, `quadro` e `quadro-pessoas`. A primeira rodada encontrou um erro no fixture novo (supunha timestamps iguais); o fixture passou a gravar `now()` explicitamente e os dois testes desse arquivo foram reexecutados com sucesso. Não foi uma regressão do produto.

Chrome real/concorrência: 93 passaram, seis já estavam `it.skip` na baseline (rolagem dos passos de trabalhos); quatro arquivos `quadro-celular-chrome`, `quadro-rolagem-chrome`, `quadro-grade-react-chrome` e `quadro-execucoes-corrida`. Cobrem atualização ao vivo, rolagem, filtros, navegação, mover no celular e corrida de repetição/varredor. Os seis cenários desativados não estão provados. Arrasto sob carga de 2.000 tarefas não foi medido.

Teste estrutural executado também na baseline: falha com 9.840 leituras de tarefaId contra orçamento de 1.920; candidato passa. O teste de cadeias em lote passa em ambas as versões. Dois testes unitários do gerador passam; um mutante removendo verificação do destino/fallback falhou nos dois e voltou a passar após restaurar as guardas.

Revisão independente: uma rodada, nenhum achado bloqueante/alto, um médio no gerador de dados (API configurável podia atingir ambiente diferente). Corrigido antes do push: portas diárias recusadas, identidade sintética exata sem fallback, correspondência da identidade no SQL e regime/porta do banco retornado pela API conferidos antes de preferências/agentes/tarefas. A revisão independente foi estática; testes/QA e correção foram executados pelo autor. A skill `/review` e seu checklist foram consultados, mas não há certificação de execução integral das ferramentas gstack (logger indisponível no PATH). Nenhuma segunda rodada foi alegada.

Sem alteração de ações/APIs públicas ou migração. Suite completa fica para a CI no lançamento conforme AGENTS.md; este PR permanece draft, sem merge/deploy. A renderização pesada, o payload de 8,47 MB e a investigação das quedas sem logs conclusivos continuam pendências explícitas; esta entrega resolve o gargalo comprovado do servidor, não todo o desempenho do quadro.

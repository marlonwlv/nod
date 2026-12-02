# XUM-33 — aprovação coletiva com exceções

[Vídeo antes/depois (36 s)](antes-depois.mp4)

## Causa e resultado

A autorização anterior resolvia tarefas por código ou pela janela recente da conversa. Não representava a seleção
por etapa e tratava o código citado como exceção como uma citação autorizadora. O PR #442 resolve alvos de reply;
esta correção trata o conjunto da etapa, sem duplicar aquela mudança.

O lote completo é conferido antes de qualquer resposta. Exceções prevalecem; tarefas sem pergunta também podem
receber a aprovação. A fala literal e sua origem ficam registradas. Todos os cards continuam na etapa original,
sem Feito. O quadro de produção não foi usado nos testes.

## Provas executadas

- 120 testes unitários pertinentes, incluindo 17 da seleção coletiva.
- 39 testes de integração: `gerir_quadro`, autoria, origem externa, procuração, reply/contexto, atomicidade e repetição.
- 1 teste de concorrência com servidor completo e duas requisições HTTP reais usando o mesmo token: um lote aplicado,
  outro recusado; a exceção intacta.
- Regressão na base: falham a aprovação coletiva e a proteção da exceção citada isoladamente. Com a correção passam.
- Lint dos arquivos alterados, typecheck dos cinco projetos e build da web.
- Vídeo em Chrome real, servidor completo, login stub, banco descartável e executor catcher. A escolha de ferramentas
  é roteirizada no driver; a fala da pessoa, as requisições, guardas, escrita no banco e telas são reais. DEM-2 representa
  a exceção XUM-23. Antes: três pendentes, ferramenta recusada. Depois: duas respostas, uma pendente, todas em Evidência.
  Frames do vídeo foram inspecionados com ffmpeg para conferir os estados exibidos.

## Revisão e QA

Uma revisão nativa independente, de contexto limpo, encontrou dois achados altos: descartar restrições entre
parênteses e deixar uma forma coletiva sem a palavra “etapa” cair na citação individual da exceção. Ambos corrigidos
com três regressões que falharam antes e passaram depois. Não houve segunda rodada nem revisão externa por outro modelo.
O QA local também encontrou e corrigiu o retorno indevido a A fazer de uma tarefa sem responsável.

## Limites

A gramática aceita aprovação de todas de uma etapa/coluna nomeada, com exclusões por código. Frases não reconhecidas,
qualificadores desconhecidos, nomes ambíguos ou exceções não resolvidas recusam sem escrita. A justificativa neutra
“ainda não vi a evidência/o vídeo” é aceita; outros parênteses pedem esclarecimento. Sem quadro explícito, vale o
quadro padrão da conversa; quadro nomeado exige nome único.

Qualquer atualização do quadro desde a fala (inclusive no mesmo milissegundo) invalida a foto e exige conferir novamente.
É conservador também com alterações sem mudança de etapa. Mantém o teto existente de 50 ações por lote.
Os testes locais usaram PostgreSQL 15.20; o ambiente oficial usa 16. Não foi feita uma prova com modelo pago nem uma
aprovação em produção. CI completa fica para o lançamento, conforme o fluxo do repositório; PR permanece draft,
sem merge/deploy.

## Tempos (UTC, 2026-12-02)

Início 19:11; PR draft pronto para revisão 19:21; revisão encerrada 19:24; QA visual encerrado 19:26;
regressões finais encerradas 19:28. Uma rodada de revisão (2 altos) e uma rodada de QA local (1 achado).
Merge e deploy: não executados, conforme solicitado.

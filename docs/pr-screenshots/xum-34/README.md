# XUM-34 — fechar pedido de login do navegador — PR #460

[Vídeo antes/depois](xum-34-antes-depois.mp4), revisado por quadros após codificação. App real local, HTTP e banco reais; autenticação de teste. O vídeo compara main e87fcf84 com a correção, mostra a mensagem “Mudei de ideia: use o MCP”, o × acionado por teclado e a persistência após reload. Não há substituição de respostas HTTP nem cartão desenhado para a gravação. A legenda identifica tarefa e PR.

## Causa e correção

A dispensa ao seguir conversando excluía turnos vivos e não era chamada no envio para uma tarefa. O cartão de login também não tinha cancelar. Agora o × reutiliza `cartoes.dispensar`; a mensagem nova dispensa somente o pedido de navegador da mesma conversa/trabalho. A decisão é persistida e a espera em memória é solta depois do commit, sem registrar sucesso de login ou aprovação. As respostas tardias são revalidadas antes dos próximos efeitos e da retomada. Não limpa cookies nem revoga sessão autenticada.

## Prova

- Duas regressões falharam antes da correção: pedido de turno vivo preservado após mensagem e cookies tardios aplicados após dispensa.
- 214 testes unitários relacionados passaram; cobrem isolamento, UI acessível, dispensa explícita, cookies/credenciais tardios e devolução sem retomada indevida.
- 11 testes de integração/concorrência passaram, incluindo mensagem na tarefa A preservando a tarefa B e a corrida entre confirmar e enviar mensagem.
- E2E no Chrome real passou: envio no composer, decisão dispensada no banco, espera liberada, reload e tentativa antiga de login recusada com HTTP 409. A mesma sequência na main demonstra o defeito.
- Typecheck completo, lint dos arquivos alterados e build web executados. Não foi rodada a suíte completa.

O teste visual fica em `tests/concurrency/navegador-cancelar-login.test.ts`. Requer build web, URLs de banco de teste e `NOD_CHROME`; sem Chrome/build, fica explicitamente ignorado. `XUM34_VIDEO` grava quadros para o vídeo e `XUM34_ANTES=1` demonstra o defeito numa worktree da main.

## Limites e integração

Banco isolado local PostgreSQL 19; CI usa sua versão configurada. Não há prova de login num site externo nem confirmação num Mac físico: respostas do Chrome/cofre são exercitadas nos testes de adaptador. Um efeito remoto atômico já enviado não pode ser desfeito; sua conclusão tardia não retoma o bot nem encerra outro pedido. O encerramento impede os próximos efeitos e libera a espera local.

PRs #443/XUM-22 e #444/XUM-23 foram consultados, sem incorporar commits. Há sobreposição visual com #443 em `navegador-cartoes.ts` a conciliar antes de lançar. PR em draft, entregue para avaliação, sem merge/deploy.

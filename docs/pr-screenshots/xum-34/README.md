# XUM-34 — × manual e alinhamento dos avisos — PR #460

[Vídeo antes/depois](xum-34-antes-depois.mp4).

O envio de uma nova mensagem já fecha o pedido de login. Este PR preserva esse fluxo e adiciona o × manual acessível. O cancelamento manual reutiliza `cartoes.dispensar`, persiste a dispensa e libera a espera do navegador após commit. Não representa login concluído ou aprovação, não remove cookies e revalida respostas tardias antes dos próximos efeitos e da retomada.

O aviso de pedido dispensado tinha dois caminhos: agrupado, com margem à esquerda, e isolado, herdando as margens automáticas de `.msg-linha`. O divisor “Novas” antes do aviso impedia o reconhecimento pelo agrupador (que verifica o início do HTML). Ambos os avisos de ajuda dispensada passam a ocupar o eixo do bot. As linhas relacionadas do navegador, inclusive “Você devolveu o navegador”, também ficam à esquerda. Mensagens da pessoa continuam à direita; os outros eventos de sistema mantêm sua apresentação.

Não há alterações em `seguir-conversando.ts` nem no encaminhamento das mensagens de tarefas. Sem rota nova ou migração.

## Validação

108 testes unitários do escopo corrigido: renderização de avisos isolados/agrupados, mensagens da pessoa, fechamento existente ao seguir conversando, cancelamento, respostas tardias e cartão acessível. E2E com app, banco, HTTP e Chrome reais locais: mensagem fecha o pedido antes e depois, medição do alinhamento, × por teclado, persistência após reload, clique antigo recusado e aviso de devolução. Typecheck completo, lint dos arquivos alterados e build web. Não foi rodada a suíte completa.

O teste visual está em `tests/concurrency/navegador-cancelar-login.test.ts`. Requer build web, URLs do banco de teste e `NOD_CHROME`. `XUM34_VIDEO` grava os quadros e `XUM34_ANTES=1` exercita o comportamento anterior numa worktree da main.

## Limites

Autenticação de teste e PostgreSQL 19 isolado local. Não prova login externo nem Mac físico. Um efeito remoto atômico já enviado não pode ser desfeito; sua resposta tardia não retoma o bot nem encerra outro pedido.

PRs #443/XUM-22 e #444/XUM-23 consultados, sem incorporar commits. Há sobreposição visual com #443 a conciliar antes do lançamento. Draft entregue para avaliação, sem merge/deploy.

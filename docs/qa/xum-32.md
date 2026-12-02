# XUM-32 — Retomar navegador por ícone

PR: #458. Base: `4d7e2634a` (`origin/main`). Sem merge/deploy.

## Causa e implementação

O cabeçalho só desenhava o ícone depois de ler uma resposta que dissesse `disponivel` ou uma sessão já ligada. O ícone também sumia com o painel aberto. O clique alternava a visualização: não ligava nem assumia uma sessão fria.

Agora o ícone fica disponível para todo bot da pessoa, incluindo fileira de tarefas e navegador em aba. O clique abre o painel lateral em Navegador, consulta o estado, liga quando parado e assume o controle. Reabrir uma sessão já com a pessoa não a devolve. Fechar ou trocar de bot durante a abertura não assume um navegador escondido.

A interface compartilha a abertura em curso por bot. O portão compartilha a promessa do boot por estado: duas chamadas simultâneas não abrem dois Chromes nem respondem antes da inicialização. Nenhuma nova rota, migração, flag ou credencial. As verificações existentes de dona, escopo, máquina/lugar e exclusividade permanecem no portão.

### Ações

Reutiliza GET e POST `/agentes/:id/navegador`, ação `navegador.operar`, com `ligar` e `assumir`. Não cria mensagem nem turno de IA. Mensagens de sistema existentes sobre mudança de máquina continuam sob responsabilidade do portão.

## Validação

- 184 testes nos três arquivos afetados: controlador/DOM, regras da vista e portão do navegador.
- Seis regressões falharam com a implementação anterior: visibilidade, sessão fria, erro/retry, controle existente, cliques repetidos e boot concorrente. Uma sétima cobre fechamento durante abertura.
- Typecheck dos cinco projetos; após a última proteção de interface, typecheck web novamente. ESLint dos arquivos alterados e `git diff --check`.
- Build Vite concluído. Gitleaks passou no conteúdo fonte; o bundle gerado disparou a regra `private-key` e foi separado da árvore fonte, sem ser publicado. Não foram adicionadas credenciais.
- Revisão local de autorização, concorrência e falha/retry; sem rodada de subagente.

## Vídeo real

[Antes/depois](../pr-screenshots/xum-32/antes-depois.mp4), com código/nome da tarefa e PR visíveis. App completo, PostgreSQL efêmero, login stub, Chrome e motor agent-browser reais no Linux. Vite serve os três arquivos de interface anteriores via transformação em memória no cenário antes; o cenário depois usa a worktree. API e portão reais em ambos.

Antes: o clique abre uma tela desligada com outro botão Ligar e o ícone desaparece. Depois: inicia sessão, entrega controle, mantém o ícone, suporta cliques repetidos e aceita endereço digitado na barra, navegando para example.com. A captura HTTP registrou um `ligar`, um `assumir` e um `endereco`; nenhum POST de mensagem/turno. Os estados finais foram `desligado/bot` e `ao_vivo/pessoa`.

A hipótese inicial de `pointer-events` foi descartada após medir `auto` no navegador real; a mudança de CSS foi retirada.

## Limites e integração

- #452 e #453 estavam abertos, não incorporados à main: nitidez e controle do stream podem ter conflitos no controlador, mas não foram copiados. #457 também aberto, altera liberação de quadro/canvas; sem dependência funcional.
- O print original indicado não existe mais no caminho recebido. A condição de ícone ausente foi comprovada no controlador com resposta ausente/indisponível, não na sessão original.
- Motor offline/retry e autorização foram cobertos por testes; não houve desligamento de uma máquina remota real nem teste em hardware macOS/Windows. Vídeo no desktop; folha móvel usa o controlador existente.
- O quadro não foi movimentado: a frente anterior recebeu `task_fechada`, e a entrada pediu não repetir a operação recusada.
- CI não executada: PR permanece draft para avaliação. Nenhum merge/deploy autorizado nesta entrega.

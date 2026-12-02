# XUM-37 · Sincronizar spinners · PR #464

[Vídeo antes/depois](xum37-pr464-antes-depois.mp4) · [Medições](medicoes.json)

Causa: cada animação CSS começava quando seu elemento era montado. A duração era a mesma, mas o início não. O sincronizador de `web/lib/spinners-sincronizados.ts`, ligado uma vez no início de `web/main.ts`, põe os giros conhecidos na origem da DocumentTimeline. Alinha novas animações pelo evento `animationstart`, incluindo pseudoelementos; não usa timers, MutationObserver ou reinício global em cada render. O CSS continua dono da duração, aparência e movimento reduzido.

## Prova

Chrome real, CSS e renderizadores reais, dados sintéticos (quatro Trabalhando, dois Esperando). Linhas entram a intervalos de 239 ms. O vídeo compara o comportamento sem o sincronizador (antes) com ele ligado (depois), mostra agrupamento por bot, filtro, remontagem e os anéis do quadro. Não é uma gravação da produção nem do servidor completo.

As três amostras do antes têm fases diferentes; as três do depois têm fase idêntica entre os quatro anéis, mudando com o tempo. `medicoes.json` contém fase, origem e matriz de transformação de cada um. Os recortes abaixo são quatro quadros consecutivos do vídeo (cada coluna avança 200 ms); não são imagens estáticas usadas para simular movimento:

[Antes: quatro fases diferentes](fases-antes.png) · [Depois: quatro fases iguais](fases-depois.png)

O teste `tests/concurrency/spinners-estados-chrome.test.ts` cobre:

- Fase e velocidade em quatro momentos, inserção tardia, remoção/reinserção, reordenação e remontagem de todos os consumidores.
- Aba realmente oculta (`visibilityState=hidden`), congelamento e retorno, com inserção de novo anel.
- Mudança de `prefers-reduced-motion` em execução, mantendo Esperando estático e a marca reduzida de Trabalhando.
- Anéis de lista, abas, pílula, cartão, menus e pseudoelementos do quadro; carregamentos de botões, navegador, marketplace, propostas, conta e atualização.
- Controle negativo sem o sincronizador: as origens divergem. Ao ligar, fases e matrizes convergem sem mudar as durações nem sincronizar uma animação de entrada.

Durante o desenvolvimento, o teste detectou a omissão dos pseudoelementos (corrigida com `subtree: true`). A espera de teste passou a usar `Animation.ready`: contar só frames não garante que o compositor tenha iniciado as animações após a troca de preferência.

## Limites

Os equivalentes compartilham fase e velocidade. Famílias com durações distintas de propósito continuam distintas (por exemplo, anel de tarefa 1 s e avatar do quadro 1,2 s). Esperando não passa a girar. Validação em Chromium Linux; sem prova em Safari/Firefox, sem backend/conta real e sem teste de suspensão do sistema operacional. Navegação/agrupamento no vídeo usam os renderizadores do app com estado sintético; o teste exercita os ciclos reais do DOM. As animações de entrada, pulso e progresso ficam fora da lista explícita de giros.

Entrega para avaliação, PR draft, sem merge/deploy. A CI de lançamento não foi acionada.

Reprodução do vídeo: `mise exec -- node scripts/qa-spinners.ts ../evidencias 464`; depois `ffmpeg -f concat -safe 0 -i ../evidencias/frames.txt -vf fps=30 -c:v libx264 -crf 18 -pix_fmt yuv420p -movflags +faststart ../evidencias/xum37-pr464-antes-depois.mp4`.

## Prova complementar com a aplicação web

[Aplicação web: antes/depois com ampliação 3×](app-antes-depois.mp4) · [24 quadros extraídos com ffmpeg](app-quadros.jpg).

A aplicação inteira foi servida pelo Vite e aberta no Chromium, com respostas HTTP sintéticas (dois bots, quatro tarefas trabalhando, duas na fila). O clique em Tarefas e a troca do agrupamento usam os controles reais. Para reproduzir a diferença temporal de forma controlada, o primeiro spinner foi mantido e as outras três linhas foram removidas/reinseridas a intervalos de 239 ms. No antes somente o módulo sincronizador foi substituído por uma função vazia; no depois foi usado o módulo real, sem alteração. Não é prova de tarefas iniciadas por executores reais ou do backend/SSE; o aviso de conexão pertence à API simulada.

O vídeo curto recorta a montagem espaçada e mostra uma ampliação da própria imagem, sem substituir os spinners. A primeira fileira da prancha contém 12 quadros do antes; a segunda contém 12 do depois. Depois que as quatro linhas aparecem, as orientações divergem no antes e coincidem no depois. O teste automatizado fornece a prova complementar de retorno à aba, filtros, remontagem e movimento reduzido.

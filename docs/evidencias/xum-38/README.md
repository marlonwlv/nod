# XUM-38 — painel lateral do card

[PR #467](https://github.com/marlonwlv/nod/pull/467) · [Vídeo antes/depois](./evidencia.mp4).

## Causa e correção

As sucessivas regras `.ta .ta-reg` em `web/tarefa-aberta.css` fixavam a altura em 30/34 px, mas `linhaDoRun` desenha nome, estado, duração/custo/tokens e gatilho. O conteúdo excedia a caixa sem aumentar a lista; invadia os próximos registros e Entregas. O Chrome reproduziu o defeito com 29 execuções e 15 entregas sintéticas; as asserções de geometria falharam antes da alteração.

Cada registro agora reserva sua altura inteira, em grade: avatar e conteúdo, depois data e ação. Nomes, metadados, branches e URLs quebram linha; os seletores respeitam a largura disponível. Gatilho e motivo ficam em detalhes nativos acessíveis por teclado, usando o design system, e permanecem abertos quando a mesma tarefa redesenha. O diálogo existente recebe um acesso explícito a todas as execuções. As entregas mostram URLs completas, com autores em outra linha. Seções e registros têm separação própria.

Não há mudança de API, banco, política de execução ou confirmação. Parar/Repetir seguem os mesmos handlers. A ação nova na tela apenas abre um diálogo já existente, sem efeito de domínio.

## Provas

- 87 testes unitários pertinentes: lateral, estado da tela, runs, tarefa aberta e tokens de cor/fonte.
- 7 testes Chrome (`tests/concurrency/quadro-lateral-layout-chrome.test.ts`): caixas dos registros, conteúdo interno, listas e seções; limites horizontais; 1440, 1024 e 720 px; zoom CSS de 200%; detalhes por teclado; persistência dos detalhes no redesenho; expandir/recolher; 4/15 entregas; diálogo com 29 execuções e sua geometria; Parar/Repetir contra dublês; vista de celular de 390 px com toque, visível e sem overflow.
- Typecheck completo aprovado; typecheck web repetido após preservar os detalhes no redesenho.
- ESLint dos arquivos alterados e hook pre-commit aprovados; gitleaks sem achados.
- Antes: os testes de geometria acusam conteúdo fora da altura dos registros. Depois: todas as sete jornadas passam.

O vídeo tem 30 segundos. 0–5 s: sobreposição reproduzida; 5–10 s: registros corrigidos; 10–14 s: detalhes abertos; 14–20 s: entregas; 20–23 s: 29 execuções; 23–27 s: janela estreita; 27–30 s: celular. Capturas reais do Chrome, montando o código e CSS do quadro sobre a API sintética. Identificação XUM-38/PR 467 gravada no vídeo. Frames extraídos com ffmpeg e inspecionados para conferir antes/depois e os estados intermediários.

## Limites

A evidência usa a UI real do quadro montada isoladamente com `criarQuadroNaTela`, o HTML/CSS do app e respostas sintéticas. Não é uma sessão de produção nem um teste ponta a ponta do servidor. Nenhum card real foi alterado pela reprodução; nenhuma ação de execução real foi disparada. OAuth, banco, SSE do servidor e executores não foram exercitados. O celular preserva sua vista própria, sem criar um painel lateral novo. Zoom é reflow por CSS, não a preferência de zoom do Chrome. Com nomes sintéticos enormes, o cabeçalho de comentários na conversa central ainda pode ficar apertado; essa área está fora deste ajuste da lateral.

PR permanece draft, para avaliação da evidência; sem CI de lançamento, merge ou deploy.

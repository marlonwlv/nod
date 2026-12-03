# XUM-35 / PR #461 — validação ampliada

Complemento da evidência original, a partir de `2eb1239ec9e27d86b393dd280a378e7fa27b29f0`.
Não cria outro PR, não faz merge/deploy e não altera filas do quadro.

## O que esta prova mede

Treze jornadas funcionalmente diferentes, cada uma em Claude CLI, Codex app-server e Codex exec fallback: **39 combinações**. A duplicação por fornecedor não aumenta a contagem de jornadas. Ausência de pensamento, ordem das mensagens, indicador ativo e final sem duplicação são invariantes da matriz, não jornadas extras.

O servidor do Nod, Postgres, processos, HTTP, SSE/REST e Chrome são reais. Os modelos e seus eventos de protocolo são simulados deterministicamente. As ferramentas de arquivo/processo/rede/CDP executam efeitos reais locais, comandados pela fixture; não representam decisões autônomas de um modelo real. A pergunta à pessoa atravessa o proxy MCP e a ação `pedir_a_pessoa` de produção; sua resposta atravessa a rota de decisão de produção.

Cada etapa fecha uma mensagem pública no driver e mantém a continuação bloqueada num portão HTTP. Só depois de observar o texto no DOM, conferir visibilidade, ordem, indicador e persistência única, o teste libera a continuação. Os registros têm `emitido`, `dom` e `liberado` em milissegundos UTC. No cancelamento, a liberação é substituída por Parar. No caso de rede, a segunda mensagem é persistida enquanto o Chrome está offline e é recuperada após reconectar/recarregar.

## Matriz

| Jornada | Efeito e condição exercitada | Limite específico | Evidência |
|---|---|---|---|
| `simples` | Duas respostas públicas sem evento de ferramenta; término separado | Geração do texto controlada por portões, sem inferência | [Ativo](capturas/claude-cli-simples/01-mensagem-ativa.png) · [Vídeo](videos/depois-claude-cli-simples.mp4) |
| `lenta` | Processo Node real espera stdin; mensagem visível antes de liberá-lo | Lentidão por barreira, sem benchmark de duração | [Ativo](capturas/claude-cli-lenta/01-mensagem-ativa.png) · [Vídeo](videos/depois-claude-cli-lenta.mp4) |
| `sequenciais` | Escreve JSON 42, lê o arquivo, produz 84 na etapa seguinte | Arquivo temporário, sem aplicação externa | [Ativo](capturas/claude-cli-sequenciais/01-mensagem-ativa.png) · [Vídeo](videos/depois-claude-cli-sequenciais.mp4) |
| `paralelas` | Duas requisições HTTP simultâneas bloqueadas; B termina antes de A; `Promise.all` preserva resultados | Paralelismo real de I/O, protocolo externo agregado numa ferramenta | [Ativo](capturas/claude-cli-paralelas/01-mensagem-ativa.png) · [Vídeo](videos/depois-claude-cli-paralelas.mp4) |
| `navegador` | Outro Chrome abre site HTTP local, lê Pendente, recebe clique CDP e lê Total: 42 | CDP local real; não valida o gateway de navegador de produção nem sites externos | [Ativo](capturas/claude-cli-navegador/01-mensagem-ativa.png) · [Vídeo](videos/depois-claude-cli-navegador.mp4) |
| `complexo` | Navegar/ler/clicar → extrair 42 → gravar JSON → ler e transformar em 84 | Orquestração predeterminada pela fixture | [Ativo](capturas/claude-cli-complexo/01-mensagem-ativa.png) · [Vídeo](videos/depois-claude-cli-complexo.mp4) |
| `recuperacao` | Leitura real gera ENOENT, ferramenta reporta erro; outra etapa cria/lê o arquivo e recupera | Falha controlada em arquivo inexistente | [Ativo](capturas/claude-cli-recuperacao/01-mensagem-ativa.png) · [Vídeo](videos/depois-claude-cli-recuperacao.mp4) |
| `cancelar` | Parar durante processo real bloqueado; mantém a mensagem entregue e não produz final | Parar via HTTP; não simula queda do SO | [Ativo](capturas/claude-cli-cancelar/01-mensagem-ativa.png) · [Vídeo](videos/depois-claude-cli-cancelar.mp4) |
| `rede` | Chrome offline durante a segunda emissão, persistência no servidor, reconexão/reload e mesmos IDs | Queda local do cliente; servidor e banco continuam disponíveis | [Ativo](capturas/claude-cli-rede/01-mensagem-ativa.png) · [Vídeo](videos/depois-claude-cli-rede.mp4) |
| `isolamento` | Abre outra conversa durante a ferramenta; texto não aparece nela; volta à conversa original | Um usuário sintético; não substitui testes de isolamento entre tenants | [Ativo](capturas/claude-cli-isolamento/01-mensagem-ativa.png) · [Vídeo](videos/depois-claude-cli-isolamento.mp4) |
| `erro` | Falha terminal do executor → política real de recuperação cria nova tentativa → novas mensagens e final | Falha do fornecedor simulada; a recuperação do produto é real | [Ativo](capturas/claude-cli-erro/01-mensagem-ativa.png) · [Vídeo](videos/depois-claude-cli-erro.mp4) |
| `cartao` | Cria pergunta via MCP real, mantém cartão pendente, responde 42 via API e acompanha novo turno | Resposta enviada pela rota HTTP, não clique no botão do cartão | [Ativo](capturas/claude-cli-cartao/01-mensagem-ativa.png) · [Vídeo](videos/depois-claude-cli-cartao.mp4) |
| `tarefa` | Mensagens e indicador na task, troca para conversa principal já carregada sem vazamento no corpo da conversa, volta à task e conclui | Sessão de teste no desktop; sem vídeo mobile | [Ativo](capturas/claude-cli-tarefa/01-mensagem-ativa.png) · [Vídeo](videos/depois-claude-cli-tarefa.mp4) |

**Resultado consolidado: 39/39 combinações aprovadas.** A rodada principal passou em 36; após corrigir a comparação com a etiqueta `parcial`, a revalidação dirigida passou em 9/9 (erro, recuperação e rede × três caminhos).

[Vídeo geral das jornadas](visao-geral.mp4).

Resultados, timestamps e efeitos: [matriz.json](matriz.json). Capturas por jornada: [capturas](capturas/).

## Antes e depois

A base é **`e87fcf84c6dc608f307bf0f9549050a84a9df1ad`**, pai do primeiro commit do PR. A worktree anterior recebeu apenas os testes/fixtures novos; o código de produto permaneceu o da base. A web usada é a mesma, pois o PR não alterou a UI. `claude-cli complexo` e `codex-fallback simples` falham esperando a primeira mensagem no DOM, com a continuação bloqueada. No código do PR, passam. Não é um teste que passa na base nem um timeout artificial de uma ferramenta lenta.

[Vídeos](videos/) trazem XUM35/PR461, jornada, fornecedor, antes/depois, indicação de modelo simulado e tempo na imagem. São **montagens dos checkpoints PNG verificados** no teste, com pausas entre as capturas e três segundos de imagem final. Os rótulos das capturas mostram o tempo da execução; o contador do vídeo mede a montagem. Não são gravação contínua, inferência real nem prova de fluidez da animação.

## Inferência real complementar

As duas contas responderam à sonda isolada `Responda exatamente XUM35_OK`, sem ferramentas nem dados de usuário. Claude Sonnet (identificado na resposta como `claude-sonnet-5-5`) retornou `XUM35_OK`, `is_error: false`, custo informado de US$ 0,0058749. Codex retornou `XUM35_OK` e `turn.completed`. Não se publicam arquivos de autenticação, ambiente ou logs brutos dos CLIs. Essas sondas comprovam inferência disponível; **não comprovam as treze jornadas com modelos reais nem entrega no DOM usando inferência real**.

## Achados e limites da rodada

Nenhuma alteração de produção foi necessária nesta ampliação. Foram corrigidos problemas no próprio ensaio: a conversa nova contém um recibo de sistema; a API de mensagens inclui falas de task que a UI filtra; erro terminal dispara uma tentativa automática; mensagens interrompidas ganham a etiqueta `parcial`; o launcher MCP do app-server tem caminho próprio. A inspeção do vídeo identificou ainda um falso positivo possível no isolamento: a ausência de texto era conferida durante o loading. O teste agora exige a conversa carregada e seu recibo inicial antes de afirmar ausência; as combinações de isolamento/tarefa foram revalidadas. O cartão que aponta para a task pode resumir a etapa (comportamento do produto); a prova exige ausência do balão e do ID da mensagem no histórico principal, preservando esse cartão. As asserções foram ajustadas para provar os contratos do produto sem mascará-los.

JPEG do screencast apresentou quadros verdes; captura PNG concorrente a reload também apresentou bloqueio/desanexação do CDP. As montagens finais usam somente checkpoints PNG feitos após as asserções de DOM. A captura contínua foi retirada do ensaio por interferir nos recarregamentos. Tentativas inválidas não são apresentadas como vídeos aprovados.

Não houve revisão por outro agente, CI de lançamento, merge ou deploy. A suíte completa não foi repetida. Os resultados de testes locais ficam em [validacao.txt](validacao.txt).

## Reproduzir

Com Node 24.19.0, dependências instaladas, Postgres de teste descartável configurado e Chromium local:

```sh
npx vite build
XUM35_EVIDENCIAS=/caminho/absoluto/saida \
CARGA_CHROME=/caminho/chrome \
npx vitest run --project concurrency tests/concurrency/falas-durante-trabalho-chrome.test.ts
```

Para gravar, acrescente `XUM35_VIDEO=1` e selecione jornadas com `-t`. Em ambiente que exige Chrome sem sandbox, use `NOD_CAPTURA_SEM_SANDBOX=1` conforme o helper existente. Depois:

```sh
python3 scripts/evidencias/xum35-video.py /caminho/saida depois /caminho/videos
```

Não há chave ou chamada paga na matriz. As sondas reais são complementares e não fazem parte desse comando.

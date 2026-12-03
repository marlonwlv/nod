# XUM-35 · Transições das mensagens · PR #461

Produto validado: `fd5c2f2b8`. Base comparada: `578516eb1` (produto do PR em `2eb1239ec` + testes ampliados preservados). Sem novo PR, merge ou publicação em produção.

## Diagnóstico e mudança

O rótulo do indicador tinha uma chave diferente para cada atividade. O React o desmontava e o novo nó recomeçava com opacidade zero; as trocas pareciam piscadas. Agora o mesmo nó recebe texto e atributos, mantendo a permanência existente de 800 ms. O mascote não remonta.

Cada mensagem completa continua entrando imediatamente. A posição do indicador acompanha a mudança de layout em 180 ms (FLIP); rajadas partem da posição que está visível, sem acumular animações. Nenhum timer segura mensagem, requisição ou encerramento. Histórico e composer não são remontados. O balão transitório também perdeu o atraso de 240 ms e o fade. Com movimento reduzido, as animações de transição não rodam.

Um retrato sem texto de turno encerrado desenhava o último indicador até a releitura, mesmo quando nenhuma outra fala existia. Ele agora não desenha pensamento. Só o espaço vazio recolhe por 180 ms; o indicador já saiu do DOM e da acessibilidade. Nenhum texto de resposta é fabricado.

Estado e entrega permanecem separados: uma fala não encerra o turno. Ferramenta ou pensamento reais entre falas continuam visíveis; o final vazio depois de falas já entregues não exige uma terceira mensagem. Falha/cancelamento preservam as falas existentes e seguem os estados do reducer. Os eventos tardios/duplicados da prova não ressuscitaram o turno nem duplicaram mensagens.

## Provas

- 87 testes unitários/componentes nos arquivos pertinentes: rótulo/mascote estáveis, balões, retratos, frames, fala viva e rolagem.
- 4 testes com app completo, PostgreSQL, transporte e Chrome reais: Claude simples, Codex simples, cancelamento e erro/recuperação. Os CLIs dessa matriz são simulados; os demais 35 casos foram deliberadamente filtrados.
- Chrome com os módulos de produção e eventos controlados: duas falas + final sem terceira; ferramenta sem fala; interrupção; rajada; histórico rolado; movimento reduzido. Mede DOM/layout no primeiro quadro, preservação de histórico/scroll, visibilidade imediata, reconexão por reidratação repetida e eventos tardios. Verifica continuidade da posição (<1 px no primeiro quadro com movimento), sem usar velocidade da máquina como contrato.
- A base comparada troca o nó do rótulo e mantém um indicador no fim sem fala. Na correção, o nó é preservado e o encerramento deixa zero indicadores. A matriz e as medidas estão em `medidas.json`; vídeo em `antes-depois.mp4` (quadros a 10 fps para inspeção, não benchmark de tempo).
- Lint dos arquivos alterados e checagem dos cinco projetos TypeScript passaram. A primeira checagem apontou apenas a localização/tipos da fixture de navegador, corrigidos antes da entrega. Não rodamos `npm run check`, conforme AGENTS.md.
- Gitleaks do intervalo de commits passou. A varredura de diretório acusou o placeholder de chave privada no bundle ignorado de `dist/` (10 bytes não-base64 entre marcadores, sem chave real); o artefato de build não integra o commit.

## Prévia e IA real

A inspeção somente de metadados do banco privado encontrou nove turnos anteriores concluídos; três deles tinham duas falas. Isso não prova a cronologia visual de cada relato, nem autoriza presumir perda de mensagem.

O proxy da bancada fecha o SSE a cada **1,2 s** por configuração própria. Foi preservado e distinguido do produto. A mudança de UI não altera transporte ou política de entrega. O servidor e o banco da prévia foram preservados; somente assets estáticos e index foram atualizados (assets primeiro, index por troca atômica). O link privado e seu prazo original continuam os mesmos; nenhuma credencial ou URL autenticada foi publicada aqui.

Após atualizar a prévia, executamos um turno com **GPT-6.1 Sol real**, limitado às ferramentas de leitura do banco isolado. O banco confirmou `concluido` e exatamente **duas falas**. O DOM mostrou a primeira durante o trabalho e zero indicadores ao final; a segunda chegou 29 ms depois da retirada do indicador. A captura de metadados começou antes de o histórico inteiro carregar: por isso usamos a variação observada (35 → 36 → 37 nós de mensagem, incluindo a mensagem da pessoa), cruzada com as duas falas persistidas, e não tratamos o total inicial como mensagens novas. Não publicamos conteúdo do histórico nem imagens da conversa privada.

## Limites e integração

A prova visual controlada usa os módulos reais de renderização e reducer, com eventos simulados; o app completo e a IA real têm provas separadas. A amostra real não cobre falha de fornecedor nem todos os ritmos possíveis do modelo. Não houve revisão/QA por outro agente, nem CI de lançamento: o PR segue draft e depende de nova avaliação humana.

Esta frente escreve e empurra somente seu branch `frente/transicoes-suaves-das-mensagens-fdffae`. O dono deve integrá-lo no head do **mesmo PR #461**, sem perder os três commits de ampliação já incluídos na ancestralidade. Não criar card ou PR novo e não interpretar a entrega como aprovação de merge.

Reproduzir a prova controlada (Chrome instalado e Node do projeto):

```sh
CARGA_CHROME=/caminho/do/chrome mise exec -- node scripts/evidencias/xum35-transicoes/rodar.ts
XUM35_BASE=1 CARGA_CHROME=/caminho/do/chrome mise exec -- node scripts/evidencias/xum35-transicoes/rodar.ts
```

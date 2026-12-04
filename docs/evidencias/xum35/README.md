# XUM-35 · Mensagens durante o trabalho · PR #461

## Causa e decisão

A política anterior aguardava o próximo evento para emitir texto completo e descartava frases de até 280 caracteres antes de ferramentas. O fallback `codex exec` não alimentava o sink de falas intermediárias. Cada `texto_bloco` público agora é emitido no fechamento, inclusive o último; o resultado final exclui o que já foi entregue. Prefixos de deltas não reaparecem no fim ou em erro/cancelamento. Não há envio de tokens nem pensamento interno. O prompt orienta atualizações úteis e dispensa repetir o relatório final.

A emenda da ADR-067 substitui explicitamente a política do chat #24. Sem migração, rota ou ferramenta nova. Sala/bastidores mantêm seus destinos. O caminho existente serializa falas com seq/ack por turno, persiste mensagens e IDs e notifica via SSE; a UI reidrata pelo REST. Não foram incorporadas mudanças de outros PRs.

## Evidência

[Vídeo antes/depois](antes-depois.mp4), revisado visualmente, com XUM-35/PR/tempo no início de cada parte. Servidor, Postgres, transporte e Chrome reais; **Codex simulado**, sem chamada a modelo pago. O antes restaura apenas a política anterior de `fala-por-bloco`: as duas falas curtas somem e aparece só o final. O depois mostra primeira fala, segunda, reload e final, com indicador ativo enquanto a ferramenta está bloqueada. Pausas de leitura da gravação não participam da lógica do produto.

O teste `tests/concurrency/falas-durante-trabalho-chrome.test.ts` usa barreiras HTTP: o emissor não pode avançar antes de o DOM provar a fala completa. Seis cenários passaram: Claude e Codex, cada um com sucesso, erro e cancelamento. Verifica duas falas antes de terminar, indicador, ordem, IDs após reload/reabertura do SSE, ausência de duplicação final e de pensamento interno. A integração cobre também o fallback `codex exec`; isolamento de task é provado em teste de UI. Ações no último balão usam o fluxo existente, coberto por `acoes-na-fala`.

Na amostra de 12 falas, evento completo → confirmação visível no DOM: **278–804 ms**. Inclui polling de observação e carga da máquina; não é benchmark/SLA nem promessa de acelerar o modelo.

## Revisão e regressões

Revisão manual de domínio, drivers, persistência, transporte, classificação final, prompt e UI. Corrigida duplicação de prefixos de deltas no encerramento, com regressões de sucesso, cancelamento e erro após ferramenta. O mutante que restaura a política antiga falhou exatamente na expectativa de emissão imediata; a implementação corrigida passa. O teste de prompt revelou alteração indevida do modo peer; preservada a orientação anterior para peer/sala/rotina sem trabalho.

Validações locais: testes dos arquivos afetados, contratos dos drivers, ações na fala, cancelamento, laço/transporte, renderização, referências de prompt, rolagem e typecheck. Resultados detalhados no PR. Não foi rodada a suíte inteira (`npm run check`), conforme AGENTS.md: o gate completo fica na CI do lançamento.

## Limites

Não houve inferência Claude/GPT real nesta prova. A gravação cobre conversa no desktop; task, scroll e isolamento têm provas automatizadas, sem vídeo dedicado. Reconexão foi exercitada por reload (novo SSE), não por queda prolongada de rede. Não foi feita revisão independente por outro agente. PR permanece draft, sem CI de lançamento, merge ou deploy; entrega para avaliação humana em Evidência.

## Ampliação solicitada

A matriz de jornadas distintas, ferramentas reais, navegador local e evidência adicional está no [relatório ampliado](ampliacao/README.md). As contagens e limites acima descrevem a rodada original.

## Transições após o teste real

A correção de estabilidade do indicador, comparação no Chrome e nova prova com IA real estão no [relatório de transições](transicoes/README.md).

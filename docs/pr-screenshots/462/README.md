# Comunicação progressiva

[Vídeo antes/depois](antes-depois.mp4), gravado no app real com servidor, Postgres, SSE e Chromium. O executor do vídeo é controlado por barreiras, sem chamada a modelo pago. Não é uma animação da interface nem uma resposta final dividida por temporizador.

No trecho ANTES, a primeira e a segunda comunicações já foram emitidas, mas não aparecem como mensagens. Só a conclusão aparece ao liberar o último portão. No DEPOIS, as duas aparecem separadas, com o indicador ativo abaixo; um reload conserva as duas e a conclusão não as duplica. A legenda identifica tarefa e PR e mostra o tempo desde o início do cenário. Os tempos são deste ambiente de teste sob carga, não um benchmark de modelo ou produção.

Reprodução do protocolo: `tests/integration/executor/falas-progressivas.test.ts` inicia os drivers reais sobre CLIs falsos de Claude, Codex app-server e Codex exec. Cada processo para em dois portões de arquivo; as asserções exigem as falas antes de liberar a conclusão. Também cobre falha e cancelamento. Pensamento interno e texto de subagentes têm regressões separadas.

A reprodução inicial falhou nos dois drivers de conversa; passou após publicar o `texto_bloco` ao recebê-lo. A revisão local encontrou e corrigiu duas duplicações: `result` reunindo blocos já publicados e deltas parciais substituídos por um bloco completo. Os testes desses casos falharam antes da correção.

Foram validados 363 testes focados de domínio, executores, laço, sessão, reducer, reconciliação da fala, isolamento de conversa e rolagem. O typecheck completo passou. Os três testes com Chrome verificam persistência e reload antes do término, além de conservação das falas após erro controlado e cancelamento pelo botão Parar. A suíte completa e a CI ficam para a etapa de lançamento; este PR é draft.

O vídeo foi decodificado integralmente com FFmpeg para conferir os quadros, com folhas de contato e inspeção dos frames das duas mensagens e do reload. Uma primeira captura JPEG com artefatos verdes foi descartada; o arquivo entregue veio da captura PNG em Chromium estável.

Limites: não houve prova com modelos pagos nem em produção. As capturas de referência mencionadas no pedido não estavam disponíveis no caminho informado. Salas e rotinas em bastidores conservam a política de entrega existente. Não há migração, rota nova ou alteração no protocolo de sequência/confirmação das falas.

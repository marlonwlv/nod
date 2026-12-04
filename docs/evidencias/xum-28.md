# XUM-28 — Mostrar IA real no composer e dados dos turnos GPT

PR: https://github.com/marlonwlv/nod/pull/451

[Vídeo antes/depois](xum-28.mp4)

## Causa e correção

O seletor inferia a IA pelo catálogo global, enquanto o executor escolhia por máquina, contas, preferência do driver e limites. Agora `/ias` entrega uma prévia por bot usando o resolvedor e a fila de contas do servidor. A tela descarta prévias de configurações antigas e fica neutra se não houver decisão segura. Auto, seleção explícita, máquina fixada e fallback têm cobertura de testes.

Os drivers Codex não persistiam `execucao` e a consulta eliminava turnos sem execução/custo. Agora ambos os drivers preservam metadados, e o app-server registra apenas chamadas com uso individual informado. Cache é descontado da entrada para não contar duas vezes. Turnos históricos continuam acessíveis sem fabricar custo, chamadas ou tokens. O Raio-X identifica Codex e mantém os textos de Claude para Claude.

## Prova

Vídeo de 16 segundos, capturado no app completo com HTTP, banco efêmero, sessão stub e executores de teste do repositório. Nenhuma resposta da API foi interceptada no navegador. A legenda identifica XUM-28, PR #451 e a natureza dos executores. Antes: base c34c7b90, resposta GPT sem rodapé e Auto · Opus. Depois: Auto · GPT-5.6 Sol, rodapé com dados emitidos pelo executor e Raio-X de Codex. Conferidos os quadros das três cenas e a decodificação do arquivo final.

Validação: 112 testes unitários em seis arquivos e 41 de integração em três arquivos; ESLint dos arquivos alterados. Dois testes do seletor e um de persistência de execução falharam na base e passaram com a correção.

## Limitações

Não é prova com contas pagas ou produção: o executor de teste emite os números conhecidos da fixture. Custo ausente permanece “não informado”. Instalações precisam atualizar o motor para coletar novas métricas; dados históricos ausentes não são recuperáveis.

A prévia representa a disponibilidade conhecida antes do envio, não uma reserva de conta. Mudanças de limite/disponibilidade entre a prévia e a execução ainda podem alterar o roteamento. Máquinas candidatas divergentes produzem indicação neutra.

O menu React no ambiente de gravação apresentou `Cannot read properties of null (reading 'useRef')`; por isso a gravação não prova o clique de seleção explícita nem um novo turno Claude. Esses caminhos têm cobertura automatizada, mas a prova visual permanece limitada a Auto/GPT/Raio-X. Não houve merge nem deploy; ambos dependem da aprovação da evidência pelo Marlon.

# XUM-31 — liberação geral de Quadro e Canvas

[Vídeo antes/depois](rollout.mp4) do app real, servidor e Postgres descartáveis, Chrome no Linux, login de teste. Conta comum fora das listas administrativas. O vídeo do PR #457 substitui a gravação da execução duplicada #456 (encerrada).

Antes (0–11.4 s): configuração `admins`, sem opção Quadro. Depois: `todos`, opção Quadro disponível com Modo dev desligado; ativação pelo switch, abertura de Quadro e da página Canvas. A instalação do Canvas e a concessão ao bot usaram APIs reais. A página Canvas está vazia: este vídeo não comprova publicação ou renderização de protótipo.

A liberação preserva a escolha pessoal de ativar Quadro em Ajustes → Geral → Avançado, a instalação do Canvas e o nível por bot. Não instala apps nem concede acessos em nome de todas as pessoas.

## Provas

- 40 testes unitários (flags, interface e marketplace Canvas).
- 76 testes de integração (conta nova/existente fora das listas, quadros compartilhados, paridade e repositório Canvas).
- 1 regressão do deploy: configuração antiga `admins` gera `todos`, sem ampliar administradores.
- 2 provas adicionais reaproveitadas da execução #456 e executadas neste branch: publicação de Canvas e isolamento entre pessoas; API real com 403 antes, acesso depois, 404 para outra pessoa e 401 sem sessão.
- Typecheck completo; checagem do servidor repetida após incorporar os testes adicionais.
- Três regressões de flags/UI falharam no código anterior e passaram após a mudança.
- Vídeo decodificado integralmente pelo ffmpeg sem erros; frames da opção ausente/presente e páginas abertas conferidos visualmente.

O teste da API permite captura visual opcional, mas nesta validação adicional rodou sem ela; a prova visual é a gravação separada acima. Nenhum dado de produção foi usado. CI, merge, deploy e verificação de produção são etapas posteriores, não comprovadas por este relatório local.

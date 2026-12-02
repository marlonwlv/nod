# XUM-30 · Logos dos apps em contas adicionais · PR #454

[Vídeo antes/depois](antes-depois.mp4), 7 segundos, painel e detalhe do acesso lado a lado.

A chave da conta (`notion--pessoal`) era procurada diretamente no catálogo de marcas (`notion`). `fonteDoLogo` agora resolve a base usando o parser existente de contas somente para apresentação. Uma entrada exata do catálogo conserva sua própria marca, inclusive customizada. Nenhum identificador de ação, nome, permissão ou rota de conta mudou.

## Auditoria

Todos os caminhos de logos de apps convergem em `fonteDoLogo`:

- `detalhes.ts`: Ajustes > Acessos (desktop/celular), detalhe e Dar acesso.
- `card-acesso.ts`, `card-liberar.ts`, `card-perfil.ts`: conexão, permissão, liberação e proposta de perfil.
- `cartao-encolhido.ts`, `rotina-precisa.ts`, `provedores.ts`: cartões compactos, acessos de rotina e conectores indisponíveis.
- `marketplace.ts`: grade/gaveta legadas; `react/marketplace/real.ts`: marca entregue ao Marketplace React.
- Logos de provedores de IA têm um catálogo independente; não recebem slugs de contas de apps.

## Prova e limites

- 24 casos direcionados: 9 falham com o resolvedor original, 24 passam com a correção. Incluem conta base, adicionais, logo oficial, customizado conhecido/desconhecido, chave inválida, falta de sessão/logo, painel desktop/celular, detalhe, cartão de conexão e rotina; conferem destinos e concessões preservados.
- 73 testes passam incluindo regressões existentes de perfil e rotina. Typecheck completo e lint dos arquivos alterados passam.
- Vídeo no Chrome com frontend e servidor reais locais, login stub e banco Postgres descartável. Catálogo, conectores, concessões e respostas de logo são fixtures de rede; os SVGs foram obtidos de logos.composio.dev. Não é prova de OAuth, contas externas ou produção.
- Antes: só Slack base carrega imagem. Depois: as três marcas carregam (`naturalWidth > 0`), o desconhecido conserva C; o detalhe continua na conta adicional e com só leitura.
- Vídeo conferido por quadros extraídos no painel e no detalhe. A prova visual é desktop; celular e demais consumidores foram auditados por código/testes, sem jornada visual individual de cada tela.
- PR draft, sem CI de lançamento, merge ou deploy. Aguardando avaliação.

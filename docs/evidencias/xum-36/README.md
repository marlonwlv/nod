# XUM-36 · Paper na loja

[Vídeo antes/depois](paper.mp4) · PR #463.

App real em desenvolvimento, `NOD_LOGIN=stub`, PostgreSQL exclusivo desta tarefa e executor catcher. O antes usa o arquivo do catálogo de `origin/main` e o depois usa o catálogo deste PR; nenhum serviço de produção foi alterado. A imagem foi recortada para o modal da loja, com título inicial e legenda fixa identificando tarefa e PR.

Antes: a busca por Paper não retorna app. Depois: retorna Paper e, ao clicar Conectar com a flag desligada, informa que a integração remota ainda não foi habilitada. Não mostra uma conta conectada nem exige Composio. O vídeo foi decodificado inteiro com ffmpeg/showinfo e os quadros-chave foram conferidos visualmente.

Provas automatizadas: OAuth simulado passando pelo servidor HTTP real, cookie/state/PKCE/emissor, validade, repetição, cifragem, sonda recusada, contas adicionais e remoção; servidor completo com PostgreSQL e MCP simulado, listagem, três chamadas e uma renovação para duas chamadas concorrentes. O transporte só recebe o access token, nunca refresh token. Testes de catálogo, prompt e conexão web também cobrem a descoberta e a ausência da exigência de Composio. Um mutante removendo a conferência do cookie foi rejeitado pelo teste (esperava 400, recebeu 200); restaurada a proteção, os cinco testes OAuth passaram.

Achados de QA corrigidos: duas guardas da tela ainda tratavam todo app diferente de GitHub como dependente de Composio, fechando o modal e pedindo a chave do provedor. Agora o login de Paper e suas contas passa pelo mesmo fluxo nativo. O aviso de falha também deixava o motivo escondido em reticências; agora ocupa a largura disponível e quebra linha.

Limite: não foi feito login numa conta Paper real, nem leitura/edição de arquivo real. `NOD_PAPER_REMOTO` continua desligada por padrão. Registro dinâmico foi aceito pelo servidor oficial, mas isso não comprova autorização nem disponibilidade das ferramentas da conta. [Habilitação e limitações](../../integracao-paper.md).

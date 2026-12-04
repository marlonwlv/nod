# Paper remoto na loja

Verificado em 2026-12-02. A listagem pública em https://docs.composio.dev/toolkits continha 2.142 slugs; o único com `paper` era `paperform` (outro produto). O catálogo de ferramentas conectado ao Nod não encontrou Paper. Isso não prova ausência em um catálogo privado do Composio: a API `/toolkits` sem credencial responde 401.

O [MCP oficial](https://paper.design/docs/mcp) distingue Desktop (`paper mcp`, stdio na máquina com Paper instalado) do remoto (`https://mcp.paper.design`). A descoberta de plugin Desktop não comprova instalação do binário. No servidor Linux do Nod usamos exclusivamente o remoto.

Os metadados públicos `https://mcp.paper.design/.well-known/oauth-protected-resource` indicam `https://login.paper.design` como emissor. O `/.well-known/oauth-authorization-server` desse emissor anuncia registro dinâmico, authorization code, PKCE S256, refresh token e parâmetro `iss`. Um registro público sem segredo foi aceito pelo endpoint oficial. Não foi realizado login numa conta real nem executada ferramenta dessa conta.

## Habilitação

1. Publicar este PR somente após avaliação da evidência.
2. Configurar `NOD_PAPER_REMOTO=1` e `NOD_URL_PUBLICA` com a origem HTTPS real do Nod. Localmente, aceita `http://127.0.0.1:<porta>`; a porta deve ser a que o navegador usa, incluindo o proxy Vite.
3. Reiniciar o servidor. Não precisa de chave Composio, client secret nem aplicativo Desktop. O servidor registra um cliente público por tentativa, com o retorno exato `/api/marketplace/paper/callback`.
4. Em Apps, buscar Paper e clicar Conectar; ou pedir pelo chat para conectar ao Paper e confirmar o cartão. Entrar diretamente no Paper. Nenhuma senha passa pelo bot.
5. Voltar ao Nod; só a sessão que iniciou pode concluir. O Nod lista as ferramentas antes de habilitar a conexão. Escolher quais bots podem usar e em qual nível. Conectar não concede acesso sozinho.
6. Para validar em produção: executar uma leitura real de um arquivo de teste e, com permissão explícita de escrita, editar esse arquivo. Sem essas provas, não declarar o aceite de uso real cumprido.

Com a flag desligada, Paper é descoberto na loja e no chat, mas Conectar informa que o servidor ainda não habilitou a integração. Não mostra um login fictício nem tenta chamar Composio.

## Segurança e limites

Tokens ficam cifrados no conector privado da pessoa. Só Authorization/Bearer é enviado ao endpoint MCP oficial. URLs de autenticação são fixas, sem redirecionamentos de HTTP; callback valida state, cookie HttpOnly/SameSite, validade de dez minutos, uso único e emissor; a troca usa PKCE. O callback guarda o resultado temporário, e a verificação autenticada da pessoa original o persiste. A renovação de token rotativo ocorre fora da transação e grava por compare-and-set; chamadas simultâneas no processo compartilham a mesma renovação e outra instância relê a vencedora. Tokens, codes e respostas de erro do provedor não são logados nem devolvidos ao modelo.

Contas adicionais usam os conectores `paper--<conta>` e o limite existente. Reconectar limpa permissões anteriores, para uma conta OAuth diferente não herdar concessões. Remover conta adicional elimina os acessos locais; revogar a autorização no Paper continua sendo uma ação no Paper.

Pendências OAuth ficam em memória, com prazo e teto por pessoa; repetir o clique reutiliza a autorização em curso, sem registrar outro cliente no provedor. Reiniciar ou trocar de instância durante o login exige tentar novamente; não há afinidade/distribuição de pendências entre réplicas. Desligar Paper apaga a credencial local e exige novo OAuth para religar. A flag permanece desligada até validar o fluxo real.

## Ações

Reutiliza `apps.conectar`, `apps.verificar` e `apps.remover_conta`; não introduz ação nem ferramenta do bot. No chat, `pedir_acesso` com `conector="paper"`, `capacidades=[]` e o nível desejado cria o cartão existente. A conclusão passa por `aoConectarApp`; descoberta e chamadas posteriores usam o catálogo MCP e o gateway de permissões existentes. Conteúdo do Paper é externo, e capacidades sem anotação explícita de leitura permanecem escrita.

## Reabertura da evidência

A primeira evidência foi reprovada: faltavam marca, autorização real e gestão pós-conexão. Não representa aceite concluído. O logo oficial foi obtido sem alterações de `https://paper.design/logos/app-icons/Paper%20App%20Icon%20512.png`, indicado pela página oficial como marca do produto, e é servido localmente também para contas adicionais e cartões de acesso.

Continuam obrigatórias as provas reais de autorização/retorno, listagem e chamada somente de leitura, identidade da conta, concessão a bot, segunda conta sem sobrescrever a primeira, seleção, reconexão e desconexão. A identidade Paper ainda não preenche o campo `contaEmail` usado pela interface; isso permanece uma lacuna a corrigir, não uma prova concluída. O endpoint `userinfo` consta dos metadados OpenID oficiais, mas não foi chamado com autorização real. Desconexão local e revogação no provedor são ações diferentes. Nenhum arquivo externo deve ser criado para a prova sem autorização.

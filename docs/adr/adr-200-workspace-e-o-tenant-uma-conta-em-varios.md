# ADR-200 — O workspace é o tenant; uma conta entra em vários

Status: proposta (2026-12-01, ADA-252, épico "Workspace para times") · Emenda a
[ADR-124](adr-124-identidade-progressiva-uso-sem-conta-e-conversao.md) §1 (a conta ligada a uma pessoa por tenant passa a
ter vários tenants de verdade) e a [ADR-030](adr-030-identidade-de-login-allowlist-por-email-semeada-nunca-provi.md)
(o domínio da empresa também pode ser ligado pelo admin do workspace) · Usa a importação da ADR-124 §3 para "quem sai leva
os próprios bots".

## Contexto

O time da Leapy precisa usar o mesmo workspace: criar, convidar por e-mail ou link, entrar pelo convite, trocar de
workspace, gerenciar pessoas (papel, remover, sair), conectar uma segunda conta, levar a máquina para o workspace certo,
renomear, mudar o endereço e excluir. A base já existe: a conta é global (ADR-124 §1), a pessoa é por tenant e
`conta_pessoas` liga as duas, com no máximo uma pessoa por tenant. Faltavam papéis, convites e a troca.

O risco apontado no plano era o índice `pessoas_email_unico` (0006), global no banco, que impediria a mesma pessoa em dois
tenants. Ele existe porque o login de antes das contas (ADR-030, `buscarPorEmail`) procura a pessoa só pelo e-mail.

## Decisão

1. **Workspace = tenant.** Nenhum conceito novo: a sessão continua `{tenant, pessoa, sid}`. Trocar de workspace emite uma
   sessão nova para a pessoa da mesma conta no outro tenant (conferida em `conta_pessoas`) e revoga a deste aparelho, como
   o "entrar" da ADR-124. O RLS (dono ou 'equipe') continua garantindo que cada um vê só os próprios bots.
2. **O índice de e-mail fica global.** A pessoa que nasce por workspace, convite ou domínio ligado pelo admin nasce com
   `pessoas.email` nulo; o e-mail de quem é membro vem da conta (`contas.email` via `conta_pessoas`). Assim a mesma conta
   entra em quantos tenants quiser e o login de antes continua achando uma pessoa só. A pessoa de antes (com e-mail, sem
   conta) do mesmo tenant é reaproveitada quando a conta desse e-mail entra nele.
3. **Papéis** em `membros`: `dono` (um por workspace, índice parcial), `admin` e `membro`. Não existe Convidado. Dono e
   admin convidam, trocam papel (admin ↔ membro) e removem quem não é dono; ninguém muda o dono a não ser passando a posse.
   Os tenants de antes desta decisão: o de uma pessoa só fica com ela como dona; o de várias pessoas fica com todas como
   admin e sem dono, e um admin assume a posse em Ajustes › Pessoas (a migração não sabe quem criou o time).
4. **Escrita só por função do dono** (ADR-003): criar workspace, aceitar convite, entrar pelo domínio, mudar papel, passar
   e assumir a posse, remover e sair, renomear e mudar o endereço, excluir e ligar o domínio são funções `SECURITY DEFINER`
   da 0189, que conferem o papel de quem pede e devolvem um código. As tabelas novas (`membros`, `convites`,
   `eventos_workspace`) são globais como as da conta, com o privilégio exato do nod_app conferido no catálogo.
5. **Convites**: por e-mail (vale só para a conta desse e-mail) ou por link (qualquer conta, até um limite), papel admin ou
   membro, 7 dias por padrão. O token é derivado do id e da validade (HMAC do servidor) e só o HMAC dele fica no banco;
   reenviar renova a validade e troca o token. Quem já tem conta recebe o convite como mensagem do Nod no chat e vê a linha
   "Convite para X · Entrar / Recusar" no seletor, com um ponto no nome do workspace; quem não tem recebe o e-mail pelo mesmo
   envio dos códigos de conta. O lembrete sai uma vez, 3 dias depois, pelo laço de fundo.
6. **Quem sai leva os próprios bots** (D6): ao sair ou ser removido, o trabalho da pessoa vai para o Pessoal da conta pela
   importação da ADR-124 §3 (`importarEspaco`: bots com memórias, conversas, rotinas pausadas e artefatos; nunca acessos de
   apps, credenciais ou máquinas, porque o cofre é por tenant, ADR-195). Sem Pessoal, ele nasce na hora. A pessoa fica no
   tenant sem conta e sem papel; sessões, cortes e chaves de máquina dela caem na mesma transação.
7. **Excluir** é do dono, com o nome digitado. O tenant fica marcado (`excluido_em`), ninguém mais entra, os convites caem e
   cada membro é avisado pelo chat do Nod, sem e-mail (D9, suposição até o Marlon decidir). Os dados ficam até a purga, que
   segue fora deste épico (ADR-126 §6).
8. **Login no último workspace**: `conta_pessoas.ultimo_uso_em` marca a troca, e `pessoaDaConta` escolhe a ligação mais
   recente. Conta sem nenhum workspace ganha um Pessoal novo e vazio ao entrar.
9. **Segunda conta** (255): o navegador guarda até 4 outras sessões num cookie assinado (`nod_outras`), cada uma uma sessão
   revogável comum; o seletor agrupa os workspaces por e-mail da conta, e trocar para um workspace de outra conta troca os
   cookies. Sair de uma conta revoga só a sessão dela.
10. **Máquina no workspace certo** (256): a chave de máquina continua por tenant e pessoa (ADR-031). No app do Mac, a troca
    leva o desafio do app e devolve o código de troca, como o login: a chave do app passa a ser a do workspace aberto.
11. **Flag**: tudo atrás de `NOD_WORKSPACES=1` (exige `NOD_CONTAS=1`). Desligada, nenhuma rota nova existe e nada muda.

## Alternativas descartadas

- **Índice de e-mail por (tenant, e-mail)**: o login de antes devolveria duas pessoas e a pessoa perderia o acesso sem erro
  (medido em 2026-09-16, comentário da 0006). Copiar o e-mail não traz nada: a conta já guarda o e-mail provado.
- **Workspace como entidade acima do tenant**: dobraria o escopo do RLS e cada tabela; o tenant já é o limite do dado.
- **Uma pessoa global com papéis por tenant**: quebraria o RLS por `owner_id` e a ADR-124, que já separa as pessoas.
- **Levar os bots pelo pacote da ADR-164**: o pacote não leva memória nem conversas por desenho (é para terceiros); a
  importação da ADR-124 já leva tudo o que é da pessoa e é idempotente.

## Limites

- Domínio ligado pelo admin vale para contas novas e para quem entrar depois: quem já é membro fica. Provedores públicos
  (gmail.com, outlook.com…) são recusados e o domínio precisa ser o do e-mail de quem liga.
- Remover alguém não apaga a pessoa nem os dados dela no tenant; só desliga a conta.
- A pessoa removida por um tenant com domínio ligado volta a entrar pelo domínio enquanto ele estiver ligado.

## Gatilhos de reversão

- Se um tenant passar de algumas centenas de membros e a lista do seletor ou de Pessoas ficar lenta, paginar e indexar.
- Se a purga do workspace excluído virar exigência (LGPD), ligar a purga da ADR-126 §6 para tenants de equipe.

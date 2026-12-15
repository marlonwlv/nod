# ADR-210 — Um navegador atende várias conversas e tarefas do bot

Status: aceita (2026-12-15, XUM-89) · Emenda a [ADR-204](adr-204-propriedade-duravel-da-sessao-do-navegador.md) e a
[ADR-202](adr-202-sessao-autoritativa-do-navegador.md), sem mudar perfil, lugar ou política de aprovação.

## Contexto

A ADR-204 prendeu a sessão do navegador ao contexto durável (tarefa ou conversa) e recusava qualquer outro contexto
enquanto o lease de 15 min vivia. Na prática isso virou exclusividade por conversa: a tarefa terminou de usar o Google
Admin, a conversa principal pediu o Ariba e ouviu "o navegador está ocupado com outra tarefa", com a instrução de pedir à
pessoa para clicar em Encerrar ou esperar minutos — mesmo com o painel dizendo "Terminou às 22:49". A ADR-204 já deixava
"múltiplas sessões simultâneas do mesmo bot" fora do recorte.

## Decisão

O mesmo Chrome (mesmo perfil, mesmos logins) atende várias conversas e tarefas do bot. Não há mais dono exclusivo nem
lease:

- Cada contexto (`workspace + tarefa/conversa + navegador do bot`, a mesma identidade da ADR-204) tem a sua aba, ou grupo
  de abas: as janelas que o site abre a partir dela são dela (o portão olha as abas novas antes de trocar a frente, então
  a janela que abriu logo depois do passo de um contexto é dele, nunca de quem chega). A `BrowserSession` guarda um retrato por contexto (aba,
  target, URL, refs, geração e o estado do portão que é dele: a leitura, o seletor de arquivo, a aba travada) e só um
  está "na frente" por vez.
- O agent-browser opera na aba ativa do daemon. Por isso cada chamada passa por uma trava curta por bot
  (`fila-por-aba`, chave do bot) que junta a troca de contexto e a operação: guarda o da frente, restaura o que chegou,
  seleciona a aba dele no motor (ou abre uma aba nova no mesmo Chrome, para o contexto que ainda não tem) e só então lê
  ou age. A operação de outra conversa espera esta acabar (segundos), em vez de ouvir "ocupado". As operações de duas
  conversas se intercalam; nunca uma cai na aba da outra.
- As refs ficam presas ao contexto: voltar à mesma aba conserva a leitura dele; a geração sai de um contador único, então
  a de um contexto nunca coincide com a de outro. A reconciliação (ADR-202), o `navegador_abas` e o foco da aba olham só
  as abas do contexto da frente; a "página útil" de outra conversa nunca vira o alvo desta.
- As refs do agent-browser (`@eN`) moram no daemon e valem para o último snapshot, de qualquer aba (medido no Chromium
  real: depois que a outra conversa leu, a ref desta virou "Unknown ref"). Quando outra conversa leu no meio, o portão
  relê a aba desta antes de usar a ref e a traduz pelo papel e pelo nome (a mesma ref se bate; senão a única com o mesmo
  papel e nome, se ela também for única na leitura desta). A ref sem tradução segura nunca chega ao motor: o bot ouve
  "leia de novo".
- O fim do turno não segura nada. A vista só vai a "terminou" (e o Chrome só cede a vaga a outro bot) quando acaba o
  último turno que mexeu nele, de qualquer contexto: o fim de uma conversa não fecha o Chrome de outra no meio. Encerrar e apagar o perfil esquecem todos os contextos; o Chrome que fecha (pausa,
  queda) esquece as abas; no religado, a aba reaberta volta ao contexto que estava naquela página (QA do PR #569: antes,
  o primeiro que chegava adotava todas e lia a página da outra conversa), e a que não era de ninguém fica com o primeiro.
- Só a pessoa segura o navegador para os outros: no controle, com um pedido aberto (login, ajuda, aprovação) ou gravando
  uma tarefa, a aba dela fica na frente e os outros contextos ouvem `pessoa_em_outra_aba` ("tente de novo em 1 ou 2
  minutos"), sem tocar no motor nem no lugar. Nenhum texto para o bot manda a pessoa clicar em Encerrar. A aba anônima
  (XUM-66) de um contexto que ainda trabalha também segura; terminado o turno dele, o próximo contexto volta ao perfil do
  bot. Trocar de perfil com outro contexto que ainda trabalha é recusado (`perfil_em_uso`): fecharia a página dele; o
  contexto que terminou não segura a troca.
- A ação aprovada roda na aba do contexto que a pediu: a troca de contexto a traz para frente, e a conferência da aba
  (XUM-65) recusa se ela não é mais a mesma.
- A vista mostra todas as abas do Chrome; com mais de um contexto, cada uma diz de quem é (`AbaNavegador.de`: o título
  da tarefa ou "Conversa") e a barra as agrupa. A aba ativa é a do contexto que mexeu por último. A pessoa no controle
  troca de aba e traz o contexto dono para frente.
- Teto de `CONTEXTOS_MAX` (8) contextos guardados por bot; o usado há mais tempo sai e as abas dele fecham.
- Continua um Chrome por bot: abas a mais, nunca Chromes a mais, então a cota de navegadores por pessoa (XUM-61/67) não
  muda. Vale para todos os lugares (nod, Mac, Windows, máquina), porque só usa `abas`, `abaNova`, `abaTrocar` e
  `abaFechar` do motor.

## Alternativa descartada (por agora)

Um daemon do agent-browser por contexto, ligado ao mesmo Chrome por `--cdp`: cada um teria a própria aba ativa, e a
pessoa no controle de uma aba não seguraria as outras. Exige stream, vista e controle por contexto, e muda os quatro
lugares do motor. **Gatilho de reversão:** se a espera `pessoa_em_outra_aba` aparecer na telemetria como gargalo real
(muitas por dia por bot), ou se a trava curta virar fila longa (o evento `fila` da trava do bot, `espera_ms` acima de
segundos), partir
para um daemon por contexto.

## Consequências

- duas conversas ou tarefas do mesmo bot usam o navegador ao mesmo tempo, cada uma na sua aba e com os mesmos logins;
- `sessao_de_outro_contexto` e o lease de 15 min deixam de existir; a telemetria ganha `pessoa_em_outra_aba`;
- com a pessoa no controle de uma aba, as outras conversas esperam a devolução (ou a volta automática do controle);
- a aba ativa do Chrome alterna entre as conversas conforme elas mexem; o painel diz de quem é cada uma.

# ADR-206 — Escada de autonomia: ficha, tipos de caso, degraus, exemplos e ajustes sugeridos

Status: proposta (2026-12-11, decisões do Marlon; desenho no Paper "nod · Workflows", páginas V11, V12 e V13; plano em
[docs/planos/escada-de-autonomia.md](../planos/escada-de-autonomia.md)) · Continua a ADR-205 (medir e mostrar). Usa a
ADR-004 (trilha sem texto livre), a ADR-135 (registro de ações), a ADR-140/142 (colunas e passagem), a ADR-154
(aprovação presa à fala), a ADR-166 (regras e revisor) e a ADR-170 (flags remotas).

## Contexto

A ADR-205 mede quanto do quadro sai sem a pessoa e não muda nada no que o bot pode fazer. O passo seguinte muda: um
tipo de caso que a pessoa aprova sempre como estava passa a andar sem ela, e a bot passa a propor o que tiraria a
próxima tarefa do caminho da pessoa. As decisões que seguravam esse passo foram tomadas em 2026-12-11.

A fase 1 classifica o caso pelo histórico da tarefa, sem olhar conteúdo. Isso não distingue "aprovada como estava" de
"aprovada com ajuste", que é o sinal de que toda a escada depende. Hoje o texto do que a pessoa muda só existe em
`quadro_lotes.antes` (a foto da tarefa antes de cada lote) e em `itens_aprovacao` (texto original e final).

## Decisão

1. **A comparação é por ficha, não por leitura de texto.** A coluna que tem conferência declara uma ficha: os campos
   que a pessoa confere ali. O bot entrega a ficha preenchida; o ajuste é a lista de campos que mudaram. Comparar,
   classificar o caso e validar antes de sair viram código de domínio puro. Texto livre entra só como anexo do caso,
   comparado por hash.
2. **A unidade que sobe de degrau é o tipo de caso**, um critério fechado sobre os campos da ficha. A bot propõe os
   tipos a partir das primeiras tarefas e a pessoa confirma. Há sempre o tipo "demais casos". Mudar o critério cria
   versão nova e zera a contagem.
3. **Quatro degraus por tipo de caso:** só rascunha, sempre pergunta, pergunta na dúvida, faz sem você. Sobe com **20
   seguidas** aprovadas como estavam; um ajuste ou uma recusa zera; uma contestação zera e desce um degrau na hora.
   Subir é sempre um clique da pessoa num cartão, nunca automático e nunca por fala no chat (ADR-154). A trava "fica
   com você" ganha de qualquer degrau.
4. **No degrau "faz sem você" o servidor confere antes de deixar sair.** A ficha passa por validação de faixa e de
   destino no servidor; sem ficha válida o caso cai para "sempre pergunta". A pessoa confere **1 em cada 10** por
   amostra, escolhida por hash do id do caso (reproduzível). O degrau só reduz perguntas dentro do que o modo do bot
   já permite: credencial, bloqueio, só leitura e teto do time ganham de qualquer degrau.
5. **Exemplos guardam conteúdo, com prazo.** O conteúdo do caso (entrada, proposta, final) fica numa tabela separada
   dos fatos, com `expira_em` de **90 dias**, retirada a pedido e sem cópia na trilha. O número de 90 dias é o ponto de
   partida do código; a retenção e a base legal **pedem validação jurídica antes de a flag ligar para qualquer conta
   de cliente**.
6. **Ajuste sugerido é qualquer ajuste, sem lista fechada de tipos.** A cada balanço a bot analisa por que as tarefas
   passaram pela pessoa e propõe a mudança onde o problema está: instrução, rotina, quadro, entrada do pedido, acesso,
   quem faz o quê. Um ajuste é um diagnóstico (o motivo e os casos que o provam) mais um **lote de ações do registro**
   (ADR-135), as mesmas que a bot já executa pelo chat. Ligar aplica o lote, com a trilha e o Desfazer de cada ação.
   Ação que só a pessoa pode fazer vira ajuste "você faz": a bot explica e leva até a tela. Ação que apaga não entra.
   Só há sugestão com 5 casos ou mais pelo mesmo motivo, e nada liga sozinho.
7. **O ensaio roda na fila dos turnos**, como turno de bastidores da pessoa, sem efeito externo, com o custo estimado
   à vista antes de rodar e um teto por pessoa. O valor do teto **pede validação financeira**. A análise de cada
   balanço usa o mesmo teto.
8. **Ao fechar o período há só o cartão** (ADR-205, emenda 3), em Sua vez e no topo de Tarefas. A bot não manda
   mensagem no chat. O cartão ganha a linha "para o próximo período" com o ajuste de maior ganho.
9. **Cada fase tem flag própria** (ADR-170), desligada por padrão: a ficha e os exemplos, os degraus, os ajustes.
   `quadro.autonomia` continua sendo só a medição.

## Ordem das entregas

Cada uma passa pelo Paper antes do código e é entregável sozinha.

| Entrega | O que traz | Depende de |
|---|---|---|
| A | Ficha na coluna, conferência por caso, "como estava" × "com ajuste" na conta, exemplos com prazo e retirada | validação jurídica para ligar fora de conta interna |
| B | Tipos de caso propostos pela bot, degraus, cartão de subir, amostra, validação da ficha no servidor | A |
| C | Ajustes sugeridos: análise por balanço, proposta de ações, ligar e desfazer, linha no cartão de balanço | A; teto de custo validado |
| D | Ensaio de um ajuste sobre os exemplos | A e C |

## Em aberto

- A unidade do ganho de um ajuste na tela: tarefas por mês ou horas da pessoa.
- Se tirar uma parada pode ser proposto antes das 20 seguidas.
- Por quanto tempo um ajuste dispensado não volta.
- O valor do teto de custo do ensaio e da análise (validação financeira).
- Retenção e base legal dos exemplos (validação jurídica).

## Consequências

- A conta da ADR-205 ganha um desfecho a mais por caso com conferência; o quadro sem ficha segue contando como hoje.
- O registro de ações passa a ser também o vocabulário dos ajustes: ação nova no produto pode ser sugerida sem código
  novo na Autonomia. Em troca, toda ação que entrar num ajuste precisa de Desfazer.
- As regras `aprovacoes.*` continuam fora do chat (um bot não se dá alçada pela conversa): um ajuste que mexe em regra
  do revisor é sempre do tipo que a pessoa liga pela tela.
- Há chamada de modelo fora de um turno pedido pela pessoa (a análise do balanço). Ela só roda com a flag dos ajustes,
  dentro do teto, e aparece no custo do dia.

## Gatilho de reversão

- Um caso sair no degrau "faz sem você" com ficha fora da faixa validada: a flag dos degraus desliga e todos os tipos
  voltam a "sempre pergunta" até a causa ser entendida.
- Menos de 4 em cada 5 ajustes ligados terem o efeito que o ensaio previu: o ensaio deixa de ser mostrado como prova e
  vira só ilustração, até ser calibrado.
- Validação jurídica negar a guarda de conteúdo: os exemplos passam a guardar só os nomes dos campos ajustados (sem
  valores), e o ensaio deixa de existir.

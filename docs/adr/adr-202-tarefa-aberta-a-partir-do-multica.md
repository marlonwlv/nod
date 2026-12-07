# ADR-202 — A tarefa aberta a partir da issue do Multica

Status: proposta (2026-12-04, pedido do Marlon: o REA da issue do Multica e as 10 regras aprovadas; desenho no Paper
"nod · Quadro e tarefas" › "Tarefa aberta · a partir do Multica", T1–T6) · Usa a ADR-135 (paridade tela × chat), a
ADR-142 (passagem), a ADR-162 (precisa de você), a ADR-165 (passos do run) e a ADR-185 (lê ao fim do passo).

## Contexto

A tarefa aberta (K6-b) já era a issue do Multica de 10/11, mas sem página própria e sem as regras que o REA da versão 0.14
do Multica mostrou: despertadores, subtarefas em etapas, bloqueios, a prévia de quem a mensagem aciona, ações rápidas,
turnos silenciosos dobrados, conversas resolvidas, duplicadas, entregas com versão e seguir em dois níveis. As regras que o
nod já tinha copiado (handoff, "precisa de você", passos do run, "lê ao fim do passo") ficaram de fora.

## Decisão

1. **O composer é o campo da tarefa aberta no computador.** Com a tarefa aberta, "Mensagem para Dante sobre a NOD-510"
   vira o comentário da tarefa (o mesmo envio do campo da linha do tempo, que fica escondido e é preenchido pelo
   composer), para quem a linha "Vai para" mostra — com a escolha do destinatário ocupado: entrar no turno atual, esperar,
   parar e recomeçar, só comentar. Antes ele mandava um recado à conversa do bot dono do quadro. Anexos e comandos "/"
   seguem o caminho de antes; no celular nada muda. Esc no composer vazio fecha a tarefa, como o campo de antes.
2. **Conversa resolvida** (0194, `quadro_comentarios.resolvida_em`): a raiz da thread se dá como resolvida e se reabre
   (`resolver_conversa`, tela e `gerir_quadro`); a linha do tempo a recolhe numa barra. Ninguém é acionado.
3. **Duplicada** (0195, `quadro_tarefas.duplicada_de`): `mudar_tarefa {duplicada_de}` leva a tarefa a Cancelado ligada à
   original (sem status, Cancelado com o motivo "duplicada de X"); a marca só vive em Cancelado — sair de lá a tira. A
   faixa "Duplicada de …" leva à original; "Não é duplicada" tira a marca e volta a tarefa para o Backlog (ninguém começa
   sozinho). A original lista as duplicadas na lateral.
4. **Subtarefas em etapas e bloqueios** (0196, `mae_id`, `etapa`, `bloqueada_por`): `criar_tarefa`/`mudar_tarefa` com
   `mae`, `etapa`, `bloquear`, `desbloquear`. Um nível só (a subtarefa não tem subtarefas); a mãe e os bloqueios já
   existem (o bot cria a mãe numa chamada e as subtarefas na seguinte). A etapa N espera as de número menor: na
   subtarefa, os bloqueios são as irmãs da etapa anterior que não terminaram mais os marcados à mão; o status não muda
   sozinho. O quadro lido pelo bot traz `mae` e `etapa`.
5. **Seguir** (0197, `quadro_tarefas.seguir`, a chave é a pessoa — a dona e quem participa do quadro, pela porta): "importante" é o padrão (os avisos de sempre); "tudo"
   também avisa cada comentário de bot na tarefa; "nao" deixa de seguir — só a pergunta à pessoa chega (a menção, o
   freio, o atraso e o comentário de bot ficam de fora). `seguir_tarefa` só a pedido da pessoa.
6. **Despertadores, fase 1:** a volta marcada de um run (me_chame_as na hora, ou quando a CI do PR terminar) é o
   despertador da tarefa, com "Acordar agora". **Ações rápidas:** o catálogo padrão ("Revisar o PR" só com PR; nada sem
   responsável); o clique manda o pedido como comentário.
7. **Acordar pelas etapas e bloqueios** (0198, `quadro_comentarios.despertou`): depois de cada lote, a etapa que fechou
   escreve "Etapa N concluída (k de k). A etapa N+1 pode começar." na mãe e acorda o responsável dela; a tarefa cujos
   bloqueios terminaram todos recebe "Os bloqueios terminaram: pode começar." e o responsável acorda. Uma vez por etapa ou
   tarefa, dentro do limite da corrente (ADR-063); o status não muda.
8. **Na tela, sem dado novo:** os turnos do trabalho que terminaram sem comentário (dois ou mais seguidos) viram "3
   turnos de Dante sem novidade"; as Entregas são linhas por nome com a versão (v3) e a lista das versões; o Registro de
   execução começa recolhido ("3 · rodando"); a seção de PRs só aparece com PR; o × saiu do topo (o "‹ Quadro" e o Esc
   voltam).

## Despertadores próprios (0199, 0200)

9. **O despertador da tarefa** (`quadro_despertadores`): acorda um bot para fazer o `pedido` — por **condição** (o PR
   passar nos testes, ser mergeado, ter conflito, a tarefa entrar numa coluna; uma vez ou sempre que acontecer; com prazo
   que acorda ou encerra ao vencer), num **horário**, ou **repetindo** a cada N minutos até uma hora e no máximo N vezes.
   Um laço do servidor (a cada minuto) olha cada um: a condição dispara na passagem de falso a verdadeiro e não pelo que o
   próprio bot fez; o disparo é o comentário do sistema ("nod", com o relógio) e o turno do bot, ou a carona no turno dele
   que já espera na tarefa; 8 disparos em 20 minutos pausam ("Retomar" volta). Pela tela é o popover "Novo despertador" do
   T3; pelo bot, `despertar`, `parar_despertador`, `retomar_despertador` (o bot cria para si mesmo; para outro bot, só a
   pedido da pessoa — o "criado por Dante, em seu nome").

## Propostas P1–P5 do Paper (04/12 e 07/12, aprovadas pelo Marlon)

10. **Edição inline (P1):** título e descrição em edição têm só um fundo suave e a dica "Enter salva · Esc desfaz"; sem
    contorno nem anel (no alto contraste, o contorno do sistema volta).
11. **Lateral (P3):** sem o título "Propriedades"; Prioridade, Labels e Prazo vazios ficam na linha, apagados (saiu o
    "+ Propriedade"); a linha Quadro é o seletor que move (busca, quadros por projeto; saiu o "Mover para / Mover");
    a ordem é propriedades, Entregas, Despertadores, Duplicadas, PRs, Registro e Histórico; as ações rápidas moram na
    linha "Vai para". A lista de quadros da pessoa passa a trazer o nome do quadro e o do projeto.
12. **Atividade × comentários (P4, a partir do Multica 0.14):** os eventos são linhas (ícone, quem, o quê, hora); os
    seguidos viram "N atividades" e só o último bloco vem aberto, com até 8 ("Mostrar mais N"); o aviso do quadro sem
    conversa é atividade. Cada comentário é um card com as respostas dentro e "Responder a Dante…" no pé, que abre o campo
    ali (Esc vazio fecha). No celular, o "Responder" de antes.
13. **Pergunta presa acima do campo (P2b, 0202 `quadro_tarefas.pergunta_opcoes`):** `mudar_tarefa` aceita, junto com a
    pergunta, `opcoes` (2 a 4) e `recomendada` (o índice); a tarefa guarda a recomendada em primeiro, e a pergunta nova
    sem opções as zera. Com o composer, enquanto a tarefa espera quem lê, o painel ("Dante espera sua resposta", a
    pergunta e as opções) toma o lugar do "Vai para"; um clique, ou Enter no campo vazio, responde com a recomendada; o
    que a pessoa escreve no campo é a resposta. Na Atividade, a pergunta aberta é uma linha só.
14. **Seletores das propriedades (P5, 07/12, aprovada pelo Marlon):** Status, Responsável, Prioridade, Labels e Prazo
    deixam o select do sistema, o campo tracejado e o calendário do navegador. Cada valor é um botão que abre o popover do
    "Mover para outro quadro" (P3): busca com o foco, ✓ no atual, ↑ ↓ / Enter / Esc. Status por grupo, com "↳ quem recebe"
    na coluna com passagem; Responsável com "Sem responsável" e "trabalhando" (o bot com tarefa rodando neste quadro);
    Prioridade sem busca; Labels marca várias sem fechar e cria pela busca com uma das 9 cores (a de partida é a que o
    servidor daria pelo nome); Prazo com atalhos, texto livre ("sexta", "15/12", "em 3 dias") e o calendário do nod, e o
    prazo dito como gente fala ("Hoje", "Ontem, 6 dez"). A escolha é o mesmo `mudar_tarefa` de antes (lote com Desfazer);
    criar label é o `criar_label` de sempre. Saiu a nota "Ada vai começar" sob o select (o seletor mostra "↳" e o handoff
    confirma). O celular segue com as folhas dele.

## Fora desta decisão

- O catálogo de ações rápidas por workspace (Configurações › Agentes); hoje é o catálogo padrão.

## Gatilho de reversão

Se a pessoa estranhar a mensagem do composer indo à tarefa e não ao bot dono do quadro (medir pelos recados que viram
"Sobre a tarefa X do quadro" na conversa depois da troca), volta o recado e a linha "Vai para" fica só no campo da linha do
tempo.

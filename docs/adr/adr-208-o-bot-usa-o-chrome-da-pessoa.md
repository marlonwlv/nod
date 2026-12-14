# ADR-208 — O bot usa o Chrome da pessoa (a extensão do nod)

Status: aceita (2026-12-14, pedido do Marlon) · Usa a ADR-021 (a máquina puxa o trabalho), a ADR-031 (chave com o escopo
alegado e hash no servidor), a ADR-190 (o navegador do bot e o `MotorNavegador`), a ADR-197 (três lugares do bot) e a
ADR-135 (paridade tela × chat).

## Contexto

O navegador do bot (ADR-190) roda no servidor ou no Mac/PC da pessoa, num Chrome à parte, e começa sem login nenhum: a
pessoa traz os logins um a um ("Trazer do meu Chrome") ou entra de novo em cada site. O pedido do Marlon em 2026-12-14
foi o caminho inverso: o bot trabalhar **no Chrome que a pessoa já usa**, com os logins que já estão lá, à vista dela.

A referência foi a extensão do Builders Bot (v1.1.0), estudada com o REA (análise estática do pacote instalado; nada do
código dela foi copiado). O que ela faz e que guiou o desenho: controla abas pelo `chrome.debugger`; o bot só toca nas
abas que ele mesmo abriu, juntas num grupo de abas; pareamento com um toque de cada lado e janela de dois minutos; um
piso de sites bloqueados (banco, corretora, cofre de senhas, conta, governo) até a pessoa liberar; parar pelo menu, por
atalho e pelo "Cancelar" da faixa do Chrome; canais de terceiros não usam o Chrome da pessoa.

## Decisão

1. **A extensão do nod (`extensao-chrome/`, a mesma do "Trazer do meu Chrome", id fixo pela `key`) ganha o controle de
   abas** pelo `chrome.debugger`. Versão 1.1.0, permissões novas: `debugger`, `tabs`, `tabGroups`, `storage`. JavaScript
   puro, sem build, como já era.
2. **Um lugar novo do navegador: `{ tipo: "chrome", nome: "seu Chrome" }`** (`LugarNavegador`). O portão do navegador
   não muda: o lugar entrega um `MotorNavegador` remoto (`criarMotorRemoto`), e a extensão implementa as operações do
   motor (`OPERACOES_MOTOR_NAVEGADOR`), uma ida e volta por ferramenta. O servidor confere a forma de cada resposta
   (`operacoes-remotas.ts`), como faz com o app do Mac.
3. **A extensão fala direto com o servidor por HTTPS, sem programa instalado.** Ela puxa (`POST /api/extensao/puxar`,
   long-poll de 20 s; cada volta é a presença) e responde (`POST /api/extensao/resultado`). A fila é um `canal-maquina`
   só das extensões, separado do das máquinas: um Chrome conectado não é um aparelho com o app do nod. O Builders Bot usa
   native messaging com o app local; o nod é web e o servidor fica na nuvem, então o host nativo não serviria.
4. **Pareamento com um toque de cada lado.** A pessoa logada pede o código (8 letras, dois minutos, uso único;
   `POST /seu-chrome/pareamento`); a página do nod entrega o código à extensão (`externally_connectable`, só as origens
   do nod), que abre a página "Conectar este Chrome ao nod?" com o código e o que muda; só no "Conectar" de lá a extensão
   troca o código pela chave (`POST /api/extensao/parear`). Fora do Chrome (Safari, app do nod), a pessoa digita o código
   na extensão. A chave segue o molde da chave de máquina (ADR-031): aparece uma vez, o servidor guarda o hash
   (`seu_chrome_extensoes`, 0206, `privado`). Dez códigos errados por minuto travam a origem. Até cinco Chromes por pessoa.
5. **O bot só usa o Chrome da pessoa no turno que ela mesma abriu na conversa com ele** (`turnoUsaSeuChrome`: origem
   `conversa`, entrada confiável, sem procuração). Rotina, sala, pedido de outro bot, ligação e texto de fora seguem no
   navegador do bot. Com um Chrome conectado, ligado e com "Os bots usam este Chrome", esse turno vai para ele antes de
   qualquer outro lugar; a pessoa desliga o uso sem desconectar (Configurações › Computadores › Seu Chrome).
6. **Só as abas que o bot abriu.** Elas nascem em segundo plano, num grupo de abas "nod" (sem `tabGroups`, a aba fica
   solta e ainda é do bot), até oito por bot. O foco é emulado (`Emulation.setFocusEmulationEnabled`) para a leitura e o
   print funcionarem sem roubar a tela. No fim do turno o depurador sai (a faixa some) e o grupo se recolhe; as abas
   ficam para a pessoa ver.
7. **Sites protegidos ficam bloqueados na extensão** (`sites-protegidos.js`): banco, corretora, cofre de senhas, página
   de conta (Google, Apple, Microsoft) e governo respondem `recusado` até a pessoa liberar o site no menu da extensão. A
   liberação nunca nasce de um pedido do bot. Páginas que não são http(s) e a loja de extensões nunca abrem. As
   aprovações do servidor (enviar, apagar, pagar: ADR-190) continuam valendo por cima.
8. **Parar é sempre da pessoa:** "Parar tudo" no menu da extensão, Alt+Shift+K, ou o "Cancelar" da faixa do Chrome. Os
   bots saem de todas as abas e ficam sem agir ali até ela tocar em "Retomar". O bot recebe `recusado` com a frase.
9. **A leitura não mostra senha.** A árvore vem do `Accessibility.getFullAXTree`; o valor de campo protegido nunca
   entra. Os JS de página (campos de login, elemento focado, descrever elemento) são o MESMO texto do motor do servidor,
   num arquivo gerado (`scripts/extensao-chrome/gerar-js-de-pagina.ts`) que um teste compara.
10. **Telas:** o bloco "Seu Chrome" em Configurações › Computadores e a linha "Seu Chrome" no passo dos apps do
    onboarding (Instalar no Chrome → Conectar → Conectando… → Conectado). No chat, a linha do navegador diz "no seu
    Chrome". Ações no registro: `seu_chrome.conectar`, `seu_chrome.usar`, `seu_chrome.desconectar` (no chat: falta,
    NOD-396).
11. **Chave de desligar:** `NOD_SEU_CHROME=0` tira o recurso do servidor (as rotas somem e a tela não mostra o bloco).

## Fica para depois

- Baixar arquivo, salvar em PDF, enviar arquivo a um site e trazer cookies de fora: a extensão responde `indisponivel`
  com a frase (o bot avisa a pessoa).
- Aba anônima, iframe de outro site (o bot clica por posição) e a vista ao vivo por stream (o painel mostra os prints).
- O caminho pelo chat das três ações (NOD-396).

## Alternativas recusadas

- **Host nativo, como o Builders Bot.** Exigiria o app do nod instalado e aberto; quem usa o nod pelo navegador ficaria
  de fora, e a extensão já tem como falar com o servidor.
- **A extensão só repassa CDP cru e o motor fica no servidor.** Uma leitura da página viraria dezenas de idas e voltas
  pela internet. Com as operações do motor na extensão, cada ferramenta é uma ida e volta.
- **Usar o Chrome da pessoa em rotinas e salas.** Ninguém estaria olhando, e um texto de fora poderia levar o bot a
  agir com a conta dela.

## Gatilho de reversão

- Um bot agir, pelo Chrome da pessoa, numa aba que ela abriu, ou num site protegido sem ela ter liberado: desligar com
  `NOD_SEU_CHROME=0` no mesmo dia e corrigir antes de religar.
- A Chrome Web Store recusar a permissão `debugger` em duas revisões seguidas: voltar a extensão ao 1.0.0 (só cookies) e
  levar o controle de abas para o app do nod (host nativo).
- Mais de 5% dos comandos enviados ao Chrome da pessoa em sete dias voltarem `tempo_esgotado` ou `efeito_desconhecido`
  (telemetria do portão, lugar `chrome`): trocar o long-poll por WebSocket.

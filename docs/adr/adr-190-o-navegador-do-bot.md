# ADR-190 — O navegador do bot: um Chrome só dele, dirigido pelo agent-browser, ao lado do computador

Status: proposta (2026-11-20, frente "Navegador, computador e seu Mac") · Usa a [ADR-021](adr-021-a-ponte-de-execucao-o-app-local-puxa-o-servidor-nunca-di.md)
(a máquina puxa) e a [ADR-135](adr-135-registro-unico-de-acoes-e-paridade.md) (paridade), sem mudá-las · Fica ao lado da
[ADR-037](adr-037-computadores-por-bot.md) (computador do bot) e da [ADR-138](adr-138-tela-ao-vivo-por-vnc.md) (tela por
VNC), que seguem iguais · Executa o lado do navegador da [ADR-177](adr-177-dinheiro-e-segredos-sem-o-bot-ver.md) (o
segredo vai do cofre ao campo).

## Contexto

Em 2026-11-19 o Marlon decidiu que o nod terá três lugares para o bot trabalhar: o navegador, o computador próprio do
bot e o computador da pessoa. O navegador vem primeiro. Comparamos três referências:
- OpenMausBot: um Chrome headless por perfil, gerido pelo servidor com o agent-browser, visto por screencast JPEG.
- nightly-labs/openbot: Electron, CDP, 35 ferramentas com busca de catálogo, cofres e "Teach a task".
- CopilotKit/OpenBot: container com Playwright e portão de política.

A comparação está no artifact "Onde o bot trabalha".

Em 2026-11-20 ele recusou a recomendação de reaproveitar o Chrome do computador do bot. Ele quer o navegador como nas
referências, com paridade de recursos e a experiência em primeiro lugar. As decisões dele, uma por uma:
- **Motor:** o agent-browser, mais testado pela comunidade; trocar por um próprio só se não performar.
- **Aprovação:** fica, sem pesar na experiência.
- **Ferramentas:** as ~30, com catálogo enxuto, `eval` e script com travas, CSS e pixel.
- **Cofres:** 1Password, Bitwarden e o cofre do nod já na primeira entrega.
- **Ensinar tarefa:** já na primeira entrega.
- **Vista:** ao vivo, com boa experiência.
- **Lugar:** o navegador roda no servidor do nod ou no Mac, e a pessoa só responde se o bot continua com o Mac desligado.

As telas estão no Paper, arquivo "nod · Chat e conversa":
- linhas 1, 5 e 1+5;
- detalhes D0–D9, D1b, D1c e D1d;
- L (login e cofre), A (aprovações) e T (ensinar);
- M e N (onde mora);
- jornadas J e K.

## Decisão

1. **Um Chrome por bot, separado do computador.** O navegador do bot é uma sessão do agent-browser (versão fixa,
   `agent-browser@0.43.0`, binário nativo do pacote npm), com um perfil próprio por bot e o estado cifrado
   (`AGENT_BROWSER_ENCRYPTION_KEY`). Ele não toca no Chrome do Xvfb do computador (ADR-037). Os dois aparecem como
   lugares diferentes na tela: Navegador e Computador.
2. **Ferramentas `navegador_*`, origem `navegador` no plano.** São 12 diretas (`abrir`, `ler`, `clicar`, `preencher`,
   `tecla`, `rolar`, `esperar`, `ver`, `entrar`, `pedir_ajuda`, `buscar`, `usar`) e 19 no catálogo, chamadas por
   `navegador_buscar` e `navegador_usar` (`src/contracts/ferramentas-navegador.ts`). Referências como `@e3` valem só para
   a última leitura. O portão é `src/adapters/fundo/navegadores.ts`, no molde de `computadores.chamar`: catálogo,
   validade do plano, parada, esquema, controle, aprovação e trilha. O resultado volta não confiável.
3. **Aprovação só no ponto sem volta** (`src/domain/navegador-aprovacao.ts`, quadro A).
   - A classe sai do alvo que o SERVIDOR resolveu da última leitura (papel e nome acessível do botão), nunca do que o
     modelo diz.
   - Abrir, ler, preencher, rolar e baixar nunca pedem.
   - Apagar pede no manual e no automático.
   - Enviar pede no manual e vai ao revisor no automático.
   - Pagar pede sempre, com Touch ID, a não ser que a pessoa tenha dado um teto para aquele site (A2).
   - Trocar senha, e-mail ou segurança da conta é sempre a pessoa que faz.
   - "Não perguntar de novo" vale para destinos de envio, nunca para dinheiro (A3).
   - Como ficou (2026-11-20): o pedido entra na vista (`pedido.tipo "aprovacao"`, com a pergunta, o botão, a `caixa` do
     alvo e o `lembrar`) e se responde pela MESMA decisão (`POST /decisoes/:id/decidir`; o `sempre` do cartão é o
     "Não perguntar de novo"). O destino só vale se o `para` de `navegador_clicar` aparece no texto da página ou no título
     da aba. O combinado de antemão (A2) é a `navegador_combinar` do catálogo: a resposta grava o teto (ou o destino) por
     site em `liberacoes`. A web não tem o fluxo de passkey: pagar e o teto pedem o Touch ID do app do Mac
     (`systemPreferences.promptTouchID`, pela fila) na hora de executar, por qualquer caminho; sem o app, vale o botão e
     o cartão avisa. O revisor do Automático (ADR-115) ainda não olha o navegador: no automático, envio passa.
4. **Vista ao vivo por screencast, não por VNC.** O agent-browser já transmite quadros JPEG, abas e estado por
   WebSocket, e recebe `input_mouse` e `input_keyboard`. O servidor repassa à web em
   `/api/t/:tenant/agentes/:id/navegador/vivo`, só para a dona. A entrada da pessoa só passa com ela no controle.
   Nada do nod cobre a imagem (D1d): a pílula mora numa faixa de 52 px embaixo, como na tela cheia do computador.
   - Emenda (2026-11-20): o tamanho do Chrome do bot acompanha quem assiste. Com o Chrome fixo em 1280×720, o painel, a
     folha do celular e a gravação mostravam a imagem com uma faixa cinza enorme embaixo. A web manda pelo canal ao vivo
     `{t:"tamanho", w, h}` (a área da vista em CSS px) 600 ms depois do fim de um redimensionamento (`EntradaNavegador`;
     conferido em `lerEntradaNavegador`, 120–8192). O servidor põe o viewport (`set viewport` do agent-browser; na
     máquina, a operação `tamanho` da fila) em largura = clamp(round(w × 1,6), 800, 1440) e altura = largura × h / w,
     arredondada, até 2400 (`viewportDeQuemAssiste`). Só muda com mais de 4% de diferença em algum lado
     (`viewportMudouMuito`; era 8%, e o que sobrava virava faixa cinza embaixo da imagem; a faixa do aviso do site não conta). Sem ninguém assistindo, fica o último; o Chrome que liga de novo nasce no padrão e ganha o
     tamanho pedido quando fica ao vivo. Mudar o tamanho derruba a última leitura do bot: a referência velha ouve "a
     página mudou de tamanho; leia de novo". A vista enche a área, e o clique segue mapeado pelo tamanho real do quadro.
5. **Onde mora** (`src/domain/navegador-lugar.ts`, M e N). A pessoa responde só "Continuar com o seu Mac desligado".
   - Desligado (padrão): o navegador roda no Mac, pelo app.
   - Ligado: roda "no nod" (o servidor), ou numa máquina sempre ligada da pessoa, pelo nome que ela deu ("na vm-sp").
     Com várias, vale a mesma em que o computador do bot mora.
   - Máquina fora do ar: roda no nod daquela vez, a não ser que a pessoa tenha travado "Só na vm-sp".
   - A frase de baixo sempre diz onde; "servidor", "VM" e "nuvem" nunca aparecem.
   - Na máquina da pessoa, o app puxa os comandos (ADR-021) e empurra os quadros por um WebSocket que ele mesmo abre.
   - Como ficou (2026-11-20, atrás de `NOD_NAVEGADOR_NA_MAQUINA=1`, só no modo compartilhado): o portão fala com um
     motor remoto (`src/adapters/navegador/motor-remoto.ts`) que põe cada chamada na fila da máquina
     (`canal-maquina.ts`; long-poll `POST /api/maquina/navegador/puxar`, resposta em `navegador/resultado`). A máquina roda
     o mesmo `criarMotorAgentBrowser` (`src/adapters/executor/navegador.ts`), no app do Mac e no motor do Linux. A
     máquina que faz o long-poll é a que está "ligada" para o navegador. Um app conectado que não faz o long-poll é de
     uma versão sem o navegador, e a vista pede para atualizar.
   - A vista: o servidor manda `assistir` com um token de uso único. A máquina liga o stream local e disca para
     `/api/maquina/navegador/vivo/:agenteId?t=`. Sobem só `frame`, `tabs` e `status`. Descem a entrada (`input_*`) e o
     relay (tecla e `insertText`), conferidos de novo na máquina.
   - O lugar é decidido a cada chamada e a cada "ligar" (`decidirLugarDoNavegador`). As entradas são as preferências
     (0180, mais `no_nod` da 0181), as chaves vivas da pessoa (Linux = sempre ligada, na ordem de conexão), quem puxa o
     navegador agora e onde o computador do bot mora.
   - Espera: a vista vai a `erro` com a causa ("Seu Mac está desligado") e o bot lê a instrução. Desvio: roda no nod e
     a conversa ganha a linha "Fiz no nod" uma vez por queda.
   - O Chrome no Mac: o Google Chrome do sistema quando existe, senão o Chrome for Testing que o `agent-browser install`
     baixa na primeira vez (o bot ouve "tente em 2 min" enquanto isso). O binário do agent-browser vai fora do asar, em
     `Contents/Resources/agent-browser`.
   - O Chrome no Linux: `NOD_NAVEGADOR_CHROME`, senão o Chromium do computador em /opt/nod-motor/chromium, senão um do
     PATH. O agent-browser vem da instalação do motor, em /opt/nod-motor/navegador.
   - A chave que cifra os perfis na máquina é dela (`<dados>/navegadores/segredo`, 0600) e nunca vai ao servidor.
   - Como ficou na tela (2026-11-20, Paper M, J, K e N; `web/lib/navegador-lugar-tela.ts`):
     - A pergunta vem uma vez por bot, como cartão na conversa dele (`navegador_pergunta`). Ela aparece quando a pessoa
       cria uma rotina de um bot com navegador para uma hora em que o Mac costuma estar desligado, ou quando uma rotina
       vai usar o navegador com o Mac desligado. Sem histórico de uso do Mac, a hora conta como fora de 8h–20h
       (`macCostumaEstarDesligado`). A 0182 marca quando a pergunta foi feita e quando foi respondida.
     - Respondida, o cartão vira "Você escolheu: … · Desfazer".
     - O pedido feito pela conversa com o Mac desligado ganha o cartão "Seu Mac está desligado" (ação
       `navegador.mac_desligado`). "Fazer agora" liga o continuar e retoma o turno; "Quando o Mac ligar" guarda o turno
       (`retomar_turno_id`), que continua quando o app do Mac volta a puxar o navegador (`aoLigar` do canal).
     - O painel do bot tem a linha "Com o Mac desligado" com o interruptor. Sem o app, a linha vira "Onde a Ada
       trabalha", sem interruptor. Tocar na frase abre a lista de N.
     - A linha de atividade termina com o lugar ("· no nod").
6. **Logins sem o bot ver** (L).
   - `navegador_entrar` pede o login na conversa (azul) e oferece primeiro o item do cofre que casa com o site: cofre do
     nod (cifrado no servidor), 1Password (`op`, no app do Mac, ADR-177) ou Bitwarden (`bw`, no app do Mac).
   - O valor vai do cofre ao campo como digitação pelo canal de entrada do Chrome. Nunca passa por argv, log, conversa
     ou modelo.
   - Enquanto o segredo está na página, a vista e a leitura do bot ficam travadas até a URL mudar
     (`src/domain/navegador-sensivel.ts`). A árvore entregue ao modelo troca o valor de senha, cartão e código por
     `[campo protegido]`.
   - O código de SMS entra num campo privado do cartão e vai direto para a página.
   - Como ficou (2026-11-20): o cartão (`pedido.tipo "login"`) traz as opções sem segredo, montadas na hora: o cofre do
     nod do site e, com o app do Mac ligado, os itens do 1Password (`op item list`) e do Bitwarden (`bw list items`) que
     o app achou, pela fila da máquina (`mac-da-pessoa.ts`). Com o Mac desligado, os itens vistos por último ficam cinza.
     `POST /agentes/:id/navegador/login` preenche: o usuário por `fill`, a senha pelo relay do daemon (`focus` e
     `insertText`, medidos), nunca por argv. Com o navegador no próprio Mac, o segredo não sai dele; em outro lugar, o
     app o devolve pela ponte e o servidor preenche e esquece. "Trazer do meu Chrome" lê os cookies DAQUELE site do Chrome
     do Mac (o macOS pergunta pelo Keychain) e os grava pelo relay (`cookies_set`, medido). "Entrar eu mesmo" guarda o que
     a pessoa digita só em memória, cifrado, por 5 min, e oferece guardar no cofre quando a página muda.
7. **Ensinar uma tarefa** (T). Com a pessoa no controle, o nod grava páginas, cliques (nome do botão) e campos (o
   rótulo, nunca o valor), até 200 passos ou 10 min (`src/domain/navegador-ensinar.ts`). "Salvar e ensinar" manda uma
   mensagem da pessoa com `passos-gravados.txt` anexado. A tarefa fica guardada no bot e
   `navegador_tarefa_ensinada` a devolve.
8. **Limites.**
   - O navegador pausa com 10 min sem uso e guarda as abas (D0, decisão 6).
   - No servidor, no máximo `NOD_NAVEGADORES_MAX` Chromes vivos (padrão 4, como o OpenMausBot no servidor). Quando
     passa disso, a vista diz que está na fila.
   - O servidor de produção (e2-medium) já está cheio: navegador "no nod" em produção pede uma máquina à parte,
     `NOD_NAVEGADOR_NO_SERVIDOR=1` só onde couber. Sem ela, "no nod" responde "indisponível" com o motivo, e o bot usa o
     Mac.

9. **O perfil do Chrome do bot fica com `--password-store=basic`**, que o agent-browser liga sozinho (medido em
   2026-11-20). É um desvio consciente da regra do computador do bot (AGENTS.md). A proteção aqui são o perfil e o
   estado cifrados pela chave de cada bot (HKDF da `NOD_CREDENTIAL_KEY`), e o fato de as senhas virem do cofre na hora,
   sem o Chrome guardá-las.

10. **Onde a tela desvia das pranchetas, e por quê** (conferência final de 2026-11-20, prancheta por prancheta; a matriz e
    os prints lado a lado estão no PR #243). Vale o que vem depois na lista de pranchetas e os achados da crítica de
    interface que o dono aceitou:
    - **Largura do painel:** 40% da área (D5), não os 580 px das telas 1a e C1. A página aparece reduzida porque o
      Chrome do bot tem no mínimo 800 px de largura (item 4, emenda).
    - **Barra de cima:** só ícones nas ações (D1, item 2), não o "Abrir em aba" escrito da C1. Com um lugar só, o seletor
      vira rótulo, sem fundo nem botão (crítica, achado 11).
    - **Pílula:** a da tela cheia de hoje, com os ícones dela (D1b: "iguais aos da tela cheia de hoje"). Sem o app do
      Mac, pagar diz "Pagar sem Touch ID" (crítica). O "terminou" vai na pílula ("✓ Terminou · 16h04", no formato da
      linha de atividade), não sobre a imagem (D1d).
    - **Faixa de aviso:** "Precisa de você" fica só com o motivo; a ação é a da pílula (crítica, achado 10).
    - **Abas do Chrome no painel estreito:** a partir de 4 à vista, as de fundo ficam só com o favicon (crítica, achado
      6).
    - **Aba de lugar:** diz "Navegador"; o título da página está na aba do Chrome logo abaixo e na dica (crítica, achado
      11). O × fica sempre à vista, como nas abas de tarefa (validação de 2026-11-19). O clique direito diz "Assumir o
      controle" e "Fechar os outros lugares" (crítica, achado 15). A fileira começa pela pílula do bot, que é a Conversa
      (Paper 10c A).
    - **Linha de atividade:** no modo pílula diz "Ver" e abre o painel; "Abrir" é do modo abas (C1 e C2, linhas 1+5).
    - **Pergunta da aprovação:** o rótulo do botão do site e o domínio da página ("Pagar R$ 3.780 no flytap.com?"); o
      servidor não conhece o nome de marca ("na TAP").
    - **Nova tarefa:** ⌃N no navegador, ⌘N no app do Mac (o ⌘N do navegador abre janela; web/lib/atalhos.ts).

### Revisão de 2026-11-22: o controle assumido à mão (teste do dono)

Teste do IMDb: a pessoa assumiu o navegador, depois pediu outra tarefa, e a Ada ficou presa. A ferramenta respondeu "a
pessoa está com o navegador (ou ele espera um passo dela)", a Ada leu isso como "provavelmente uma verificação do
site", e devolver não retomou nada porque não havia pedido aberto. Comparado com o OpenBot (a chamada espera a aba ser
devolvida e continua) e o OpenMausBot (recusa clara; o controle volta sozinho depois de minutos sem a pessoa mexer):

- **Mensagem nova devolve.** O turno da conversa criado depois de a pessoa assumir recebe o navegador, como a mensagem
  nova já dispensa o pedido de login e de ajuda (ADR-191). A retomada de um turno antigo não tira o navegador dela.
- **Devolver retoma.** O turno que esbarrou no navegador com a pessoa fica guardado; devolver (ou a volta sozinha)
  o continua pela retomada de sempre (`retomarAposDevolverNavegador` → `enfileirarRetomada`).
- **Volta sozinho em 5 min parado** (`DEVOLVE_SOZINHO_MS`), com a pílula dizendo "Volta à Ada em 1 min" no último
  minuto. Não vale com pedido aberto (o bot espera a pessoa) nem gravando uma tarefa.
- **Frase clara**, sem proibir outro caminho (decisão do dono: ler por fora não faz mal): "A pessoa assumiu o controle
  do navegador… quando ela devolver, você é retomada e continua daqui." O pedido aberto tem a sua própria frase.

### Revisão de 2026-11-22: o Chrome do bot se apresenta como ele mesmo com janela

O IMDb (firewall da Amazon) devolvia "403 Forbidden" ao Chrome do bot. Sem janela (`--headless=new`), o Chrome se
denuncia por duas coisas: a palavra "HeadlessChrome" na identificação e `navigator.webdriver = true`, que vem da marca
de automação. O motor agora desliga a marca (`--disable-blink-features=AutomationControlled`) e informa a identificação
que o mesmo Chrome dá com janela: uma vez por processo, numa sessão à parte (perfil próprio, nenhum bot), pergunta
`navigator.userAgent` ao Chrome que o agent-browser escolhe e troca só "HeadlessChrome/" por "Chrome/". É o que o
OpenMausBot faz com o mesmo agent-browser. A primeira versão lia `--version` do binário e só valia com
`NOD_NAVEGADOR_CHROME`; no teste do dono o agent-browser escolhia o Chrome sozinho e o 403 voltou. Medido: 403 → a lista
de 2024 do IMDb abre normal, com 50 filmes.

Fica de fora, por ora: as marcas de Client Hints (`navigator.userAgentData.brands`) saem vazias com a identificação
trocada; o OpenMausBot as repõe por CDP em cada página e worker. Sites que barram por endereço de data center (o nod
no servidor, a vm-sp) ou com detecção mais forte (bancos, companhias aéreas) continuam pedindo a pessoa: é o pedido de
ajuda (CAPTCHA), não falha do navegador.

## Revisão de 2026-11-22: o navegador no PC (Windows), com tudo o que o Mac tem

Pedido do dono: o navegador do bot funciona no Windows com as mesmas coisas do Mac. No PC quem roda o trabalho é o motor
(ADR-151), não o app (que só abre a janela e pareia), então o navegador mora no motor do Windows:

- **Motor do navegador:** o agent-browser do Windows (`@agent-browser/cli-win32-x64-msvc`, `agent-browser.exe`, a mesma
  versão fixa) instalado pelo `irm …/windows | iex` em `%LOCALAPPDATA%\nod\navegador`. O PC que já tinha o motor e só
  recebe a atualização automática instala sozinho, na primeira vez que o bot usa o navegador, com o npm do Node do nod.
  O Chrome é o Google Chrome do sistema; sem ele, o Microsoft Edge (todo Windows 10/11 tem, e é Chromium); sem os dois,
  o `agent-browser install`. O ambiente do Chrome leva as pastas do sistema (SystemRoot, LOCALAPPDATA, USERPROFILE,
  TEMP), nunca variável do nod.
- **Cofres:** a mesma lógica do Mac. O `op` do 1Password vem do PATH, do WinGet ou de Arquivos de Programas e só roda
  com a assinatura Authenticode válida e emitida para a AgileBits (o par do Team ID no Mac). O `bw` é o `.exe` ou o atalho
  do npm, que vira `node <script>` sem o cmd.exe.
- **Trazer do meu Chrome no PC, pela extensão do nod (2026-11-23):** no perfil do dia a dia o Chrome do Windows
  prende os cookies a ele (`v20`, app-bound, Chrome 127+): nenhum programa de fora os abre, nem o próprio `chrome.exe`
  numa cópia do perfil, e o Chrome 136+ recusa a depuração no perfil padrão (medido no runner). O caminho é o do
  1Password: a extensão do nod (`extensao-chrome/`, MV3, só `cookies`, `nativeMessaging` e `alarms`) pergunta ao Chrome
  (`chrome.cookies.getAll`) e fala com o host do native messaging `app.nod.navegador`, que o motor registra em HKCU ao
  subir (sem admin; a atualização automática também leva) e que repassa, por um pipe do usuário com senha, ao motor.
  Só os cookies do site pedido saem, só quando a pessoa toca "Trazer do meu Chrome". Sem a extensão, a leitura pela
  cópia do perfil serve aos cookies `v10`; esbarrando nos `v20`, a pessoa ouve para instalar a extensão. Publicar a
  extensão na Chrome Web Store (a mesma chave do `key`, que fixa o id que o host aceita) é com o dono.
- **Confirmação de pagar:** o Windows Hello (rosto, digital ou PIN) pelo WinRT no PowerShell 5.1; sem ele configurado, a
  caixa do Windows com o motivo e OK/Cancelar (como o diálogo do Mac sem Touch ID).
- **Textos:** a vista diz o aparelho (`aparelho: "mac" | "pc"`), e o servidor e a web falam "seu PC" e "Windows Hello"
  no lugar de "seu Mac" e "Touch ID" (`textosDoAparelho`).
- **Prova:** o job `windows` da CI roda o agent-browser.exe com o Chrome do runner (abrir, ler, clicar, preencher, o
  stream e o relay do cofre), o "Trazer do meu Chrome" (a cópia lê o v10; no perfil padrão, o v20 vira a recusa com o motivo), o op.exe oficial e o bw reais, o npm instalando
  o agent-browser como o motor faria, o WinRT do Windows Hello carregando e a conferência do Authenticode.

## Revisão de 2026-11-25: no Mac e no Windows, só o navegador

Pedido do dono: o computador do bot (ADR-122) fica desligado no Mac e no Windows até a reestruturação do computador e da
experiência; nessas máquinas o bot trabalha só com o navegador desta ADR.

- **Por quê.** Em 24/11 a Micherlaine (só um PC Windows) pediu ao bot para abrir o WhatsApp Web. O computador dela estava
  "fora do ar" desde 19/11 (`maquina_sem_contato`: o Windows anuncia `sem_suporte`, ADR-147, e ela não tem outra máquina).
  O plano saía sem `computador_*` e com "Seu computador está fora do ar… Não tente contornar", e o bot recusou três vezes,
  embora as `navegador_*` estivessem no plano. Medido em produção nos 14 dias até 25/11: 1.450 ações do computador
  concluídas em máquinas Linux (o motor de teste do Marlon e a "Linux - Bots" do Bruno) e nenhuma fora delas.
- **Como ficou.** No modo motor (`NOD_COMPUTADORES=motor`), o computador só mora numa máquina Linux da pessoa
  (`COMPUTADOR_NO_MAC = false` em `src/domain/computador-canal.ts`: o Mac não entra em `escolherMaquina`, `lugarPadrao`
  nem `opcoesDeLugar`). Quem não tem máquina Linux viva (`maquinaTokens.temLinuxViva`) fica sem computador
  (`src/use-cases/computador-tem-lugar.ts`): o plano sai sem `computador_*` e sem a frase do fora do ar, a frota não
  acende o fora do ar e marca `semComputador` (a web esconde o bloco Computador do painel e a linha do perfil no celular),
  e `GET /computador` responde 404 (a vista do navegador mostra só o lugar Navegador). Com máquina Linux, nada muda.
- **Reverter.** `COMPUTADOR_NO_MAC = true` religa o Mac (ADR-127 §5) para quem tem a VM local; o Windows continua
  `sem_suporte` até existir o computador no Windows.

## Revisão de 2026-11-30 (NOD-502): o tropeço de segundos não é "atualize o app"

Em 30/11 o app em dia (1.0.0-rc.16) ficou alguns segundos sem puxar `navegador/puxar` e o servidor disse "o app do nod no
seu Mac precisa ser atualizado"; a pessoa teve de clicar em Tentar de novo. Três mudanças:

- **Diagnóstico pela versão.** `app_sem_navegador` só quando a versão anunciada (`x-nod-versao`) é anterior a
  `VERSAO_APP_COM_NAVEGADOR` (1.0.0-rc.10, a primeira com o navegador). O aparelho conectado em dia (ou sem versão), o que
  puxou o navegador há menos de `PRESENCA_MS + RECONEXAO_MS` (105 s) e o servidor recém-iniciado dão `aparelho_reconectando`
  ("O navegador do seu Mac está reconectando"). Sem nada disso, segue `aparelho_desligado`.
- **O portão espera.** Em `aparelho_reconectando`, a ferramenta do bot e o ligar/retomar da pessoa saem da transação,
  esperam até `ESPERA_RECONEXAO_MS` (30 s) o Mac/PC voltar a puxar (`canal.esperarAparelho`, que acorda na presença) e
  refazem a decisão uma vez. Uma espera por turno: um laço quebrado não soma 30 s a cada ferramenta.
- **O laço da máquina volta em segundos.** `iniciarNavegadorDaMaquina` (Mac e motor do Windows): backoff de 1 s dobrando
  até 30 s (60 s para o 404), no lugar de 5 s fixos e 10 min depois de um 404; puxada vazia instantânea (servidor
  drenando) espera 250 ms. Cada falha vai ao log `navegador_puxar_falhou` com o código, amostrada (a primeira e uma por
  minuto, com a contagem), e a volta em `navegador_puxar_voltou`. O laço de turnos faz o mesmo com `laco_puxar_falhou`,
  que antes levava só o nome do erro ("Error") e não dizia qual falha era. QA do PR #421 (2026-12-01): os dois logs levam
  também o `detalhe` (`FalhaPonte.detalhe`): o código do sistema (`ECONNREFUSED`, `ENOTFOUND`, `UND_ERR_SOCKET`…),
  `http_<status>` ou `tempo_esgotado`. Sem ele, toda queda de rede, exceção local e 5xx saía como `servidor_fora`, e o
  log da próxima ocorrência dos ~1/s no Mac também não diria a causa (o servidor não viu recusas nessa cadência).

## Revisão de 2026-12-01 (NOD-507): a imagem é da aba em que o bot está

Em 01/12 o bot pediu ajuda para escanear o QR do WhatsApp Web no Mac, e a vista mostrou o feed do LinkedIn (o último
quadro de antes) com a aba `about:blank`. O quadro do stream não diz de que aba é, e a web o guardava para sempre. Mudanças
na decisão 4:

- **O quadro vale para uma chave** (`chaveDaImagem`): o lugar, o Chrome ligado ou não, a aba ativa e o pedido de ajuda ou
  login que abre. Quando a chave muda, ou quando o painel reabre, o quadro sai, e a vista espera um novo. Sem quadro em
  `MS_SEM_IMAGEM` (10 s; 15 s desde a XUM-15), com o Chrome ligado, ela mostra "A imagem da tela não chegou" com Tentar de novo (estado
  `sem_imagem`, operação `focar`). Navegar na mesma aba não muda a chave.
- **O portão traz a aba e pede quadro novo.** `focarAbaAtiva` (`abas` + `abaTrocar`, que o app já tem) roda depois de
  abrir com `nova_aba` e de `navegador_abas`, e antes dos pedidos de ajuda, login e CAPTCHA. A conferência de turno e de
  controle se repete na transação do pedido. Com o pedido ou a aba nova já na vista, `renovar` reabre o stream: medido com
  o agent-browser 0.43.0, selecionar de novo a aba ativa não gera quadro numa página parada, mas quem conecta recebe o
  quadro atual.
- **No Mac.** O app até a rc.16 perde o quadro que vem ao conectar, porque o ouvinte entra depois do WebSocket com o
  servidor. A partir da rc.17 ele guarda esse quadro até o WebSocket abrir. Para o app de hoje, a cada fonte aberta numa
  máquina, o print da aba de agora vira o quadro, só se nenhum quadro do stream chegou e a aba não mudou. Nunca com
  segredo na página.

## Revisão de 2026-12-02 (XUM-15): o QR aparece direto, sem o aviso no meio
O Marlon viu o vídeo da NOD-507 e pediu que o QR aparecesse sem passar por "A imagem da tela não chegou". No Mac, o print
só saía depois de o `assistir` novo abrir o WebSocket da máquina: eram duas idas à fila, uma depois da outra. Mudanças:

- **O print sai junto com o `assistir`.** Fora do lugar "nod", o `renovar` põe o print na fila antes de reabrir o stream,
  e quem abre a vista também pede o print logo, em vez de esperar a fonte. O app atende o `assistir` fora da fila do bot,
  então os dois andam juntos. A fonte que abre depois não tira outro print se o da mesma aba já chegou.
- **Quem chega com o stream já aberto recebe o print**, inclusive no "nod". Numa página parada, o stream não manda nada a
  quem entra depois.
- **O print é adiantado nos pedidos.** Antes de trazer a aba para a ajuda, o login ou o CAPTCHA, o portão pede o print
  da aba (`adiantarImagem` → `vivo.adiantar`, fora do "nod"). Ele fica guardado por até `ADIANTADO_MS` (20 s) e vira o
  quadro no `renovar` que vem com o pedido, ou para quem abre a vista, só se a aba ativa ainda for a mesma. O pedido
  continua depois de trazer a aba. Medido no ensaio do Mac (ponte de verdade, 1 s por ida): o painel deixa de ficar sem
  imagem entre o pedido e o QR. O pedido aparece uma ida depois, porque o app atende os comandos de um bot em ordem.
- **Um print por vez por bot.** O pedido que chega com um print a caminho só tira outro se esse for descartado, por
  exemplo porque a aba mudou.
- **A web pede de novo sozinha antes de avisar.** Sem quadro em `MS_PEDIR_IMAGEM` (4 s), a vista chama o `focar` sem
  mostrar nada, uma vez por chave. "A imagem da tela não chegou" passa de 10 s para `MS_SEM_IMAGEM` (15 s).

## Gatilhos de reversão

- O agent-browser não aguenta (quadro ao vivo pior que 5 por segundo no Mac, ou queda de sessão mais de uma vez por
  dia de uso): trocar pelo CDP direto, pelo `capturador-cdp.ts` que já existe, mantendo as mesmas ferramentas.
- A classificação pelo rótulo erra um ponto sem volta em produção, deixando passar um pagamento ou envio: a classe
  passa a ser decidida também pelo formulário (método e destino da requisição) antes do clique.
- A pessoa reclama de perguntas demais em pagamento repetido: o teto de antemão (A2) vira padrão por site.

### XUM-32 — acesso direto pelo cabeçalho (2026-12-02)

O ícone do navegador aparece para todo bot da dona, mesmo sem primeira leitura ou motor disponível. Clicar abre o
painel lateral em Navegador e reutiliza `navegador.operar` para ligar e assumir, sem mensagem ou turno de IA. A
visibilidade não concede acesso: o portão continua conferindo dona, escopo e lugar. Cliques repetidos compartilham
uma abertura, e chamadas simultâneas de ligar compartilham o boot do Chrome. Falhas mantêm o ícone para nova tentativa.

### Emenda de 2026-12-02 — pixels e coordenadas na ajuda (XUM-29)

Medido com agent-browser 0.43.0 e Chrome real, pelo relay da máquina (o mesmo caminho do app, executado no Linux):
`set viewport 800 1000` resulta em `innerWidth=800`, `innerHeight=1000`, mas `status.viewport*` e
`frame.metadata.device*` continuam em 1280×720. O JPEG chega em 576×720. No painel, o clique sobre
"Recarregar QR" erra o botão porque a imagem e as coordenadas têm proporções diferentes.

O tamanho confirmado pelo motor prevalece sobre o status do stream até o próximo boot. Os quadros enviados à web
levam esse viewport CSS para o cálculo do clique. O daemon recebe limites de stream 1440×2400 (os tetos do viewport
do nod), qualidade JPEG 95 no stream e no print. Na mesma prova, o JPEG passou a 800×1000, o QR de teste foi
decodificado e o clique renovou o código. Isso não comprova um login real nem a execução do binário no macOS.
A mudança de resolução exige o motor/app atualizado e um daemon novo; coordenadas e interface são do servidor/web.

Com ajuda e controle entregue, a pílula diz "Você está no controle" e oferece "Já resolvi · devolver". Se ainda está
em `precisa_de_voce`, oferece Assumir e o primeiro toque assume antes de repassar o clique. Aprovação e login mantêm
suas decisões próprias. Não há rota nem ação nova: assumir, recarregar e devolver usam as ações já registradas.

### Emenda de 2026-12-07 — uma política para todos os caminhos até o elemento (XUM-57)

O benchmark XUM-51 mostrou atalhos em volta da aprovação: o clique por pixel saía sempre livre, o seletor CSS era
classificado só pelo `innerText` (um `input type=submit value="Finalizar compra"` saía vazio, portanto livre), a busca
por papel sem nome (`find role button click`) clicava no primeiro botão sem olhar qual, baixar clicava sem classificar,
Control+Enter não contava como Enter, e `navegador_avaliar` rodava `el.click()`, `form.submit()` ou a função do próprio
site atrás de uma lista de palavras.

A classe continua saindo do alvo que o SERVIDOR resolve, nunca do texto do modelo, e agora é a mesma por todos os
caminhos: referência (da leitura), seletor CSS e busca (todos os elementos que casam, até 20, e o mais grave decide),
pixel (o elemento sob o ponto, descendo por shadow root aberto e quadro do mesmo site) e baixar (como clicar). O que o
servidor não vê (quadro de outro site sob o pixel, página que não responde) é opaco e conta como pagar: pede em qualquer
modo, com a pergunta "Clicar numa área que o nod não consegue ler…". O JS de resolução é fixo do servidor e roda pelo
`avaliar` do motor, sem operação nova na fila da máquina (o app antigo do Mac já serve).

`navegador_avaliar` passa a rodar só leitura, por lista de permitidos sobre tokens (`navegador-script-leitura.ts`):
métodos de leitura conhecidos e funções escritas no próprio script; callbacks escritos ali; nada grava em propriedade
nem em global; propriedade só por nome escrito ou literal; escape, comentário, `with`, `class`, `import` e `/` ambígua
recusam. Fica de fora o código do próprio site que roda por baixo de uma leitura (getter, `toJSON`). Gatilho de
reversão: o sandbox sem DOM vivo (XUM-73) substitui esta trava quando entrar. Fora deste recorte: aceitar um `confirm()`
do site (`navegador_dialogo`) e o rótulo velho de uma referência depois de mutação sem troca de URL (XUM-63).

### Emenda de 2026-12-07 — contenção de rede do Chrome do bot (XUM-56)

Até aqui só o `abrir` era conferido, pelo texto do endereço (`endereco.ts`). Medido em 2026-12-07 no Chrome real
(Chromium 1255, agent-browser 0.43.0, VM do GCP): `127.0.0.1.nip.io` passava pelo portão e abria um serviço em
127.0.0.1; um redirect de site público (`postman-echo.com/redirect-to`) chegava ao metadata em 169.254.169.254; e o
`location.href` da própria página levava o Chrome a 127.0.0.1.

Decisão: o Chrome do bot só sai por um proxy HTTP/CONNECT do próprio motor, em 127.0.0.1 (`contencao-rede.ts`),
com `--proxy-server`, `--proxy-bypass-list=<-loopback>` (o loopback também passa por ele) e
`--force-webrtc-ip-handling-policy=disable_non_proxied_udp`. O proxy resolve o nome, descarta os IPs que não são
da internet pública (`ipPublico`: loopback, RFC 1918, CGNAT, link-local/metadata, ULA, multicast, reservadas,
IPv6 que embute IPv4 de dentro) e os IPs das interfaces da máquina, e conecta no IP conferido. Resolver e conectar
são o mesmo passo, então o DNS rebinding não tem janela. Cada salto de redirect é uma requisição nova. O download
direto usa a mesma regra (`buscarContido`). Sem a contenção de pé, o motor não sobe o Chrome. A porta fica em
`<dados>/rede-porta`: depois de um reinício, o Chrome que ficou de pé continua achando o proxy. Se a porta muda, o
agent-browser vê o `--args` diferente e reabre o Chrome (medido em 2026-12-07).

Vale para o motor do servidor e para o motor da máquina da pessoa: o Chrome do bot não alcança a rede local dela,
como o `abrir` já recusava. Gatilho de reversão: se um uso legítimo precisar da rede local da máquina (um site da
intranet da pessoa), a saída é uma lista explícita por máquina, nunca desligar a contenção.

### Emenda de 2026-12-07 — uma operação por sessão e o timeout que não autoriza repetir (XUM-54)

O motor local (`motor-agent-browser.ts`) roda uma operação pública inteira por sessão do bot de cada vez
(`fila-por-aba.ts`); sessões diferentes não se esperam. A unidade é a operação, não o comando do CLI: o `inserirTexto`
do cofre é foco + `insertText` pelo relay e o clique por coordenada é move + down + up, e um clique de outra chamada
no meio punha a senha no campo errado. A fila não é reentrante: só a borda pública entra nela. O `portaDoStream` fica
fora (a vista abre na hora, como o `assistir` na máquina) e só não cruza um comando em voo. O motor remoto entrega à
máquina uma chamada por bot de cada vez, e a máquina já roda uma por bot.

Na máquina, o `prazoEm` da fila chega ao motor: o que venceu esperando a vez não começa e responde `tempo_esgotado`
na hora; o que começa recebe só o prazo restante e é morto nele. A limpeza (fechar o Chrome que segue baixando,
desligar o stream sem token) roda mesmo com o prazo da ação vencido.

O timeout de uma leitura segue `tempo_esgotado`. O de uma ação (a lista é das leituras; o resto conta como ação) vira
`efeito_desconhecido`, motivo novo do contrato, com a instrução de não repetir e ler a página de novo. No servidor,
só vira `efeito_desconhecido` o comando que a máquina levou; o que ninguém puxou não rodou. Máquina com o app novo e
servidor antigo: a rota recusa o motivo novo e o servidor responde `tempo_esgotado` no prazo, como antes.

### Emenda de 2026-12-08 — controle humano no ponto comum e desafios tipados (XUM-60)

O benchmark XUM-51 (OpenBot #22291, #22856; recomendação 6) mostrou dois furos. O controle da pessoa só era conferido
na entrada da chamada: num lote (`navegador_rodar_script`), se ela assumia durante o passo 1, o passo 2 ainda tocava o
Chrome; e um CAPTCHA que aparecia no meio do lote não parava o lote. E o handoff era genérico: `ajuda` com um booleano
`codigo`, sem dizer se era CAPTCHA, segundo fator, diálogo ou permissão, e qualquer ajuda aberta aceitava código.

Decisão: o controle e a trava de segredo moram em `bloqueioDoNucleo`, a última catraca antes do motor. Todos os
caminhos passam por ela imediatamente antes do efeito: chamada direta, passo de lote e ação aprovada. O lote confere o
CAPTCHA depois de cada passo que pode mostrar um e para quando o controle deixa de ser do bot. A parada diz o mesmo que
a catraca (`pessoa_no_controle` ou `aguardando_pessoa`) e, com a pessoa no controle sem pedido, deixa o turno esperando
por ela, como a entrada da chamada: devolver o retoma. Se ela assume e devolve durante um único passo, o controle volta
"bot", mas o resto do lote foi pensado para a página de antes: um contador de saídas do controle para o lote com
`controle_mudou` e o pedido de ler de novo. Com o controle fora do bot, a conferência do CAPTCHA também não avalia
nada na página. O pedido de ajuda leva
`desafio: { tipo: "captcha" | "dois_fatores" | "dialogo" | "permissao" | "outro" }`; o tipo decide o fluxo, nunca a
frase. `navegador_pedir_ajuda` aceita `tipo`, e `codigo: true` continua valendo como `dois_fatores`. Só o
`dois_fatores` aceita o código do campo privado; um CAPTCHA aberto recusa. A janela do site aberta na leitura vem como
`desafio: { tipo: "dialogo" }`. O booleano `codigo` da vista fica como derivado, para o cartão atual. Gatilho de
reversão: quando a web desenhar o cartão pelo tipo, o `codigo` da vista sai.

### Emenda de 2026-12-10 — detecção tipada de desafios e permissões, com caminho de recuperação (XUM-74)

O benchmark XUM-51 (OpenBot, P2-2) pediu detecção tipada de desafio, diálogo e permissão, em vez de depender só de
pixel e DOM. Depois da XUM-60, o tipo existia no pedido de ajuda, mas só o CAPTCHA era detectado. A permissão nativa
não tinha detector nenhum, e o bot recebia o tipo sem saber como sair dele.

Decisão: o desafio detectado é `{tipo, detalhe, origem, recuperacao}` (`src/contracts/navegador-desafio.ts`), montado
por um classificador puro (`src/domain/desafio-navegador.ts`). A prioridade é janela do site > CAPTCHA > segundo fator
> permissão. Os sinais vêm de três fontes:
- o motor: `dialog status` dá o tipo da janela (alerta, confirmação, pergunta, sair da página, Basic Auth);
- a página: `DETECTAR_DESAFIO` devolve numa avaliação só qual é o CAPTCHA (recaptcha, hcaptcha, turnstile ou texto) e
  se há um campo de código de uso único (`one-time-code`, caixinhas de um dígito, ou campo curto rotulado como código de
  verificação, sem senha e fora de cupom, CEP ou busca);
- a vigia de permissões (`vigia-permissoes.ts`): um script de início de página (`AGENT_BROWSER_INIT_SCRIPTS`) que só
  anota os pedidos de localização, notificações, câmera, microfone, tela, área de transferência e MIDI que o navegador
  negou ou que esperam resposta. Ela nunca concede, nega nem muda o que a página recebe.
  Ela também não pode deixar o bot reconhecível (QA-459): o registro mora no fechamento do script, nunca no `window`;
  as funções trocadas são `Proxy` da original no mesmo lugar e com o mesmo descritor (protótipo ou `Notification`), com
  `toString`, `name` e `length` nativos, e o erro síncrono sai sem as linhas da vigia. `DETECTAR_DESAFIO` lê o registro
  chamando `getCurrentPosition` com a ficha secreta do bot (HKDF do segredo do motor), que o motor põe no lugar da marca
  só quando a vigia dele está instalada; qualquer outro argumento cai na função nativa.

Tudo que vem da página passa por lista fechada: texto fora da lista vira `outro`, e o bot nunca lê frase da página como
tipo. A recuperação é explícita: `caminho` (pessoa_resolve, codigo_privado, responder_dialogo,
pessoa_decide_permissao, pedir_ajuda), `ferramenta`, `argumentos` e `instrucao`.

Só o CAPTCHA entrega o navegador sozinho, como antes. O segundo fator e a permissão saem tipados na resposta da ação ou
da leitura, sem pedido à pessoa: um campo de código ou uma permissão negada nem sempre param a tarefa, e pedido a mais é
atrito. O `navegador_pedir_ajuda` declarado como `outro` (ou sem tipo) é conferido com a página: um sinal concreto o
corrige. Por exemplo, o campo de código abre o campo privado do `dois_fatores`. Um tipo concreto declarado nunca é
trocado. A vista ganha `detalhe` e `origem` opcionais; a web de antes segue lendo só o `tipo`.

Limites: a vigia roda onde o motor é o agent-browser (o servidor, e o Mac, o PC e a máquina da pessoa pelo
`iniciarNavegadorDaMaquina`). Esses três só a ganham quando o app ou o motor deles atualizar; até lá, a permissão segue
só declarada (o detector do servidor avalia a página e simplesmente não acha o registro). A vigia vê o documento principal, não iframes. A página pode forjar ou apagar o registro, mas ele só vira
dica tipada para o bot, nunca concessão nem entrega do navegador. Uma página que troque o `getCurrentPosition` depois da vigia vê a ficha quando o motor lê (sem
nada que diga "nod"), e o `toString` de outro documento chamado nas funções da vigia responde sem o nome; o callback da
localização roda por dentro de uma função da vigia (a pilha dele mostra a linha). O daemon que já estava de pé só pega a vigia quando
reinicia. Gatilho de reversão: se a vigia quebrar sites (falso positivo de detecção de automação medido na telemetria),
ela sai e a permissão volta a ser só declarada.

### Emenda de 2026-12-07 — arquivos como recursos (XUM-58, benchmark XUM-51)

O download e o PDF viram um **recurso** do bot: `{id, nome, mime, bytes, sha256, expiraEm}`, sem caminho do host. O
motor guarda o arquivo em `recursos/<id>` (pasta 0700, arquivo 0600, manifesto ao lado) e acha o mime pelos bytes. HTML,
SVG e o que não reconhece saem como bytes crus. O recurso vale 24 h, com teto de 50 por bot, e a varredura apaga o
vencido. O portão guarda o recurso no estado do bot (a ACL: a pessoa, o tenant e o bot) e mostra o aviso "Download" com
**Baixar**. O botão abre `GET /agentes/:id/navegador/arquivos/:aid`, que confere a dona, a validade e o lugar. A rota lê em
fatias de 4 MiB pelo motor do lugar (operação `lerRecurso` na ponte) e responde sempre `attachment`, com `nosniff`, CSP
sandbox e `no-store`. O sha256 é conferido antes da última fatia sair. O arquivo que mudou derruba a conexão. A rota é só
leitura, sem ação nova. O recurso não vira anexo da conversa nem vai aos Arquivos do bot; isso pede uma ação explícita,
fora deste escopo.

O upload entra por **handle**: o id de um recurso deste bot (o portão recusa id de outro bot, vencido ou de outro lugar),
o nome de um download, ou um caminho na pasta do bot (as regras de antes: raiz, link simbólico, oculto, credencial pelo
nome, 200 MB). Cada envio copia para um staging privado (`envios/<uuid>/`, 0700/0600) com o nome original. A cópia
confere se a origem mudou (tamanho, mtime, inode; do recurso, também o sha256 do manifesto) e recusa chave privada pelo
conteúdo. O staging fica 1 h, ou até o
Chrome fechar: o Chrome lê o arquivo do input só no submit, e a cópia apagada logo depois do `upload` quebrava o envio.
O seletor interceptado no clique vale na mesma URL e na mesma geração da sessão (ADR-202: outra aba,
navegação ou viewport o invalidam, como as refs), por 2 min e uma vez. As mensagens de recusa dizem a pasta relativa
("Chico/"), nunca o caminho do host; o erro do agent-browser que repete um caminho (do envio, do download, do PDF) sai
com a raiz trocada por "a pasta do navegador".

Limites conhecidos: o registro dos recursos é em memória, então um reinício do servidor invalida os links (o arquivo
segue no disco até vencer). O app antigo do Mac não conhece `lerRecurso` (a rota responde 409 indisponível) nem devolve
o recurso (o bot recebe a frase de antes). Gatilho de reversão: um site real que lê o arquivo do input depois de 1 h
(o envio falha com arquivo ausente) leva o staging a durar enquanto a aba existir.

### Emenda de 2026-12-08 — stream binário versionado com ACK, heartbeat e retomada (XUM-62)

A imagem ao vivo da web passa a sair em binário (formato em `src/contracts/navegador-stream.ts`, escrito por `src/adapters/navegador/quadro-binario.ts` e lido por `web/lib/navegador-stream.ts`): cabeçalho v1 de 32 bytes
(`NDBR`, versão, tipo, flags, tamanho do cabeçalho, seq de 32 bits, largura, altura e o id de 16 bytes do stream) e o
JPEG cru, sem os 33% do base64. O controle segue em JSON (`vista`, `fim`, `stream`, `heartbeat`). Só entra no v1 quem
abre o canal com `{t:"resume",v:1,streamId,seq}`; o cliente que não manda isso continua no `quadro` em JSON, então web
velha e servidor novo (e o contrário) seguem funcionando na transição.

Um quadro em voo por espectador: o próximo só sai com o `ack` do anterior, e o que chega nesse meio substitui o
guardado (latest-frame-wins, sem fila); o que chega antes do intervalo de 100 ms ou com o socket cheio sai adiado, não
se perde numa página que parou. Vivo mas sem ACK por um ciclo de heartbeat, o mais novo sai assim mesmo. O
servidor manda `heartbeat` a cada 10 s e a web devolve o mesmo `em` (o servidor não devolve o da web: a ida e volta não tem fim); 25 s sem ACK, heartbeat nem resume e o canal fecha
com 1011. Do lado da web, o canal v1 calado por 25 s (nenhuma mensagem) também fecha e religa com o backoff, mostrando
rede fraca em vez do quadro parado. O id e o seq do stream ficam 60 s depois do último espectador: quem volta com o mesmo id e um seq que o
servidor já passou recebe `resumed:true` e não ganha o quadro repetido. O quadro guardado nunca atravessa a saída de
todos, o `renovar` (troca de aba) nem o segredo na página (NOD-507), e leva a chave da vista de quando chegou (lugar,
Chrome ligado, aba ativa, a mesma `chaveDaImagem` da web): mudou, inclusive pela troca de aba que vem do próprio stream
sem `renovar`, ele cai em vez de sair depois do ACK. A reconexão da web segue 1, 2, 4 e 8 s, agora com
até 20% a menos ao acaso para as abas que caíram juntas não voltarem no mesmo instante.

### Emenda de 2026-12-08 — a ação volta com a página assentada (XUM-64)

Antes, a ação voltava assim que o comando do agent-browser respondia; quem esperava era o modelo, com
`navegador_esperar` de tempo fixo (1 s por padrão) ou "espere uns segundos e leia de novo", e o `abrir` dormia até
5 × 1 s atrás do título. Agora toda ação que pode mudar a página (clicar, preencher, digitar, tecla, rolar, selecionar,
marcar, passar o mouse, arrastar, pixel, histórico, procurar, diálogo e abrir) roda entre uma linha de base e uma
espera de quietude, dentro do motor, na mesma operação da fila (XUM-54). Assim a espera corre na máquina onde o
Chrome está, sem ida e volta pela ponte.

Estável é DOM sem mutação há 150 ms (fora `style`, que animação mexe a cada quadro), `readyState` fora de `loading` e
nenhuma requisição de documento, fetch ou XHR que a ação abriu ainda aberta, em duas leituras seguidas. A rede vem do
CDP (`network requests`). Não seguram a página as requisições que já estavam no ar antes da ação, o polling (o mesmo
caminho repetido antes dela) e os recursos de imagem, fonte, CSS, script e beacon. Fetch abortado ou recusado fica sem
status no CDP para sempre, então quem diz que ele terminou é a página: o `PerformanceObserver` de recursos registra
os dois (medido em 2026-12-08, Chrome 159). O observador fica num `Symbol` só enquanto a espera dura e é desligado no
fim. A página não ganha wrapper em `fetch` nem em XHR.

A espera tem teto de 5 s na ação e de 10 s no `navegador_esperar` sem argumentos, que passa a significar "espere a
página assentar". Nos dois casos o teto respeita o `prazoEm` da fila. Passado o teto, a ação não falha: volta com
`pagina: "carregando"` (ou `dialogo_aberto`) e a frase do que segura a página. Quando assenta, volta com
`pagina: "estavel"`. Cada leitura da espera leva só o que sobra do teto (a página com o JS ocupado prende o `eval`),
e o alert/confirm/prompt que abre no meio dela (o `eval` falha na hora) volta como `dialogo_aberto` na hora, também no
`navegador_esperar` sem argumentos (revisão, medido no Chrome 159). O app da máquina de antes desta emenda não manda assentamento, e o portão responde como antes.
Gatilho de reversão: se o teto de 5 s pesar no ritmo de sites que nunca param (SSE disfarçado de fetch, analytics
com URL única), a saída é baixar o teto ou ignorar por tipo/host, nunca voltar ao sono fixo.

### Emenda de 2026-12-08 — a janela que o site abre é aba de primeira classe (XUM-65)

Medido em 2026-12-08 (agent-browser 0.43.0): `window.open('about:blank')` vira uma aba nova ativa em about:blank, que
só depois navega para o login; o `target=_blank` vira aba ativa já no endereço; quando o popup fecha, o agent-browser
ativa a aba que escolher. O portão tratava todo about:blank ativo como aba perdida e voltava para a primeira página
http: no "Entrar com o Google" o alvo voltava para a loja, o popup navegava em segundo plano e nem o bot nem a pessoa o
viam.

O portão guarda em memória, por bot, as abas da última observação (motor ou stream) e as janelas novas, com a aba de
origem e a hora (`domain/navegador-janelas.ts`). A primeira observação depois de ligar só aprende as abas. Regras:

- about:blank de janela nova com menos de 15 s é transitório e continua sendo o alvo. Depois disso, e no about:blank
  que não é janela nova (Chrome reaberto), vale a regra antiga.
- A janela que era o alvo e fechou devolve o alvo à aba que a abriu, se ela ainda existe. A troca de aba pedida (pelo bot
  ou pela pessoa) vale mais que essa volta.
- A janela do site vira o aviso "Janela nova" na vista. Sem ferramenta no meio (a pessoa no controle clicou no login),
  o alvo e o stream vão para ela na hora. O próximo resultado de ferramenta conta ao bot uma vez (`janela_nova` ou
  `janela_fechou`, com o número da aba e a de origem), e `navegador_abas` marca `janela_do_site`. Depois de clicar,
  apertar tecla, clicar por pixel ou `procurar … clicar`, o portão confere as abas uma vez e espera até 3 s o popup
  sair do branco.
- A aba que o nod abre (`navegador_abas nova`, `nova_aba`) não é janela do site.
- A pausa não guarda as janelas do site (a URL do OAuth carrega code/state), e o registro recomeça quando o Chrome
  fecha ou religa.

O popup herda o perfil e o controle do Chrome do bot (o controle é do navegador inteiro, não da aba). Popup que o
Chrome bloqueia não cria target e fica fora desta emenda. Gatilho de reversão: se o agent-browser passar a informar o
`openerId` do target, a origem sai dele, e não da aba em que o bot estava.

Revisão do mesmo dia (XUM-65):

- A reconciliação que o stream dispara (`seguirJanela`) não corre por dentro de uma ferramenta do bot nem da ação
  aprovada: a ferramenta espera a que já anda, e a que chega no meio fica para o fim dela. Antes, a troca de aba caía
  entre a conferência do alvo (pixel, tecla, seletor) e o clique, que acertava o popup.
- A ação aprovada guarda a aba em que a pessoa viu a pergunta; se o alvo foi para outra (a janela do site abriu ou fechou
  enquanto ela decidia), nada roda e o bot recebe `aba_mudou`.
- A volta à aba de origem também vale quando o próprio bot fecha o popup (`navegador_abas fechar`); perde para a janela
  do site que abriu ativa na mesma observação (o consentimento seguinte, o 3DS) e para a aba que o nod ou a pessoa
  escolheu (`nova_aba`, `abas nova`, a barra de endereço).
- A pausa também não guarda a aba que está no OAuth na mesma aba: URL com parâmetro de credencial da política sensível
  do XUM-55 (`code`, `state`, `#access_token`…) não volta na retomada.
- Com o pedido de login ou de ajuda aberto, a faixa da vista mostra o pedido, não a "Janela nova". Encerrar, desligar ou
  perder o Chrome limpa o registro e o aviso.

QA do mesmo dia (XUM-65, Chromium real): o site fechou o popup depois de o bot ler, sem stream nem clique dele, e o
clique seguinte do bot foi para o agent-browser com o target velho; ele achou a referência por papel e nome na aba que
sobrou e o "Continuar" do popup apertou o "Continuar" da loja. Com janela do site aberta, cada passo confere as abas
antes; se a janela do site mudou o alvo de aba, só a leitura segue. A ação não roda (`aba_mudou`) e o bot recebe
`janela_fechou` (ou `janela_nova`) no mesmo resultado. Custa uma ida a `abas` (e `url`) por passo enquanto a janela existir.

### Emenda de 2026-12-08 — a entrada vale para o quadro que a pessoa viu (XUM-63)

No v1, a web abre com `{t:"resume",…,entradaComQuadro:true}` e o clique, a rolagem e a tecla da pessoa levam
`quadro: {streamId, seq}`, o do `<img>` que já carregou (o que chegou e ainda decodifica não conta: até carregar, quem
clica clicou no anterior). O servidor lembra os últimos 64 quadros (seq, chave da vista de quando chegou, hora) e, na
vez da entrada na fila (não só ao chegar) e de novo depois da gravação (o `antesDaEntrada`, que no Mac é uma ida ao
app), logo antes de ir ao site, confere em
`src/domain/navegador-quadro-visto.ts`: recusa sem quadro, de outro stream, com seq adiante do último mandado a este
espectador (um seq menor pulado pelo latest-frame-wins cai na tolerância, não aqui), de outra vista (lugar, Chrome ou aba ativa, a mesma chave do quadro guardado do XUM-62) ou substituído por
um mais novo há mais de 1,5 s. A tolerância é para a página que mexe (cursor, vídeo, spinner), onde a tela está sempre
uma ida da rede atrás; o benchmark XUM-51 (T3) usa 2 s, aqui menos porque o quadro em voo é um só. Soltar o botão cujo
aperto passou, mover com ele apertado e soltar tecla passam sempre (nada fica preso no site); o movimento numa tela
velha cai calado. A recusa vira `{t:"entrada_recusada",v:1,motivo}` no máximo uma vez por segundo e a web mostra, perto
do toque, "A tela mudou. Confira e tente de novo." (o leitor de tela ouve o mesmo). Quem não fez `resume` (a web velha)
e quem fez sem `entradaComQuadro` (a web do XUM-62, que não manda quadro e teria toda entrada recusada em silêncio)
seguem sem a conferência na transição; o servidor velho ignora o `quadro` e o `entradaComQuadro`. A URL não entra na chave: site que muda a
URL a cada tecla (filtro, busca) perderia letras, e a navegação já traz quadro novo, que a tolerância pega.

### Emenda de 2026-12-09 — telemetria da sessão e da recuperação (XUM-70, benchmark XUM-51)

O portão mede o que explica uma inconsistência do navegador sem guardar o que a pessoa faz no site. Cada chamada do bot
vira um evento `operacao` (ferramenta, lugar, desfecho, código, duração, geração e aba de antes e de depois, target e
turno). A ação aprovada que roda depois (`executarAprovado`) também vira `operacao`, com o desfecho dela. A
reconciliação da aba (XUM-52) diz o que achou: `nenhuma`, `target_desconhecido`, `aba_diferente`, `target_trocado`,
`url_diferente`, `target_sem_url`, `ativa_em_branco` ou `sem_aba`, e se religou. `target_trocado` (a mesma aba com outro
target do Chrome, que reabriu por baixo) agora também religa e confirma o target novo, com geração nova; antes a sessão
seguia presa ao target velho. A `BrowserSession` avisa a causa de cada geração nova. Os dois motores avisam a espera de
cada operação na fila da sessão (XUM-54); o comando por dentro da operação (`cmd:`) não é medido. O portão registra a
espera do aparelho que reconecta (NOD-502), a do bot e a do ligar da pessoa, e as recuperações: Chrome que caiu, pausa
por ociosidade, vaga cedida, religar, falha ao religar, login reaberto e falha do manter-vivo. No `ligar` da pessoa,
`religou` só conta quando o Chrome abriu; o do bot conta na vaga, porque o daemon abre o Chrome no primeiro comando. O
canal ao vivo (XUM-62) registra retomada, recomeço, queda por heartbeat e falha da fonte; na linha de log o evento do
stream sai como `evento_stream`, para não cobrir o nome da linha.

Todo campo é de conjunto fechado (`src/contracts/navegador-telemetria.ts`), número, booleano ou id opaco conferido:
aba `t<n>`, oito hex do target e uuid do turno. URL, host, título, texto, seletor, nome de botão e a frase do erro
nunca entram. O normalizador do domínio remonta cada evento só com essas chaves, e o log ainda redige por cima. O
desfecho sai do resultado da ferramenta sem analisar uma leitura bem-sucedida: o JSON só é lido no erro ou no `estado`
de espera do portão.

Os eventos ficam em memória: um anel de 200 por bot, para até 256 bots, sai primeiro o bot parado há mais tempo.
`GET /agentes/:id/navegador/diagnostico` (só leitura, só a dona) devolve o estado da sessão, o resumo e os eventos. O
resumo traz p50/p95 por ferramenta, prazos (`tempo_esgotado` separado de `efeito_desconhecido`), divergências,
gerações por causa, fila, reconexões, recuperações e stream. Viram linha `navegador_telemetria` no log: toda operação,
a reconciliação que religou ou divergiu, a espera de 1 s ou mais na fila, a reconexão, a recuperação e o evento do
stream. A geração nova não vira linha (são várias por minuto). A espera curta na fila, abaixo de 50 ms e sem ninguém
na frente, nem é guardada.

Gatilho de reversão: se o volume de `navegador_telemetria` passar de 5% das linhas do log de produção numa semana, a
operação `ok` deixa de virar linha e fica só no anel.

### Emenda de 2026-12-09 (XUM-69): e2e remoto obrigatório das falhas críticas

`tests/concurrency/navegador-falhas-criticas-chrome.test.ts` roda no job `navegador` (check obrigatório da main) o
caminho inteiro sem nada falso: servidor + ponte HTTP + laço da máquina + agent-browser 0.43 + o Chromium fixado da CI,
com sites em duas origens servidas por nome (`*.nod-e2e.test`, resolvidas para 127.0.0.1 só no resolvedor da contenção
de rede). Lá, sem `NOD_CHROME`, o arquivo reprova em vez de pular. Os sete cenários: target divergente, vista lenta,
crash da aba e do Chrome, diálogo bloqueante, upload no iframe de outra origem, overlay e segredo. O que ele achou no
Chromium real e virou regra:

- Janela do site (confirm, prompt) aberta trava `eval`, `snapshot`, `screenshot` e ações por 30 s cada. A operação do
  motor seguinte a uma ação pergunta antes (`dialog status`) e, aberta, falha na hora com `falhaJanelaAberta`; o portão
  reconhece a frase (ela atravessa a ponte como `detalhe`) e responde com a janela e o desafio tipado `dialogo`, nunca
  "ok". Ninguém responde a janela pelo bot (o alert segue fechado pelo agent-browser). Também perguntam antes: a
  operação seguinte a um comando que estourou o prazo (o `eval` do bot que clica num botão com confirm não volta) e a
  seguinte a responder uma janela (confirm em cadeia). A chamada solta, o lote (`rodar_script`) e a ação aprovada
  tratam a janela e a aba travada do mesmo jeito.
- A aba cujo processo caiu: o clique sonda a página antes com 8 s (o interceptador do seletor de arquivo); sem resposta,
  nada é clicado e o estado é `aba_travou`, marcado na sessão (ler, ver e agir respondem na hora sem ir ao motor) até
  abrir, trocar para outra aba ou recarregar (listar as abas não tira a marca). A sonda que venceu antes de chegar à
  página (na fila da sessão, ou a máquina que não levou o comando: "nada foi executado") não marca nada e o clique
  segue. Cada comando numa aba morta prende o daemon ~30 s e o comando desistido roda
  depois; por isso reabrir abre numa aba nova e adota a que já tiver subido, em vez de repetir às cegas.
- O Chrome que caiu e voltou sozinho em about:blank, sem abas: a leitura diz `navegador_reiniciou` com a página de antes
  (uma vez), não "a página pode estar carregando".
- O segredo (código do segundo fator, senha do cofre) trava a página ANTES de ser digitado: os quadros do meio da
  digitação mostravam o código. Antes de digitar, não antes de pedir: a senha do 1Password/Bitwarden trava depois de o
  Mac entregá-la (no navegador do próprio Mac, que lê e digita de uma vez, antes), e a recusa no cofre solta a trava.
- O Chrome que o nod fecha de propósito (a pessoa encerra ou desliga, pausa por ociosidade, troca de lugar) leva junto
  a marca da aba travada e a página de antes: o Chrome religado não é anunciado como queda nem como aba travada.
- Limite medido do agent-browser 0.43 no iframe de outra origem: `eval` roda no documento de cima e seletor CSS não acha
  nada; só a referência da leitura alcança. O upload ali vai pela referência do campo; o botão do site que abre um input
  escondido responde `nao_interceptado` (gatilho de reversão: o agent-browser passar a avaliar no frame selecionado).

### Emenda de 2026-12-09 — congelamento, descarte por LRU e watchdog de CPU e memória (XUM-67)

O benchmark XUM-51 (OpenBot #12384 e #3962; T3 #14730, #15579 e #18165) mostrou que aba de fundo que segue rodando e
Chrome degradado são o custo escondido do navegador hospedado. Medido em 2026-12-09 (agent-browser 0.43.0, Chromium
1255): uma aba de fundo com timer gastava ~28% de um núcleo no servidor; congelada pelo CDP, zero.

1. **Zelador por cima do motor do nod** (`adapters/navegador/zelador-recursos.ts`, regras puras em
   `domain/navegador-watchdog.ts`). O varredor de 1 min passa nele para cada Chrome vivo do nod. Aba de fundo parada há
   2 min congela (`Page.setWebLifecycleState`: nada se perde). Fica no máximo 3 abas de fundo carregadas, e a usada há
   mais tempo sai primeiro. A parada há 15 min descarrega (5 min sob pressão de memória): vai para about:blank, e a URL
   e o título ficam guardados.
2. **Volta sozinha**: o motor envolvido acorda a aba que vem para frente, seja por `abaTrocar` (o bot ou a pessoa pela
   faixa de abas) ou por `abas`, quando o site fechou a ativa. A descarregada reabre a URL guardada. Enquanto dorme, ela
   aparece com a URL e o título de antes e com `dormindo`, e a faixa de abas a mostra esmaecida.
3. **Nunca dorme**: a aba ativa, a que abriu um popup ainda aberto e o próprio popup (OAuth). A aba de um link
   `target=_blank` não conta: o Chrome dá `openerId` com `canAccessOpener` false (medido no Chromium 1255), e sem acesso à
   janela de origem não há nada a perder. A aba com texto, tecla ou arquivo
   do bot (ou digitação da pessoa) desde que carregou só congela, sem descarregar, e página que não é http(s) também
   não descarrega. A troca de aba conta antes de entrar na fila do motor, e o varredor para a volta se uma entrou depois
   da lista que leu: nada congela nem descarrega a aba que acabou de vir para frente. Com a pessoa
   no Chrome (controle, pedido, gravação, login, segredo na página) o zelador não mexe nas abas.
4. **Watchdog**: a CPU de todos os processos (`SystemInfo.getProcessInfo`) e a memória (soma do PSS no
   `/proc/<pid>/smaps_rollup`). O Chrome fica degradado com memória acima de `NOD_NAVEGADOR_MEMORIA_MAX_MB` (padrão
   1536) ou com 0,9 núcleo em 3 amostras seguidas. Degradado, ele primeiro alivia (congela e descarrega todo o fundo que
   pode). Se continua degradado na volta seguinte e ninguém usa o Chrome, pausa como a pausa de 10 min (abas guardadas,
   cache limpo) e mostra o aviso `recursos` na faixa, que sai quando ele liga de novo. Com o turno do bot em curso ou a
   pessoa no Chrome, só alivia: o Chrome não fecha debaixo de ninguém. Com menos de 10% da memória do host livre, todos
   ficam sob pressão.
5. **O CDP vem do perfil, não do agent-browser.** O endereço sai do `DevToolsActivePort` do perfil, porque um
   `get cdp-url` religaria um Chrome pausado. Antes de qualquer comando, o processo `browser` precisa ter
   `--user-data-dir=<este perfil>` no `/proc`, porque o arquivo velho pode apontar a porta de outro Chrome. Sem `/proc`,
   nada roda (falha fechada).

Fora deste recorte: o Mac e a máquina da pessoa (os métodos são opcionais no motor e o motor remoto não os tem); o
estado de formulário da aba descarregada (por isso a trava do texto não enviado); a telemetria por aba (XUM-70).
Gatilho de reversão: se a aba descarregada voltar quebrada em site real (estado perdido que importava), o descarte sai
e fica só o congelamento, que não perde nada.

### Emenda de 2026-12-09 — sonda real de prontidão (XUM-68, benchmark XUM-51)

O "pronto" do navegador era o binário existir (servidor) ou o `agent-browser install` sair com 0 (máquina): um Chrome
que não sobe (biblioteca faltando, sandbox do contêiner, perfil travado) só aparecia no primeiro clique do bot, com o
erro cru (T3 #38222: "setup diz pronto mas falha"). Agora o motor do servidor e o de cada máquina ficam atrás de
`comProntidao` (`src/adapters/navegador/prontidao.ts`): a primeira operação que usa o Chrome espera uma sonda que prova
as quatro coisas que todo bot usa — **lançar** (`about:blank`), **navegar** (uma página `data:` com o título da marca da
rodada), **DOM** (a leitura acha o botão com a marca) e **captura** (um JPEG inteiro, com largura e altura no SOF).

- **Sessão à parte** (`prontidao`, como a da identificação do Chrome), nunca o perfil de um bot; fecha e apaga o perfil
  no fim. A página `data:` não passa pela rede, então a contenção do XUM-56 não muda o resultado; a marca aleatória
  impede que um perfil ou uma rodada antiga satisfaça a conferência. O teto é 90 s (`prazoEm`).
- **Falhou:** a operação é recusada com `indisponivel` e a frase da etapa ("o navegador não ficou pronto: o Chrome não
  abriu (…)"); nada roda no perfil do bot. O bot lê a frase no `detalhe` e a tela a mostra no erro ("Não deu para mostrar
  a tela · O navegador não ficou pronto: …"), no servidor e na máquina. No servidor, o plano sai sem `navegador_*`
  (`algumLugar`), mas o motor do nod segue no portão (`lugaresComProntidao`): tirá-lo trocava a etapa pela frase genérica
  e deixava o perfil do bot excluído no disco. A falha vale 1 min, contado do fim da sonda (a que pendura até o teto não
  sonda de novo no mesmo instante); depois, a próxima chamada (ou o plano) sonda de novo, e o plano segue sem o
  navegador até ela passar.
- **Sem custo no boot:** antes da primeira operação nada sobe; o plano oferece o navegador e a operação espera a sonda.
  Fechar, limpar, apagar, ler um arquivo baixado e a porta do stream não esperam (seguem com a sonda falhando). Uma
  operação que cai depois do pronto com `indisponivel`, ou com o Chrome que não subiu (o agent-browser devolve
  `acao_falhou` com "Auto-launch failed: …" quando o Chrome sumiu ou foi atualizado pela metade), faz a próxima sondar
  de novo.
- Medido em 2026-12-09 (agent-browser 0.43.0, Chromium 1255, nod-motor-teste): ~3,8 s a sonda inteira com o Chrome frio.

### Emenda de 2026-12-09 — qualidade adaptativa da imagem ao vivo (XUM-71, benchmark XUM-51)

Medido em 2026-12-09 (agent-browser 0.43.0, página de texto 1280×800): o quadro a JPEG 95 tem ~371 KB. A 10 quadros
por segundo são ~30 Mbps, e num link de celular a imagem atrasava segundos. O fps, o JPEG e o DPR (pixels do quadro por
pixel CSS) passam a seguir o link de cada espectador v1, numa escada de cinco degraus (`src/domain/navegador-qualidade.ts`):
10/95/1 (o padrão do motor), 10/80/1, 8/65/1, 5/55/0,75 e 3/45/0,6. O RTT vem do eco de uma sonda (`heartbeat` mandado
logo depois de um ACK, sem quadro no caminho; o heartbeat periódico não conta, porque pode ter esperado atrás de um quadro).
A vazão vem do atraso do ACK de cada quadro menos esse RTT. Escolhe o degrau mais nítido em que o quadro atravessa em até
250 ms e o link não passa de 85% do tempo levando quadros. Piora um segundo depois da última troca e melhora um degrau
por vez, depois de 4 s com folga. O quadro em voo sem ACK há muito tempo também conta como medida. O RTT alto sozinho não
derruba a qualidade, porque JPEG pior não resolve esse atraso. Pisos de legibilidade: o quadro nunca fica mais estreito
que min(viewport, 768 px) nem abaixo de JPEG 45, e com a pessoa no controle o fps não cai abaixo de 6. A página parada por
1,5 s num degrau leve volta a um quadro nítido, se ele atravessar o link em até 1,5 s, e dois quadros depois a fonte
volta ao degrau do link. DPR acima de 1 fica fora: o Chrome do bot renderiza a 1×, e emular escala dobraria os prints
que vão ao modelo.

A fonte é uma só por bot e segue o pior link entre quem assiste. O fps é cortado também por espectador, no servidor.
No daemon, o `maxFps` muda por cliente (`{"type":"config","maxFps":N}` no WebSocket do stream). JPEG e tamanho
(`AGENT_BROWSER_STREAM_*`) são do daemon: com o stream já conectado, `screencast_start` responde "already active". Um
`screencast_start` explícito feito antes de o stream conectar faz `screencast_stop` + `screencast_start` trocarem o
perfil no meio. Por isso a fonte prepara o daemon antes de conectar, troca com stop/start (no máximo a cada 1,5 s; só o
fps não precisa de stop/start) e manda `screencast_stop` ao fechar, já que o screencast explícito seguiria capturando
para ninguém. Os comandos ao daemon de um bot andam em fila: o stop da fonte velha vai antes do preparo da nova. A fila é
do bot, não da vista: vale também para quem sai e volta (recarregar a página) e, na máquina, para a vista fechada no meio
de uma troca. A vista nova da máquina que troca a velha sem stop devolve o daemon ao perfil do ambiente, que é o que o
servidor supõe ao abrir a fonte. O `set viewport` reinicia o screencast no perfil do ambiente. O `status` com outro
viewport e o JPEG mais largo que o pedido (o SOF lido dos primeiros bytes) fazem reaplicar, e depois de três desvios o
perfil fica fixo e só o fps se ajusta. O JPEG largo só conta como desvio depois de um quadro do tamanho pedido ou de 3 s
da troca: antes disso são quadros do perfil velho a caminho (na máquina o servidor dá a troca por feita ao mandar a
mensagem, e o daemon de lá troca um RTT e um stop/start depois). Medido no QA (2026-12-09, 0.43.0): logo depois de um
`screencast_start` com tamanho, o `status` traz o maxWidth×maxHeight pedido no lugar do viewport (depois do stop, o
viewport de verdade). Esse eco não conta como viewport: nem reaplica o perfil (senão o stop/start se repetia sem fim a
cada 1,5 s) nem vai ao portão. Se o stream não conecta depois do preparo, o stop sai na hora (no servidor e na máquina). Na
máquina da pessoa o servidor manda `{t:"qualidade", perfil}`. O app confere os quatro números e monta ele mesmo os
comandos (`src/adapters/navegador/qualidade-stream.ts`). O app antigo ignora a mensagem e fica só com o fps cortado no
servidor. O que o agent-browser manda junto com o `open` (status, abas e o quadro da página parada) espera o primeiro
ouvinte nos dois clientes do stream, em vez de se perder.

Gatilho de reversão: se a troca de perfil por stop/start apagar a vista (quadro preto ou parado) em uso real, ou se uma
versão nova do agent-browser trocar JPEG e tamanho por cliente, volta ao perfil fixo e o fps por cliente fica sendo o
único ajuste.

### Emenda de 2026-12-08 — perfis persistente e aba anônima explícitos (XUM-66)

O benchmark XUM-51 mostrou o T3 prometendo persistência implícita (#24686) e trocando de perfil em silêncio quando
caía do desktop para o headless (#50177). O OpenBot só chegou a perfis estáveis tratando o perfil como recurso explícito
(#6474). Aqui, o Chrome do bot tinha um perfil só, o guardado, e o bot não sabia em qual lugar ele estava.

Decisão: o perfil do Chrome do bot tem dois modos (`PERFIS_NAVEGADOR`), sempre explícitos na vista (`vista.perfil`) e na
resposta de todo `navegador_abrir` (`perfil` e `onde`, com o lugar):

- `persistente` (o padrão): o perfil do bot no lugar onde o navegador roda, cifrado, com os logins guardados. Ele é de
  cada lugar: o do nod não tem os logins feitos no Mac, e a resposta diz onde ele está.
- `anonima` (a "aba anônima", nome que a pessoa conhece; no motor, `incognito`): uma sessão à parte do agent-browser (`<sessão do bot>-i`), sem `AGENT_BROWSER_PROFILE` nem chave. Medido
  em 2026-12-08 (agent-browser 0.43.0, Chromium 1255): o Chrome sobe com `--user-data-dir=/tmp/agent-browser-chrome-<uuid>`
  vazio, e o `close` apaga a pasta. Os arquivos que o bot baixa seguem na pasta dele; a contenção de rede vale igual.

A troca só acontece com `navegador_abrir {perfil}` diferente do de agora. O Chrome do outro modo fecha, e nada passa de
um para o outro: abas, leitura, referências e trava do segredo. Sem `perfil`, vale o de agora. O modo é do estado do bot
na memória do processo: depois de um reinício, volta ao `persistente`, o padrão explícito. Com a propriedade da sessão
(ADR-204), ele é do contexto dono. O "Encerrar" da pessoa acaba o incógnito. Outro contexto que assume depois do lease
vencido começa no `persistente` e não herda o incógnito de quem saiu. A tarefa que nasce da conversa dona segue nele.

Sem fallback silencioso: o comando à máquina da pessoa leva `perfil: "incognito"` só se ela anuncia `perfil_incognito`
na puxada. O app de antes ignoraria o campo e abriria o perfil guardado. Sem o anúncio, o servidor responde
`indisponivel` com o motivo e não manda nada. A máquina nova recusa o perfil que não conhece. No incógnito, o cofre e o
"Trazer do meu Chrome" vão pelo servidor para a sessão incógnita, nunca pelo atalho do Mac, que preencheria a sessão
guardada. A vista ao vivo também pede o stream da sessão incógnita. A web mostra o selo "Aba anônima" antes do lugar. Na tela e para o bot o nome é sempre "aba anônima" (pedido do dono em 2026-12-09); `incognito` só aparece no motor e no protocolo da máquina.

Gatilho de reversão: perfis nomeados por identidade (um perfil por conta do Google, como no T3 #40090) substituem o
modo único `persistente` quando entrarem. A regra fica a mesma: perfil escolhido explicitamente, nunca trocado sozinho.

### Emenda de 2026-12-14 — no app, a página de verdade ([ADR-209](adr-209-navegador-nativo-no-app.md))

No computador da pessoa, com o app aberto, as abas do bot passam a ser views do próprio app, e a vista mostra o site de
verdade em vez da imagem transmitida. O agent-browser segue sendo o motor (conecta-se às abas do app com `--cdp`), as
ferramentas e as decisões desta ADR não mudam, e o Chrome sem janela continua no servidor, na máquina com motor e
quando o app está fechado. A imagem ao vivo continua existindo: é o que o celular, outro computador e o app antigo
veem, e o que aparece quando algo do nod cobre a vista. Os detalhes, os limites e os gatilhos de reversão estão na
ADR-209.

# ADR-209 — O navegador do bot dentro do app: a página de verdade na janela do nod, com o computador ligado

Status: aceita (2026-12-14, pedido do dono: "um navegador não-headless, nativo, embutido no próprio app, como o T3 e o
Claude; a opção número um quando o computador estiver ligado") · Frente "Navegador, computador e seu Mac" · Emenda a
[ADR-190](adr-190-o-navegador-do-bot.md) no lugar "computador da pessoa" e mantém o resto dela (ferramentas, controle,
segredos, contenção de rede, o Chrome sem janela no servidor e na máquina com motor) · Usa a
[ADR-021](adr-021-a-ponte-de-execucao-o-app-local-puxa-o-servidor-nunca-di.md) (o app puxa), a
[ADR-177](adr-177-dinheiro-e-segredos-sem-o-bot-ver.md) (segredos) e a [ADR-207](adr-207-app-desktop-no-linux.md) (o
mesmo processo principal no Linux), sem mudá-las.

## Contexto

Desde a ADR-190 o navegador do bot é um Chrome sem janela dirigido pelo agent-browser, e o que a pessoa vê é uma
sequência de imagens JPEG transmitida do Chrome até a tela do nod. Isso vale em todo lugar: no servidor, na máquina com
motor e no computador da pessoa. No computador da pessoa o resultado é pior do que precisa ser: a imagem tem atraso e
compressão, o texto perde nitidez em telas de alta densidade, o primeiro uso espera um Chrome subir (e, sem Chrome
instalado, baixar um), e o clique da pessoa viaja até o servidor e volta para chegar a um programa que está na própria
máquina dela.

Duas referências resolvem isso do mesmo jeito, com a página de verdade dentro do app:

- **T3 Code** (código aberto; leitura do repositório em 2026-12-14, Electron 44): a página é um `<webview>` do app. O
  processo principal anexa o depurador do próprio Electron (`webContents.debugger`) e sobe um relay que se apresenta
  como um navegador CDP; a automação (Playwright, `connectOverCDP`) conecta nele. Não há `--remote-debugging-port`. A
  identificação do site sai sem "Electron" e sem o nome do app, o foco é emulado, e a página que não está à vista fica
  "estacionada" fora da tela. Sem o app, o caminho antigo (sem janela, com imagem) continua.
- **App do Claude** (instalado neste Mac, versão 19.9903.1; análise do pacote com o REA em 2026-12-14, evidência
  `ev_b6ffee5f…`): cada página é uma `WebContentsView` com `sandbox`, isolamento de contexto, sem diálogos nativos e sem
  roubar o foco ao navegar. O depurador é o mesmo do Electron. O que ele faz a mais: emula o foco
  (`Emulation.setFocusEmulationEnabled`), mantém o viewport que a automação pediu e encolhe a página por `scale` para
  caber na área (multiplicando as coordenadas dos cliques pela escala), só deixa passar uma lista fechada de métodos
  CDP, nega todas as permissões do site, filtra a navegação quadro a quadro e guarda a página fora da vista com 1 px
  em vez de destruí-la.

Antes de decidir, uma sonda provou o encaixe com as peças do nod (medido em 2026-12-14, Electron 43.7.1 e
agent-browser 0.43.0): o agent-browser, com `--cdp ws://…`, dirige views do Electron por um relay sem mudar nenhuma
ferramenta do bot (abrir, ler, clicar, preencher, teclas, abas, cookies, print, a imagem ao vivo, viewport). Medimos
também que a janela oculta serve para ler e fotografar; que com a página encolhida o clique erra se não for
multiplicado pela escala; que as teclas do CDP não passam pelo `before-input-event` (dá para barrar só a pessoa); e
que a identificação padrão da view leva `Electron/…` (tem que sair).

## Decisão

1. **No app, as abas do bot são views do próprio app.** Com o navegador do bot no computador da pessoa
   (`lugar.tipo === "mac"`: o app do Mac e o do Linux, que usam o mesmo processo principal), cada aba é uma
   `WebContentsView` (`desktop/navegador-nativo.ts`). O Chrome sem janela continua sendo o navegador no servidor, na
   máquina com motor (o PC com Windows inclusive, onde o navegador roda no motor e não no app) e sempre que o app não
   está aberto. O bot não muda: as mesmas ferramentas, o mesmo motor (`motor-agent-browser.ts`), a mesma fila.
2. **O agent-browser se conecta por um relay CDP do app.** O relay (`desktop/navegador-nativo-relay.ts`, sem Electron,
   testável) escuta em `127.0.0.1` numa porta aleatória, com uma ficha por bot no caminho e uma senha por processo no
   cabeçalho `Authorization` (pelo ambiente `AGENT_BROWSER_CDP_HEADERS`, nunca no argv). Conexão com `Origin` é
   recusada (toda página manda; o agent-browser, nunca). O relay responde pelo navegador (`Browser.*`, `Target.*`) e
   repassa o resto ao depurador da aba; métodos que saem da página (`Target.exposeDevToolsProtocol`,
   `Browser.crash`, `SystemInfo.*`, `Tethering.*`, contextos novos) não existem para ele.
3. **Um bot, uma sessão.** Os logins de cada bot ficam na partição `persist:nod-navegador-<bot>` do app; a aba anônima
   (XUM-66) usa uma partição sem disco. A contenção de rede (XUM-56) vale igual: a sessão do bot sai pelo mesmo proxy.
   O site não ganha câmera, microfone, lugar, avisos nem aparelho; só navega para `http(s)` (e `about:`, `data:`,
   `blob:` em quadro de dentro); janela que o site abre vira aba do bot com o `window.opener` de pé (XUM-65).
4. **A view aparece onde a imagem aparecia.** A tela do nod manda ao processo principal o retângulo da área da imagem
   (`nodDesktop.navegadorNativoColocar`), o processo principal confere o remetente e os números e põe a view ali. As
   abas que não estão à vista ficam numa janela oculta do app, com o foco emulado, e o bot segue trabalhando nelas. A
   view fica acima da página inteira; por isso a tela confere a cada 250 ms se algo do nod está por cima (menu, folha,
   aviso) ou se a vista saiu da janela, e nesses casos a view sai e a imagem transmitida, que continua chegando por
   baixo, aparece no lugar. O mesmo vale para o celular, para outro computador e para o app antigo: a imagem não saiu.
5. **Quem mexe continua sendo decisão da ADR-190.** Sem a pessoa no controle, o mouse e o teclado dela são barrados
   na view (`before-mouse-event`, `before-input-event`); o toque vira o aviso "Assumir para mexer" (ou assume, se o bot
   a espera). No controle, a entrada dela vai direto ao site, sem passar pelo servidor. ⌘⇧A no site devolve.
6. **O viewport do bot é preservado.** Se a área na tela é menor que o viewport que o bot pediu, a página é encolhida
   por `scale` e os cliques do bot são multiplicados pela escala. A leitura do bot não muda com o tamanho do painel.
7. **Download.** O `download` do agent-browser só move arquivo de um Chrome que ele mesmo abriu (medido). No app, o
   motor arma a espera, clica, e a sessão do bot grava o próximo arquivo no caminho reservado; sem espera armada, a
   sessão recusa qualquer download. O prazo cancela o download sem fechar aba.
8. **Quem já usava não perde o login.** Na primeira vez, o motor lê os cookies do perfil antigo (o do Chrome sem
   janela) e os grava na sessão do bot no app; uma marca no disco impede a segunda leitura. O `localStorage` não vem
   junto: sites que guardam a sessão só nele pedem login de novo uma vez.
9. **Saída de emergência.** `NOD_NAVEGADOR_NATIVO=0` no ambiente do app volta ao Chrome sem janela sem release.

## O que fica igual, e o que muda para a pessoa

Igual: quando o bot precisa do navegador, ele abre na mesma vista, com a mesma barra, a mesma pílula (Assistindo,
Assumir, Devolver), os mesmos pedidos de login e de aprovação. Muda: o site é nítido na densidade da tela, não há
atraso de imagem, o primeiro uso não espera um Chrome subir nem baixar, e o que a pessoa digita no controle não sai da
máquina dela.

Limites conhecidos desta versão: o cursor com o nome do bot e a ondinha do clique são desenhados sobre a imagem e não
aparecem sobre a view (o alvo do passo e o botão da aprovação aparecem, pelo realce do depurador); "Terminou" mostra a
imagem esmaecida até a pessoa assumir; enquanto a pessoa ensina (gravação) e enquanto um cofre preenche a senha, vale a
imagem; a imagem transmitida segue ligada por baixo (custa CPU de codificação; desligá-la quando só a view está à vista
é a próxima economia); as medições de memória e o congelamento de abas (XUM-67) não se aplicam às abas do app.

## Alternativas descartadas

- **`<webview>` na página do nod (como o T3):** a página do nod é remota (servida pelo servidor); a etiqueta
  `webview` daria à página remota o poder de criar navegadores no app. A `WebContentsView` é criada e posicionada só
  pelo processo principal.
- **Chrome com janela ao lado do app:** resolve a nitidez, mas é outra janela, outro ícone, e a pessoa perde a vista
  dentro da conversa. Não é "igual ao T3 e ao Claude".
- **`--remote-debugging-port` no app:** abriria o depurador do app inteiro (a janela do nod, com a sessão da pessoa) a
  qualquer processo local. O relay só expõe as abas dos bots, com senha.
- **Trocar o agent-browser por outra automação no app:** dois motores, duas listas de ferramentas, o dobro de testes.
  O relay mantém um motor só.

## Como se prova

- Unitários: o relay com uma casa falsa (`tests/unit/desktop/navegador-nativo-relay.test.ts`), o contrato do pedido
  (`tests/unit/desktop/navegador-nativo-pedido.test.ts`), o motor no modo nativo (`tests/unit/adapters/motor-agent-browser.test.ts`),
  a conta da tela e a vista (`tests/unit/web/navegador-nativo.test.ts`, `tests/unit/web/navegador-tela.test.tsx`).
- De verdade: `node scripts/desktop/rodar-smoke-navegador-nativo.mjs` sobe o Electron, o módulo e o agent-browser reais
  contra páginas de um servidor local e confere 48 passos (abrir, ler, preencher, clicar, iframe, a view no retângulo,
  a pessoa barrada sem controle e liberada com ele, a página encolhida, confirm, abas e popup com abridor, viewport,
  imagem ao vivo, histórico, download, cookies que sobrevivem ao fechar, e a volta depois de o app derrubar tudo). Roda
  na CI do Mac (`desktop-smoke`) quando o diff toca o app.

## Gatilhos de reversão

- Site de uso real que funciona no Chrome sem janela e recusa a view do app (detecção de automação ou de Electron
  medida em produção): o bot daquele site, ou todos, voltam ao Chrome sem janela (`NOD_NAVEGADOR_NATIVO=0` de imediato;
  escolha por bot se o caso for de um site só).
- A view por cima da página atrapalhar a tela do nod de um jeito que a conferência de 250 ms não cobre (menu tapado em
  uso real): a view passa a aparecer só na tela cheia do navegador.
- O agent-browser deixar de aceitar `--cdp` com cabeçalho, ou passar a exigir um navegador que ele mesmo abriu para
  mais comandos além do `download`: o relay sai e o app volta ao Chrome sem janela até haver outro caminho.

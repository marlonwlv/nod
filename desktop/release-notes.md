# nod 1.0.0-rc.17

Décima sétima candidata da 1.0.0: o bot do nod vira agente de IA no Slack e o "Levar ao Slack" funciona pelo app; workspace para times; quadro e canvas liberados para todos; e uma leva de ajustes na conversa, nas tarefas e no navegador do bot. Macs: DMGs assinados (Developer ID) e notarizados; quem está numa rc anterior recebe pelo atualizador automático, ou instala o DMG por cima. Windows: instalador `.exe` de 1 clique, por usuário, ainda sem assinatura (NOD-471); no PC as correções chegam pelo motor, que se atualiza sozinho. Instalação, requisitos e atualização: [guia do desktop](https://github.com/marlonwlv/nod/blob/v1.0.0-rc.17/docs/release-desktop.md).

## O que entra desde a rc.16 (26/11)

- **Levar/Instalar no Slack pelo app** ([#437](https://github.com/marlonwlv/nod/pull/437)): a ponte `slackNoApp` nos preloads e processos principais do Mac e do Windows abre o OAuth do Slack no navegador da pessoa e devolve ao app por loopback com prova (como o login do Google), e o bot do nod aparece como agente de IA no Slack. Base do bot do time no Slack: [#429](https://github.com/marlonwlv/nod/pull/429) e [#474](https://github.com/marlonwlv/nod/pull/474).
- **Workspace para times** ([#427](https://github.com/marlonwlv/nod/pull/427), sidebar revertida em [#473](https://github.com/marlonwlv/nod/pull/473)).
- **Quadro e canvas para todos** ([#457](https://github.com/marlonwlv/nod/pull/457)), quadro pelo chat sem pedir o código ([#436](https://github.com/marlonwlv/nod/pull/436)) e pedido feito na tarefa ([#470](https://github.com/marlonwlv/nod/pull/470)).
- **Chat da tarefa** ([#435](https://github.com/marlonwlv/nod/pull/435), [#438](https://github.com/marlonwlv/nod/pull/438), [#439](https://github.com/marlonwlv/nod/pull/439), [#461](https://github.com/marlonwlv/nod/pull/461), [#467](https://github.com/marlonwlv/nod/pull/467), [#468](https://github.com/marlonwlv/nod/pull/468)) e lista de Tarefas ([#440](https://github.com/marlonwlv/nod/pull/440), [#441](https://github.com/marlonwlv/nod/pull/441), [#442](https://github.com/marlonwlv/nod/pull/442), [#447](https://github.com/marlonwlv/nod/pull/447)).
- **Navegador do bot**: QR do WhatsApp direto e nítido ([#428](https://github.com/marlonwlv/nod/pull/428), [#446](https://github.com/marlonwlv/nod/pull/446), [#453](https://github.com/marlonwlv/nod/pull/453)), "Entrar eu mesmo" abre o login ([#444](https://github.com/marlonwlv/nod/pull/444)) e o app não acusa versão velha por um tropeço de segundos ([#421](https://github.com/marlonwlv/nod/pull/421)).
- **Apps**: catálogo sob demanda ([#413](https://github.com/marlonwlv/nod/pull/413)), conta a mais de app pelo chat ([#422](https://github.com/marlonwlv/nod/pull/422), [#454](https://github.com/marlonwlv/nod/pull/454)) e Marketplace sem "Algo deu errado" depois de deploy ([#410](https://github.com/marlonwlv/nod/pull/410)).
- **IA**: modelo Fable ([#420](https://github.com/marlonwlv/nod/pull/420)), IA real no composer ([#451](https://github.com/marlonwlv/nod/pull/451)) e Provedores de IA mais perto ([#448](https://github.com/marlonwlv/nod/pull/448), [#450](https://github.com/marlonwlv/nod/pull/450)).
- **Login no celular** não é mais pedido toda hora ([#430](https://github.com/marlonwlv/nod/pull/430)); spinners e estados alinhados ao design system ([#389](https://github.com/marlonwlv/nod/pull/389), [#464](https://github.com/marlonwlv/nod/pull/464)).

## Registro da versão

```text
Versão / tag / SHA: 1.0.0-rc.17 / v1.0.0-rc.17 / <SHA> (último PR no commit: <PR>)
PR e execução do Actions: desktop-release run <RUN> (verify, vm-local arm64 e amd64, windows, mac arm64 e x64, draft)
Servidor e migrações compatíveis: https://app.nodbot.ai, mesma tag
DMGs, ZIPs, .exe e hashes: ver SHA256-arm64.txt, SHA256-x64.txt e SHA256-win-x64.txt anexos
Disco da VM local (Mac): nod-vm-1.0.0-rc.17-arm64.img.zst e -amd64.img.zst, com .sha256, anexos e em gs://nodbot-downloads/v1.0.0-rc.17/
Windows: nod-1.0.0-rc.17-win-x64.exe (feed da atualização e /download/windows) em gs://nodbot-downloads/v1.0.0-rc.17/
Atualização automática (ZIPs e .exe no bucket, NOD_APP_VERSAO_PUBLICADA e NOD_APP_ATUALIZACAO_SHA256, deploy): pendente
Assinatura e notarização: Mac pendente de conferir nas duas arquiteturas (Developer ID, notarizado e grampeado); Windows sem assinatura (NOD-471)
Aceite Intel (pessoa, Mac, macOS, resultado): pendente
Aceite ARM (pessoa, Mac, macOS, resultado): pendente
Aceite Windows (pessoa, versão do Windows, resultado): pendente
Atualização desde a versão anterior: pendente (origem 1.0.0-rc.16)
Custo dos turnos do aceite: pendente
Limitações e recuperação: candidata (pre-release). Windows: SmartScreen na primeira execução. Mac: primeira abertura baixa o disco da VM (~750 MB).
O que falhou e o que melhorar na próxima versão: <preencher com o estado da CI no merge>
```

Aceite Intel/ARM/Windows: pendente.

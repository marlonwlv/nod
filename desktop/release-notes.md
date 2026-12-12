# nod 1.0.0-rc.18

Décima oitava candidata da 1.0.0: **primeira versão para Linux** (Ubuntu 22.04 e 24.04, x64, em `.deb` e AppImage), o navegador do bot reescrito para ser estável e seguro, a Autonomia do quadro e a correção de uma queda na abertura do app que entrou depois da rc.17. Macs: DMGs assinados e notarizados; quem está numa rc anterior recebe pelo atualizador automático, ou instala o DMG por cima. Windows: instalador `.exe` de 1 clique, ainda sem assinatura (NOD-471). Linux: pacotes sem assinatura; instalação em [instalar-linux.md](https://github.com/marlonwlv/nod/blob/v1.0.0-rc.18/docs/instalar-linux.md). Guia do desktop: [release-desktop.md](https://github.com/marlonwlv/nod/blob/v1.0.0-rc.18/docs/release-desktop.md).

## O que entra desde a rc.17 (04/12)

- **App para Ubuntu** ([#549](https://github.com/marlonwlv/nod/pull/549), ADR-207): `.deb` e AppImage x64, testados no Ubuntu 24.04 e 22.04 (instalar, abrir, entrar). No Linux ficam de fora a atualização automática, a VM local, o bot usar os apps do computador, a captura de tela e o Touch ID; a conexão fica no chaveiro do sistema (gnome-keyring).
- **Correção para Mac e Windows** ([#549](https://github.com/marlonwlv/nod/pull/549)): desde o [#527](https://github.com/marlonwlv/nod/pull/527) o processo principal montado a partir da main caía ao abrir ("Dynamic require of events").
- **Navegador do bot**: sessão única e versionada ([#502](https://github.com/marlonwlv/nod/pull/502), [#518](https://github.com/marlonwlv/nod/pull/518)), snapshot atômico e paginado ([#500](https://github.com/marlonwlv/nod/pull/500), [#515](https://github.com/marlonwlv/nod/pull/515), [#533](https://github.com/marlonwlv/nod/pull/533)), stream com retomada e qualidade adaptativa ([#520](https://github.com/marlonwlv/nod/pull/520), [#530](https://github.com/marlonwlv/nod/pull/530)), popups e OAuth como abas ([#522](https://github.com/marlonwlv/nod/pull/522)), upload e download seguros ([#514](https://github.com/marlonwlv/nod/pull/514), [#499](https://github.com/marlonwlv/nod/pull/499)), política única de ações e redação de dados sensíveis ([#513](https://github.com/marlonwlv/nod/pull/513), [#504](https://github.com/marlonwlv/nod/pull/504)), controle humano e desafios tipados ([#519](https://github.com/marlonwlv/nod/pull/519), [#535](https://github.com/marlonwlv/nod/pull/535)), watchdog, telemetria e sonda de prontidão ([#527](https://github.com/marlonwlv/nod/pull/527), [#528](https://github.com/marlonwlv/nod/pull/528), [#529](https://github.com/marlonwlv/nod/pull/529)) e login sem atrito ([#537](https://github.com/marlonwlv/nod/pull/537)).
- **Autonomia do quadro** (ADR-205): medir e mostrar, cadência do balanço e cartão de fechamento ([#539](https://github.com/marlonwlv/nod/pull/539) a [#543](https://github.com/marlonwlv/nod/pull/543)).
- **Quadro e tarefas** iguais ao Paper ([#494](https://github.com/marlonwlv/nod/pull/494), [#496](https://github.com/marlonwlv/nod/pull/496), [#498](https://github.com/marlonwlv/nod/pull/498), [#510](https://github.com/marlonwlv/nod/pull/510)), aprovação em lote ([#459](https://github.com/marlonwlv/nod/pull/459), [#481](https://github.com/marlonwlv/nod/pull/481)) e app de terceiro instalado de um repo do GitHub pelo chat ([#497](https://github.com/marlonwlv/nod/pull/497)).
- **Slack** em Atividade › Canais ([#449](https://github.com/marlonwlv/nod/pull/449)) e troca de provedor/conta na cota ([#472](https://github.com/marlonwlv/nod/pull/472), [#508](https://github.com/marlonwlv/nod/pull/508), [#509](https://github.com/marlonwlv/nod/pull/509)).

## Registro da versão

```text
Versão / tag / SHA: 1.0.0-rc.18 / v1.0.0-rc.18 / <SHA> (último PR no commit: <PR>)
PR e execução do Actions: desktop-release run <RUN> (verify, vm-local arm64 e amd64, windows, linux, mac arm64 e x64, draft)
Servidor e migrações compatíveis: https://app.nodbot.ai, mesma tag
DMGs, ZIPs, .exe e hashes: ver SHA256-arm64.txt, SHA256-x64.txt, SHA256-win-x64.txt e SHA256-linux-x64.txt anexos
Disco da VM local (Mac): nod-vm-1.0.0-rc.18-arm64.img.zst e -amd64.img.zst, com .sha256, anexos e em gs://nodbot-downloads/v1.0.0-rc.18/
Windows: nod-1.0.0-rc.18-win-x64.exe (feed da atualização e /download/windows) em gs://nodbot-downloads/v1.0.0-rc.18/
Linux: nod-1.0.0-rc.18-linux-x64.deb e .AppImage (/download/linux) em gs://nodbot-downloads/v1.0.0-rc.18/
Atualização automática (ZIPs e .exe no bucket, NOD_APP_VERSAO_PUBLICADA e NOD_APP_ATUALIZACAO_SHA256, deploy): pendente
Assinatura e notarização: Mac pendente de conferir nas duas arquiteturas (Developer ID, notarizado e grampeado); Windows sem assinatura (NOD-471)
Aceite Intel (pessoa, Mac, macOS, resultado): pendente
Aceite ARM (pessoa, Mac, macOS, resultado): pendente
Aceite Windows (pessoa, versão do Windows, resultado): pendente
Atualização desde a versão anterior: pendente (origem 1.0.0-rc.17)
Custo dos turnos do aceite: pendente
Limitações e recuperação: candidata (pre-release). Windows: SmartScreen na primeira execução. Mac: primeira abertura baixa o disco da VM (~750 MB).
O que falhou e o que melhorar na próxima versão: <preencher com o estado da CI no merge>
```

Aceite Intel/ARM/Windows: pendente.

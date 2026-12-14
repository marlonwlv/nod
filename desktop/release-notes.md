# nod 1.0.0-rc.19

Décima nona candidata da 1.0.0: **o navegador do bot dentro do app**. Com o computador ligado e o app aberto, a página do bot aparece de verdade na janela do nod, no lugar da imagem transmitida. Macs: DMGs assinados e notarizados; quem está numa rc anterior recebe pelo atualizador automático, ou instala o DMG por cima.

## O que entra desde a rc.18 (12/12)

- **Navegador do bot no app** ([#560](https://github.com/marlonwlv/nod/pull/560), ADR-209): no Mac e no Linux, as abas do bot são páginas do próprio app, na mesma vista de sempre (mesma barra, Assistindo/Assumir/Devolver, mesmos pedidos de login e aprovação). O site fica nítido, sem atraso de imagem, e o primeiro uso não espera um Chrome subir. No servidor, na máquina com motor (o Windows inclusive) e com o app fechado, segue o navegador sem janela. O celular e outros computadores continuam vendo a imagem transmitida.
- O que muda para quem já usava: os logins do bot (cookies) são trazidos uma vez do perfil antigo; sites que guardam a sessão só no armazenamento local pedem login de novo uma vez. O cursor com o nome do bot não aparece sobre a página do app nesta versão (o alvo do passo e o botão da aprovação aparecem).
- Saída de emergência: abrir o app com `NOD_NAVEGADOR_NATIVO=0` volta ao navegador sem janela.
- **O bot usa o Chrome da pessoa** pela extensão do nod ([#561](https://github.com/marlonwlv/nod/pull/561), ADR-208): é do servidor e da extensão, não depende desta versão do app.

## Registro da versão

```text
Versão / tag / SHA: 1.0.0-rc.19 / v1.0.0-rc.19 / <SHA> (último PR no commit: <PR>)
PR e execução do Actions: desktop-release run <RUN> (verify, vm-local arm64 e amd64, windows, linux, mac arm64 e x64, draft)
Servidor e migrações compatíveis: https://app.nodbot.ai, mesma tag
DMGs, ZIPs, .exe e hashes: ver SHA256-arm64.txt, SHA256-x64.txt, SHA256-win-x64.txt e SHA256-linux-x64.txt anexos
Disco da VM local (Mac): nod-vm-1.0.0-rc.19-arm64.img.zst e -amd64.img.zst, com .sha256, anexos e em gs://nodbot-downloads/v1.0.0-rc.19/
Windows: nod-1.0.0-rc.19-win-x64.exe (feed da atualização e /download/windows) em gs://nodbot-downloads/v1.0.0-rc.19/
Linux: nod-1.0.0-rc.19-linux-x64.deb e .AppImage (/download/linux) em gs://nodbot-downloads/v1.0.0-rc.19/
Atualização automática (ZIPs e .exe no bucket, NOD_APP_VERSAO_PUBLICADA e NOD_APP_ATUALIZACAO_SHA256, deploy): pendente
Assinatura e notarização: Mac pendente de conferir nas duas arquiteturas (Developer ID, notarizado e grampeado); Windows sem assinatura (NOD-471)
Aceite Intel (pessoa, Mac, macOS, resultado): pendente
Aceite ARM (pessoa, Mac, macOS, resultado): pendente
Aceite Windows (pessoa, versão do Windows, resultado): pendente
Atualização desde a versão anterior: pendente (origem 1.0.0-rc.18)
Custo dos turnos do aceite: pendente
Limitações e recuperação: candidata (pre-release). Windows: SmartScreen na primeira execução. Mac: primeira abertura baixa o disco da VM (~750 MB).
O que falhou e o que melhorar na próxima versão: <preencher com o estado da CI no merge>
```

Aceite Intel/ARM/Windows: pendente.

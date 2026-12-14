# Instalar o app do nod no Ubuntu

O app do Linux sai para **x64**, testado no **Ubuntu 24.04 e 22.04**, em dois formatos: `.deb` (recomendado) e
AppImage. Os dois vêm anexados à release do GitHub (`marlonwlv/nod`, a partir da primeira tag com o job `linux`) e na
pasta da versão do bucket de downloads, com o `SHA256-linux-x64.txt`. No site, o botão de download já detecta o Linux: [nodbot.ai/download/linux](https://nodbot.ai/download/linux) baixa o `.deb` e
[nodbot.ai/download/linux-appimage](https://nodbot.ai/download/linux-appimage) o AppImage (também em "Todas as versões").

## .deb (recomendado)

```sh
V=1.0.0-rc.19   # a versão da release
# baixe nod-$V-linux-x64.deb e SHA256-linux-x64.txt da release, e confira:
sha256sum -c --ignore-missing SHA256-linux-x64.txt
sudo apt install ./nod-$V-linux-x64.deb
```

O `apt` instala as dependências, põe o app em `/opt/nod`, o comando `nod` no PATH, o atalho no menu de aplicativos e
registra o link `nod://`. No 24.04 o pacote instala um perfil do AppArmor para o sandbox do Chromium funcionar; no
22.04 não precisa. Para remover: `sudo apt remove nod` (seus dados ficam em `~/.config/nod`).

## AppImage

```sh
sudo apt install libfuse2t64   # no 22.04: sudo apt install libfuse2
chmod +x nod-$V-linux-x64.AppImage
./nod-$V-linux-x64.AppImage
```

O AppImage não registra o link `nod://` nem cria atalho; o `.deb` faz isso. Sem o libfuse2, rode com
`APPIMAGE_EXTRACT_AND_RUN=1 ./nod-$V-linux-x64.AppImage`.

## Primeira abertura

O app abre já ligado ao servidor do nod (`app.nodbot.ai`). Ele guarda a conexão no **chaveiro do sistema** (GNOME
Keyring no Ubuntu, KWallet no KDE). No Ubuntu com GNOME o chaveiro já vem aberto. Se a tela disser que falta o
chaveiro:

```sh
sudo apt install gnome-keyring
```

Saia, entre de novo na sessão e abra o nod. Num gerenciador de janelas que o Chromium não reconhece (i3, sway etc.),
abra com `nod --password-store=gnome-libsecret`.

Depois, entre no Claude Code ou no Codex neste computador (o nod os encontra sozinho) e use **Entrar com Google**.

## O que funciona e o que fica de fora no Linux

Funciona como no Mac: a conexão com o servidor (espaço provisório, Entrar com Google, chave manual), a janela do nod,
os bots rodando neste computador com o Claude Code ou o Codex (instalados pelo próprio app), o navegador do bot
(agent-browser), o microfone, os avisos do sistema, o link `nod://` (no `.deb`) e o "Exportar diagnóstico".

Fica de fora, por enquanto:

- **Atualização automática.** O menu nod mostra "Atualização automática só no Mac e no Windows." Para atualizar, baixe
  o `.deb` novo e rode `sudo apt install ./nod-<versão>-linux-x64.deb` (ou troque o AppImage).
- **Computador isolado (VM local)** e **o bot usar os apps deste computador (cua-driver)**: só no macOS.
- **Captura de tela pelo app, avatares na mesa e Touch ID**: só no macOS (a confirmação de pagamento do navegador do
  bot vira um diálogo do app).
- **Cookies e senhas do Chrome/Keychain do Mac** para o navegador do bot: só no macOS.
- **Assinatura**: o `.deb` e o AppImage não são assinados; confira o `SHA256-linux-x64.txt`.
- **arm64**: só x64 por enquanto.

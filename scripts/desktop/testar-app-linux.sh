#!/usr/bin/env bash
# App do Linux (definido em 2026-12-12): instala o .deb, abre o app num Xvfb e confere que ele sobe, fica vivo, mostra a
# tela de entrada e, no clique em "Entrar com Google", abre o pareamento no servidor embutido (NOD_SERVIDOR_PADRAO).
# Depois roda o AppImage do mesmo jeito. Os prints vão para a pasta do 3º argumento.
# Não escreve nada no servidor: o pareamento para no link (o login Google fica para o aceite manual).
# Uso (runner ubuntu-24.04, com sudo): scripts/desktop/testar-app-linux.sh <deb> <AppImage> <pasta-dos-prints>
# O xdg-open vira um stub que só registra o link: o teste não depende de navegador nem de login Google.
set -euo pipefail
DEB=$(realpath "$1"); APPIMAGE=$(realpath "$2"); PRINTS=$3
mkdir -p "$PRINTS"; PRINTS=$(realpath "$PRINTS")
ESPERADO=${NOD_SERVIDOR_PADRAO:-}
TMP=$(mktemp -d)
export DISPLAY=:99

sudo apt-get update -q
sudo apt-get install -y -q --no-install-recommends xvfb xdotool imagemagick gnome-keyring dbus-x11
# apt resolve as dependências do .deb (o que o Ubuntu sem nada a mais pediria).
sudo apt-get install -y -q "$DEB"
test -x /opt/nod/nod && test -L /usr/bin/nod
grep -q '^MimeType=x-scheme-handler/nod;' /usr/share/applications/nod.desktop

mkdir -p "$TMP/bin"
# O app guarda a conexão no chaveiro do sistema (safeStorage → libsecret); o runner não tem sessão gráfica, então cada
# abertura ganha uma sessão D-Bus própria com o GNOME Keyring destravado, como num Ubuntu com login. O Chromium só escolhe
# o libsecret quando reconhece o ambiente gráfico (XDG_CURRENT_DESKTOP); no Ubuntu é "ubuntu:GNOME".
cat > "$TMP/bin/com-chaveiro" <<'SH'
#!/bin/sh
export XDG_CURRENT_DESKTOP=ubuntu:GNOME
exec dbus-run-session -- sh -c 'printf nod-teste | gnome-keyring-daemon --unlock --components=secrets >/dev/null 2>&1; exec "$@"' sh "$@"
SH
chmod +x "$TMP/bin/com-chaveiro"
printf '#!/bin/sh\necho "$@" >> %s/links.log\n' "$TMP" > "$TMP/bin/xdg-open"
chmod +x "$TMP/bin/xdg-open"

abrir() { # abrir <rótulo> <comando...>
  local rotulo=$1; shift
  local home="$TMP/home-$rotulo"
  # A marca "equipe" (desktop/main.ts, caminhoEquipe) leva direto à tela de entrada: sem ela, a primeira abertura pede um
  # espaço provisório ao servidor de produção, e cada release criaria um lá.
  mkdir -p "$home/.config/nod"; : > "$home/.config/nod/equipe"; : > "$TMP/links.log"
  Xvfb :99 -screen 0 1440x900x24 > "$TMP/xvfb-$rotulo.log" 2>&1 &
  local xvfb=$!
  sleep 2
  # setsid: o app, o dbus-daemon e o keyring num grupo só, que o fim do teste derruba inteiro (kill -- -pid).
  # O runner define XDG_CONFIG_HOME (/home/runner/.config): sem trocar, o app ignorava a marca e pedia o provisório.
  HOME=$home XDG_CONFIG_HOME="$home/.config" XDG_DATA_HOME="$home/.local/share" XDG_CACHE_HOME="$home/.cache" PATH="$TMP/bin:$PATH" setsid "$TMP/bin/com-chaveiro" "$@" > "$TMP/app-$rotulo.log" 2>&1 &
  local app=$!
  local vivo=0 janela="" area=0 w
  # Espera o log "app_iniciado" e a janela de entrada (a maior janela do app; o Chromium cria outras pequenas).
  for _ in $(seq 1 60); do
    sleep 1
    if ! kill -0 "$app" 2>/dev/null; then break; fi
    if grep -q '"evento":"app_iniciado"' "$TMP/app-$rotulo.log"; then vivo=1; fi
    janela=""; area=0
    for w in $(xdotool search --class nod 2>/dev/null; xdotool search --name '^nod$' 2>/dev/null); do
      eval "$(xdotool getwindowgeometry --shell "$w" 2>/dev/null || echo WIDTH=0 HEIGHT=0)"
      if [ $((WIDTH * HEIGHT)) -gt "$area" ]; then area=$((WIDTH * HEIGHT)); janela=$w; fi
    done
    if [ "$vivo" = 1 ] && [ "$area" -gt 100000 ]; then break; fi
  done
  sleep 3
  if ! kill -0 "$app" 2>/dev/null || [ "$vivo" != 1 ] || [ "$area" -le 100000 ]; then
    echo "::error::$rotulo: o app não subiu (log=$vivo, janela=$area px)"; tail -50 "$TMP/app-$rotulo.log"; kill -- -"$app" 2>/dev/null || true; kill "$xvfb" 2>/dev/null || true; return 1
  fi
  # O botão "Entrar com Google" (desktop/setup.html) é a primeira faixa escura com 30 px ou mais de altura numa coluna
  # perto da borda direita da janela (lá não há logo, e linha de texto tem menos de 20 px). A altura muda com a fonte do
  # sistema (o título quebra ou não), então o y sai do print, não de uma constante.
  # O print é da própria janela (import -window), então a coluna e o y são relativos a ela. A janela aparece antes da
  # página pintar (no runner veio toda clara), então tenta por até 30 s até o botão aparecer.
  eval "$(xdotool getwindowgeometry --shell "$janela")"
  echo "$rotulo: janela ${WIDTH}x${HEIGHT} em ${X},${Y}"
  local LARG=0 ALT=0 coluna botao=""
  for _ in $(seq 1 30); do
    import -window "$janela" "$TMP/$rotulo-janela.png" || { sleep 1; continue; }
    read -r LARG ALT < <(identify -format '%w %h\n' "$TMP/$rotulo-janela.png") || true
    coluna=$((LARG > 70 ? LARG - 70 : LARG / 2))
    botao=$(convert "$TMP/$rotulo-janela.png" -crop "1x${ALT}+${coluna}+0" +repage -colorspace gray -depth 8 txt:- \
      | awk -F'[,:() ]+' 'NR > 1 && !achou { y = $2; v = $3 + 0; if (v < 80) { if (n == 0) ini = y; n++ } else { if (n >= 30) { print ini + int(n / 2); achou = 1 } n = 0 } }') || true
    [ -n "$botao" ] && break
    sleep 1
  done
  import -window root "$PRINTS/$rotulo-1-entrada.png"
  echo "$rotulo: print da janela ${LARG}x${ALT}; botão em y=${botao:-?}"
  if [ -z "$botao" ]; then echo "::error::$rotulo: não achei o botão Entrar no print"; kill -- -"$app" 2>/dev/null || true; kill "$xvfb" 2>/dev/null || true; return 1; fi
  xdotool mousemove $((X + WIDTH / 2)) $((Y + botao)) click 1
  for _ in $(seq 1 15); do sleep 1; [ -s "$TMP/links.log" ] && break; done
  sleep 2
  import -window root "$PRINTS/$rotulo-2-entrar.png"
  local link
  link=$(head -1 "$TMP/links.log" | sed -E 's/(desafio|estado)=[^&]*/\1=…/g')
  echo "$rotulo: link do pareamento: $link"
  kill -- -"$app" 2>/dev/null || true; sleep 2; kill -9 -- -"$app" 2>/dev/null || true; kill "$xvfb" 2>/dev/null || true; sleep 1
  if [ -n "$ESPERADO" ] && [[ "$link" != "$ESPERADO/?parear-mac=1&"* ]]; then
    echo "::error::$rotulo: o pareamento não abriu em $ESPERADO (veio: ${link:-nada})"; tail -50 "$TMP/app-$rotulo.log"; return 1
  fi
  if [ -z "$link" ]; then echo "::warning::$rotulo: sem NOD_SERVIDOR_PADRAO e sem link de pareamento"; fi
  # API só do macOS chamada sem guarda vira "Error occurred in handler" ou TypeError no log: reprova.
  if grep -E "Error occurred in handler|TypeError|Uncaught Exception" "$TMP/app-$rotulo.log"; then
    echo "::error::$rotulo: erro no processo principal (acima)"; return 1
  fi
  if grep -q '"evento":"espaco_provisorio_no_app"' "$TMP/app-$rotulo.log"; then
    echo "::error::$rotulo: o teste pediu um espaço provisório ao servidor (a marca equipe não valeu)"; return 1
  fi
}

# NOD_TESTE_ARGS só para rodar o teste num chroot como root (lá o sandbox do Chromium não existe: --no-sandbox). No
# runner fica vazio: o .deb sobe com o sandbox de verdade (perfil do AppArmor do 24.04 ou chrome-sandbox).
# shellcheck disable=SC2086
abrir deb /usr/bin/nod ${NOD_TESTE_ARGS:-}
# O runner não tem libfuse2: o AppImage roda extraído (a pessoa no Ubuntu instala libfuse2, docs/instalar-linux.md).
chmod +x "$APPIMAGE"
abrir appimage env APPIMAGE_EXTRACT_AND_RUN=1 "$APPIMAGE"

sudo apt-get remove -y -q nod
test ! -e /usr/bin/nod
echo "ok: .deb e AppImage sobem, mostram a entrada e abrem o pareamento; o .deb desinstala"

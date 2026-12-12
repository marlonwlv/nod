# ADR-207 — App desktop no Linux (Ubuntu, .deb e AppImage)

Status: aceita (2026-12-12, pedido do Marlon) · Usa a ADR-069 (servidor embutido), a ADR-152 (app do Windows), a
ADR-161 (repo público) e a ADR-190 (agent-browser no app).

## Contexto

O app desktop saía só para o Mac (processo principal `desktop/main.ts`) e para o Windows (processo próprio,
`desktop/windows/main.ts`, com o motor fora do Electron). Pediram uma versão para o Ubuntu (24.04 e 22.04).

## Decisão

1. **O Linux usa o processo principal do Mac.** As partes só do macOS já se desligam por `process.platform` (VM local,
   cua-driver, Touch ID, Keychain do Mac, Squirrel, captura de tela, avatares). O app do Linux roda os bots neste
   computador como o do Mac, com o Claude Code ou o Codex. Não há um terceiro processo principal.
2. **Config própria, `electron-builder-linux.yml`**, x64, `.deb` e AppImage, sem assinatura, com o npm das IAs e o
   agent-browser linux-x64. `npm run desktop:linux` = `desktop:build -- --linux` + electron-builder.
3. **Dependências do `.deb` com a variante t64 primeiro** (`libasound2t64 | libasound2`): no 24.04 a ordem inversa fez o
   apt satisfazer o `libasound2` virtual com o liboss4 e o app não abria. O after-install padrão do electron-builder
   cuida do chrome-sandbox e do perfil do AppArmor do 24.04; o AppRun do AppImage põe `--no-sandbox` só quando o
   sistema não deixa criar user namespaces.
4. **A conexão exige o chaveiro do sistema** (safeStorage → libsecret). Sem ele a tela diz o que instalar e o
   pareamento nem abre o navegador; não cai para texto puro.
5. **Sem atualização automática no Linux** por enquanto (o menu já diz "só no Mac e no Windows"); atualiza baixando o
   `.deb` novo.
6. **Textos:** fora do macOS, "este Mac" vira "este computador" (`desktop/textos-plataforma.ts` e a tela de conexão).
7. **Release:** job `linux` no `desktop-release.yml` (ubuntu-24.04, sem secret nem environment), que instala o `.deb`
   no runner, abre o app, confere o pareamento no servidor embutido, roda o AppImage e desinstala antes de anexar
   `.deb`, AppImage e `SHA256-linux-x64.txt` ao rascunho e à pasta da versão no bucket. Sem alias no site ainda.

## Gatilho de reversão

Se o processo do Mac passar a depender de algo do macOS sem guarda (o job `linux` cai ao abrir o app), ou se o Linux
precisar de um comportamento muito diferente (motor fora do Electron, como no Windows), separar um
`desktop/linux/main.ts`.

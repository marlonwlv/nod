/**
 * App do Linux (definido em 2026-12-12): o processo principal é o do Mac (desktop/main.ts), com os textos escritos para o
 * Mac. Fora do macOS, "este Mac" vira "este computador" e o Keychain vira o chaveiro do sistema (o safeStorage do
 * Electron usa o libsecret: GNOME Keyring ou KWallet). No Mac o texto não muda. Puro, testado sem Electron.
 */
export function textoDaPlataforma(texto: string, plataforma: string): string {
  if (plataforma === "darwin") return texto;
  return texto
    .replace(/\b(neste|deste|nesse|desse|este|esse|Este|Neste) Mac\b/g, "$1 computador")
    .replace(/\bno Mac\b/g, "no computador")
    .replace(/\(Keychain\)/g, "(chaveiro do sistema)")
    .replace(/\bKeychain\b/g, "chaveiro do sistema");
}

/**
 * Linux: o safeStorage cifra a conexão com o chaveiro do sistema (libsecret). Sem um aberto (GNOME Keyring ou KWallet;
 * medido em 2026-12-12: sem ele o backend fica `basic_text` e isEncryptionAvailable() é false), o nod não guarda a
 * conexão. Não cai para texto puro: a tela diz o que fazer.
 */
export const SEM_CHAVEIRO_NO_LINUX =
  "Este computador não tem um chaveiro do sistema aberto (GNOME Keyring ou KWallet), e o nod precisa dele para guardar a conexão. Instale o gnome-keyring (sudo apt install gnome-keyring), saia e entre de novo na sessão e abra o nod.";

/** A mensagem da tela de conexão ao abrir: só no Linux sem chaveiro; no Mac e no Windows, nada. */
export function avisoDeChaveiro(plataforma: string, cifraDisponivel: boolean): string | null {
  return plataforma === "linux" && !cifraDisponivel ? SEM_CHAVEIRO_NO_LINUX : null;
}

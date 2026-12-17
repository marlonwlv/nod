// Os sites em que o bot não entra no Chrome da pessoa sem ela liberar (ADR-208). Puro: sem `chrome.*`, para o teste
// unitário importar. A lista é o piso: o servidor do nod ainda pede aprovação para enviar, apagar e pagar (ADR-190).
//
// definido em 2026-12-14: banco, corretora, cofre de senhas, a conta do Google/Apple/Microsoft e governo. Num desses,
// com a sessão da pessoa aberta, um passo errado custa dinheiro ou a conta inteira. A pessoa libera um site por vez no
// menu da extensão ("Sites protegidos"), e só ali: a liberação nunca nasce de um pedido do bot.

/** Sufixos de host por tipo. Casa o próprio host e os subdomínios dele. */
export const SITES_PROTEGIDOS = {
  banco: [
    "itau.com.br", "bradesco.com.br", "bb.com.br", "caixa.gov.br", "santander.com.br", "nubank.com.br", "bancointer.com.br", "inter.co",
    "c6bank.com.br", "btgpactual.com", "safra.com.br", "sicredi.com.br", "sicoob.com.br", "banrisul.com.br", "original.com.br",
    "pagbank.com.br", "pagseguro.uol.com.br", "mercadopago.com.br", "picpay.com", "neon.com.br", "paypal.com", "wise.com", "revolut.com",
    // Os bancos com domínio de topo próprio: o internet banking do Bradesco é banco.bradesco e o Next é next.bradesco.
    "bradesco", "itau",
    "chase.com", "bankofamerica.com", "wellsfargo.com", "citi.com", "hsbc.com", "capitalone.com", "americanexpress.com",
  ],
  corretora: [
    "xpi.com.br", "rico.com.vc", "clear.com.br", "nuinvest.com.br", "toroinvestimentos.com.br", "avenue.us", "binance.com", "coinbase.com",
    "mercadobitcoin.com.br", "kraken.com", "schwab.com", "fidelity.com", "interactivebrokers.com", "robinhood.com",
  ],
  cofre: ["1password.com", "1password.eu", "bitwarden.com", "lastpass.com", "dashlane.com", "keepersecurity.com", "passwords.google.com", "pass.proton.me"],
  conta: ["accounts.google.com", "myaccount.google.com", "appleid.apple.com", "account.apple.com", "idmsa.apple.com", "account.microsoft.com", "login.microsoftonline.com", "login.live.com"],
  governo: ["gov.br", "jus.br", "leg.br", "mp.br", "gov", "gov.uk", "europa.eu"],
};

/** Como cada tipo aparece na frase ("é um banco"). */
export const NOME_DO_TIPO = { banco: "banco", corretora: "corretora", cofre: "cofre de senhas", conta: "página de conta", governo: "site de governo" };

/** O host de uma URL http(s), em minúsculas e sem o ponto final; null = não é uma página da web. */
export function hostDe(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.hostname.toLowerCase().replace(/\.$/, "");
  } catch { return null; }
}

const casa = (host, sufixo) => host === sufixo || host.endsWith(`.${sufixo}`);

/** O tipo do site protegido, ou null. `liberados`: os hosts que a pessoa liberou (o host e os subdomínios dele). */
export function siteProtegido(host, liberados = []) {
  if (!host) return null;
  if (liberados.some((l) => casa(host, l))) return null;
  for (const [tipo, sufixos] of Object.entries(SITES_PROTEGIDOS)) if (sufixos.some((s) => casa(host, s))) return tipo;
  return null;
}

/**
 * O que a extensão responde antes de tocar numa página: null = pode; senão, a frase que o bot lê. As páginas que não
 * são da web (chrome://, a loja de extensões, arquivos locais) nunca abrem para o bot, e não há como liberar.
 */
export function recusaDoSite(url, liberados = []) {
  if (url === "about:blank" || url === "") return null;
  const host = hostDe(url);
  if (!host) return { host: null, tipo: null, frase: "Essa página não é um site da web (página do próprio Chrome ou arquivo local). No Chrome da pessoa o bot só usa sites http(s). Nada foi executado." };
  if (host === "chromewebstore.google.com" || host === "chrome.google.com") return { host, tipo: null, frase: "A loja de extensões do Chrome não abre para o bot. Nada foi executado." };
  const tipo = siteProtegido(host, liberados);
  if (!tipo) return null;
  return { host, tipo, frase: `${host} é um site protegido (${NOME_DO_TIPO[tipo]}). No Chrome da pessoa o bot só entra nele depois de ela liberar esse site no menu da extensão do nod, em Sites protegidos. Nada foi executado: diga isso a ela numa frase e siga com o resto.` };
}

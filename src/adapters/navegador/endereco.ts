/**
 * O que o navegador do bot aceita abrir (ADR-190). Sem estado: o servidor recusa o `abrir` e o motor da máquina confere cada
 * salto do download direto (motor-agent-browser.ts) pela mesma regra.
 */

/**
 * definido em 2026-11-20: o Chrome no servidor alcança a rede de dentro (o próprio nod, o metadata da nuvem). `abrir` e
 * a aba nova recusam endereço que não seja http(s) público. Esta é só a recusa pelo texto, para o erro sair claro; quem
 * barra de verdade é a contenção de rede (contencao-rede.ts, XUM-56): o link clicado, o redirect, o fetch da página e o
 * nome que resolve para dentro passam por ela, que confere o IP resolvido.
 */
export function enderecoPermitido(url: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  // 2026-11-23 (QA-202): o ponto final do nome absoluto ("localhost.", "metadata.google.internal.") chega ao mesmo lugar.
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h === "metadata.google.internal") return false;
  if (h.includes(":")) return ipv6Publico(h);
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) return ipv4Publico(Number(v4[1]), Number(v4[2]), Number(v4[3]));
  if (/^\d+$/.test(h)) return false;
  return true;
}

/**
 * definido em 2026-12-07 (XUM-56): o IP já resolvido é da internet pública? É a regra da contenção de rede: loopback,
 * rede privada (RFC 1918, CGNAT, ULA), link-local (o metadata da nuvem, 169.254.169.254 e fd00:ec2::254), multicast,
 * faixas reservadas e de documentação, e o IPv6 que embute um IPv4 de dentro ficam de fora. Não é IP = falso.
 */
export function ipPublico(ip: string): boolean {
  let h = ip.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) return v4.slice(1).every((x) => Number(x) <= 255) && ipv4Publico(Number(v4[1]), Number(v4[2]), Number(v4[3]));
  if (!h.includes(":")) return false;
  // O resolvedor pode devolver o IPv4 mapeado com pontos (::ffff:127.0.0.1): vira os dois grupos hexadecimais.
  const cauda = h.match(/^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (cauda) {
    const n = cauda.slice(2).map(Number);
    if (n.some((x) => x > 255)) return false;
    h = `${cauda[1]}${((n[0]! << 8) | n[1]!).toString(16)}:${((n[2]! << 8) | n[3]!).toString(16)}`;
  }
  return ipv6Publico(h);
}
function ipv4Publico(a: number, b: number, c = 0): boolean {
  if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224) return false;
  // XUM-56: as reservadas que não são internet (RFC 6890): 192.0.0/24, documentação, 198.18/15 (teste de rede).
  if ((a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return false;
  return true;
}
/**
 * 2026-11-23 (QA-202): o IPv6 que embute um IPv4 (`::ffff:127.0.0.1`, `::127.0.0.1`, NAT64 `64:ff9b::`, 6to4 `2002:`)
 * chega ao IPv4 de dentro; confere o IPv4 embutido. O `URL` já normaliza para hexadecimal (`[::ffff:7f00:1]`).
 */
function ipv6Publico(h: string): boolean {
  const g = gruposIpv6(h);
  if (!g) return false;
  if (g.every((x) => x === 0)) return false; // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return false; // ::1
  if ((g[0]! & 0xfe00) === 0xfc00 || (g[0]! & 0xffc0) === 0xfe80 || (g[0]! & 0xff00) === 0xff00) return false; // fc00::/7, fe80::/10, ff00::/8
  // XUM-56: 2001:db8::/32 (documentação), 2001::/32 (Teredo, embute um IPv4 ofuscado) e 100::/64 (descarte).
  if ((g[0] === 0x2001 && (g[1] === 0x0db8 || g[1] === 0)) || (g[0] === 0x100 && g.slice(1, 4).every((x) => x === 0))) return false;
  const v4De = (alto: number, baixo: number) => ipv4Publico(alto >> 8, alto & 0xff, baixo >> 8);
  const zeros5 = g.slice(0, 5).every((x) => x === 0);
  if (zeros5 && (g[5] === 0xffff || g[5] === 0)) return v4De(g[6]!, g[7]!); // ::ffff:a.b.c.d e ::a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return v4De(g[6]!, g[7]!); // 64:ff9b::/96
  if (g[0] === 0x2002) return v4De(g[1]!, g[2]!); // 2002:a.b.c.d::/48
  return true;
}
function gruposIpv6(h: string): number[] | null {
  const partes = h.split("::");
  if (partes.length > 2) return null;
  const ler = (s: string) => (s ? s.split(":").map((x) => (/^[0-9a-f]{1,4}$/.test(x) ? parseInt(x, 16) : NaN)) : []);
  const ini = ler(partes[0]!), fim = partes.length === 2 ? ler(partes[1]!) : [];
  if ([...ini, ...fim].some((x) => Number.isNaN(x))) return null;
  const g = partes.length === 2 ? [...ini, ...Array(8 - ini.length - fim.length).fill(0), ...fim] : ini;
  return g.length === 8 ? g : null;
}

/**
 * definido em 2026-11-25 (QA do navegador no Windows): o endereço que nem é URL ("htps//g1 globo com", "g1 com"). Ele
 * ganha uma recusa própria; o localhost e a rede interna seguem com a de `enderecoPermitido`.
 */
export function enderecoMalformado(url: string): boolean {
  const t = url.trim();
  if (/\s/.test(t)) return true;
  let u: URL;
  try { u = new URL(t); } catch { return true; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return !/^(file|javascript|data|about|chrome|blob):/i.test(t);
  return !u.hostname || (!u.hostname.includes(".") && u.hostname !== "localhost" && !u.hostname.startsWith("["));
}

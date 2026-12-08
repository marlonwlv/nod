import { lookup as resolverDoSistema } from "node:dns";
import { readFile, writeFile } from "node:fs/promises";
import { Agent, createServer, request as pedirHttp, type IncomingMessage, type ServerResponse } from "node:http";
import { request as pedirHttps } from "node:https";
import { connect, isIP, type LookupFunction, type Socket } from "node:net";
import { networkInterfaces } from "node:os";
import { Readable, type Duplex } from "node:stream";
import { ipPublico } from "./endereco.ts";

/**
 * A contenção de rede do navegador do bot (XUM-56, benchmark XUM-51). Até aqui só o `abrir` era conferido, pelo texto
 * do endereço (endereco.ts): o link clicado, o redirect, o `fetch` da página e o nome que resolve para dentro
 * (`127.0.0.1.nip.io`, DNS rebinding) chegavam ao metadata da nuvem, ao próprio nod e à rede privada.
 *
 * Agora o Chrome do bot só sai por este proxy, em 127.0.0.1 do próprio motor (`--proxy-server`, com `<-loopback>`
 * para o loopback também passar por ele). O proxy resolve o nome ele mesmo, joga fora os IPs de dentro (`ipPublico` e
 * os endereços das interfaces desta máquina) e conecta NO IP que conferiu: a resolução que valida é a mesma que
 * conecta, então não há janela para o rebinding. Cada salto de redirect é uma requisição nova e passa pela mesma regra.
 * O WebRTC não sai por UDP fora do proxy. Falha fechada: sem a contenção de pé o motor não sobe o Chrome.
 */

/** O código do erro de quem tentou sair para dentro. */
export const ENDERECO_BLOQUEADO = "NOD_ENDERECO_BLOQUEADO";

export type Resolvedor = (host: string) => Promise<readonly { address: string; family: number }[]>;

export type OpcoesContencao = {
  /** Resolve o nome (padrão: o resolvedor do sistema, todos os endereços). O teste troca. */
  resolver?: Resolvedor;
  /** O IP pode receber conexão? Padrão: `ipPublico` e fora das interfaces desta máquina. O teste troca. */
  permitir?: (ip: string) => boolean;
  /** Onde guardar a porta, para o Chrome que já está de pé seguir achando o proxy depois de o processo reiniciar. */
  arquivoPorta?: string;
  /** Avisado a cada conexão recusada (só o host e a porta; nunca o caminho nem a consulta). */
  aoBloquear?: (alvo: { host: string; porta: number }) => void;
};

export type ContencaoRede = {
  readonly porta: number;
  /** Os argumentos do Chrome que o prendem a esta contenção. */
  readonly argsChrome: readonly string[];
  /** Quantas conexões foram recusadas (para o teste e a telemetria). */
  readonly bloqueios: number;
  fechar(): Promise<void>;
};

/** O que o Chrome do bot recebe: tudo pelo proxy, inclusive o loopback, e o WebRTC sem UDP por fora dele. */
export function argsChromeContido(porta: number): string[] {
  return [`--proxy-server=http://127.0.0.1:${porta}`, "--proxy-bypass-list=<-loopback>", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"];
}

function falhaBloqueio(host: string): NodeJS.ErrnoException {
  const e: NodeJS.ErrnoException = new Error(`o endereço ${host} é da rede de dentro`);
  e.code = ENDERECO_BLOQUEADO;
  return e;
}

export const ehBloqueio = (e: unknown): boolean => (e as NodeJS.ErrnoException | null)?.code === ENDERECO_BLOQUEADO;

const resolvedorPadrao: Resolvedor = (host) => new Promise((ok, falha) => resolverDoSistema(host, { all: true, verbatim: true }, (e, l) => (e ? falha(e) : ok(l))));

/** Os IPs das interfaces desta máquina (o IP interno da VM, o da ponte do Docker): conectar neles é conectar em casa. */
function ipsDestaMaquina(): Set<string> {
  const ips = new Set<string>();
  for (const lista of Object.values(networkInterfaces())) for (const i of lista ?? []) ips.add(i.address.toLowerCase());
  return ips;
}

/**
 * definido em 2026-12-07 (revisão do XUM-56): o IPv4 mapeado (`::ffff:a.b.c.d`, `::ffff:hhhh:hhhh`) conecta no próprio
 * IPv4 no socket de pilha dupla; a lista das interfaces só tem a forma com pontos, então confere as duas.
 */
function ipv4DoMapeado(ip: string): string | null {
  const pontos = ip.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (pontos) return pontos[1]!;
  const hexa = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (!hexa) return null;
  const a = parseInt(hexa[1]!, 16), b = parseInt(hexa[2]!, 16);
  return `${a >> 8}.${a & 0xff}.${b >> 8}.${b & 0xff}`;
}

export function permitirPadrao(ip: string, daMaquina: ReadonlySet<string> = ipsDestaMaquina()): boolean {
  const limpo = ip.toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const v4 = ipv4DoMapeado(limpo);
  return ipPublico(limpo) && !daMaquina.has(limpo) && !(v4 && daMaquina.has(v4));
}

/**
 * O `lookup` que o `net.connect` e o `http.request` usam: resolve, joga fora o que é de dentro e devolve só o que
 * sobrou. A conexão vai para o endereço devolvido aqui, então o que foi conferido é o que conecta.
 */
export function lookupContido(o: Pick<OpcoesContencao, "resolver" | "permitir"> = {}): LookupFunction {
  const resolver = o.resolver ?? resolvedorPadrao;
  const permitir = o.permitir ?? ((ip: string) => permitirPadrao(ip));
  return ((host: string, opcoes: { all?: boolean; family?: number | string }, cb: (e: NodeJS.ErrnoException | null, a: unknown, f?: number) => void) => {
    resolver(host).then((todos) => {
      const familia = opcoes?.family === 4 || opcoes?.family === "IPv4" ? 4 : opcoes?.family === 6 || opcoes?.family === "IPv6" ? 6 : 0;
      const bons = todos.filter((a) => (!familia || a.family === familia) && permitir(a.address));
      if (bons.length === 0) return cb(todos.length ? falhaBloqueio(host) : Object.assign(new Error(`${host} não resolve`), { code: "ENOTFOUND" }), opcoes?.all ? [] : "", 0);
      if (opcoes?.all) cb(null, bons.map((a) => ({ address: a.address, family: a.family })));
      else cb(null, bons[0]!.address, bons[0]!.family);
    }, (e: NodeJS.ErrnoException) => cb(e, opcoes?.all ? [] : "", 0));
  }) as unknown as LookupFunction;
}

type Alvo = { host: string; porta: number };

/**
 * `host:porta` do CONNECT (o IPv6 vem entre colchetes; a porta é obrigatória, RFC 9110 9.3.6). definido em 2026-12-07
 * (revisão do XUM-56): a porta sai do texto, não do `URL` — o `URL` de `http://h:80` apaga a porta padrão, e o
 * `ws://` na 80 virava túnel para a 443. O `URL` só normaliza o host (`0x7f.1` e `2130706433` viram `127.0.0.1`).
 */
function alvoDoConnect(url: string | undefined): Alvo | null {
  const m = url?.match(/^(\[[0-9a-fA-F:.]+\]|[^\s:/?#@[\]\\]+):(\d{1,5})$/);
  if (!m) return null;
  const porta = Number(m[2]);
  if (porta < 1 || porta > 65535) return null;
  try {
    const host = new URL(`http://${m[1]}/`).hostname.replace(/^\[|\]$/g, "");
    return host ? { host, porta } : null;
  } catch { return null; }
}

/** Os cabeçalhos de salto (do proxy e da conexão) não seguem para o site. */
const DE_SALTO = new Set(["proxy-connection", "proxy-authorization", "proxy-authenticate", "connection", "keep-alive", "te", "trailer", "transfer-encoding", "upgrade"]);
function semSalto(brutos: readonly string[], manterUpgrade = false): string[] {
  const saida: string[] = [];
  for (let i = 0; i + 1 < brutos.length; i += 2) {
    const n = brutos[i]!.toLowerCase();
    if (DE_SALTO.has(n) && !(manterUpgrade && (n === "upgrade" || n === "connection"))) continue;
    saida.push(brutos[i]!, brutos[i + 1]!);
  }
  return saida;
}

const PAGINA_BLOQUEADA = '<!doctype html><meta charset="utf-8"><title>Endereço bloqueado</title><body style="font:16px system-ui;padding:40px"><h1>Endereço bloqueado pelo nod</h1><p>O navegador do bot não acessa a rede interna (localhost, rede privada ou metadata da nuvem).</p>';
// medido em 2026-12-07: o servidor no Chrome que não responde segura a aba; 30 s cobrem o site lento sem segurar a fila.
const PRAZO_CONEXAO_MS = 30_000;

export async function criarContencaoRede(o: OpcoesContencao = {}): Promise<ContencaoRede> {
  const lookup = lookupContido(o);
  const permitir = o.permitir ?? ((ip: string) => permitirPadrao(ip));
  const agente = new Agent({ keepAlive: true, maxSockets: 64, lookup } as ConstructorParameters<typeof Agent>[0]);
  let bloqueios = 0;
  const bloqueou = (alvo: Alvo) => { bloqueios++; o.aoBloquear?.(alvo); };
  /** O IP literal não passa pelo `lookup` do Node: confere aqui. */
  const literalBarrado = (host: string) => isIP(host) !== 0 && !permitir(host);
  /**
   * definido em 2026-12-07 (revisão do XUM-56): o socket do CONNECT e do upgrade sai do servidor HTTP sem ouvinte de
   * `error`; o cliente que reseta depois da recusa derrubava o processo inteiro (ECONNRESET sem ouvinte). Todo socket
   * entregue ganha um ouvinte, e a recusa fecha de vez depois de escrita (sem esperar o FIN do cliente).
   */
  const recusarSocket = (s: Duplex, status: 403 | 400 | 502) => {
    const texto = status === 403 ? "Forbidden" : status === 400 ? "Bad Request" : "Bad Gateway";
    s.on("error", nada);
    if (!s.destroyed) s.end(`HTTP/1.1 ${status} ${texto}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`, () => s.destroy());
  };

  /** Liga o cliente a um socket novo no destino conferido; `inicio` é o que vai antes do túnel (o upgrade de ws://). */
  function ligar(cliente: Duplex, alvo: Alvo, aoConectar: (destino: Socket) => void) {
    if (literalBarrado(alvo.host)) { bloqueou(alvo); return recusarSocket(cliente, 403); }
    let conectado = false;
    const destino = connect({ host: alvo.host, port: alvo.porta, lookup });
    destino.setTimeout(PRAZO_CONEXAO_MS, () => { if (!conectado) destino.destroy(new Error("tempo esgotado")); });
    destino.once("connect", () => { conectado = true; destino.setTimeout(0); aoConectar(destino); destino.pipe(cliente); cliente.pipe(destino); });
    destino.on("error", (e) => {
      if (ehBloqueio(e)) bloqueou(alvo);
      if (!conectado) recusarSocket(cliente, ehBloqueio(e) ? 403 : 502); else cliente.destroy();
    });
    destino.once("close", () => { if (conectado) cliente.destroy(); });
    cliente.on("error", () => destino.destroy());
    cliente.once("close", () => destino.destroy());
  }

  const servidor = createServer();
  // medido em 2026-12-07 (Chrome real): o túnel do CONNECT sai do controle do servidor HTTP, então o
  // `closeAllConnections` não o fecha e o `close` esperava para sempre. Cada socket fica anotado até fechar.
  const sockets = new Set<Duplex>();
  servidor.on("connection", (s: Socket) => { sockets.add(s); s.once("close", () => sockets.delete(s)); });
  // O HTTPS e o WebSocket: túnel CONNECT para host:porta (o TLS fica de ponta a ponta; o proxy não vê o conteúdo).
  servidor.on("connect", (req: IncomingMessage, cliente: Duplex, cabeca: Buffer) => {
    cliente.on("error", nada);
    const alvo = alvoDoConnect(req.url);
    if (!alvo) return recusarSocket(cliente, 400);
    ligar(cliente, alvo, (destino) => {
      cliente.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (cabeca.length) destino.write(cabeca);
    });
  });
  // O ws:// em forma absoluta (o Chrome costuma usar o CONNECT, mas a forma absoluta também é HTTP válido).
  servidor.on("upgrade", (req: IncomingMessage, cliente: Duplex, cabeca: Buffer) => {
    cliente.on("error", nada);
    const u = urlAbsoluta(req.url);
    if (!u) return recusarSocket(cliente, 400);
    const alvo = { host: u.hostname.replace(/^\[|\]$/g, ""), porta: Number(u.port || 80) };
    ligar(cliente, alvo, (destino) => {
      const cab = semSalto(req.rawHeaders, true);
      let linha = `${req.method} ${u.pathname}${u.search} HTTP/1.1\r\n`;
      for (let i = 0; i < cab.length; i += 2) linha += `${cab[i]}: ${cab[i + 1]}\r\n`;
      destino.write(`${linha}\r\n`);
      if (cabeca.length) destino.write(cabeca);
    });
  });
  // O http:// em forma absoluta: encaminha para o IP conferido, sem seguir redirect (o Chrome pede o próximo salto).
  servidor.on("request", (req: IncomingMessage, res: ServerResponse) => {
    const u = urlAbsoluta(req.url);
    if (!u) { res.writeHead(400).end(); return; }
    const alvo = { host: u.hostname.replace(/^\[|\]$/g, ""), porta: Number(u.port || 80) };
    const negar = () => { bloqueou(alvo); if (!res.headersSent) res.writeHead(403, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(PAGINA_BLOQUEADA); else res.destroy(); };
    if (literalBarrado(alvo.host)) return negar();
    const saida = pedirHttp({ host: alvo.host, port: alvo.porta, method: req.method, path: `${u.pathname}${u.search}`, headers: semSalto(req.rawHeaders), setHost: false, agent: agente, lookup });
    saida.setTimeout(PRAZO_CONEXAO_MS, () => saida.destroy(new Error("tempo esgotado")));
    // definido em 2026-12-07 (revisão do XUM-56): o `writeHead` lança com o que o parser aceita e ele não (status 099,
    // byte de controle no texto do status); sem o try, qualquer site derrubava o processo. Vira 502.
    saida.on("response", (r) => {
      r.on("error", () => res.destroy());
      // O texto do status só segue se for texto de cabeçalho válido; o `writeHead` grava o texto antes de conferir, e o
      // 502 do catch lançava de novo com ele (medido no teste).
      const texto = r.statusMessage && /^[\t\x20-\x7e\x80-\xff]*$/.test(r.statusMessage) ? r.statusMessage : undefined;
      try {
        res.writeHead(r.statusCode ?? 502, texto, semSalto(r.rawHeaders));
      } catch {
        r.destroy();
        res.statusMessage = "Bad Gateway";
        try { if (!res.headersSent) res.writeHead(502).end(); else res.destroy(); } catch { res.destroy(); }
        return;
      }
      r.pipe(res);
    });
    // O 101 a um pedido que não pediu upgrade: sem ouvinte o pedido ficava pendurado.
    saida.on("upgrade", (_r, s) => { s.destroy(); if (!res.headersSent) res.writeHead(502).end(); else res.destroy(); });
    saida.on("error", (e) => {
      if (ehBloqueio(e)) return negar();
      if (!res.headersSent) res.writeHead(502).end(); else res.destroy();
    });
    req.pipe(saida);
    res.on("close", () => saida.destroy());
  });
  servidor.on("clientError", (_e, s) => recusarSocket(s, 400));

  const preferida = o.arquivoPorta ? Number((await readFile(o.arquivoPorta, "utf8").catch(() => "")).trim()) : 0;
  const escutar = (porta: number) => new Promise<number>((ok, falha) => {
    const erro = (e: Error) => falha(e);
    servidor.once("error", erro);
    servidor.listen(porta, "127.0.0.1", () => { servidor.off("error", erro); ok((servidor.address() as { port: number }).port); });
  });
  const porta = Number.isInteger(preferida) && preferida > 1024 && preferida < 65536 ? await escutar(preferida).catch(() => escutar(0)) : await escutar(0);
  servidor.unref();
  // Depois de escutar, o erro do servidor (EMFILE no accept) não derruba o processo: o Chrome só fica sem rede.
  servidor.on("error", nada);
  if (o.arquivoPorta && porta !== preferida) await writeFile(o.arquivoPorta, String(porta), { mode: 0o600 }).catch(() => undefined);

  return {
    porta,
    argsChrome: argsChromeContido(porta),
    get bloqueios() { return bloqueios; },
    fechar: () => new Promise<void>((ok) => { agente.destroy(); servidor.close(() => ok()); for (const s of sockets) s.destroy(); }),
  };
}

function nada(): void { /* o erro do socket já virou recusa ou fechamento */ }

function urlAbsoluta(url: string | undefined): URL | null {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  try { const u = new URL(url); return u.protocol === "http:" && u.hostname ? u : null; } catch { return null; }
}

/**
 * O `fetch` do download direto (motor-agent-browser.ts) pela mesma regra: resolve, confere e conecta no IP conferido.
 * Sem seguir redirect (quem chama confere cada salto). Só o que o download usa: método, cabeçalhos e o sinal.
 */
export function buscarContido(o: Pick<OpcoesContencao, "resolver" | "permitir"> = {}): typeof fetch {
  const lookup = lookupContido(o);
  const permitir = o.permitir ?? ((ip: string) => permitirPadrao(ip));
  return (async (entrada: string | URL | Request, init?: RequestInit) => {
    const u = new URL(typeof entrada === "string" || entrada instanceof URL ? entrada : entrada.url);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new TypeError("só http(s)");
    const host = u.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host) !== 0 && !permitir(host)) throw falhaBloqueio(host);
    const cabecalhos: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => { cabecalhos[k] = v; });
    const pedir = u.protocol === "https:" ? pedirHttps : pedirHttp;
    return await new Promise<Response>((ok, falha) => {
      const req = pedir({ protocol: u.protocol, host, servername: isIP(host) ? undefined : host, port: u.port || undefined, path: `${u.pathname}${u.search}`, method: init?.method ?? "GET", headers: { host: u.host, ...cabecalhos }, lookup, signal: init?.signal ?? undefined }, (r) => {
        // definido em 2026-12-07 (revisão do XUM-56): o `Response` lança fora de 200–599 e com cabeçalho que o fetch não
        // aceita; o throw dentro do evento derrubava o processo e a promessa nunca voltava. Vira falha do download.
        try {
          const status = r.statusCode ?? 502;
          const headers = new Headers();
          for (let i = 0; i + 1 < r.rawHeaders.length; i += 2) headers.append(r.rawHeaders[i]!, r.rawHeaders[i + 1]!);
          const semCorpo = status === 204 || status === 205 || status === 304 || init?.method === "HEAD";
          const resposta = new Response(semCorpo ? null : (Readable.toWeb(r) as ReadableStream<Uint8Array>), { status, statusText: r.statusMessage ?? "", headers });
          if (semCorpo) r.resume();
          ok(resposta);
        } catch (e) {
          r.destroy();
          falha(new TypeError(`resposta inválida do site: ${(e as Error).message}`));
        }
      });
      req.on("error", falha);
      req.end();
    });
  }) as typeof fetch;
}

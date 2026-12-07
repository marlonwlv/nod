import { createServer, request, type Server } from "node:http";
import { connect, createServer as criarServidorTcp, type Server as ServidorTcp } from "node:net";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { argsChromeContido, buscarContido, criarContencaoRede, ehBloqueio, permitirPadrao, type ContencaoRede, type Resolvedor } from "../../../src/adapters/navegador/contencao-rede.ts";
import { enderecoPermitido, ipPublico } from "../../../src/adapters/navegador/endereco.ts";

/**
 * XUM-56: a contenção de rede do navegador. No teste, 127.0.0.2 faz o papel da "internet" (o `permitir` injetado só
 * aceita ele) e 127.0.0.1 o da rede de dentro (o metadata, o próprio nod). O resolvedor falso aponta os nomes.
 */
describe("ipPublico (a regra do IP já resolvido)", () => {
  it.each([
    "127.0.0.1", "10.0.0.5", "172.16.3.4", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255",
    "192.0.0.8", "192.0.2.10", "198.18.0.1", "198.51.100.7", "203.0.113.9",
    "::1", "::", "fc00::1", "fd00:ec2::254", "fe80::1%eth0", "ff02::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:169.254.169.254",
    "64:ff9b::a9fe:a9fe", "2002:7f00:1::1", "2001:db8::1", "2001:0:4136:e378::1", "100::1",
    "nao-e-ip", "999.1.1.1", "",
  ])("%s é de dentro", (ip) => expect(ipPublico(ip)).toBe(false));
  it.each(["8.8.8.8", "1.1.1.1", "34.39.164.139", "2606:4700:4700::1111", "::ffff:8.8.8.8", "[2001:4860:4860::8888]"])("%s é da internet", (ip) => expect(ipPublico(ip)).toBe(true));

  it("o abrir também recusa as faixas reservadas novas pelo texto", () => {
    expect(enderecoPermitido("http://198.18.0.1/")).toBe(false);
    expect(enderecoPermitido("http://[2001:db8::1]/")).toBe(false);
    expect(enderecoPermitido("https://example.com/")).toBe(true);
  });

  it("o padrão também barra os IPs das interfaces desta máquina", () => {
    expect(permitirPadrao("127.0.0.1")).toBe(false);
    expect(permitirPadrao("8.8.8.8")).toBe(true);
  });

  it("o IP público da máquina também é barrado na forma IPv4 mapeada (revisão do XUM-56)", () => {
    const daMaquina = new Set(["34.39.164.139"]);
    expect(permitirPadrao("34.39.164.139", daMaquina)).toBe(false);
    expect(permitirPadrao("::ffff:34.39.164.139", daMaquina)).toBe(false);
    expect(permitirPadrao("::ffff:2227:a48b", daMaquina)).toBe(false);
    expect(permitirPadrao("::ffff:8.8.8.8", daMaquina)).toBe(true);
  });

  it("o Chrome sai só pelo proxy, inclusive o loopback, e o WebRTC não usa UDP por fora", () => {
    expect(argsChromeContido(4100)).toEqual(["--proxy-server=http://127.0.0.1:4100", "--proxy-bypass-list=<-loopback>", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"]);
  });
});

describe("o proxy da contenção", () => {
  let interno: Server, publico: Server;
  let pInterno = 0, pPublico = 0;
  const hitsInterno: string[] = [];
  const nomes = new Map<string, string[]>();
  let chamadas = 0;
  const resolver: Resolvedor = async (host) => {
    chamadas++;
    const lista = nomes.get(host);
    if (!lista) throw Object.assign(new Error("não resolve"), { code: "ENOTFOUND" });
    const ip = lista.length > 1 ? lista.shift()! : lista[0]!;
    return ip.split(",").map((a) => ({ address: a, family: 4 }));
  };
  const permitir = (ip: string) => ip === "127.0.0.2";
  let c: ContencaoRede;
  const bloqueados: { host: string; porta: number }[] = [];

  const ouvir = (s: Server, host: string) => new Promise<number>((ok) => s.listen(0, host, () => ok((s.address() as { port: number }).port)));
  beforeAll(async () => {
    interno = createServer((req, res) => { hitsInterno.push(req.url ?? ""); res.end("SEGREDO-DO-METADATA"); });
    publico = createServer((req, res) => {
      if (req.url === "/redirect") { res.writeHead(302, { location: `http://interno.teste:${pInterno}/computeMetadata` }).end(); return; }
      res.writeHead(200, { "content-type": "text/plain", "x-caminho": req.url ?? "" }).end(`ola ${req.headers.host}`);
    });
    pInterno = await ouvir(interno, "127.0.0.1");
    pPublico = await ouvir(publico, "127.0.0.2");
    c = await criarContencaoRede({ resolver, permitir, aoBloquear: (a) => bloqueados.push(a) });
  });
  afterAll(async () => { await c.fechar(); interno.close(); publico.close(); });
  afterEach(() => { nomes.clear(); hitsInterno.length = 0; });

  /** Um GET em forma absoluta pelo proxy, como o Chrome faz com http://. */
  const pelaContencao = (url: string) => new Promise<{ status: number; corpo: string; headers: Record<string, unknown> }>((ok, falha) => {
    const req = request({ host: "127.0.0.1", port: c.porta, method: "GET", path: url, headers: { host: new URL(url).host, "proxy-connection": "keep-alive" }, agent: false }, (r) => {
      let corpo = "";
      r.setEncoding("utf8").on("data", (d: string) => { corpo += d; }).on("end", () => ok({ status: r.statusCode ?? 0, corpo, headers: r.headers }));
    });
    req.on("error", falha);
    req.end();
  });
  /** Um CONNECT, como o Chrome faz com https:// e wss://; devolve a primeira linha da resposta. */
  const tunel = (alvo: string, depois?: string) => new Promise<string>((ok, falha) => {
    const s = connect(c.porta, "127.0.0.1", () => s.write(`CONNECT ${alvo} HTTP/1.1\r\nHost: ${alvo}\r\n\r\n`));
    let lido = "";
    s.setEncoding("utf8").on("data", (d: string) => {
      lido += d;
      if (lido.startsWith("HTTP/1.1 200") && depois && !lido.includes("ola")) { s.write(depois); return; }
      if (!depois || lido.includes("ola") || !lido.startsWith("HTTP/1.1 200")) { s.destroy(); ok(lido); }
    });
    s.on("error", falha);
  });

  it("o nome que resolve para a internet passa, com a consulta e o Host originais", async () => {
    nomes.set("publico.teste", ["127.0.0.2"]);
    const r = await pelaContencao(`http://publico.teste:${pPublico}/caminho?q=1`);
    expect(r).toMatchObject({ status: 200, corpo: `ola publico.teste:${pPublico}` });
    expect(r.headers["x-caminho"]).toBe("/caminho?q=1");
  });

  it("o nome que resolve para dentro (127.0.0.1.nip.io, metadata.google.internal) é recusado e nada chega lá", async () => {
    nomes.set("interno.teste", ["127.0.0.1"]);
    const antes = c.bloqueios;
    const r = await pelaContencao(`http://interno.teste:${pInterno}/computeMetadata/v1/`);
    expect(r.status).toBe(403);
    expect(r.corpo).toContain("Endereço bloqueado pelo nod");
    expect(r.corpo).not.toContain("SEGREDO");
    expect(hitsInterno).toEqual([]);
    expect(c.bloqueios).toBe(antes + 1);
    expect(bloqueados.at(-1)).toEqual({ host: "interno.teste", porta: pInterno });
  });

  it("o IP literal de dentro é recusado sem resolver nada", async () => {
    const antes = chamadas;
    expect((await pelaContencao(`http://127.0.0.1:${pInterno}/`)).status).toBe(403);
    expect((await pelaContencao("http://169.254.169.254/computeMetadata/v1/")).status).toBe(403);
    expect(chamadas).toBe(antes);
    expect(hitsInterno).toEqual([]);
  });

  it("redirect para dentro: o 302 volta ao Chrome e o salto seguinte é recusado", async () => {
    nomes.set("publico.teste", ["127.0.0.2"]);
    nomes.set("interno.teste", ["127.0.0.1"]);
    const r = await pelaContencao(`http://publico.teste:${pPublico}/redirect`);
    expect(r.status).toBe(302);
    expect((await pelaContencao(String(r.headers.location))).status).toBe(403);
    expect(hitsInterno).toEqual([]);
  });

  it("DNS rebinding: cada conexão resolve de novo e conecta no IP que conferiu", async () => {
    // 1ª resolução: internet; 2ª: o mesmo nome agora aponta para dentro (TTL 0).
    nomes.set("rebind.teste", ["127.0.0.2", "127.0.0.1"]);
    expect((await pelaContencao(`http://rebind.teste:${pPublico}/`)).status).toBe(200);
    expect((await pelaContencao(`http://rebind.teste:${pInterno}/`)).status).toBe(403);
    expect(hitsInterno).toEqual([]);
  });

  it("o nome com um IP de dentro e um de fora só conecta no de fora", async () => {
    nomes.set("misto.teste", ["127.0.0.1,127.0.0.2"]);
    expect((await pelaContencao(`http://misto.teste:${pPublico}/`)).status).toBe(200);
    expect(hitsInterno).toEqual([]);
  });

  it("CONNECT (https/wss): túnel para fora abre; para dentro, pelo nome ou literal, é 403", async () => {
    nomes.set("publico.teste", ["127.0.0.2"]);
    nomes.set("interno.teste", ["127.0.0.1"]);
    const ok = await tunel(`publico.teste:${pPublico}`, `GET / HTTP/1.1\r\nHost: publico.teste\r\nConnection: close\r\n\r\n`);
    expect(ok).toMatch(/^HTTP\/1\.1 200 Connection Established/);
    expect(ok).toContain("ola publico.teste");
    expect(await tunel(`interno.teste:${pInterno}`)).toMatch(/^HTTP\/1\.1 403/);
    expect(await tunel(`127.0.0.1:${pInterno}`)).toMatch(/^HTTP\/1\.1 403/);
    expect(await tunel("[::1]:443")).toMatch(/^HTTP\/1\.1 403/);
    expect(await tunel("[::ffff:169.254.169.254]:80")).toMatch(/^HTTP\/1\.1 403/);
    expect(hitsInterno).toEqual([]);
  });

  it("pedido que não é de proxy (caminho relativo) e CONNECT malformado são 400", async () => {
    const r = await new Promise<number>((ok) => request({ host: "127.0.0.1", port: c.porta, path: "/", agent: false }, (x) => { x.resume(); ok(x.statusCode ?? 0); }).end());
    expect(r).toBe(400);
    expect(await tunel("sem-porta-e-com/caminho")).toMatch(/^HTTP\/1\.1 400/);
  });

  it("buscarContido (o download direto) segue a mesma regra", async () => {
    nomes.set("publico.teste", ["127.0.0.2"]);
    nomes.set("interno.teste", ["127.0.0.1"]);
    const buscar = buscarContido({ resolver, permitir });
    const r = await buscar(`http://publico.teste:${pPublico}/x`, { redirect: "manual" });
    expect(await r.text()).toBe(`ola publico.teste:${pPublico}`);
    await expect(buscar(`http://interno.teste:${pInterno}/`)).rejects.toSatisfy(ehBloqueio);
    await expect(buscar(`http://127.0.0.1:${pInterno}/`)).rejects.toSatisfy(ehBloqueio);
    const red = await buscar(`http://publico.teste:${pPublico}/redirect`, { redirect: "manual" });
    expect(red.status).toBe(302);
    expect(hitsInterno).toEqual([]);
  });
});

// Revisão do XUM-56 (2026-12-07): o que derrubava o processo ou pendurava o pedido.
describe("a contenção não cai com cliente ou site que se comporta mal", () => {
  let c: ContencaoRede;
  let site: ServidorTcp;
  let pSite = 0;
  let resposta = "";
  const bloqueados: { host: string; porta: number }[] = [];
  beforeAll(async () => {
    site = criarServidorTcp((s) => s.once("data", () => s.end(resposta)));
    pSite = await new Promise<number>((ok) => site.listen(0, "127.0.0.2", () => ok((site.address() as { port: number }).port)));
    c = await criarContencaoRede({ resolver: async () => [{ address: "127.0.0.2", family: 4 }], permitir: (ip) => ip === "127.0.0.2", aoBloquear: (a) => bloqueados.push(a) });
  });
  afterAll(async () => { await c.fechar(); site.close(); });

  const statusPelaContencao = (url: string) => new Promise<number | string>((ok) => {
    const q = request({ host: "127.0.0.1", port: c.porta, path: url, agent: false }, (x) => { x.resume(); ok(x.statusCode ?? 0); });
    q.on("error", (e: NodeJS.ErrnoException) => ok(`erro ${e.code}`));
    q.setTimeout(2_000, () => { q.destroy(); ok("pendurado"); });
    q.end();
  });
  const primeiraLinha = (pedido: string) => new Promise<string>((ok) => {
    const s = connect(c.porta, "127.0.0.1", () => s.write(pedido));
    let l = "";
    s.on("data", (d) => { l += String(d); });
    s.on("close", () => ok(l.split("\r\n")[0]!));
    s.on("error", () => ok(l.split("\r\n")[0]!));
    setTimeout(() => s.destroy(), 1_000);
  });

  it("o cliente que reseta logo depois do CONNECT recusado não derruba o processo", async () => {
    const erros: unknown[] = [];
    const ouvinte = (e: unknown) => erros.push(e);
    process.on("uncaughtException", ouvinte);
    try {
      for (const alvo of ["127.0.0.1:22", "lixo/caminho"]) {
        await new Promise<void>((ok) => {
          const s = connect(c.porta, "127.0.0.1", () => { s.write(`CONNECT ${alvo} HTTP/1.1\r\nHost: x\r\n\r\n`); s.resetAndDestroy(); ok(); });
          s.on("error", () => undefined);
        });
      }
      await new Promise((ok) => setTimeout(ok, 200));
    } finally {
      process.off("uncaughtException", ouvinte);
    }
    expect(erros).toEqual([]);
    resposta = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok";
    expect(await statusPelaContencao(`http://site.teste:${pSite}/`)).toBe(200);
  });

  it("CONNECT na porta 80 vai para a 80 (o ws://), e a porta é obrigatória e só número", async () => {
    expect(await primeiraLinha("CONNECT 127.0.0.1:80 HTTP/1.1\r\nHost: x\r\n\r\n")).toMatch(/^HTTP\/1\.1 403/);
    expect(bloqueados.at(-1)).toEqual({ host: "127.0.0.1", porta: 80 });
    for (const alvo of ["site.teste", `site.teste:${pSite}?a`, "site.teste:0", "site.teste:65536", "u@site.teste:443"]) {
      expect(await primeiraLinha(`CONNECT ${alvo} HTTP/1.1\r\nHost: x\r\n\r\n`)).toMatch(/^HTTP\/1\.1 400/);
    }
    expect(await primeiraLinha("CONNECT 0x7f.1:22 HTTP/1.1\r\nHost: x\r\n\r\n")).toMatch(/^HTTP\/1\.1 403/);
  });

  it.each([
    ["status 099", "HTTP/1.1 099 X\r\nContent-Length: 0\r\n\r\n", 502],
    // O texto inválido do status cai; o status segue (antes: o 502 do catch lançava de novo e pendurava).
    ["byte de controle no texto do status", "HTTP/1.1 200 \x01ruim\r\nContent-Length: 0\r\n\r\n", 200],
    ["101 sem ter pedido upgrade", "HTTP/1.1 101 Switching\r\nUpgrade: x\r\nConnection: upgrade\r\n\r\n", 502],
  ])("o site que responde com %s sai com um status, sem derrubar nem pendurar", async (_n, r, esperado) => {
    const erros: unknown[] = [];
    const ouvinte = (e: unknown) => erros.push(e);
    process.on("uncaughtException", ouvinte);
    try {
      resposta = r;
      expect(await statusPelaContencao(`http://site.teste:${pSite}/`)).toBe(esperado);
    } finally {
      process.off("uncaughtException", ouvinte);
    }
    expect(erros).toEqual([]);
  });

  it("buscarContido: o status fora de 200–599 é falha do download, não um processo derrubado", async () => {
    const erros: unknown[] = [];
    const ouvinte = (e: unknown) => erros.push(e);
    process.on("uncaughtException", ouvinte);
    try {
      resposta = "HTTP/1.1 999 Estranho\r\nContent-Length: 0\r\n\r\n";
      const buscar = buscarContido({ resolver: async () => [{ address: "127.0.0.2", family: 4 }], permitir: (ip) => ip === "127.0.0.2" });
      await expect(buscar(`http://site.teste:${pSite}/`, { signal: AbortSignal.timeout(2_000) })).rejects.toBeInstanceOf(TypeError);
    } finally {
      process.off("uncaughtException", ouvinte);
    }
    expect(erros).toEqual([]);
  });
});

describe("fechar a contenção", () => {
  it("fecha mesmo com um túnel CONNECT aberto (medido no Chrome real: o close esperava para sempre)", async () => {
    const destino = createServer();
    destino.on("connection", () => { /* segura a conexão aberta */ });
    const porta = await new Promise<number>((ok) => destino.listen(0, "127.0.0.2", () => ok((destino.address() as { port: number }).port)));
    const c = await criarContencaoRede({ resolver: async () => [{ address: "127.0.0.2", family: 4 }], permitir: (ip) => ip === "127.0.0.2" });
    const s = connect(c.porta, "127.0.0.1");
    await new Promise<void>((ok) => { s.on("data", (d) => { if (String(d).startsWith("HTTP/1.1 200")) ok(); }); s.write(`CONNECT aberto.teste:${porta} HTTP/1.1\r\nHost: aberto.teste\r\n\r\n`); });
    const fechou = await Promise.race([c.fechar().then(() => true), new Promise<boolean>((ok) => setTimeout(() => ok(false), 2_000))]);
    expect(fechou).toBe(true);
    s.destroy();
    destino.closeAllConnections();
    destino.close();
  });
});

describe("a contenção com a regra e o resolvedor de verdade", () => {
  it("localhost resolve no sistema e é recusado; a porta fica guardada para o próximo processo", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nod-contencao-"));
    const alvo = createServer((_q, s) => s.end("nao devia"));
    const porta = await new Promise<number>((ok) => alvo.listen(0, "127.0.0.1", () => ok((alvo.address() as { port: number }).port)));
    const arquivoPorta = join(dir, "rede-porta");
    const c = await criarContencaoRede({ arquivoPorta });
    try {
      expect(await readFile(arquivoPorta, "utf8")).toBe(String(c.porta));
      const status = await new Promise<number>((ok) => request({ host: "127.0.0.1", port: c.porta, path: `http://localhost:${porta}/`, headers: { host: `localhost:${porta}` }, agent: false }, (x) => { x.resume(); ok(x.statusCode ?? 0); }).end());
      expect(status).toBe(403);
      const guardada = c.porta;
      await c.fechar();
      const d = await criarContencaoRede({ arquivoPorta });
      expect(d.porta).toBe(guardada);
      await d.fechar();
      // Porta guardada ocupada: escolhe outra e guarda a nova.
      await writeFile(arquivoPorta, String(porta));
      const e = await criarContencaoRede({ arquivoPorta });
      expect(e.porta).not.toBe(porta);
      expect(await readFile(arquivoPorta, "utf8")).toBe(String(e.porta));
      await e.fechar();
    } finally {
      alvo.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

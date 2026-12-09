import { describe, expect, it, vi } from "vitest";
import { FalhaNavegador, type MotorNavegador, type SessaoNavegador } from "../../../src/adapters/navegador/motor-agent-browser.ts";
import { botaoDaSonda, comProntidao, detalheDe, FALHA_VALE_MS, jpegValido, paginaDaSonda, PRAZO_SONDA_MS, SESSAO_PRONTIDAO, sondarProntidao, tituloDaSonda, type ResultadoProntidao } from "../../../src/adapters/navegador/prontidao.ts";

/** Um JPEG mínimo de verdade na estrutura: SOI, um comentário de enchimento, o SOF0 (w×h) e o EOI. */
function jpeg(w = 1280, h = 720, enchimento = 600, antesDoSof: Buffer = Buffer.alloc(0)): string {
  const com = Buffer.alloc(enchimento + 4);
  com.writeUInt16BE(0xfffe, 0);
  com.writeUInt16BE(enchimento + 2, 2);
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 0xff, w >> 8, w & 0xff, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), com, antesDoSof, sof, Buffer.from([0xff, 0xd9])]).toString("base64");
}
const bytes = (b64: string) => Buffer.from(b64, "base64");

type Falso = MotorNavegador & { chamadas: { op: string; s: SessaoNavegador; arg?: unknown }[] };

/** Um motor falso que se comporta como o Chrome pronto, salvo o que o teste trocar. */
type Troca = { abrir?(s: SessaoNavegador, url: string): Promise<unknown>; ler?(s: SessaoNavegador): Promise<unknown>; print?(s: SessaoNavegador): Promise<unknown>; clicar?(s: SessaoNavegador, alvo: string): Promise<unknown>; fechar?(s: SessaoNavegador): Promise<unknown> };
function motorFalso(troca: Troca = {}): Falso {
  const chamadas: Falso["chamadas"] = [];
  let titulo = "";
  let marca = "";
  const m = {
    lugar: { tipo: "nod" },
    chamadas,
    abrir: vi.fn(async (s: SessaoNavegador, url: string) => {
      chamadas.push({ op: "abrir", s, arg: url });
      if (troca.abrir) return troca.abrir(s, url);
      const t = /<title>([^<]+)<\/title>/.exec(url);
      titulo = t?.[1] ?? "";
      marca = titulo.replace("nod-sonda-", "");
      return { url, titulo };
    }),
    ler: vi.fn(async (s: SessaoNavegador) => {
      chamadas.push({ op: "ler", s });
      if (troca.ler) return troca.ler(s);
      return { url: "data:", arvore: `- button "${botaoDaSonda(marca)}" [ref=e1]`, refs: { e1: { papel: "button", nome: botaoDaSonda(marca) } } };
    }),
    print: vi.fn(async (s: SessaoNavegador) => { chamadas.push({ op: "print", s }); return troca.print ? troca.print(s) : { jpeg: jpeg() }; }),
    clicar: vi.fn(async (s: SessaoNavegador, alvo: string) => { chamadas.push({ op: "clicar", s, arg: alvo }); if (troca.clicar) await troca.clicar(s, alvo); }),
    fechar: vi.fn(async (s: SessaoNavegador) => { chamadas.push({ op: "fechar", s }); if (troca.fechar) await troca.fechar(s); }),
    apagarPerfil: vi.fn(async (s: SessaoNavegador) => { chamadas.push({ op: "apagarPerfil", s }); }),
    espaco: vi.fn(async () => 42),
    limparCache: vi.fn(async () => 7),
    lerRecurso: vi.fn(async () => ({ total: 3, sha256: "a".repeat(64), base64: "YWJj" })),
    portaDoStream: vi.fn(async () => null),
  };
  return m as unknown as Falso;
}

describe("XUM-68: sondarProntidao", () => {
  it("passa pelas quatro etapas numa sessão à parte, com a marca da rodada, e fecha e apaga o perfil da sonda", async () => {
    let t = 1_000;
    const m = motorFalso();
    const r = await sondarProntidao(m, { marca: "abc123", agora: () => (t += 10) });
    expect(r).toMatchObject({ pronto: true, etapas: { lancar: expect.any(Number), navegar: expect.any(Number), dom: expect.any(Number), captura: expect.any(Number) } });
    expect(m.chamadas.map((c) => c.op)).toEqual(["abrir", "abrir", "ler", "print", "fechar", "apagarPerfil"]);
    expect(m.chamadas.every((c) => c.s.agenteId === SESSAO_PRONTIDAO)).toBe(true);
    expect(m.chamadas[0]!.arg).toBe("about:blank");
    expect(m.chamadas[1]!.arg).toBe(paginaDaSonda("abc123"));
    // O teto da sonda vai para o motor (que mata o comando passado dele); o fechar roda sem prazo.
    expect(m.chamadas[0]!.s.prazoEm).toBe(1_010 + PRAZO_SONDA_MS);
    expect(m.chamadas.find((c) => c.op === "fechar")!.s.prazoEm).toBeUndefined();
  });

  it("Chrome que não sobe: falha em lancar com o detalhe do motor, sem tentar as outras etapas, e fecha mesmo assim", async () => {
    const m = motorFalso({ abrir: async () => { throw new FalhaNavegador("acao_falhou", "Failed to launch chrome: libnss3.so: cannot open shared object file"); } });
    const r = await sondarProntidao(m);
    expect(r).toMatchObject({ pronto: false, etapa: "lancar", detalhe: expect.stringContaining("libnss3.so") });
    expect(m.chamadas.map((c) => c.op)).toEqual(["abrir", "fechar", "apagarPerfil"]);
  });

  it("navegar: a página aberta não é a da sonda (título de outra rodada ou de um site) reprova", async () => {
    let n = 0;
    const m = motorFalso({ abrir: async (_s, url: string) => ({ url, titulo: ++n === 1 ? "" : tituloDaSonda("velha00") }) });
    const r = await sondarProntidao(m, { marca: "nova00" });
    expect(r).toMatchObject({ pronto: false, etapa: "navegar", detalhe: expect.stringContaining("não é a da sonda") });
  });

  it("navegar: o comando que estoura o prazo na página da sonda é atribuído à navegação, não ao lançamento", async () => {
    let n = 0;
    const m = motorFalso({ abrir: async (_s, url: string) => { if (++n === 2) throw new FalhaNavegador("tempo_esgotado", "o navegador não respondeu a tempo"); return { url, titulo: "" }; } });
    expect(await sondarProntidao(m)).toMatchObject({ pronto: false, etapa: "navegar", detalhe: "o navegador não respondeu a tempo" });
  });

  it("dom: leitura sem o botão da marca (árvore vazia ou de outra página) reprova", async () => {
    const m = motorFalso({ ler: async () => ({ url: "about:blank", arvore: "", refs: {} }) });
    expect(await sondarProntidao(m)).toMatchObject({ pronto: false, etapa: "dom", detalhe: expect.stringContaining("0 referências") });
    const outro = motorFalso({ ler: async () => ({ url: "x", arvore: "", refs: { e1: { papel: "button", nome: botaoDaSonda("outra0") } } }) });
    expect(await sondarProntidao(outro, { marca: "minha0" })).toMatchObject({ pronto: false, etapa: "dom" });
    // O nome certo noutro papel (o texto da página, não o botão acessível) também reprova.
    const semBotao = motorFalso({ ler: async () => ({ url: "x", arvore: "", refs: { e1: { papel: "heading", nome: botaoDaSonda("minha0") } } }) });
    expect(await sondarProntidao(semBotao, { marca: "minha0" })).toMatchObject({ pronto: false, etapa: "dom" });
  });

  it.each([
    ["vazia", ""],
    ["truncada (sem o fim)", Buffer.from(jpeg(), "base64").subarray(0, 400).toString("base64")],
    ["PNG", Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(800)]).toString("base64")],
    ["JPEG com 0×0", jpeg(0, 0)],
    // /qa 2026-12-09: cada conferência do jpegValido sozinha (os casos acima reprovavam por mais de uma).
    ["cortada depois do cabeçalho (com o SOF, sem o fim)", bytes(jpeg()).subarray(0, bytes(jpeg()).length - 2).toString("base64")],
    ["inteira, mas pequena demais para ser uma tela", jpeg(1280, 720, 10)],
    ["sem o começo (SOI)", Buffer.concat([Buffer.from([0, 0]), bytes(jpeg()).subarray(2)]).toString("base64")],
  ])("captura %s reprova", async (_n, imagem) => {
    const m = motorFalso({ print: async () => ({ jpeg: imagem }) });
    expect(await sondarProntidao(m)).toMatchObject({ pronto: false, etapa: "captura" });
  });

  it("detalhe sem caracteres de controle e com tamanho limitado (vai ao bot e à tela)", async () => {
    const m = motorFalso({ abrir: async () => { throw new Error(`linha1\nlinha2\u0007${"x".repeat(1000)}`); } });
    const r = await sondarProntidao(m);
    expect(r.pronto).toBe(false);
    if (r.pronto) return;
    expect(r.detalhe.includes("\n") || r.detalhe.includes("\u0007")).toBe(false);
    expect(r.detalhe.length).toBeLessThanOrEqual(201);
  });

  it("detalhe: a última linha do erro (o stderr do Chrome, onde está a causa), cortada numa palavra", () => {
    const erro = new FalhaNavegador("acao_falhou", "Auto-launch failed: Chrome exited early (exit code: 127) without writing DevToolsActivePort\n(also tried parsing stderr) Chrome exited before providing DevTools URL\nChrome stderr:\n  chrome: error while loading shared libraries: libnss3.so: cannot open shared object file: No such file or directory");
    expect(detalheDe(erro)).toBe("chrome: error while loading shared libraries: libnss3.so: cannot open shared object file: No such file or directory");
    const longo = detalheDe(new Error(`palavra ${"abcdefghij ".repeat(40)}`));
    expect(longo.endsWith("…")).toBe(true);
    expect(longo.endsWith(" …")).toBe(false);
    expect(longo.length).toBeLessThanOrEqual(201);
    expect(detalheDe(new Error("\n \n"))).toBe("sem detalhe");
  });

  it("a marca só aceita [a-z0-9]: nada entra no HTML da página", () => {
    expect(() => paginaDaSonda("<script>")).toThrow();
    expect(paginaDaSonda("a1b2c3")).toMatch(/^data:text\/html/);
  });

  it("jpegValido lê largura e altura do SOF", () => {
    expect(jpegValido(jpeg(800, 600))).toEqual({ w: 800, h: 600 });
    // A tabela de Huffman (C4) antes do SOF não é o SOF: lê-la como tal daria outro tamanho (ou 0×0).
    const dht = Buffer.concat([Buffer.from([0xff, 0xc4, 0x00, 0x14]), Buffer.alloc(18)]);
    expect(jpegValido(jpeg(800, 600, 600, dht))).toEqual({ w: 800, h: 600 });
  });

  it("os prazos do card: a falha vale 1 min e a sonda inteira tem teto de 90 s", () => {
    expect(FALHA_VALE_MS).toBe(60_000);
    expect(PRAZO_SONDA_MS).toBe(90_000);
  });

  it("a marca muda a cada rodada: uma página de rodada anterior não satisfaz a conferência", async () => {
    const a = motorFalso();
    const b = motorFalso();
    await sondarProntidao(a);
    await sondarProntidao(b);
    expect(a.chamadas[1]!.arg).not.toBe(b.chamadas[1]!.arg);
  });
});

describe("XUM-68: comProntidao", () => {
  const pronto: ResultadoProntidao = { pronto: true, em: 0, ms: 1, etapas: { lancar: 1, navegar: 0, dom: 0, captura: 0 } };
  const falha = (em: number): ResultadoProntidao => ({ pronto: false, em, ms: 0, etapa: "lancar", detalhe: "libnss3.so ausente" });
  const s = { agenteId: "00000000-0000-4000-8000-000000000001" };

  it("a primeira ação espera a sonda; ações simultâneas dividem uma só; depois do pronto, passam direto", async () => {
    let liberar!: (r: ResultadoProntidao) => void;
    const sondar = vi.fn(() => new Promise<ResultadoProntidao>((r) => { liberar = r; }));
    const m = motorFalso();
    const p = comProntidao(m, { sondar });
    expect(p.fase()).toBe("nao_verificado");
    const a = p.motor.clicar(s, "@e1");
    const b = p.motor.clicar(s, "@e2");
    await Promise.resolve();
    expect(p.fase()).toBe("verificando");
    expect(m.clicar).not.toHaveBeenCalled();
    liberar(pronto);
    await Promise.all([a, b]);
    expect(sondar).toHaveBeenCalledTimes(1);
    expect(m.clicar).toHaveBeenCalledTimes(2);
    await p.motor.clicar(s, "@e3");
    expect(sondar).toHaveBeenCalledTimes(1);
    expect(p.fase()).toBe("pronto");
  });

  it("sonda falhou: a ação é recusada com indisponivel e a frase da etapa, e nada roda no perfil do bot", async () => {
    const m = motorFalso();
    const p = comProntidao(m, { sondar: async () => falha(0), agora: () => 0 });
    const e = await p.motor.clicar(s, "@e1").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(FalhaNavegador);
    expect(e).toMatchObject({ motivo: "indisponivel", detalhe: "o navegador não ficou pronto: o Chrome não abriu (libnss3.so ausente)" });
    expect(m.clicar).not.toHaveBeenCalled();
    expect(p.disponivel()).toBe(false);
    expect(p.motivo()).toContain("o Chrome não abriu");
  });

  it("a falha vale FALHA_VALE_MS: dentro dela não sonda de novo; vencida, a próxima ação sonda e, se passar, segue", async () => {
    let t = 0;
    const resultados = [falha(0), pronto];
    const sondar = vi.fn(async () => resultados.shift()!);
    const m = motorFalso();
    const p = comProntidao(m, { sondar, agora: () => t });
    await expect(p.motor.clicar(s, "@e1")).rejects.toMatchObject({ motivo: "indisponivel" });
    t = FALHA_VALE_MS - 1;
    await expect(p.motor.clicar(s, "@e1")).rejects.toMatchObject({ motivo: "indisponivel" });
    expect(sondar).toHaveBeenCalledTimes(1);
    t = FALHA_VALE_MS;
    await p.motor.clicar(s, "@e1");
    expect(sondar).toHaveBeenCalledTimes(2);
    expect(m.clicar).toHaveBeenCalledTimes(1);
  });

  it("a falha vale FALHA_VALE_MS contados do fim da sonda: a que estourou o teto não sonda de novo no mesmo instante", async () => {
    let t = 0;
    // A sonda que pendurou no Chrome até o teto: começou em 0 e voltou em PRAZO_SONDA_MS.
    const sondar = vi.fn(async (): Promise<ResultadoProntidao> => { t = PRAZO_SONDA_MS; return { pronto: false, em: 0, ms: PRAZO_SONDA_MS, etapa: "lancar", detalhe: "o navegador não respondeu a tempo" }; });
    const m = motorFalso();
    const p = comProntidao(m, { sondar, agora: () => t });
    await expect(p.motor.clicar(s, "@e1")).rejects.toMatchObject({ motivo: "indisponivel" });
    expect(p.disponivel()).toBe(false);
    await expect(p.motor.clicar(s, "@e1")).rejects.toMatchObject({ motivo: "indisponivel" });
    expect(sondar).toHaveBeenCalledTimes(1);
    t = PRAZO_SONDA_MS + FALHA_VALE_MS;
    await expect(p.motor.clicar(s, "@e1")).rejects.toMatchObject({ motivo: "indisponivel" });
    expect(sondar).toHaveBeenCalledTimes(2);
  });

  it("depois do pronto, o Chrome que não sobe mais (auto-launch failed, não indisponivel) faz a próxima sondar de novo", async () => {
    const sondar = vi.fn(async () => pronto);
    let quebrar = true;
    // medido em 2026-12-09 (agent-browser 0.43.0): o Chrome apagado ou quebrado depois do pronto volta como acao_falhou.
    const m = motorFalso({ clicar: async () => { if (quebrar) { quebrar = false; throw new FalhaNavegador("acao_falhou", "Auto-launch failed: Failed to launch Chrome at \"a pasta do navegador/chrome\": No such file or directory (os error 2)"); } } });
    const p = comProntidao(m, { sondar });
    await expect(p.motor.clicar(s, "@e1")).rejects.toMatchObject({ motivo: "acao_falhou" });
    expect(p.fase()).toBe("nao_verificado");
    await p.motor.clicar(s, "@e1");
    expect(sondar).toHaveBeenCalledTimes(2);
  });

  it("disponivel: verdadeiro antes de sondar (sem subir Chrome), falso na falha; vencida, sonda em segundo plano e segue falso até passar", async () => {
    let t = 0;
    let liberar!: (r: ResultadoProntidao) => void;
    const sondar = vi.fn()
      .mockResolvedValueOnce(falha(0))
      .mockImplementationOnce(() => new Promise<ResultadoProntidao>((r) => { liberar = r; }));
    const p = comProntidao(motorFalso(), { sondar, agora: () => t });
    expect(p.disponivel()).toBe(true);
    expect(sondar).not.toHaveBeenCalled();
    await p.verificar();
    expect(p.disponivel()).toBe(false);
    expect(sondar).toHaveBeenCalledTimes(1);
    t = FALHA_VALE_MS;
    expect(p.disponivel()).toBe(false);
    expect(sondar).toHaveBeenCalledTimes(2);
    expect(p.fase()).toBe("verificando");
    expect(p.disponivel()).toBe(false);
    expect(sondar).toHaveBeenCalledTimes(2);
    liberar(pronto);
    await vi.waitFor(() => expect(p.fase()).toBe("pronto"));
    expect(p.disponivel()).toBe(true);
    expect(p.motivo()).toBeNull();
  });

  it("fechar, espaço, apagar perfil, limpar o cache, ler um arquivo baixado e a porta do stream não esperam a sonda (fecham mesmo com ela falhando)", async () => {
    const sondar = vi.fn(async () => falha(0));
    const m = motorFalso();
    const p = comProntidao(m, { sondar, agora: () => 0 });
    await p.motor.fechar(s);
    expect(await p.motor.espaco!(s)).toBe(42);
    await p.motor.apagarPerfil!(s);
    expect(await p.motor.limparCache!(s)).toBe(7);
    expect(await p.motor.lerRecurso!(s, "r1", 0)).toMatchObject({ total: 3 });
    expect(await p.motor.portaDoStream(s)).toBeNull();
    expect(sondar).not.toHaveBeenCalled();
    expect(p.motor.lugar).toEqual({ tipo: "nod" });
  });

  it("depois do pronto, uma ação que cai com indisponivel (o Chrome sumiu) faz a próxima sondar de novo", async () => {
    const sondar = vi.fn(async () => pronto);
    let quebrar = true;
    const m = motorFalso({ clicar: async () => { if (quebrar) { quebrar = false; throw new FalhaNavegador("indisponivel", "o daemon morreu"); } } });
    const p = comProntidao(m, { sondar });
    await expect(p.motor.clicar(s, "@e1")).rejects.toMatchObject({ motivo: "indisponivel" });
    expect(p.fase()).toBe("nao_verificado");
    await p.motor.clicar(s, "@e1");
    expect(sondar).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["alvo_invalido", new FalhaNavegador("alvo_invalido", "sumiu")],
    ["tempo_esgotado", new FalhaNavegador("tempo_esgotado", "o navegador não respondeu a tempo")],
    // /qa 2026-12-09: a ação que falha no site (não o Chrome que não subiu) não pode custar outra sonda.
    ["acao_falhou no site", new FalhaNavegador("acao_falhou", "Element is not visible")],
  ] as const)("outras falhas da ação não invalidam o pronto: %s", async (_motivo, falhaDaAcao) => {
    const sondar = vi.fn(async () => pronto);
    const m = motorFalso({ clicar: async () => { throw falhaDaAcao; } });
    const p = comProntidao(m, { sondar });
    await expect(p.motor.clicar(s, "@e1")).rejects.toMatchObject({ motivo: falhaDaAcao.motivo });
    expect(p.fase()).toBe("pronto");
    await expect(p.motor.clicar(s, "@e1")).rejects.toMatchObject({ motivo: falhaDaAcao.motivo });
    expect(sondar).toHaveBeenCalledTimes(1);
  });

  it("a ação que estava no ar antes da queda e cai depois da sonda falhar não apaga a validade da falha", async () => {
    const resultados = [pronto, falha(0)];
    const sondar = vi.fn(async () => resultados.shift()!);
    let soltarA!: () => void;
    const noAr = new Promise<void>((r) => { soltarA = r; });
    let n = 0;
    const caiu = () => new FalhaNavegador("acao_falhou", "Auto-launch failed: Chrome exited early (exit code: 127)");
    const m = motorFalso({ clicar: async () => { if (++n === 1) { await noAr; throw caiu(); } throw caiu(); } });
    const p = comProntidao(m, { sondar, agora: () => 0 });
    const a = p.motor.clicar(s, "@a").catch((e: unknown) => e);
    await vi.waitFor(() => expect(n).toBe(1));
    await expect(p.motor.clicar(s, "@b")).rejects.toMatchObject({ motivo: "acao_falhou" });
    await expect(p.motor.clicar(s, "@c")).rejects.toMatchObject({ motivo: "indisponivel" });
    expect(p.fase()).toBe("falhou");
    soltarA();
    expect(await a).toMatchObject({ motivo: "acao_falhou" });
    expect(p.fase()).toBe("falhou");
    await expect(p.motor.clicar(s, "@d")).rejects.toMatchObject({ motivo: "indisponivel" });
    expect(sondar).toHaveBeenCalledTimes(2);
  });

  it("a sonda que lança (bug, não falha de etapa) vira falha em lancar, não derruba a ação com outro erro", async () => {
    const p = comProntidao(motorFalso(), { sondar: async () => { throw new Error("explodiu"); }, agora: () => 5 });
    await expect(p.motor.clicar(s, "@e1")).rejects.toMatchObject({ motivo: "indisponivel", detalhe: expect.stringContaining("explodiu") });
    expect(p.ultimo()).toMatchObject({ pronto: false, etapa: "lancar", em: 5 });
  });

  it("com o motor de verdade da sonda: o pronto roda a sonda pelo próprio motor embrulhado sem entrar em laço", async () => {
    const m = motorFalso();
    const p = comProntidao(m);
    await p.motor.clicar(s, "@e1");
    expect(m.chamadas.map((c) => c.op)).toEqual(["abrir", "abrir", "ler", "print", "fechar", "apagarPerfil", "clicar"]);
  });
});

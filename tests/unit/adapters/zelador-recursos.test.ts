import { beforeEach, describe, expect, it } from "vitest";
import { criarZeladorRecursos, mede } from "../../../src/adapters/navegador/zelador-recursos.ts";
import type { AbaMotor, MotorNavegador, SessaoNavegador } from "../../../src/adapters/navegador/motor-agent-browser.ts";
import type { RecursosDoChrome } from "../../../src/adapters/navegador/cdp-do-perfil.ts";
import { CONGELAR_APOS_MS, DESCARREGAR_APOS_MS, MEMORIA_MAX_PADRAO_BYTES } from "../../../src/domain/navegador-watchdog.ts";

/** XUM-67: o zelador com um Chrome falso que mede (abas com alvo, opener, CPU e memória) e um relógio próprio. */
const S: SessaoNavegador = { agenteId: "bot-a" };
const LIVRE = { trabalhando: false, comPessoa: false };
let agora: number;
let abas: (AbaMotor & { targetId: string })[];
let recursos: RecursosDoChrome | null;
let chamadas: string[];

const motorFalso = (): MotorNavegador => ({
  lugar: { tipo: "nod" },
  abas: async () => { chamadas.push("abas"); return abas.map((a) => ({ ...a })); },
  abaTrocar: async (_s: SessaoNavegador, id: string) => { chamadas.push(`trocar:${id}`); for (const a of abas) a.ativa = a.id === id; },
  abrir: async (_s: SessaoNavegador, url: string) => { chamadas.push(`abrir:${url}`); const a = abas.find((x) => x.ativa)!; a.url = url; return { url, titulo: a.titulo }; },
  abaNova: async () => { chamadas.push("abaNova"); for (const a of abas) a.ativa = false; const n = abas.length + 1; abas.push({ id: `t${n}`, targetId: `T${n}`, titulo: `Página ${n}`, url: `https://site.com/${n}`, ativa: true }); },
  procurar: async () => { chamadas.push("procurar"); },
  fechar: async () => { chamadas.push("fechar"); },
  preencher: async () => { chamadas.push("preencher"); },
  tecla: async () => { chamadas.push("tecla"); },
  url: async () => abas.find((a) => a.ativa)?.url ?? "",
  recursos: async () => { chamadas.push("recursos"); return recursos; },
  congelarAba: async (_s: SessaoNavegador, alvo: string, congelar: boolean) => { chamadas.push(`${congelar ? "congelar" : "acordar"}:${alvo}`); return true; },
  descarregarAba: async (_s: SessaoNavegador, alvo: string) => { chamadas.push(`descarregar:${alvo}`); const a = abas.find((x) => x.targetId === alvo)!; a.url = "about:blank"; a.titulo = "about:blank"; return true; },
} as unknown as MotorNavegador);

const aba = (n: number, ativa = false): AbaMotor & { targetId: string } => ({ id: `t${n}`, targetId: `T${n}`, titulo: `Página ${n}`, url: `https://site.com/${n}`, ativa });
const alvos = () => abas.map((a) => ({ targetId: a.targetId, tipo: "page", openerId: null as string | null }));

beforeEach(() => {
  agora = 1_000_000;
  abas = [aba(1, true), aba(2)];
  recursos = { cpuSeg: 0, memoriaBytes: 100 * 1024 * 1024, alvos: alvos() };
  chamadas = [];
});

const zelador = () => criarZeladorRecursos({ agora: () => agora });

describe("zelador de recursos (XUM-67)", () => {
  it("motor que não mede (Mac, máquina) volta igual e o zelar não faz nada", async () => {
    const z = zelador();
    const semMedir = { lugar: { tipo: "mac" }, abas: async () => [] } as unknown as MotorNavegador;
    expect(mede(semMedir)).toBe(false);
    expect(z.envolver(semMedir)).toBe(semMedir);
    expect(await z.zelar(semMedir, S, LIVRE)).toEqual({ acao: "nada", saude: null, mexeu: false });
  });

  it("congela a aba de fundo parada há 2 min e a vista mostra que ela dorme", async () => {
    const z = zelador();
    const m = z.envolver(motorFalso());
    expect(await z.zelar(m, S, LIVRE)).toMatchObject({ acao: "nada", mexeu: false });
    agora += CONGELAR_APOS_MS;
    expect(await z.zelar(m, S, LIVRE)).toMatchObject({ acao: "nada", mexeu: true });
    expect(chamadas).toContain("congelar:T2");
    expect(z.cicloDe("bot-a", "t2")).toBe("congelada");
    expect((await m.abas(S)).find((a) => a.id === "t2")).toMatchObject({ dormindo: "congelada", url: "https://site.com/2" });
  });

  it("sem Chrome vivo do perfil não lista abas nem liga nada", async () => {
    const z = zelador();
    recursos = null;
    expect(await z.zelar(motorFalso(), S, LIVRE)).toEqual({ acao: "nada", saude: null, mexeu: false });
    expect(chamadas).toEqual(["recursos"]);
  });

  it("trocar para a aba congelada a acorda; trocar para a descarregada abre a URL guardada", async () => {
    const z = zelador();
    const m = z.envolver(motorFalso());
    await z.zelar(m, S, LIVRE);
    agora += CONGELAR_APOS_MS;
    await z.zelar(m, S, LIVRE);
    await m.abaTrocar(S, "t2");
    expect(chamadas.slice(-2)).toEqual(["trocar:t2", "acordar:T2"]);
    expect(z.cicloDe("bot-a", "t2")).toBe("viva");
    // Agora a t1 fica parada 15 min: descarrega e aparece com a URL e o título de antes, não about:blank.
    agora += DESCARREGAR_APOS_MS;
    await z.zelar(m, S, LIVRE);
    expect(chamadas).toContain("descarregar:T1");
    expect((await m.abas(S)).find((a) => a.id === "t1")).toMatchObject({ url: "https://site.com/1", titulo: "Página 1", dormindo: "descarregada" });
    await m.abaTrocar(S, "t1");
    expect(chamadas.slice(-2)).toEqual(["trocar:t1", "abrir:https://site.com/1"]);
    expect(z.cicloDe("bot-a", "t1")).toBe("viva");
  });

  it("a aba que virou ativa sem passar pelo motor (o site fechou a da frente) acorda na próxima lista", async () => {
    const z = zelador();
    const m = z.envolver(motorFalso());
    await z.zelar(m, S, LIVRE);
    agora += CONGELAR_APOS_MS;
    await z.zelar(m, S, LIVRE);
    abas = [{ ...abas[1]!, ativa: true }];
    const lista = await m.abas(S);
    expect(chamadas).toContain("acordar:T2");
    expect(lista[0]).not.toHaveProperty("dormindo");
  });

  it("aba com texto digitado e não enviado congela, mas não descarrega; a URL nova libera", async () => {
    const z = zelador();
    const m = z.envolver(motorFalso());
    await m.abas(S);
    await m.preencher(S, "@e1", "rascunho");
    await m.abaTrocar(S, "t2");
    await m.abas(S);
    agora += DESCARREGAR_APOS_MS;
    await z.zelar(m, S, LIVRE);
    expect(chamadas).toContain("congelar:T1");
    expect(chamadas).not.toContain("descarregar:T1");
    // A página navegou (o formulário foi enviado): o texto saiu.
    abas[0]!.url = "https://site.com/1/enviado";
    await z.zelar(m, S, LIVRE);
    expect(chamadas).toContain("descarregar:T1");
  });

  it("a aba que abriu um popup aberto, e o próprio popup, não dormem", async () => {
    const z = zelador();
    const m = z.envolver(motorFalso());
    abas = [aba(1, true), aba(2), aba(3)];
    recursos = { cpuSeg: 0, memoriaBytes: 1, alvos: [...alvos().slice(0, 2), { targetId: "T3", tipo: "page", openerId: "T2" }] };
    await z.zelar(m, S, LIVRE);
    agora += DESCARREGAR_APOS_MS;
    await z.zelar(m, S, LIVRE);
    expect(chamadas.filter((c) => c.startsWith("congelar") || c.startsWith("descarregar"))).toEqual([]);
  });

  it("com a pessoa no Chrome as abas não mudam", async () => {
    const z = zelador();
    const m = z.envolver(motorFalso());
    await z.zelar(m, S, { trabalhando: false, comPessoa: true });
    agora += DESCARREGAR_APOS_MS;
    expect(await z.zelar(m, S, { trabalhando: false, comPessoa: true })).toMatchObject({ mexeu: false });
    expect(chamadas).not.toContain("abas");
  });

  it("memória acima do teto: alivia (descarrega o fundo na hora) e, parado, recicla na volta seguinte", async () => {
    const z = zelador();
    const m = z.envolver(motorFalso());
    recursos = { cpuSeg: 0, memoriaBytes: MEMORIA_MAX_PADRAO_BYTES + 1, alvos: alvos() };
    const r1 = await z.zelar(m, S, LIVRE);
    expect(r1).toMatchObject({ acao: "aliviar", mexeu: true, saude: { estado: "memoria" } });
    expect(chamadas).toContain("descarregar:T2");
    expect(await z.zelar(m, S, LIVRE)).toMatchObject({ acao: "reciclar", mexeu: false });
  });

  it("com o bot trabalhando, só alivia; quando volta ao normal, o alívio acaba", async () => {
    const z = zelador();
    const m = z.envolver(motorFalso());
    recursos = { cpuSeg: 0, memoriaBytes: MEMORIA_MAX_PADRAO_BYTES * 2, alvos: alvos() };
    await z.zelar(m, S, { trabalhando: true, comPessoa: false });
    expect((await z.zelar(m, S, { trabalhando: true, comPessoa: false })).acao).toBe("aliviar");
    recursos = { cpuSeg: 0, memoriaBytes: 1, alvos: alvos() };
    expect((await z.zelar(m, S, LIVRE)).acao).toBe("nada");
    recursos = { cpuSeg: 0, memoriaBytes: MEMORIA_MAX_PADRAO_BYTES * 2, alvos: alvos() };
    expect((await z.zelar(m, S, LIVRE)).acao).toBe("aliviar");
  });

  it("CPU no máximo por 3 voltas com o bot parado: alivia e depois recicla", async () => {
    const z = zelador();
    const m = z.envolver(motorFalso());
    const acoes: string[] = [];
    for (let i = 0; i <= 4; i++) {
      recursos = { cpuSeg: i * 60, memoriaBytes: 1, alvos: alvos() };
      acoes.push((await z.zelar(m, S, LIVRE)).acao);
      agora += 60_000;
    }
    expect(acoes).toEqual(["nada", "nada", "nada", "aliviar", "reciclar"]);
  });

  it("memória livre do host abaixo de 10% descarrega em 5 min", async () => {
    let livre = 0.5;
    const z = criarZeladorRecursos({ agora: () => agora, memoriaLivreDoHost: () => livre });
    const m = z.envolver(motorFalso());
    await z.zelar(m, S, LIVRE);
    agora += 5 * 60_000;
    await z.zelar(m, S, LIVRE);
    expect(chamadas).not.toContain("descarregar:T2");
    livre = 0.05;
    await z.zelar(m, S, LIVRE);
    expect(chamadas).toContain("descarregar:T2");
  });

  it("sobrepor: as abas do stream saem como o zelador as guardou e avisam quando a ativa dorme", async () => {
    const z = zelador();
    const m = z.envolver(motorFalso());
    expect(z.sobrepor("bot-a", abas)).toEqual({ abas, acordar: false });
    await z.zelar(m, S, LIVRE);
    agora += DESCARREGAR_APOS_MS;
    await z.zelar(m, S, LIVRE);
    const doStream = [{ id: "t1", titulo: "Página 1", url: "https://site.com/1", ativa: false }, { id: "t2", titulo: "about:blank", url: "about:blank", ativa: true }];
    expect(z.sobrepor("bot-a", doStream)).toEqual({ abas: [doStream[0], { ...doStream[1], url: "https://site.com/2", titulo: "Página 2", dormindo: "descarregada" }], acordar: true });
    // Navegada por alguém (fora de about:blank), a descarregada não é mais sobreposta.
    expect(z.sobrepor("bot-a", [{ ...doStream[1]!, url: "https://outro.com/" }]).abas[0]).not.toHaveProperty("dormindo");
  });

  it("revisão (bloqueante): o fechar chamado enquanto a volta mede não deixa nada entrar na fila atrás dele", async () => {
    const z = zelador();
    const base = motorFalso();
    const ref: { m?: MotorNavegador } = {};
    const motor = { ...base, recursos: async (s: SessaoNavegador) => { chamadas.push("recursos"); await ref.m!.fechar(s); return recursos; } } as MotorNavegador;
    const m = (ref.m = z.envolver(motor));
    expect(await z.zelar(m, S, LIVRE)).toEqual({ acao: "nada", saude: null, mexeu: false });
    expect(chamadas).toEqual(["recursos", "fechar"]);
  });

  it("revisão (bloqueante): o fechar chamado enquanto a volta lista as abas segura o congelar e o descarte", async () => {
    const z = zelador();
    const base = motorFalso();
    const ref: { m?: MotorNavegador } = {};
    let fecharNaLista = false;
    const motor = { ...base, abas: async (s: SessaoNavegador) => { const l = await base.abas(s); if (fecharNaLista) await ref.m!.fechar(s); return l; } } as MotorNavegador;
    const m = (ref.m = z.envolver(motor));
    await z.zelar(m, S, LIVRE);
    agora += DESCARREGAR_APOS_MS;
    fecharNaLista = true;
    chamadas = [];
    await z.zelar(m, S, LIVRE);
    expect(chamadas.filter((c) => /^(congelar|descarregar|abrir)/.test(c))).toEqual([]);
  });

  it("fechar esquece o Chrome; uma falha de CDP vira aviso e não para a volta", async () => {
    const avisos: string[] = [];
    const z = criarZeladorRecursos({ agora: () => agora, avisar: (e) => avisos.push(e) });
    const base = motorFalso();
    const m = z.envolver({ ...base, congelarAba: async () => { throw new Error("cdp: sem resposta"); } } as MotorNavegador);
    await z.zelar(m, S, LIVRE);
    agora += CONGELAR_APOS_MS;
    expect(await z.zelar(m, S, LIVRE)).toMatchObject({ mexeu: false });
    expect(avisos).toEqual(["navegador_zelo_falhou"]);
    await m.fechar(S);
    expect(z.cicloDe("bot-a", "t2")).toBeNull();
  });
});

describe("zelador de recursos: revisão do XUM-67", () => {
  /** Desce a aba t2 para descarregada (fundo parado há 15 min). */
  async function descarregarT2(z: ReturnType<typeof zelador>, m: MotorNavegador) {
    await z.zelar(m, S, LIVRE);
    agora += DESCARREGAR_APOS_MS;
    await z.zelar(m, S, LIVRE);
    expect(z.cicloDe("bot-a", "t2")).toBe("descarregada");
  }

  it("uma volta em que o CDP do perfil não respondeu não apaga a URL guardada da descarregada", async () => {
    const z = zelador();
    const m = z.envolver(motorFalso());
    await descarregarT2(z, m);
    recursos = null;
    await z.zelar(m, S, LIVRE);
    expect(z.cicloDe("bot-a", "t2")).toBe("descarregada");
    expect((await m.abas(S)).find((a) => a.id === "t2")).toMatchObject({ url: "https://site.com/2", dormindo: "descarregada" });
    await m.abaTrocar(S, "t2");
    expect(chamadas.at(-1)).toBe("abrir:https://site.com/2");
  });

  it("o abrir da descarregada que falha não troca a URL guardada por about:blank; a próxima lista tenta de novo", async () => {
    const avisos: string[] = [];
    const z = criarZeladorRecursos({ agora: () => agora, avisar: (e) => avisos.push(e) });
    const base = motorFalso();
    let falhar = true;
    const m = z.envolver({ ...base, abrir: async (s: SessaoNavegador, url: string) => { if (falhar) throw new Error("tempo_esgotado"); return base.abrir(s, url); } } as MotorNavegador);
    await descarregarT2(z, m);
    await m.abaTrocar(S, "t2");
    expect(avisos).toEqual(["navegador_zelo_falhou"]);
    expect(z.cicloDe("bot-a", "t2")).toBe("descarregada");
    expect((await m.abas(S)).find((a) => a.id === "t2")).toMatchObject({ url: "https://site.com/2", dormindo: "descarregada" });
    falhar = false;
    const lista = await m.abas(S);
    expect(lista.find((a) => a.id === "t2")).toMatchObject({ url: "https://site.com/2", ativa: true });
    expect(lista.find((a) => a.id === "t2")).not.toHaveProperty("dormindo");
  });

  it("a troca de aba do bot que entra na fila durante a volta segura o descarte: a aba da frente não vai para about:blank", async () => {
    const z = zelador();
    const base = motorFalso();
    let soltar: () => void = () => {};
    let avisarListando: () => void = () => {};
    const listando = new Promise<void>((ok) => { avisarListando = ok; });
    let segurar = false;
    const m = z.envolver({ ...base, abas: async (s: SessaoNavegador) => {
      const lida = await base.abas(s);
      if (segurar) { segurar = false; avisarListando(); await new Promise<void>((ok) => { soltar = ok; }); }
      return lida;
    } } as MotorNavegador);
    await z.zelar(m, S, LIVRE);
    agora += DESCARREGAR_APOS_MS;
    segurar = true;
    const volta = z.zelar(m, S, LIVRE);
    await listando;
    // A lista do varredor (t1 na frente) já foi lida; o bot traz a t2 para frente antes do descarte.
    await m.abaTrocar(S, "t2");
    soltar();
    await volta;
    expect(chamadas).not.toContain("descarregar:T2");
    expect(abas.find((a) => a.id === "t2")).toMatchObject({ ativa: true, url: "https://site.com/2" });
  });

  it("texto numa aba nova (a ativa que o zelador ainda não viu) segura o descarte dela, não o da aba antiga", async () => {
    const z = zelador();
    const m = z.envolver(motorFalso());
    await m.abas(S);
    await m.abaNova(S);
    await m.preencher(S, "@e1", "rascunho");
    await m.abaTrocar(S, "t1");
    await m.abas(S);
    agora += DESCARREGAR_APOS_MS;
    await z.zelar(m, S, LIVRE);
    expect(chamadas).toContain("congelar:T3");
    expect(chamadas).not.toContain("descarregar:T3");
    expect(chamadas).toContain("descarregar:T2");
  });

  it("procurar com preencher e a digitação da pessoa também contam como texto não enviado", async () => {
    const z = zelador();
    const m = z.envolver(motorFalso());
    abas = [aba(1, true), aba(2), aba(3)];
    await m.abas(S);
    await m.procurar(S, { por: "rotulo", valor: "Nome", acao: "preencher", texto: "Ana" });
    await m.abaTrocar(S, "t2");
    z.marcarTexto("bot-a");
    await m.abaTrocar(S, "t3");
    agora += DESCARREGAR_APOS_MS;
    await z.zelar(m, S, LIVRE);
    expect(chamadas.filter((c) => c.startsWith("descarregar"))).toEqual([]);
    expect(chamadas).toEqual(expect.arrayContaining(["congelar:T1", "congelar:T2"]));
  });

  it("o mesmo id de aba noutro alvo (o Chrome reabriu) não herda a URL guardada", async () => {
    const z = zelador();
    const m = z.envolver(motorFalso());
    await descarregarT2(z, m);
    abas = [aba(1, true), { ...aba(2), targetId: "T9", url: "about:blank", titulo: "" }];
    const lista = await m.abas(S);
    expect(lista.find((a) => a.id === "t2")).toMatchObject({ url: "about:blank" });
    expect(lista.find((a) => a.id === "t2")).not.toHaveProperty("dormindo");
  });
});

describe("zelador de recursos: QA do PR #527", () => {
  // Mutante: contar o fechamento depois de o `fechar` do motor voltar. No motor de verdade o `fechar` espera a fila da
  // sessão (atrás do `recursos` da volta); contado só no fim, a volta punha o `tab` na fila atrás dele e religava o Chrome.
  it("o fechar que ainda espera a fila do motor já segura a volta: nada entra atrás dele", async () => {
    const z = zelador();
    const base = motorFalso();
    const ref: { m?: MotorNavegador } = {};
    let soltarFechar: () => void = () => {};
    const motor = {
      ...base,
      recursos: async (s: SessaoNavegador) => { chamadas.push("recursos"); void ref.m!.fechar(s); return recursos; },
      fechar: async () => { await new Promise<void>((ok) => { soltarFechar = ok; }); chamadas.push("fechar"); },
    } as MotorNavegador;
    const m = (ref.m = z.envolver(motor));
    expect(await z.zelar(m, S, LIVRE)).toEqual({ acao: "nada", saude: null, mexeu: false });
    expect(chamadas).toEqual(["recursos"]);
    soltarFechar();
  });

  // Mutante: `quieto` só pela geração. A troca que começou antes da volta (geração já contada) e ainda está em voo não
  // diz qual aba vai ficar na frente: a volta não mexe em nada.
  it("a troca de aba em voo quando a volta começa segura o congelar e o descarte", async () => {
    const z = zelador();
    const base = motorFalso();
    let soltarTroca: () => void = () => {};
    const m = z.envolver({ ...base, abaTrocar: async (s: SessaoNavegador, id: string) => { await new Promise<void>((ok) => { soltarTroca = ok; }); return base.abaTrocar(s, id); } } as MotorNavegador);
    await z.zelar(m, S, LIVRE);
    agora += DESCARREGAR_APOS_MS;
    const troca = m.abaTrocar(S, "t2");
    await z.zelar(m, S, LIVRE);
    expect(chamadas.filter((c) => /^(congelar|descarregar)/.test(c))).toEqual([]);
    soltarTroca();
    await troca;
    expect(abas.find((a) => a.id === "t2")).toMatchObject({ ativa: true, url: "https://site.com/2" });
  });

  // Mutante: tirar a trava do laço do congelar. O Chrome fechado no meio da volta não recebe o congelar seguinte.
  it("o fechar chamado durante um congelar segura os seguintes", async () => {
    const z = zelador();
    const base = motorFalso();
    const ref: { m?: MotorNavegador } = {};
    abas = [aba(1, true), aba(2), aba(3)];
    const m = (ref.m = z.envolver({ ...base, congelarAba: async (s: SessaoNavegador, alvo: string, c: boolean) => { const ok = await base.congelarAba!(s, alvo, c); if (alvo === "T2") await ref.m!.fechar(s); return ok; } } as MotorNavegador));
    await z.zelar(m, S, LIVRE);
    agora += CONGELAR_APOS_MS;
    await z.zelar(m, S, LIVRE);
    expect(chamadas.filter((c) => /^(congelar|descarregar)/.test(c))).toEqual(["congelar:T2"]);
  });

  // Bug: o `tecla` do bot (navegador_tecla: letras, Backspace, Control+v) muda o campo como o `digitar`, mas não contava
  // como texto não enviado; a aba descarregava e o que ele escreveu se perdia. A digitação da pessoa já contava toda tecla.
  it("a tecla do bot também conta como texto não enviado: a aba congela, mas não descarrega", async () => {
    const z = zelador();
    const m = z.envolver(motorFalso());
    await m.abas(S);
    await m.tecla(S, "Control+v");
    await m.abaTrocar(S, "t2");
    await m.abas(S);
    agora += DESCARREGAR_APOS_MS;
    await z.zelar(m, S, LIVRE);
    expect(chamadas).toContain("congelar:T1");
    expect(chamadas).not.toContain("descarregar:T1");
  });

  // Bug (medido no Chromium 1255 pelo motor de verdade): o `tab` ainda mostra a URL de antes por ~0,5 s depois do
  // Page.navigate do descarte. O varredor lista as abas logo depois da volta que mexeu; essa lista atrasada passava a
  // aba por "navegada por alguém" (viva), e a lista seguinte, já em about:blank, gravava about:blank no lugar da URL.
  it("a lista atrasada logo depois do descarte (ainda na URL de antes) não perde a URL guardada", async () => {
    const z = zelador();
    const base = motorFalso();
    const m = z.envolver({ ...base, descarregarAba: async (_s: SessaoNavegador, alvo: string) => { chamadas.push(`descarregar:${alvo}`); return true; } } as MotorNavegador);
    await z.zelar(m, S, LIVRE);
    agora += DESCARREGAR_APOS_MS;
    expect(await z.zelar(m, S, LIVRE)).toMatchObject({ mexeu: true });
    await m.abas(S);
    // O stream atrasado também ainda mostra a URL de antes: a aba aparece dormindo, não viva.
    expect(z.sobrepor("bot-a", abas).abas.find((a) => a.id === "t2")).toMatchObject({ url: "https://site.com/2", dormindo: "descarregada" });
    // A navegação chega.
    abas[1]!.url = "about:blank";
    abas[1]!.titulo = "about:blank";
    expect(z.cicloDe("bot-a", "t2")).toBe("descarregada");
    expect((await m.abas(S)).find((a) => a.id === "t2")).toMatchObject({ url: "https://site.com/2", titulo: "Página 2", dormindo: "descarregada" });
    expect(z.sobrepor("bot-a", abas).abas.find((a) => a.id === "t2")).toMatchObject({ url: "https://site.com/2", dormindo: "descarregada" });
    await m.abaTrocar(S, "t2");
    expect(chamadas.at(-1)).toBe("abrir:https://site.com/2");
  });
});


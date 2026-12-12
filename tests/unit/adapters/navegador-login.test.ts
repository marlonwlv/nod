import { beforeEach, describe, expect, it, vi } from "vitest";
import { abaParaLog, AVISO_SEM_TOUCH_ID, CHROME_NAO_BASTOU, CHROME_SEM_SESSAO, COOKIES_APLICADOS, CONFIRME_NO_MAC, criarNavegadores, DO_CHROME, DO_CHROME_SEM_CONFIRMAR, fraseDaMaquina, JS_SINAL_DE_SESSAO, SESSAO_PRESA, TROUXE_DO_CHROME, type OpcoesNavegadores } from "../../../src/adapters/fundo/navegadores.ts";
import type { MacDaPessoa } from "../../../src/adapters/navegador/mac-da-pessoa.ts";
import type { MotorNavegador, RefLida } from "../../../src/adapters/navegador/motor-agent-browser.ts";
import { FalhaNavegador, SELETOR_CAMPO } from "../../../src/adapters/navegador/motor-agent-browser.ts";
import { FERRAMENTAS_NAVEGADOR_DIRETAS } from "../../../src/contracts/ferramentas-navegador.ts";
import type { EntradaNavegador, VistaNavegador } from "../../../src/contracts/navegador-do-bot.ts";
import { SEM_LIBERACOES, type LiberacoesNavegador } from "../../../src/domain/navegador-aprovacao.ts";
import { DIGITADO_DURA_MS, googleRecusouOLogin, MOTIVO_SEM_MAC } from "../../../src/domain/navegador-cofre.ts";
import type { ElementoNaPagina } from "../../../src/domain/navegador-ensinar.ts";
import { MARLON } from "../use-cases/deps-l5.ts";
import type { ZeladorRecursos } from "../../../src/adapters/navegador/zelador-recursos.ts";
import type { SituacaoChrome } from "../../../src/domain/navegador-watchdog.ts";

/**
 * O login com cofre, o código por SMS, a oferta de guardar e a aprovação completa do navegador do bot (ADR-190, L e A;
 * ADR-177), no portão com um motor e um Mac falsos. O teste do segredo junta TUDO o que o portão gravou ou mandou
 * (vistas, pedidos, retomadas, aprovações, trilha, log, respostas e os argumentos do motor) e procura a senha e o código:
 * eles só podem aparecer no `inserirTexto` (o relay que digita no campo), nunca em outro lugar.
 */
const logs = vi.hoisted(() => [] as unknown[][]);
vi.mock("../../../src/obs/log.ts", () => ({ log: (...a: unknown[]) => { logs.push(a); } }));

const A = "00000000-0000-4000-8000-00000000000a";
const LOGIN_ID = "00000000-0000-4000-8000-0000000000e1";
const MAC = "00000000-0000-4000-8000-0000000000c1";
const SENHA = "Segredo#Itau-2026";
const CODIGO = "918273";
const T0 = 1_700_000_000_000;

let agora: number;
let chamadas: { op: string; args: unknown[] }[];
let urlAgora: string;
let leitura: { url: string; arvore: string; refs: Record<string, RefLida> };
let campos: { usuario: boolean; senha: boolean; codigo: boolean };
let textoDaPagina: string;
let elemento: ElementoNaPagina | null;
let trilha: unknown[];
let decisoes: Map<string, { estado: string }>;
let aprovacoes: { resumo?: string; itens: { texto: string; destino: { argumentos: Record<string, unknown> } }[] }[];
let pedidosAPessoa: { texto: string }[];
let retomadas: { decisaoId: string; texto: string }[];
let vistas: VistaNavegador[];
let liberacoes: LiberacoesNavegador;
let gravadas: LiberacoesNavegador[];
let cofreCriados: { site: string; usuario: string; senhaCifrada: string }[];
let respostas: unknown[];
let mac: { ligado: boolean; lista: Awaited<ReturnType<MacDaPessoa["listar"]>>; chamadas: { op: string; args: unknown[] }[]; touch: "confirmado" | "recusado"; falhaLer: FalhaNavegador | null; cookies: { name: string; value: string; domain: string; path: string; expires: number; secure: boolean; httpOnly: boolean; sameSite: "Lax" }[] };
let lugarMac: boolean;
/** QA-203: o login do Itaú apagado na tela Cofre depois que o cartão montou as opções. */
let loginApagado: boolean;
/** XUM-82: o sinal de sessão que a página mostra (JS_SINAL_DE_SESSAO) e o que o recarregar faz com a página. */
let sinalSessao: boolean;
let aoRecarregar: (() => void) | null;
/** Revisão do XUM-82: segura uma operação do motor (a corrida entre duas puxadas do Chrome). */
let antesDe: Record<string, () => Promise<void>>;
/** XUM-82: a página depois do recarregar mostra a conta aberta (fora do login, sem campos, com "Sair"). */
const ficaLogado = (url = "https://www.itau.com.br/conta") => () => { urlAgora = url; campos = { usuario: false, senha: false, codigo: false }; sinalSessao = true; };

const motor: MotorNavegador = new Proxy({} as MotorNavegador, {
  get(_t, op: string) {
    if (op === "lugar") return { tipo: "nod" };
    return async (...args: unknown[]) => {
      const segurar = antesDe[op];
      if (segurar) await segurar();
      chamadas.push({ op, args: args.slice(1) });
      switch (op) {
        case "abrir": urlAgora = String(args[1]); return { url: urlAgora, titulo: "Itaú" };
        case "ler": return { ...leitura, url: urlAgora };
        case "snapshot": return { ...leitura, url: urlAgora, snapshotId: "snap-1", navigationGeneration: 1, viewport: { w: 1280, h: 720 }, dialogos: [], jpeg: "" };
        case "url": return urlAgora;
        case "abas": return [{ id: "t1", titulo: "Itaú", url: urlAgora, ativa: true }];
        case "camposDeLogin": return campos;
        case "texto": return textoDaPagina;
        case "obter": return args[1] === "caixa" ? { x: 10, y: 20, w: 120, h: 40 } : args[1] === "titulo" ? "WhatsApp" : null;
        case "descreverElemento": return elemento;
        case "focado": return { papel: "button", nome: "Entrar" };
        case "avaliar": return args[1] === JS_SINAL_DE_SESSAO ? sinalSessao : undefined;
        case "historico": if (args[1] === "recarregar") aoRecarregar?.(); return undefined;
        default: return undefined;
      }
    };
  },
});

const macFalso: MacDaPessoa = {
  maquina: () => (mac.ligado ? MAC : null),
  listar: async (...a) => { mac.chamadas.push({ op: "listar", args: a.slice(1) }); return mac.lista; },
  preencher: async (...a) => { mac.chamadas.push({ op: "preencher", args: a.slice(1) }); return { usuario: true, senha: true }; },
  ler: async (...a) => { mac.chamadas.push({ op: "ler", args: a.slice(1) }); if (mac.falhaLer) throw mac.falhaLer; return { usuario: "marlon@exemplo.com", senha: SENHA }; },
  guardar: async (...a) => { mac.chamadas.push({ op: "guardar", args: a.slice(1, 4) }); },
  cookies: async (...a) => { mac.chamadas.push({ op: "cookies", args: a.slice(1) }); return a[3] ? mac.cookies.length : mac.cookies; },
  touchId: async (...a) => { mac.chamadas.push({ op: "touchId", args: a.slice(1) }); return mac.touch; },
};

const deps = () => ({
  escopo: MARLON,
  agora: () => agora,
  repos: {
    trilha: { registrar: async (t: unknown) => { trilha.push(t); } },
    turnos: { buscar: async (id: string) => ({ id, estado: "executando", agenteId: A, ownerId: MARLON.pessoaId, conversaId: "conversa-1", pararSolicitadoEm: null, motivoInterrupcao: null }), pedirInterrupcao: async () => {} },
    agentes: { buscar: async (id: string) => (id === A ? { id, ownerId: MARLON.pessoaId, modoAprovacao: "manual", soLeitura: false } : null), execucaoBloqueada: async () => false },
    navegadorPreferencias: {
      liberacoes: async () => liberacoes,
      gravar: async (_a: string, p: { liberacoes: LiberacoesNavegador }) => { gravadas.push(p.liberacoes); liberacoes = p.liberacoes; return { agenteId: A }; },
    },
    navegadorTarefas: { doAgente: async () => [] },
    cofreLogins: {
      listar: async () => [...(loginApagado ? [] : [{ id: LOGIN_ID, site: "itau.com.br", usuario: "marlon@exemplo.com", criadoEm: T0 }]), { id: "outro", site: "bradesco.com.br", usuario: "m", criadoEm: T0 }],
      paraPreencher: async (id: string) => (id === LOGIN_ID && !loginApagado ? { site: "itau.com.br", usuario: "marlon@exemplo.com", senhaCifrada: `c:${SENHA}` } : null),
      criar: async (l: { site: string; usuario: string; senhaCifrada: string }) => { cofreCriados.push(l); return { id: "novo", site: l.site, usuario: l.usuario, criadoEm: agora }; },
    },
    paradas: { ativa: async () => false },
    decisoes: { buscar: async (id: string) => decisoes.get(id) ?? null },
    events: { gravarComOutbox: async () => {} },
  },
});

function criar(o: Partial<OpcoesNavegadores> = {}) {
  return criarNavegadores({
    dentro: async <T>(_e: unknown, fn: (d: never) => Promise<T>) => fn(deps() as never),
    motor: () => motor, cifrar: (s) => `c:${s}`, decifrar: (s) => s.slice(2), agora: () => agora,
    aoMudar: (_e, v) => { vistas.push(v); },
    retomarPedido: async (_e, decisaoId, texto) => { retomadas.push({ decisaoId, texto }); decisoes.set(decisaoId, { estado: "respondida" }); },
    pedirAprovacao: (async (_d: unknown, input: (typeof aprovacoes)[number]) => {
      aprovacoes.push(input);
      const id = `decisao-${aprovacoes.length}`;
      decisoes.set(id, { estado: "pendente" });
      return { data: { estado: "pendente", decisao_id: id, instrucao: "encerre o turno" }, events: [] };
    }) as never,
    pedirAPessoa: (async (_d: unknown, input: { texto: string }) => {
      pedidosAPessoa.push({ texto: input.texto });
      const id = `pedido-${pedidosAPessoa.length}`;
      decisoes.set(id, { estado: "pendente" });
      return { data: { estado: "pendente", decisao_id: id, instrucao: "encerre o turno" }, events: [] };
    }) as never,
    mac: macFalso,
    maquinaDoLugar: () => (lugarMac ? MAC : null),
    ...o,
  });
}

const plano = (ferramentas = [...Object.keys(FERRAMENTAS_NAVEGADOR_DIRETAS)]) => ({
  tenantId: MARLON.tenantId, turnoId: "turno-a", agenteId: A, conversaId: "conversa-1", expiraEm: Number.MAX_SAFE_INTEGER, confiancaEntrada: "confiavel",
  autoria: { conta_de_execucao: MARLON.pessoaId, sob_procuracao_de: null },
  catalogo: { ferramentas: ferramentas.map((nome) => ({ nome, origem: "navegador" })) },
}) as never;
const corpo = (r: unknown) => JSON.parse((r as { conteudo: string }).conteudo) as Record<string, unknown>;

async function chamar(n: ReturnType<typeof criar>, nome: string, args: unknown) {
  const r = await n.chamar(MARLON, plano(), nome, args);
  respostas.push(r);
  return r;
}

/** A página de login do Itaú aberta e o cartão de login pedido. */
async function noLoginDoItau(n: ReturnType<typeof criar>) {
  await chamar(n, "navegador_abrir", { url: "https://www.itau.com.br/login" });
  await chamar(n, "navegador_entrar", { site: "Itaú", motivo: "baixar a fatura de novembro" });
  return "pedido-1";
}

/** Tudo o que o portão gravou ou mandou, menos a digitação do relay (onde o segredo TEM de ir). */
function tudoQueSaiu(): string {
  const doMotor = chamadas.filter((c) => c.op !== "inserirTexto");
  return JSON.stringify({ vistas, pedidosAPessoa, retomadas, aprovacoes, trilha, logs, respostas, doMotor, mac: mac.chamadas.filter((c) => c.op !== "guardar") });
}

beforeEach(() => {
  agora = T0;
  chamadas = [];
  urlAgora = "about:blank";
  leitura = { url: "https://web.whatsapp.com/", arvore: '- button "Enviar" [ref=e1]\n- button "Pagar R$ 3.780" [ref=e2]', refs: { e1: { papel: "button", nome: "Enviar" }, e2: { papel: "button", nome: "Pagar R$ 3.780" } } };
  campos = { usuario: true, senha: true, codigo: false };
  textoDaPagina = "Conversa com Pedro Álvares";
  elemento = null;
  trilha = [];
  decisoes = new Map();
  aprovacoes = [];
  pedidosAPessoa = [];
  retomadas = [];
  vistas = [];
  liberacoes = SEM_LIBERACOES;
  gravadas = [];
  cofreCriados = [];
  respostas = [];
  logs.length = 0;
  mac = { ligado: true, lista: [{ fonte: "1password", ref: "op://v1/i1/password", rotulo: "Itaú · marlon@…", disponivel: true }], chamadas: [], touch: "confirmado", falhaLer: null, cookies: [{ name: "sessao", value: "abc", domain: ".itau.com.br", path: "/", expires: -1, secure: true, httpOnly: true, sameSite: "Lax" }] };
  lugarMac = false;
  loginApagado = false;
  sinalSessao = false;
  aoRecarregar = null;
  antesDe = {};
});

describe("L1: o cartão de login monta as opções sem segredo", () => {
  it("1Password primeiro, depois o cofre do nod do mesmo site (nunca o de outro), e o Chrome com o Mac ligado", async () => {
    const n = criar();
    await noLoginDoItau(n);
    expect(mac.chamadas).toEqual([{ op: "listar", args: [A, "www.itau.com.br"] }]);
    expect(n.vista(MARLON, A)).toMatchObject({ controle: "pessoa", pedido: {
      tipo: "login", decisaoId: "pedido-1", site: "Itaú", etapa: "escolher", erro: null, podeTrazerDoChrome: true,
      opcoes: [{ fonte: "1password", ref: "op://v1/i1/password", rotulo: "Itaú · marlon@…", disponivel: true }, { fonte: "nod", ref: LOGIN_ID, rotulo: "itau.com.br · marlon@…", disponivel: true }],
    } });
    expect(pedidosAPessoa[0]!.texto).toContain("não passa por mim");
  });

  it("com o Mac desligado o cofre do nod vem primeiro e o 1Password visto antes fica cinza, sem o Chrome", async () => {
    const n = criar();
    await noLoginDoItau(n);
    decisoes.set("pedido-1", { estado: "respondida" });
    mac.ligado = false;
    await chamar(n, "navegador_entrar", { site: "Itaú", motivo: "de novo" });
    const p = n.vista(MARLON, A)!.pedido;
    expect(p).toMatchObject({ tipo: "login", podeTrazerDoChrome: false, opcoes: [{ fonte: "nod", disponivel: true }, { fonte: "1password", disponivel: false, motivoIndisponivel: MOTIVO_SEM_MAC }] });
  });

  it("sem cofre nenhum: só o cofre do nod do site (a web mostra 'Entrar eu mesmo' como principal se nada vier)", async () => {
    const n = criar({ mac: undefined });
    await chamar(n, "navegador_abrir", { url: "https://www.exemplo.com/" });
    await chamar(n, "navegador_entrar", { site: "exemplo.com", motivo: "x" });
    expect(n.vista(MARLON, A)!.pedido).toMatchObject({ tipo: "login", opcoes: [], podeTrazerDoChrome: false });
  });
});


/**
 * XUM-69: a ordem entre a trava do segredo (a vista com segredoNaPagina) e a digitação no campo (inserirTexto). O e2e no
 * Chromium real mostrou quadros do meio da digitação com o código na tela: a trava tem de vir ANTES.
 */
function ordemTravaDigita(): string[] {
  const ordem: string[] = [];
  const pushVista = vistas.push.bind(vistas);
  vistas.push = (...v: VistaNavegador[]) => { for (const x of v) if (x.segredoNaPagina && !ordem.includes("trava")) ordem.push("trava"); return pushVista(...v); };
  const pushChamada = chamadas.push.bind(chamadas);
  chamadas.push = (...c: { op: string; args: unknown[] }[]) => { for (const x of c) if (x.op === "inserirTexto") ordem.push("digita"); return pushChamada(...c); };
  return ordem;
}

describe("L3: preencher sem o bot ver", () => {
  it("QA-203: login apagado do cofre com o cartão aberto — a opção sai do cartão, que diz por quê; nada é digitado", async () => {
    const n = criar();
    const decisao = await noLoginDoItau(n);
    loginApagado = true;
    const e = await n.escolherLogin(MARLON, A, decisao, { fonte: "nod", ref: LOGIN_ID }).catch((x: unknown) => x);
    expect(e).toMatchObject({ codigo: "estado_invalido", cause: "login_saiu" });
    expect(n.vista(MARLON, A)).toMatchObject({ controle: "pessoa", pedido: { tipo: "login", decisaoId: decisao, etapa: "escolher", erro: expect.stringContaining("saiu do cofre"), opcoes: [{ fonte: "1password" }] } });
    expect(JSON.stringify(n.vista(MARLON, A)!.pedido)).not.toContain(LOGIN_ID);
    expect(ops()).not.toContain("inserirTexto");
    expect(retomadas).toEqual([]);
  });

  it("cofre do nod: o servidor decifra e digita pelo relay; a senha não aparece em mais nada; a página trava", async () => {
    const n = criar();
    const decisao = await noLoginDoItau(n);
    const r = await n.escolherLogin(MARLON, A, decisao, { fonte: "nod", ref: LOGIN_ID });
    respostas.push(r);
    expect(r.aviso).toBeNull();
    const digitou = chamadas.filter((c) => c.op === "inserirTexto");
    expect(digitou).toEqual([{ op: "inserirTexto", args: [SELETOR_CAMPO.senha, SENHA] }]);
    expect(chamadas.find((c) => c.op === "preencher" && c.args[0] === SELETOR_CAMPO.usuario)?.args).toEqual([SELETOR_CAMPO.usuario, "marlon@exemplo.com"]);
    expect(ops()).not.toContain("clicar");
    expect(n.vista(MARLON, A)).toMatchObject({ controle: "bot", pedido: null, segredoNaPagina: true });
    expect(retomadas).toEqual([{ decisaoId: decisao, texto: expect.stringContaining("Login preenchido no itau.com.br") }]);
    // O bot volta e a leitura está travada até a página mudar.
    expect(corpo(await chamar(n, "navegador_ler", {}))).toMatchObject({ erro: "segredo_na_pagina" });
    expect(tudoQueSaiu()).not.toContain(SENHA);
  });

  it("XUM-69: a página trava antes de a senha do cofre do nod tocar o campo (nenhum quadro com a senha sai)", async () => {
    const n = criar();
    const decisao = await noLoginDoItau(n);
    const ordem = ordemTravaDigita();
    await n.escolherLogin(MARLON, A, decisao, { fonte: "nod", ref: LOGIN_ID });
    expect(ordem).toEqual(["trava", "digita"]);
    expect(n.vista(MARLON, A)!.segredoNaPagina).toBe(true);
  });

  it("1Password com o navegador no servidor: o Mac lê, o servidor digita; a resposta diz 'Confirme no seu Mac'", async () => {
    const n = criar();
    const decisao = await noLoginDoItau(n);
    const r = await n.escolherLogin(MARLON, A, decisao, { fonte: "1password", ref: "op://v1/i1/password" });
    respostas.push(r);
    expect(r).toMatchObject({ aviso: CONFIRME_NO_MAC, vista: { pedido: { etapa: "confirme_no_mac" } } });
    await n.esperarLogin(A);
    expect(mac.chamadas.at(-1)).toEqual({ op: "ler", args: [A, "1password", "op://v1/i1/password", "www.itau.com.br"] });
    expect(chamadas.filter((c) => c.op === "inserirTexto")).toEqual([{ op: "inserirTexto", args: [SELETOR_CAMPO.senha, SENHA] }]);
    expect(n.vista(MARLON, A)).toMatchObject({ pedido: null, segredoNaPagina: true });
    expect(tudoQueSaiu()).not.toContain(SENHA);
  });

  it("com o navegador no próprio Mac, o Mac preenche lá e o segredo nem passa pelo servidor", async () => {
    lugarMac = true;
    const n = criar({ lugarDe: async () => ({ tipo: "roda", lugar: { tipo: "mac", nome: "Mac" }, desvio: null }) });
    const decisao = await noLoginDoItau(n);
    await n.escolherLogin(MARLON, A, decisao, { fonte: "bitwarden", ref: "item-1" });
    await n.esperarLogin(A);
    expect(mac.chamadas.map((c) => c.op)).toEqual(["listar", "preencher"]);
    expect(chamadas.some((c) => c.op === "inserirTexto")).toBe(false);
    expect(n.vista(MARLON, A)).toMatchObject({ pedido: null, segredoNaPagina: true });
  });

  it("recusou no Mac: o cartão volta a escolher, com a frase; o bot continua esperando", async () => {
    mac.falhaLer = new FalhaNavegador("recusado", "cancelou");
    const n = criar();
    const decisao = await noLoginDoItau(n);
    await n.escolherLogin(MARLON, A, decisao, { fonte: "1password", ref: "op://v1/i1/password" });
    await n.esperarLogin(A);
    expect(n.vista(MARLON, A)).toMatchObject({ controle: "pessoa", pedido: { etapa: "escolher", erro: "Você não confirmou no Mac. Escolha de novo." } });
    expect(retomadas).toEqual([]);
  });

  // Regression: QA XUM-69 — a trava antes de preencher entrava antes da confirmação no Mac; recusada, a página ficava
  // travada (vista apagada para a pessoa, leitura recusada para o bot) sem segredo nenhum nela.
  // Found by /qa on 2026-12-09
  it.each([["servidor", false], ["Mac", true]] as const)("QA: recusou no Mac com o navegador no %s: nada foi digitado, a página não fica travada", async (_lugar, noMac) => {
    mac.falhaLer = new FalhaNavegador("recusado", "cancelou");
    lugarMac = noMac;
    const n = noMac ? criar({ lugarDe: async () => ({ tipo: "roda", lugar: { tipo: "mac", nome: "Mac" }, desvio: null }) }) : criar();
    if (noMac) macFalso.preencher = async (...a) => { mac.chamadas.push({ op: "preencher", args: a.slice(1) }); throw mac.falhaLer!; };
    try {
      const decisao = await noLoginDoItau(n);
      const r = await n.escolherLogin(MARLON, A, decisao, { fonte: "1password", ref: "op://v1/i1/password" });
      // Esperando a confirmação no Mac, nada secreto tocou a página ainda.
      if (!noMac) expect(r.vista.segredoNaPagina).toBe(false);
      await n.esperarLogin(A);
      expect(chamadas.some((c) => c.op === "inserirTexto")).toBe(false);
      expect(n.vista(MARLON, A)).toMatchObject({ segredoNaPagina: false, pedido: { etapa: "escolher" } });
    } finally {
      macFalso.preencher = async (...a) => { mac.chamadas.push({ op: "preencher", args: a.slice(1) }); return { usuario: true, senha: true }; };
    }
  });

  it("a página mudou de site depois do cartão: nada é preenchido; item de outro site nunca é usado", async () => {
    const n = criar();
    const decisao = await noLoginDoItau(n);
    urlAgora = "https://itau.com.br.golpe.com/login";
    await expect(n.escolherLogin(MARLON, A, decisao, { fonte: "nod", ref: LOGIN_ID })).rejects.toThrow("estado_invalido");
    expect(n.vista(MARLON, A)!.pedido).toMatchObject({ erro: "A página mudou de site. Peça o login de novo." });
    urlAgora = "https://www.itau.com.br/login";
    await expect(n.escolherLogin(MARLON, A, decisao, { fonte: "nod", ref: "outro" })).rejects.toThrow("nao_encontrado");
    expect(chamadas.some((c) => c.op === "inserirTexto")).toBe(false);
  });

  it("página só com o usuário (login em duas etapas): preenche o usuário, não trava e diz ao bot para avançar", async () => {
    campos = { usuario: true, senha: false, codigo: false };
    const n = criar();
    const decisao = await noLoginDoItau(n);
    await n.escolherLogin(MARLON, A, decisao, { fonte: "nod", ref: LOGIN_ID });
    expect(chamadas.some((c) => c.op === "inserirTexto")).toBe(false);
    expect(n.vista(MARLON, A)).toMatchObject({ segredoNaPagina: false, pedido: null });
    expect(retomadas[0]!.texto).toContain("Preenchi só o usuário");
  });

  it("a decisão já respondida não aceita outra escolha", async () => {
    const n = criar();
    const decisao = await noLoginDoItau(n);
    decisoes.set(decisao, { estado: "respondida" });
    await expect(n.escolherLogin(MARLON, A, decisao, { fonte: "nod", ref: LOGIN_ID })).rejects.toThrow("estado_invalido");
  });
});

describe("L1: trazer do meu Chrome", () => {
  it("navegador no servidor: os cookies do site vêm do Mac, entram pelo relay e a página recarrega", async () => {
    aoRecarregar = ficaLogado();
    const n = criar({ msConferirLogin: 0 });
    const decisao = await noLoginDoItau(n);
    expect((await n.escolherLogin(MARLON, A, decisao, "chrome")).aviso).toBe(CONFIRME_NO_MAC);
    await n.esperarLogin(A);
    expect(mac.chamadas.at(-1)).toEqual({ op: "cookies", args: [A, "www.itau.com.br", false] });
    expect(chamadas.find((c) => c.op === "definirCookies")?.args).toEqual([mac.cookies]);
    expect(chamadas.find((c) => c.op === "historico")?.args).toEqual(["recarregar"]);
    expect(retomadas[0]!.texto).toBe(DO_CHROME("itau.com.br", 1));
    expect(retomadas[0]!.texto).toContain("conferi");
  });

  it("XUM-82: cookies aplicados e a página ainda no login: nada de sucesso; o login passa à pessoa uma vez, na mesma página", async () => {
    const n = criar({ msConferirLogin: 0 });
    const decisao = await noLoginDoItau(n);
    await n.escolherLogin(MARLON, A, decisao, "chrome");
    await n.esperarLogin(A);
    expect(chamadas.find((c) => c.op === "definirCookies")).toBeTruthy();
    expect(retomadas).toEqual([]);
    const v = n.vista(MARLON, A)!;
    expect(v.controle).toBe("pessoa");
    expect(v.pedido).toMatchObject({ decisaoId: decisao, etapa: "eu_mesmo", erro: CHROME_NAO_BASTOU("itau.com.br") });
    // A página do login ficou (nenhum about:blank, nenhuma reabertura por cima).
    expect(chamadas.filter((c) => c.op === "abrir").map((c) => c.args[0])).toEqual(["https://www.itau.com.br/login"]);
    expect(JSON.stringify(retomadas) + JSON.stringify(vistas)).not.toContain("Trouxe do Chrome");
  });

  it("XUM-82: fora do login e sem campos, mas sem sinal de sessão: o bot ouve que não deu para confirmar", async () => {
    aoRecarregar = () => { urlAgora = "https://www.itau.com.br/inicio"; campos = { usuario: false, senha: false, codigo: false }; };
    const n = criar({ msConferirLogin: 0 });
    const decisao = await noLoginDoItau(n);
    await n.escolherLogin(MARLON, A, decisao, "chrome");
    await n.esperarLogin(A);
    expect(retomadas).toEqual([{ decisaoId: decisao, texto: DO_CHROME_SEM_CONFIRMAR("itau.com.br", 1) }]);
    expect(retomadas[0]!.texto).toContain("Não diga que entrou");
  });

  it("XUM-82 (P1): Google/Workspace não copia sessão: nada sai do Chrome e a pessoa entra uma vez, com o porquê", async () => {
    const n = criar({ msConferirLogin: 0 });
    await chamar(n, "navegador_abrir", { url: "https://admin.google.com/" });
    urlAgora = "https://accounts.google.com/v3/signin/challenge/pwd";
    await chamar(n, "navegador_abrir", { url: "https://admin.google.com/" });
    await chamar(n, "navegador_entrar", { site: "admin.google.com", motivo: "conferir os usuários" });
    const decisao = "pedido-1";
    expect((await n.escolherLogin(MARLON, A, decisao, "chrome")).aviso).toBeNull();
    expect(mac.chamadas.filter((c) => c.op === "cookies")).toEqual([]);
    expect(n.vista(MARLON, A)!.pedido).toMatchObject({ etapa: "eu_mesmo", erro: SESSAO_PRESA("admin.google.com") });
    expect(n.vista(MARLON, A)!.controle).toBe("pessoa");
  });

  it("navegador no Mac: os cookies vão direto para ele; sem sessão no Chrome, o cartão diz", async () => {
    lugarMac = true;
    mac.cookies = [];
    const n = criar({ lugarDe: async () => ({ tipo: "roda", lugar: { tipo: "mac", nome: "Mac" }, desvio: null }) });
    const decisao = await noLoginDoItau(n);
    await n.escolherLogin(MARLON, A, decisao, "chrome");
    await n.esperarLogin(A);
    expect(mac.chamadas.at(-1)).toEqual({ op: "cookies", args: [A, "www.itau.com.br", true] });
    expect(n.vista(MARLON, A)!.pedido).toMatchObject({ etapa: "escolher", erro: "O seu Chrome não tem uma sessão deste site.", chromeSemSessao: true });
  });

  it("sem o Mac ligado não há Chrome nem 1Password", async () => {
    const n = criar();
    const decisao = await noLoginDoItau(n);
    mac.ligado = false;
    await expect(n.escolherLogin(MARLON, A, decisao, "chrome")).rejects.toThrow("estado_invalido");
    await expect(n.escolherLogin(MARLON, A, decisao, { fonte: "1password", ref: "" })).rejects.toThrow("estado_invalido");
  });
});

describe("2026-11-23: trazer do meu Chrome pelo ⋯ e na recusa do Google", () => {
  const REJEITADO = "https://accounts.google.com/v3/signin/rejected?continue=https%3A%2F%2Fwww.linkedin.com&flowName=GlifWebSignIn";

  it("a tela de recusa do Google é reconhecida só nela", () => {
    expect(googleRecusouOLogin(REJEITADO)).toBe(true);
    expect(googleRecusouOLogin("https://accounts.google.com/signin/rejected")).toBe(true);
    expect(googleRecusouOLogin("https://accounts.google.com/v3/signin/identifier?x=1")).toBe(false);
    expect(googleRecusouOLogin("https://evil.com/accounts.google.com/v3/signin/rejected")).toBe(false);
    expect(googleRecusouOLogin("https://accounts.google.com.evil.com/v3/signin/rejected")).toBe(false);
  });

  it("o bot cai na recusa: a vista guarda o site de origem, o bot ouve para não contornar e a pessoa traz do Chrome", async () => {
    mac.cookies = [{ name: "li_at", value: "x", domain: ".linkedin.com", path: "/", expires: -1, secure: true, httpOnly: true, sameSite: "Lax" }];
    campos = { usuario: false, senha: false, codigo: false };
    sinalSessao = true;
    const n = criar({ msConferirLogin: 0 });
    await chamar(n, "navegador_abrir", { url: "https://www.linkedin.com/login" });
    const r = corpo(await chamar(n, "navegador_abrir", { url: REJEITADO }));
    expect(String(r.instrucao)).toContain("não tente de novo nem contorne");
    expect(String(r.instrucao)).toContain("linkedin.com");
    expect(n.vista(MARLON, A)!.googleRecusou).toEqual({ site: "www.linkedin.com" });
    const t = await n.trazerDoChrome(MARLON, A);
    expect(mac.chamadas.at(-1)).toEqual({ op: "cookies", args: [A, "www.linkedin.com", false] });
    expect(chamadas.find((c) => c.op === "definirCookies")?.args).toEqual([mac.cookies]);
    // A página de agora era a do Google: o navegador vai ao site, já com a sessão (e a recusa sai da vista).
    expect(chamadas.filter((c) => c.op === "abrir").at(-1)?.args[0]).toBe("https://www.linkedin.com/");
    expect(t).toMatchObject({ trazidos: 1, aviso: TROUXE_DO_CHROME("linkedin.com") });
    expect(n.vista(MARLON, A)!.googleRecusou).toBeNull();
  });

  it("pelo ⋯ no site da aba: recarrega; um pedido de login aberto fecha com a frase do Chrome e o bot segue", async () => {
    aoRecarregar = ficaLogado();
    const n = criar({ msConferirLogin: 0 });
    const decisao = await noLoginDoItau(n);
    const t = await n.trazerDoChrome(MARLON, A);
    expect(mac.chamadas.at(-1)).toEqual({ op: "cookies", args: [A, "www.itau.com.br", false] });
    expect(chamadas.find((c) => c.op === "historico")?.args).toEqual(["recarregar"]);
    expect(t).toMatchObject({ trazidos: 1, aviso: TROUXE_DO_CHROME("itau.com.br") });
    expect(retomadas).toEqual([{ decisaoId: decisao, texto: DO_CHROME("itau.com.br", 1) }]);
  });

  it("XUM-82: pelo ⋯ com a página ainda no login: o aviso não promete e o pedido aberto vira um controle humano", async () => {
    const n = criar({ msConferirLogin: 0 });
    const decisao = await noLoginDoItau(n);
    const t = await n.trazerDoChrome(MARLON, A);
    expect(t).toMatchObject({ trazidos: 1, aviso: CHROME_NAO_BASTOU("itau.com.br") });
    expect(retomadas).toEqual([]);
    expect(n.vista(MARLON, A)!.pedido).toMatchObject({ decisaoId: decisao, etapa: "eu_mesmo" });
    // Sem pedido aberto e sem sinal claro: só "aplicados", nunca "entrou".
    const n2 = criar({ msConferirLogin: 0 });
    await chamar(n2, "navegador_abrir", { url: "https://www.itau.com.br/" });
    campos = { usuario: false, senha: false, codigo: false };
    expect(await n2.trazerDoChrome(MARLON, A)).toMatchObject({ trazidos: 1, aviso: COOKIES_APLICADOS("itau.com.br") });
  });

  it("revisão do XUM-82: enquanto a página é conferida, outra puxada do Chrome ou outra escolha de login esperam (login_em_curso)", async () => {
    aoRecarregar = ficaLogado();
    const n = criar({ msConferirLogin: 0 });
    const decisao = await noLoginDoItau(n);
    let soltar!: () => void;
    let chegou!: () => void;
    const naConferencia = new Promise<void>((ok) => { chegou = ok; });
    let segurou = false;
    antesDe = { camposDeLogin: () => { if (segurou) return Promise.resolve(); segurou = true; chegou(); return new Promise<void>((ok) => { soltar = ok; }); } };
    const primeira = n.trazerDoChrome(MARLON, A);
    await naConferencia;
    await expect(n.trazerDoChrome(MARLON, A)).rejects.toMatchObject({ codigo: "estado_invalido", cause: "login_em_curso" });
    await expect(n.escolherLogin(MARLON, A, decisao, "eu_mesmo")).rejects.toMatchObject({ codigo: "estado_invalido", cause: "login_em_curso" });
    antesDe = {};
    soltar();
    expect(await primeira).toMatchObject({ trazidos: 1, aviso: TROUXE_DO_CHROME("itau.com.br") });
    expect(mac.chamadas.filter((c) => c.op === "cookies")).toHaveLength(1);
    expect(retomadas).toEqual([{ decisaoId: decisao, texto: DO_CHROME("itau.com.br", 1) }]);
    // Terminada a primeira, a trava sai.
    expect(n.vista(MARLON, A)).toBeTruthy();
    await expect(n.trazerDoChrome(MARLON, A)).resolves.toMatchObject({ trazidos: 1 });
  });

  it("sem sessão, com o Chrome que pede a extensão e com o aparelho desligado", async () => {
    const n = criar();
    await chamar(n, "navegador_abrir", { url: "https://www.itau.com.br/" });
    mac.cookies = [];
    expect(await n.trazerDoChrome(MARLON, A)).toMatchObject({ trazidos: 0, aviso: CHROME_SEM_SESSAO("itau.com.br") });
    const extensao = "instale a extensão do nod no seu Chrome e tente de novo";
    const n2 = criar({ mac: { ...macFalso, cookies: async () => { throw new FalhaNavegador("indisponivel", extensao); } } });
    await chamar(n2, "navegador_abrir", { url: "https://www.itau.com.br/" });
    expect(await n2.trazerDoChrome(MARLON, A)).toMatchObject({ trazidos: 0, aviso: fraseDaMaquina(extensao) });
    expect(fraseDaMaquina(extensao)).toBe("Instale a extensão do nod no seu Chrome e tente de novo.");
    mac.ligado = false;
    await expect(n.trazerDoChrome(MARLON, A)).rejects.toThrow("estado_invalido");
  });
});

describe("L5: entrar eu mesmo e a oferta de guardar", () => {
  const tecla = (t: string): EntradaNavegador => ({ t: "tecla", evento: "keyDown", tecla: t });
  const clique: EntradaNavegador = { t: "mouse", evento: "mousePressed", x: 10, y: 10 };
  const campoDeTexto: ElementoNaPagina = { papel: "textbox", nome: "", rotulo: "E-mail", tipo: "email", autocomplete: "username", editavel: true };
  const campoDeSenha: ElementoNaPagina = { papel: "textbox", nome: "", rotulo: "Senha", tipo: "password", autocomplete: "current-password", editavel: true };

  async function digitarLogin(n: ReturnType<typeof criar>) {
    elemento = campoDeTexto;
    await n.antesDaEntrada(MARLON, A, clique);
    for (const c of "ana@x.com") await n.antesDaEntrada(MARLON, A, tecla(c));
    elemento = campoDeSenha;
    await n.antesDaEntrada(MARLON, A, clique);
    await n.antesDaEntrada(MARLON, A, { t: "tecla", evento: "char", texto: SENHA });
  }

  it("o controle vai para a pessoa; depois de digitar e a página mudar, a vista oferece guardar; guardar no nod vai cifrado", async () => {
    const n = criar();
    const decisao = await noLoginDoItau(n);
    const r = await n.escolherLogin(MARLON, A, decisao, "eu_mesmo");
    expect(r.vista).toMatchObject({ controle: "pessoa", pedido: { tipo: "login", etapa: "eu_mesmo" } });
    await digitarLogin(n);
    expect(n.vista(MARLON, A)!.ofertaGuardar).toBeNull();
    // "Pronto, pode seguir" e a página muda (o stream manda a aba nova).
    await n.operar(MARLON, A, "resolver");
    n.doStream(MARLON, A, { abas: [{ id: "t1", titulo: "Itaú", url: "https://www.itau.com.br/conta", ativa: true }] });
    expect(n.vista(MARLON, A)!.ofertaGuardar).toEqual({ site: "itau.com.br", usuario: "ana@x.com", destinos: ["nod", "1password"], ate: T0 + DIGITADO_DURA_MS });
    await n.guardarLogin(MARLON, A, true, "nod");
    expect(cofreCriados).toEqual([{ site: "itau.com.br", usuario: "ana@x.com", senhaCifrada: `c:${SENHA}` }]);
    expect(n.vista(MARLON, A)!.ofertaGuardar).toBeNull();
    await expect(n.guardarLogin(MARLON, A, true, "nod")).rejects.toThrow("estado_invalido");
    // A oferta (com o usuário) está nas vistas; a senha nunca.
    expect(tudoQueSaiu()).not.toContain(SENHA);
  });

  it("guardar no 1Password vai pelo Mac; 'Não' descarta; depois de 5 min some sozinho", async () => {
    const n = criar();
    let decisao = await noLoginDoItau(n);
    await n.escolherLogin(MARLON, A, decisao, "eu_mesmo");
    await digitarLogin(n);
    n.doStream(MARLON, A, { abas: [{ id: "t1", titulo: "Itaú", url: "https://www.itau.com.br/conta", ativa: true }] });
    await n.guardarLogin(MARLON, A, true, "1password");
    expect(mac.chamadas.at(-1)).toEqual({ op: "guardar", args: [A, "1password", "itau.com.br"] });

    await n.operar(MARLON, A, "resolver");
    decisoes.set(decisao, { estado: "respondida" });
    urlAgora = "https://www.itau.com.br/login";
    await chamar(n, "navegador_entrar", { site: "Itaú", motivo: "de novo" });
    decisao = "pedido-2";
    await n.escolherLogin(MARLON, A, decisao, "eu_mesmo");
    await digitarLogin(n);
    n.doStream(MARLON, A, { abas: [{ id: "t1", titulo: "Itaú", url: "https://www.itau.com.br/conta2", ativa: true }] });
    await n.guardarLogin(MARLON, A, false, "nod");
    expect(n.vista(MARLON, A)!.ofertaGuardar).toBeNull();
    expect(cofreCriados).toEqual([]);

    await n.operar(MARLON, A, "resolver");
    decisoes.set(decisao, { estado: "respondida" });
    await chamar(n, "navegador_entrar", { site: "Itaú", motivo: "mais uma" });
    await n.escolherLogin(MARLON, A, "pedido-3", "eu_mesmo");
    await digitarLogin(n);
    n.doStream(MARLON, A, { abas: [{ id: "t1", titulo: "Itaú", url: "https://www.itau.com.br/conta3", ativa: true }] });
    agora += DIGITADO_DURA_MS + 1;
    await expect(n.guardarLogin(MARLON, A, true, "nod")).rejects.toThrow("estado_invalido");
    expect(n.vista(MARLON, A)!.ofertaGuardar).toBeNull();
  });

  // Bug de 02/12 (Marlon, Chico na Orgo): o daemon do agent-browser fechou o Chrome por ociosidade enquanto o cartão
  // esperava; o "Entrar eu mesmo" mostrava um Chrome novo em about:blank e o login nunca acontecia.
  it("o Chrome voltou em about:blank: 'Entrar eu mesmo' reabre a página do login e a pessoa entra nela", async () => {
    const n = criar();
    const decisao = await noLoginDoItau(n);
    urlAgora = "about:blank";
    chamadas = [];
    const r = await n.escolherLogin(MARLON, A, decisao, "eu_mesmo");
    expect(chamadas.find((c) => c.op === "abrir")?.args).toEqual(["https://www.itau.com.br/login"]);
    expect(r.vista).toMatchObject({ controle: "pessoa", pedido: { tipo: "login", etapa: "eu_mesmo" }, abas: [{ url: "https://www.itau.com.br/login" }] });
    // A oferta de guardar continua valendo: a página do login é a de quando a captura começou.
    await digitarLogin(n);
    n.doStream(MARLON, A, { abas: [{ id: "t1", titulo: "Itaú", url: "https://www.itau.com.br/conta", ativa: true }] });
    expect(n.vista(MARLON, A)!.ofertaGuardar).toMatchObject({ site: "itau.com.br", usuario: "ana@x.com" });
  });

  it("com a página do login (ou outra do SSO) na aba, 'Entrar eu mesmo' não navega", async () => {
    const n = criar();
    const decisao = await noLoginDoItau(n);
    urlAgora = "https://accounts.google.com/signin";
    chamadas = [];
    await n.escolherLogin(MARLON, A, decisao, "eu_mesmo");
    expect(chamadas.filter((c) => c.op === "abrir" || c.op === "abaTrocar")).toEqual([]);
  });

  it("esperando a pessoa, o nod cutuca o Chrome antes do daemon fechá-lo, e a aba perdida volta ao login", async () => {
    const n = criar({ manterVivoMs: 4 * 60_000 });
    await noLoginDoItau(n);
    chamadas = [];
    agora += 3 * 60_000;
    await n.pausarOciosos();
    expect(chamadas).toEqual([]);
    agora += 60_000;
    await n.pausarOciosos();
    expect(chamadas.map((c) => c.op)).toEqual(["abas"]);
    // O Chrome caiu mesmo assim (o Mac dormiu): a próxima cutucada traz a página do login de volta.
    urlAgora = "about:blank";
    chamadas = [];
    agora += 4 * 60_000;
    await n.pausarOciosos();
    expect(chamadas.find((c) => c.op === "abrir")?.args).toEqual(["https://www.itau.com.br/login"]);
    expect(n.vista(MARLON, A)).toMatchObject({ estado: "ao_vivo", controle: "pessoa", pedido: { tipo: "login" } });
    // Com a pessoa no controle (sem pedido), a cutucada é só a URL; com o bot trabalhando, nada.
    await n.operar(MARLON, A, "resolver");
    await n.operar(MARLON, A, "assumir");
    chamadas = [];
    agora += 4 * 60_000;
    await n.pausarOciosos();
    expect(chamadas.map((c) => c.op)).toEqual(["url"]);
  });

  it("código de uso único e cartão nunca são capturados como senha", async () => {
    const n = criar();
    await n.escolherLogin(MARLON, A, await noLoginDoItau(n), "eu_mesmo");
    elemento = { papel: "textbox", nome: "", rotulo: "Código de verificação", tipo: "text", autocomplete: "one-time-code", editavel: true };
    await n.antesDaEntrada(MARLON, A, clique);
    for (const c of CODIGO) await n.antesDaEntrada(MARLON, A, tecla(c));
    n.doStream(MARLON, A, { abas: [{ id: "t1", titulo: "Itaú", url: "https://www.itau.com.br/conta", ativa: true }] });
    expect(n.vista(MARLON, A)!.ofertaGuardar).toBeNull();
  });
});

describe("L4: o código por SMS", () => {
  it("o pedido com codigo não aceita texto no chat; o código vai direto ao campo e o pedido fecha com 'Código enviado'", async () => {
    campos = { usuario: false, senha: false, codigo: true };
    const n = criar();
    await chamar(n, "navegador_abrir", { url: "https://www.itau.com.br/token" });
    await chamar(n, "navegador_pedir_ajuda", { motivo: "o banco mandou um SMS", codigo: true });
    expect(n.vista(MARLON, A)!.pedido).toEqual({ tipo: "ajuda", decisaoId: "pedido-1", motivo: "o banco mandou um SMS", desafio: { tipo: "dois_fatores", detalhe: "campo_codigo", origem: "declarado" }, codigo: true });
    await expect(n.enviarCodigo(MARLON, A, "pedido-1", "12\n3")).rejects.toThrow("entrada_invalida");
    const v = await n.enviarCodigo(MARLON, A, "pedido-1", CODIGO);
    expect(chamadas.filter((c) => c.op === "inserirTexto")).toEqual([{ op: "inserirTexto", args: [SELETOR_CAMPO.codigo, CODIGO] }]);
    expect(v).toMatchObject({ controle: "bot", pedido: null, segredoNaPagina: true });
    expect(retomadas).toEqual([{ decisaoId: "pedido-1", texto: expect.stringMatching(/^Código enviado\./) }]);
    respostas.push(v);
    expect(tudoQueSaiu()).not.toContain(CODIGO);
    await expect(n.enviarCodigo(MARLON, A, "pedido-1", CODIGO)).rejects.toThrow("estado_invalido");
  });

  it("XUM-69: o código trava a página antes de ser digitado; se a digitação falha, a trava fica", async () => {
    campos = { usuario: false, senha: false, codigo: true };
    const n = criar();
    await chamar(n, "navegador_abrir", { url: "https://www.itau.com.br/token" });
    await chamar(n, "navegador_pedir_ajuda", { motivo: "SMS", tipo: "dois_fatores" });
    const ordem = ordemTravaDigita();
    await n.enviarCodigo(MARLON, A, "pedido-1", CODIGO);
    expect(ordem).toEqual(["trava", "digita"]);
  });

  it("XUM-60: um CAPTCHA aberto não aceita código; só o desafio dois_fatores digita na página", async () => {
    campos = { usuario: false, senha: false, codigo: true };
    const n = criar();
    await chamar(n, "navegador_abrir", { url: "https://www.itau.com.br/token" });
    await chamar(n, "navegador_pedir_ajuda", { motivo: "resolva o CAPTCHA", tipo: "captcha" });
    await expect(n.enviarCodigo(MARLON, A, "pedido-1", CODIGO)).rejects.toThrow("estado_invalido");
    expect(chamadas.filter((c) => c.op === "inserirTexto")).toEqual([]);
    expect(n.vista(MARLON, A)!.pedido).toMatchObject({ tipo: "ajuda", desafio: { tipo: "captcha" } });
  });

  it("sem campo de código claro, vai para o campo focado", async () => {
    campos = { usuario: false, senha: false, codigo: false };
    const n = criar();
    await chamar(n, "navegador_abrir", { url: "https://www.itau.com.br/token" });
    await chamar(n, "navegador_pedir_ajuda", { motivo: "SMS", codigo: true });
    await n.enviarCodigo(MARLON, A, "pedido-1", CODIGO);
    expect(chamadas.filter((c) => c.op === "inserirTexto")).toEqual([{ op: "inserirTexto", args: [null, CODIGO] }]);
  });
});

describe("A1: a aprovação no ponto sem volta, na vista e no Touch ID", () => {
  it("pagar leva a pergunta, o botão, a caixa e o Touch ID; aprovar passa pelo Touch ID antes de clicar", async () => {
    const n = criar();
    await chamar(n, "navegador_abrir", { url: "https://www.flytap.com/pagar" });
    await chamar(n, "navegador_ler", {});
    expect(await chamar(n, "navegador_clicar", { alvo: "@e2" })).toEqual({ aguardar: "decisao-1" });
    expect(n.vista(MARLON, A)!.pedido).toEqual({ tipo: "aprovacao", decisaoId: "decisao-1", pergunta: "Pagar R$ 3.780 no flytap.com?", botao: "Pagar R$ 3.780", classe: "pagar", touchId: true, avisoTouchId: null, caixa: { x: 10, y: 20, w: 120, h: 40 }, lembrar: null, citacao: null });
    const { acaoId, acao } = aprovacoes[0]!.itens[0]!.destino.argumentos as { acaoId: string; acao: string };
    mac.touch = "recusado";
    await expect(n.executarAprovado({ ...MARLON, agenteId: A, turnoId: "turno-a", acaoId, acao })).rejects.toThrow("nao_permitido");
    expect(mac.chamadas.at(-1)).toEqual({ op: "touchId", args: [A, "Pagar R$ 3.780 no flytap.com"] });
    expect(ops()).not.toContain("clicar");
    expect(JSON.parse(n.resultadoDaAcao(MARLON, acaoId)!)).toMatchObject({ erro: "touch_id_recusado" });
    mac.touch = "confirmado";
    await n.executarAprovado({ ...MARLON, agenteId: A, turnoId: "turno-a", acaoId, acao });
    expect(chamadas.find((c) => c.op === "clicar")?.args).toEqual(["@e2", false]);
  });

  it("sem o Mac: o cartão avisa que vai só pelo botão e aprovar clica sem Touch ID", async () => {
    mac.ligado = false;
    const n = criar({ mac: undefined });
    await chamar(n, "navegador_abrir", { url: "https://www.flytap.com/pagar" });
    await chamar(n, "navegador_ler", {});
    await chamar(n, "navegador_clicar", { alvo: "@e2" });
    expect(n.vista(MARLON, A)!.pedido).toMatchObject({ touchId: false, avisoTouchId: AVISO_SEM_TOUCH_ID });
  });
});

describe("o navegador no PC (2026-11-22): os textos dizem o PC e o Windows Hello", () => {
  it("com o PC ligado a vista diz pc; desligado, o aviso e a opção cinza falam do PC, não do Mac", async () => {
    let ligado = true;
    const pc: MacDaPessoa = { ...macFalso, maquina: () => (ligado ? MAC : null), aparelho: () => (ligado ? "pc" : null) };
    const n = criar({ mac: pc });
    await chamar(n, "navegador_abrir", { url: "https://www.flytap.com/pagar" });
    expect(n.vista(MARLON, A)).toMatchObject({ aparelho: "pc" });
    ligado = false;
    await chamar(n, "navegador_ler", {});
    await chamar(n, "navegador_clicar", { alvo: "@e2" });
    expect(n.vista(MARLON, A)!.pedido).toMatchObject({ touchId: false, avisoTouchId: "Seu PC está desligado: a confirmação vai só pelo botão, sem o Windows Hello." });
    expect(n.vista(MARLON, A)).toMatchObject({ aparelho: "pc" });
  });
});

describe("o PC oferece 'Trazer do meu Chrome' pela extensão do nod (2026-11-23)", () => {
  it("com o PC ligado, a opção vem junto dos cofres", async () => {
    const pc: MacDaPessoa = { ...macFalso, aparelho: () => "pc" };
    const n = criar({ mac: pc });
    await chamar(n, "navegador_abrir", { url: "https://www.itau.com.br/login" });
    await chamar(n, "navegador_entrar", { site: "itau.com.br", motivo: "ver a fatura" });
    expect(n.vista(MARLON, A)!.pedido).toMatchObject({ tipo: "login", podeTrazerDoChrome: true, opcoes: expect.arrayContaining([expect.objectContaining({ fonte: "1password" })]) });
  });
});

describe("A3: não perguntar de novo para o destino visto na página", () => {
  it("o destino que aparece na página leva o lembrar marcado; aprovado com 'sempre', o próximo envio para ele passa", async () => {
    const n = criar();
    await chamar(n, "navegador_abrir", { url: "https://web.whatsapp.com/" });
    await chamar(n, "navegador_ler", {});
    await chamar(n, "navegador_clicar", { alvo: "@e1", para: "Pedro" });
    expect(n.vista(MARLON, A)!.pedido).toMatchObject({ tipo: "aprovacao", classe: "enviar", lembrar: { padrao: true, texto: "Não perguntar de novo para Pedro" } });
    const { acaoId, acao } = aprovacoes[0]!.itens[0]!.destino.argumentos as { acaoId: string; acao: string };
    await n.executarAprovado({ ...MARLON, agenteId: A, turnoId: "turno-a", acaoId, acao, lembrar: true });
    expect(gravadas.at(-1)).toEqual({ pagar: [], enviar: [{ host: "web.whatsapp.com", destino: "Pedro" }] });
    chamadas = [];
    await chamar(n, "navegador_ler", {});
    expect(corpo(await chamar(n, "navegador_clicar", { alvo: "@e1", para: "pedro" }))).toMatchObject({ ok: true });
    expect(ops()).toContain("clicar");
  });

  it("destino que não está na página não oferece lembrar; dinheiro nunca oferece", async () => {
    const n = criar();
    await chamar(n, "navegador_abrir", { url: "https://web.whatsapp.com/" });
    await chamar(n, "navegador_ler", {});
    await chamar(n, "navegador_clicar", { alvo: "@e1", para: "Carla" });
    expect(n.vista(MARLON, A)!.pedido).toMatchObject({ lembrar: null });
    const { acaoId, acao } = aprovacoes[0]!.itens[0]!.destino.argumentos as { acaoId: string; acao: string };
    await n.executarAprovado({ ...MARLON, agenteId: A, turnoId: "turno-a", acaoId, acao, lembrar: true });
    expect(gravadas).toEqual([]);
    await chamar(n, "navegador_ler", {});
    await chamar(n, "navegador_clicar", { alvo: "@e2", para: "Pedro" });
    expect(n.vista(MARLON, A)!.pedido).toMatchObject({ classe: "pagar", lembrar: null });
  });
});

describe("A2: o combinado de antemão", () => {
  it("abre o cartão com o teto; 'Pode' passa pelo Touch ID e grava o teto; pagar dentro dele não pergunta, acima pergunta", async () => {
    const n = criar();
    await chamar(n, "navegador_abrir", { url: "https://www.flytap.com/" });
    const r = await chamar(n, "navegador_usar", { ferramenta: "navegador_combinar", argumentos: { site: "flytap.com", o_que: "1 passagem", ate_valor_centavos: 400_000 } });
    expect(r).toEqual({ aguardar: "decisao-1" });
    expect(aprovacoes[0]).toMatchObject({ resumo: "Com isso eu pago sem perguntar de novo, se o valor ficar dentro do limite.", itens: [{ texto: "Vou comprar em flytap.com: 1 passagem, até R$ 4.000" }] });
    expect(n.vista(MARLON, A)!.pedido).toEqual({ tipo: "combinar", decisaoId: "decisao-1", titulo: "Vou comprar em flytap.com: 1 passagem, até R$ 4.000", texto: "Com isso eu pago sem perguntar de novo, se o valor ficar dentro do limite.", sim: "Pode, até R$ 4.000", nao: "Me pergunte antes de pagar", touchId: true });
    const { acaoId, acao } = aprovacoes[0]!.itens[0]!.destino.argumentos as { acaoId: string; acao: string };
    await n.executarAprovado({ ...MARLON, agenteId: A, turnoId: "turno-a", acaoId, acao });
    expect(mac.chamadas.at(-1)?.op).toBe("touchId");
    expect(gravadas.at(-1)).toEqual({ pagar: [{ host: "flytap.com", ateCentavos: 400_000 }], enviar: [] });
    expect(n.vista(MARLON, A)).toMatchObject({ controle: "bot", pedido: null });
    await chamar(n, "navegador_ler", {});
    expect(corpo(await chamar(n, "navegador_clicar", { alvo: "@e2" }))).toMatchObject({ ok: true });
    leitura = { ...leitura, refs: { ...leitura.refs, e2: { papel: "button", nome: "Pagar R$ 4.100" } } };
    await chamar(n, "navegador_ler", {});
    expect(await chamar(n, "navegador_clicar", { alvo: "@e2" })).toEqual({ aguardar: "decisao-2" });
  });

  it("sem teto nem destino é recusado; 'Me pergunte antes' (recusar) não grava nada", async () => {
    const n = criar();
    expect(corpo(await chamar(n, "navegador_usar", { ferramenta: "navegador_combinar", argumentos: { site: "flytap.com", o_que: "x" } }))).toMatchObject({ erro: "combinado_incompleto" });
    expect(aprovacoes).toEqual([]);
    expect(gravadas).toEqual([]);
  });
});

const ops = () => chamadas.map((c) => c.op);

describe("XUM-34: cancelamento do login", () => {
  it("cookies que chegam depois da dispensa não são aplicados nem retomam o bot", async () => {
    let entregar!: (v: typeof mac.cookies) => void;
    const pendente = new Promise<typeof mac.cookies>((resolve) => { entregar = resolve; });
    const n = criar({ mac: { ...macFalso, cookies: async () => pendente } });
    const id = await noLoginDoItau(n);
    await n.escolherLogin(MARLON, A, id, "chrome");
    decisoes.set(id, { estado: "decidida" });
    n.pedidosDispensados(MARLON, [id]);
    await n.esperarLogin(A); // A espera foi encerrada, sem depender do aparelho responder.
    entregar([{ name: "session", value: "teste", domain: ".itau.com.br", path: "/", expires: -1, secure: true, httpOnly: true, sameSite: "Lax" }]);
    await vi.waitFor(() => expect(n.vista(MARLON, A)?.pedido).toBeNull());
    // A barreira do leitor termina antes da próxima volta do event loop.
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(chamadas.filter((x) => x.op === "definirCookies")).toHaveLength(0);
    expect(retomadas).toHaveLength(0);
    await expect(n.escolherLogin(MARLON, A, id, "eu_mesmo")).rejects.toMatchObject({ cause: "sem_pedido" });
  });
});

it("XUM-34: devolução depois da dispensa não vira login concluído e não fecha sessão", async () => {
  const n = criar();
  const id = await noLoginDoItau(n);
  await n.escolherLogin(MARLON, A, id, "eu_mesmo");
  decisoes.set(id, { estado: "decidida" });
  // O banco já confirmou; o callback de pós-commit ainda não chegou ao portão.
  await expect(n.operar(MARLON, A, "resolver")).rejects.toMatchObject({ cause: "sem_pedido" });
  n.pedidosDispensados(MARLON, [id]);
  expect(retomadas).toHaveLength(0);
  expect(chamadas.filter((x) => ["fechar", "definirCookies"].includes(x.op))).toHaveLength(0);
});

it("XUM-34: leitura do cofre atrasada não preenche depois da dispensa", async () => {
  let entregar!: (v: { usuario: string; senha: string }) => void;
  const pendente = new Promise<{ usuario: string; senha: string }>((resolve) => { entregar = resolve; });
  const n = criar({ mac: { ...macFalso, ler: async () => pendente } });
  const id = await noLoginDoItau(n);
  await n.escolherLogin(MARLON, A, id, { fonte: "1password", ref: "item" });
  decisoes.set(id, { estado: "decidida" });
  n.pedidosDispensados(MARLON, [id]);
  entregar({ usuario: "teste", senha: "teste" });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(chamadas.filter((x) => ["preencher", "inserirTexto"].includes(x.op))).toHaveLength(0);
  expect(retomadas).toHaveLength(0);
});

// QA do PR #527 (2026-12-09): o mutante que tirava o login em curso da situação do Chrome sobrevivia. Com a sessão vindo do
// Chrome da pessoa (sem pedido aberto e com o controle no bot), o zelador de recursos não mexe nem pausa.
describe("revisão do XUM-82: o evento navegador_desconectou", () => {
  it("a aba ativa vai ao log só como host (http) ou esquema; nunca caminho, query ou o texto de um data:", () => {
    expect(abaParaLog("https://app.exemplo.com/conta?token=abc#x")).toBe("app.exemplo.com");
    expect(abaParaLog("about:blank")).toBe("about:blank");
    expect(abaParaLog("file:///Users/fulano/Documentos/extrato.pdf")).toBe("file:");
    expect(abaParaLog("data:text/html,<h1>Saldo 3.780</h1>")).toBe("data:");
    expect(abaParaLog("chrome-extension://abcdef/pagina.html")).toBe("chrome-extension:");
    expect(abaParaLog("")).toBe("");
  });

  it("a queda no meio da ferramenta vira UM evento com target, geração, aba ativa e motivo, sem a URL nem o detalhe", async () => {
    const n = criar();
    urlAgora = "file:///Users/fulano/Documentos/extrato.html";
    await chamar(n, "navegador_ler", {});
    logs.length = 0;
    const cair = async () => { throw new FalhaNavegador("indisponivel", "a máquina não está conectada: Saldo 3.780 na tela"); };
    antesDe = { ler: cair, snapshot: cair };
    const r = corpo(await chamar(n, "navegador_ler", {}));
    expect(r).toMatchObject({ erro: "indisponivel" });
    const eventos = logs.filter((l) => l[1] === "navegador_desconectou");
    expect(eventos).toHaveLength(1);
    const campos = eventos[0]![2] as Record<string, unknown>;
    expect(campos).toMatchObject({ agente_id: A, ferramenta: "navegador_ler", aba_ativa_host: "file:", motivo: "maquina_sem_presenca" });
    expect(Object.keys(campos)).toEqual(expect.arrayContaining(["target_id", "geracao", "aba"]));
    expect(JSON.stringify(eventos)).not.toContain("fulano");
    expect(JSON.stringify(eventos)).not.toContain("Saldo");
  });
});

it("XUM-67: com o login em curso (trazer do Chrome), o zelador vê a pessoa no Chrome", async () => {
  const situacoes: SituacaoChrome[] = [];
  const zelador: ZeladorRecursos = {
    envolver: (m) => m, esquecer: () => {}, cicloDe: () => null, marcarTexto: () => {}, sobrepor: (_id, abas) => ({ abas: [...abas], acordar: false }),
    zelar: async (_m, _s, sit) => { situacoes.push(sit); return { acao: "nada", saude: null, mexeu: false }; },
  };
  let entregar!: (v: typeof mac.cookies) => void;
  const pendente = new Promise<typeof mac.cookies>((resolve) => { entregar = resolve; });
  const n = criar({ zelador, mac: { ...macFalso, cookies: async () => pendente } });
  await chamar(n, "navegador_abrir", { url: "https://www.itau.com.br/" });
  const trazendo = n.trazerDoChrome(MARLON, A);
  await vi.waitFor(() => expect(n.vista(MARLON, A)).toMatchObject({ pedido: null, controle: "bot" }));
  await n.pausarOciosos();
  expect(situacoes.at(-1)).toMatchObject({ comPessoa: true });
  entregar([]);
  await trazendo;
  await n.pausarOciosos();
  expect(situacoes.at(-1)).toMatchObject({ comPessoa: false });
});


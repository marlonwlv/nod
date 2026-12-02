import { describe, expect, it, vi } from "vitest";
import type { SeletorDto, WorkspaceNoSeletorDto } from "../../../src/contracts/workspace-time.ts";
import { ErroApi } from "../../../web/lib/erro-api.ts";
import { contaAtual, convitesAbertos, criarWorkspaces, ESPERA_DO_ANEL_MS, lerEmails, temPonto, workspaceAtual, type ApiDosWorkspaces } from "../../../web/lib/workspaces.ts";
import { enderecoDoNome, fraseDoEndereco, htmlSeletor, htmlTopoDoWorkspace, htmlVoltarParaContas } from "../../../web/telas/seletor-workspace.ts";

/**
 * ADA-252 (Paper 00-componentes 05–09, 11, 21, 22; 252 J1): o nome do workspace no topo da barra, o seletor e a troca.
 */
const AGORA = Date.UTC(2026, 11, 1, 15);
const ws = (nome: string, o: Partial<WorkspaceNoSeletorDto> = {}): WorkspaceNoSeletorDto => ({ tenantId: `t-${nome}`, nome, pessoal: false, papel: "membro", atual: false, pedidos: 0, ...o });
const seletor = (o: Partial<SeletorDto> = {}): SeletorDto => ({
  contas: [{ email: "marlon@exemplo.com", atual: true, expirada: false, workspaces: [ws("Leapy", { papel: "dono", atual: true }), ws("Pessoal", { pessoal: true, papel: "dono" })], convites: [] }],
  podeAdicionarConta: true,
  ...o,
});
const textos = (html: string, sel: string): string[] => [...html.matchAll(new RegExp(`${sel}[^>]*>(?:<svg[^]*?</svg>)?<span class="ws-item-nome">([^<]+)`, "g"))].map((m) => m[1] ?? "");

describe("o seletor (06, 07, 08, 09, 22)", () => {
  it("dono no Leapy: Convidar, Pessoas e Ajustes; o e-mail da conta; ✓ no atual; Criar e Adicionar conta", () => {
    const h = htmlSeletor(seletor(), { agora: AGORA, ocupado: null, trocando: null });
    expect(textos(h, 'data-ws="(?:convidar|pessoas|ajustes|criar|adicionar-conta)"')).toEqual(["Convidar pessoas", "Pessoas", "Ajustes", "Criar workspace", "Adicionar conta"]);
    expect(h).toContain('<div class="ws-conta" role="presentation">marlon@exemplo.com</div>');
    expect(h).toMatch(/aria-checked="true"[^>]*data-tenant="t-Leapy"/);
    expect(h).toMatch(/aria-checked="false"[^>]*data-tenant="t-Pessoal"/);
  });

  it("membro (07) e no Pessoal (08): só Ajustes no topo", () => {
    const membro = seletor({ contas: [{ email: "rafa@exemplo.com", atual: true, expirada: false, workspaces: [ws("Leapy", { atual: true })], convites: [] }] });
    expect(htmlSeletor(membro, { agora: AGORA, ocupado: null, trocando: null })).not.toContain('data-ws="convidar"');
    const pessoal = seletor({ contas: [{ email: "m@exemplo.com", atual: true, expirada: false, workspaces: [ws("Pessoal", { pessoal: true, papel: "dono", atual: true })], convites: [] }] });
    const h = htmlSeletor(pessoal, { agora: AGORA, ocupado: null, trocando: null });
    expect(h).not.toContain('data-ws="pessoas"');
    expect(h).toContain('data-ws="ajustes" data-pessoal="true"');
  });

  it("duas contas (09): o workspace da outra conta leva o e-mail dela; o Pessoal de cada uma se distingue pelo cabeçalho", () => {
    const s = seletor();
    s.contas.push({ email: "marlon@gmail.example", atual: false, expirada: false, workspaces: [ws("Pessoal", { tenantId: "t-p2", pessoal: true, papel: "dono" })], convites: [] });
    const h = htmlSeletor(s, { agora: AGORA, ocupado: null, trocando: null });
    expect(h).toContain('data-tenant="t-p2" data-nome="Pessoal" data-conta="marlon@gmail.example"');
    expect(h).toContain('aria-label="Pessoal (marlon@gmail.example)"');
    expect(h.match(/class="ws-conta"/g)).toHaveLength(2);
  });

  it("conta guardada que caiu (11): linha cinza com Entrar de novo; um pedido em âmbar", () => {
    const s = seletor();
    s.contas[0]!.workspaces[0]!.pedidos = 1;
    s.contas.push({ email: "velha@exemplo.com", atual: false, expirada: true, workspaces: [], convites: [] });
    const h = htmlSeletor(s, { agora: AGORA, ocupado: null, trocando: null });
    expect(h).toContain('data-ws="entrar-de-novo" data-conta="velha@exemplo.com"');
    expect(h).toContain('<span class="ws-item-fim ws-pedidos">1 pedido</span>');
  });

  it("convite (22): Recusar e Entrar acima de Criar; o do domínio só Entrar; o vencido some", () => {
    const s = seletor();
    s.contas[0]!.convites = [
      { id: "c1", tenantId: "t-X", workspace: "Xumbrega", papel: "membro", quem: "Ana", expiraEm: AGORA + 1000, origem: "convite" },
      { id: "dominio:t-Y", tenantId: "t-Y", workspace: "Yaki", papel: "membro", quem: null, expiraEm: null, origem: "dominio" },
      { id: "c3", tenantId: "t-Z", workspace: "Zeta", papel: "membro", quem: "Ana", expiraEm: AGORA - 1, origem: "convite" },
    ];
    const h = htmlSeletor(s, { agora: AGORA, ocupado: null, trocando: null });
    expect(h).toContain("Convite para Xumbrega");
    expect(h).toContain('data-ws="recusar" data-convite="c1"');
    expect(h).toContain("Entrar no Yaki");
    expect(h).not.toContain('data-ws="recusar" data-convite="dominio:t-Y"');
    expect(h).not.toContain("Zeta");
    expect(h.indexOf("Convite para Xumbrega")).toBeLessThan(h.indexOf("Criar workspace"));
    expect(convitesAbertos(s, AGORA).map((c) => c.id)).toEqual(["c1", "dominio:t-Y"]);
  });

  it("sem espaço para mais contas, sem Adicionar conta", () => {
    expect(htmlSeletor(seletor({ podeAdicionarConta: false }), { agora: AGORA, ocupado: null, trocando: null })).not.toContain("Adicionar conta");
  });
});

describe("o topo da barra (05, 15, 21)", () => {
  it("o nome, o ⌄ e o ponto âmbar só com convite ou pedido", () => {
    const h = htmlTopoDoWorkspace({ nome: "Leapy", ponto: true, aberto: false, trocando: false });
    expect(h).toContain('<span class="ws-topo-nome">Leapy</span><i class="ws-ponto"');
    expect(h).toContain('data-act="ws-seletor" aria-haspopup="menu" aria-expanded="false"');
    expect(htmlTopoDoWorkspace({ nome: "Leapy", ponto: false, aberto: true, trocando: false })).not.toContain("ws-ponto");
  });

  it("temPonto: convite aberto da conta desta aba ou um pedido em qualquer workspace", () => {
    const s = seletor();
    expect(temPonto(s, AGORA)).toBe(false);
    s.contas[0]!.workspaces[0]!.pedidos = 2;
    expect(temPonto(s, AGORA)).toBe(true);
    const c = seletor();
    c.contas[0]!.convites = [{ id: "c1", tenantId: "t", workspace: "W", papel: "membro", quem: null, expiraEm: AGORA - 1, origem: "convite" }];
    expect(temPonto(c, AGORA)).toBe(false);
    expect(workspaceAtual(c)?.nome).toBe("Leapy");
    expect(contaAtual(c)?.email).toBe("marlon@exemplo.com");
  });
});

describe("criar e a tela de entrar", () => {
  it("o endereço sugerido pelo nome e a frase de cada problema (249 J1-3/J1-4)", () => {
    expect(enderecoDoNome("Ação & Cia. ")).toBe("acao-cia");
    expect(fraseDoEndereco("em_uso", "leapy")).toBe("nodbot.ai/w/leapy já está em uso. Tente outro.");
    expect(fraseDoEndereco("reservado", "admin")).toContain("reservado");
    expect(fraseDoEndereco(null, "x")).toBeNull();
  });

  it("Voltar para <e-mail> (255 J1-2)", () => {
    expect(htmlVoltarParaContas(["a@exemplo.com"], undefined)).toContain('data-act="ws-voltar-conta" data-conta="a@exemplo.com">Voltar para a@exemplo.com');
    expect(htmlVoltarParaContas([], undefined)).toBe("");
    // Sem as classes do design system antigo (.mudo, .erro): a nota e o erro com as classes do workspace.
    const h = htmlVoltarParaContas(["a@exemplo.com"], { conta: null, erro: "Não deu." });
    expect(h).not.toMatch(/class="(mudo|erro)"/);
    expect(h).toContain('<p class="ws-erro" role="alert">Não deu.</p><p class="ws-voltar-nota">Ou entre com outra conta:</p>');
  });

  it("lerEmails: vírgula, espaço, linha e <>; sem repetir", () => {
    expect(lerEmails("a@x.com, B@x.com;\n<c@x.com> a@x.com")).toEqual(["a@x.com", "b@x.com", "c@x.com"]);
  });
});

describe("a troca (252 J1)", () => {
  const montar = (api: Partial<ApiDosWorkspaces>, depois = vi.fn(async () => true)) => {
    const agendados: { fn: () => void; ms: number }[] = [];
    const avisos: string[] = [];
    const w = criarWorkspaces({
      api: () => ({ seletor: async () => seletor(), trocar: async () => ({ trocaApp: null }), aceitar: async () => ({ trocaApp: null, workspace: "X" }), recusar: async () => ({ ok: true }), adicionarConta: async () => ({ ok: true }), sairDaConta: async () => ({ ok: true, saiu: 0 }), ...api }),
      aoMudar: () => undefined,
      depoisDaTroca: depois,
      avisar: (f) => avisos.push(f),
      agendar: (fn, ms) => { agendados.push({ fn, ms }); return () => undefined; },
      irParaEntrar: vi.fn(),
      agora: () => AGORA,
    });
    return { w, agendados, avisos, depois };
  };

  it("corte seco: o topo já mostra o destino; o anel só depois de 80 ms; a sessão nova segue para o recarregar", async () => {
    let soltar: (v: { trocaApp: string | null }) => void = () => undefined;
    const { w, agendados, depois } = montar({ trocar: () => new Promise((r) => { soltar = r; }) });
    await w.ler();
    const indo = w.trocar({ tenantId: "t-Pessoal", conta: null, nome: "Pessoal" });
    expect(w.nomeNoTopo()).toBe("Pessoal");
    expect(w.estado().anel).toBe(false);
    expect(agendados[0]?.ms).toBe(ESPERA_DO_ANEL_MS);
    agendados[0]?.fn();
    expect(w.estado().anel).toBe(true);
    soltar({ trocaApp: "codigo" });
    await indo;
    expect(depois).toHaveBeenCalledWith("codigo");
  });

  it("falhou: aviso curto e fica onde estava", async () => {
    const { w, avisos } = montar({ trocar: async () => { throw new ErroApi(404, "nao_encontrado", "x"); } });
    await w.ler();
    await w.trocar({ tenantId: "t-Pessoal", conta: null, nome: "Pessoal" });
    expect(w.nomeNoTopo()).toBe("Leapy");
    expect(w.estado().trocando).toBeNull();
    expect(avisos).toEqual(["Não deu para abrir o Pessoal. Você continua no Leapy."]);
  });

  it("o app que não troca a chave: volta e diz", async () => {
    const { w, avisos } = montar({}, vi.fn(async () => false));
    await w.ler();
    await w.trocar({ tenantId: "t-Pessoal", conta: null, nome: "Pessoal" });
    expect(w.estado().trocando).toBeNull();
    expect(avisos[0]).toContain("app");
  });

  it("recusar: a mensagem do Nod vira linha (resolvido) e relê o seletor", async () => {
    const recusar = vi.fn(async () => ({ ok: true as const }));
    const { w } = montar({ recusar });
    await w.recusar("c1");
    expect(recusar).toHaveBeenCalledWith("c1");
    expect(w.resolvido("c1")).toBe("recusado");
  });

  it("entrar pelo convite vencido diz o porquê e não troca", async () => {
    const { w, avisos, depois } = montar({ aceitar: async () => { throw new ErroApi(409, "estado_invalido", "x"); } });
    await w.aceitar("c1", "Leapy");
    expect(depois).not.toHaveBeenCalled();
    expect(avisos[0]).toContain("venceu");
  });
});

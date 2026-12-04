// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PreviaConviteDto } from "../../../../../src/contracts/workspace-time.ts";
import { ErroApi } from "../../../../../web/lib/erro-api.ts";
import { abrirPaginaDoConvite, CHAVE_CONVITE, conviteGuardado, guardarConvite, tokenDoCaminho } from "../../../../../web/lib/convite-na-tela.ts";
import { htmlAvisoDoWorkspace, type PayloadDoWorkspace, type SituacaoDoConvite } from "../../../../../web/telas/aviso-workspace.ts";
import { htmlPaginaDoConvite, type PaginaDoConvite } from "../../../../../web/telas/pagina-convite.ts";
import { htmlMenuConta, itensDoMenuConta } from "../../../../../web/telas/menu-conta.ts";

/**
 * ADA-252: o convite no chat do Nod (Paper 251 J1-1, J1-8, J1-9), a página do link (`/c/<token>`, 251 J2, J4, J5) e o
 * "Sair de todas as contas" (255).
 */
const AGORA = new Date(2026, 11, 1, 15).getTime();
const TOKEN = "a".repeat(32);
const convite: PayloadDoWorkspace = { kind: "workspace", tipo: "convite", workspace: "Leapy", tenantId: "t1", conviteId: "c1", papel: "membro", expiraEm: AGORA + 86_400_000 };
const situacao = (o: Partial<SituacaoDoConvite> = {}): SituacaoDoConvite => ({ agora: AGORA, resolvido: null, jaEsta: false, atual: false, ocupado: false, ...o });
const TEXTO = "Marlon convidou você para o Leapy.\nVocê entra como membro · vale até 8 de dezembro";

describe("o convite no chat (251 J1)", () => {
  it("cartão: a frase, o detalhe e Recusar / Entrar no Leapy", () => {
    const h = htmlAvisoDoWorkspace(convite, TEXTO, situacao());
    expect(h).toContain("<p>Marlon convidou você para o Leapy.</p><small>Você entra como membro · vale até 8 de dezembro</small>");
    expect(h).toContain('data-act="ws-convite-recusar" data-convite="c1"');
    expect(h).toContain('data-act="ws-convite-entrar" data-convite="c1" data-nome="Leapy">Entrar no Leapy');
  });
  it("vencido: o balão fica e a linha diz quando venceu, sem botões (J1-9)", () => {
    const h = htmlAvisoDoWorkspace({ ...convite, expiraEm: AGORA - 1 }, TEXTO, situacao());
    expect(h).toContain("<p>Marlon convidou você para o Leapy.</p>");
    expect(h).toMatch(/<p class="ws-aviso-linha">Este convite venceu em \d+ de \S+\. Peça outro a quem convidou\.<\/p>/);
    expect(h).not.toContain("<button");
  });
  it("recusado: o balão fica e os botões viram linha; já no workspace, a linha com Abrir (J1-8)", () => {
    const recusado = htmlAvisoDoWorkspace(convite, TEXTO, situacao({ resolvido: "recusado" }));
    expect(recusado).toContain('<div class="ws-convite-balao"><p>Marlon convidou você para o Leapy.</p>');
    expect(recusado).toContain('<p class="ws-aviso-linha">Você recusou o convite para o Leapy.</p></div>');
    expect(recusado).not.toContain("<button");
    expect(htmlAvisoDoWorkspace(convite, TEXTO, situacao({ jaEsta: true }))).toContain('data-act="ws-abrir" data-tenant="t1"');
    expect(htmlAvisoDoWorkspace(convite, TEXTO, situacao({ jaEsta: true, atual: true }))).not.toContain("<button");
  });
  it("os outros tipos são uma linha só, com o texto do servidor", () => {
    expect(htmlAvisoDoWorkspace({ kind: "workspace", tipo: "entrou", workspace: "Leapy", tenantId: "t1" }, "Rafa entrou no Leapy.", situacao())).toBe('<p class="ws-aviso-linha">Rafa entrou no Leapy.</p>');
  });
});

describe("a página do convite (251 J4, J5)", () => {
  const pagina = (previa: PreviaConviteDto | null, o: Partial<PaginaDoConvite> = {}): string => htmlPaginaDoConvite({ previa, sessao: "conta", ocupado: false, pedido: false, outroEmail: false, erro: null, ...o });
  const aberto: PreviaConviteDto = { estado: "aberto", workspace: "Leapy", quem: "Marlon", papel: "membro", expiraEm: AGORA + 86_400_000, tipo: "email", pedido: false };
  it("aberto: Entrar no Leapy; no espaço provisório, entrar na conta antes", () => {
    expect(pagina(aberto)).toContain('data-wsc="aceitar">Entrar no Leapy');
    expect(pagina(aberto, { sessao: "provisoria" })).toContain('data-wsc="entrar-na-conta"');
  });
  it("vencido: Pedir um convite novo / Agora não; depois do pedido, a confirmação (J4-1, J4-2)", () => {
    const v: PreviaConviteDto = { ...aberto, estado: "vencido" };
    expect(pagina(v)).toContain("Este convite venceu");
    expect(pagina(v)).toContain('data-wsc="pedir-outro"');
    expect(pagina(v, { pedido: true })).toContain("Pedido enviado");
    expect(pagina({ ...v, tipo: "link" })).not.toContain("pedir-outro");
  });
  it("esgotado e inválido (a mesma resposta para não existe e sem acesso)", () => {
    expect(pagina({ ...aberto, estado: "esgotado" })).toContain("Este link já foi usado");
    expect(pagina({ estado: "invalido" })).toContain("Não encontramos este convite");
  });
  it("o caminho e o token guardado", () => {
    expect(tokenDoCaminho(`/c/${TOKEN}`)).toBe(TOKEN);
    expect(tokenDoCaminho(`/c/${TOKEN}/`)).toBe(TOKEN);
    expect(tokenDoCaminho("/c/curto")).toBeNull();
    expect(tokenDoCaminho("/quadros/x")).toBeNull();
    guardarConvite(localStorage, TOKEN, true);
    expect(conviteGuardado(localStorage)).toEqual({ token: TOKEN, viaLogin: true });
    localStorage.setItem(CHAVE_CONVITE, "lixo");
    expect(conviteGuardado(localStorage)).toBeNull();
  });
});

describe("a página na tela", () => {
  afterEach(() => { document.body.innerHTML = ""; localStorage.clear(); });
  const montar = (o: { previa?: PreviaConviteDto; aceitar?: () => Promise<{ trocaApp: string | null }>; automatico?: boolean } = {}) => {
    const aceitar = vi.fn(o.aceitar ?? (async () => ({ trocaApp: null })));
    const depois = vi.fn(async () => true);
    guardarConvite(localStorage, TOKEN, !!o.automatico);
    abrirPaginaDoConvite({
      doc: document, armazem: localStorage, token: TOKEN, sessao: "conta", automatico: o.automatico ?? false,
      api: { previa: async () => o.previa ?? { estado: "aberto", workspace: "Leapy", quem: "Marlon", papel: "membro", expiraEm: AGORA + 86_400_000, tipo: "email", pedido: false }, aceitar, pedirOutro: async () => ({ ok: true }) },
      depoisDaTroca: depois, entrarNaConta: vi.fn(), adicionarConta: vi.fn(),
    });
    return { aceitar, depois };
  };
  it("depois do login, o aceite continua sozinho e o token sai do armazém", async () => {
    const { aceitar, depois } = montar({ automatico: true });
    await vi.waitFor(() => expect(aceitar).toHaveBeenCalledWith({ token: TOKEN }));
    await vi.waitFor(() => expect(depois).toHaveBeenCalled());
    expect(localStorage.getItem(CHAVE_CONVITE)).toBeNull();
  });
  it("de outro e-mail: o cartão diz e oferece entrar com outra conta", async () => {
    montar({ aceitar: async () => { throw new ErroApi(403, "nao_permitido", "x"); } });
    await vi.waitFor(() => expect(document.querySelector('[data-wsc="aceitar"]')).not.toBeNull());
    document.querySelector<HTMLElement>('[data-wsc="aceitar"]')!.click();
    await vi.waitFor(() => expect(document.querySelector("#wsc-titulo")?.textContent).toBe("Este convite é para outro e-mail"));
  });
  it("Agora não fecha e esquece o convite", async () => {
    montar();
    await vi.waitFor(() => expect(document.querySelector('[data-wsc="fechar"]')).not.toBeNull());
    document.querySelector<HTMLElement>('[data-wsc="fechar"]')!.click();
    expect(document.querySelector(".wsc-pagina")).toBeNull();
    expect(localStorage.getItem(CHAVE_CONVITE)).toBeNull();
  });
});

describe("menu da conta (255)", () => {
  it("Sair de todas as contas logo depois de Sair, só com a flag", () => {
    const conta = { email: "m@exemplo.com", senha: false };
    expect(itensDoMenuConta({ conta, sairDeTodas: true }).slice(-2)).toEqual(["sair", "sair-todas"]);
    expect(itensDoMenuConta({ conta })).not.toContain("sair-todas");
  });
  it("com outra conta guardada, o Sair diz de qual (J3-1); com uma só, Sair", () => {
    const conta = { email: "marlon@gamefik.exemplo", senha: false };
    const menu = (d: object) => htmlMenuConta(d as Parameters<typeof htmlMenuConta>[0]);
    const sair = (h: string) => /data-conta="sair">.*?<span class="mc-nome">([^<]*)<\/span>/.exec(h)?.[1];
    expect(sair(menu({ conta, sairDeTodas: true }))).toBe("Sair de marlon@gamefik.exemplo");
    expect(menu({ conta, sairDeTodas: true })).toContain("Sair de todas as contas");
    expect(sair(menu({ conta }))).toBe("Sair");
  });
});

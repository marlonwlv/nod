// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { MembroDto, WorkspaceAtualDto } from "../../../../../src/contracts/workspace-time.ts";
import { ErroApi } from "../../../../../web/lib/erro-api.ts";
import { criarTelaPessoas, TELA_PESSOAS_INICIAL, type ApiDePessoas, type TelaPessoas } from "../../../../../web/lib/pessoas-workspace.ts";
import { detalheDoLink, renderPessoas, renderWorkspace } from "../../../../../web/telas/config-pessoas.ts";

/**
 * ADA-252: Configurações › Pessoas (Paper 254 J1-1; 250 J1-2, J1-4, J2-1, J3-2) e › Workspace (274).
 */
const DIA = 86_400_000;
const AGORA = new Date(2026, 11, 1, 15).getTime();
const membro = (nome: string, o: Partial<MembroDto> = {}): MembroDto => ({ pessoaId: `p-${nome}`, nome, iniciais: nome.slice(0, 1), email: `${nome.toLowerCase()}@exemplo.com`, papel: "membro", entrouEm: AGORA - 3 * DIA, voce: false, ...o });
const dados = (o: Partial<WorkspaceAtualDto> = {}): WorkspaceAtualDto => ({
  tenantId: "t1", nome: "Leapy", endereco: "leapy", pessoal: false, papel: "dono", dominio: null, meuDominio: "exemplo.com", semDono: false,
  membros: [membro("Marlon", { papel: "dono", voce: true }), membro("Rafa"), membro("Bia", { papel: "admin" })],
  convites: [{ id: "c1", email: "caio@exemplo.com", papel: "membro", criadoEm: AGORA - 2 * DIA, expiraEm: AGORA + 5 * DIA, vencido: false, pedido: false, reenviadoEm: null }],
  link: null, pedidos: 0, ...o,
});
const tela = (o: Partial<TelaPessoas> = {}): TelaPessoas => ({ ...TELA_PESSOAS_INICIAL, dados: dados(), ...o });

describe("Pessoas, vista do dono (254 J1-1, 250 J1-2)", () => {
  const h = renderPessoas(tela(), AGORA);
  const convidando = renderPessoas(tela({ convidando: true }), AGORA);
  it("A04: a lista enxuta tem Convidar no cabeçalho, sem o campo nem o link à vista (254 J1-1)", () => {
    expect(h).toMatch(/data-act="wsp-convidar-abrir"[^>]*>Convidar<\/button>/);
    expect(h).not.toContain('data-form="wsp-convidar"');
    expect(h).not.toContain("Link de convite");
  });
  it("convidando: o campo dos e-mails com o papel e Convidar; o que cada papel pode; Cancelar volta à lista (250 J1-2)", () => {
    expect(convidando).toContain('data-form="wsp-convidar"');
    expect(convidando).toContain('placeholder="Digite ou cole e-mails"');
    expect(convidando).toContain('data-act-change="wsp-papel-convite"');
    expect(convidando).toContain("Usa os próprios bots e vê quem está no workspace.");
    expect(convidando).toContain('data-act="wsp-convidar-fechar"');
    expect(convidando).not.toContain('data-act="wsp-convidar-abrir"');
  });
  it("A01: o avatar é a inicial real na cor da pessoa; o \"Você\" provisório vira o nome do e-mail", () => {
    const comVoce = renderPessoas(tela({ dados: dados({ membros: [membro("Você", { papel: "dono", voce: true, email: "marlon@leapy.test", iniciais: "VC" })] }) }), AGORA);
    expect(comVoce).toMatch(/<span class="wsp-av wsp-av-c\d" aria-hidden="true">M<\/span>/);
    expect(comVoce).toContain("<b>Marlon<code");
    expect(comVoce).not.toMatch(/aria-hidden="true">V<\/span>/);
  });
  it("Convites com o ⋯; link desligado com Criar link (no modo convidar); os grupos Dono, Admins e Membros", () => {
    expect(h).toMatch(/Convites<span>1<\/span>/);
    expect(h).toContain("Membro · enviado há 2 dias · vale até");
    expect(h).toContain('data-act="wsp-menu" data-id="convite:c1"');
    expect(convidando).toContain("Desligado · quem tiver o link entra sem convite por e-mail");
    expect(convidando).toContain('data-act="wsp-link-abrir"');
    expect(h.indexOf(">Dono<")).toBeLessThan(h.indexOf(">Admins<"));
    expect(h.indexOf(">Admins<")).toBeLessThan(h.indexOf(">Membros<"));
  });
  it("o seletor de papel na linha dos outros; ninguém muda o dono; você é marcado", () => {
    expect(h).toContain('aria-label="Papel de Rafa" data-act-change="wsp-papel" data-id="p-Rafa"');
    expect(h).not.toContain('aria-label="Papel de Marlon"');
    expect(h).toContain('<code class="lc-selo">você</code>');
  });
  it("o dono passa a posse pelo ⋯ e o rodapé pede quem fica antes de sair", () => {
    const aberto = renderPessoas(tela({ menu: "membro:p-Rafa" }), AGORA);
    expect(aberto).toContain('data-act="wsp-posse" data-id="p-Rafa"');
    expect(aberto).toContain('data-act="wsp-remover" data-id="p-Rafa"');
    expect(h).toContain("Antes de sair, você escolhe quem fica com o Leapy.");
    const sair = renderPessoas(tela({ sair: { sucessor: null } }), AGORA);
    expect(sair).toContain('data-act-change="wsp-sucessor"');
  });
  it("Histórico no cabeçalho, uma frase por evento", () => {
    expect(h).toContain('data-act="wsp-historico"');
    expect(renderPessoas(tela({ historico: [{ em: AGORA, frase: "Marlon convidou caio@exemplo.com como membro" }] }), AGORA)).toContain("Marlon convidou caio@exemplo.com como membro");
  });
});

describe("Pessoas, outras vistas", () => {
  it("membro vê a lista só para ler (250 J4-5)", () => {
    const h = renderPessoas(tela({ dados: dados({ papel: "membro", convites: [], membros: [membro("Marlon", { papel: "dono" }), membro("Rafa", { voce: true })] }) }), AGORA);
    expect(h).not.toContain("wsp-convidar");
    expect(h).not.toContain("data-act-change=\"wsp-papel\"");
    expect(h).not.toContain("Link de convite");
    expect(h).toContain("Só o dono e os admins convidam e mudam papéis.");
    expect(h).toContain("Seus bots vão com você para o seu Pessoal.");
  });
  it("sozinho: a tela diz que precisa excluir", () => {
    expect(renderPessoas(tela({ dados: dados({ membros: [membro("Marlon", { papel: "dono", voce: true })] }) }), AGORA)).toContain("Para sair, exclua o workspace em Geral.");
  });
  it("sem dono (os times de antes): Assumir a posse", () => {
    expect(renderPessoas(tela({ dados: dados({ papel: "admin", semDono: true }) }), AGORA)).toContain('data-act="wsp-assumir"');
  });
  it("M01: link ligado é um cartão com o link no título, uma linha curta, Copiar como única ação primária e Desligar em texto (250 J2-2)", () => {
    const comLink = renderPessoas(tela({ convidando: true, dados: dados({ link: { id: "l1", url: "https://nod.exemplo/c/abc", papel: "membro", expiraEm: AGORA + 7 * DIA, limite: 10, usos: 2, vencido: false } }) }), AGORA);
    expect(comLink).toContain("Entraram 2 de 10 pessoas · vale até");
    expect(comLink).toContain("<b>nod.exemplo/c/abc");
    expect(comLink).toMatch(/class="bt sm pri" data-act="wsp-link-copiar">Copiar link<\/button>/);
    expect(comLink).toMatch(/data-act="wsp-link-desligar"[^>]*>Desligar link<\/button>/);
    expect(comLink).not.toContain('data-id="link"'); // sem o ⋯ ao lado do Copiar
    // 250 J2-2: sem ninguém ainda, a frase do Paper; copiado, o botão vira "✓ Copiado" (verde, sem caixa).
    const novo = { id: "l1", url: "https://nod.exemplo/c/abc", papel: "membro" as const, expiraEm: AGORA + 7 * DIA, limite: 10, usos: 0, vencido: false };
    expect(detalheDoLink(novo, AGORA)).toMatch(/^Ninguém entrou ainda · vale até \d+ de \S+$/);
    const copiado = renderPessoas(tela({ convidando: true, dados: dados({ link: novo }), copiado: true }), AGORA);
    expect(copiado).toMatch(/class="bt sm wsp-copiado" data-act="wsp-link-copiar"><svg[^>]*>.*<\/svg>Copiado<\/button>/);
    const form = renderPessoas(tela({ convidando: true, linkForm: { dias: 7, limite: 10 } }), AGORA);
    expect(form).toContain('<option value="7" selected>7 dias</option>');
    expect(form).toContain('<option value="10" selected>10 pessoas</option>');
    expect(form).toContain("Quem entrar por ele entra como Membro");
  });
  it("convite cancelado: Desfazer na própria linha (J3-4); remover pede confirmação na linha (254 J1-4)", () => {
    const c = dados().convites[0]!;
    expect(renderPessoas(tela({ dados: dados({ convites: [] }), cancelados: [c] }), AGORA)).toContain('data-act="wsp-desfazer-convite" data-id="c1"');
    const removendo = renderPessoas(tela({ removendo: "p-Rafa" }), AGORA);
    expect(removendo).toContain("Remover Rafa do Leapy?");
    // O botão diz quem sai (Paper 254 J1-4).
    expect(removendo).toMatch(/data-act="wsp-remover-sim"[^>]*>Remover Rafa<\/button>/);
    // M02: a confirmação do DS mora embaixo da linha, que continua à vista, com Cancelar em texto.
    expect(removendo).toContain('<div class="wsp-com-confirma">');
    expect(removendo).toMatch(/class="wsp-confirma-caixa" role="group" aria-label="Remover Rafa"/);
    expect(removendo).toMatch(/class="bt sm fantasma wsp-texto" data-act="wsp-remover-nao">Cancelar/);
  });
});

describe("Geral do workspace (274)", () => {
  it("A06: a terminologia do Paper — Geral, Renomear, Mudar endereço, Acesso, Excluir…", () => {
    const h = renderWorkspace(tela());
    expect(h).toContain("<h2>Geral</h2>");
    expect(h).toMatch(/data-act="wsp-editar" data-campo="nome">Renomear<\/button>/);
    expect(h).toMatch(/data-act="wsp-editar" data-campo="endereco">Mudar endereço<\/button>/);
    expect(h).toContain("Acesso");
    expect(h).not.toContain("Quem entra");
    expect(h).not.toMatch(/>Mudar<\/button>/);
    expect(h).toMatch(/data-act="wsp-excluir-abrir">Excluir…<\/button>/);
  });
  it("M02: excluir confirma embaixo da linha, digitando o nome", () => {
    const h = renderWorkspace(tela({ excluindo: true }));
    expect(h).toContain('<form data-form="wsp-excluir" novalidate><div class="wsp-confirma-caixa"');
    expect(h).toContain("Excluir o Leapy?");
    expect(h).not.toContain('data-act="wsp-excluir-abrir"');
  });
  it("nome, endereço, a entrada pelo domínio e Excluir (só o dono)", () => {
    const h = renderWorkspace(tela());
    expect(h).toContain("nodbot.ai/w/leapy");
    expect(h).toContain("Quem tem e-mail @exemplo.com entra sozinho");
    expect(h).toContain('role="switch" aria-checked="false"');
    expect(h).toContain('data-act="wsp-excluir-abrir"');
    expect(renderWorkspace(tela({ dados: dados({ papel: "admin" }) }))).not.toContain("wsp-excluir-abrir");
    expect(renderWorkspace(tela({ excluindo: true }))).toContain('Digite <span class="wsp-nome-confirma">Leapy</span> para confirmar');
  });
});

describe("o controlador", () => {
  const api = (o: Partial<ApiDePessoas> = {}): ApiDePessoas => ({
    estado: async () => dados(), historico: async () => ({ eventos: [] }), ajustar: async () => ({ nome: "x", endereco: null }),
    convidar: async () => ({ envios: [], invalidos: [] }), reenviar: async () => dados().convites[0]!, cancelar: async () => ({ ok: true }),
    criarLink: async () => ({}), desligarLink: async () => ({ ok: true }), mudarPapel: async () => ({ ok: true }), passarPosse: async () => ({ ok: true }),
    remover: async () => ({ ok: true, bots: 0 }), dominio: async () => ({ dominio: null, ligado: false }), ...o,
  });
  const montar = (a: ApiDePessoas, extra: { sair?: () => Promise<{ trocaApp: string | null }>; excluir?: () => Promise<{ trocaApp: string | null }> } = {}) => {
    const depois = vi.fn(async () => true);
    const t = criarTelaPessoas({
      api: () => a, render: () => undefined, sair: extra.sair ?? (async () => ({ trocaApp: null })), excluir: extra.excluir ?? (async () => ({ trocaApp: null })),
      conferirEndereco: async (_n, e) => ({ endereco: e, problema: null }), depoisDaTroca: depois, copiar: async () => undefined, mudouNome: () => undefined,
      agendar: () => () => undefined,
    });
    return { t, depois };
  };
  const form = (campos: Record<string, string>): HTMLFormElement => {
    const f = document.createElement("form");
    for (const [nome, valor] of Object.entries(campos)) {
      const i = document.createElement("input");
      i.name = nome;
      i.value = valor;
      f.append(i);
    }
    return f;
  };

  it("convidar: o que foi entra em Convites; o que não foi fica na linha e o inválido volta ao campo (J4-1..J4-3)", async () => {
    const convidar = vi.fn(async () => ({ envios: [{ email: "a@x.com", resultado: "enviado" as const }, { email: "b@x.com", resultado: "ja_membro" as const }], invalidos: ["rafa@"] }));
    const { t } = montar(api({ convidar }));
    t.abrir();
    await t.forms["wsp-convidar"]!(form({ emails: "a@x.com, b@x.com rafa@" }));
    expect(convidar).toHaveBeenCalledWith(["a@x.com", "b@x.com", "rafa@"], "membro");
    expect(t.estado().novos).toEqual(["a@x.com"]);
    expect(t.estado().resultados).toEqual([{ email: "rafa@", frase: "não parece um e-mail" }, { email: "b@x.com", frase: "já está no workspace" }]);
    expect(t.estado().campo).toBe("rafa@");
  });

  it("A04: abrir pelo Convidar mostra o campo; enviado sem nada para corrigir, volta à lista", async () => {
    const a = api({ convidar: async () => ({ envios: [{ email: "a@x.com", resultado: "enviado" }], invalidos: [] }) as never });
    const { t } = montar(a);
    t.abrir(true);
    expect(t.estado().convidando).toBe(true);
    await t.forms["wsp-convidar"]!(form({ emails: "a@x.com" }));
    expect(t.estado().convidando).toBe(false);
    expect(t.estado().novos).toEqual(["a@x.com"]);
    await t.acoes["wsp-convidar-abrir"]!(document.body);
    expect(t.estado().convidando).toBe(true);
    await t.acoes["wsp-convidar-fechar"]!(document.body);
    expect(t.estado().convidando).toBe(false);
  });
  it("cancelar um convite deixa o Desfazer; desfazer manda `desfazer`", async () => {
    const cancelar = vi.fn(async () => ({ ok: true as const }));
    const { t } = montar(api({ cancelar }));
    await t.carregar();
    const el = { dataset: { id: "c1" } } as unknown as HTMLElement;
    await t.acoes["wsp-cancelar-convite"]!(el);
    await vi.waitFor(() => expect(t.estado().cancelados.map((c) => c.id)).toEqual(["c1"]));
    await t.acoes["wsp-desfazer-convite"]!(el);
    await vi.waitFor(() => expect(cancelar).toHaveBeenLastCalledWith("c1", true));
  });

  it("o dono sem sucessor não sai; com sucessor, sai e segue para o Pessoal", async () => {
    const sair = vi.fn(async () => ({ trocaApp: null }));
    const { t, depois } = montar(api(), { sair });
    await t.carregar();
    await t.acoes["wsp-sair-abrir"]!({ dataset: {} } as unknown as HTMLElement);
    await t.acoes["wsp-sair"]!({ dataset: {} } as unknown as HTMLElement);
    expect(sair).not.toHaveBeenCalled();
    expect(t.estado().aviso).toContain("Escolha quem fica");
    await t.change["wsp-sucessor"]!("p-Rafa", {} as HTMLSelectElement);
    await t.acoes["wsp-sair"]!({ dataset: {} } as unknown as HTMLElement);
    await vi.waitFor(() => expect(sair).toHaveBeenCalledWith("p-Rafa"));
    await vi.waitFor(() => expect(depois).toHaveBeenCalled());
  });

  it("excluir só com o nome certo", async () => {
    const excluir = vi.fn(async () => ({ trocaApp: null }));
    const { t } = montar(api(), { excluir });
    await t.carregar();
    await t.forms["wsp-excluir"]!(form({ confirmacao: "leapy" }));
    expect(excluir).not.toHaveBeenCalled();
    expect(t.estado().erroCampo).toContain("Digite Leapy");
    await t.forms["wsp-excluir"]!(form({ confirmacao: "Leapy" }));
    expect(excluir).toHaveBeenCalledWith("Leapy");
  });

  it("o erro de uma ação vira frase no topo da seção, pelo código", async () => {
    const { t } = montar(api({ remover: async () => { throw new ErroApi(403, "nao_permitido", "x"); } }));
    await t.carregar();
    await t.acoes["wsp-remover-sim"]!({ dataset: { id: "p-Rafa" } } as unknown as HTMLElement);
    await vi.waitFor(() => expect(t.estado().aviso).toBe("Você não tem permissão para isso neste workspace."));
  });
});

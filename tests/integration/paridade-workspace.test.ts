import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { expect, it } from "vitest";
import type { Ctx } from "../../src/adapters/http/roteador.ts";
import { rotasWorkspaceAtual } from "../../src/adapters/http/rotas/workspaces-time.ts";
import { FERRAMENTAS_NOD } from "../../src/contracts/ferramentas-nod.ts";
import type { ArgsGerirWorkspace, ResultadoGerirWorkspace } from "../../src/contracts/ferramentas-workspace-time.ts";
import type { PlanoTurno } from "../../src/contracts/plano-turno.ts";
import { vincularEscopo } from "../../src/db/tx.ts";
import { ACOES_WORKSPACE } from "../../src/domain/acoes/workspace.ts";
import { DIA_MS } from "../../src/domain/workspace-time.ts";
import type { Escopo, Tx } from "../../src/shared/types.ts";
import { autoriaPessoa } from "../../src/use-cases/apoio-l7.ts";
import { chamarFerramentaFase1, executarEfeito, respostaSemFase2 } from "../../src/use-cases/chamar-ferramenta.ts";
import { gerirWorkspace } from "../../src/use-cases/gerir-workspace.ts";
import { depsSobreTrx, executar, MARLON } from "../helpers/deps-l6.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";
import { mundoWs, pessoaComConta, type MundoWs } from "../helpers/workspaces-mundo.ts";

/**
 * ADA-252 (ADR-135, NOD-392): o teste de contrato das ações de Ajustes › Pessoas no chat. A mesma ação pela tela (o handler
 * da rota de `/api/t/:tenant/workspace/*`, no escopo da sessão) e pelo chat (o gerir_workspace de um bot comum da pessoa)
 * leva o mesmo estado inicial ao mesmo estado final: o nome e o endereço, quem está com que papel, os convites abertos e o
 * link. Cada lado roda numa transação própria, com o mesmo começo. É o arquivo que o registro cita como `contrato`
 * (src/domain/acoes/workspace.ts). E o resto do caminho do chat: a recusa do serviço legível (membro que pede o que não
 * pode, Paper 254 J5-8), o turno com conteúdo de fora, o link que só sai para quem gere e o efeito fora da transação.
 */

type Retrato = {
  nome: string;
  endereco: string | null;
  membros: [string | null, string][];
  convites: [string, string, boolean][];
  link: { papel: string; limite: number; dias: number } | null;
};

const SUFIXO = randomUUID().slice(0, 6);
const ENDERECO = `leapy-par-${SUFIXO}`;
const BIA = `bia-${SUFIXO}@empresa-teste.com.br`;
const NOVO = `caio-${SUFIXO}@empresa-teste.com.br`;

describeIntegracao("paridade tela × chat do workspace do time (ADA-252, ADR-135)", () => {
  /**
   * O mesmo começo dos dois lados: o Leapy do Marlon (dono), a Rafa como membro, um convite aberto para a Bia e o bot
   * Faustino do Marlon, no Leapy, numa conversa com ele. O aviso do Nod troca o escopo da transação de teste (SET LOCAL num
   * savepoint fica): o serviço do chat volta o escopo do turno depois de cada chamada.
   */
  async function montar(trx: Tx, o: { confianca?: "confiavel" | "nao_confiavel" } = {}) {
    const m = mundoWs(trx);
    const marlon = await pessoaComConta(m, "Marlon");
    const rafa = await pessoaComConta(m, "Rafa");
    const criado = await m.w.criar(marlon, { nome: "Leapy", endereco: ENDERECO });
    const escopo = criado.sessao.escopo;
    await m.w.convidar(escopo, { emails: [rafa.email], papel: "membro" });
    const sel = await m.w.seletor(rafa, []);
    const convite = sel.contas[0]?.convites.find((c) => c.tenantId === escopo.tenantId);
    if (!convite) throw new Error("sem convite da Rafa");
    const entrou = await m.w.aceitar(rafa, { conviteId: convite.id });
    const rafaNoLeapy = entrou.sessao.escopo;
    await m.w.convidar(escopo, { emails: [BIA], papel: "admin" });
    const bot = await botNo(trx, escopo, "Faustino", o.confianca ?? "confiavel");
    return { m, escopo, rafaNoLeapy, rafaEmail: rafa.email, marlonEmail: marlon.email, bot, d: chat(trx, m, escopo) };
  }

  async function botNo(trx: Tx, escopo: Escopo, nome: string, confianca: "confiavel" | "nao_confiavel") {
    await vincularEscopo(trx, escopo);
    const bot = await agenteComConversa(trx, escopo, { nome });
    const turno = await depsSobreTrx(trx, escopo).repos.turnos.enfileirar({ executor: "catcher", conversaId: bot.conversaId, agenteId: bot.agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "pedido", entradaConfianca: confianca, modelo: "auto" });
    if (!turno) throw new Error("turno");
    return { turnoId: turno.id, agenteId: bot.agenteId, conversaId: bot.conversaId };
  }

  /** Os deps do turno, com o serviço da tela em `services.workspaceDoTime` (volta o escopo do turno depois do aviso do Nod). */
  function chat(trx: Tx, m: MundoWs, escopo: Escopo) {
    const d = depsSobreTrx(trx, escopo);
    const s = m.w;
    const comEscopo = <T,>(p: Promise<T>): Promise<T> => p.finally(() => vincularEscopo(trx, escopo));
    d.services.workspaceDoTime = {
      estado: (e) => comEscopo(s.estado(e)),
      historico: (e) => comEscopo(s.historico(e)),
      convidar: (e, x) => comEscopo(s.convidar(e, x)),
      reenviar: (e, id) => comEscopo(s.reenviar(e, id)),
      cancelar: (e, id, desfazer) => comEscopo(s.cancelar(e, id, desfazer)),
      criarLink: (e, x) => comEscopo(s.criarLink(e, x)),
      desligarLink: (e) => comEscopo(s.desligarLink(e)),
      mudarPapel: (e, alvo, x) => comEscopo(s.mudarPapel(e, alvo, x)),
      ajustar: (e, x) => comEscopo(s.ajustar(e, x)),
    };
    return d;
  }

  /** O estado da tela, com os e-mails de cada lado (cada montagem cria contas novas) trocados pelo papel na história. */
  async function retrato(mm: { m: MundoWs; escopo: Escopo; rafaEmail: string; marlonEmail: string }): Promise<Retrato> {
    const { m, escopo } = mm;
    const w = await m.w.estado(escopo);
    const quem = (e: string | null) => (e === mm.rafaEmail ? "rafa" : e === mm.marlonEmail ? "marlon" : e);
    return {
      nome: w.nome,
      endereco: w.endereco,
      membros: w.membros.map((x) => [quem(x.email), x.papel] as [string | null, string]).sort(),
      convites: w.convites.map((c) => [c.email, c.papel, c.reenviadoEm !== null] as [string, string, boolean]).sort(),
      link: w.link ? { papel: w.link.papel, limite: w.link.limite, dias: Math.round((w.link.expiraEm - m.agora.t) / DIA_MS) } : null,
    };
  }

  /** A tela: o handler da rota que declara a ação, no escopo da sessão, como o roteador chama. */
  async function pelaTela(m: MundoWs, escopo: Escopo, acao: string, caminho: string, corpo: unknown = {}): Promise<unknown> {
    const rota = rotasWorkspaceAtual(m.w).find((r) => r.acao === acao && r.padrao.test(caminho));
    if (!rota) throw new Error(`sem rota para ${acao} em ${caminho}`);
    let resposta: { status: number; body: unknown } | null = null;
    const ctx: Ctx = {
      req: {} as IncomingMessage,
      res: {} as ServerResponse,
      escopo,
      params: { ...(rota.padrao.exec(caminho)?.groups ?? {}) },
      corpo: async () => corpo,
      json: (status, body) => void (resposta = { status, body }),
    };
    await rota.handler(ctx);
    const r = resposta as { status: number; body: unknown } | null;
    expect(r?.status).toBe(200);
    return r?.body;
  }

  type M = Awaited<ReturnType<typeof montar>>;
  type Cenario = { id: string; antes?: (m: M) => Promise<unknown>; tela: (m: M, ids: { bia: string; rafa: string }) => [caminho: string, corpo?: unknown]; chat: (m: M) => ArgsGerirWorkspace };
  const CENARIOS: Cenario[] = [
    { id: "workspace.ajustar", tela: () => ["/workspace", { nome: "Leapy Edtech", endereco: `${ENDERECO}-2` }], chat: () => ({ acao: "ajustar", nome: "Leapy Edtech", endereco: `${ENDERECO}-2` }) },
    { id: "workspace.convidar", tela: () => ["/workspace/convites", { emails: NOVO, papel: "admin" }], chat: () => ({ acao: "convidar", emails: [NOVO], papel: "admin" }) },
    { id: "workspace.reenviar_convite", tela: (_m, ids) => [`/workspace/convites/${ids.bia}/reenviar`], chat: () => ({ acao: "reenviar_convite", convite: BIA.toUpperCase() }) },
    { id: "workspace.cancelar_convite", tela: (_m, ids) => [`/workspace/convites/${ids.bia}/cancelar`, {}], chat: () => ({ acao: "cancelar_convite", convite: BIA }) },
    { id: "workspace.criar_link", tela: () => ["/workspace/link", { dias: 30, limite: 25, papel: "admin" }], chat: () => ({ acao: "criar_link", dias: 30, limite: 25, papel: "admin" }) },
    { id: "workspace.desligar_link", antes: (m) => m.m.w.criarLink(m.escopo, { dias: 7, limite: 10 }), tela: () => ["/workspace/link/desligar"], chat: () => ({ acao: "desligar_link" }) },
    { id: "workspace.mudar_papel", tela: (_m, ids) => [`/workspace/membros/${ids.rafa}/papel`, { papel: "admin" }], chat: (m) => ({ acao: "mudar_papel", pessoa: m.rafaEmail, papel: "admin" }) },
  ];

  it("cobre exatamente as ações vivas do workspace, e o registro aponta para este contrato pelo gerir_workspace", () => {
    const vivas = ACOES_WORKSPACE.filter((a) => a.chat.estado === "vivo");
    expect(CENARIOS.map((c) => c.id).sort()).toEqual(vivas.map((a) => a.id).sort());
    for (const a of vivas) expect(a.chat).toEqual({ estado: "vivo", via: { ferramenta: "gerir_workspace" }, contrato: "tests/integration/paridade-workspace.test.ts" });
    // As de cartão (remover, posse, domínio) e as que trocam o cookie seguem fora do chat, com a onda dona.
    expect(ACOES_WORKSPACE.filter((a) => a.chat.estado !== "vivo").map((a) => a.id).sort()).toEqual(
      ["workspace.criar", "workspace.dominio", "workspace.entrar", "workspace.excluir", "workspace.passar_posse", "workspace.recusar_convite", "workspace.remover_membro", "workspace.sair", "workspace.trocar"].sort(),
    );
  });

  it.each(CENARIOS)("$id: a rota e o gerir_workspace levam o mesmo estado inicial ao mesmo estado final", async (c) => {
    let inicial: Retrato | null = null;
    let telaFinal: Retrato | null = null;
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      await c.antes?.(m);
      inicial = await retrato(m);
      const w = await m.m.w.estado(m.escopo);
      const ids = { bia: w.convites.find((x) => x.email === BIA)?.id ?? "", rafa: w.membros.find((x) => x.email === m.rafaEmail)?.pessoaId ?? "" };
      const [caminho, corpo] = c.tela(m, ids);
      await pelaTela(m.m, m.escopo, c.id, caminho, corpo);
      telaFinal = await retrato(m);
    });
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      await c.antes?.(m);
      expect(await retrato(m)).toEqual(inicial);
      const r = await gerirWorkspace(m.d, { ...m.bot, ...c.chat(m) });
      expect(r.data, JSON.stringify(r.data)).toMatchObject({ ok: true });
      expect(await retrato(m)).toEqual(telaFinal);
    });
    expect(telaFinal).not.toEqual(inicial);
  });

  it("ver traz quem está, os convites e o link (com a URL, que só quem gere recebe); o histórico conta quem fez o quê", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      await m.m.w.criarLink(m.escopo, {});
      const r = (await gerirWorkspace(m.d, { ...m.bot, acao: "ver" })).data;
      if (!r.ok || r.acao !== "ver") throw new Error(JSON.stringify(r));
      expect(r.workspace).toMatchObject({ nome: "Leapy", endereco: ENDERECO, seu_papel: "dono", pessoal: false });
      expect(r.workspace.membros.map((x) => [x.email, x.papel])).toContainEqual([m.rafaEmail, "membro"]);
      expect(r.workspace.convites.map((x) => [x.email, x.papel])).toEqual([[BIA, "admin"]]);
      expect(r.workspace.link?.url).toMatch(/^https:\/\/nod\.teste\/c\//);
      const h = (await gerirWorkspace(m.d, { ...m.bot, acao: "historico" })).data;
      if (!h.ok || h.acao !== "historico") throw new Error(JSON.stringify(h));
      expect(h.eventos.map((e) => e.frase).join("\n")).toMatch(/convidou .* como admin/);
    });
  });

  it("Paper 254 J5-8: o membro pede pelo bot dele o que não pode; a recusa do serviço volta legível e nada muda", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const antes = await retrato(m);
      const botDaRafa = await botNo(trx, m.rafaNoLeapy, "Lia", "confiavel");
      const d = chat(trx, m.m, m.rafaNoLeapy);
      for (const pedido of [{ acao: "convidar", emails: [NOVO] }, { acao: "mudar_papel", pessoa: m.marlonEmail, papel: "membro" }, { acao: "criar_link" }, { acao: "historico" }] as ArgsGerirWorkspace[]) {
        const r = (await gerirWorkspace(d, { ...botDaRafa, ...pedido })).data;
        expect(r, pedido.acao).toMatchObject({ ok: false, erro: "nao_permitido" });
        expect((r as { instrucao: string }).instrucao).toMatch(/Só o dono e os admins/);
      }
      // Ver ela pode: sem convites, sem link (o DTO já os tira de quem não gere).
      const v = (await gerirWorkspace(d, { ...botDaRafa, acao: "ver" })).data;
      expect(v).toMatchObject({ ok: true, workspace: { seu_papel: "membro", convites: [], link: null } });
      expect(await retrato(m)).toEqual(antes);
    });
  });

  it("o dono não muda o papel dele por aqui; nome desconhecido volta com as opções; e-mail de convite que não existe também", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const antes = await retrato(m);
      const dono = (await gerirWorkspace(m.d, { ...m.bot, acao: "mudar_papel", pessoa: (await m.m.w.estado(m.escopo)).membros.find((x) => x.papel === "dono")?.email ?? "", papel: "admin" })).data;
      expect(dono).toMatchObject({ ok: false, erro: "nao_permitido" });
      const ninguem = (await gerirWorkspace(m.d, { ...m.bot, acao: "mudar_papel", pessoa: "Zé Ninguém", papel: "admin" })).data;
      expect(ninguem).toMatchObject({ ok: false, erro: "nao_encontrado", opcoes: expect.arrayContaining([expect.stringContaining(m.rafaEmail)]) });
      const semConvite = (await gerirWorkspace(m.d, { ...m.bot, acao: "cancelar_convite", convite: "nao-ha@x.com.br" })).data;
      expect(semConvite).toMatchObject({ ok: false, erro: "nao_encontrado", opcoes: [BIA] });
      // Desfazer o cancelamento: pelo id que o cancelar devolveu; o e-mail é recusado antes de chegar ao banco.
      expect((await gerirWorkspace(m.d, { ...m.bot, acao: "cancelar_convite", convite: BIA, desfazer: true })).data).toMatchObject({ ok: false, erro: "entrada_invalida" });
      const cancelado = (await gerirWorkspace(m.d, { ...m.bot, acao: "cancelar_convite", convite: BIA })).data;
      const id = /convite ([0-9a-f-]{36})/.exec(cancelado.ok && "feito" in cancelado ? cancelado.feito : "")?.[1] ?? "";
      expect((await gerirWorkspace(m.d, { ...m.bot, acao: "cancelar_convite", convite: id, desfazer: true })).data).toMatchObject({ ok: true });
      expect(await retrato(m)).toEqual(antes);
    });
  });

  it("turno com conteúdo de fora: nada muda; ver ainda lê, sem a URL do link", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx, { confianca: "nao_confiavel" });
      await m.m.w.criarLink(m.escopo, {});
      const antes = await retrato(m);
      const r = (await gerirWorkspace(m.d, { ...m.bot, acao: "convidar", emails: [NOVO] })).data;
      expect(r).toMatchObject({ ok: false, erro: "fora_da_conversa" });
      const v = (await gerirWorkspace(m.d, { ...m.bot, acao: "ver" })).data;
      if (!v.ok || v.acao !== "ver") throw new Error(JSON.stringify(v));
      expect(v.workspace.link).toMatchObject({ papel: "membro" });
      expect(v.workspace.link).not.toHaveProperty("url");
      expect(await retrato(m)).toEqual(antes);
    });
  });

  it("sem NOD_WORKSPACES (sem o serviço): indisponível, e o turno de outra conversa ou de outro bot é recusado", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const sem = depsSobreTrx(trx, m.escopo);
      expect((await gerirWorkspace(sem, { ...m.bot, acao: "ver" })).data).toMatchObject({ ok: false, erro: "indisponivel" });
      expect((await gerirWorkspace(m.d, { ...m.bot, conversaId: randomUUID(), acao: "ver" })).data).toMatchObject({ ok: false, erro: "fora_da_conversa" });
    });
  });

  it("pela rota interna: a fase 1 só confere e devolve o efeito (o serviço não roda na tx do turno); o efeito chama o serviço", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const plano: PlanoTurno = {
        tenantId: m.escopo.tenantId, turnoId: m.bot.turnoId, agenteId: m.bot.agenteId, conversaId: m.bot.conversaId, localidade: "local", machineId: "m1", executor: "catcher", superficie: "maquina_da_pessoa",
        decididoPor: "regra:montagem-ferramentas", autoria: autoriaPessoa(m.escopo.pessoaId), confiancaEntrada: "confiavel", profundidade: 0,
        catalogo: { ferramentas: [{ nome: "gerir_workspace", nomeMcp: "mcp__nod__gerir_workspace", origem: "nod", conectorId: null, readOnlyHint: false, tocaDadoPessoal: false, schema: FERRAMENTAS_NOD.gerir_workspace }], servidores: [] },
        promptSistema: "", entrada: { texto: "convida o Caio", sessaoCli: null, modelo: "m" }, politicaExecucao: { prazoMs: 60_000, orcamentoResultadoChars: 8000 },
        semprePermitir: [], tokenDeTurno: "tok", expiraEm: Date.now() + 60_000, nativas: [], modoTurno: "conversa",
      };
      const antes = await retrato(m);
      const f1 = (await executar(m.d, chamarFerramentaFase1, { turnoId: m.bot.turnoId, agenteId: m.bot.agenteId, nome: "gerir_workspace", argumentos: { acao: "convidar", emails: [NOVO] }, plano })).data;
      if (!("efeito" in f1)) throw new Error(`sem efeito: ${JSON.stringify(f1)}`);
      expect(f1.efeito).toMatchObject({ tipo: "workspace", pedido: { escopo: m.escopo, args: { acao: "convidar", emails: [NOVO] } } });
      expect(await retrato(m)).toEqual(antes);
      const desfecho = await executarEfeito(m.d.services, f1.efeito);
      const resposta = respostaSemFase2(f1.efeito, desfecho);
      expect(resposta).toMatchObject({ ok: true, confianca: "confiavel" });
      expect(JSON.parse((resposta as { conteudo: string }).conteudo) as ResultadoGerirWorkspace).toMatchObject({ ok: true, acao: "convidar", envios: [{ email: NOVO, resultado: "enviado" }] });
      expect((await retrato(m)).convites.map((c) => c[0])).toContain(NOVO);
      // O ver vai rotulado como não confiável (nomes escritos pelas outras pessoas do workspace).
      const v = (await executar(m.d, chamarFerramentaFase1, { turnoId: m.bot.turnoId, agenteId: m.bot.agenteId, nome: "gerir_workspace", argumentos: { acao: "ver" }, plano })).data;
      if (!("efeito" in v)) throw new Error("sem efeito");
      expect(respostaSemFase2(v.efeito, await executarEfeito(m.d.services, v.efeito))).toMatchObject({ ok: true, confianca: "nao_confiavel" });
    });
  });
});

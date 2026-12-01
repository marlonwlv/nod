import { describe, expect, it } from "vitest";
import type { Agente } from "../../../src/contracts/agente.ts";
import type { Concessao } from "../../../src/contracts/concessao.ts";
import type { Conector } from "../../../src/contracts/conector.ts";
import type { Turno } from "../../../src/contracts/turno.ts";
import { FORA_DO_PEDIDO_DE_OUTRA_PESSOA, montarPlano, type EntradaPlano } from "../../../src/domain/plano-turno.ts";
import { PERFIL_TURNO_SLACK } from "../../../src/domain/slack/perfil-do-turno.ts";

/**
 * ADR-200, D8: o turno que nasceu numa thread do Slack não usa os apps, o cofre, o computador nem o navegador do dono
 * (PERFIL_TURNO_SLACK), e o prompt sai sem o que é pessoal dele. A memória do bot (o que ele sabe) fica.
 */
const agora = 1_000_000;
const agente: Agente = { tenantId: "t", id: "a1", ownerId: "p", visibility: "privado", nome: "Elis", titulo: "", descricao: "ajuda o time", dono: "pessoa", forma: "shape-square", cor: "c-red", fixado: false, oculto: false, confirmado: true, modelo: "claude-haiku-4-5-20251001", duplicadoDe: null, criadoEm: 0 };
const turno: Turno = { executor: "catcher", tenantId: "t", id: "t1", conversaId: "c1", agenteId: "a1", ownerId: "p", origem: "conversa", estado: "despachando", sinais: { attempted: true, rejected: false, promptSubmitted: false, producedOutput: false }, machineId: null, leaseAte: null, prazoEm: agora + 86_400_000, motivoInterrupcao: null, motivoFalha: null, semNovidadeMotivo: null, retomaTurnoId: null, profundidade: 0, reenvios: 0, pararSolicitadoEm: null, entradaTexto: "oi", entradaAnexos: [], entradaConfianca: "nao_confiavel", custoUsd: null, modelo: "claude-haiku-4-5-20251001", criadoEm: agora, mensagemOrigemId: "m0" };
const conector: Conector = { tenantId: "t", id: "k1", ownerId: "p", visibility: "privado", nome: "Exemplo", slug: "exemplo", transporte: "stdio", comando: "node", args: [], url: null, env: {}, declaracao: "nao-toca", habilitado: true, catalogo: [
  { nome: "listar_contatos", descricao: "lista", schema: { type: "object" }, readOnlyHint: true },
], sondadoEm: agora, ultimaFalha: null, criadoEm: 0 };
const concessoes: Concessao[] = [{ tenantId: "t", id: "g1", ownerId: "p", agenteId: "a1", conectorId: "k1", capacidade: "listar_contatos", mensagemId: "m", criadoEm: 0 }];
const memorias = [{ tenantId: "t", id: "m1", agenteId: "a1", tipo: "preferencia" as const, texto: "O PRODUTO SE CHAMA NOD", origem: "pessoa" as const, criadoEm: 0 }];
const base: EntradaPlano = {
  turno, agente, memorias, concessoes, conectores: [conector], modo: "conversa", confianca: "nao_confiavel", profundidade: 0,
  inventario: { estado: "pronto", versao: "2.1.272", em: agora }, executor: "local", sessaoCli: null, pessoaNome: "Marlon", agora,
  computador: true, navegador: true, workspace: true, workspaceVinculado: true, terminal: true, sobreMim: "SOBRE-MIM-DO-DONO",
};
const nomes = (p: ReturnType<typeof montarPlano>) => p.catalogo.ferramentas.map((f) => f.nome);

describe("ADR-200 · D8 no plano do turno", () => {
  it("a tabela de hoje bloqueia os quatro recursos", () => {
    expect(Object.values(PERFIL_TURNO_SLACK).every((r) => !r.liberado)).toBe(true);
  });

  it("sem conectores, computador, navegador, pasta, terminal e cofre; com a memória do bot; sem o Sobre mim do dono", () => {
    const dono = montarPlano({ ...base, confianca: "confiavel" });
    const slack = montarPlano({ ...base, doSlack: true });
    const origens = new Set(slack.catalogo.ferramentas.map((f) => f.origem));
    for (const o of ["conector", "computador", "navegador", "workspace", "seu_computador"]) expect(origens.has(o as never), o).toBe(false);
    expect(slack.catalogo.servidores).toEqual([]);
    // Das nativas, só a web (o teste de baixo); nada de arquivo nem terminal.
    expect((slack.nativas ?? []).filter((n) => n !== "WebSearch" && n !== "WebFetch")).toEqual([]);
    for (const f of FORA_DO_PEDIDO_DE_OUTRA_PESSOA) expect(nomes(slack), f).not.toContain(f);
    expect(slack.promptSistema).toContain("O PRODUTO SE CHAMA NOD");
    expect(slack.promptSistema).not.toContain("SOBRE-MIM-DO-DONO");
    // A referência: o mesmo turno do dono, fora do Slack, tem os conectores e o computador.
    expect(nomes(dono)).toContain("exemplo__listar_contatos");
    expect(dono.catalogo.ferramentas.some((f) => f.origem === "computador")).toBe(true);
    expect(dono.catalogo.ferramentas.some((f) => f.origem === "navegador")).toBe(true);
    expect(dono.promptSistema).toContain("SOBRE-MIM-DO-DONO");
  });

  it("revisão: nem o histórico, a agenda e as decisões da dona, nem a administração dela (lista fechada)", () => {
    const slack = nomes(montarPlano({ ...base, doSlack: true, quadro: true, canvas: true }));
    for (const f of ["buscar_conversas", "ler_conversa", "ver_agenda", "nao_lidos", "decisoes", "gerir_times", "gerir_acessos", "gerir_maquinas", "criar_bots", "avisar_pessoa", "pedir_a_pessoa", "mostrar_cartoes", "gerir_quadro", "gerir_apps", "gerir_canvas"]) {
      expect(slack, f).not.toContain(f);
    }
    expect(slack).toEqual(["pedir_aprovacao"]);
    // O mesmo turno fora do Slack (de fora, não confiável) mantém o histórico: o corte é do Slack.
    expect(nomes(montarPlano(base))).toContain("buscar_conversas");
  });

  it("QA do PR: nem as frentes abertas da dona nem os pedidos de colegas na fila do bot entram no prompt do Slack", () => {
    const comTrabalho: EntradaPlano = {
      ...base,
      trabalhosAbertos: [{ id: "w1", titulo: "FRENTE-DA-DONA", estado: "fazendo", ultimoPasso: null }],
      pedidosPendentes: [{ tarefaId: "d1", remetenteNome: "ColegaBot", pergunta: "PEDIDO-DE-COLEGA" }],
    };
    // A referência: fora do Slack, o turno da dona lista os dois.
    const dono = montarPlano(comTrabalho);
    expect(dono.promptSistema).toContain("FRENTE-DA-DONA");
    expect(dono.promptSistema).toContain("PEDIDO-DE-COLEGA");
    const slack = montarPlano({ ...comTrabalho, doSlack: true });
    expect(slack.promptSistema).not.toContain("FRENTE-DA-DONA");
    expect(slack.promptSistema).not.toContain("PEDIDO-DE-COLEGA");
  });

  it("revisão: a web fica (o aviso promete pesquisar na web); arquivo, terminal e subagente não", () => {
    const slack = montarPlano({ ...base, doSlack: true, harness: "claude-cli" });
    expect(slack.nativas).toEqual(expect.arrayContaining(["WebSearch", "WebFetch"]));
    for (const n of ["Bash", "Read", "Write", "Edit", "Agent", "Skill"]) expect(slack.nativas, n).not.toContain(n);
    const codex = montarPlano({ ...base, doSlack: true, harness: "codex-cli" });
    expect(codex.nativas).toEqual(["web_search"]);
    // Sem o terminal na máquina, o turno também não teria a busca: nada muda.
    expect(montarPlano({ ...base, doSlack: true, terminal: false }).nativas).toEqual([]);
  });
});

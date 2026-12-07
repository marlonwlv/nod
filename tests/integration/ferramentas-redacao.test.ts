import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rotasInternas, type DepsRotasInternas } from "../../src/adapters/http/rotas/interno.ts";
import { criarTokenTurno } from "../../src/services/token-turno.ts";
import { PESSOA_MARLON, TENANT_PADRAO } from "../helpers/ids.ts";
import { dentroEmMemoria, planoDeTeste, servicosDeTeste } from "../helpers/l5.ts";
import { servidorDeTeste, type ServidorDeTeste } from "../helpers/servidor-de-teste.ts";

const MARLON = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_MARLON };
const JWT = `eyJ${"a".repeat(12)}.${"b".repeat(12)}.${"c".repeat(12)}`;
/** O que um serviço de ferramenta devolveria cru: link de trabalho, código OAuth, userinfo, header, cookie e JWT. */
const CRU = { url: "https://ana:s3nh4@exemplo.test/cb?code=oauth123&q=gatos#access_token=tok999", headers: { authorization: "Bearer abcdefghijklmnop", cookie: "sid=x" }, resposta: { jwt: JWT } };
const servico = { chamar: async () => ({ ok: true as const, conteudo: JSON.stringify(CRU), confianca: "nao_confiavel" as const }) };

/** XUM-55: toda saída de ferramenta volta ao harness pela rota /ferramentas/:nome, e é ali a borda única da redação. */
describe("rota /interno/ferramentas: saída redigida para o modelo (XUM-55)", () => {
  const agora = () => Date.now();
  const tokens = criarTokenTurno({ agora });
  const services = servicosDeTeste({ agora, tokens });
  const memoria = dentroEmMemoria({ services, agora });
  let srv: ServidorDeTeste;
  let token = "";

  beforeAll(async () => {
    const repos = memoria.repos(MARLON);
    const agente = await repos.agentes.criar({ nome: "Ada", dono: "pessoa", forma: "shape-hex", cor: "c-purple", modelo: "m" });
    const agenteId = agente?.id ?? "";
    const conversaId = (await repos.conversas.criar({ tipo: "propria", agenteId }))?.id ?? "";
    const turnoId = randomUUID();
    await repos.turnos.enfileirar({ executor: "catcher", id: turnoId, conversaId, agenteId, origem: "conversa", prazoEm: agora() + 600_000, profundidade: 0, entradaTexto: "x", entradaConfianca: "confiavel", modelo: "m" });
    token = tokens.cunhar(turnoId, { ...MARLON, agenteId });
    tokens.guardarPlano(planoDeTeste({ turnoId, agenteId, conversaId, expiraEm: agora() + 60_000, tokenDeTurno: token }));
    const deps = { dentro: memoria.dentro, tokens, agora, navegadores: servico, computadores: servico, workspaces: servico, seuComputador: servico } as unknown as DepsRotasInternas;
    srv = await servidorDeTeste(rotasInternas(deps), { autorizarTokenTurno: tokens.autorizar });
  });
  afterAll(() => srv.close());

  it.each(["navegador_ler", "computador_terminal", "workspace_ler", "seu_computador_observar"])("%s não devolve credencial crua e mantém o link de trabalho", async (nome) => {
    const r = await fetch(`${srv.url}/api/interno/ferramentas/${nome}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ argumentos: {} }) });
    expect(r.status).toBe(200);
    const corpo = (await r.json()) as { ok: boolean; conteudo: string };
    expect(corpo.ok).toBe(true);
    for (const proibido of ["oauth123", "tok999", "s3nh4", "abcdefghijklmnop", "sid=x", JWT]) expect(corpo.conteudo).not.toContain(proibido);
    const conteudo = JSON.parse(corpo.conteudo) as typeof CRU;
    expect(conteudo.url).toContain("q=gatos");
    expect(conteudo.url).toContain("exemplo.test/cb");
  });
});

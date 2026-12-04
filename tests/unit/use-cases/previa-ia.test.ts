import { expect, it, vi } from "vitest";
import { previasIa } from "../../../src/use-cases/previa-ia.ts";
import { criarAgente } from "../../../src/use-cases/criar-agente.ts";
import { definirInteligenciaDoBot } from "../../../src/use-cases/inteligencia.ts";
import { depsEmMemoria, executar } from "../../helpers/deps-l6.ts";

async function cenario() {
  const { deps } = depsEmMemoria();
  const { data } = await executar(deps, criarAgente, { dono: "pessoa", nome: "Bot de teste" });
  return { deps, id: data.agente.id };
}
it("Auto usa a IA pronta na máquina, não a primeira do catálogo global", async () => {
  const { deps, id } = await cenario();
  expect((await previasIa(deps, { motor: ["codex-cli"] }))[id]?.escolha).toMatchObject({ harness: "codex-cli" });
});
it("Auto segue a conta da fila e faz fallback quando ela chega ao limite", async () => {
  const { deps, id } = await cenario();
  const base = { tenantId: deps.escopo.tenantId, ownerId: deps.escopo.pessoaId, impressao: "hash", apelido: "Teste", email: null, organizacao: null, plano: null, corporativa: false, entraNaTrocaAutomatica: true, removidaEm: null, noLimiteAte: null as number | null, criadaEm: 1, atualizadaEm: 1 };
  const contas = [{ ...base, id: "gpt", ia: "codex-cli" as const, posicao: 0 }, { ...base, id: "claude", ia: "claude-cli" as const, posicao: 1 }];
  vi.spyOn(deps.repos.contasIa, "listar").mockResolvedValue({ contas, vinculos: contas.map((c) => ({ contaId: c.id, maquinaId: "motor", estado: "pronta" as const, sairPedidoEm: null })) });
  const prontos = { motor: ["claude-cli", "codex-cli"] as const };
  expect((await previasIa(deps, prontos))[id]?.escolha?.harness).toBe("codex-cli");
  contas[0]!.noLimiteAte = Date.now() + 60_000;
  expect((await previasIa(deps, prontos))[id]?.escolha?.harness).toBe("claude-cli");
});
it("seleção explícita preserva modelo e esforço e não troca de fornecedor indisponível", async () => {
  const { deps, id } = await cenario();
  await executar(deps, definirInteligenciaDoBot, { agenteId: id, pedido: { modo: "fixa", fixa: "codex-cli", escolhas: { "codex-cli": { modelo: "gpt-5.6-sol", raciocinio: "high" } } } });
  expect((await previasIa(deps, { motor: ["codex-cli", "claude-cli"] }))[id]?.escolha).toMatchObject({ harness: "codex-cli", modelo: "gpt-5.6-sol", raciocinio: "high" });
  expect((await previasIa(deps, { motor: ["claude-cli"] }))[id]?.escolha).toBeNull();
});
it("não promete uma IA quando máquinas possíveis divergem ou não há executor", async () => {
  const { deps, id } = await cenario();
  expect((await previasIa(deps, { um: ["codex-cli"], outro: ["claude-cli"] }))[id]?.escolha).toBeNull();
  expect((await previasIa(deps, {}))[id]?.escolha).toBeNull();
});
it("máquina fixada no bot tem precedência sobre outra máquina com Claude", async () => {
  const { deps, id } = await cenario();
  const agente = (await deps.repos.agentes.buscar(id))!;
  vi.spyOn(deps.repos.agentes, "listar").mockResolvedValue([{ ...agente, maquinaId: "motor" }]);
  vi.spyOn(deps.repos.maquinaTokens, "listar").mockResolvedValue([{ id: "motor", nome: "Motor", prefixo: "nod", criadaEm: 1, ultimoUsoEm: Date.now(), revogadaEm: null, papel: "motor" }]);
  expect((await previasIa(deps, { motor: ["codex-cli"], outra: ["claude-cli"] }))[id]?.escolha?.harness).toBe("codex-cli");
});
it("não calcula a prévia de outro dono com as contas do visitante", async () => {
  const { deps, id } = await cenario();
  const agente = (await deps.repos.agentes.buscar(id))!;
  vi.spyOn(deps.repos.agentes, "listar").mockResolvedValue([{ ...agente, ownerId: "outra-pessoa" }]);
  expect(await previasIa(deps, { motor: ["codex-cli"] })).toEqual({});
});

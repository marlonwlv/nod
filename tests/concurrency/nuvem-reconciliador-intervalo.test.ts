import { afterEach, expect, it, vi } from "vitest";
import { comporApp, type App } from "../../src/adapters/http/compor.ts";
import { INTERVALO_RECONCILIADOR_NUVEM_MS } from "../../src/adapters/fundo/reconciliador-nuvem.ts";
import { db } from "../helpers/db.ts";
import { describeIntegracao } from "../helpers/integracao.ts";

/**
 * XUM-81: o reconciliador da nuvem nasce no `comporApp` e era o único laço de fundo sem intervalo injetável (15 s fixos)
 * e sem a fonte de pessoas do teste (varria o banco inteiro). O fuzz noturno põe todos os laços em 1 h; este ficava de
 * fora e regravava `maquinas_nuvem` entre um 429 de conta.entrar (ou 409 de conta.excluir) e o retrato dele, e o fuzz
 * acusava a rota (sementes 2138977148, 505357553 e 1994616849). A fonte de pessoas é um espião: cada volta do
 * reconciliador a consulta uma vez, sem tocar em máquina nenhuma (a lista vem vazia).
 */
const ENV = { NOD_EXECUTOR: "catcher", NOD_CREDENTIAL_KEY: "0".repeat(63) + "5", NOD_MAQUINA_NUVEM: "gcp" };

describeIntegracao("reconciliador da nuvem: o intervalo e a fonte de pessoas vêm de quem compõe", () => {
  let app: App | null = null;

  afterEach(async () => {
    await app?.fechar();
    app = null;
    vi.useRealTimers();
  });

  it("com nuvem.intervaloMs de 1 h, não roda aos 15 s e roda na hora, só com as pessoas da fonte injetada", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const listarPessoas = vi.fn(async () => []);
    app = comporApp({ db, env: ENV, listarPessoas, nuvem: { intervaloMs: 3_600_000 } });
    vi.advanceTimersByTime(INTERVALO_RECONCILIADOR_NUVEM_MS);
    await new Promise((r) => setTimeout(r, 50));
    expect(listarPessoas).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3_600_000 - INTERVALO_RECONCILIADOR_NUVEM_MS);
    await vi.waitFor(() => expect(listarPessoas).toHaveBeenCalledTimes(1));
  });

  it("sem o intervalo, segue o padrão de 15 s (produção não muda), também com a fonte injetada", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const listarPessoas = vi.fn(async () => []);
    app = comporApp({ db, env: ENV, listarPessoas });
    vi.advanceTimersByTime(INTERVALO_RECONCILIADOR_NUVEM_MS);
    await vi.waitFor(() => expect(listarPessoas).toHaveBeenCalledTimes(1));
  });
});

import { afterAll, expect, it } from "vitest";
import { criarCatcherDriver } from "../../src/adapters/executor/drivers/catcher.ts";
import { criarClienteNod } from "../../src/adapters/executor/cliente-nod.ts";
import { servidorCompleto, type ServidorCompleto } from "../helpers/servidor-completo.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";
import type { Agente } from "../../src/contracts/agente.ts";
import type { Conversa } from "../../src/contracts/conversa.ts";
import type { QuadroDto } from "../../src/contracts/quadro.ts";

let srv: ServidorCompleto;
const criados = { agentes: [] as string[], conversas: [] as string[] };
afterAll(async () => { if (srv) { await srv.fechar(); await limparPessoaE2E(srv.db, srv.dbDono, srv.pessoa, criados); await srv.desligar(); } }, 30000);
it("aprovação coletiva concorrente pela ferramenta real registra o lote uma vez e preserva a exceção", async () => {
  let roteiro = "";
  const resultados: { nome: string; conteudo: string; isError: boolean }[] = [];
  srv = await servidorCompleto({ nomePessoa: "Pessoa de teste", env: { NOD_QUADROS: "todos" }, drivers: ({ urlNod }) => {
    const driver = criarCatcherDriver({ urlNod, clienteNod: (lig) => {
      const cliente = criarClienteNod(lig);
      return { ...cliente, async chamarFerramenta(nome, args) {
        // Duas requisições HTTP reais com o mesmo token, disputando a trava do mesmo quadro.
        const respostas = nome === "gerir_quadro" && Array.isArray(args.acoes) && args.acoes.length > 0
          ? await Promise.all([cliente.chamarFerramenta(nome, args), cliente.chamarFerramenta(nome, args)])
          : [await cliente.chamarFerramenta(nome, args)];
        for (const r of respostas) resultados.push({ nome, ...r });
        return respostas[0]!;
      } };
    } });
    return [{ ...driver, async create(cfg) {
      const instancia = await driver.create(cfg);
      return { ...instancia, adapter(plano) { return instancia.adapter({ ...plano, entrada: { ...plano.entrada, texto: roteiro || plano.entrada.texto } }); } };
    } }];
  } });
  const onb = await srv.json<{ guia?: { id: string; conversaId: string } }>("GET", "onboarding");
  if (onb.guia) { criados.agentes.push(onb.guia.id); criados.conversas.push(onb.guia.conversaId); }
  await srv.json("POST", "onboarding/concluir", {});
  await srv.json("PUT", "preferencias", { experimentos: { quadro: true } });
  const b = await srv.json<{ agente: Agente; conversa: Conversa }>("POST", "agentes", { dono: "pessoa", nome: "Demo", descricao: "Cenário descartável de teste." });
  criados.agentes.push(b.agente.id); criados.conversas.push(b.conversa.id);
  await srv.json("POST", `agentes/${b.agente.id}/quadro`, {});
  await srv.json("PATCH", `agentes/${b.agente.id}/quadro/colunas/revisao`, { nome: "Evidência" });
  for (const titulo of ["Lote: primeira evidência", "Exceção: ainda não vista", "Lote: segunda evidência"]) await srv.json("POST", `agentes/${b.agente.id}/quadro/tarefas`, { titulo, status: "revisao" });
  const ler = async () => (await srv.json<{ quadro: QuadroDto }>("GET", `agentes/${b.agente.id}/quadro`)).quadro;
  const q = await ler();
  const excluida = q.tarefas.find((t) => t.numero === 2)!;
  const selecionadas = q.tarefas.filter((t) => t.id !== excluida.id);
  for (const t of q.tarefas) await srv.json("PATCH", `agentes/${b.agente.id}/quadro/tarefas/${t.id}`, { pergunta: "Aprova esta evidência?" });
  const antes = await ler();
  const texto = `Pode aprovar todas que estao na etapa de evidencias , exceto ${excluida.codigo} (ainda nao vi a evidencia)`;
  roteiro = `[[tool: gerir_quadro {"acoes":[]}]]\n[[tool: gerir_quadro ${JSON.stringify({ acoes: selecionadas.map((t) => ({ tipo: "responder", tarefa: t.codigo, pela_fala: true, avancar: false })) })}]]\n[[texto: A tentativa terminou. Confira o resultado no quadro.]]`;
  const envio = await srv.json<{ ids: { turno: string } }>("POST", `conversas/${b.conversa.id}/mensagens`, { texto });
  await srv.esperar(async () => resultados.length >= 3 ? true : null, { nome: "duas respostas concorrentes", timeoutMs: 30000 });
  const respostas = resultados.slice(1).map((r) => JSON.parse(r.conteudo) as { ok: boolean });
  expect(respostas.map((r) => r.ok).sort()).toEqual([false, true]);
  const depois = await ler();
  expect(depois.tarefas.find((t) => t.id === excluida.id)).toEqual(antes.tarefas.find((t) => t.id === excluida.id));
  for (const t of selecionadas) expect(depois.tarefas.find((x) => x.id === t.id)).toMatchObject({ resposta: texto, status: "revisao", respostaConversaId: b.conversa.id });
  expect(depois.tarefas.every((t) => t.status === "revisao")).toBe(true);
  await srv.esperar(async () => {
    const r = await srv.json<{ turno: { estado: string } }>("GET", `turnos/${envio.ids.turno}`);
    return r.turno.estado === "concluido" ? true : null;
  }, { nome: "turno assentado" });
}, 60000);

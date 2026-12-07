// XUM-48: o heartbeat da máquina (POST computador/estado) é a prova de que ela voltou a responder. Servidor completo com
// NOD_COMPUTADORES=motor e a ponte HTTP de verdade, mas SEM o laço do motor nem o supervisor: aqui só fala pela máquina o
// heartbeat que o teste manda. No e2e do computador o laço manda a foto ligada a cada 300 ms e ela limpava a falha por
// conta própria, no meio das asserções (o teste passava sem provar nada); parar o laço lá deixava o long-poll antigo vivo,
// que engolia o primeiro comando do teste seguinte.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Agente } from "../../src/contracts/agente.ts";
import type { FrotaDto } from "../../src/contracts/api.ts";
import type { EstadoComputadorRelatado } from "../../src/contracts/computador-motor.ts";
import type { Conversa } from "../../src/contracts/conversa.ts";
import type { FrameSse } from "../../src/contracts/frame.ts";
import { gerarParX25519 } from "../../src/adapters/computador/selo.ts";
import { criarPonteHttp } from "../../src/adapters/executor/ponte-http.ts";
import type { Escopo } from "../../src/shared/types.ts";
import { servidorCompleto, type ServidorCompleto, type SessaoDeTeste } from "../helpers/servidor-completo.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

type Bot = { agente: Agente; conversa: Conversa };
type Canal = ReturnType<typeof criarPonteHttp>["computador"];

describeIntegracao("XUM-48: o heartbeat da máquina limpa o computador fora do ar", () => {
  let srv: ServidorCompleto;
  let outra: SessaoDeTeste;
  const bots: Bot[] = [];
  const renovacoes: ReturnType<typeof setInterval>[] = [];
  let computadorId = "";
  let maquinaAtual = "";
  let canalAtual: Canal;
  let canalAntigo: Canal;
  let canalDaOutra: Canal;
  // A X25519 do supervisor da máquina atual (fica fixada no primeiro heartbeat, TOFU) vale para todas as fotos.
  const supervisorPub = gerarParX25519().publica;
  const foto = (): EstadoComputadorRelatado => ({ computadorId, ligado: true, supervisorPub, telas: [] });

  /** Uma máquina Linux conectada (a frota só mostra o computador com uma delas viva); o conectar se renova como no app. */
  async function maquina(sessao: SessaoDeTeste): Promise<{ id: string; canal: Canal }> {
    const { chave, dados } = await srv.json<{ chave: string; dados: { id: string } }>("POST", "maquinas/chaves", { nome: `pc-${randomUUID()}` }, sessao);
    const cliente = criarPonteHttp({ url: srv.url, chave, versao: "0.1.0" });
    const anuncio = { nome: "pc", versaoContrato: 1, plataforma: "linux", inventario: { estado: "pronto", versao: "fake-sem-custo", em: 0 }, computador: { estado: "pronto" } };
    await cliente.ponte.conectar(anuncio as Parameters<typeof cliente.ponte.conectar>[0]);
    renovacoes.push(setInterval(() => { void cliente.ponte.conectar(anuncio as Parameters<typeof cliente.ponte.conectar>[0]).catch(() => undefined); }, 5000));
    return { id: dados.id, canal: cliente.computador };
  }

  beforeAll(async () => {
    const outraEscopo: Escopo = { tenantId: "", pessoaId: randomUUID() };
    srv = await servidorCompleto({ env: { NOD_MODO: "compartilhado", NOD_COMPUTADORES: "motor" }, intervalos: { orquestradorMs: 3600000, schedulerMs: 3600000, expiracaoMs: 3600000 } });
    outraEscopo.tenantId = srv.pessoa.tenantId;
    await srv.dbDono`insert into pessoas (tenant_id, id, nome, iniciais) values (${outraEscopo.tenantId}, ${outraEscopo.pessoaId}, 'Outra E2E', 'OE') on conflict do nothing`;
    outra = srv.sessaoDe(outraEscopo);
    for (let i = 0; i < 2; i++) bots.push(await srv.json<Bot>("POST", "agentes", { dono: "pessoa", interativo: true }));
    const atual = await maquina(srv.pessoa);
    const antiga = await maquina(srv.pessoa);
    const daOutra = await maquina(outra);
    maquinaAtual = atual.id;
    canalAtual = atual.canal;
    canalAntigo = antiga.canal;
    canalDaOutra = daOutra.canal;
    computadorId = await srv.app.dentro(srv.pessoa, async (d) => {
      const c = await d.repos.computadores.obterDaPessoa(maquinaAtual);
      for (const b of bots) expect(await d.repos.computadores.vincularBot(c.id, b.agente.id)).toBe(true);
      return c.id;
    });
    // A outra pessoa tem o próprio computador, na máquina dela.
    await srv.app.dentro({ tenantId: outra.tenantId, pessoaId: outra.pessoaId }, (d) => d.repos.computadores.obterDaPessoa(daOutra.id));
  }, 60000);

  afterAll(async () => {
    for (const t of renovacoes) clearInterval(t);
    if (!srv) return;
    await srv.fechar();
    await limparPessoaE2E(srv.db, srv.dbDono, srv.pessoa, { agentes: bots.map((b) => b.agente.id), conversas: bots.map((b) => b.conversa.id) });
    await limparPessoaE2E(srv.db, srv.dbDono, { tenantId: outra.tenantId, pessoaId: outra.pessoaId }, { agentes: [], conversas: [] });
    await srv.desligar();
  }, 60000);

  const derrubar = (motivo: "maquina_sem_contato" | "navegador_nao_abriu" = "maquina_sem_contato") => srv.app.dentro(srv.pessoa, async (d) => {
    await d.repos.computadores.registrarSucesso(computadorId);
    await d.repos.computadores.registrarFalha(computadorId, { motivo, em: Date.now(), limite: 1 });
  });
  const fora = async () => (await srv.json<FrotaDto>("GET", "frota")).agentes.filter((a) => bots.some((b) => b.agente.id === a.id)).map((a) => a.computadorForaDoAr);
  const mensagens = () => srv.app.dentro(srv.pessoa, async (d) => Promise.all(bots.map((b) => d.repos.mensagens.listarDaConversa(b.conversa.id))))
    .then((porConversa) => porConversa.map((itens) => itens.map((m) => m.id)));
  const foraSemContato = [expect.objectContaining({ motivo: "maquina_sem_contato" }), expect.objectContaining({ motivo: "maquina_sem_contato" })];

  it("com o computador ligado ou dormindo, limpa a máquina sem contato de todos os bots, avisa a tela e não escreve no chat", async () => {
    for (const ligado of [true, false]) {
      await derrubar();
      expect(await fora()).toEqual(foraSemContato);
      const frames: FrameSse[] = [];
      const desinscrever = srv.app.barramento.inscrever(srv.pessoa.pessoaId, (frame) => { frames.push(frame); });
      const antes = await mensagens();
      try {
        expect(await canalAtual.estado({ ...foto(), ligado })).toBe(true);
      } finally { desinscrever(); }
      expect(await fora(), `ligado=${ligado}`).toEqual([null, null]);
      expect(frames).toContainEqual(expect.objectContaining({ tipo: "computador.mudou", dados: { agenteId: "", saude: true } }));
      expect(await mensagens()).toEqual(antes);
    }
  }, 30000);

  it("uma falha real do computador continua: o heartbeat só prova contato com a máquina", async () => {
    await derrubar("navegador_nao_abriu");
    for (const ligado of [true, false]) await canalAtual.estado({ ...foto(), ligado });
    expect(await fora()).toEqual([expect.objectContaining({ motivo: "navegador_nao_abriu" }), expect.objectContaining({ motivo: "navegador_nao_abriu" })]);
  }, 30000);

  it("o heartbeat de uma máquina antiga da pessoa ou da máquina de outra pessoa não limpa", async () => {
    await derrubar();
    for (const ligado of [true, false]) {
      await canalAntigo.estado({ ...foto(), ligado });
      await canalDaOutra.estado({ ...foto(), ligado });
    }
    expect(await fora()).toEqual(foraSemContato);
  }, 30000);

  it("a trava serializa: a falha gravada enquanto o heartbeat espera é limpa por ele, não sobrevive a ele", async () => {
    await srv.app.dentro(srv.pessoa, (d) => d.repos.computadores.registrarSucesso(computadorId));
    let heartbeat: Promise<boolean | "recusado"> | null = null;
    await srv.app.dentro(srv.pessoa, async (d) => {
      expect(await d.repos.computadores.travarDaPessoa(computadorId)).not.toBeNull();
      await d.repos.computadores.registrarFalha(computadorId, { motivo: "maquina_sem_contato", em: Date.now(), limite: 1 });
      heartbeat = canalAtual.estado({ ...foto(), ligado: false });
      // O heartbeat só segue depois que esta transação (com a falha) termina: ele espera na trava da linha.
      const ate = Date.now() + 15000;
      while (Date.now() < ate) {
        // Mesmo papel do app (nod_app): o pg_stat_activity só mostra a espera das sessões do próprio papel.
        const [l] = await srv.db<{ n: number }[]>`select count(*)::int as n from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock' and query ilike '%for update%'`;
        if (l!.n > 0) return;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error("o heartbeat não chegou a esperar a trava");
    });
    expect(await heartbeat!).toBe(true);
    expect(await fora()).toEqual([null, null]);
  }, 30000);
});

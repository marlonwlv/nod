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

  // XUM-84: a ação do bot trava a tela antes de registrar a saúde; o heartbeat trava o computador antes de
  // reconciliar a mesma tela. As duas entradas precisam adotar a mesma ordem para não formar o ciclo 40P01.
  it("a tela travada por uma ação e o heartbeat concorrente não entram em deadlock", async () => {
    const tela = await srv.app.dentro(srv.pessoa, (d) => d.repos.computadorTelas.obter(computadorId, bots[0]!.agente.id));
    expect(tela).not.toBeNull();
    let heartbeat: Promise<boolean | "recusado"> | null = null;
    await srv.app.dentro(srv.pessoa, async (d) => {
      expect(await d.repos.computadorTelas.travar(tela!.id)).not.toBeNull();
      heartbeat = canalAtual.estado({
        ...foto(),
        telas: [{ agenteId: bots[0]!.agente.id, estado: "aberta", ultimaAcaoEm: Date.now(), memoriaMb: 987654 }],
      });
      const ate = Date.now() + 15000;
      for (;;) {
        const [l] = await srv.db<{ n: number }[]>`select count(*)::int as n from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'
            and (query ilike '%computadores%' or query ilike '%computador_telas%')`;
        if (l!.n > 0) break;
        if (Date.now() > ate) throw new Error("o heartbeat não chegou a esperar a trava");
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(await d.repos.computadores.travarDaPessoa(computadorId)).not.toBeNull();
    });
    expect(await heartbeat!).toBe(true);
    expect((await srv.app.dentro(srv.pessoa, (d) => d.repos.computadorTelas.porId(tela!.id)))?.memoriaMb).toBe(987654);
  }, 30000);

  it("a conclusão de iniciar que falhou não libera a tela antes de adquirir a trava do computador", async () => {
    const tela = await srv.app.dentro(srv.pessoa, (d) => d.repos.computadorTelas.obter(computadorId, bots[0]!.agente.id));
    expect(tela).not.toBeNull();
    expect(await canalAtual.estado({ ...foto(), ligado: false })).toBe(true);
    const iniciar = srv.chamar("POST", `agentes/${bots[0]!.agente.id}/computador`, { operacao: "iniciar" });
    let comando: { id: string } | undefined;
    for (const ate = Date.now() + 15000; !comando && Date.now() < ate;) {
      const r = await canalAtual.puxar();
      if (Array.isArray(r)) comando = r.find((c) => c.tipo === "iniciar");
    }
    expect(comando).toBeTruthy();
    await srv.app.dentro(srv.pessoa, async (d) => {
      expect(await d.repos.computadores.travarDaPessoa(computadorId)).not.toBeNull();
      expect(await canalAtual.resultado({ id: comando!.id, desfecho: "falhou", motivo: "nao_iniciou" })).toBe(true);
      const ate = Date.now() + 15000;
      for (;;) {
        const [l] = await srv.db<{ n: number }[]>`select count(*)::int as n from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock' and query ilike '%computadores%'`;
        if (l!.n > 0) break;
        if (Date.now() > ate) throw new Error("a conclusão de iniciar não chegou a esperar a trava do computador");
        await new Promise((r) => setTimeout(r, 50));
      }
      await d.repos.computadorTelas.relatar(tela!.id, { memoriaMb: 876543, ultimaAcaoEm: null });
    });
    expect((await iniciar).status).toBe(409);
    expect((await srv.app.dentro(srv.pessoa, (d) => d.repos.computadorTelas.porId(tela!.id)))?.memoriaMb).toBe(876543);
  }, 30000);

  it("a limpeza da fila ociosa trava o computador antes de alterar qualquer tela", async () => {
    const [esperando, ociosa] = await srv.app.dentro(srv.pessoa, async (d) => {
      const a = (await d.repos.computadorTelas.obter(computadorId, bots[0]!.agente.id))!;
      const b = (await d.repos.computadorTelas.obter(computadorId, bots[1]!.agente.id))!;
      const agora = Date.now();
      await d.repos.computadorTelas.mudarEstado(a.id, "esperando", agora - 20 * 60_000);
      await d.repos.computadorTelas.configurar(a.id, { atividadeEm: agora - 20 * 60_000 });
      await d.repos.computadorTelas.mudarEstado(b.id, "aberta", agora);
      await d.repos.computadorTelas.configurar(b.id, { atividadeEm: agora - 30 * 60_000 });
      return [a, b];
    });
    let desligar: Promise<number> | null = null;
    await srv.app.dentro(srv.pessoa, async (d) => {
      expect(await d.repos.computadores.travarDaPessoa(computadorId)).not.toBeNull();
      desligar = srv.app.computadores!.desligarOciosos(srv.pessoa, new Set([ociosa.id]), 15 * 60_000);
      const ate = Date.now() + 15000;
      for (;;) {
        const [l] = await srv.db<{ n: number }[]>`select count(*)::int as n from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock' and query ilike '%computadores%'`;
        if (l!.n > 0) break;
        if (Date.now() > ate) throw new Error("a limpeza ociosa não chegou a esperar a trava do computador");
        await new Promise((r) => setTimeout(r, 50));
      }
      await d.repos.computadorTelas.relatar(esperando.id, { memoriaMb: 765432, ultimaAcaoEm: null });
    });
    let comando: { id: string } | undefined;
    for (const ate = Date.now() + 15000; !comando && Date.now() < ate;) {
      const r = await canalAtual.puxar();
      if (Array.isArray(r)) comando = r.find((c) => c.tipo === "fechar_tela");
    }
    expect(comando).toBeTruthy();
    expect(await canalAtual.resultado({ id: comando!.id, desfecho: "ok" })).toBe(true);
    expect(await desligar!).toBe(1);
    expect((await srv.app.dentro(srv.pessoa, (d) => d.repos.computadorTelas.porId(esperando.id)))?.memoriaMb).toBe(765432);
  }, 30000);

  // Main vermelha após o #501 (e2e 2/2, "Atualizar e Redefinir pelo painel"): o fim da operação fechava as telas e SÓ
  // DEPOIS mexia no computador; o heartbeat trava o computador e depois mexe nas telas. Com o heartbeat no meio, as duas
  // transações se esperavam (40P01): a operação ficava "em curso" para sempre e o painel respondia 409.
  it("a operação que termina com o heartbeat segurando o computador não cai em deadlock e encerra", async () => {
    const tela = await srv.app.dentro(srv.pessoa, async (d) => {
      const t = (await d.repos.computadorTelas.obter(computadorId, bots[0]!.agente.id))!;
      await d.repos.computadorTelas.mudarEstado(t.id, "aberta", Date.now());
      return t;
    });
    expect((await srv.chamar("POST", "computador", { operacao: "atualizar" })).status).toBe(200);
    let comando: { id: string } | undefined;
    for (const ate = Date.now() + 15000; !comando && Date.now() < ate;) {
      const r = await canalAtual.puxar();
      if (Array.isArray(r)) comando = r.find((c) => c.tipo === "atualizar");
    }
    expect(comando).toBeTruthy();
    // O heartbeat: trava o computador (reconciliarComputador) e, com ele travado, fecha a tela que o supervisor não relata.
    await srv.app.dentro(srv.pessoa, async (d) => {
      expect(await d.repos.computadores.travarDaPessoa(computadorId)).not.toBeNull();
      expect(await canalAtual.resultado({ id: comando!.id, desfecho: "ok" })).toBe(true);
      // O fim da operação chega e espera a trava do computador (antes da correção, já segurando a tela).
      const ate = Date.now() + 15000;
      for (;;) {
        const [l] = await srv.db<{ n: number }[]>`select count(*)::int as n from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock' and query ilike '%computadores%'`;
        if (l!.n > 0) break;
        if (Date.now() > ate) throw new Error("o fim da operação não chegou a esperar a trava do computador");
        await new Promise((r) => setTimeout(r, 50));
      }
      await d.repos.computadorTelas.mudarEstado(tela.id, "fechada", Date.now(), ["aberta", "abrindo", "fechando"]);
    });
    const ate = Date.now() + 15000;
    while ((await srv.app.dentro(srv.pessoa, (d) => d.repos.computadores.daPessoa()))?.operacao) {
      if (Date.now() > ate) throw new Error("a operação não encerrou");
      await new Promise((r) => setTimeout(r, 100));
    }
    expect((await srv.app.dentro(srv.pessoa, (d) => d.repos.computadorTelas.porId(tela.id)))?.estado).toBe("fechada");
  }, 60000);
});

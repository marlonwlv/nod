// NOD-502 (QA do PR #421, 2026-12-01): o tropeço de segundos no navegador do Mac/PC, de ponta a ponta. Servidor completo
// com NOD_NAVEGADOR_NA_MAQUINA=1 → ponte HTTP de verdade (chave de máquina, conectar com `x-nod-versao`, long-poll
// `navegador/puxar`) → o laço do navegador da máquina (iniciarNavegadorDaMaquina, o mesmo do app do Mac e do motor do
// Windows) com um motor falso (nunca sobe Chrome). O long-poll é cortado no fetch da máquina (o em voo é abortado; os
// seguintes levam 404 ou ECONNREFUSED) e o relógio do processo salta para a máquina sair da presença (45 s) sem o teste
// esperar 45 s de verdade. O bot chama as ferramentas pelo HTTP interno com o token do turno, como o CLI.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { Agente } from "../../src/contracts/agente.ts";
import type { Conversa } from "../../src/contracts/conversa.ts";
import type { PlanoTurno } from "../../src/contracts/plano-turno.ts";
import type { ResultadoChamada } from "../../src/use-cases/chamar-ferramenta.ts";
import { emitirPlanoTurno } from "../../src/use-cases/emitir-plano-turno.ts";
import { iniciarNavegadorDaMaquina, type NavegadorDaMaquina } from "../../src/adapters/executor/navegador.ts";
import { criarPonteHttp } from "../../src/adapters/executor/ponte-http.ts";
import type { MotorNavegador } from "../../src/adapters/navegador/motor-agent-browser.ts";
import { DETECTAR_DESAFIO } from "../../src/adapters/fundo/navegadores.ts";
import { definirDestinoDoLog } from "../../src/obs/log.ts";
import { servidorCompleto, type ServidorCompleto } from "../helpers/servidor-completo.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

type Bot = { agente: Agente; conversa: Conversa };
const agoraReal = Date.now.bind(Date);
let salto = 0;
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** O long-poll do navegador da máquina, cortável: o em voo é abortado e os seguintes levam 404 ou ECONNREFUSED, alternados. */
function corteDoNavegador() {
  let cortado = false;
  let tentativas = 0;
  const emVoo = new Set<AbortController>();
  const fetchImpl: typeof fetch = async (url, init) => {
    if (!String(url).endsWith("/navegador/puxar")) return fetch(url, init);
    if (cortado) {
      if (++tentativas % 2) return new Response(JSON.stringify({ codigo: "nao_encontrado" }), { status: 404, headers: { "content-type": "application/json" } });
      throw new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) });
    }
    const ctrl = new AbortController();
    emVoo.add(ctrl);
    init?.signal?.addEventListener("abort", () => ctrl.abort(init.signal?.reason));
    try { return await fetch(url, { ...init, signal: ctrl.signal }); } finally { emVoo.delete(ctrl); }
  };
  // O long-poll em voo cai como um socket fechado no meio (o que o fetch do Node dá numa troca de rede ou num reset).
  const socketCaiu = () => Object.assign(new TypeError("terminated"), { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) });
  return { fetchImpl, cortar() { cortado = true; for (const c of emVoo) c.abort(socketCaiu()); }, religar() { cortado = false; } };
}

/** O motor da máquina (falso): anota o que o servidor mandou rodar nela. */
function motorFalso(ops: string[]): MotorNavegador {
  let url = "about:blank";
  return new Proxy({} as MotorNavegador, {
    get(_t, op: string) {
      if (op === "then") return undefined;
      return async (...args: unknown[]) => {
        if (op === "avaliar" && args[1] === DETECTAR_DESAFIO) return null;
        ops.push(op === "abrir" ? `abrir ${String(args[1])}` : op);
        if (op === "abrir") { url = String(args[1]); return { url, titulo: "Exemplo" }; }
        if (op === "url") return url;
        if (op === "ler") return { url, arvore: "- heading \"Exemplo\" [ref=e1]", refs: { e1: { papel: "heading", nome: "Exemplo" } } };
        if (op === "abas") return [{ id: "t1", titulo: "Exemplo", url, ativa: true }];
        if (op === "print") return { jpeg: "" };
        return undefined;
      };
    },
  });
}

for (const plataforma of ["darwin", "win32"] as const) {
  const aparelho = plataforma === "darwin" ? "Mac" : "PC";
  describeIntegracao(`navegador do bot: o ${aparelho} que tropeça por segundos volta sozinho (NOD-502, servidor + ponte HTTP reais)`, () => {
    let srv: ServidorCompleto;
    const bots: Bot[] = [];
    const lacos: NavegadorDaMaquina[] = [];
    const timers: NodeJS.Timeout[] = [];
    const linhas: Record<string, unknown>[] = [];

    beforeAll(async () => {
      salto = 0;
      vi.spyOn(Date, "now").mockImplementation(() => agoraReal() + salto);
      definirDestinoDoLog((l) => { try { linhas.push(JSON.parse(l) as Record<string, unknown>); } catch { /* linha que não é JSON */ } });
      srv = await servidorCompleto({ env: { NOD_MODO: "compartilhado", NOD_NAVEGADOR_NA_MAQUINA: "1" }, intervalos: { orquestradorMs: 3_600_000, schedulerMs: 3_600_000, expiracaoMs: 3_600_000, leaseMs: 3_600_000 } });
      bots.push(await srv.json<Bot>("POST", "agentes", { dono: "pessoa", interativo: true }));
      // O processo deixa de ser "recém-iniciado" (105 s): daqui em diante só a versão e a presença decidem.
      salto += 2 * 60_000;
    }, 60_000);

    afterAll(async () => {
      for (const l of lacos) l.parar();
      for (const t of timers) clearInterval(t);
      definirDestinoDoLog(null);
      if (srv) {
        await srv.fechar();
        await limparPessoaE2E(srv.db, srv.dbDono, srv.pessoa, { agentes: bots.map((b) => b.agente.id), conversas: bots.map((b) => b.conversa.id) });
        await srv.desligar();
      }
      vi.restoreAllMocks();
    }, 60_000);

    /** A máquina da pessoa: chave, conectar com a versão do app, o anúncio a cada 2 s (o laço de turnos vivo) e o laço do navegador. */
    async function ligarMaquina(versao: string, navegador: boolean) {
      const { chave, dados } = await srv.json<{ chave: string; dados: { id: string } }>("POST", "maquinas/chaves", { nome: `${aparelho} ${versao}` });
      const corte = corteDoNavegador();
      const cliente = criarPonteHttp({ url: srv.url, chave, versao, fetchImpl: corte.fetchImpl });
      const anuncio = { machineId: dados.id, nome: `${aparelho} ${versao}`, versaoContrato: 1, plataforma, inventario: { estado: "pronto", versao: "fake-sem-custo", em: 0 } } as Parameters<typeof cliente.ponte.conectar>[0];
      await cliente.ponte.conectar(anuncio);
      let vivo = true;
      const anunciar = () => (vivo ? cliente.ponte.anunciarInventario(anuncio).catch(() => undefined) : Promise.resolve());
      timers.push(setInterval(() => { void anunciar(); }, 2_000));
      const ops: string[] = [];
      let laco: NavegadorDaMaquina | null = null;
      if (navegador) { laco = iniciarNavegadorDaMaquina({ canal: cliente.navegador, motor: async () => motorFalso(ops), aleatorio: () => 0 }); lacos.push(laco); }
      return { id: dados.id, corte, ops, anunciar, desligar() { vivo = false; laco?.parar(); } };
    }

    async function plano(b: Bot): Promise<PlanoTurno> {
      return srv.app.dentro(srv.pessoa, async (d) => {
        await d.tx(async (trx) => { await trx`update agentes set confirmado = true where id = ${b.agente.id}`; });
        const t = await d.repos.turnos.enfileirar({ executor: "catcher", agenteId: b.agente.id, conversaId: b.conversa.id, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "abre o site", entradaConfianca: "confiavel", modelo: "auto", harness: "auto" });
        return (await emitirPlanoTurno(d, { turnoId: t!.id, machineId: randomUUID(), executor: "catcher" })).data;
      });
    }
    async function ferramenta(p: PlanoTurno, nome: string, argumentos: Record<string, unknown> = {}): Promise<ResultadoChamada> {
      const r = await fetch(`${srv.url}/api/interno/ferramentas/${nome}`, { method: "POST", headers: { authorization: `Bearer ${p.tokenDeTurno}`, "content-type": "application/json" }, body: JSON.stringify({ argumentos }) });
      expect(r.status).toBe(200);
      return await r.json() as ResultadoChamada;
    }
    const corpoDe = (r: ResultadoChamada) => ("conteudo" in r ? JSON.parse(r.conteudo) as Record<string, unknown> : {});
    const operar = (b: Bot, operacao: string) => srv.chamar("POST", `agentes/${b.agente.id}/navegador`, { operacao });

    it(`${plataforma}: o long-poll cai por segundos, a ferramenta espera o ${aparelho} voltar e roda; sem voltar, "reconectando" (nunca "atualize"); só o app abaixo da rc.10 pede atualizar`, async () => {
      const bot = bots[0]!;
      const maq = await ligarMaquina("1.0.0-rc.16", true);
      const turno = await plano(bot);

      // 1. Ligado: a ferramenta roda no aparelho.
      await srv.esperar(async () => (await (await srv.chamar("GET", `agentes/${bot.agente.id}/navegador/lugar`)).json() as { maquinas?: unknown; agora?: unknown }) !== null, { nome: "painel" });
      expect(await ferramenta(turno, "navegador_abrir", { url: "https://exemplo.com/um" })).toMatchObject({ ok: true });
      expect(maq.ops).toContain("abrir https://exemplo.com/um");

      // 2. O long-poll cai (o em voo abortado; 404 e ECONNREFUSED nos seguintes) e o aparelho sai da presença (45 s).
      maq.corte.cortar();
      await esperar(1_500);
      salto += 50_000;
      await maq.anunciar();
      const inicio = agoraReal();
      let resolvida = false;
      const chamada = ferramenta(turno, "navegador_abrir", { url: "https://exemplo.com/dois" }).finally(() => { resolvida = true; });
      await esperar(1_500);
      // O servidor espera o aparelho (não responde "não deu" na hora).
      expect(resolvida).toBe(false);
      maq.corte.religar();
      expect(await chamada).toMatchObject({ ok: true });
      expect(maq.ops).toContain("abrir https://exemplo.com/dois");
      expect(agoraReal() - inicio).toBeLessThan(30_000);
      // A máquina registrou a primeira falha com o código (o long-poll abortado; as seguintes, 404 e rede, ficam na conta
      // da amostragem) e a volta com a série; o servidor, a espera que deu certo.
      const falhas = linhas.filter((l) => l.evento === "navegador_puxar_falhou");
      expect(falhas[0]).toMatchObject({ codigo: "servidor_fora", detalhe: "UND_ERR_SOCKET", seguidas: 1, espera_ms: 1_000 });
      expect(falhas).toHaveLength(1);
      expect(linhas.find((l) => l.evento === "navegador_puxar_voltou")).toMatchObject({ seguidas: expect.any(Number) });
      expect(Number(linhas.find((l) => l.evento === "navegador_puxar_voltou")?.seguidas)).toBeGreaterThanOrEqual(2);
      expect(linhas.filter((l) => l.evento === "navegador_reconexao_esperada").at(-1)).toMatchObject({ voltou: true });

      // 3. A pessoa clica "ligar" com o aparelho tropeçando: espera ele voltar e liga, sem 409.
      maq.corte.cortar();
      await esperar(1_000);
      salto += 50_000;
      await maq.anunciar();
      const ligar = operar(bot, "ligar");
      await esperar(1_500);
      maq.corte.religar();
      expect((await ligar).status).toBe(200);

      // 4. O aparelho não volta: a segunda chamada do mesmo turno não espera de novo e diz "reconectando"; o 409 da pessoa
      // (depois da espera de 30 s) também. Nenhum dos dois manda atualizar o app.
      maq.corte.cortar();
      await esperar(1_000);
      salto += 50_000;
      await maq.anunciar();
      const espera = corpoDe(await ferramenta(turno, "navegador_abrir", { url: "https://exemplo.com/tres" }));
      expect(espera).toMatchObject({ erro: "espera" });
      expect(String(espera.instrucao)).toMatch(/reconectando/);
      expect(String(espera.instrucao)).not.toMatch(/atualiz/i);
      const vista = await srv.json<{ vista: { erro?: { causa?: string } | null } }>("GET", `agentes/${bot.agente.id}/navegador`);
      expect(vista.vista.erro?.causa).toBe(`O navegador do seu ${aparelho} está reconectando`);
      const recusa = await operar(bot, "retomar");
      expect(recusa.status).toBe(409);
      const corpo409 = await recusa.json() as { motivo: string; mensagem: string };
      expect(corpo409.motivo).toBe("aparelho_reconectando");
      expect(corpo409.mensagem).toMatch(/reconectando/);
      expect(corpo409.mensagem).not.toMatch(/atualiz/i);
      expect(maq.ops).not.toContain("abrir https://exemplo.com/tres");

      // 5. O aparelho em dia some de vez (sem contato há mais de 105 s) e um app de verdade velho (rc.9, sem o laço do
      // navegador) conecta: só esse pede atualizar, na hora (sem a espera de 30 s).
      maq.desligar();
      salto += 3 * 60_000;
      const velho = await ligarMaquina("1.0.0-rc.9", false);
      await velho.anunciar();
      const outroTurno = await plano(bot);
      const antes = agoraReal();
      const atualize = corpoDe(await ferramenta(outroTurno, "navegador_abrir", { url: "https://exemplo.com/quatro" }));
      expect(atualize).toMatchObject({ erro: "espera" });
      expect(String(atualize.instrucao)).toMatch(/atualiz/i);
      const recusaVelho = await operar(bot, "retomar");
      expect(recusaVelho.status).toBe(409);
      expect(await recusaVelho.json()).toMatchObject({ motivo: "app_sem_navegador" });
      expect(agoraReal() - antes).toBeLessThan(10_000);

      // 6. Nada conectado nem recente (o app fechado de verdade, há mais de 105 s): "desligado", também na hora.
      velho.desligar();
      salto += 3 * 60_000;
      const terceiroTurno = await plano(bot);
      const antesDesligado = agoraReal();
      const desligado = corpoDe(await ferramenta(terceiroTurno, "navegador_abrir", { url: "https://exemplo.com/cinco" }));
      expect(desligado).toMatchObject({ erro: "espera" });
      expect(String(desligado.instrucao)).not.toMatch(/reconectando|atualiz/i);
      const recusaDesligado = await operar(bot, "retomar");
      expect(recusaDesligado.status).toBe(409);
      expect(await recusaDesligado.json()).toMatchObject({ motivo: "aparelho_desligado" });
      expect(agoraReal() - antesDesligado).toBeLessThan(10_000);
    }, 150_000);
  });
}

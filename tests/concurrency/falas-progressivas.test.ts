import { portao } from "../helpers/portao.ts";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirChrome, avaliar, type Cdp } from "../../scripts/carga-tela/cdp.ts";
import { cookieDeSessao } from "../../src/adapters/http/rotas/tela.ts";
import { criarCatcherDriver } from "../../src/adapters/executor/drivers/catcher.ts";
import { criarFalaDoMeio } from "../../src/domain/mensagem-no-meio.ts";
import { criarFalaPorBloco } from "../../src/domain/fala-por-bloco.ts";
import { classificarResultado } from "../../src/domain/stream-json.ts";
import type { EventoStream } from "../../src/contracts/turno.ts";
import type { ConversaDto, RespostaMutacao } from "../../src/contracts/api.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { servidorCompleto, type ServidorCompleto } from "../helpers/servidor-completo.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

const web = join(process.cwd(), "dist/web");
const descrever = process.env.NOD_CHROME && existsSync(join(web, "index.html")) ? describeIntegracao : describe.skip;
const pasta = process.env.FALAS_VIDEO;
const antes = process.env.FALAS_ANTES === "1";
const falas = ["Encontrei duas opções.", "A segunda chega amanhã.", "Consulta concluída."];
const pausaVideo = async () => { if (pasta) await new Promise((r) => setTimeout(r, 1600)); }; // Só legibilidade do vídeo; não decide ordem.

descrever("falas progressivas: persistência, eventos e Chrome reais", () => {
  let srv: ServidorCompleto;
  let cdp: Cdp;
  let dir: string;
  let bot: { agente: { id: string }; conversa: { id: string } };
  let portoes = [portao(), portao()];
  let chegou = [portao(), portao()];
  const tempos: number[] = [];
  let inicio = Date.now();
  const esperar = async (expr: string) => srv.esperar(() => avaliar<boolean>(cdp, `!!(${expr})`), { nome: expr, timeoutMs: 20000 });
  const texto = () => avaliar<string>(cdp, "document.querySelector('#timeline')?.innerText ?? ''");
  async function legenda(etapa: string) {
    await avaliar(cdp, `(() => { let e=document.getElementById('prova-falas'); if(!e){e=document.createElement('div');e.id='prova-falas';e.style='position:fixed;top:4px;left:4px;z-index:999999;padding:12px;background:var(--surface-raised);color:var(--ink);border:1px solid var(--ink-3)';document.body.append(e);}e.textContent=${JSON.stringify(`XUM-35 · Mostrar mensagens enquanto o bot trabalha · ${process.env.FALAS_PR ?? "PR em preparação"} · ${antes ? "ANTES" : "DEPOIS"} · ${etapa} · ${((Date.now() - inicio) / 1000).toFixed(1)} s`)};})()`);
  }
  async function abrir() {
    await cdp.enviar("Page.navigate", { url: srv.url });
    await esperar(`document.querySelector('[data-bot-contexto="${bot.agente.id}"]')`);
    await avaliar(cdp, `document.querySelector('[data-bot-contexto="${bot.agente.id}"] [data-act="abrir-conversa"], button[data-bot-contexto="${bot.agente.id}"]').click()`);
    await esperar("document.querySelector('#timeline')");
  }
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "nod-falas-e2e-"));
    srv = await servidorCompleto({ env: { NOD_STATIC_DIR: web, NOD_HOME: dir }, drivers: ({ urlNod }) => {
      const catcher = criarCatcherDriver({ urlNod });
      return [{ ...catcher, async create(cfg) {
        const instance = await catcher.create(cfg);
        return { ...instance, adapter(plano) {
          if (!plano.entrada.texto.includes("Compare as opções")) return instance.adapter(plano);
          const barreiras = portoes;
          const avisos = chegou;
          let interrompido = false;
          return {
            async interromper() { interrompido = true; for (const p of barreiras) p.resolve(); },
            async rodarTurno(sinks) {
              const meio = criarFalaDoMeio();
              const porBloco = criarFalaPorBloco(meio);
              const eventos: EventoStream[] = [];
              const emitir = (ev: EventoStream) => {
                eventos.push(ev); sinks.evento(ev);
                if (ev.tipo === "delta") sinks.delta(ev.texto);
                const fala = porBloco.avaliar(ev);
                if (fala !== null) sinks.falaIntermediaria?.(fala);
              };
              await sinks.sinal("attempted"); await sinks.sinal("promptSubmitted");
              for (const [i, fala] of falas.entries()) {
                emitir({ tipo: "delta", texto: fala });
                emitir({ tipo: "texto_bloco", texto: fala });
                if (i < 2) {
                  emitir({ tipo: "tool_use", id: `consulta-${i}`, nome: "consultar", input: {} });
                  avisos[i]!.resolve();
                  await barreiras[i]!.promise;
                  if (interrompido || plano.entrada.texto.includes("erro controlado")) {
                    return classificarResultado({ eventos, exitCode: 1, signal: interrompido ? "SIGTERM" : null, stderr: "", falaDoMeio: meio, interrompidoPeloDriver: interrompido });
                  }
                  emitir({ tipo: "tool_result", toolUseId: `consulta-${i}`, isError: false, texto: "ok" });
                }
              }
              emitir({ tipo: "result", sucesso: true, subtype: "success", texto: falas[2]!, sessaoCli: null, custoUsd: 0, tokens: { entrada: 0, saida: 0, cacheLeitura: 0, cacheCriacao: 0 }, numTurnos: 1, negacoesPermissao: [], erroCru: null });
              return classificarResultado({ eventos, exitCode: 0, signal: null, stderr: "", falaDoMeio: meio });
            },
          };
        } };
      } }];
    } });
    await srv.json("POST", "onboarding/concluir", {});
    bot = await srv.json("POST", "agentes", { dono: "pessoa", nome: "Assistente de compras", interativo: true });
    process.env.CARGA_CHROME = process.env.NOD_CHROME;
    cdp = (await abrirChrome(0, join(dir, "chrome"))).cdp;
    await cdp.enviar("Page.enable"); await cdp.enviar("Network.enable");
    await cdp.enviar("Network.setCookie", { name: "nod_sessao", value: cookieDeSessao(srv.pessoa.cookie), domain: new URL(srv.url).hostname, path: "/" });
    await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    if (pasta) {
      mkdirSync(pasta, { recursive: true });
      cdp.ouvir("Page.screencastFrame", (f) => {
        const n = tempos.length;
        tempos.push(Number((f.metadata as { timestamp: number }).timestamp));
        writeFileSync(join(pasta, `${String(n).padStart(6, "0")}.png`), Buffer.from(String(f.data), "base64"));
        void cdp.enviar("Page.screencastFrameAck", { sessionId: f.sessionId });
      });
      await cdp.enviar("Page.startScreencast", { format: "png" });
    }
    await abrir();
  }, 120000);
  afterAll(async () => {
    portoes.forEach((p) => p.resolve());
    if (pasta) writeFileSync(join(pasta, "tempos.json"), JSON.stringify(tempos));
    cdp?.fechar();
    if (srv) {
      await srv.fechar();
      await limparPessoaE2E(srv.db, srv.dbDono, srv.pessoa, { agentes: bot ? [bot.agente.id] : [], conversas: bot ? [bot.conversa.id] : [] });
      await srv.desligar();
    }
    if (dir) rmSync(dir, { recursive: true, force: true });
  }, 30000);
  it("publica antes do fim, mantém atividade e recarrega sem duplicação", async () => {
    inicio = Date.now();
    await legenda("App real; executor de teste com barreiras"); await pausaVideo();
    const r = await srv.json<RespostaMutacao>("POST", `conversas/${bot.conversa.id}/mensagens`, { texto: "Compare as opções de entrega." });
    await chegou[0]!.promise;
    await legenda("Primeira fala emitida; conclusão bloqueada");
    if (!antes) await esperar(`document.querySelector('#timeline')?.innerText.includes(${JSON.stringify(falas[0])})`);
    await pausaVideo();
    const turno = () => srv.json<{ turno: { estado: string } }>("GET", `turnos/${r.ids.turno}`);
    expect((await turno()).turno.estado).toBe("despachando");
    if (!antes) expect(await texto()).toContain(falas[0]);
    else expect(await texto()).not.toContain(falas[0]);
    portoes[0]!.resolve();
    await chegou[1]!.promise;
    await legenda("Segunda fala emitida; conclusão ainda bloqueada");
    if (!antes) await esperar(`document.querySelector('#timeline')?.innerText.includes(${JSON.stringify(falas[1])})`);
    await pausaVideo();
    expect((await turno()).turno.estado).toBe("despachando");
    if (antes) expect(await texto()).not.toContain(falas[1]);
    if (!antes) {
      await abrir();
      await esperar(`document.querySelector('#timeline')?.innerText.includes(${JSON.stringify(falas[1])})`);
      const t = await texto();
      expect(t.split(falas[0]!).length - 1).toBe(1);
      expect(t.split(falas[1]!).length - 1).toBe(1);
      expect(t.indexOf(falas[0]!)).toBeLessThan(t.indexOf(falas[1]!));
      await legenda("Reload: duas falas preservadas; bot ainda trabalhando"); await pausaVideo();
    }
    portoes[1]!.resolve();
    await srv.esperar(async () => (await turno()).turno.estado === "concluido", { nome: "turno concluído" });
    await esperar(`document.querySelector('#timeline')?.innerText.includes(${JSON.stringify(falas[2])})`);
    await legenda("Turno concluído"); await pausaVideo();
    if (!antes) for (const fala of falas) expect((await texto()).split(fala).length - 1).toBe(1);
  }, 60000);
  if (!pasta) for (const fim of ["erro controlado", "parar"]) {
    it(`preserva a fala gravada quando termina por ${fim}`, async () => {
      portoes = [portao(), portao()]; chegou = [portao(), portao()];
      const r = await srv.json<RespostaMutacao>("POST", `conversas/${bot.conversa.id}/mensagens`, { texto: `Compare as opções: ${fim}` });
      await chegou[0]!.promise;
      const ler = () => srv.json<ConversaDto>("GET", `conversas/${bot.conversa.id}/mensagens`);
      await srv.esperar(async () => (await ler()).mensagens.some((m) => m.turnoId === r.ids.turno && m.texto === falas[0]), { nome: "primeira fala persistida" });
      if (fim === "parar") await srv.json("POST", `conversas/${bot.conversa.id}/parar`, {});
      else portoes[0]!.resolve();
      await srv.esperar(async () => (await srv.json<{ turno: { estado: string } }>("GET", `turnos/${r.ids.turno}`)).turno.estado === "interrompido", { nome: "turno interrompido" });
      const mensagens = (await ler()).mensagens.filter((m) => m.turnoId === r.ids.turno);
      expect(mensagens.filter((m) => m.texto === falas[0])).toHaveLength(1);
      expect(mensagens.some((m) => m.texto === falas[1] || m.texto === falas[2])).toBe(false);
      await abrir();
      await esperar(`document.querySelector('#timeline')?.innerText.includes(${JSON.stringify(falas[0])})`);
    }, 30000);
  }

});

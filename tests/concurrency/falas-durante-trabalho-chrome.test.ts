import { createServer, type ServerResponse } from "node:http";
import { appendFile, chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { criarClaudeCliDriver } from "../../src/adapters/executor/drivers/claude-cli.ts";
import { criarCodexCliDriver } from "../../src/adapters/executor/drivers/codex-cli.ts";
import type { Driver } from "../../src/adapters/executor/spi.ts";
import type { Mensagem } from "../../src/contracts/mensagem.ts";
import { cookieDeSessao } from "../../src/adapters/http/rotas/tela.ts";
import { abrirChrome, avaliar } from "../../scripts/carga-tela/cdp.ts";
import { acharChrome } from "../../src/adapters/tela/capturador-cdp.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { servidorCompleto } from "../helpers/servidor-completo.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

// Drivers de produção, CLI simulado; HTTP, Postgres, SSE, REST e Chrome reais.
// O emissor fica bloqueado no portão HTTP até o DOM provar a fala anterior.
// Sem Chromium (os jobs e2e numerados) o arquivo nem entra: o `-chrome` no nome o leva ao job `navegador`. O Chrome abre
// antes do servidor, para uma falha dele não deixar o pool do servidor aberto (39 casos esgotavam as conexões do banco).
const temChrome = ((): boolean => { try { return !!acharChrome(); } catch { return false; } })();
(temChrome ? describeIntegracao : describe.skip)("XUM-35: falas completas com executor ainda bloqueado", () => {
  const casos = ["simples", "lenta", "sequenciais", "paralelas", "navegador", "complexo", "recuperacao", "cancelar", "rede", "isolamento", "erro", "cartao", "tarefa"] as const;
  for (const modo of ["claude-cli", "codex-cli", "codex-fallback"] as const) for (const caso of casos) it(`${modo} ${caso}`, async () => {
    const harness = modo === "codex-fallback" ? "codex-cli" : modo;
    const fim = caso === "cancelar" ? "cancelar" : caso === "erro" ? "erro" : "sucesso";
    const timeline = caso === "tarefa" ? ".tk-timeline" : "#timeline";
    const indicador = caso === "tarefa" ? ".tk-agora" : ".fala-viva.indicador:not(.saindo)";
    const balao = caso === "tarefa" ? ".bubble, .tk-narracao-balao" : ".bubble";
    let trabalhoId: string | null = null;
    const inicio = Date.now();
    const efeitos: { efeito: string; dado: unknown; em: number }[] = [];
    const provas: { etapa: number; emitido: number; dom: number; liberado: number }[] = [];
    const evidencia = process.env.XUM35_EVIDENCIAS ? join(process.env.XUM35_EVIDENCIAS, `${modo}-${caso}`) : null;
    if (evidencia) await mkdir(evidencia, { recursive: true });
    const dir = await mkdtemp(join(tmpdir(), "nod-falas-"));
    const portoes = new Map<string, ServerResponse>();
    const liberados = new Set<number>();
    const liberacoes = new Map<number, number>();
    const controle = createServer(async (req, res) => {
      if (req.url === "/site") {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(`<!doctype html><title>XUM35 site local</title><button style="position:absolute;left:20px;top:80px;width:240px;height:80px" onclick="document.querySelector('output').textContent='Total: 42'">Calcular</button><output>Pendente</output>`);
      } else if (req.url === "/efeito") {
        let corpo = ""; for await (const chunk of req) corpo += chunk;
        efeitos.push(JSON.parse(corpo)); res.end("ok");
      } else portoes.set(req.url!, res);
    });
    await new Promise<void>((r) => controle.listen(0, "127.0.0.1", r));
    const endereco = controle.address();
    if (!endereco || typeof endereco === "string") throw new Error("sem porta");
    const url = `http://127.0.0.1:${endereco.port}`;
    const bin = join(dir, "cli");
    const fixture = fileURLToPath(new URL(`../fixtures/${harness === "claude-cli" ? "claude" : "codex"}-falso.mjs`, import.meta.url));
    await writeFile(bin, `#!${process.execPath}\nprocess.env.TESTE_NOD_FALAS_URL=${JSON.stringify(url)};\nprocess.env.TESTE_NOD_FALAS_CASO=${JSON.stringify(caso)};\nprocess.env.TESTE_NOD_FALAS_FOTOS=${JSON.stringify(evidencia ?? "")};\nprocess.env.CARGA_CHROME=${JSON.stringify(process.env.CARGA_CHROME ?? "")};\nprocess.env.NOD_CAPTURA_SEM_SANDBOX=${JSON.stringify(process.env.NOD_CAPTURA_SEM_SANDBOX ?? "")};\n${modo === "codex-fallback" ? 'process.env.TESTE_NOD_SEM_APP_SERVER="1";\n' : ""}process.env.NOD_FALSO_HELP="--input-format --output-format --verbose --include-partial-messages --permission-mode --mcp-config --strict-mcp-config --session-id --resume --model --system-prompt --allowedTools --disallowedTools";\nawait import(${JSON.stringify(fixture)});\n`);
    await chmod(bin, 0o700);
    const { cdp, chrome } = await abrirChrome(0, join(dir, "chrome"));
    let terminou = false;
    const emitidos = new Map<string, number>();
    const srv = await servidorCompleto({ env: { NOD_STATIC_DIR: join(process.cwd(), "dist/web") }, drivers: ({ urlNod }) => {
      const lig = { urlNod, proxyPath: fileURLToPath(new URL("../../src/adapters/mcp-proxy/proxy.ts", import.meta.url)), prazoSondaMs: 30_000 };
      const real = harness === "claude-cli" ? criarClaudeCliDriver(lig) : criarCodexCliDriver(lig);
      const driver: Driver = { meta: { ...real.meta, id: "catcher" }, async create() {
        const instancia = await real.create({ bin, bins: { [harness]: bin }, env: { HOME: dir, PATH: process.env.PATH ?? "" }, cwdBase: join(dir, "turnos") });
        return { ...instancia, sondar: async () => ({ estado: "pronto", versao: "teste", em: Date.now() }), adapter(plano) {
          const adapter = instancia.adapter({ ...plano, harness, entrada: { ...plano.entrada, modelo: harness === "claude-cli" ? "sonnet" : "gpt-5.6-sol" } });
          return { ...adapter, async rodarTurno(sinks) { terminou = false; const r = await adapter.rodarTurno({ ...sinks, evento(e) { if (e.tipo === "texto_bloco") emitidos.set(e.texto, Date.now()); sinks.evento(e); } }); terminou = true; return r; } };
        } };
      } };
      return [driver];
    } });
    const bots: string[] = [], conversas: string[] = [];
    const gravar = !!evidencia && process.env.XUM35_VIDEO === "1";
    const quadros: { arquivo: string; em: number }[] = [];
    const foto = async (etapa: string) => {
      if (!evidencia) return;
      await avaliar(cdp, `(() => { let e = document.getElementById('xum35-prova'); if (!e) { e = document.createElement('div'); e.id = 'xum35-prova'; document.body.appendChild(e); } e.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:999999;background:#111;color:#fff;font:20px monospace;padding:12px'; e.textContent = ${JSON.stringify(`XUM35 / PR461 | ${modo} | ${caso} | ${etapa} | +${Date.now() - inicio}ms | modelo simulado`)}; })()`);
      const img = await cdp.enviar<{ data: string }>("Page.captureScreenshot", { format: "png" });
      await writeFile(join(evidencia, `${etapa}.png`), Buffer.from(img.data, "base64"));
      if (gravar) quadros.push({ arquivo: `${etapa}.png`, em: Date.now() });
    };
    const mensagens = async (cid: string) => (await srv.json<{ mensagens: Mensagem[] }>("GET", trabalhoId ? `trabalhos/${trabalhoId}` : `conversas/${cid}/mensagens`)).mensagens;
    const ate = async (expressao: string) => srv.esperar(async () => (await avaliar<boolean>(cdp, expressao)) || null, { timeoutMs: 20_000, nome: expressao });
    try {
      const onb = await srv.json<{ guia?: { id: string; conversaId: string } }>("GET", "onboarding");
      if (onb.guia) { bots.push(onb.guia.id); conversas.push(onb.guia.conversaId); }
      await srv.json("POST", "onboarding/concluir", {});
      const bot = await srv.json<{ agente: { id: string }; conversa: { id: string } }>("POST", "agentes", { dono: "pessoa", nome: "Mensagens", descricao: "Teste de entrega" });
      bots.push(bot.agente.id); conversas.push(bot.conversa.id);
      await cdp.enviar("Network.enable");
      await cdp.enviar("Network.setCookie", { name: "nod_sessao", value: cookieDeSessao(srv.pessoa.cookie), domain: "127.0.0.1", path: "/" });
      await cdp.enviar("Page.navigate", { url: `${srv.url}/` });
      await ate(`!!document.querySelector('[data-bot-contexto="${bot.agente.id}"]')`);
      await avaliar(cdp, `document.querySelector('[data-bot-contexto="${bot.agente.id}"] [data-act="abrir-conversa"], button[data-bot-contexto="${bot.agente.id}"]').click()`);
      await ate(`!!document.querySelector('#composer-texto')`);
      if (caso === "tarefa") {
        const criada = await srv.json<{ trabalhoId: string }>("POST", `agentes/${bot.agente.id}/tarefas`, { texto: "Mostre as etapas." });
        trabalhoId = criada.trabalhoId;
        await avaliar(cdp, `sessionStorage.setItem('nod.taskAberta', JSON.stringify({ id: ${JSON.stringify(trabalhoId)}, voltar: { tipo: 'inicio' } }))`);
        await cdp.enviar('Page.reload');
      } else await srv.json("POST", `conversas/${bot.conversa.id}/mensagens`, { texto: "Mostre as etapas." });
      for (const [i, texto] of ["Primeira mensagem pronta.", "Segunda mensagem pronta."].entries()) {
        if (i === 0 && caso === "paralelas") {
          await srv.esperar(async () => portoes.has('/paralela/a') && portoes.has('/paralela/b') || null);
          await ate(`document.querySelector('${timeline}')?.textContent.includes(${JSON.stringify(texto)}) ?? false`);
          expect(terminou).toBe(false);
          await ate(`!!document.querySelector('${indicador}')`);
          await foto('00-paralelas-bloqueadas');
          portoes.get('/paralela/b')!.end('b');
          portoes.get('/paralela/a')!.end('a');
        }
        await srv.esperar(async () => portoes.has(`/${i}`) || null, { nome: `emissor bloqueado ${i}`, timeoutMs: 20_000 });
        await ate(`document.querySelector('${timeline}')?.textContent.includes(${JSON.stringify(texto)}) ?? false`);
        expect(await avaliar<boolean>(cdp, `(() => { const el = [...document.querySelectorAll('${timeline} :is(${balao})')].find(e => e.textContent === ${JSON.stringify(texto)}); return !!el && el.getBoundingClientRect().height > 0 && getComputedStyle(el).visibility === 'visible'; })()`)).toBe(true);
        expect(await avaliar<string>(cdp, 'document.body.textContent')).not.toContain('SEGREDO_INTERNO');
        const ordemDom = await avaliar<string[]>(cdp, `[...document.querySelectorAll('${timeline} :is(${balao})')].map(e => e.textContent).filter(t => ['Primeira mensagem pronta.', 'Segunda mensagem pronta.'].includes(t))`);
        expect(ordemDom).toEqual(['Primeira mensagem pronta.', 'Segunda mensagem pronta.'].slice(0, i + 1));
        const dom = Date.now();
        expect(emitidos.has(texto)).toBe(true);
        if (process.env.XUM35_MEDIR) await appendFile(process.env.XUM35_MEDIR, JSON.stringify({ harness, fim, texto, entregaMs: Date.now() - emitidos.get(texto)! }) + "\n");
        expect(terminou).toBe(false);
        await ate(`!!document.querySelector('${indicador}')`);
        expect((await mensagens(bot.conversa.id)).filter((m) => m.texto === texto)).toHaveLength(1);
        await foto(`0${i + 1}-mensagem-ativa`);
        if (caso === "tarefa") {
          await avaliar(cdp, `sessionStorage.removeItem('nod.taskAberta')`);
          await cdp.enviar('Page.reload');
          await ate(`!!document.querySelector('#timeline') && !document.querySelector('#timeline .carregando-conversa') && document.querySelector('#timeline').textContent.includes('Mensagens está pronto.')`);
          // O cartão da task pode resumir a etapa; o balão persistido pertence só à timeline da task.
          const falaId = (await mensagens(bot.conversa.id)).find(m => m.texto === texto)!.id;
          expect(await avaliar<boolean>(cdp, `!!document.querySelector('#timeline [data-mensagem="${falaId}"]')`)).toBe(false);
          expect(await avaliar<boolean>(cdp, `[...document.querySelectorAll('#timeline .bubble')].some(e => e.textContent.includes(${JSON.stringify(texto)}))`)).toBe(false);
          await foto(`0${i + 1}-conversa-isolada`);
          await avaliar(cdp, `sessionStorage.setItem('nod.taskAberta', JSON.stringify({ id: ${JSON.stringify(trabalhoId)}, voltar: { tipo: 'inicio' } }))`);
          await cdp.enviar('Page.reload');
          await ate(`document.querySelector('${timeline}')?.textContent.includes(${JSON.stringify(texto)}) ?? false`);
        }
        if (caso === "rede" && i === 0) {
          await cdp.enviar("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
          expect(await avaliar<boolean>(cdp, "navigator.onLine")).toBe(false);
          await foto('01-offline');
          liberacoes.set(0, Date.now()); portoes.get('/0')!.end('ok'); liberados.add(0);
          await srv.esperar(async () => portoes.has('/1') || null, { timeoutMs: 20_000 });
          await srv.esperar(async () => (await mensagens(bot.conversa.id)).some(m => m.texto === 'Segunda mensagem pronta.') || null);
          expect(await avaliar<boolean>(cdp, `document.querySelector('${timeline}').textContent.includes('Segunda mensagem pronta.')`)).toBe(false);
          expect(terminou).toBe(false);
          await cdp.enviar("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
          await cdp.enviar("Page.reload");
          await ate(`document.querySelector('${timeline}')?.textContent.includes(${JSON.stringify(texto)}) ?? false`);
        }
        if (caso === "isolamento" && i === 0) {
          const outro = await srv.json<{ agente: { id: string }; conversa: { id: string } }>("POST", "agentes", { dono: "pessoa", nome: "Outra conversa", descricao: "Isolamento" });
          bots.push(outro.agente.id); conversas.push(outro.conversa.id);
          await cdp.enviar("Page.reload");
          await ate(`!!document.querySelector('[data-bot-contexto="${outro.agente.id}"]')`);
          await avaliar(cdp, `document.querySelector('[data-bot-contexto="${outro.agente.id}"] [data-act="abrir-conversa"], button[data-bot-contexto="${outro.agente.id}"]').click()`);
          await ate(`!!document.querySelector('#composer-texto') && !document.querySelector('${timeline} .carregando-conversa') && document.querySelector('${timeline}')?.textContent.includes('Outra conversa está pronto.')`);
          expect(await avaliar<boolean>(cdp, `document.querySelector('${timeline}').textContent.includes(${JSON.stringify(texto)})`)).toBe(false);
          expect((await mensagens(outro.conversa.id)).some(m => m.texto === texto)).toBe(false);
          await foto('01-outra-conversa');
          await avaliar(cdp, `document.querySelector('[data-bot-contexto="${bot.agente.id}"] [data-act="abrir-conversa"], button[data-bot-contexto="${bot.agente.id}"]').click()`);
          await ate(`document.querySelector('${timeline}')?.textContent.includes(${JSON.stringify(texto)}) ?? false`);
        }
        // Reload abre outro SSE e reidrata pelos mesmos IDs, ainda sem liberar o emissor.
        if (i === 1) {
          const ids = (await mensagens(bot.conversa.id)).map((m) => m.id);
          await cdp.enviar("Page.reload");
          await ate(`document.querySelector('${timeline}')?.textContent.includes(${JSON.stringify(texto)}) ?? false`);
          expect((await mensagens(bot.conversa.id)).map((m) => m.id)).toEqual(ids);
          expect(terminou).toBe(false);
        }
        provas.push({ etapa: i, emitido: emitidos.get(texto)!, dom, liberado: liberacoes.get(i) ?? Date.now() });
        if (i === 0 && fim === "cancelar") {
          await srv.json("POST", `conversas/${bot.conversa.id}/parar`, {});
          break;
        } else if (i === 1 && fim === "erro") {
          const portao = portoes.get('/1')!;
          await writeFile(bin, (await readFile(bin, 'utf8')).replace('TESTE_NOD_FALAS_CASO="erro"', 'TESTE_NOD_FALAS_CASO="cartao-retomado"'));
          portoes.clear();
          portao.end('falhar');
        } else if (!liberados.has(i)) portoes.get(`/${i}`)!.end('ok');
      }
      if (fim === "erro") {
        // O produto retenta uma falha desconhecida uma vez; validar a recuperação real, sem desligá-la.
        for (const [i, texto] of ['Retomei com sua resposta.', 'Confirmei o resultado.'].entries()) {
          await srv.esperar(async () => portoes.has(`/${i}`) || null, { timeoutMs: 20_000 });
          await ate(`document.querySelector('${timeline}')?.textContent.includes(${JSON.stringify(texto)}) ?? false`);
          expect(terminou).toBe(false);
          await ate(`!!document.querySelector('${indicador}')`);
          await foto(`02-recuperacao-${i}`);
          provas.push({ etapa: i + 2, emitido: emitidos.get(texto)!, dom: Date.now(), liberado: Date.now() });
          portoes.get(`/${i}`)!.end('ok');
        }
        await ate(`document.querySelector('${timeline}')?.textContent.includes('Retomada concluída.') ?? false`);
      }
      if (fim === "sucesso") await ate(`document.querySelector('${timeline}')?.textContent.includes('Trabalho concluído.') ?? false`);
      await srv.esperar(async () => terminou || null);
      const falas = (await mensagens(bot.conversa.id)).filter((m) => m.autoria.autor_tipo === "agente" && m.kind === "texto" && m.payload?.kind !== "pedido_a_pessoa");
      expect(falas.map((m) => m.texto)).toEqual(["Primeira mensagem pronta.", ...(fim === "cancelar" ? [] : ["Segunda mensagem pronta."]), ...(fim === "sucesso" ? ["Trabalho concluído."] : fim === "erro" ? ["Retomei com sua resposta.", "Confirmei o resultado.", "Retomada concluída."] : [])]);
      await cdp.enviar("Page.reload");
      await ate(`document.querySelector('${timeline}')?.textContent.includes('Primeira mensagem pronta.') ?? false`);
      await ate(`[...document.querySelectorAll('${timeline} :is(${balao})')].filter(el => (() => { const c = el.cloneNode(true); c.querySelectorAll('.tag').forEach(t => t.remove()); return c.textContent.trim() === 'Primeira mensagem pronta.'; })()).length === 1`);
      expect(await avaliar<string>(cdp, "document.body.textContent")).not.toContain("SEGREDO_INTERNO");
      await ate(`!document.querySelector('${indicador}')`);
      for (const fala of falas) expect(await avaliar<number>(cdp, `[...document.querySelectorAll('${timeline} :is(${balao})')].filter(el => (() => { const c = el.cloneNode(true); c.querySelectorAll('.tag').forEach(t => t.remove()); return c.textContent.trim() === ${JSON.stringify(fala.texto)}; })()).length`)).toBe(1);
      const nomes = efeitos.map(e => e.efeito);
      if (caso === "lenta") expect(nomes).toEqual(['processo-bloqueado', 'processo-concluido']);
      if (caso === "cancelar") expect(nomes).toEqual(['processo-bloqueado']);
      if (caso === "sequenciais") expect(efeitos.map(e => e.dado)).toEqual([{ valor: 42 }, { dobro: 84 }]);
      if (caso === "paralelas") expect(efeitos.map(e => e.dado)).toEqual([['a', 'b']]);
      if (caso === "navegador") expect(nomes).toEqual(['chrome-navegar-ler-clicar']);
      if (caso === "complexo") expect(nomes).toEqual(['chrome-navegar-ler-clicar', 'arquivo-escrito', 'arquivo-transformado']);
      if (caso === "recuperacao") expect(nomes).toEqual(['erro-real-ENOENT', 'recuperado']);
      for (const prova of provas) { expect(prova.dom).toBeGreaterThanOrEqual(prova.emitido); expect(prova.liberado).toBeGreaterThanOrEqual(prova.dom); }
      await foto('03-final');
      if (caso === "cartao") {
        await ate(`document.querySelector('${timeline}')?.textContent.includes('Qual valor devo usar?') ?? false`);
        await foto('04-esperando-pessoa');
        const pedido = (await mensagens(bot.conversa.id)).find(m => m.payload?.kind === "pedido_a_pessoa");
        if (pedido?.payload?.kind !== "pedido_a_pessoa") throw new Error("cartao_ausente");
        const decisaoId = pedido.payload.decisaoId;
        const antes = falas.map(m => m.id);
        await writeFile(bin, (await readFile(bin, 'utf8')).replace('TESTE_NOD_FALAS_CASO="cartao"', 'TESTE_NOD_FALAS_CASO="cartao-retomado"'));
        portoes.clear(); terminou = false;
        const retomada = await srv.json<{ ids: { turnoRetomada: string } }>("POST", `decisoes/${decisaoId}/responder`, { texto: "42" });
        expect(retomada.ids.turnoRetomada).toBeTruthy();
        for (const [i, texto] of ['Retomei com sua resposta.', 'Confirmei o resultado.'].entries()) {
          await srv.esperar(async () => portoes.has(`/${i}`) || null, { timeoutMs: 20_000 });
          await ate(`document.querySelector('${timeline}')?.textContent.includes(${JSON.stringify(texto)}) ?? false`);
          expect(terminou).toBe(false);
          await ate(`!!document.querySelector('${indicador}')`);
          await foto(`05-retomada-${i}`);
          provas.push({ etapa: i + 2, emitido: emitidos.get(texto)!, dom: Date.now(), liberado: Date.now() });
          portoes.get(`/${i}`)!.end('ok');
        }
        await ate(`document.querySelector('${timeline}')?.textContent.includes('Retomada concluída.') ?? false`);
        await srv.esperar(async () => terminou || null);
        const depois = (await mensagens(bot.conversa.id)).filter(m => m.autoria.autor_tipo === 'agente' && m.kind === 'texto' && m.payload?.kind !== 'pedido_a_pessoa');
        expect(depois.slice(0, 3).map(m => m.id)).toEqual(antes);
        expect(depois.slice(3).map(m => m.texto)).toEqual(['Retomei com sua resposta.', 'Confirmei o resultado.', 'Retomada concluída.']);
        await foto('06-retomada-final');
      }
      if (evidencia) await writeFile(join(evidencia, 'resultado.json'), JSON.stringify({ modo, caso, resultado: 'passou', inferencia: 'simulada', provas, efeitos, fim: Date.now() }, null, 2));
    } catch (erro) {
      await foto('99-falhou');
      throw erro;
    } finally {
      if (gravar) {
        await writeFile(join(evidencia!, 'quadros.json'), JSON.stringify(quadros));
      }
      for (const res of portoes.values()) res.end("ok");
      cdp.fechar(); chrome.kill();
      await srv.fechar();
      await limparPessoaE2E(srv.db, srv.dbDono, srv.pessoa, { agentes: bots, conversas });
      await srv.desligar();
      controle.closeAllConnections();
      await new Promise<void>((r) => controle.close(() => r()));
      await rm(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

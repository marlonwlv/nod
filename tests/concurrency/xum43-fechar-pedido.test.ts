import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirChrome, avaliar, type Cdp } from "../../scripts/carga-tela/cdp.ts";
import { FALA_DA_AJUDA, FALA_DO_LOGIN } from "../../src/adapters/fundo/navegadores.ts";
import { cookieDeSessao } from "../../src/adapters/http/rotas/tela.ts";
import { abrirTxEscopada } from "../../src/db/tx.ts";
import { autoriaDaPessoa, autoriaDoAgente } from "../../src/use-cases/registrar-negacao.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { servidorCompleto, type ServidorCompleto } from "../helpers/servidor-completo.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

/**
 * XUM-43 (pedido do Marlon, 03/12/2026): o cartão "Entre no Rh" do Milton só tinha "Abrir o navegador do Milton" e
 * nenhum jeito de encerrar um pedido que já não fazia sentido. Servidor, banco e Chrome reais: o pedido do navegador sem a
 * vista (o caso do print) ganha o Fechar; fechar tira o "Aguardando você" da barra, recolhe o cartão em "Pedido fechado
 * por você" e enfileira o aviso ao bot. Sobe só com NOD_CHROME e o build da web; XUM43_VIDEO grava os quadros e
 * XUM43_ANTES=1 roda a parte de antes (numa worktree da main, só olha o cartão).
 */
const web = join(process.cwd(), "dist/web");
const descrever = process.env.NOD_CHROME && existsSync(join(web, "index.html")) ? describeIntegracao : describe.skip;
const antes = process.env.XUM43_ANTES === "1";
const pasta = process.env.XUM43_VIDEO;
const PR = process.env.XUM43_PR ?? "marlonwlv/nod#460";
const pausa = (ms: number) => (pasta ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());
const FRASE_FECHADO = "A pessoa fechou o seu pedido sem fazer o que ele pedia";

descrever("XUM-43: fechar pedido que espera a pessoa (servidor, banco e Chrome reais)", () => {
  let s: ServidorCompleto;
  let cdp: Cdp;
  let agenteId: string;
  let conversaId: string;
  let pararChrome: () => void;
  let diretorio: string;
  let frames = 0;
  let gravando = false;
  const tempos: number[] = [];
  const escopo = () => ({ tenantId: s.pessoa.tenantId, pessoaId: s.pessoa.pessoaId });
  const esperar = async (expr: string) => {
    await s.esperar(async () => await avaliar<boolean>(cdp, `!!(${expr})`), { timeoutMs: 20000, nome: expr });
  };
  /** O cartão do início (tela cheia) e a legenda fixa no canto: o código, o nome do card e o PR. */
  async function cartaoDeAbertura(fase: string) {
    await avaliar(cdp, `(() => { const e=document.createElement('div'); e.id='abertura-xum43'; e.style='position:fixed;inset:0;z-index:1000000;display:grid;place-items:center;background:#111;color:#fff;font:600 30px/1.4 system-ui;text-align:center'; e.innerHTML=${JSON.stringify(`<div>XUM-43 · Fechar pedido que espera a pessoa<br><span style="font-weight:400;font-size:22px">${PR} · ${fase}</span></div>`)}; document.body.append(e); })()`);
    await pausa(3000);
    await avaliar(cdp, "document.getElementById('abertura-xum43')?.remove()");
  }
  async function legenda(texto: string) {
    await avaliar(cdp, `(() => { let e=document.getElementById('prova-xum43'); if(!e){ e=document.createElement('div'); e.id='prova-xum43'; e.style='position:fixed;right:16px;bottom:16px;z-index:999999;max-width:520px;background:#111;color:#fff;padding:10px 14px;border-radius:10px;font:500 15px/1.4 system-ui;box-shadow:0 2px 12px rgba(0,0,0,.25)';document.body.append(e); } e.innerHTML=${JSON.stringify(`<b>XUM-43 · Fechar pedido que espera a pessoa · ${PR}</b><br>${texto}`)}; })()`);
  }
  async function abrirTela() {
    await cdp.enviar("Page.navigate", { url: s.url });
    await esperar("document.querySelector('.app')");
    await esperar(`document.querySelector('[data-bot-contexto="${agenteId}"]')`);
    await avaliar(cdp, `document.querySelector('[data-bot-contexto="${agenteId}"] [data-act="abrir-conversa"], button[data-bot-contexto="${agenteId}"]').click()`);
    // Só no vídeo: a resposta do executor de teste (catcher) ao turno de retomada lista todas as ferramentas e cobre a
    // conversa. Ela fica encurtada a uma linha (a legenda avisa); é a prova de que o bot foi acordado, não o produto.
    if (pasta) await avaliar(cdp, `(() => { if (window.__xum43) return; window.__xum43 = 1; const st=document.createElement('style'); st.textContent='.xum43-catcher .bubble, .xum43-catcher .bubble *{max-height:24px;overflow:hidden}.xum43-catcher{opacity:.55}'; document.head.append(st); const marcar=()=>document.querySelectorAll('#timeline .message.bot').forEach(m=>{ if((m.textContent||'').includes('catcher: recebi')) m.classList.add('xum43-catcher'); }); marcar(); new MutationObserver(marcar).observe(document.body,{childList:true,subtree:true}); })()`);
  }
  const verLinhaFechada = () => avaliar(cdp, "[...document.querySelectorAll('#timeline .pedido-dispensado')].filter(e => e.textContent.includes('você fechou')).pop()?.scrollIntoView({block:'center'})");
  /**
   * A referência de desenho (ADR-191): um pedido que a pessoa deixou para trás ao seguir conversando já vira a linha cinza
   * "Entrar no portal de vendas · você seguiu sem entrar · Fazer agora". O pedido fechado pelo × tem de ficar igual.
   */
  async function referenciaDispensada() {
    await s.app.dentro(escopo(), async (d) => {
      const t = await d.repos.turnos.enfileirar({ executor: "catcher", conversaId, agenteId, origem: "conversa", prazoEm: Date.now() + 3600000, profundidade: 0, entradaTexto: "entre no portal", entradaConfianca: "confiavel", modelo: "auto" });
      if (!t) throw new Error("sem turno");
      await d.repos.turnos.assentar(t.id, { estado: "concluido" });
      const frase = "Abra meu computador para concluir este passo: Entrar no portal de vendas. Abra a tela e clique nela para assumir; quando terminar, toque em Parar. Não envie senha ou código aqui.";
      const dec = await d.repos.decisoes.criar({ tipo: "pergunta", agenteId, conversaId, turnoId: t.id, prazoDecisaoEm: Date.now() + 86_400_000, frase });
      if (!dec) throw new Error("sem decisão");
      await d.repos.mensagens.criar({ conversaId, turnoId: t.id, autoria: autoriaDoAgente(escopo(), agenteId), kind: "texto", texto: frase, payload: { kind: "pedido_a_pessoa", decisaoId: dec.id, ajudaDoComputador: true }, confianca: "confiavel" });
    });
    await s.json("POST", `conversas/${conversaId}/mensagens`, { texto: "deixa o portal pra depois" });
  }
  /** Um pedido do navegador como o do print: a fala do portão, a decisão aberta e nenhuma vista do navegador à mão. */
  async function pedir(fala: string, antesDisso: string) {
    return s.app.dentro(escopo(), async (d) => {
      const t = await d.repos.turnos.enfileirar({ executor: "catcher", conversaId, agenteId, origem: "conversa", prazoEm: Date.now() + 3600000, profundidade: 0, entradaTexto: "grave o vídeo da feature", entradaConfianca: "confiavel", modelo: "auto" });
      if (!t) throw new Error("sem turno");
      await d.repos.turnos.assentar(t.id, { estado: "concluido" });
      const autoria = autoriaDoAgente(escopo(), agenteId);
      await d.repos.mensagens.criar({ conversaId, turnoId: t.id, autoria, kind: "texto", texto: antesDisso, confianca: "confiavel" });
      const decisao = await d.repos.decisoes.criar({ tipo: "pergunta", agenteId, conversaId, turnoId: t.id, prazoDecisaoEm: Date.now() + 86_400_000, frase: fala });
      if (!decisao) throw new Error("sem decisão");
      await d.repos.mensagens.criar({ conversaId, turnoId: t.id, autoria, kind: "texto", texto: fala, payload: { kind: "pedido_a_pessoa", decisaoId: decisao.id }, confianca: "confiavel" });
      return { decisaoId: decisao.id, turnoId: t.id };
    });
  }
  const decisao = (id: string) => s.app.dentro(escopo(), (d) => d.repos.decisoes.buscar(id));
  /** As entradas das retomadas do turno que pediu (o orquestrador pode já ter pegado a retomada: qualquer estado vale). */
  const retomadas = (turnoId: string) => abrirTxEscopada(s.db, escopo())(async (tx) => (await tx<{ entrada_texto: string }[]>`select entrada_texto from turnos where retoma_turno_id = ${turnoId} and origem = 'retomada'`).map((l) => l.entrada_texto));

  beforeAll(async () => {
    diretorio = mkdtempSync(join(tmpdir(), "xum43-"));
    s = await servidorCompleto({ env: { NOD_STATIC_DIR: web, NOD_HOME: diretorio }, intervalos: { orquestradorMs: 3600000, schedulerMs: 3600000, leaseMs: 3600000, expiracaoMs: 3600000 } });
    await s.json("POST", "onboarding/concluir", {});
    const bot = await s.json<{ agente: { id: string }; conversa: { id: string } }>("POST", "agentes", { dono: "pessoa", nome: "Milton", interativo: true });
    agenteId = bot.agente.id; conversaId = bot.conversa.id;
    process.env.CARGA_CHROME = process.env.NOD_CHROME;
    const chrome = await abrirChrome(19800 + process.pid % 100, join(diretorio, "chrome"));
    cdp = chrome.cdp;
    pararChrome = () => { cdp.fechar(); chrome.chrome.kill(); };
    await cdp.enviar("Page.enable");
    await cdp.enviar("Network.setCookie", { name: "nod_sessao", value: cookieDeSessao(s.pessoa.cookie), domain: new URL(s.url).hostname, path: "/" });
    await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    if (pasta) {
      // O screencast deste Chromium sem tela sai com quadros rasgados: grava por capturas seguidas (~8 por segundo).
      mkdirSync(pasta, { recursive: true });
      gravando = true;
      void (async () => {
        while (gravando) {
          const t0 = Date.now();
          try {
            // Antes da 1ª navegação a captura não volta: o limite de 2 s solta o laço.
            const shot = await Promise.race([
              cdp.enviar<{ data: string }>("Page.captureScreenshot", { format: "jpeg", quality: 85 }),
              new Promise<never>((_, nao) => setTimeout(() => nao(new Error("captura sem resposta")), 2000)),
            ]);
            tempos.push(Date.now() / 1000);
            writeFileSync(join(pasta, `${String(frames++).padStart(6, "0")}.jpg`), Buffer.from(shot.data, "base64"));
          } catch { /* navegação no meio ou a 1ª captura antes da página: o próximo quadro vem */ }
          await new Promise((r) => setTimeout(r, Math.max(0, 125 - (Date.now() - t0))));
        }
      })();
    }
  }, 120000);

  afterAll(async () => {
    gravando = false;
    await new Promise((r) => setTimeout(r, 300));
    if (pasta) writeFileSync(join(pasta, "tempos.json"), JSON.stringify(tempos));
    pararChrome?.();
    if (!s) return;
    await s.fechar();
    await limparPessoaE2E(s.db, s.dbDono, s.pessoa, { agentes: [agenteId], conversas: [conversaId] });
    await s.desligar();
    rmSync(diretorio, { recursive: true, force: true });
  }, 30000);

  it("o pedido do print ganha o Fechar: sai de Aguardando você, recolhe e avisa o bot", async () => {
    await referenciaDispensada();
    const login = await pedir(FALA_DO_LOGIN("Rh", "preciso de uma sessão Backoffice/admin em produção para gravar o vídeo da feature já publicada (task 86akr76av)"), "Vou gravar o vídeo da feature no Rh.");
    await abrirTela();
    await esperar("document.querySelector('#timeline .nvc-espera')");
    await esperar(`document.querySelector('[data-bot-contexto="${agenteId}"][data-aguardando]')`);
    await cartaoDeAbertura(antes ? "ANTES (main)" : "DEPOIS (este PR)");
    const temX = await avaliar<boolean>(cdp, "!!document.querySelector('#timeline .nvc-espera [data-act=\"dispensar\"]')");
    if (antes) {
      expect(temX).toBe(false);
      await legenda("ANTES: o cartão \"Entre no Rh\" só tem \"Abrir o navegador do Milton\". Não há como fechar o pedido; a barra segue em \"Aguardando você\". (Acima, a referência: um pedido dispensado ao seguir conversando vira a linha cinza.)");
      await avaliar(cdp, "document.querySelector('#timeline .nvc-espera').scrollIntoView({block:'center'})");
      await pausa(6000);
      return;
    }
    expect(temX).toBe(true);
    await legenda("DEPOIS: o mesmo cartão tem o Fechar (×) no canto, com rótulo \"Fechar pedido\". A barra ainda mostra \"Aguardando você\".");
    await avaliar(cdp, "document.querySelector('#timeline .nvc-espera').scrollIntoView({block:'center'})");
    await pausa(4000);
    // Clique real no × (coordenadas do botão, eventos de mouse do Chrome).
    // A posição é lida logo antes do clique: o divisor "Novas" e a legenda mudam o layout depois de abrir a conversa.
    const medir = () => avaliar<{ x: number; y: number; w: number; h: number; rotulo: string; topo: boolean }>(cdp, "(() => { const e=document.querySelector('#timeline .nvc-espera [data-act=\"dispensar\"]'); const r=e.getBoundingClientRect(); const x=r.x+r.width/2, y=r.y+r.height/2; return {x,y,w:r.width,h:r.height,rotulo:e.getAttribute('aria-label'),topo:e.contains(document.elementFromPoint(x,y))}; })()");
    let alvo = await medir();
    await cdp.enviar("Input.dispatchMouseEvent", { type: "mouseMoved", x: alvo.x, y: alvo.y });
    await pausa(800);
    alvo = await medir();
    expect(alvo.rotulo).toBe("Fechar pedido");
    expect(alvo.w).toBeGreaterThanOrEqual(24);
    expect(alvo.topo).toBe(true);
    await cdp.enviar("Input.dispatchMouseEvent", { type: "mousePressed", x: alvo.x, y: alvo.y, button: "left", clickCount: 1 });
    await cdp.enviar("Input.dispatchMouseEvent", { type: "mouseReleased", x: alvo.x, y: alvo.y, button: "left", clickCount: 1 });
    await esperar("!document.querySelector('#timeline .nvc-espera')");
    await esperar("[...document.querySelectorAll('#timeline .pedido-dispensado')].some(e => e.textContent.includes('você fechou'))");
    await esperar(`!document.querySelector('[data-bot-contexto="${agenteId}"][data-aguardando]')`);
    expect((await decisao(login.decisaoId))?.desfecho).toMatchObject({ tipo: "dispensada" });
    expect((await retomadas(login.turnoId)).join("\n")).toContain(FRASE_FECHADO);
    await verLinhaFechada();
    await legenda("DEPOIS: o cartão vira a mesma linha dos pedidos dispensados (como \"Entrar no portal de vendas · você seguiu sem entrar\", acima): \"Entrar no Rh · você fechou · Pedir de novo\". O \"Aguardando você\" saiu da barra e o Milton foi avisado (a resposta do executor de teste aparece encurtada).");
    await pausa(5000);

    // Recarregar mantém fechado.
    await abrirTela();
    await esperar("[...document.querySelectorAll('#timeline .pedido-dispensado')].some(e => e.textContent.includes('você fechou'))");
    expect(await avaliar(cdp, "!!document.querySelector('#timeline .nvc-espera')")).toBe(false);
    await verLinhaFechada();
    await legenda("DEPOIS: depois de recarregar, o pedido continua fechado.");
    await pausa(3000);

    // Outro tipo: a ajuda do navegador (CAPTCHA), fechada pelo teclado.
    await pedir(FALA_DA_AJUDA("resolver o CAPTCHA da página de login"), "A página pediu um CAPTCHA.");
    await abrirTela();
    await esperar("document.querySelector('#timeline .nvc-espera [data-act=\"dispensar\"]')");
    await legenda("DEPOIS: vale para os outros pedidos que esperam você, como o CAPTCHA. Fechando pelo teclado (Tab + Enter).");
    await avaliar(cdp, "(() => { const e=document.querySelector('#timeline .nvc-espera [data-act=\"dispensar\"]'); e.scrollIntoView({block:'center'}); e.focus(); })()");
    await pausa(2500);
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await esperar("!document.querySelector('#timeline .nvc-espera')");
    await esperar(`!document.querySelector('[data-bot-contexto="${agenteId}"][data-aguardando]')`);
    await verLinhaFechada();
    await legenda("DEPOIS: fechado também; nada mais aguardando você no Milton.");
    await pausa(3500);

    // Pelo chat: a pessoa pede "fecha esse pedido" e o bot fecha com a ferramenta fechar_pedido (o mesmo executor do ×).
    const codigo = await pedir(FALA_DA_AJUDA("confirmar o acesso no app do banco"), "O banco pediu uma confirmação no app.");
    await abrirTela();
    await esperar("document.querySelector('#timeline .nvc-espera [data-act=\"dispensar\"]')");
    await esperar(`document.querySelector('[data-bot-contexto="${agenteId}"][data-aguardando]')`);
    await legenda("DEPOIS: pelo chat. A pessoa escreve \"fecha esse pedido\" e o Milton fecha com a ferramenta fechar_pedido.");
    await avaliar(cdp, "document.querySelector('#timeline .nvc-espera').scrollIntoView({block:'center'})");
    await pausa(2500);
    // Import tardio: o mesmo arquivo roda o ANTES numa worktree da main, onde a ferramenta ainda não existe.
    const { fecharPedido } = await import("../../src/use-cases/fechar-pedido.ts");
    const peloChat = await s.app.dentro(escopo(), async (d) => {
      await d.repos.mensagens.criar({ conversaId, autoria: autoriaDaPessoa(escopo()), kind: "texto", texto: "fecha esse pedido, não faz mais sentido", confianca: "confiavel" });
      const t = await d.repos.turnos.enfileirar({ executor: "catcher", conversaId, agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "fecha esse pedido, não faz mais sentido", entradaConfianca: "confiavel", modelo: "auto" });
      if (!t) throw new Error("sem turno");
      const r = await fecharPedido(d, { turnoId: t.id, agenteId, conversaId });
      await d.repos.events.gravarComOutbox(r.events ?? []);
      await d.repos.mensagens.criar({ conversaId, turnoId: t.id, autoria: autoriaDoAgente(escopo(), agenteId), kind: "texto", texto: "Pronto, fechei o pedido da confirmação no app do banco.", confianca: "confiavel" });
      return r.data;
    });
    expect(peloChat).toMatchObject({ ok: true, fechado: { decisao_id: codigo.decisaoId } });
    expect((await decisao(codigo.decisaoId))?.desfecho).toMatchObject({ tipo: "dispensada" });
    await abrirTela();
    await esperar("!document.querySelector('#timeline .nvc-espera')");
    await esperar(`!document.querySelector('[data-bot-contexto="${agenteId}"][data-aguardando]')`);
    await verLinhaFechada();
    await legenda("DEPOIS: pelo chat também. O cartão vira a linha \"… · você fechou · Pedir de novo\" e a barra não mostra mais \"Aguardando você\".");
    await pausa(4500);
  }, 240000);
});

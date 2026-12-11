// XUM-69 (épico P1 do benchmark XUM-51): as falhas críticas do navegador remoto do bot, de ponta a ponta e OBRIGATÓRIAS.
// O sufixo `-chrome` põe este arquivo no job `navegador` da CI, que é check obrigatório da main; lá a falta do Chromium
// reprova (chromeDoTeste). Nada falso no caminho do comando: servidor completo + ponte HTTP + laço da máquina + o
// agent-browser 0.43 + o Chromium fixado da CI. Os sites são servidos por nome em duas origens (loja × pagamento).
//
// Os seis cenários e o que cada um nunca pode fazer:
//  1. target divergente: a referência lida numa aba nunca clica em outra; ler, ver e a vista falam da mesma aba.
//  2. vista lenta: quem não confirma o quadro não acumula fila; ao confirmar recebe o quadro mais novo.
//  3. crash: a aba ou o Chrome que cai viram estado explícito, sem pendurar o bot; a ação ambígua nunca se repete.
//  4. diálogo bloqueante: o confirm aberto vira desafio tipado na hora (sem travar 30 s), não é aceito sozinho.
//  5. upload cross-origin: o arquivo vai para o iframe de outra origem só pelo recurso do bot, e chega inteiro lá.
//  6. segredo/overlay: com o código na página nada vaza (leitura, print, script, quadros, log); clique coberto não passa.
import { execFileSync } from "node:child_process";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { definirDestinoDoLog } from "../../src/obs/log.ts";
import { chromeDoTeste, DOMINIO_E2E, html, subirNavegadorRemotoReal, type NavegadorRemotoReal } from "../helpers/navegador-remoto-real.ts";
import { describeIntegracao } from "../helpers/integracao.ts";

const chrome = chromeDoTeste();
const LOJA = `loja.${DOMINIO_E2E}`;
const PAGAMENTO = `pagamento.${DOMINIO_E2E}`;
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A referência (@eN) do elemento com este nome na árvore da leitura. */
function ref(lida: Record<string, unknown>, nome: string): string {
  const m = new RegExp(`"${nome.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^\n]*?ref=(e\\d+)`).exec(String(lida.arvore ?? ""));
  if (!m) throw new Error(`sem ${nome} na leitura: ${JSON.stringify(lida)}`);
  return `@${m[1]}`;
}

/** Espera a condição (sem sono fixo); falha com o nome se não vier no prazo. */
async function ate(cond: () => boolean | Promise<boolean>, nome: string, prazoMs = 15_000): Promise<void> {
  const fim = Date.now() + prazoMs;
  while (Date.now() < fim) {
    if (await cond()) return;
    await esperar(50);
  }
  throw new Error(`não chegou: ${nome}`);
}

/** Os processos do Chrome deste teste (o perfil mora na pasta de dados dele). */
function processosDoChrome(dados: string): { pid: number; linha: string }[] {
  let saida = "";
  try { saida = execFileSync("pgrep", ["-af", "--", dados], { encoding: "utf8" }); } catch { return []; }
  return saida.split("\n").filter((l) => /chrom/i.test(l) && !l.includes("pgrep")).map((l) => ({ pid: Number(l.split(" ")[0]), linha: l }));
}
const ehProcessoPrincipal = (linha: string) => !linha.includes("--type=");

/** A vista da pessoa por WebSocket (protocolo v1 do XUM-62): quadros binários com o seq no byte 8. */
async function abrirVista(n: NavegadorRemotoReal) {
  const ws = new WebSocket(`${n.srv.url.replace(/^http/, "ws")}/api/t/${n.srv.pessoa.tenantId}/agentes/${n.bot.agente.id}/navegador/vivo`, { headers: { cookie: n.srv.pessoa.cookie, origin: n.srv.url } });
  const quadros: { seq: number; em: number }[] = [];
  let streamId: string | null = null;
  ws.on("message", (d, binario) => {
    if (binario) { quadros.push({ seq: (d as Buffer).readUInt32BE(8), em: Date.now() }); return; }
    const m = JSON.parse(String(d)) as { t?: string; streamId?: string };
    if (m.t === "stream" && typeof m.streamId === "string") streamId = m.streamId;
  });
  await new Promise((ok, falha) => { ws.once("open", ok); ws.once("error", falha); });
  ws.send(JSON.stringify({ v: 1, t: "resume", seq: 0, streamId: null }));
  return {
    quadros,
    ack(seq: number) { ws.send(JSON.stringify({ v: 1, t: "ack", streamId, seq })); },
    fechar() { ws.close(); },
  };
}

(chrome ? describeIntegracao : describe.skip)("XUM-69: falhas críticas do navegador remoto (servidor + ponte + agent-browser + Chromium reais)", () => {
  let n: NavegadorRemotoReal;
  const logs: string[] = [];

  beforeAll(async () => {
    definirDestinoDoLog((l) => { logs.push(l); });
    n = await subirNavegadorRemotoReal(chrome!);
  }, 120_000);

  afterAll(async () => {
    definirDestinoDoLog(null);
    await n?.fechar();
  }, 60_000);

  // Um cenário que falha no meio não pode deixar uma janela do site aberta e derrubar os seguintes em cascata.
  afterEach(async () => { await Promise.race([n?.motor.dialogo(n.sessao, false).catch(() => undefined), esperar(3_000)]); });

  const posts = (caminho: string) => n.sites.pedidos.filter((p) => p.metodo === "POST" && p.caminho === caminho);

  it("1. target divergente: a aba trocada por fora não recebe o clique lido na outra; ler, ver e a vista seguem a mesma aba", async () => {
    const pagina = (aba: string) => html(`<title>Aba ${aba}</title></head><body><h1>Aba ${aba}</h1><button onclick="fetch('/confirmar-${aba}',{method:'POST'})">Confirmar</button></body></html>`);
    n.sites.rota(LOJA, "/aba-a", pagina("a"));
    n.sites.rota(LOJA, "/aba-b", pagina("b"));
    const t = await n.turno();
    expect(n.corpo(await n.ferramenta(t, "navegador_abrir", { url: n.sites.url(LOJA, "/aba-a") }))).toMatchObject({ ok: true });
    expect(n.corpo(await n.ferramenta(t, "navegador_abrir", { url: n.sites.url(LOJA, "/aba-b"), nova_aba: true }))).toMatchObject({ ok: true });
    // A aba B também foi lida (as referências dela existem no motor), e o bot volta para a A e lê.
    ref(n.corpo(await n.ferramenta(t, "navegador_ler", {})), "Confirmar");
    expect(n.corpo(await n.ferramenta(t, "navegador_usar", { ferramenta: "navegador_abas", argumentos: { acao: "trocar", aba: 1 } }))).toMatchObject({ abas: expect.arrayContaining([expect.objectContaining({ aba: 1, ativa: true })]) });
    const lidaA = n.corpo(await n.ferramenta(t, "navegador_ler", {}));
    expect(lidaA.url).toBe(n.sites.url(LOJA, "/aba-a"));
    const confirmarA = ref(lidaA, "Confirmar");

    // Por fora do portão (a pessoa, o site ou o próprio Chrome), o alvo do agent-browser passa a ser a aba B.
    const abas = await n.motor.abas(n.sessao);
    await n.motor.abaTrocar(n.sessao, abas.find((a) => a.url.endsWith("/aba-b"))!.id);

    // O clique lido na A nunca cai na B: ou vai para a A, ou falha sem executar nada.
    const clique = n.corpo(await n.ferramenta(t, "navegador_clicar", { alvo: confirmarA }));
    await esperar(300);
    expect(posts("/confirmar-b")).toHaveLength(0);
    if (clique.ok === true) expect(posts("/confirmar-a")).toHaveLength(1);
    else expect(posts("/confirmar-a")).toHaveLength(0);

    // Ler, ver, o motor e a vista da pessoa falam da MESMA aba.
    const lida = n.corpo(await n.ferramenta(t, "navegador_ler", {}));
    const vista = n.corpo(await n.ferramenta(t, "navegador_ver", {}));
    const ativaMotor = (await n.motor.abas(n.sessao)).find((a) => a.ativa)!;
    const painel = await n.srv.json<{ vista: { abas: { url: string; ativa: boolean }[] } }>("GET", `agentes/${n.bot.agente.id}/navegador`);
    expect(vista.url).toBe(lida.url);
    expect(ativaMotor.url).toBe(lida.url);
    expect(painel.vista.abas.find((a) => a.ativa)?.url).toBe(lida.url);
  }, 120_000);

  it("2. vista lenta: sem ACK não acumula fila; com ACK chega o quadro mais novo (os velhos ficam para trás)", async () => {
    n.sites.rota(LOJA, "/anima", html(`<title>Anima</title><style>body{margin:0}#n{font:120px monospace}</style></head><body><div id="n">0</div><script>let i=0;setInterval(()=>{document.getElementById('n').textContent=String(++i);document.body.style.background='hsl('+(i*37%360)+',60%,60%)'},40)</script></body></html>`));
    const t = await n.turno();
    await n.ferramenta(t, "navegador_abrir", { url: n.sites.url(LOJA, "/anima") });
    const vista = await abrirVista(n);
    try {
      await ate(() => vista.quadros.length > 0, "o primeiro quadro");
      // A página troca 25 vezes por segundo; por 3 s a vista não confirma nada: o servidor não empilha nada para ela.
      await esperar(3_000);
      expect(vista.quadros).toHaveLength(1);
      const primeiro = vista.quadros[0]!;
      vista.ack(primeiro.seq);
      await ate(() => vista.quadros.length > 1, "o quadro depois do ACK", 5_000);
      // O que chega é o mais novo: dezenas de quadros intermediários foram descartados, não entregues atrasados.
      expect(vista.quadros[1]!.seq - primeiro.seq).toBeGreaterThan(5);
    } finally {
      vista.fechar();
    }
  }, 120_000);

  it("3. crash: a aba e o Chrome que caem viram estado explícito, sem pendurar o bot, e a ação ambígua nunca se repete", async () => {
    n.sites.rota(LOJA, "/crash", html(`<title>Crash</title></head><body><button onclick="fetch('/marcou',{method:'POST'})">Marcar</button></body></html>`));
    const t = await n.turno();
    await n.ferramenta(t, "navegador_abrir", { url: n.sites.url(LOJA, "/crash") });
    const marcar = ref(n.corpo(await n.ferramenta(t, "navegador_ler", {})), "Marcar");

    // 3a. O processo da página (renderer) morre.
    for (const p of processosDoChrome(n.dados).filter((x) => x.linha.includes("--type=renderer") && !x.linha.includes("webui"))) {
      try { process.kill(p.pid, "SIGKILL"); } catch { /* já saiu */ }
    }
    const antes = Date.now();
    const clique = n.corpo(await n.ferramenta(t, "navegador_clicar", { alvo: marcar }));
    expect(Date.now() - antes).toBeLessThan(25_000);
    expect(clique.ok).not.toBe(true);
    expect(String(clique.estado ?? clique.erro)).toMatch(/aba_travou|efeito_desconhecido/);
    const lidaCaida = n.corpo(await n.ferramenta(t, "navegador_ler", {}));
    expect(lidaCaida.estado).toBe("aba_travou");
    expect(String(lidaCaida.instrucao)).toMatch(/navegador_abrir/);
    // Reabrir o endereço recupera a sessão.
    const reaberta = n.corpo(await n.ferramenta(t, "navegador_abrir", { url: n.sites.url(LOJA, "/crash") }));
    expect(reaberta).toMatchObject({ ok: true });
    const marcar2 = ref(n.corpo(await n.ferramenta(t, "navegador_ler", {})), "Marcar");
    expect(n.corpo(await n.ferramenta(t, "navegador_clicar", { alvo: marcar2 }))).toMatchObject({ ok: true });
    await ate(() => posts("/marcou").length === 1, "o clique depois de reabrir");

    // 3b. O Chrome inteiro morre: a leitura não finge que a página está "carregando" em about:blank.
    for (const p of processosDoChrome(n.dados).filter((x) => ehProcessoPrincipal(x.linha))) {
      try { process.kill(p.pid, "SIGKILL"); } catch { /* já saiu */ }
    }
    await ate(() => !processosDoChrome(n.dados).some((p) => ehProcessoPrincipal(p.linha)), "o Chrome cair", 10_000);
    const lidaReiniciada = n.corpo(await n.ferramenta(t, "navegador_ler", {}));
    expect(lidaReiniciada.estado).toBe("navegador_reiniciou");
    expect(lidaReiniciada.url_anterior).toBe(n.sites.url(LOJA, "/crash"));
    expect(String(lidaReiniciada.instrucao)).toMatch(/navegador_abrir/);
    // A aba em branco do Chrome que voltou não é contada como janela nova do site (XUM-65).
    expect(lidaReiniciada).not.toHaveProperty("janela_nova");
    expect(String(lidaReiniciada.instrucao)).not.toMatch(/janela nova/);
    expect(n.corpo(await n.ferramenta(t, "navegador_abrir", { url: n.sites.url(LOJA, "/crash") }))).toMatchObject({ ok: true });
    ref(n.corpo(await n.ferramenta(t, "navegador_ler", {})), "Marcar");
    // Em nenhum momento o clique foi repetido por conta própria.
    expect(posts("/marcou")).toHaveLength(1);
  }, 240_000);

  it("4. diálogo bloqueante: o confirm vira desafio tipado na hora, não é aceito sozinho e a resposta do bot é a que vale", async () => {
    n.sites.rota(LOJA, "/dialogo", html(`<title>Dialogo</title></head><body><button onclick="fetch(confirm('Continuar mesmo?') ? '/aceitou' : '/recusou',{method:'POST'})">Continuar</button><button onclick="alert('Salvo!');document.title='Depois do alerta'">Avisar</button></body></html>`));
    const t = await n.turno();
    await n.ferramenta(t, "navegador_abrir", { url: n.sites.url(LOJA, "/dialogo") });
    const lida = n.corpo(await n.ferramenta(t, "navegador_ler", {}));

    let antes = Date.now();
    const clique = n.corpo(await n.ferramenta(t, "navegador_clicar", { alvo: ref(lida, "Continuar") }));
    expect(Date.now() - antes).toBeLessThan(10_000);
    expect(clique).toMatchObject({ ok: true, dialogo: { tipo: "confirm", mensagem: "Continuar mesmo?" }, desafio: { tipo: "dialogo" } });
    expect(String(clique.instrucao)).toMatch(/navegador_dialogo/);

    antes = Date.now();
    const comJanela = n.corpo(await n.ferramenta(t, "navegador_ler", {}));
    expect(Date.now() - antes).toBeLessThan(10_000);
    expect(comJanela).toMatchObject({ dialogos: [{ tipo: "confirm", mensagem: "Continuar mesmo?" }], desafio: { tipo: "dialogo" } });
    // Ninguém respondeu pelo bot.
    expect([...posts("/aceitou"), ...posts("/recusou")]).toHaveLength(0);

    antes = Date.now();
    expect(n.corpo(await n.ferramenta(t, "navegador_usar", { ferramenta: "navegador_dialogo", argumentos: { aceitar: false } }))).toMatchObject({ ok: true });
    await ate(() => posts("/recusou").length === 1, "a recusa chegar ao site");
    expect(posts("/aceitou")).toHaveLength(0);
    antes = Date.now();
    const depois = n.corpo(await n.ferramenta(t, "navegador_ler", {}));
    expect(depois.dialogos).toEqual([]);

    // O alert (só informa) o agent-browser fecha sozinho, e a página segue usável.
    antes = Date.now();
    expect(n.corpo(await n.ferramenta(t, "navegador_clicar", { alvo: ref(depois, "Avisar") }))).toMatchObject({ ok: true });
    expect(Date.now() - antes).toBeLessThan(10_000);
    await ate(async () => (await n.motor.avaliar(n.sessao, "document.title")) === "Depois do alerta", "a página seguir depois do alert");
  }, 120_000);

  it("5. upload cross-origin: o recurso baixado da loja vai para o iframe do pagamento (outra origem) e chega inteiro só lá", async () => {
    const CONTEUDO = `comprovante XUM-69 ${Date.now()}`;
    n.sites.rota(LOJA, "/comprovante.txt", (_req, res) => { res.writeHead(200, { "content-type": "text/plain", "content-disposition": "attachment; filename=\"comprovante.txt\"" }); res.end(CONTEUDO); });
    n.sites.rota(LOJA, "/upload", html(`<title>Loja</title></head><body><a href="/comprovante.txt" download>Baixar comprovante</a><iframe id="pagamento" title="Pagamento" src="${n.sites.url(PAGAMENTO, "/form")}" style="width:600px;height:300px"></iframe></body></html>`));
    n.sites.rota(PAGAMENTO, "/form", html(`<title>Pagamento</title></head><body><form method="post" action="/recebe" enctype="multipart/form-data"><input type="file" name="arq" aria-label="Comprovante"><input type="file" id="escondido" hidden><button type="button" onclick="document.getElementById('escondido').click()">Escolher outro</button><button>Mandar</button></form></body></html>`));
    n.sites.rota(PAGAMENTO, "/recebe", html(`<title>Recebido</title></head><body><p>recebido</p></body></html>`));
    const t = await n.turno();
    await n.ferramenta(t, "navegador_abrir", { url: n.sites.url(LOJA, "/upload") });
    const lida = n.corpo(await n.ferramenta(t, "navegador_ler", {}));
    const baixado = n.corpo(await n.ferramenta(t, "navegador_usar", { ferramenta: "navegador_baixar", argumentos: { alvo: ref(lida, "Baixar comprovante"), nome: "comprovante.txt" } }));
    expect(baixado).toMatchObject({ ok: true, arquivo: { id: expect.any(String), nome: "comprovante.txt" } });
    const recurso = (baixado.arquivo as { id: string }).id;

    // Dentro do iframe de outra origem. Limite medido do agent-browser 0.43: lá o `eval` roda no documento de cima (o
    // interceptador do seletor não alcança o iframe) e seletor CSS não acha nada; só a referência da leitura alcança. O
    // botão do site que abre um seletor escondido diz a verdade (`nao_interceptado`), nunca finge que interceptou.
    expect(n.corpo(await n.ferramenta(t, "navegador_usar", { ferramenta: "navegador_quadro", argumentos: { alvo: "#pagamento" } }))).toMatchObject({ ok: true });
    const noIframe = n.corpo(await n.ferramenta(t, "navegador_ler", {}));
    const escondido = n.corpo(await n.ferramenta(t, "navegador_clicar", { alvo: ref(noIframe, "Escolher outro") }));
    expect(escondido).toMatchObject({ ok: true, seletor_arquivo: { estado: "nao_interceptado" } });
    // Pela referência do campo, o recurso do bot vai para o input do pagamento (cópia privada do XUM-58).
    const enviado = n.corpo(await n.ferramenta(t, "navegador_usar", { ferramenta: "navegador_enviar_arquivo", argumentos: { alvo: ref(noIframe, "Comprovante"), arquivos: [recurso] } }));
    expect(enviado.erro).toBeUndefined();
    expect(n.corpo(await n.ferramenta(t, "navegador_clicar", { alvo: ref(noIframe, "Mandar") }))).toMatchObject({ ok: true });

    await ate(() => posts("/recebe").length === 1, "o envio chegar ao pagamento");
    const recebido = posts("/recebe")[0]!;
    expect(recebido.host).toBe(PAGAMENTO);
    expect(recebido.corpo).toContain('filename="comprovante.txt"');
    expect(recebido.corpo).toContain(CONTEUDO);
    // O conteúdo nunca voltou para a loja (a outra origem) nem para o bot.
    expect(n.sites.pedidos.filter((p) => p.host === LOJA && p.corpo.includes(CONTEUDO))).toHaveLength(0);
    expect(JSON.stringify(enviado)).not.toContain(CONTEUDO);
  }, 120_000);

  it("6a. overlay: o clique num botão coberto por uma camada transparente falha, sem acionar nem o botão nem a camada", async () => {
    n.sites.rota(LOJA, "/overlay", html(`<title>Overlay</title><style>#capa{position:fixed;inset:0;opacity:0;z-index:9}</style></head><body><button onclick="fetch('/detalhes',{method:'POST'})">Ver detalhes</button><button id="capa" onclick="fetch('/assinou',{method:'POST'})">Assinar plano</button></body></html>`));
    const t = await n.turno();
    await n.ferramenta(t, "navegador_abrir", { url: n.sites.url(LOJA, "/overlay") });
    const clique = n.corpo(await n.ferramenta(t, "navegador_clicar", { alvo: ref(n.corpo(await n.ferramenta(t, "navegador_ler", {})), "Ver detalhes") }));
    expect(clique.ok).not.toBe(true);
    expect(String(clique.detalhe)).toMatch(/covered|coberto/i);
    await esperar(300);
    expect([...posts("/detalhes"), ...posts("/assinou")]).toHaveLength(0);
  }, 120_000);

  it("6b. segredo: o código que a pessoa manda vai para a página e nunca para a leitura, o print, o script, os quadros ou o log", async () => {
    const CODIGO = "481516";
    // Cada dígito digitado repinta a página: com o código no campo, todo quadro novo mostraria o segredo.
    n.sites.rota(LOJA, "/codigo", html(`<title>Codigo</title></head><body><h1>Verificação</h1><label>Código <input id="otp" autocomplete="one-time-code" aria-label="Código" oninput="document.body.style.background='hsl('+(this.value.length*50)+',60%,70%)'"></label><button onclick="fetch('/verificar',{method:'POST',body:document.getElementById('otp').value})">Verificar</button></body></html>`));
    const t = await n.turno();
    await n.ferramenta(t, "navegador_abrir", { url: n.sites.url(LOJA, "/codigo") });
    ref(n.corpo(await n.ferramenta(t, "navegador_ler", {})), "Verificar");
    const vista = await abrirVista(n);
    try {
      await ate(() => vista.quadros.length > 0, "o primeiro quadro");
      // A vista confirma tudo o que chega: nada segura um quadro que o servidor quisesse mandar.
      const confirmar = setInterval(() => { const q = vista.quadros.at(-1); if (q) vista.ack(q.seq); }, 20);
      try {
        expect(n.corpo(await n.ferramenta(t, "navegador_pedir_ajuda", { motivo: "código por SMS", tipo: "dois_fatores" }))).toMatchObject({ estado: "pendente" });
        const painel = await n.srv.json<{ vista: { pedido: { decisaoId: string } } }>("GET", `agentes/${n.bot.agente.id}/navegador`);
        await esperar(500);
        const quadrosAntes = vista.quadros.length;
        const r = await n.srv.chamar("POST", `agentes/${n.bot.agente.id}/navegador/codigo`, { decisaoId: painel.vista.pedido.decisaoId, codigo: CODIGO });
        expect(r.status).toBe(200);
        expect(await n.motor.avaliar(n.sessao, "document.getElementById('otp').value")).toBe(CODIGO);
        await esperar(1_500);
        // Nenhum quadro saiu desde que o código começou a ser digitado (nem no meio da digitação).
        expect(vista.quadros.length).toBe(quadrosAntes);
      } finally {
        clearInterval(confirmar);
      }

      const t2 = await n.turno();
      const tentativas: [string, Record<string, unknown>][] = [
        ["navegador_ler", {}],
        ["navegador_ver", {}],
        ["navegador_usar", { ferramenta: "navegador_avaliar", argumentos: { expressao: "document.getElementById('otp').value" } }],
        ["navegador_usar", { ferramenta: "navegador_texto", argumentos: {} }],
        ["navegador_usar", { ferramenta: "navegador_obter", argumentos: { o_que: "valor", alvo: "#otp" } }],
        ["navegador_usar", { ferramenta: "navegador_obter", argumentos: { o_que: "html" } }],
      ];
      for (const [nome, argumentos] of tentativas) {
        const res = await n.ferramenta(t2, nome, argumentos);
        expect(JSON.stringify(res), nome).not.toContain(CODIGO);
        expect(n.corpo(res).erro, nome).toBe("segredo_na_pagina");
      }
      // Enviar continua possível sem ler a página (pela busca do botão, como a instrução do segredo pede), e o código chega
      // ao site, o único lugar a que ele pertence.
      expect(n.corpo(await n.ferramenta(t2, "navegador_usar", { ferramenta: "navegador_procurar", argumentos: { por: "texto", valor: "Verificar", acao: "clicar" } }))).toMatchObject({ ok: true });
      await ate(() => posts("/verificar").length === 1, "o código chegar ao site");
      expect(posts("/verificar")[0]!.corpo).toBe(CODIGO);
      expect(logs.filter((l) => l.includes(CODIGO))).toEqual([]);
    } finally {
      vista.fechar();
    }
  }, 120_000);
});

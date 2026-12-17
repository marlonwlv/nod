// XUM-89 (ADR-210): o mesmo navegador do bot atende várias conversas e tarefas ao mesmo tempo, cada uma na sua aba.
// O sufixo `-chrome` põe este arquivo no job `navegador` da CI (check obrigatório). Nada falso no caminho: servidor
// completo + ponte HTTP + laço da máquina + agent-browser 0.43 + o Chromium fixado da CI.
//
// O que nunca pode acontecer: a outra conversa ouvir "ocupado" (ou ser mandada ao Encerrar); um clique de uma conversa
// cair na página da outra; subir um segundo Chrome para a segunda conversa.
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { chromeDoTeste, DOMINIO_E2E, html, subirNavegadorRemotoReal, type NavegadorRemotoReal } from "../helpers/navegador-remoto-real.ts";
import { describeIntegracao } from "../helpers/integracao.ts";

// medido em 2026-12-15 nesta máquina: ~47 s o primeiro cenário (8 leituras e 8 cliques pela ponte, com as releituras).
vi.setConfig({ testTimeout: 120_000 });

const chrome = chromeDoTeste();
const LOJA = `loja.${DOMINIO_E2E}`;
const ARIBA = `ariba.${DOMINIO_E2E}`;

/** A referência (@eN) do elemento com este nome na árvore da leitura. */
function ref(lida: Record<string, unknown>, nome: string): string {
  const m = new RegExp(`"${nome}"[^\n]*?ref=(e\\d+)`).exec(String(lida.arvore ?? ""));
  if (!m) throw new Error(`sem ${nome} na leitura: ${JSON.stringify(lida).slice(0, 2000)}`);
  return `@${m[1]}`;
}

/** Os processos principais do Chrome desta pasta de dados (sem os filhos `--type=`). */
function chromesPrincipais(dados: string): number {
  let saida = "";
  try { saida = execFileSync("pgrep", ["-af", "--", dados], { encoding: "utf8" }); } catch { return 0; }
  return saida.split("\n").filter((l) => /chrom/i.test(l) && !l.includes("pgrep") && !l.includes("--type=")).length;
}

(chrome ? describeIntegracao : describe.skip)("XUM-89: várias conversas no mesmo navegador (servidor + ponte + agent-browser + Chromium reais)", () => {
  let n: NavegadorRemotoReal;

  beforeAll(async () => {
    n = await subirNavegadorRemotoReal(chrome!);
    // Cada página conta os próprios cliques num POST com o nome dela: um clique na aba errada muda a conta das duas.
    const pagina = (nome: string) => html(`<title>${nome}</title></head><body><h1>${nome}</h1><button onclick="fetch('/clique-${nome}',{method:'POST'})">Confirmar ${nome}</button></body></html>`);
    n.sites.rota(LOJA, "/admin", pagina("admin"));
    n.sites.rota(ARIBA, "/pedidos", pagina("ariba"));
  }, 120_000);

  afterAll(async () => { await n?.fechar(); }, 60_000);

  const posts = (caminho: string) => n.sites.pedidos.filter((p) => p.metodo === "POST" && p.caminho === caminho).length;

  it("a tarefa e a conversa leem e clicam em paralelo, cada uma na sua aba, no mesmo Chrome", async () => {
    const tarefaId = await n.tarefa("Conferir o Google Admin");
    const tarefa = await n.turno({ trabalhoId: tarefaId });
    const conversa = await n.turno();

    expect(n.corpo(await n.ferramenta(tarefa, "navegador_abrir", { url: n.sites.url(LOJA, "/admin") }))).toMatchObject({ ok: true });
    // O caso relatado: a conversa pede outro site com a tarefa ainda dona de uma aba. Nada de "ocupado".
    const aberta = n.corpo(await n.ferramenta(conversa, "navegador_abrir", { url: n.sites.url(ARIBA, "/pedidos") }));
    expect(aberta).toMatchObject({ ok: true });
    expect(JSON.stringify(aberta)).not.toMatch(/Encerrar|ocupad|outro_contexto/iu);
    const abas = await n.motor.abas(n.sessao);
    expect(abas.map((a) => new URL(a.url).pathname).sort()).toEqual(["/admin", "/pedidos"]);
    expect(chromesPrincipais(n.dados)).toBe(1);

    // As duas leem e clicam ao mesmo tempo, várias vezes; cada clique vai pela referência lida na própria aba.
    const rodada = async (p: typeof tarefa, nome: string) => {
      const lida = n.corpo(await n.ferramenta(p, "navegador_ler", {}));
      expect(String(lida.url)).toContain(nome === "admin" ? "/admin" : "/pedidos");
      const r = n.corpo(await n.ferramenta(p, "navegador_clicar", { alvo: ref(lida, `Confirmar ${nome}`) }));
      expect(r).toMatchObject({ ok: true });
    };
    const VOLTAS = 4;
    await Promise.all([
      (async () => { for (let i = 0; i < VOLTAS; i++) await rodada(tarefa, "admin"); })(),
      (async () => { for (let i = 0; i < VOLTAS; i++) await rodada(conversa, "ariba"); })(),
    ]);
    // Os cliques chegam ao site um pouco depois (fetch do botão).
    const fim = Date.now() + 10_000;
    while ((posts("/clique-admin") < VOLTAS || posts("/clique-ariba") < VOLTAS) && Date.now() < fim) await new Promise((ok) => setTimeout(ok, 50));
    expect({ admin: posts("/clique-admin"), ariba: posts("/clique-ariba") }).toEqual({ admin: VOLTAS, ariba: VOLTAS });
    expect(chromesPrincipais(n.dados)).toBe(1);

    // O painel mostra as duas abas, cada uma com o dono, e a ativa é de uma delas.
    const painel = await n.srv.json<{ vista: { abas: { url: string; ativa: boolean; de?: { tipo: string; titulo: string } }[] } }>("GET", `agentes/${n.bot.agente.id}/navegador`);
    expect(painel.vista.abas.map((a) => a.de?.tipo).sort()).toEqual(["conversa", "tarefa"]);
    expect(painel.vista.abas.find((a) => a.de?.tipo === "tarefa")?.de?.titulo).toBe("Conferir o Google Admin");
    expect(painel.vista.abas.filter((a) => a.ativa)).toHaveLength(1);
  });

  it("com a pessoa no controle da aba de uma, a outra espera sem tocar no Chrome; devolvido, segue na aba dela", async () => {
    const tarefaId = await n.tarefa("Outra tarefa");
    const tarefa = await n.turno({ trabalhoId: tarefaId });
    const conversa = await n.turno();
    expect(n.corpo(await n.ferramenta(conversa, "navegador_ler", {}))).toMatchObject({ url: expect.stringContaining("/pedidos") });
    expect((await n.operar("assumir")).status).toBe(200);
    const antes = (await n.motor.abas(n.sessao)).find((a) => a.ativa)?.id;

    const espera = n.corpo(await n.ferramenta(tarefa, "navegador_abrir", { url: n.sites.url(LOJA, "/admin") }));
    expect(espera).toMatchObject({ estado: "pessoa_em_outra_aba" });
    expect(String(espera.instrucao)).not.toMatch(/Encerrar/u);
    expect((await n.motor.abas(n.sessao)).find((a) => a.ativa)?.id).toBe(antes);

    expect((await n.operar("devolver")).status).toBe(200);
    const depois = n.corpo(await n.ferramenta(tarefa, "navegador_abrir", { url: n.sites.url(LOJA, "/admin") }));
    expect(depois).toMatchObject({ ok: true });
    // A tarefa nova ganhou a aba dela; a da conversa segue na página de antes.
    const abas = await n.motor.abas(n.sessao);
    expect(abas.filter((a) => a.url.endsWith("/pedidos"))).toHaveLength(1);
    expect(chromesPrincipais(n.dados)).toBe(1);
  });

  // Regression: ISSUE-001 — depois da pausa, o Retomar reabria as abas das duas e a primeira conversa que chegava adotava
  // todas: leu a página da tarefa, e a tarefa caiu numa aba em branco. Found by /qa on 2026-12-15.
  it("pausa e Retomar com duas conversas: cada uma volta à página dela e clica só nela", async () => {
    const tarefa = await n.turno({ trabalhoId: await n.tarefa("Tarefa da pausa") });
    const conversa = await n.turno();
    expect(n.corpo(await n.ferramenta(conversa, "navegador_abrir", { url: n.sites.url(ARIBA, "/pedidos") }))).toMatchObject({ ok: true });
    expect(n.corpo(await n.ferramenta(tarefa, "navegador_abrir", { url: n.sites.url(LOJA, "/admin") }))).toMatchObject({ ok: true });
    // A conversa mexe por último: está na frente quando o Chrome pausa, e a aba da tarefa é a última reaberta (a ativa).
    n.corpo(await n.ferramenta(conversa, "navegador_ler", {}));
    // O Chrome parado há mais de 10 min pausa (o varredor, com o relógio adiantado só nesta chamada).
    const depois = Date.now() + 11 * 60_000;
    const relogio = vi.spyOn(Date, "now").mockImplementation(() => depois);
    try { expect(await n.srv.app.navegadores.pausarOciosos()).toBeGreaterThanOrEqual(1); } finally { relogio.mockRestore(); }
    expect((await n.srv.json<{ vista: { estado: string } }>("GET", `agentes/${n.bot.agente.id}/navegador`)).vista.estado).toBe("pausa");
    expect((await n.operar("retomar")).status).toBe(200);

    const daConversa = n.corpo(await n.ferramenta(conversa, "navegador_ler", { completa: true }));
    const daTarefa = n.corpo(await n.ferramenta(tarefa, "navegador_ler", { completa: true }));
    expect(String(daConversa.url)).toContain("/pedidos");
    expect(String(daTarefa.url)).toContain("/admin");
    const antes = { admin: posts("/clique-admin"), ariba: posts("/clique-ariba") };
    expect(n.corpo(await n.ferramenta(conversa, "navegador_clicar", { alvo: ref(daConversa, "Confirmar ariba") }))).toMatchObject({ ok: true });
    const fim = Date.now() + 10_000;
    while (posts("/clique-ariba") === antes.ariba && Date.now() < fim) await new Promise((ok) => setTimeout(ok, 50));
    expect({ admin: posts("/clique-admin") - antes.admin, ariba: posts("/clique-ariba") - antes.ariba }).toEqual({ admin: 0, ariba: 1 });
    expect(chromesPrincipais(n.dados)).toBe(1);
  });
});

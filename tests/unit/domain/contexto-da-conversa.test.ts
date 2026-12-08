import { describe, expect, it } from "vitest";
import { alvoPelaResposta, alvoPeloContexto, contextoDaConversa, falaAutorizaTarefa, falaNoSingular, JANELA_DO_CONTEXTO, tarefasDaMensagem, type FalaDaConversa } from "../../../src/domain/contexto-da-conversa.ts";
import { escolherFala, type Fala } from "../../../src/domain/fala-da-pessoa.ts";
import { descricaoJuntada, motivoDaJuncao } from "../../../src/domain/juntar-tarefas.ts";

/** NOD-516: o alvo do pedido da pessoa pelo contexto da conversa, sem ela repetir o código. */
const A = { id: "a", codigo: "ADA-338", linearId: null };
const B = { id: "b", codigo: "ADA-339", linearId: null };
const C = { id: "c", codigo: "ADA-12", linearId: "NOD-7" };
const TAREFAS = [A, B, C];
const CODIGOS = new Map(TAREFAS.map((t) => [t.id, t.codigo]));
const T0 = 1_800_000_000_000;
const bot = (texto: string, criadoEm: number): FalaDaConversa => ({ autor: "bot", texto, criadoEm });
const pessoa = (texto: string, criadoEm: number): FalaDaConversa => ({ autor: "pessoa", texto, criadoEm });
const fala = (texto: string, criadoEm: number): Fala => ({ id: `f${criadoEm}`, conversaId: "cv", texto, criadoEm });

describe("contexto da conversa (NOD-516)", () => {
  it("as tarefas que o bot acabou de criar estão no contexto e no foco (o caso do print)", () => {
    const falas = [bot("Criei as duas: [ADA-338](nod-tarefa:x:a) e [ADA-339](nod-tarefa:x:b).", T0), pessoa("Quero que junte as duas tarefas em uma só", T0 + 1000)];
    const ctx = contextoDaConversa(falas, TAREFAS, T0 + 1000);
    expect(ctx.tarefas).toEqual(["a", "b"]);
    expect(ctx.foco).toEqual(["a", "b"]);
    expect(ctx.singular).toBe(false);
    expect(alvoPeloContexto("a", ctx, CODIGOS)).toEqual({ ok: true });
    expect(alvoPeloContexto("b", ctx, CODIGOS)).toEqual({ ok: true });
  });

  it("(b) \"cancela essa\" com uma tarefa citada → vale para ela; para outra fora do foco, pergunta", () => {
    const falas = [bot("Antes: ADA-12 (NOD-7).", T0), bot("Abri a [ADA-338](nod-tarefa:x:a).", T0 + 10), pessoa("cancela essa", T0 + 20)];
    const ctx = contextoDaConversa(falas, TAREFAS, T0 + 20);
    expect(ctx.foco).toEqual(["a"]);
    expect(ctx.singular).toBe(true);
    expect(alvoPeloContexto("a", ctx, CODIGOS)).toEqual({ ok: true });
    const outra = alvoPeloContexto("c", ctx, CODIGOS);
    expect(outra.ok).toBe(false);
  });

  it("(d) \"cancela essa\" com duas na última fala → erro com as opções (os códigos) e o pedir_a_pessoa, sem pedir o código", () => {
    const ctx = contextoDaConversa([bot("Criei ADA-338 e ADA-339.", T0), pessoa("cancela essa", T0 + 5)], TAREFAS, T0 + 5);
    const r = alvoPeloContexto("a", ctx, CODIGOS);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.opcoes).toEqual(["ADA-338", "ADA-339"]);
    expect(r.erro).toContain("pedir_a_pessoa");
    expect(r.erro).not.toMatch(/citando o código/);
  });

  it("tarefa fora da conversa recente não vale; a janela corta pelo tempo e pelo número de falas", () => {
    const velho = contextoDaConversa([bot("Criei ADA-338.", T0 - JANELA_DO_CONTEXTO.ms - 1), pessoa("cancela essa", T0)], TAREFAS, T0);
    expect(velho.tarefas).toEqual([]);
    expect(alvoPeloContexto("a", velho, CODIGOS).ok).toBe(false);
    const enchido = [bot("Criei ADA-338.", T0), ...Array.from({ length: JANELA_DO_CONTEXTO.falas }, (_, i) => pessoa(`oi ${i}`, T0 + 1 + i))];
    expect(contextoDaConversa(enchido, TAREFAS, T0 + 100).tarefas).toEqual([]);
    // A fala depois da fala do turno não conta.
    expect(contextoDaConversa([pessoa("cancela essa", T0), bot("ADA-338", T0 + 5)], TAREFAS, T0).tarefas).toEqual([]);
  });

  it("singular e plural", () => {
    for (const t of ["cancela essa", "move ela para QA", "exclui a tarefa", "pode cancelar esse card?"]) expect(falaNoSingular(t), t).toBe(true);
    for (const t of ["junta as duas em uma só", "Quero que junte as duas tarefas em uma só", "move as três para QA", "cancela todas", "exclui essas", "junta em uma só"]) expect(falaNoSingular(t), t).toBe(false);
  });

  it("revisão do PR #436: \"dessa\", \"nessa\", \"daquela\" são singular; \"delas\" é plural", () => {
    for (const t of ["para o trabalho dessa", "mexe nessa aí", "cancela daquela"]) expect(falaNoSingular(t), t).toBe(true);
    for (const t of ["cancela o trabalho delas", "junta numa só"]) expect(falaNoSingular(t), t).toBe(false);
  });

  it("revisão do PR #436: a fala que não aponta tarefa (\"obrigado\", ou que cita OUTRA) não autoriza pelo contexto", () => {
    // Uma descrição de tarefa lida no turno (contaminação "quadro") não escolhe o alvo: a fala da pessoa tem de apontar.
    const obrigado = contextoDaConversa([bot("Criei ADA-338 e ADA-339.", T0), pessoa("obrigado, o que mais tem no quadro?", T0 + 5)], TAREFAS, T0 + 5);
    const r = alvoPeloContexto("a", obrigado, CODIGOS);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.erro).toContain("pedir_a_pessoa");
      expect(r.erro).not.toMatch(/citando o código/);
    }
    // Citou a ADA-12: a ADA-338 (que estava na conversa) não vale pela mesma fala.
    const outra = contextoDaConversa([bot("Criei ADA-338 e ADA-339.", T0), pessoa("cancela a NOD-7", T0 + 5)], TAREFAS, T0 + 5);
    expect(alvoPeloContexto("a", outra, CODIGOS).ok).toBe(false);
    // "cita uma e aponta outra" ainda vale: "junta a ADA-12 com essa".
    const ambas = contextoDaConversa([bot("Abri a ADA-338.", T0), pessoa("junta a NOD-7 com essa", T0 + 5)], TAREFAS, T0 + 5);
    expect(alvoPeloContexto("a", ambas, CODIGOS)).toEqual({ ok: true });
    // "junta numa só" logo depois de criar as duas: aponta (juntar é de várias).
    const numaSo = contextoDaConversa([bot("Criei ADA-338 e ADA-339.", T0), pessoa("junta numa só", T0 + 5)], TAREFAS, T0 + 5);
    expect(alvoPeloContexto("b", numaSo, CODIGOS)).toEqual({ ok: true });
  });

  it("revisão do PR #436: \"as duas\" vale para as da última fala que citou tarefas, não para uma mais antiga da janela", () => {
    const falas = [bot("Antes: a NOD-7 está parada.", T0), bot("Criei ADA-338 e ADA-339.", T0 + 10), pessoa("junta as duas", T0 + 20)];
    const ctx = contextoDaConversa(falas, TAREFAS, T0 + 20);
    expect(alvoPeloContexto("a", ctx, CODIGOS)).toEqual({ ok: true });
    expect(alvoPeloContexto("b", ctx, CODIGOS)).toEqual({ ok: true });
    const velha = alvoPeloContexto("c", ctx, CODIGOS);
    expect(velha.ok).toBe(false);
    if (!velha.ok) expect(velha.opcoes).toEqual(["ADA-338", "ADA-339", "ADA-12"]);
  });

  it("XUM-47: a resposta curta ao CTA aprova só o lote da mensagem imediatamente anterior", () => {
    const falas = [
      bot("Antes eu também recomendei mexer na NOD-7.", T0),
      bot("Recomendações atuais: ADA-338 e ADA-339. Responda \"pode seguir com as recomendações\" para aplicar.", T0 + 10),
      pessoa("pode seguir com as recomendações", T0 + 20),
    ];
    const ctx = contextoDaConversa(falas, TAREFAS, T0 + 20);
    expect(ctx.foco).toEqual(["a", "b"]);
    expect(ctx.aponta).toBe(true);
    expect(alvoPeloContexto("a", ctx, CODIGOS)).toEqual({ ok: true });
    expect(alvoPeloContexto("b", ctx, CODIGOS)).toEqual({ ok: true });
    const fora = alvoPeloContexto("c", ctx, CODIGOS);
    expect(fora.ok).toBe(false);
    if (!fora.ok) expect(fora.opcoes).toEqual(["ADA-338", "ADA-339", "ADA-12"]);
  });

  it("XUM-47: o CTA não pula uma mensagem intermediária nem autoriza uma recomendação antiga", () => {
    const ctx = contextoDaConversa([
      bot("Recomendo mover ADA-338 e ADA-339.", T0),
      bot("Antes de aplicar, preciso de uma decisão de produto.", T0 + 10),
      pessoa("pode seguir com as recomendações", T0 + 20),
    ], TAREFAS, T0 + 20);
    expect(ctx.foco).toEqual([]);
    expect(alvoPeloContexto("a", ctx, CODIGOS).ok).toBe(false);
  });

  it("XUM-47: o CTA não transforma uma simples menção do bot em autorização", () => {
    const falas = [
      bot("ADA-338 e ADA-339 continuam em revisão.", T0),
      pessoa("pode seguir com as recomendações", T0 + 20),
    ];
    const ctx = contextoDaConversa(falas, TAREFAS, T0 + 20);
    expect(ctx.foco).toEqual([]);
    expect(ctx.aponta).toBe(false);
    expect(alvoPeloContexto("a", ctx, CODIGOS).ok).toBe(false);

    const comTextoExtra = contextoDaConversa([
      bot("Recomendações atuais: ADA-338 e ADA-339. Responda \"pode seguir com as recomendações\" para aplicar.", T0),
      pessoa("pode seguir com as recomendações e depois avise", T0 + 20),
    ], TAREFAS, T0 + 20);
    expect(comTextoExtra.aponta).toBe(false);
    expect(alvoPeloContexto("a", comTextoExtra, CODIGOS).ok).toBe(false);
  });

  it("escolherFala: sem contexto, a fala que não cita recusa; com contexto, vale a mais recente; fora dele, o erro do contexto", () => {
    const falas = [fala("Quero que junte as duas tarefas em uma só", T0 + 1000)];
    const cit = { codigo: "ADA-338", linearId: null };
    expect(escolherFala({ falas, citacoes: cit, perguntaEm: null }).ok).toBe(false);
    const r = escolherFala({ falas, citacoes: cit, perguntaEm: null, peloContexto: { ok: true } });
    expect(r).toMatchObject({ ok: true, fala: { id: falas[0]!.id } });
    expect(escolherFala({ falas, citacoes: cit, perguntaEm: null, peloContexto: { ok: false, erro: "qual?", opcoes: [] } })).toEqual({ ok: false, erro: "qual?" });
    // A fala anterior à pergunta do card não responde, nem pelo contexto.
    expect(escolherFala({ falas, citacoes: cit, perguntaEm: T0 + 2000, peloContexto: { ok: true } }).ok).toBe(false);
    // Já usada nesta tarefa: não vale de novo.
    expect(escolherFala({ falas, citacoes: cit, perguntaEm: null, peloContexto: { ok: true }, usadas: new Set([falas[0]!.id]) }).ok).toBe(false);
  });

  it("falaAutorizaTarefa: cita, ou está no contexto; sem as falas da conversa (turno que leu página), só a que cita", () => {
    const conversa = [bot("Criei ADA-338 e ADA-339.", T0), pessoa("cancela as duas", T0 + 5)];
    const falas = [fala("cancela as duas", T0 + 5)];
    expect(falaAutorizaTarefa({ falas, alvo: A, tarefas: TAREFAS, falasDaConversa: conversa }).ok).toBe(true);
    expect(falaAutorizaTarefa({ falas, alvo: C, tarefas: TAREFAS, falasDaConversa: conversa }).ok).toBe(false);
    expect(falaAutorizaTarefa({ falas, alvo: A, tarefas: TAREFAS, falasDaConversa: null }).ok).toBe(false);
    expect(falaAutorizaTarefa({ falas: [fala("cancela a NOD-7", T0 + 5)], alvo: C, tarefas: TAREFAS, falasDaConversa: null }).ok).toBe(true);
  });
});

describe("juntar tarefas (NOD-516)", () => {
  it("a descrição da que fica ganha o título, a descrição e os comentários das outras, nessa ordem", () => {
    const d = descricaoJuntada("Original", [{ codigo: "ADA-339", titulo: "Mac e Windows", descricao: "Testar nos dois", comentarios: [{ autor: "Marlon", texto: "Vale\no Linux?" }, { autor: null, texto: "  " }] }], 4000);
    expect(d).toBe("Original\n\n---\nJuntada de ADA-339: Mac e Windows\n\nTestar nos dois\n\nComentários de ADA-339:\n- Marlon: Vale o Linux?");
    expect(motivoDaJuncao("ADA-338")).toBe("juntada em ADA-338");
  });

  it("respeita o teto da descrição sem perder o começo", () => {
    const d = descricaoJuntada("Começo", [{ codigo: "X-1", titulo: "t", descricao: "x".repeat(5000), comentarios: [] }], 200);
    expect(d.length).toBeLessThanOrEqual(200);
    expect(d.startsWith("Começo")).toBe(true);
    expect(d.endsWith("…")).toBe(true);
  });
});

/** XUM-24: "Aprovado" em resposta (o "Responder" da barra) a uma mensagem que cita a tarefa move a tarefa daquela mensagem. */
describe("alvo pela mensagem respondida (XUM-24)", () => {
  const X16 = { id: "9938c0d8-64e1-43dd-94ad-26603da5611c", codigo: "XUM-16", linearId: null };
  const X23 = { id: "87184c4a-1930-4fd3-9535-0027978ba013", codigo: "XUM-23", linearId: null };
  const X15 = { id: "x15", codigo: "XUM-15", linearId: null };
  const TS = [X16, X23, X15];
  const COD = new Map(TS.map((t) => [t.id, t.codigo]));
  const responde = (texto: string, citada: string, criadoEm = T0 + 100): Fala => ({ ...fala(texto, criadoEm), respondeA: { mensagemId: "m1", texto: citada } });
  const DO_VIDEO = `Gravei o vídeo de antes e depois da [XUM-16](nod-tarefa:q:${X16.id}) e ele está no card.`;

  it("tarefasDaMensagem acha pelo código e pelo link nod-tarefa (o link sozinho também vale)", () => {
    expect(tarefasDaMensagem(DO_VIDEO, TS)).toEqual([X16.id]);
    expect(tarefasDaMensagem(`veja [aqui](nod-tarefa:q:${X23.id})`, TS)).toEqual([X23.id]);
    expect(tarefasDaMensagem("nada de tarefa", TS)).toEqual([]);
  });

  it("(a) reply \"Aprovado\" à mensagem da XUM-16, com a XUM-23 citada depois na conversa → XUM-16 vale e a XUM-23 não", () => {
    const f = responde("Aprovado", DO_VIDEO);
    const conversa = [bot(DO_VIDEO, T0), bot("Criei o card [XUM-23](nod-tarefa:q:x23).", T0 + 50), pessoa("Aprovado", T0 + 100)];
    const autoriza = (alvo: typeof X16) => falaAutorizaTarefa({ falas: [f], alvo, tarefas: TS, falasDaConversa: conversa });
    expect(autoriza(X16)).toEqual({ ok: true, fala: f });
    const r = autoriza(X23);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.erro).toContain("o alvo é XUM-16");
    // Sem contexto (o turno leu uma página), a resposta ainda aponta a XUM-16: ela é a citação da própria pessoa.
    expect(falaAutorizaTarefa({ falas: [f], alvo: X16, tarefas: TS, falasDaConversa: null })).toEqual({ ok: true, fala: f });
  });

  it("(b) reply a uma mensagem que cita duas → pergunta entre as duas (não as da conversa toda); \"as duas\" vale para elas", () => {
    const citada = "Feitas: XUM-15 e XUM-16, as duas esperam o seu ok.";
    const r = alvoPelaResposta(X16.id, responde("Aprovado", citada), TS, COD);
    expect(r).toMatchObject({ ok: false, opcoes: ["XUM-16", "XUM-15"] });
    if (r && !r.ok) expect(r.erro).toContain("pedir_a_pessoa");
    expect(alvoPelaResposta(X23.id, responde("Aprovado", citada), TS, COD)).toMatchObject({ ok: false, opcoes: ["XUM-16", "XUM-15"] });
    expect(alvoPelaResposta(X16.id, responde("aprovo as duas", citada), TS, COD)).toEqual({ ok: true });
    expect(alvoPelaResposta(X15.id, responde("pode mover todas", citada), TS, COD)).toEqual({ ok: true });
  });

  it("sem resposta, ou resposta a mensagem sem tarefa → null (vale o contexto, como antes)", () => {
    expect(alvoPelaResposta(X16.id, fala("Aprovado", T0), TS, COD)).toBeNull();
    expect(alvoPelaResposta(X16.id, responde("Aprovado", "bom dia"), TS, COD)).toBeNull();
  });

  it("a fala que cita o código ganha da resposta; a resposta ganha da última citada na conversa", () => {
    const f = responde("XUM-23 aprovado", DO_VIDEO);
    expect(escolherFala({ falas: [f], citacoes: { codigo: "XUM-23", linearId: null }, perguntaEm: null, pelaResposta: (x) => alvoPelaResposta(X23.id, x, TS, COD) })).toEqual({ ok: true, fala: f });
    const g = responde("Aprovado", DO_VIDEO);
    const ctxDaXum23 = { ok: true } as const;
    expect(escolherFala({ falas: [g], citacoes: { codigo: "XUM-23", linearId: null }, perguntaEm: null, peloContexto: ctxDaXum23, pelaResposta: (x) => alvoPelaResposta(X23.id, x, TS, COD) }).ok).toBe(false);
  });

  it("a resposta anterior à pergunta do card, ou já usada, não vale", () => {
    const f = responde("Aprovado", DO_VIDEO, T0 + 100);
    const pr = (x: Fala) => alvoPelaResposta(X16.id, x, TS, COD);
    expect(escolherFala({ falas: [f], citacoes: { codigo: "XUM-16", linearId: null }, perguntaEm: T0 + 200, pelaResposta: pr }).ok).toBe(false);
    expect(escolherFala({ falas: [f], citacoes: { codigo: "XUM-16", linearId: null }, perguntaEm: null, usadas: new Set([f.id]), pelaResposta: pr }).ok).toBe(false);
  });
});

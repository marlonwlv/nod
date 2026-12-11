import { describe, expect, it } from "vitest";
import type { ComentarioDto, TarefaDto } from "../../../src/contracts/quadro.ts";
import { lerOpDeEtapa, opcoesDaPergunta } from "../../../src/domain/tarefa-aberta-extras.ts";
import { linhaDoTempo, type DadosDaLinha } from "../../../web/telas/linha-do-tempo.ts";
import { confiar } from "../../../web/telas/quadro.ts";
import { perguntaNoPe, perguntaPresa } from "../../../web/telas/tarefa-aberta-extras.ts";

/**
 * P4 e P2b do Paper (04/12, a partir do Multica): o comentário é um card com a resposta dentro ("Responder a Dante…" em
 * repouso, o campo no clique), o aviso do quadro sem conversa é uma linha de atividade, e a pergunta que espera quem lê
 * sobe para o painel acima do campo, com as opções do bot (a recomendada em primeiro). Texto de fora sempre escapado.
 */
const agora = Date.parse("2026-12-04T16:50:00Z");
const min = 60_000;
const MAL = `<img src=x onerror="alert(1)">`;
const agente = (id: string) => (id === "d" ? { avatar: confiar('<span class="av">D</span>'), nome: "Dante" } : null);
const t = (o: Partial<TarefaDto> = {}): TarefaDto => ({ id: "t1", quadroId: "q", titulo: "T", descricao: "", status: "fazendo", agenteId: "d", agenteNome: "Dante", movimentos: [], linhas: [], mudadoEm: agora - 5 * min, ...o }) as unknown as TarefaDto;
const com = (id: string, o: Partial<ComentarioDto> = {}): ComentarioDto => ({ id, quadroId: "q", tarefaId: "t1", autor: { tipo: "agente", agenteId: "d" }, texto: `texto ${id}`, deFora: false, criadoEm: agora - 30 * min, autorNome: "Dante", acionados: [], paiId: null, ...o });
const dados = (o: Partial<DadosDaLinha>): DadosDaLinha => ({ t: t(), colunas: [{ id: "fazendo", nome: "Fazendo", grupo: "iniciado" } as never], comentarios: [], runs: [], agente, agora, nomes: ["Dante"], respondendo: null, editando: null, abertos: new Set(), passos: () => null, chips: () => "", pendente: null, criadaPor: null, criadaEm: null, carga: "ok", voceIniciais: "MW", ...o });

describe("P4: o comentário é um card com a resposta dentro", () => {
  it("em repouso, o pé do card é o 'Responder a Dante…' (o anel de quem lê); sem o 'Responder' solto de antes; no celular, o de antes", () => {
    const cs = [com("c1"), com("c2", { paiId: "c1", autor: { tipo: "pessoa" }, autorNome: null, criadoEm: agora - 20 * min })];
    expect(linhaDoTempo(dados({ comentarios: cs }))).toContain('class="qd-link ta-th-responder" data-act="com-responder" data-raiz="c1"');
    const h = linhaDoTempo(dados({ comentarios: cs, campoNoComposer: true }));
    expect(h).toContain('<div class="ta-th-pe"><button type="button" class="ta-th-resp-idle" data-act="com-responder" data-raiz="c1">');
    expect(h).toContain(">Responder a Dante…</span>");
    expect(h).toContain('aria-label="Você">MW</span>');
    expect(h).toContain('<ol class="ta-resps">');
    expect(h).not.toContain("ta-th-responder");
  });
  it("aberta, o campo mora no pé do card, com o atalho e o enviar redondo; o comentário da própria pessoa diz só 'Responder…'", () => {
    const h = linhaDoTempo(dados({ comentarios: [com("c1")], respondendo: "c1" }));
    expect(h).toContain('<div class="ta-th-pe"><form class="qd-com-form ta-campo ta-campo-resp"');
    expect(h).toContain('<span class="ta-campo-tecla" aria-hidden="true">⌘ Enter</span>');
    expect(h).toContain('class="qd-com-bt ta-enviar ta-enviar-resp" aria-label="Enviar (⌘ Enter)"');
    const meu = linhaDoTempo(dados({ comentarios: [com("c1", { autor: { tipo: "pessoa" }, autorNome: null })], campoNoComposer: true }));
    expect(meu).toContain(">Responder…</span>");
  });
  it("o aviso do quadro sem conversa é uma linha de atividade (e entra no bloco com as outras)", () => {
    const sis = (id: string, em: number) => com(id, { autor: { tipo: "sistema" }, autorNome: "nod", texto: `Etapa ${id} concluída`, criadoEm: em });
    const h = linhaDoTempo(dados({ comentarios: [sis("1", agora - 30 * min), sis("2", agora - 20 * min)] }));
    expect(h).toContain('<li class="ta-ev ta-ev-linha" id="com-1">');
    expect(h).toContain("<span>2 atividades</span>");
    expect(h).not.toContain('class="ta-th"');
  });
});

describe("P2b: a pergunta presa acima do campo", () => {
  const espera = t({ esperaPessoa: true, pergunta: "Incluo as arquivadas?", perguntaOpcoes: { opcoes: ["Não, só as ativas", MAL], recomendada: true } } as Partial<TarefaDto>);
  it("só quando a pergunta espera quem lê (não outra pessoa do quadro)", () => {
    expect(perguntaNoPe(espera)).toBe(true);
    expect(perguntaNoPe(t())).toBe(false);
    expect(perguntaNoPe({ ...espera, decide: { voce: false, nome: "Ana" } } as never)).toBe(false);
  });
  it("o painel: quem espera, a pergunta, a recomendada em primeiro com 'Recomendo' e o Enter; o formulário que responde; texto escapado", () => {
    const h = perguntaPresa({ t: espera, agente, agora, comentarioId: "c9" });
    expect(h).toContain(">Dante espera sua resposta</span>");
    expect(h).toContain('<form data-form="responder-tarefa" data-id="t1" hidden>');
    expect(h).toMatch(/class="ta-pp-op ta-pp-rec" data-act="perg-opcao" data-id="t1" data-texto="Não, só as ativas" aria-keyshortcuts="Enter">/);
    expect(h).toContain(">Recomendo<");
    expect(h).toContain('data-act="perg-ver" data-id="c9"');
    expect(h).not.toContain("<img");
    const sem = perguntaPresa({ t: { ...espera, perguntaOpcoes: null }, agente, agora, comentarioId: null });
    expect(sem).toContain("Responda no campo abaixo.");
    expect(sem).not.toContain("ta-pp-op");
  });
  it("com o composer, o painel toma o lugar do 'Vai para' e a pergunta vira uma linha na Atividade; sem o composer, nada muda", () => {
    const pergunta = com("c9", { texto: "@Marlon Incluo as arquivadas?", pergunta: true });
    const h = linhaDoTempo(dados({ t: espera, comentarios: [pergunta], campoNoComposer: true }));
    expect(h).toContain('class="ta-pe ta-perg-presa"');
    expect(h).not.toContain("ta-vai-rot");
    expect(h).toContain('class="ta-ev ta-ev-linha ta-ev-pergunta" id="com-c9"');
    expect(h).toContain("perguntou “Incluo as arquivadas?”");
    const antes = linhaDoTempo(dados({ t: espera, comentarios: [pergunta] }));
    expect(antes).not.toContain("ta-perg-presa");
  });
});

describe("P2b: as opções da pergunta no domínio (0202)", () => {
  it("2 a 4 opções curtas e sem repetir; a recomendada é um índice delas e só vem com elas", () => {
    expect(lerOpDeEtapa({ opcoes: ["Sim", "Não"], recomendada: 1 })).toEqual({ opcoes: ["Sim", "Não"], recomendada: 1 });
    expect(lerOpDeEtapa({ opcoes: ["Sim"] })).toHaveProperty("erro");
    expect(lerOpDeEtapa({ opcoes: ["a", "b", "c", "d", "e"] })).toHaveProperty("erro");
    expect(lerOpDeEtapa({ opcoes: ["Sim", "sim"] })).toHaveProperty("erro");
    expect(lerOpDeEtapa({ opcoes: ["Sim", "x".repeat(61)] })).toHaveProperty("erro");
    expect(lerOpDeEtapa({ recomendada: 0 })).toHaveProperty("erro");
    expect(lerOpDeEtapa({ opcoes: ["Sim", "Não"], recomendada: 2 })).toHaveProperty("erro");
  });
  it("a tarefa guarda a recomendada em primeiro; sem recomendada, na ordem do bot; sem opções, null", () => {
    expect(opcoesDaPergunta({ opcoes: ["A", "B", "C"], recomendada: 2 })).toEqual({ opcoes: ["C", "A", "B"], recomendada: true });
    expect(opcoesDaPergunta({ opcoes: ["A", "B"] })).toEqual({ opcoes: ["A", "B"], recomendada: false });
    expect(opcoesDaPergunta({})).toBeNull();
  });
});

describe("P2b: a pergunta do quadro (o freio) não herda as opções da pergunta do bot", () => {
  it("esperar() troca a pergunta e zera as opções", async () => {
    const { esperar } = await import("../../../src/domain/freios-quadro.ts");
    const t = { id: "t1", titulo: "T", status: "fazendo", agenteId: "d", voltarPara: null, pergunta: "Incluo?", resposta: "Não", perguntaOpcoes: { opcoes: ["Sim", "Não"], recomendada: true } };
    esperar(t, "voce", "O bot parou 2x sem saída.");
    expect(t).toMatchObject({ status: "voce", voltarPara: "fazendo", pergunta: "O bot parou 2x sem saída.", perguntaOpcoes: null, resposta: null });
  });
});

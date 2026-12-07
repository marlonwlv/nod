import { describe, expect, it } from "vitest";
import type { AnexoDaTarefa } from "../../../src/contracts/anexo.ts";
import type { ComentarioDto, TarefaDto } from "../../../src/contracts/quadro.ts";
import type { RunDaTarefa } from "../../../src/contracts/quadro-comentarios.ts";
import type { BloqueioDto, DespertadorDto, EtapaDto } from "../../../src/contracts/tarefa-aberta-extras.ts";
import { linhaDoTempo, type DadosDaLinha } from "../../../web/telas/linha-do-tempo.ts";
import { confiar } from "../../../web/telas/quadro.ts";
import {
  blocoDeBloqueios, botaoSeguir, chipDosBloqueios, faixaDaDuplicada, fraseDoDespertador, linhasDasEntregas, previaLocal, resumoDoRegistro,
  secaoAcoesRapidas, secaoDespertadores, subtarefasEmEtapas, tituloDoDespertador, corpoDoDespertador, formNovoDespertador, popoverNovoDespertador, turnosSemNovidade, versoesDasEntregas,
} from "../../../web/telas/tarefa-aberta-extras.ts";

/**
 * 2026-12-04: a tarefa aberta do T1 do Paper ("Tarefa aberta · a partir do Multica"): as etapas, os despertadores, as ações
 * rápidas, o Seguir, a linha "Vai para", a conversa resolvida, os turnos sem novidade, as entregas com versão, os
 * bloqueios e a duplicada. Sem o dado, nenhuma seção aparece; texto de fora sempre escapado.
 */
const agora = Date.parse("2026-12-04T16:50:00Z");
const min = 60_000;
const MAL = `<img src=x onerror="alert(1)">`;
const agente = (id: string) => (id === "d" ? { avatar: confiar('<span class="av">D</span>'), nome: "Dante", cor: "c-orange" } : id === "g" ? { avatar: confiar('<span class="av">G</span>'), nome: "Gil", cor: "c-pink" } : null);
const t = { id: "t1", quadroId: "q", titulo: "T", descricao: "", status: "fazendo", agenteId: "d", movimentos: [], linhas: [] } as unknown as TarefaDto;
const com = (id: string, o: Partial<ComentarioDto> = {}): ComentarioDto => ({ id, quadroId: "q", tarefaId: "t1", autor: { tipo: "pessoa" }, texto: `texto ${id}`, deFora: false, criadoEm: agora - 300 * min, autorNome: null, acionados: [], paiId: null, ...o });
const run = (turnoId: string, criadoEm: number, o: Partial<RunDaTarefa> = {}): RunDaTarefa => ({ turnoId, agenteId: "d", agenteNome: "Dante", comentarioId: null, execucao: 1, estado: "concluido", turnoAtual: turnoId, criadoEm, comecouEm: criadoEm, terminouEm: criadoEm + 3 * min, custoUsd: null, tokens: null, ultimaFrase: null, motivo: null, ...o });
const dados = (o: Partial<DadosDaLinha>): DadosDaLinha => ({ t, colunas: [{ id: "fazendo", nome: "Fazendo", grupo: "iniciado" } as never], comentarios: [], runs: [], agente, agora, nomes: ["Dante", "Gil"], respondendo: null, editando: null, abertos: new Set(), passos: () => null, chips: () => "", pendente: null, criadaPor: null, criadaEm: null, carga: "ok", ...o });
const sub = (id: string, estado: "feita" | "andamento" | "esperando", ag: string | null = "d") => ({ id, codigo: `NOD-${id}`, titulo: `Título ${id}`, estado, agenteId: ag, agenteNome: ag ? "Dante" : null });
const arq = (id: string, nome: string, entregueEm: number, o: Partial<AnexoDaTarefa> = {}): AnexoDaTarefa => ({ id, nome, mime: "text/csv", tamanho: 10, comentarioId: null, entregueEm, autorNome: "Dante", ...o });

describe("subtarefas em etapas (regra 2)", () => {
  const etapas: EtapaDto[] = [
    { n: 1, estado: "concluida", subtarefas: [sub("511", "feita"), sub("512", "feita")] },
    { n: 2, estado: "andamento", subtarefas: [sub("513", "andamento", "g")] },
    { n: 3, estado: "esperando", subtarefas: [{ ...sub("515", "esperando"), titulo: MAL }] },
  ];
  it("o cabeçalho conta as feitas, cada etapa diz o estado e a que espera aponta a anterior", () => {
    const h = subtarefasEmEtapas(etapas, agente);
    expect(h).toContain('<span class="ta-sec-n">2 de 4</span>');
    expect(h).toContain("<b>Etapa 1</b> <span>· concluída</span>");
    expect(h).toContain("<b>Etapa 2</b> <span>· em andamento</span>");
    expect(h).toContain("<b>Etapa 3</b> <span>· começa quando a etapa 2 terminar</span>");
    expect(h).toContain('data-act="abrir-subtarefa" data-id="513"');
    // O ícone de "em andamento" leva a cor do bot responsável (a mesma regra do ponto do Status).
    expect(h).toContain('<span class="ta-sub-est c-pink">');
    expect(h).not.toContain("<img src=x");
  });
  it("sem etapas, nada", () => {
    expect(subtarefasEmEtapas(undefined, agente)).toBe("");
    expect(subtarefasEmEtapas([], agente)).toBe("");
  });
});

describe("a lateral: despertadores, ações rápidas e o Registro recolhido", () => {
  const d = (o: Partial<DespertadorDto> = {}): DespertadorDto => ({ id: "w1", tipo: "condicao", titulo: "Quando o PR passar nos testes", pedido: "pede o merge", agenteId: "d", agenteNome: "Dante", vale: "uma_vez", criadoPeloBot: true, disparos: 0, teto: null, proximoEm: null, pausado: null, ...o });
  it("a frase diz quem faz o quê e quantas vezes (sem artigo antes do nome do bot)", () => {
    expect(fraseDoDespertador(d())).toBe("Dante pede o merge · uma vez");
    expect(fraseDoDespertador(d({ vale: "sempre", disparos: 3, teto: 8, pedido: "confere o CI" }))).toBe("Dante confere o CI · 3 de 8 vezes");
    expect(fraseDoDespertador(d({ pedido: "Revise o PR e peça o merge." }))).toBe("Dante: Revise o PR e peça o merge · uma vez");
    const h = secaoDespertadores([d()], true);
    expect(h).toContain("criado por Dante, em seu nome");
    expect(h).toContain('data-act="novo-despertador"');
  });
  it("o quando: o \"até\" e o \"às\" no fuso de quem lê", () => {
    const h = (ms: number) => new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    expect(tituloDoDespertador({ titulo: "A cada 1 h", tipo: "repeticao", proximoEm: 1, ateEm: agora })).toBe(`A cada 1 h, até ${h(agora)}`);
    expect(tituloDoDespertador({ titulo: "", tipo: "horario", proximoEm: agora })).toBe(`Às ${h(agora)}`);
  });
  it("o pausado diz por quê e oferece Retomar no lugar da hora", () => {
    const h = secaoDespertadores([d({ tipo: "repeticao", pausado: "8 vezes em 20 min", proximoEm: agora })], true);
    expect(h).toContain("Pausado: 8 vezes em 20 min");
    expect(h).toContain('data-act="despertador-retomar" data-id="w1"');
    expect(h).not.toContain("ta-desp-hora");
  });
  it("sem o campo, as seções não aparecem; ações rápidas são botões com o pedido no title", () => {
    expect(secaoDespertadores(undefined, true)).toBe("");
    expect(secaoAcoesRapidas([], true)).toBe("");
    const h = secaoAcoesRapidas([{ id: "a1", rotulo: "Revisar o PR", pedido: MAL }], true);
    expect(h).toContain('data-act="acao-rapida" data-id="a1"');
    expect(h).not.toContain("<img src=x");
  });
  it("o resumo do Registro: quantos e o vivo; sem runs, \"nenhum ainda\"", () => {
    expect(resumoDoRegistro([run("r1", agora - 60 * min), run("r2", agora, { estado: "rodando", terminouEm: null })])).toBe("2 · rodando");
    expect(resumoDoRegistro([run("r1", agora, { estado: "fila", terminouEm: null })])).toBe("1 · na fila");
    expect(resumoDoRegistro([])).toBe("nenhum ainda");
  });
});

describe("Seguir (regra 10)", () => {
  it("o botão diz Seguindo; o menu marca o nível e conta quem mais segue; sem dado, nada", () => {
    expect(botaoSeguir(undefined, true)).toBe("");
    const h = botaoSeguir({ nivel: "tudo", outros: 2 }, true);
    expect(h).toContain("<span>Seguindo</span>");
    expect(h).toContain('aria-checked="true" class="ta-seguir-op" data-act="seguir-nivel" data-nivel="tudo"');
    expect(h).toContain("Você e mais 2 seguem");
    expect(botaoSeguir({ nivel: null, outros: 0 }, false)).toContain("<span>Seguir</span>");
  });
});

describe("a linha \"Vai para\" (regra 4)", () => {
  it("antes de digitar: o responsável e o que acontece com ele agora", () => {
    expect(previaLocal({ id: "d", nome: "Dante" }, true)?.chips[0]).toMatchObject({ padrao: "agora", opcoes: ["agora", "depois", "no_lugar", "nao"] });
    expect(previaLocal({ id: "d", nome: "Dante" }, false)?.chips[0]).toMatchObject({ padrao: "acionar" });
    expect(previaLocal({ id: "d", nome: "Dante" }, false, true)?.chips[0]).toMatchObject({ padrao: "depois", nota: "fica para quando os bloqueios terminarem" });
    expect(previaLocal(null, true)).toBeNull();
  });
  it("com o comentário pelo composer, o fim da linha do tempo é o \"Vai para\" (com o campo escondido que o composer preenche)", () => {
    const h = linhaDoTempo(dados({ campoNoComposer: true, chips: (k) => (k === "nova" ? '<span class="chip">Dante</span>' : "") }));
    expect(h).toContain('<span class="ta-vai-rot">Vai para</span><div class="ta-chips" data-chips="nova"');
    expect(h).toContain('<form class="qd-com-form ta-campo" data-form="comentar-tarefa" data-id="t1" hidden>');
    expect(h).not.toContain("Comentar… @nome chama outro bot");
    // Sem o composer (celular, testes antigos), o campo de sempre.
    expect(linhaDoTempo(dados({}))).toContain("Comentar… @nome chama outro bot");
  });
});

describe("na Atividade: conversa resolvida (regra 7) e turnos sem novidade (regra 6)", () => {
  it("a thread resolvida vira uma barra com o trecho e as respostas; aberta, mostra tudo e Recolher", () => {
    const comentarios = [com("c1", { texto: "Colunas iguais?", resolvidaEm: agora - 200 * min }), com("c2", { paiId: "c1", autor: { tipo: "agente", agenteId: "d" }, autorNome: "Dante" })];
    const h = linhaDoTempo(dados({ comentarios }));
    expect(h).toContain("Conversa resolvida");
    expect(h).toContain("“Colunas iguais?” · 1 resposta");
    expect(h).toContain('data-act="ativ-abrir" data-bloco="res-c1"');
    expect(h).not.toContain('id="com-c2"');
    const aberta = linhaDoTempo(dados({ comentarios, atividadesAbertas: new Set(["res-c1"]) }));
    expect(aberta).toContain('id="com-c2"');
    expect(aberta).toContain("Recolher a conversa resolvida");
  });
  it("dois ou mais turnos do trabalho sem comentário, seguidos e do mesmo bot, viram uma linha; um comentário no meio quebra", () => {
    const runs = [run("r1", agora - 180 * min), run("r2", agora - 120 * min), run("r3", agora - 60 * min)];
    expect(turnosSemNovidade(runs, []).map((g) => g.length)).toEqual([3]);
    // O r2 deixou comentário: sobram r1 e r3, separados pelo comentário dele.
    expect(turnosSemNovidade(runs, [com("c1", { turnoId: "r2", criadoEm: agora - 118 * min })])).toEqual([]);
    expect(turnosSemNovidade([run("r1", agora - 60 * min)], [])).toEqual([]);
    expect(turnosSemNovidade([run("r1", agora - 60 * min, { estado: "rodando" }), run("r2", agora - 30 * min, { estado: "rodando" })], [])).toEqual([]);
    const h = linhaDoTempo(dados({ runs }));
    expect(h).toContain("3 turnos de Dante sem novidade");
    // No celular os runs já estão na linha: sem a dobra.
    expect(linhaDoTempo(dados({ runs, runsNaLinha: true }))).not.toContain("sem novidade");
  });
  it("o comentário do sistema que acordou alguém assina \"nod\" e diz \"acordou\"", () => {
    const h = linhaDoTempo(dados({ comentarios: [com("c1", { autor: { tipo: "sistema" }, autorNome: "nod", despertou: true, acionados: ["d"] })] }));
    // P4 (04/12): o aviso do quadro sem conversa é uma linha de atividade, assinada "nod".
    expect(h).toContain("<b>nod</b>");
    expect(h).toContain('<span class="ta-ev-sub"> · acordou Dante</span>');
  });
});

describe("entregas com versão (regra 9)", () => {
  const url = (id: string) => `/api/e/${id}`;
  it("o mesmo nome entregue de novo é a versão nova; a linha mostra a mais nova", () => {
    const g = versoesDasEntregas([arq("a", "x.csv", 1), arq("b", "y.png", 2, { mime: "image/png" }), arq("c", "x.csv", 3)]);
    expect(g.map((x) => [x.atual.id, x.versao])).toEqual([["c", 2], ["b", 1]]);
    const h = linhasDasEntregas([arq("a", "x.csv", 1), arq("b", "y.png", 2, { mime: "image/png" }), arq("c", "x.csv", 3)], url, "ent-t1");
    expect(h).toContain('data-act="entrega-versoes" data-nome="x.csv"');
    expect(h).toContain('data-act="midia-abrir" data-anexo-id="b"');
    expect(h).toContain('<span class="ta-ent-v">v1</span>');
  });
  it("as versões abertas listam da mais nova à primeira, com o rótulo do comentário e o link da última", () => {
    const h = linhasDasEntregas([arq("a", "x.csv", 1), arq("c", "x.csv", 3)], url, "ent-t1", { versoesDe: "x.csv", rotulo: (a) => (a.id === "c" ? "com a coluna Prazo" : "") });
    expect(h.indexOf("com a coluna Prazo")).toBeLessThan(h.indexOf("entregue por Dante"));
    expect(h).toContain('data-act="entrega-copiar" data-url="/api/e/c"');
  });
});

describe("bloqueios (regra 3) e duplicada (regra 8)", () => {
  const b = (id: string, estado: "feita" | "andamento", origem: "etapa" | "manual"): BloqueioDto => ({ ...sub(id, estado), origem, etapa: origem === "etapa" ? 2 : null, marcadoPor: origem === "manual" ? "você" : null });
  it("\"Começa quando estas terminarem\": de onde vem cada uma, o × só na marcada à mão, a nota e o chip do topo", () => {
    const l = [b("513", "andamento", "etapa"), b("498", "feita", "manual")];
    const h = blocoDeBloqueios(l, "Ada", agente);
    expect(h).toContain('<span class="ta-sec-n">1 de 2</span>');
    expect(h).toContain("etapa 2");
    expect(h).toContain("marcado por você");
    expect(h.match(/data-act="bloqueio-tirar"/g)).toHaveLength(1);
    expect(h).toContain("o nod acorda Ada. O status não muda sozinho.");
    expect(chipDosBloqueios(l)).toContain("Esperando 1 tarefa");
    expect(chipDosBloqueios([b("498", "feita", "manual")])).toBe("");
  });
  it("a faixa da duplicada leva à original e desfaz a marca", () => {
    const h = faixaDaDuplicada({ id: "t510", codigo: "NOD-510", titulo: MAL, statusNome: "Fazendo", detalhe: "etapa 2 de 3", agenteId: "d" }, agente);
    expect(h).toContain('data-act="abrir-subtarefa" data-id="t510"');
    expect(h).toContain("Fazendo · etapa 2 de 3");
    expect(h).toContain('data-act="nao-duplicada"');
    expect(h).not.toContain("<img src=x");
    expect(faixaDaDuplicada(undefined, agente)).toBe("");
  });
});

describe("o popover \"Novo despertador\" (T3 do Paper)", () => {
  const bots = [{ id: "d", nome: "Dante" }, { id: "g", nome: "Gil" }];
  const colunas = [{ id: "revisao", nome: "Em revisão" }];
  it("Acontecer: quem acorda, a condição (PR e colunas), o pedido, o vale e o prazo; Horário e Repetir trocam o campo", () => {
    const h = popoverNovoDespertador({ ...formNovoDespertador("d"), pedido: MAL }, bots, colunas);
    expect(h).toContain('data-form="novo-despertador"');
    expect(h).toContain('<option value="d" selected>Dante</option>');
    expect(h).toContain('<option value="pr_ci_ok" selected>O PR passar nos testes</option>');
    expect(h).toContain('<option value="status:revisao">A tarefa ir para Em revisão</option>');
    expect(h).toContain("Sempre que acontecer");
    expect(h).toContain("se vencer: acorda");
    expect(h).toContain("O que Dante fizer não dispara o despertador.");
    expect(h).not.toContain("<img src=x");
    expect(popoverNovoDespertador({ ...formNovoDespertador("d"), quando: "horario" }, bots, colunas)).toContain('type="datetime-local" name="em"');
    const rep = popoverNovoDespertador({ ...formNovoDespertador("d"), quando: "repetir" }, bots, colunas);
    expect(rep).toContain('<option value="60" selected>A cada 1 h</option>');
    expect(rep).not.toContain("Sempre que acontecer");
  });
  it("o corpo do POST: a condição com o vale e o prazo; o horário e a repetição; sem pedido, o erro", () => {
    const f = formNovoDespertador("d");
    expect(corpoDoDespertador(f)).toEqual({ erro: "Diga o que o bot faz ao acordar." });
    expect(corpoDoDespertador({ ...f, pedido: " Revise o PR " })).toEqual({ corpo: { pedido: "Revise o PR", agente: "d", quando: "pr_ci_ok", vale: "uma_vez" } });
    const prazo = corpoDoDespertador({ ...f, pedido: "x", prazo: "2026-12-05T18:00" });
    expect(prazo).toMatchObject({ corpo: { ao_vencer: "acorda", ate: new Date("2026-12-05T18:00").toISOString() } });
    expect(corpoDoDespertador({ ...f, pedido: "x", quando: "horario" })).toEqual({ erro: "Escolha o horário." });
    expect(corpoDoDespertador({ ...f, pedido: "x", quando: "repetir", aCada: "30" })).toEqual({ corpo: { pedido: "x", agente: "d", a_cada_min: 30 } });
  });
});

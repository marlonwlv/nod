// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { ColunaDto, TarefaDto } from "../../../src/contracts/quadro.ts";
import { corPadraoDaLabel as corDoServidor } from "../../../src/domain/quadro-labels.ts";
import { atalhosDoPrazo, dataFalada, nomeDoMes, prazoFalado, semanasDoMes, somarMes } from "../../../web/lib/data-falada.ts";
import { andarNoSeletor, filtrarSeletor, trocarCor } from "../../../web/lib/seletores-na-tela.ts";
import { confiar } from "../../../web/telas/quadro.ts";
import { corPadraoDaLabel, ordemDasLabels, seletorDeLabels, seletorDePrazo, seletorDePrioridade, seletorDeResponsavel, seletorDeStatus, type SeletorAberto } from "../../../web/telas/seletores-da-tarefa.ts";

/**
 * P5 do Paper (07/12, "Propriedades: seletores com busca, calendário e pílulas"): cada propriedade da tarefa aberta é um
 * botão que abre o popover do nod. A data digitada ("sexta", "15/12"), o prazo como gente fala ("Ontem, 6 dez"), os
 * seletores (texto de fora escapado) e o comportamento da busca no DOM (filtro, destaque, criar label, data ao vivo).
 */
const HOJE = "2026-12-07"; // uma segunda
const MAL = `<img src=x onerror="alert(1)">`;
const aberto = (qual: SeletorAberto["qual"], o: Partial<SeletorAberto> = {}): SeletorAberto => ({ qual, busca: "", mes: null, cor: null, ordem: null, ...o });
const col = (id: string, nome: string, grupo: ColunaDto["grupo"], o: Partial<ColunaDto> = {}): ColunaDto => ({ id, nome, grupo, fixa: false, daPessoa: false, recolhida: false, ...o }) as ColunaDto;
const COLS = [col("backlog", "Backlog", "nao_iniciado"), col("afazer", "A fazer", "nao_iniciado"), col("fazendo", "Fazendo", "iniciado"), col("revisao", "Em revisão", "iniciado", { responsavel: "g", responsavelNome: "Gil" }), col("feito", "Feito", "feito"), col("cancelado", "Cancelado", "fechado")];
const t = (o: Partial<TarefaDto> = {}): TarefaDto => ({ id: "t1", status: "fazendo", agenteId: "d", agenteNome: "Dante", prioridade: "media", labels: [], prazoEm: null, ...o }) as unknown as TarefaDto;

describe("P5: a data que a pessoa digita", () => {
  it("palavras, dias da semana, números e o ano que vem para o que já passou", () => {
    const casos: [string, string | null][] = [
      ["hoje", "2026-12-07"], ["Amanhã", "2026-12-08"], ["depois de amanhã", "2026-12-09"],
      ["sexta", "2026-12-11"], ["sex", "2026-12-11"], ["sexta-feira", "2026-12-11"], ["segunda", "2026-12-14"], ["próxima segunda", "2026-12-14"],
      ["semana que vem", "2026-12-14"], ["fim do mês", "2026-12-31"],
      ["15/12", "2026-12-15"], ["01/12", "2027-12-01"], ["15/12/27", "2027-12-15"], ["15 de dezembro", "2026-12-15"], ["3 jan", "2027-01-03"],
      ["dia 20", "2026-12-20"], ["dia 3", "2027-01-03"],
      ["em 3 dias", "2026-12-10"], ["daqui a 2 semanas", "2026-12-21"], ["em 1 mês", "2027-01-07"], ["2027-02-28", "2027-02-28"],
      ["31/02", null], ["2027-02-30", null], ["blá", null], ["", null],
    ];
    for (const [texto, esperado] of casos) expect([texto, dataFalada(texto, HOJE)]).toEqual([texto, esperado]);
    // "sexta" numa sexta é a da semana que vem (nunca hoje).
    expect(dataFalada("sexta", "2026-12-11")).toBe("2026-12-18");
  });
  it("o prazo falado e o tom: Hoje (âmbar), Amanhã, o dia da semana até 6 dias, vencido em vermelho, o ano só fora do de hoje", () => {
    expect(prazoFalado("2026-12-07", HOJE)).toEqual({ texto: "Hoje", tom: "hoje" });
    expect(prazoFalado("2026-12-08", HOJE)).toEqual({ texto: "Amanhã", tom: "normal" });
    expect(prazoFalado("2026-12-11", HOJE)).toEqual({ texto: "Sexta, 11 dez", tom: "normal" });
    expect(prazoFalado("2026-12-06", HOJE)).toEqual({ texto: "Ontem, 6 dez", tom: "vencida" });
    expect(prazoFalado("2026-12-03", HOJE)).toEqual({ texto: "Qui, 3 dez", tom: "vencida" });
    expect(prazoFalado("2026-11-20", HOJE)).toEqual({ texto: "20 nov", tom: "vencida" });
    expect(prazoFalado("2027-01-12", HOJE)).toEqual({ texto: "12 jan 2027", tom: "normal" });
  });
  it("os atalhos (sem repetir a data), o mês e as semanas do calendário (domingo primeiro)", () => {
    expect(atalhosDoPrazo(HOJE).map((a) => [a.nome, a.data])).toEqual([["Hoje", "2026-12-07"], ["Amanhã", "2026-12-08"], ["Sexta", "2026-12-11"], ["Próxima segunda", "2026-12-14"]]);
    expect(atalhosDoPrazo("2026-12-10").map((a) => a.nome)).toEqual(["Hoje", "Amanhã", "Próxima segunda"]);
    expect(nomeDoMes("2026-12")).toBe("Dezembro 2026");
    expect(somarMes("2026-12", 1)).toBe("2027-01");
    const s = semanasDoMes("2026-12");
    expect(s).toHaveLength(5);
    expect(s[0]![0]).toEqual({ data: "2026-11-29", doMes: false });
    expect(s[4]![6]).toEqual({ data: "2027-01-02", doMes: false });
  });
});

describe("P5: os seletores", () => {
  it("a cor da label nova é a mesma que o servidor daria (as duas não se separam)", () => {
    for (const nome of ["expo", "Bug", "  design   system ", "Ação", "csv"]) expect(corPadraoDaLabel(nome)).toBe(corDoServidor(nome));
  });
  it("fechados, cada linha é um botão com o valor no aria-label; o vazio vem apagado", () => {
    expect(seletorDeStatus(t(), COLS, null)).toContain('id="ta-sel-status" data-act="sel-abrir" data-sel="status" aria-haspopup="dialog" aria-expanded="false" aria-label="Status: Fazendo"');
    expect(seletorDePrioridade(t({ prioridade: "sem" }), null)).toContain('class="ta-sel-bt ta-sel-vazio"');
    expect(seletorDeLabels(t(), [], null)).toContain(">Adicionar label</span>");
    expect(seletorDePrazo(t(), HOJE, null)).toContain(">Definir prazo</span>");
    expect(seletorDePrazo(t({ prazoEm: "2026-12-06" }), HOJE, null)).toContain('class="ta-sel-bt ta-prazo-vencida"');
    expect(seletorDePrazo(t({ prazoEm: "2026-12-06" }), HOJE, null)).toContain(">Ontem, 6 dez</span>");
    expect(seletorDeResponsavel(t({ agenteId: null }), [], null)).toContain(">Sem responsável</span>");
  });
  it("Status aberto: por grupo, ✓ no atual e '↳ Gil' na coluna com passagem (com a nota)", () => {
    const h = seletorDeStatus(t(), COLS, aberto("status"));
    expect(h).toContain('aria-label="Andamento"');
    expect(h).toMatch(/data-valor="fazendo"[^>]*aria-selected="true">.*<span class="ta-sel-ok"><svg/);
    expect(h).toContain("↳ Gil</span>");
    expect(h).toContain("↳ quem recebe a tarefa ao entrar na coluna.");
    expect(h).toContain('placeholder="Mudar status…"');
  });
  it("Responsável: 'Sem responsável' e os bots, com 'trabalhando'; Prioridade sem busca; texto de fora escapado", () => {
    const bots = [{ id: "d", nome: "Dante", avatar: confiar('<span class="av">D</span>'), trabalhando: false }, { id: "m", nome: MAL, avatar: null, trabalhando: true }];
    const h = seletorDeResponsavel(t(), bots, aberto("agente", { busca: MAL }));
    expect(h).toContain(">Sem responsável</span>");
    expect(h).toContain("trabalhando</span>");
    expect(h).not.toContain("<img");
    expect(seletorDePrioridade(t(), aberto("prioridade"))).not.toContain('id="ta-sel-busca"');
  });
  it("Labels aberto: as marcadas primeiro (a ordem de quando abriu), multisseleção e o criar com a cor", () => {
    const cat = [{ id: "l1", nome: "csv", cor: "azul" as const }, { id: "l2", nome: "quadro", cor: "vermelho" as const }, { id: "l3", nome: MAL, cor: "verde" as const }];
    const tarefa = t({ labels: [cat[1]!] });
    expect(ordemDasLabels(tarefa, cat)).toEqual(["l2", "l3", "l1"]);
    const h = seletorDeLabels(tarefa, cat, aberto("labels", { busca: "expo", ordem: ordemDasLabels(tarefa, cat) }));
    expect(h).toContain('aria-multiselectable="true"');
    expect(h.indexOf('data-valor="l2"')).toBeLessThan(h.indexOf('data-valor="l1"'));
    expect(h).toContain(`data-nome="expo" data-cor="${corPadraoDaLabel("expo")}"`);
    expect(h).not.toMatch(/ta-sel-criar"[^>]*hidden/);
    expect(h).toContain('class="ta-pil-x" data-act="label-tirar"');
    expect(h).not.toContain("<img");
    // O nome que já existe não oferece criar.
    expect(seletorDeLabels(tarefa, cat, aberto("labels", { busca: "CSV" }))).toMatch(/ta-sel-criar"[^>]*hidden/);
  });
  it("Prazo aberto: a data falada (escondida até digitar), os atalhos, o calendário com hoje e o prazo, e o Tirar prazo", () => {
    const h = seletorDePrazo(t({ prazoEm: "2026-12-06" }), HOJE, aberto("prazo"));
    expect(h).toContain('data-hoje="2026-12-07"');
    expect(h).toMatch(/class="ta-sel-op ta-sel-falada"[^>]*hidden/);
    expect(h).toContain(">Próxima segunda</span>");
    expect(h).toContain('class="ta-cal-dia ta-cal-hoje"');
    expect(h).toContain('class="ta-cal-dia ta-cal-escolhido"');
    expect(h).toContain(">Dezembro 2026</p>");
    expect(h).toContain(">Tirar prazo</span>");
    expect(seletorDePrazo(t(), HOJE, aberto("prazo", { mes: "2027-01" }))).toContain(">Janeiro 2027</p>");
  });
});

describe("P5: a busca no DOM (sem redesenhar)", () => {
  const montar = (html: string): HTMLInputElement => {
    document.body.innerHTML = html;
    return document.querySelector<HTMLInputElement>("#ta-sel-busca")!;
  };
  it("filtra, esconde o grupo vazio, destaca o primeiro que bate (sem busca, o atual) e anda com as setas (dá a volta)", () => {
    const busca = montar(seletorDeStatus(t(), COLS, aberto("status")));
    expect(filtrarSeletor(busca)).toBe("ta-sel-op-status-fazendo");
    busca.value = "rev";
    expect(filtrarSeletor(busca)).toBe("ta-sel-op-status-revisao");
    expect(document.querySelector<HTMLElement>('[aria-label="Não iniciado"]')!.hidden).toBe(true);
    expect(busca.getAttribute("aria-activedescendant")).toBe("ta-sel-op-status-revisao");
    busca.value = "";
    filtrarSeletor(busca);
    expect(andarNoSeletor(busca, 1)).toBe("ta-sel-op-status-revisao");
    expect(andarNoSeletor(busca, -1)).toBe("ta-sel-op-status-fazendo");
    busca.value = "zzz";
    expect(filtrarSeletor(busca)).toBeNull();
    expect(document.querySelector<HTMLElement>(".ta-sel-nada")!.hidden).toBe(false);
    expect(document.querySelector(".ta-sel-nada")!.textContent).toBe("Nada com “zzz”");
  });
  it("Labels: o nome novo mostra o criar, com a cor do nome até a pessoa escolher; ← → trocam a cor", () => {
    const cat = [{ id: "l1", nome: "csv", cor: "azul" as const }];
    const busca = montar(seletorDeLabels(t(), cat, aberto("labels")));
    const criar = document.querySelector<HTMLElement>(".ta-sel-criar")!;
    busca.value = "expo";
    expect(filtrarSeletor(busca)).toBe("ta-sel-op-labels-criar");
    expect(criar.hidden).toBe(false);
    expect(criar.dataset["nome"]).toBe("expo");
    expect(criar.dataset["cor"]).toBe(corPadraoDaLabel("expo"));
    const antes = criar.dataset["cor"];
    expect(trocarCor(busca, 1)).not.toBe(antes);
    expect(criar.dataset["escolhida"]).toBe("1");
    expect(document.querySelectorAll('.ta-sel-cor[aria-checked="true"]')).toHaveLength(1);
    busca.value = "csv";
    filtrarSeletor(busca);
    expect(criar.hidden).toBe(true);
  });
  it("Prazo: o texto vira a data ao vivo no primeiro item; o que não entende diz como escrever", () => {
    const busca = montar(seletorDePrazo(t(), HOJE, aberto("prazo")));
    busca.value = "sexta";
    expect(filtrarSeletor(busca)).toBe("ta-sel-op-prazo-falada");
    const f = document.querySelector<HTMLElement>(".ta-sel-falada")!;
    expect(f.dataset["valor"]).toBe("2026-12-11");
    expect(f.querySelector(".ta-sel-nome")!.textContent).toBe("Sexta, 11 dez");
    expect(f.querySelector(".ta-sel-dir")!.textContent).toBe("sexta, 11 de dezembro");
    busca.value = "qualquer coisa";
    expect(filtrarSeletor(busca)).toBeNull();
    expect(document.querySelector(".ta-sel-nada")!.textContent).toBe("Não entendi “qualquer coisa”. Tente 15/12 ou sexta.");
  });
  it("com prazo, o texto que não vira data não deixa o destaque no 'Tirar prazo' (o Enter não apaga o prazo)", () => {
    const busca = montar(seletorDePrazo(t({ prazoEm: "2026-12-15" }), HOJE, aberto("prazo")));
    busca.value = "xyz";
    expect(filtrarSeletor(busca)).toBeNull();
    expect(document.querySelector(".ta-sel-tirar.ta-sel-destaque")).toBeNull();
  });
});

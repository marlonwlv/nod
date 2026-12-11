import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { baseDoRelatorio, bytesBase64, ORIGEM_RUNNER, origemDaBase, bytesUtf8, CODEC_TETO_KBPS, comparar, decisaoDoCodec, montarRelatorio, percentil, relatorioMarkdown, resumirCenario, resumirStream, type Base, type ChamadaMedida, type RodadaMedida } from "../../../scripts/navegador-benchmark/medidas.ts";
import { refDe, type Resposta } from "../../helpers/navegador-benchmark/cenarios.ts";

/** XUM-75: as contas do benchmark contínuo do navegador remoto (sem Chrome: quem mede é o teste do job noturno). */

const ch = (o: Partial<ChamadaMedida> = {}): ChamadaMedida => ({ ferramenta: "navegador_ler", ms: 100, bytesTexto: 1000, bytesImagem: 0, erro: false, aprovacao: false, ...o });
const rodada = (o: Partial<RodadaMedida> = {}): RodadaMedida => ({ cenario: "leitura", ok: true, chamadas: [ch(), ch({ ferramenta: "navegador_abrir", ms: 300, bytesTexto: 200 })], msTotal: 1000, ...o });
const relatorio = (rodadas: RodadaMedida[]) => montarRelatorio({ rodadas, stream: null, commit: "abc", chrome: "Chrome 1", plataforma: "linux-x64", repeticoes: rodadas.length, agora: new Date("2026-12-10T00:00:00Z") });

describe("percentil e bytes", () => {
  it("posto mais próximo, sem interpolar: o valor é sempre uma medida de verdade", () => {
    const v = [5, 1, 4, 2, 3];
    expect(percentil(v, 50)).toBe(3);
    expect(percentil(v, 95)).toBe(5);
    expect(percentil(v, 0)).toBe(1);
    expect(percentil([7], 95)).toBe(7);
    expect(percentil([], 50)).toBe(0);
    expect(percentil(Array.from({ length: 20 }, (_v, i) => i + 1), 95)).toBe(19);
    expect(() => percentil(v, 101)).toThrow(RangeError);
  });

  it("bytes do texto em UTF-8 (acento conta 2) e da imagem decodificada do base64 sem decodificar", () => {
    expect(bytesUtf8("preço")).toBe(6);
    expect(bytesBase64(Buffer.from("abc").toString("base64"))).toBe(3);
    expect(bytesBase64(Buffer.from("abcd").toString("base64"))).toBe(4);
    expect(bytesBase64(Buffer.from("abcde").toString("base64"))).toBe(5);
    expect(bytesBase64("")).toBe(0);
  });
});

describe("resumo do cenário", () => {
  it("acerto, mediana de chamadas e bytes, p50/p95, erros, aprovações e a parte do portão + ponte", () => {
    const r = resumirCenario([
      rodada({ msTotal: 1000, msMotor: 200 }),
      rodada({ msTotal: 3000, msMotor: 200, chamadas: [ch({ erro: true }), ch({ aprovacao: true, bytesImagem: 500 }), ch()] }),
      rodada({ ok: false, motivo: "o preço não apareceu", msTotal: 2000, msMotor: 200 }),
    ]);
    expect(r).toMatchObject({ cenario: "leitura", repeticoes: 3, acertos: 2, acerto: 0.667, chamadas: 2, msP50: 2000, msP95: 3000, erros: 1, aprovacoes: 1, falhas: ["o preço não apareceu"], recuperacaoP50: null });
    expect(r.bytes).toBe(1200);
    expect(r.sobrecarga).toBe(0.5);
  });

  it("recuperação: p50/p95 e mediana de chamadas até voltar, só dos cenários de falha", () => {
    const r = resumirCenario([rodada({ cenario: "queda_chrome", recuperacaoMs: 4000, chamadasAteRecuperar: 3 }), rodada({ cenario: "queda_chrome", recuperacaoMs: 9000, chamadasAteRecuperar: 1 })]);
    expect(r).toMatchObject({ recuperacaoP50: 4000, recuperacaoP95: 9000, chamadasAteRecuperar: 1 });
  });

  it("recusa rodadas vazias ou misturadas", () => {
    expect(() => resumirCenario([])).toThrow();
    expect(() => resumirCenario([rodada(), rodada({ cenario: "outro" })])).toThrow(/diferentes/);
  });

  it("o relatório agrupa por cenário e por ferramenta", () => {
    const rel = relatorio([rodada(), rodada({ cenario: "formulario" }), rodada()]);
    expect(rel.cenarios.map((c) => [c.cenario, c.repeticoes])).toEqual([["leitura", 2], ["formulario", 1]]);
    expect(rel.ferramentas.map((f) => [f.ferramenta, f.chamadas])).toEqual([["navegador_abrir", 3], ["navegador_ler", 3]]);
  });
});

describe("comparação com a base", () => {
  const base: Base = { versao: 1, origem: "teste", cenarios: { leitura: { acerto: 1, chamadas: 2, bytes: 1200, msP95: 1000, recuperacaoP95: null }, queda: { acerto: 1, chamadas: 3, bytes: 1200, msP95: 1000, recuperacaoP95: 4000 } } };
  const graves = (rodadas: RodadaMedida[], b: Base | null = base) => comparar(relatorio(rodadas), b).filter((a) => a.grave).map((a) => `${a.cenario}:${a.metrica}`);
  const queda = (o: Partial<RodadaMedida> = {}) => rodada({ cenario: "queda", chamadas: [ch(), ch({ ferramenta: "navegador_abrir", ms: 300, bytesTexto: 200 }), ch({ bytesTexto: 0 })], recuperacaoMs: 4000, ...o });

  it("igual à base: nada grave", () => {
    expect(graves([rodada(), queda()])).toEqual([]);
  });

  it("uma jornada errada reprova, mesmo sem base", () => {
    expect(graves([rodada({ ok: false, motivo: "x" }), queda()])).toEqual(["leitura:acerto"]);
    expect(graves([rodada({ ok: false, motivo: "x" })], null)).toEqual(["leitura:acerto"]);
  });

  it("uma chamada a mais reprova; uma a menos só avisa para atualizar a base", () => {
    expect(graves([rodada({ chamadas: [ch(), ch({ bytesTexto: 200 }), ch({ bytesTexto: 0 })] }), queda()])).toEqual(["leitura:chamadas"]);
    const menos = comparar(relatorio([rodada({ chamadas: [ch({ bytesTexto: 1200 })] }), queda()]), base);
    expect(menos.find((a) => a.metrica === "chamadas")).toMatchObject({ grave: false });
  });

  it("bytes acima de 15% reprovam; até 15% passam", () => {
    expect(graves([rodada({ chamadas: [ch({ bytesTexto: 1180 }), ch({ bytesTexto: 200 })] }), queda()])).toEqual([]);
    expect(graves([rodada({ chamadas: [ch({ bytesTexto: 1200 }), ch({ bytesTexto: 200 })] }), queda()])).toEqual(["leitura:bytes"]);
  });

  it("tempo: só o dobro da base mais 1,5 s reprova (o runner oscila)", () => {
    expect(graves([rodada({ msTotal: 3500 }), queda()])).toEqual([]);
    expect(graves([rodada({ msTotal: 3501 }), queda()])).toEqual(["leitura:msP95"]);
  });

  it("recuperação: lenta além da folga ou não medida reprova", () => {
    expect(graves([rodada(), queda({ recuperacaoMs: 13_000 })])).toEqual([]);
    expect(graves([rodada(), queda({ recuperacaoMs: 13_001 })])).toEqual(["queda:recuperacao"]);
    const semMedida = queda();
    delete semMedida.recuperacaoMs;
    expect(graves([rodada(), semMedida])).toEqual(["queda:recuperacao"]);
  });

  it("cenário que sumiu reprova; cenário novo só avisa", () => {
    expect(graves([rodada()])).toEqual(["queda:cenario"]);
    const novo = comparar(relatorio([rodada(), queda(), rodada({ cenario: "novo" })]), base);
    expect(novo.find((a) => a.cenario === "novo")).toMatchObject({ grave: false, metrica: "cenario" });
  });

  it("a base nova sai do relatório com o que se compara", () => {
    expect(baseDoRelatorio(relatorio([rodada(), queda()]), "runner X")).toEqual({ versao: 1, origem: "runner X", cenarios: { leitura: { acerto: 1, chamadas: 2, bytes: 1200, msP95: 1000, recuperacaoP95: null }, queda: { acerto: 1, chamadas: 3, bytes: 1200, msP95: 1000, recuperacaoP95: 4000 } } });
  });

  it("a base nova recusa rodada com jornada errada (a base guardaria chamadas e tempo de uma falha)", () => {
    expect(() => baseDoRelatorio(relatorio([rodada({ ok: false, motivo: "sem preço" }), queda()]), "runner X")).toThrow(/leitura/);
  });

  it("a base nova de uma rodada parcial (NOD_BENCH_CENARIOS) mantém os cenários que não rodaram", () => {
    const nova = baseDoRelatorio(relatorio([rodada({ chamadas: [ch({ bytesTexto: 1100 })] })]), "runner Y", base);
    expect(nova.origem).toBe("runner Y");
    expect(nova.cenarios.leitura).toMatchObject({ chamadas: 1, bytes: 1100 });
    expect(nova.cenarios.queda).toEqual(base.cenarios.queda);
  });

  it("stream esperado e não medido reprova (a vista ao vivo quebrou e o codec ficaria sem dado)", () => {
    const rel = relatorio([rodada(), queda()]);
    expect(comparar(rel, base, { streamEsperado: true }).filter((a) => a.grave).map((a) => `${a.cenario}:${a.metrica}`)).toEqual(["stream:stream"]);
    expect(comparar(rel, base, { streamEsperado: false }).filter((a) => a.grave)).toEqual([]);
    const comStream = { ...rel, stream: resumirStream({ segundos: 5, quadros: 100, bytes: 500_000, largura: 1280, altura: 720 }) };
    expect(comparar(comStream, base, { streamEsperado: true }).filter((a) => a.grave)).toEqual([]);
  });
});

describe("stream, codec e relatório", () => {
  it("kbit/s, quadros/s e kB por quadro; o codec só vale acima do teto", () => {
    const s = resumirStream({ segundos: 5.0118, quadros: 100, bytes: 500_000, largura: 1280, altura: 720 });
    expect(s).toMatchObject({ segundos: 5.01, kbps: 798, fps: 20, kbPorQuadro: 5 });
    expect(decisaoDoCodec(s)).toMatch(/não é necessário/);
    expect(decisaoDoCodec(resumirStream({ segundos: 1, quadros: 30, bytes: (CODEC_TETO_KBPS * 1000) / 8 + 1000, largura: 1, altura: 1 }))).toMatch(/Vale avaliar codec/);
    expect(decisaoDoCodec(null)).toMatch(/não medido/);
  });

  it("o Markdown traz a tabela, as regressões e a decisão do codec", () => {
    const rel = relatorio([rodada({ ok: false, motivo: "sem preço" })]);
    const md = relatorioMarkdown(rel, comparar(rel, null));
    expect(md).toContain("**1 regressão(ões)**");
    expect(md).toContain("| leitura | 0/1 | 2 |");
    expect(md).toContain("❌ **leitura** (acerto): 0/1 jornadas certas (sem preço)");
    expect(md).toContain("Stream não medido");
  });
});

describe("referência na árvore do agent-browser", () => {
  const resp = (arvore: string): Resposta => ({ corpo: { arvore }, texto: "", erro: false, aprovacao: false });
  const arvore = '- heading "Cadastro" [level=1, ref=e1]\n- textbox "Nome" [ref=e4]\n- combobox "Plano" [expanded=false, ref=e6]: Mensal\n  - option "Anual" [ref=e8]\n- checkbox "Aceito os termos" [checked=false, ref=e2]\n- button "Diz \\"oi\\"" [ref=e9]';

  it("acha pelo papel e pelo nome, com outros atributos no colchete e aspas escapadas", () => {
    expect(refDe(resp(arvore), "textbox", /^Nome/)).toBe("@e4");
    expect(refDe(resp(arvore), /combobox|listbox/, /^Plano/)).toBe("@e6");
    expect(refDe(resp(arvore), "checkbox", /termos/)).toBe("@e2");
    expect(refDe(resp(arvore), "option", /Anual/)).toBe("@e8");
    expect(refDe(resp(arvore), "button", /oi/)).toBe("@e9");
  });

  it("papel errado, nome ausente ou resposta sem árvore: null", () => {
    expect(refDe(resp(arvore), "button", /^Nome/)).toBeNull();
    expect(refDe(resp(arvore), "textbox", /Senha/)).toBeNull();
    expect(refDe({ corpo: { ok: true }, texto: "", erro: false, aprovacao: false }, "textbox", /Nome/)).toBeNull();
  });
});

describe("origem da base (a primeira noite reprovou 4 cenários por bytes medidos fora do runner)", () => {
  it("marca o runner do GitHub só sob GITHUB_ACTIONS; fora dele, a origem diz que não vale como base", () => {
    const rel = relatorio([rodada()]);
    expect(origemDaBase(rel, { GITHUB_ACTIONS: "true", RUNNER_OS: "Linux", GITHUB_RUN_ID: "123" })).toMatch(/^runner do GitHub \(Linux, run 123\), linux-x64, Chrome 1, commit abc, 2026-12-10, 1 repetições$/);
    expect(origemDaBase(rel, {})).toMatch(/^máquina local \(não vale como base\)/);
  });

  it("a base guardada em docs/navegador-benchmark/base.json foi medida no runner do GitHub", () => {
    const base = JSON.parse(readFileSync(join(import.meta.dirname, "../../../docs/navegador-benchmark/base.json"), "utf8")) as Base;
    expect(base.origem.startsWith(ORIGEM_RUNNER)).toBe(true);
    expect(Object.keys(base.cenarios).sort()).toEqual(["dialogo", "formulario", "leitura", "pagina_longa", "popup_oauth", "queda_chrome", "queda_ponte", "sessao_persistente", "spa_busca"]);
  });
});

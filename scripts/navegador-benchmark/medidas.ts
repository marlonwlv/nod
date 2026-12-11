/**
 * XUM-75 (épico P2 do benchmark XUM-51): as contas do benchmark contínuo do navegador remoto. Puro, sem Chrome nem
 * banco: quem mede é `tests/concurrency/navegador-benchmark-chrome.test.ts`; aqui ficam o formato da medida, os
 * percentis, a agregação das repetições, a comparação com a base guardada (`docs/navegador-benchmark/base.json`) e o
 * relatório em Markdown que vai para o resumo do job noturno.
 *
 * O que se mede por cenário, em cada repetição, é o que importa para o bot e não só a latência média (recomendação 4
 * do P2 do XUM-51): se a jornada terminou certa (o site confirma do lado do servidor), quantas chamadas de ferramenta o
 * bot precisou, quantos bytes voltaram para o modelo (texto e imagem), o tempo de cada chamada (p50/p95) e, nos
 * cenários de falha, quanto tempo e quantas chamadas levou para voltar a funcionar.
 */

/** Uma chamada de ferramenta do bot, como o modelo a viu. */
export type ChamadaMedida = {
  ferramenta: string;
  ms: number;
  /** Bytes UTF-8 do texto que voltou ao modelo (o `conteudo` do resultado). */
  bytesTexto: number;
  /** Bytes da imagem que voltou ao modelo (decodificada do base64), 0 sem imagem. */
  bytesImagem: number;
  /** A chamada voltou como erro (isError, negação ou falha) e não como resultado. */
  erro: boolean;
  /** A chamada parou num pedido à pessoa (aprovação, login, ajuda): o turno teria de esperar. */
  aprovacao: boolean;
};

/** Uma repetição de um cenário. */
export type RodadaMedida = {
  cenario: string;
  /** O site confirmou o resultado esperado (do lado do servidor, não pelo que o bot leu). */
  ok: boolean;
  /** Por que não deu certo (vazio quando ok). */
  motivo?: string;
  chamadas: ChamadaMedida[];
  /** Tempo de parede da jornada inteira. */
  msTotal: number;
  /** Só nos cenários de falha: do momento da falha até a primeira chamada que voltou a funcionar. */
  recuperacaoMs?: number;
  /** Só nos cenários de falha: chamadas feitas até voltar a funcionar (inclui a que funcionou). */
  chamadasAteRecuperar?: number;
  /** O tempo das operações no motor da máquina, por operação (o resto da chamada é portão + ponte). */
  msMotor?: number;
};

/** O stream da vista ao vivo numa página animada (decide se vale um codec de vídeo no produtor). */
export type StreamMedido = { segundos: number; quadros: number; bytes: number; largura: number; altura: number };

export type ResumoCenario = {
  cenario: string;
  repeticoes: number;
  acertos: number;
  /** acertos / repetições, de 0 a 1. */
  acerto: number;
  /** Mediana das chamadas por jornada (os "turnos" do bot). */
  chamadas: number;
  /** Mediana dos bytes que voltaram ao modelo por jornada (texto + imagem). */
  bytes: number;
  bytesTexto: number;
  bytesImagem: number;
  /** p50/p95 do tempo de parede da jornada. */
  msP50: number;
  msP95: number;
  /** p50/p95 do tempo de cada chamada, todas as chamadas de todas as repetições. */
  chamadaP50: number;
  chamadaP95: number;
  erros: number;
  aprovacoes: number;
  /** Fração do tempo das chamadas que não é o motor (portão + ponte servidor→máquina), mediana; null sem medida. */
  sobrecarga: number | null;
  recuperacaoP50: number | null;
  recuperacaoP95: number | null;
  chamadasAteRecuperar: number | null;
  falhas: string[];
};

export type ResumoFerramenta = { ferramenta: string; chamadas: number; p50: number; p95: number; bytesP50: number };

export type Relatorio = {
  versao: 1;
  geradoEm: string;
  commit: string | null;
  ambiente: { chrome: string | null; plataforma: string; repeticoes: number };
  cenarios: ResumoCenario[];
  ferramentas: ResumoFerramenta[];
  stream: (StreamMedido & { kbps: number; fps: number; kbPorQuadro: number }) | null;
};

/** A base guardada: só o que se compara, por cenário. */
export type Base = {
  versao: 1;
  /** De onde saiu (o runner do GitHub, a data e o commit), para quem a lê saber o que ela representa. */
  origem: string;
  cenarios: Record<string, { acerto: number; chamadas: number; bytes: number; msP95: number; recuperacaoP95: number | null }>;
};

/**
 * As folgas da comparação. Acerto e chamadas são determinísticos (o site e o roteiro do bot são fixos): qualquer queda
 * de acerto e qualquer chamada a mais é regressão. Bytes variam pouco (a imagem JPEG muda alguns bytes entre Chromes),
 * então 15%. Tempo no runner hospedado oscila muito: só o dobro mais uma folga absoluta conta como regressão.
 */
export const FOLGAS = {
  bytesFator: 1.15,
  msFator: 2,
  msAbsoluto: 1_500,
  recuperacaoFator: 2,
  recuperacaoAbsoluto: 5_000,
} as const;

/**
 * Codec de vídeo no produtor (XUM-75, "avaliar apenas se necessário"): o stream de JPEG só passa a precisar dele quando
 * a vista ao vivo numa página animada passa deste teto. 2 Mbit/s é o que um celular em 4G fraco sustenta sem a vista
 * travar (o mesmo piso de rede do XUM-71, que mediu a vista a ~1,5 Mbit/s).
 */
export const CODEC_TETO_KBPS = 2_000;

/** Percentil pelo método do posto mais próximo (sem interpolar: o valor sempre é uma medida de verdade). */
export function percentil(valores: readonly number[], p: number): number {
  if (!valores.length) return 0;
  if (p < 0 || p > 100 || Number.isNaN(p)) throw new RangeError(`percentil fora de 0..100: ${p}`);
  const ord = [...valores].sort((a, b) => a - b);
  const posto = Math.max(1, Math.ceil((p / 100) * ord.length));
  return ord[posto - 1]!;
}

export const mediana = (v: readonly number[]): number => percentil(v, 50);

/** Bytes UTF-8 de um texto (o que o modelo recebe). */
export const bytesUtf8 = (s: string): number => Buffer.byteLength(s, "utf8");

/** Bytes de um base64 decodificado, sem decodificar. */
export function bytesBase64(b64: string): number {
  const s = b64.replace(/\s+/g, "");
  if (!s) return 0;
  const pad = s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0;
  return Math.floor((s.length * 3) / 4) - pad;
}

const arred = (n: number, casas = 0): number => {
  const f = 10 ** casas;
  return Math.round(n * f) / f;
};

export function resumirCenario(rodadas: readonly RodadaMedida[]): ResumoCenario {
  if (!rodadas.length) throw new Error("resumirCenario sem rodadas");
  const cenario = rodadas[0]!.cenario;
  if (rodadas.some((r) => r.cenario !== cenario)) throw new Error(`rodadas de cenários diferentes em ${cenario}`);
  const acertos = rodadas.filter((r) => r.ok).length;
  const todas = rodadas.flatMap((r) => r.chamadas);
  const texto = rodadas.map((r) => r.chamadas.reduce((s, c) => s + c.bytesTexto, 0));
  const imagem = rodadas.map((r) => r.chamadas.reduce((s, c) => s + c.bytesImagem, 0));
  const recuperacoes = rodadas.flatMap((r) => (r.recuperacaoMs === undefined ? [] : [r.recuperacaoMs]));
  const ateRecuperar = rodadas.flatMap((r) => (r.chamadasAteRecuperar === undefined ? [] : [r.chamadasAteRecuperar]));
  const sobrecargas = rodadas.flatMap((r) => {
    const msChamadas = r.chamadas.reduce((s, c) => s + c.ms, 0);
    return r.msMotor === undefined || msChamadas <= 0 ? [] : [Math.max(0, 1 - r.msMotor / msChamadas)];
  });
  return {
    cenario,
    repeticoes: rodadas.length,
    acertos,
    acerto: arred(acertos / rodadas.length, 3),
    chamadas: mediana(rodadas.map((r) => r.chamadas.length)),
    bytes: mediana(rodadas.map((_r, i) => texto[i]! + imagem[i]!)),
    bytesTexto: mediana(texto),
    bytesImagem: mediana(imagem),
    msP50: arred(percentil(rodadas.map((r) => r.msTotal), 50)),
    msP95: arred(percentil(rodadas.map((r) => r.msTotal), 95)),
    chamadaP50: arred(percentil(todas.map((c) => c.ms), 50)),
    chamadaP95: arred(percentil(todas.map((c) => c.ms), 95)),
    erros: todas.filter((c) => c.erro).length,
    aprovacoes: todas.filter((c) => c.aprovacao).length,
    sobrecarga: sobrecargas.length ? arred(mediana(sobrecargas), 3) : null,
    recuperacaoP50: recuperacoes.length ? arred(percentil(recuperacoes, 50)) : null,
    recuperacaoP95: recuperacoes.length ? arred(percentil(recuperacoes, 95)) : null,
    chamadasAteRecuperar: ateRecuperar.length ? mediana(ateRecuperar) : null,
    falhas: [...new Set(rodadas.flatMap((r) => (r.ok ? [] : [r.motivo ?? "sem motivo"])))],
  };
}

export function resumirFerramentas(rodadas: readonly RodadaMedida[]): ResumoFerramenta[] {
  const por = new Map<string, ChamadaMedida[]>();
  for (const c of rodadas.flatMap((r) => r.chamadas)) por.set(c.ferramenta, [...(por.get(c.ferramenta) ?? []), c]);
  return [...por.entries()]
    .map(([ferramenta, cs]) => ({ ferramenta, chamadas: cs.length, p50: arred(percentil(cs.map((c) => c.ms), 50)), p95: arred(percentil(cs.map((c) => c.ms), 95)), bytesP50: mediana(cs.map((c) => c.bytesTexto + c.bytesImagem)) }))
    .sort((a, b) => a.ferramenta.localeCompare(b.ferramenta));
}

export function resumirStream(s: StreamMedido): NonNullable<Relatorio["stream"]> {
  const seg = s.segundos > 0 ? s.segundos : 1;
  return { ...s, segundos: arred(s.segundos, 2), kbps: arred((s.bytes * 8) / 1000 / seg), fps: arred(s.quadros / seg, 1), kbPorQuadro: s.quadros ? arred(s.bytes / 1000 / s.quadros, 1) : 0 };
}

export function montarRelatorio(p: { rodadas: readonly RodadaMedida[]; stream: StreamMedido | null; commit: string | null; chrome: string | null; plataforma: string; repeticoes: number; agora?: Date }): Relatorio {
  const nomes = [...new Set(p.rodadas.map((r) => r.cenario))];
  return {
    versao: 1,
    geradoEm: (p.agora ?? new Date()).toISOString(),
    commit: p.commit,
    ambiente: { chrome: p.chrome, plataforma: p.plataforma, repeticoes: p.repeticoes },
    cenarios: nomes.map((n) => resumirCenario(p.rodadas.filter((r) => r.cenario === n))),
    ferramentas: resumirFerramentas(p.rodadas),
    stream: p.stream ? resumirStream(p.stream) : null,
  };
}

/**
 * De onde a base saiu. Definido em 2026-12-11 (primeira rodada noturna, run 48731101948): o texto que volta ao modelo é
 * idêntico entre a máquina de engenharia e o runner do GitHub, mas o JPEG da leitura sai 11–20% maior no runner com o
 * mesmo Chrome (outra renderização de fontes), e a base medida fora dele reprovou 4 cenários por bytes sem regressão
 * nenhuma. A base só vale medida no runner: `origemDaBase` marca o lugar e o teste de unidade confere `base.json`.
 */
export const ORIGEM_RUNNER = "runner do GitHub";

export function origemDaBase(r: Relatorio, env: Readonly<Record<string, string | undefined>>): string {
  const lugar = env.GITHUB_ACTIONS === "true" ? `${ORIGEM_RUNNER} (${env.RUNNER_OS ?? "?"}${env.GITHUB_RUN_ID ? `, run ${env.GITHUB_RUN_ID}` : ""})` : "máquina local (não vale como base)";
  return `${lugar}, ${r.ambiente.plataforma}, ${r.ambiente.chrome ?? "Chrome ?"}, commit ${r.commit ?? "?"}, ${r.geradoEm.slice(0, 10)}, ${r.ambiente.repeticoes} repetições`;
}

/**
 * A base nova a partir de um relatório (para `NOD_BENCH_ATUALIZAR_BASE=1`). Recusa a rodada com jornada errada: a base
 * guardaria as chamadas, os bytes e o tempo de uma falha, e a próxima regressão passaria por baixo dela. Com a base de
 * antes, a rodada parcial (`NOD_BENCH_CENARIOS`) só troca os cenários que rodou e mantém os outros.
 */
export function baseDoRelatorio(r: Relatorio, origem: string, anterior: Base | null = null): Base {
  const errados = r.cenarios.filter((c) => c.acerto < 1).map((c) => `${c.cenario} (${c.acertos}/${c.repeticoes})`);
  if (errados.length) throw new Error(`a base não grava rodada com jornada errada: ${errados.join(", ")}`);
  return {
    versao: 1,
    origem,
    cenarios: {
      ...(anterior?.cenarios ?? {}),
      ...Object.fromEntries(r.cenarios.map((c) => [c.cenario, { acerto: c.acerto, chamadas: c.chamadas, bytes: c.bytes, msP95: c.msP95, recuperacaoP95: c.recuperacaoP95 }])),
    },
  };
}

export type Achado = { cenario: string; metrica: string; base: number | null; agora: number | null; grave: boolean; frase: string };

/**
 * Compara o relatório com a base. `grave` reprova o job (acerto, chamadas, bytes, tempo e recuperação além da folga,
 * cenário que sumiu e, com `streamEsperado`, o stream que não foi medido: a vista ao vivo não abriu ou não mandou
 * quadro, e o relatório ficaria sem o dado do codec); o resto é aviso (cenário novo sem base, menos chamadas que a base).
 */
export function comparar(r: Relatorio, base: Base | null, o: { streamEsperado?: boolean } = {}): Achado[] {
  const achados: Achado[] = [];
  if (o.streamEsperado && !r.stream) achados.push({ cenario: "stream", metrica: "stream", base: null, agora: null, grave: true, frase: "o stream da vista ao vivo não foi medido (a vista não abriu ou não mandou quadro)" });
  const atuais = new Map(r.cenarios.map((c) => [c.cenario, c]));
  for (const c of r.cenarios) {
    if (c.acerto < 1) achados.push({ cenario: c.cenario, metrica: "acerto", base: base?.cenarios[c.cenario]?.acerto ?? null, agora: c.acerto, grave: true, frase: `${c.acertos}/${c.repeticoes} jornadas certas (${c.falhas.join("; ") || "sem motivo"})` });
  }
  if (!base) return achados;
  for (const [nome, b] of Object.entries(base.cenarios)) {
    const c = atuais.get(nome);
    if (!c) { achados.push({ cenario: nome, metrica: "cenario", base: null, agora: null, grave: true, frase: "o cenário sumiu do benchmark" }); continue; }
    if (c.chamadas > b.chamadas) achados.push({ cenario: nome, metrica: "chamadas", base: b.chamadas, agora: c.chamadas, grave: true, frase: `o bot precisou de ${c.chamadas} chamadas (base ${b.chamadas})` });
    if (c.chamadas < b.chamadas) achados.push({ cenario: nome, metrica: "chamadas", base: b.chamadas, agora: c.chamadas, grave: false, frase: `menos chamadas que a base (${c.chamadas} < ${b.chamadas}): atualize a base` });
    if (c.bytes > b.bytes * FOLGAS.bytesFator) achados.push({ cenario: nome, metrica: "bytes", base: b.bytes, agora: c.bytes, grave: true, frase: `${c.bytes} bytes ao modelo, acima de ${Math.round(b.bytes * FOLGAS.bytesFator)} (base ${b.bytes} + 15%)` });
    const tetoMs = b.msP95 * FOLGAS.msFator + FOLGAS.msAbsoluto;
    if (c.msP95 > tetoMs) achados.push({ cenario: nome, metrica: "msP95", base: b.msP95, agora: c.msP95, grave: true, frase: `p95 de ${c.msP95} ms, acima de ${Math.round(tetoMs)} ms (2× a base + 1,5 s)` });
    if (b.recuperacaoP95 !== null) {
      const tetoRec = b.recuperacaoP95 * FOLGAS.recuperacaoFator + FOLGAS.recuperacaoAbsoluto;
      if (c.recuperacaoP95 === null) achados.push({ cenario: nome, metrica: "recuperacao", base: b.recuperacaoP95, agora: null, grave: true, frase: "não mediu a recuperação" });
      else if (c.recuperacaoP95 > tetoRec) achados.push({ cenario: nome, metrica: "recuperacao", base: b.recuperacaoP95, agora: c.recuperacaoP95, grave: true, frase: `recuperação p95 de ${c.recuperacaoP95} ms, acima de ${Math.round(tetoRec)} ms` });
    }
  }
  for (const c of r.cenarios) if (!base.cenarios[c.cenario]) achados.push({ cenario: c.cenario, metrica: "cenario", base: null, agora: null, grave: false, frase: "cenário novo, sem base: atualize a base" });
  return achados;
}

/** A recomendação do codec, com o número que a sustenta. */
export function decisaoDoCodec(s: Relatorio["stream"]): string {
  if (!s) return "Stream não medido nesta rodada: sem dado para decidir o codec.";
  return s.kbps > CODEC_TETO_KBPS
    ? `Vale avaliar codec de vídeo no produtor: a vista animada usa ${s.kbps} kbit/s, acima do teto de ${CODEC_TETO_KBPS} kbit/s.`
    : `Codec de vídeo no produtor não é necessário: a vista animada usa ${s.kbps} kbit/s (${s.fps} quadros/s, ${s.kbPorQuadro} kB por quadro), abaixo do teto de ${CODEC_TETO_KBPS} kbit/s.`;
}

const ms = (n: number | null) => (n === null ? "—" : `${n.toLocaleString("pt-BR")} ms`);
const pct = (n: number | null) => (n === null ? "—" : `${Math.round(n * 100)}%`);

/** O relatório em Markdown (o resumo do job e o `resumo.md` do artefato). */
export function relatorioMarkdown(r: Relatorio, achados: readonly Achado[]): string {
  const graves = achados.filter((a) => a.grave);
  const linhas = [
    `# Benchmark do navegador remoto`,
    "",
    `${graves.length ? `**${graves.length} regressão(ões)** contra a base.` : "Sem regressão contra a base."} ${r.ambiente.repeticoes} repetições por cenário, perfil limpo a cada repetição. Commit ${r.commit ?? "—"}, ${r.ambiente.plataforma}, Chrome ${r.ambiente.chrome ?? "—"}.`,
    "",
    "| Cenário | Acerto | Chamadas | Bytes ao modelo (texto + imagem) | Jornada p50 / p95 | Chamada p50 / p95 | Portão + ponte | Recuperação p50 / p95 | Aprovações |",
    "|---|---|---|---|---|---|---|---|---|",
    ...r.cenarios.map((c) => `| ${c.cenario} | ${c.acertos}/${c.repeticoes} | ${c.chamadas} | ${c.bytes.toLocaleString("pt-BR")} (${c.bytesTexto.toLocaleString("pt-BR")} + ${c.bytesImagem.toLocaleString("pt-BR")}) | ${ms(c.msP50)} / ${ms(c.msP95)} | ${ms(c.chamadaP50)} / ${ms(c.chamadaP95)} | ${pct(c.sobrecarga)} | ${ms(c.recuperacaoP50)} / ${ms(c.recuperacaoP95)} | ${c.aprovacoes} |`),
    "",
    "## Por ferramenta",
    "",
    "| Ferramenta | Chamadas | p50 | p95 | Bytes p50 |",
    "|---|---|---|---|---|",
    ...r.ferramentas.map((f) => `| ${f.ferramenta} | ${f.chamadas} | ${ms(f.p50)} | ${ms(f.p95)} | ${f.bytesP50.toLocaleString("pt-BR")} |`),
    "",
    "## Stream e codec",
    "",
    r.stream ? `${r.stream.quadros} quadros em ${r.stream.segundos} s (${r.stream.largura}×${r.stream.altura}): ${r.stream.kbps} kbit/s, ${r.stream.fps} quadros/s, ${r.stream.kbPorQuadro} kB por quadro.` : "Stream não medido.",
    "",
    decisaoDoCodec(r.stream),
  ];
  if (achados.length) linhas.push("", "## Contra a base", "", ...achados.map((a) => `- ${a.grave ? "❌" : "ℹ️"} **${a.cenario}** (${a.metrica}): ${a.frase}`));
  return `${linhas.join("\n")}\n`;
}

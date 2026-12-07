/**
 * P5 do Paper (07/12): o prazo que a pessoa digita ("sexta", "15/12", "amanhã", "em 3 dias") e o prazo como gente fala
 * ("Hoje", "Amanhã", "Sexta, 11 dez", "Ontem, 6 dez", "12 jan"). Puro: as datas são AAAA-MM-DD (o prazo é uma data, sem
 * fuso); `hoje` já vem no fuso de quem lê (filtros-de-campo.ts › diaNoFuso).
 */

const DIA_MS = 86_400_000;
const MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"] as const;
const MESES_LONGOS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"] as const;
const DIAS_LONGOS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"] as const;
const DIAS_CURTOS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"] as const;

const utc = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
/** A data `n` dias depois (ou antes, negativo). */
export const somarDias = (d: string, n: number): string => iso(utc(d) + n * DIA_MS);
/** 0 = domingo. */
export const diaDaSemana = (d: string): number => new Date(utc(d)).getUTCDay();
const ehData = (ano: number, mes: number, dia: number): boolean => {
  const t = new Date(Date.UTC(ano, mes - 1, dia));
  return t.getUTCFullYear() === ano && t.getUTCMonth() === mes - 1 && t.getUTCDate() === dia;
};
const montar = (ano: number, mes: number, dia: number): string => `${String(ano).padStart(4, "0")}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
const semAcento = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim().replace(/\s+/g, " ");

/** O próximo dia da semana `alvo` depois de hoje (nunca hoje: "sexta" numa sexta é a da semana que vem). */
function proximo(hoje: string, alvo: number): string {
  const falta = (alvo - diaDaSemana(hoje) + 7) % 7 || 7;
  return somarDias(hoje, falta);
}

const NOMES_DOS_DIAS: readonly (readonly string[])[] = DIAS_LONGOS.map((l, i) => [semAcento(l), semAcento(DIAS_CURTOS[i]!), `${semAcento(l)}-feira`, `${semAcento(l)} feira`]);

/**
 * O texto que a pessoa digitou, como data (null = não deu para entender). Aceita: hoje, amanhã, depois de amanhã, o dia
 * da semana ("sexta", "sex", "sexta-feira", "próxima segunda"), "semana que vem", "fim do mês", "dia 15", "15/12",
 * "15/12/27", "15 de dezembro", "em 3 dias", "daqui a 2 semanas", "em 1 mês" e AAAA-MM-DD. A data sem ano que já passou
 * é a do ano que vem.
 */
export function dataFalada(texto: string, hoje: string): string | null {
  const t = semAcento(texto).replace(/[.,]$/, "");
  if (!t) return null;
  if (t === "hoje") return hoje;
  if (t === "amanha") return somarDias(hoje, 1);
  if (t === "depois de amanha") return somarDias(hoje, 2);
  if (t === "semana que vem" || t === "proxima semana") return somarDias(hoje, 7);
  const [ano0, mes0] = hoje.split("-").map(Number) as [number, number];
  if (t === "fim do mes") return montar(ano0, mes0, new Date(Date.UTC(ano0, mes0, 0)).getUTCDate());
  const semProxima = t.replace(/^(a |na |no )?(proxima|proximo|prox)\s+/, "");
  const dia = NOMES_DOS_DIAS.findIndex((ns) => ns.includes(semProxima));
  if (dia >= 0) return proximo(hoje, dia);
  // "em 3 dias", "daqui a 2 semanas", "3 dias", "em 1 mês".
  const em = /^(?:em |daqui a |daqui )?(\d{1,3}) (dia|dias|semana|semanas|mes|meses)$/.exec(t);
  if (em) {
    const n = Number(em[1]);
    if (em[2]!.startsWith("dia")) return somarDias(hoje, n);
    if (em[2]!.startsWith("semana")) return somarDias(hoje, 7 * n);
    const d = new Date(utc(hoje));
    const alvo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
    const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
    return montar(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, Math.min(d.getUTCDate(), ultimo));
  }
  const isoDigitado = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (isoDigitado) { const [a, m, d] = isoDigitado.slice(1).map(Number) as [number, number, number]; return ehData(a, m, d) ? montar(a, m, d) : null; }
  // "dia 15": este mês, ou o que vem se já passou.
  const soDia = /^dia (\d{1,2})$/.exec(t);
  if (soDia) {
    const d = Number(soDia[1]);
    for (let k = 0; k < 3; k++) {
      const alvo = new Date(Date.UTC(ano0, mes0 - 1 + k, 1));
      const a = alvo.getUTCFullYear(), m = alvo.getUTCMonth() + 1;
      if (ehData(a, m, d) && montar(a, m, d) >= hoje) return montar(a, m, d);
    }
    return null;
  }
  // "15/12", "15/12/27", "15-12-2027", "15 de dezembro", "15 dez".
  let d: number | null = null, m: number | null = null, a: number | null = null;
  const barra = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?$/.exec(t);
  if (barra) { d = Number(barra[1]); m = Number(barra[2]); a = barra[3] ? Number(barra[3].length === 2 ? `20${barra[3]}` : barra[3]) : null; }
  const porNome = /^(\d{1,2}) (?:de )?([a-z]+)(?: (?:de )?(\d{4}))?$/.exec(t);
  if (porNome) {
    const i = MESES_LONGOS.findIndex((n, k) => semAcento(n) === porNome[2] || MESES_CURTOS[k] === porNome[2]);
    if (i >= 0) { d = Number(porNome[1]); m = i + 1; a = porNome[3] ? Number(porNome[3]) : null; }
  }
  if (d === null || m === null) return null;
  if (a !== null) return ehData(a, m, d) ? montar(a, m, d) : null;
  if (!ehData(ano0, m, d) && !ehData(ano0 + 1, m, d)) return null;
  const desteAno = ehData(ano0, m, d) ? montar(ano0, m, d) : null;
  return desteAno && desteAno >= hoje ? desteAno : ehData(ano0 + 1, m, d) ? montar(ano0 + 1, m, d) : null;
}

/** "11 dez" (e o ano quando não é o de hoje: "12 jan 2028"). */
export function dataCurta(d: string, hoje: string): string {
  const [a, m, dia] = d.split("-").map(Number) as [number, number, number];
  return `${dia} ${MESES_CURTOS[m - 1]}${String(a) === hoje.slice(0, 4) ? "" : ` ${a}`}`;
}

/** "segunda, 7 de dezembro" (o nome do dia no leitor de tela e no title). */
export function dataLonga(d: string): string {
  const [, m, dia] = d.split("-").map(Number) as [number, number, number];
  return `${DIAS_LONGOS[diaDaSemana(d)]}, ${dia} de ${MESES_LONGOS[m - 1]}`;
}

const maiuscula = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * O prazo como gente fala, e o tom: "Hoje" (âmbar), "Amanhã", "Sexta, 11 dez" (nesta semana), "Ontem, 6 dez" e
 * "Seg, 30 nov" (vencido, vermelho), "12 jan".
 */
export function prazoFalado(prazo: string, hoje: string): { texto: string; tom: "vencida" | "hoje" | "normal" } {
  const falta = Math.round((utc(prazo) - utc(hoje)) / DIA_MS);
  const curta = dataCurta(prazo, hoje);
  if (falta === 0) return { texto: "Hoje", tom: "hoje" };
  if (falta === 1) return { texto: "Amanhã", tom: "normal" };
  if (falta === -1) return { texto: `Ontem, ${curta}`, tom: "vencida" };
  if (falta < 0) return { texto: falta >= -6 ? `${maiuscula(DIAS_CURTOS[diaDaSemana(prazo)]!)}, ${curta}` : curta, tom: "vencida" };
  if (falta <= 6) return { texto: `${maiuscula(DIAS_LONGOS[diaDaSemana(prazo)]!)}, ${curta}`, tom: "normal" };
  return { texto: curta, tom: "normal" };
}

/** Os atalhos do seletor de prazo (P5): Hoje, Amanhã, a sexta que vem (ou o sábado, numa sexta) e a próxima segunda. */
export function atalhosDoPrazo(hoje: string): { nome: string; data: string; dica: string }[] {
  const dica = (d: string): string => `${DIAS_CURTOS[diaDaSemana(d)]}, ${dataCurta(d, hoje)}`;
  const amanha = somarDias(hoje, 1);
  const sexta = proximo(hoje, 5);
  const segunda = proximo(hoje, 1);
  const lista = [
    { nome: "Hoje", data: hoje, dica: dica(hoje) },
    { nome: "Amanhã", data: amanha, dica: dica(amanha) },
    { nome: "Sexta", data: sexta, dica: dataCurta(sexta, hoje) },
    { nome: "Próxima segunda", data: segunda, dica: dataCurta(segunda, hoje) },
  ];
  // Sem repetir a mesma data (na quinta, "Amanhã" já é a sexta).
  return lista.filter((x, i) => lista.findIndex((y) => y.data === x.data) === i);
}

/** O mês AAAA-MM somado de `n` meses. */
export function somarMes(mes: string, n: number): string {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  const t = new Date(Date.UTC(a, m - 1 + n, 1));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** "Dezembro 2026". */
export function nomeDoMes(mes: string): string {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  return `${maiuscula(MESES_LONGOS[m - 1]!)} ${a}`;
}

/** As semanas do calendário do mês (domingo primeiro), com os dias dos meses vizinhos para completar. */
export function semanasDoMes(mes: string): { data: string; doMes: boolean }[][] {
  const primeiro = `${mes}-01`;
  const inicio = somarDias(primeiro, -diaDaSemana(primeiro));
  const semanas: { data: string; doMes: boolean }[][] = [];
  for (let s = 0; s < 6; s++) {
    const semana = Array.from({ length: 7 }, (_, i) => { const data = somarDias(inicio, s * 7 + i); return { data, doMes: data.startsWith(mes) }; });
    if (s > 0 && !semana.some((d) => d.doMes)) break;
    semanas.push(semana);
  }
  return semanas;
}

/** As letras do cabeçalho do calendário (D S T Q Q S S) e o nome de cada uma para o leitor de tela. */
export const LETRAS_DA_SEMANA: readonly { letra: string; nome: string }[] = DIAS_LONGOS.map((n) => ({ letra: n.charAt(0).toUpperCase(), nome: n }));

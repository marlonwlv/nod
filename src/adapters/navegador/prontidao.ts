import { randomBytes } from "node:crypto";
import type { LugarNavegador } from "../../contracts/navegador-do-bot.ts";
import { log } from "../../obs/log.ts";
import { ehFalhaNavegador, FalhaNavegador, type MotorNavegador, type SessaoNavegador } from "./motor-agent-browser.ts";

/**
 * XUM-68 (benchmark XUM-51, T3 #38222): o navegador só está pronto depois de provar, de verdade, as quatro coisas que todo
 * bot usa — o Chrome sobe, carrega uma página, a leitura acha o que está nela e a captura devolve uma imagem. Antes, o
 * "pronto" era o binário existir (servidor) ou o `agent-browser install` sair com 0 (máquina): um Chrome que não sobe
 * (biblioteca faltando, sandbox do contêiner, perfil travado) só aparecia no primeiro clique do bot, com o erro cru.
 *
 * A sonda roda numa sessão à parte (como a da identificação do Chrome), nunca no perfil de um bot, com uma página
 * `data:` (não passa pela rede, então a contenção do XUM-56 não muda o resultado) e uma marca aleatória por rodada:
 * nada que um site ou uma rodada anterior deixou no perfil satisfaz a conferência. No fim, fecha e apaga o perfil dela.
 */

export type EtapaProntidao = "lancar" | "navegar" | "dom" | "captura";
export const ETAPAS_PRONTIDAO: readonly EtapaProntidao[] = ["lancar", "navegar", "dom", "captura"];

export type ResultadoProntidao =
  | { pronto: true; em: number; ms: number; etapas: Readonly<Record<EtapaProntidao, number>> }
  | { pronto: false; em: number; ms: number; etapa: EtapaProntidao; detalhe: string };

/** A sessão da sonda (a pasta `nod-prontidao` em `dados`): nenhum bot tem esse id (os ids de bot são UUID). */
export const SESSAO_PRONTIDAO = "prontidao";
/** O teto da sonda inteira; o motor mata o comando que passar dele (o `prazoEm` da sessão). */
export const PRAZO_SONDA_MS = 90_000;
/** definido em 2026-12-09: a falha vale 1 min; depois disso, a próxima chamada (ou o plano do turno) sonda de novo. */
export const FALHA_VALE_MS = 60_000;
/** Uma imagem de verdade, nem que seja de uma página quase vazia (medido: a da sonda dá ~5 KB no Chromium 1255). */
const MIN_BYTES_CAPTURA = 500;

/** O que a pessoa e o bot leem quando uma etapa falha (o detalhe técnico vem depois, entre parênteses). */
export const FRASE_DA_ETAPA: Readonly<Record<EtapaProntidao, string>> = {
  lancar: "o Chrome não abriu",
  navegar: "o Chrome abriu, mas não carregou uma página",
  dom: "a página carregou, mas a leitura veio sem o que estava nela",
  captura: "a página carregou, mas a captura de tela falhou",
};

export const tituloDaSonda = (marca: string) => `nod-sonda-${marca}`;
export const botaoDaSonda = (marca: string) => `Sonda ${marca}`;
/** A página da sonda: um título e um botão com a marca da rodada. Sem script, sem rede. */
export function paginaDaSonda(marca: string): string {
  if (!/^[a-z0-9]{4,32}$/.test(marca)) throw new Error("marca inválida");
  return `data:text/html;charset=utf-8,<!doctype html><title>${tituloDaSonda(marca)}</title><main><h1>nod</h1><button type="button">${botaoDaSonda(marca)}</button></main>`;
}

/** Confere que o base64 é um JPEG inteiro com largura e altura (lê o SOF), não só o começo do arquivo. */
export function jpegValido(base64: string): { w: number; h: number } | null {
  const b = Buffer.from(base64, "base64");
  if (b.length < MIN_BYTES_CAPTURA || b[0] !== 0xff || b[1] !== 0xd8 || b[b.length - 2] !== 0xff || b[b.length - 1] !== 0xd9) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marcador = b[i + 1]!;
    const tamanho = b.readUInt16BE(i + 2);
    // SOF0..SOF15, menos DHT (C4), JPG (C8) e DAC (CC).
    if (marcador >= 0xc0 && marcador <= 0xcf && marcador !== 0xc4 && marcador !== 0xc8 && marcador !== 0xcc) {
      const h = b.readUInt16BE(i + 5);
      const w = b.readUInt16BE(i + 7);
      return w > 0 && h > 0 ? { w, h } : null;
    }
    if (tamanho < 2) return null;
    i += 2 + tamanho;
  }
  return null;
}

const LIMITE_DETALHE = 200;
/**
 * O detalhe que a pessoa e o bot leem: a última linha do erro (o agent-browser põe o stderr do Chrome por último, e é
 * ali que está a causa: "libnss3.so: cannot open…"), sem controle, cortada numa palavra.
 */
export function detalheDe(e: unknown): string {
  const bruto = ehFalhaNavegador(e) ? e.detalhe : e instanceof Error ? e.message : String(e);
  const linhas = bruto.split(/\r?\n/).map((l) => l.replace(/[\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
  const t = linhas[linhas.length - 1] ?? "";
  if (!t) return "sem detalhe";
  if (t.length <= LIMITE_DETALHE) return t;
  const corte = t.slice(0, LIMITE_DETALHE);
  const espaco = corte.lastIndexOf(" ");
  return `${espaco > LIMITE_DETALHE / 2 ? corte.slice(0, espaco) : corte}…`;
}

class FalhaDaEtapa extends Error {
  readonly etapa: EtapaProntidao;
  readonly detalhe: string;
  constructor(etapa: EtapaProntidao, detalhe: string) { super(detalhe); this.etapa = etapa; this.detalhe = detalhe; }
}

/**
 * Uma rodada da sonda com o motor dado (o do servidor ou o da máquina). Nunca lança: devolve a etapa que falhou.
 */
export async function sondarProntidao(motor: MotorNavegador, o: { agora?: () => number; marca?: string } = {}): Promise<ResultadoProntidao> {
  const agora = o.agora ?? Date.now;
  const marca = o.marca ?? randomBytes(6).toString("hex");
  const inicio = agora();
  const s: SessaoNavegador = { agenteId: SESSAO_PRONTIDAO, prazoEm: inicio + PRAZO_SONDA_MS };
  const etapas: Partial<Record<EtapaProntidao, number>> = {};
  const etapa = async <T>(nome: EtapaProntidao, fn: () => Promise<T>): Promise<T> => {
    const t0 = agora();
    try {
      const r = await fn();
      etapas[nome] = agora() - t0;
      return r;
    } catch (e) {
      throw e instanceof FalhaDaEtapa ? e : new FalhaDaEtapa(nome, detalheDe(e));
    }
  };
  try {
    await etapa("lancar", () => motor.abrir(s, "about:blank"));
    await etapa("navegar", async () => {
      const r = await motor.abrir(s, paginaDaSonda(marca));
      if (r.titulo !== tituloDaSonda(marca)) throw new FalhaDaEtapa("navegar", `a página aberta não é a da sonda (título "${r.titulo.slice(0, 60)}")`);
    });
    await etapa("dom", async () => {
      const l = await motor.ler(s);
      if (!Object.values(l.refs).some((r) => r.papel === "button" && r.nome === botaoDaSonda(marca))) throw new FalhaDaEtapa("dom", `a leitura não achou o botão da sonda (${Object.keys(l.refs).length} referências)`);
    });
    await etapa("captura", async () => {
      const { jpeg } = await motor.print(s);
      if (!jpegValido(jpeg)) throw new FalhaDaEtapa("captura", `a captura não é uma imagem JPEG inteira (${Buffer.from(jpeg, "base64").length} bytes)`);
    });
    return { pronto: true, em: inicio, ms: agora() - inicio, etapas: etapas as Record<EtapaProntidao, number> };
  } catch (e) {
    const f = e instanceof FalhaDaEtapa ? e : new FalhaDaEtapa("lancar", detalheDe(e));
    return { pronto: false, em: inicio, ms: agora() - inicio, etapa: f.etapa, detalhe: f.detalhe };
  } finally {
    // Sem prazo: fechar o Chrome da sonda roda mesmo se ela estourou o teto.
    const fim: SessaoNavegador = { agenteId: SESSAO_PRONTIDAO };
    await motor.fechar(fim).catch(() => undefined);
    await motor.apagarPerfil?.(fim).catch(() => undefined);
  }
}

/** A frase de uma falha da sonda, para o `detalhe` da FalhaNavegador (o bot lê) e para o erro da vista (a pessoa lê). */
export function fraseDaFalha(r: Extract<ResultadoProntidao, { pronto: false }>): string {
  return `o navegador não ficou pronto: ${FRASE_DA_ETAPA[r.etapa]} (${r.detalhe})`;
}

export type FaseProntidao = "nao_verificado" | "verificando" | "pronto" | "falhou";

export type MotorComProntidao = {
  /** O mesmo motor, com cada operação que usa o Chrome esperando a sonda passar. */
  readonly motor: MotorNavegador;
  fase(): FaseProntidao;
  ultimo(): ResultadoProntidao | null;
  /** Roda a sonda (ou espera a que está rodando). */
  verificar(): Promise<ResultadoProntidao>;
  /**
   * Para o plano e a tela, sem esperar: falso só com a falha conhecida. Com a falha vencida, começa outra sonda em
   * segundo plano e segue falso até ela passar.
   */
  disponivel(): boolean;
  /** A frase da última falha (null sem falha). */
  motivo(): string | null;
};

/** O que não precisa do Chrome de pé: fechar e limpar seguem com a sonda falhando; a porta do stream é null sem Chrome. */
const SEM_SONDA: ReadonlySet<string> = new Set(["lugar", "fechar", "limparCache", "apagarPerfil", "espaco", "lerRecurso", "portaDoStream"]);

/**
 * medido em 2026-12-09 (agent-browser 0.43.0, Chromium 1255): o Chrome que deixou de subir depois do pronto (apagado,
 * atualizado pela metade, biblioteca faltando) não volta como `indisponivel`, e sim como `acao_falhou` com "Auto-launch
 * failed: Failed to launch Chrome at …" ou "Auto-launch failed: Chrome exited early …".
 */
const CHROME_NAO_SUBIU = /auto-launch failed|failed to launch chrome|chrome exited/i;
const chromeCaiu = (e: unknown): boolean => ehFalhaNavegador(e) && (e.motivo === "indisponivel" || (e.motivo === "acao_falhou" && CHROME_NAO_SUBIU.test(e.detalhe)));

/**
 * Embrulha o motor: a primeira operação espera a sonda; com ela pronta, as outras passam direto. A falha recusa a
 * operação com `indisponivel` e a frase da etapa (nada roda no perfil do bot) e vale `falhaValeMs`, contados do fim da
 * sonda. Uma operação que cai com `indisponivel`, ou porque o Chrome não subiu (`CHROME_NAO_SUBIU`), depois do pronto
 * faz a próxima sondar de novo.
 */
export function comProntidao(motor: MotorNavegador, o: { agora?: () => number; falhaValeMs?: number; sondar?: (m: MotorNavegador) => Promise<ResultadoProntidao> } = {}): MotorComProntidao {
  const agora = o.agora ?? Date.now;
  const vale = o.falhaValeMs ?? FALHA_VALE_MS;
  const sondar = o.sondar ?? ((m: MotorNavegador) => sondarProntidao(m, { agora }));
  let fase: FaseProntidao = "nao_verificado";
  let ultimo: ResultadoProntidao | null = null;
  let emCurso: Promise<ResultadoProntidao> | null = null;

  function verificar(): Promise<ResultadoProntidao> {
    emCurso ??= (async () => {
      fase = "verificando";
      const r = await sondar(motor).catch((e: unknown): ResultadoProntidao => ({ pronto: false, em: agora(), ms: 0, etapa: "lancar", detalhe: detalheDe(e) }));
      ultimo = r;
      fase = r.pronto ? "pronto" : "falhou";
      if (r.pronto) log("info", "navegador_pronto", { lugar: motor.lugar.tipo, ms: r.ms });
      else log("aviso", "navegador_nao_ficou_pronto", { lugar: motor.lugar.tipo, etapa: r.etapa, ms: r.ms });
      return r;
    })().finally(() => { emCurso = null; });
    return emCurso;
  }
  // Contada do fim da sonda: a que pendurou até o teto (90 s) passaria da validade (60 s) antes de voltar, e cada chamada
  // e cada plano sondariam de novo sem pausa.
  const falhaVencida = () => ultimo !== null && !ultimo.pronto && agora() - (ultimo.em + ultimo.ms) >= vale;
  async function garantir(): Promise<void> {
    if (fase === "pronto") return;
    const r = emCurso ?? (fase === "falhou" && !falhaVencida() && ultimo ? Promise.resolve(ultimo) : verificar());
    const fim = await r;
    if (!fim.pronto) throw new FalhaNavegador("indisponivel", fraseDaFalha(fim));
  }

  const embrulhado = { ...motor } as Record<string, unknown>;
  for (const [nome, valor] of Object.entries(motor)) {
    if (SEM_SONDA.has(nome) || typeof valor !== "function") continue;
    const f = valor as (...a: unknown[]) => Promise<unknown>;
    embrulhado[nome] = async (...a: unknown[]) => {
      await garantir();
      try {
        return await f(...a);
      } catch (e) {
        if (fase === "pronto" && chromeCaiu(e)) fase = "nao_verificado";
        throw e;
      }
    };
  }

  return {
    motor: embrulhado as unknown as MotorNavegador,
    fase: () => fase,
    ultimo: () => ultimo,
    verificar,
    disponivel() {
      if (fase === "pronto" || fase === "nao_verificado") return true;
      // Sondando de novo depois de uma falha: segue falso até passar (a tela não pisca "disponível").
      if (fase === "verificando") return ultimo?.pronto !== false;
      if (falhaVencida()) void verificar();
      return false;
    },
    motivo: () => (ultimo && !ultimo.pronto ? fraseDaFalha(ultimo) : null),
  };
}

/**
 * XUM-68: o motor de cada lugar e a oferta do navegador no plano, com o motor do servidor atrás da sonda. Com a falha
 * conhecida, só o plano deixa de oferecer o navegador; o motor do nod segue no portão, porque é ele quem recusa a ação
 * com a frase da etapa (o bot lê no `detalhe`, a tela mostra no erro) e quem fecha o Chrome, apaga o perfil do bot
 * excluído e lê os arquivos baixados — o que não espera a sonda (`SEM_SONDA`). Tirar o motor do portão trocava a
 * etapa pela frase genérica e deixava o perfil (os logins) do bot excluído no disco.
 */
export function lugaresComProntidao<E>(o: { servidor: MotorComProntidao | null; remoto(lugar: LugarNavegador, escopo: E): MotorNavegador | null; outroLugar: boolean }): { motor(lugar: LugarNavegador, escopo: E): MotorNavegador | null; algumLugar(): boolean } {
  return {
    motor: (lugar, escopo) => (lugar.tipo === "nod" ? o.servidor?.motor ?? null : o.remoto(lugar, escopo)),
    algumLugar: () => (o.servidor !== null && o.servidor.disponivel()) || o.outroLugar,
  };
}

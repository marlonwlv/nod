import {
  AMOSTRAS_GUARDADAS, LIMITES_PADRAO, acaoDoWatchdog, avaliarSaude, planoDasAbas,
  type AcaoWatchdog, type AbaZelada, type AmostraRecursos, type CicloAba, type LimitesRecursos, type SaudeChrome, type SituacaoChrome,
} from "../../domain/navegador-watchdog.ts";
import type { AbaMotor, MotorNavegador, SessaoNavegador } from "./motor-agent-browser.ts";

/**
 * XUM-67: o zelador de recursos do navegador do bot (emenda XUM-67 da ADR-190). Envolve o motor do lugar que mede
 * (`recursos`, `congelarAba`, `descarregarAba`: hoje só o do nod) e, a cada volta do varredor, congela e descarrega as abas
 * de fundo pelo plano do domínio e vigia a CPU e a memória do Chrome.
 *
 * - Quem traz uma aba para frente (o bot por `navegador_abas`, a pessoa pela faixa de abas, o site ao fechar a ativa) a
 *   acorda pelo próprio motor envolvido: `abaTrocar` e `abas` acordam a ativa que dorme; a descarregada volta à URL guardada.
 * - Enquanto dorme, a descarregada aparece com a URL e o título de antes (`dormindo`), não como about:blank.
 * - O zelador nunca liga um Chrome: mede primeiro pelo CDP do perfil (que só acha um Chrome vivo) e só então lista as abas.
 */

export type DormindoAba = Exclude<CicloAba, "viva">;

type AbaGuardada = { targetId: string | null; ciclo: CicloAba; usoEm: number; url: string; titulo: string; textoNaoEnviado: boolean; acordando: boolean };
/**
 * `geracao` e `trocando` (revisão do XUM-67): a troca de aba (abaTrocar, abaNova, abrir em aba nova, abaFechar) conta
 * ANTES de entrar na fila do motor. O varredor confere as duas logo antes de pôr cada congelar/descarregar/acordar na
 * fila: se uma troca entrou depois da lista que ele leu, a volta para (a aba que o bot acabou de trazer para frente não
 * é congelada nem vai para about:blank debaixo dele). `textoNaAtiva`: texto entrou com a ativa desconhecida (aba nova,
 * troca em voo); vale para a ativa da próxima lista.
 */
type Zelo = { abas: Map<string, AbaGuardada>; ativa: string | null; amostras: AmostraRecursos[]; aliviado: boolean; geracao: number; trocando: number; textoNaAtiva: boolean };

export type ResultadoZelo = {
  acao: AcaoWatchdog;
  saude: SaudeChrome | null;
  /** Alguma aba congelou, descarregou ou acordou nesta volta (a vista lista as abas de novo). */
  mexeu: boolean;
};

export type OpcoesZelador = {
  agora: () => number;
  limites?: LimitesRecursos;
  /** A fração de memória livre do host (0 a 1); abaixo de 10% é pressão para todos. Ausente = não olha o host. */
  memoriaLivreDoHost?: () => number;
  /** Uma falha de CDP não para o varredor: vira aviso no log. */
  avisar?: (evento: string, campos: Record<string, unknown>) => void;
};

/** definido em 2026-12-09: com menos de 10% da memória do host livre, todo Chrome está sob pressão. */
export const FRACAO_LIVRE_MINIMA_HOST = 0.1;

/** `tecla` (QA do PR #527): o navegador_tecla do bot também escreve (letras, Backspace, Control+v), como a tecla da pessoa. */
const ENTRADAS_DE_TEXTO = ["preencher", "digitar", "tecla", "inserirTexto", "enviarArquivo", "selecionar", "marcar"] as const;

export type ZeladorRecursos = {
  /** O motor com a costura do zelador (o motor que não mede volta igual). */
  envolver(motor: MotorNavegador): MotorNavegador;
  /** Uma volta do varredor para o Chrome deste bot. */
  zelar(motor: MotorNavegador, s: SessaoNavegador, situacao: SituacaoChrome): Promise<ResultadoZelo>;
  /** O Chrome fechou (pausa, desligar, troca de lugar): o que o zelador sabia dele sai. */
  esquecer(agenteId: string): void;
  /** Para o teste e a vista: o ciclo de uma aba. */
  cicloDe(agenteId: string, abaId: string): CicloAba | null;
  /**
   * As abas que vieram de fora do motor (o stream ao vivo) com o que o zelador sabe: a descarregada com a URL guardada.
   * `acordar`: a ativa está dormindo (a troca não passou pelo motor); quem chama lista as abas pelo motor para acordá-la.
   */
  sobrepor(agenteId: string, abas: readonly AbaMotor[]): { abas: AbaMotor[]; acordar: boolean };
  /** A pessoa digitou no Chrome (a entrada da vista não passa pelo motor): a aba da frente não descarrega. */
  marcarTexto(agenteId: string): void;
};

export function mede(motor: MotorNavegador): motor is MotorNavegador & Required<Pick<MotorNavegador, "recursos" | "congelarAba" | "descarregarAba">> {
  return typeof motor.recursos === "function" && typeof motor.congelarAba === "function" && typeof motor.descarregarAba === "function";
}

export function criarZeladorRecursos(o: OpcoesZelador): ZeladorRecursos {
  const zelos = new Map<string, Zelo>();
  /**
   * Revisão do XUM-67 (bloqueante): quantas vezes o Chrome de cada bot foi fechado pelo motor envolvido. Contado na hora
   * da chamada, antes de o `fechar` entrar na fila: a volta que mediu um Chrome vivo e vê o contador mudar não põe mais
   * nada na fila (um `tab` ou um `abrir` atrás do `fechar` religaria o Chrome pausado, desligado ou do bot excluído).
   */
  const fechamentos = new Map<string, number>();
  const fechadoDesde = (agenteId: string, f0: number): boolean => (fechamentos.get(agenteId) ?? 0) !== f0;
  const envolvidos = new WeakMap<MotorNavegador, MotorNavegador>();
  /** O motor por baixo do envolvido: o zelador lê as abas reais (a descarregada em about:blank), sem acordar ninguém. */
  const crus = new WeakMap<MotorNavegador, MotorNavegador>();
  const limites = o.limites ?? LIMITES_PADRAO;
  const avisar = o.avisar ?? (() => undefined);
  const zeloDe = (agenteId: string): Zelo => {
    let z = zelos.get(agenteId);
    if (!z) { z = { abas: new Map(), ativa: null, amostras: [], aliviado: false, geracao: 0, trocando: 0, textoNaAtiva: false }; zelos.set(agenteId, z); }
    return z;
  };

  /** Nenhuma troca de aba entrou na fila desde `g0` nem está em voo. */
  const quieto = (z: Zelo, g0: number): boolean => z.geracao === g0 && z.trocando === 0;
  async function trocandoAba<T>(z: Zelo, f: () => Promise<T>): Promise<T> {
    z.geracao++;
    z.trocando++;
    try { return await f(); } finally { z.trocando--; }
  }
  const marcarTexto = (z: Zelo): void => {
    const g = z.ativa && z.trocando === 0 ? z.abas.get(z.ativa) : undefined;
    if (g) g.textoNaoEnviado = true;
    else z.textoNaAtiva = true;
  };

  /** As abas de agora no que o zelador sabe: a ativa renova o uso, a URL que mudou limpa o "texto não enviado". */
  function observar(z: Zelo, abas: readonly AbaMotor[]): void {
    const agora = o.agora();
    const vistas = new Set<string>();
    // A lista lida antes de uma troca que ainda está em voo não diz qual é a ativa (a troca diz quando acabar).
    const confiavel = z.trocando === 0;
    for (const a of abas) {
      vistas.add(a.id);
      let g = z.abas.get(a.id);
      // O mesmo id noutro alvo é outra aba (o Chrome reabriu e o agent-browser recomeçou a contagem): nada se herda.
      if (g && a.targetId && g.targetId && a.targetId !== g.targetId) { z.abas.delete(a.id); g = undefined; }
      if (!g) { z.abas.set(a.id, { targetId: a.targetId ?? null, ciclo: "viva", usoEm: agora, url: a.url, titulo: a.titulo, textoNaoEnviado: false, acordando: false }); }
      else {
        g.targetId = a.targetId ?? g.targetId;
        // A descarregada que não está mais em about:blank foi navegada por alguém: está viva de novo, na URL nova. Na URL
        // guardada, não (QA do PR #527, Chromium 1255): o `tab` mostra a URL de antes por ~0,5 s depois do descarte.
        if (g.ciclo === "descarregada" && a.url !== "about:blank" && a.url !== g.url) g.ciclo = "viva";
        if (g.ciclo !== "descarregada") {
          if (a.url !== g.url) g.textoNaoEnviado = false;
          g.url = a.url;
          g.titulo = a.titulo;
        }
      }
      if (a.ativa && confiavel) {
        const atual = z.abas.get(a.id)!;
        atual.usoEm = agora;
        z.ativa = a.id;
        if (z.textoNaAtiva) { atual.textoNaoEnviado = true; z.textoNaAtiva = false; }
      }
    }
    for (const id of [...z.abas.keys()]) if (!vistas.has(id)) z.abas.delete(id);
  }

  /** A descarregada aparece com a URL e o título guardados; as que dormem dizem como. */
  function sobrepor(z: Zelo, abas: readonly AbaMotor[]): AbaMotor[] {
    return abas.map((a) => {
      const g = z.abas.get(a.id);
      if (!g || g.ciclo === "viva") return a;
      return g.ciclo === "descarregada" ? { ...a, url: g.url, titulo: g.titulo, dormindo: g.ciclo } : { ...a, dormindo: g.ciclo };
    });
  }

  /**
   * Acorda a aba que acabou de vir para frente: a congelada volta a rodar; a descarregada abre a URL guardada. Só vira
   * "viva" depois que deu certo (revisão do XUM-67: marcada antes, um `abrir` que falhava deixava a aba em about:blank e
   * a lista seguinte gravava about:blank no lugar da URL guardada). `acordando` impede duas idas ao mesmo tempo.
   */
  async function acordar(motor: MotorNavegador, s: SessaoNavegador, g: AbaGuardada): Promise<boolean> {
    if (g.acordando || g.ciclo === "viva") return false;
    g.acordando = true;
    try {
      if (g.ciclo === "congelada") {
        if (!g.targetId || !motor.congelarAba || !(await motor.congelarAba(s, g.targetId, false))) return false;
      } else {
        await motor.abrir(s, g.url);
      }
      g.ciclo = "viva";
      g.usoEm = o.agora();
      return true;
    } finally {
      g.acordando = false;
    }
  }
  /** Nas bordas do motor (o bot ou a pessoa esperando): a falha de acordar vira aviso e a próxima lista tenta de novo. */
  async function acordarNaBorda(motor: MotorNavegador, s: SessaoNavegador, g: AbaGuardada, id: string): Promise<boolean> {
    try { return await acordar(motor, s, g); } catch (e) {
      avisar("navegador_zelo_falhou", { agente_id: s.agenteId, aba: id, como: "acordar", erro: e instanceof Error ? e.message.slice(0, 120) : "desconhecido" });
      return false;
    }
  }

  function envolver(motor: MotorNavegador): MotorNavegador {
    if (!mede(motor)) return motor;
    const pronto = envolvidos.get(motor);
    if (pronto) return pronto;
    const sobre: Partial<Record<keyof MotorNavegador, unknown>> = {
      async abas(s: SessaoNavegador): Promise<AbaMotor[]> {
        const z = zeloDe(s.agenteId);
        const g0 = z.geracao;
        let abas = await motor.abas(s);
        observar(z, abas);
        const ativa = abas.find((a) => a.ativa);
        const g = ativa ? z.abas.get(ativa.id) : undefined;
        // Com uma troca de aba na fila depois desta lista, a ativa lida aqui pode já não ser a da frente: o `abrir` da
        // descarregada iria para outra aba. Quem trocou acorda a sua.
        if (g && g.ciclo !== "viva" && quieto(z, g0) && ativa && await acordarNaBorda(motor, s, g, ativa.id)) {
          abas = await motor.abas(s);
          observar(z, abas);
        }
        return sobrepor(z, abas);
      },
      async abaTrocar(s: SessaoNavegador, id: string): Promise<void> {
        const z = zeloDe(s.agenteId);
        await trocandoAba(z, () => motor.abaTrocar(s, id));
        if (z.trocando > 0) return;
        z.ativa = id;
        const g = z.abas.get(id);
        if (g && g.ciclo !== "viva") await acordarNaBorda(motor, s, g, id);
      },
      async abaNova(s: SessaoNavegador, url?: string): Promise<void> {
        const z = zeloDe(s.agenteId);
        await trocandoAba(z, () => motor.abaNova(s, url));
        z.ativa = null;
      },
      async abaFechar(s: SessaoNavegador, id?: string): Promise<void> {
        const z = zeloDe(s.agenteId);
        await trocandoAba(z, () => motor.abaFechar(s, id));
        z.ativa = null;
      },
      async abrir(s: SessaoNavegador, ...resto: [string, boolean?]) {
        if (!resto[1]) return motor.abrir(s, ...resto);
        const z = zeloDe(s.agenteId);
        const r = await trocandoAba(z, () => motor.abrir(s, ...resto));
        z.ativa = null;
        return r;
      },
      async fechar(s: SessaoNavegador): Promise<void> {
        fechamentos.set(s.agenteId, (fechamentos.get(s.agenteId) ?? 0) + 1);
        zelos.delete(s.agenteId);
        await motor.fechar(s);
      },
    };
    /**
     * O texto vai para a aba da frente. Sem saber qual é (aba nova, abaFechar), lista antes, na mesma fila: o texto entra
     * depois da lista e cai na aba que ela diz (revisão do XUM-67: marcava a aba antiga e a nova, com o rascunho, podia
     * descarregar).
     */
    const textoNoMotor = async (s: SessaoNavegador): Promise<void> => {
      const z = zeloDe(s.agenteId);
      if (z.ativa === null && z.trocando === 0) { const lidas = await motor.abas(s).catch(() => null); if (lidas) observar(z, lidas); }
      marcarTexto(z);
    };
    for (const nome of ENTRADAS_DE_TEXTO) {
      const f = motor[nome] as (s: SessaoNavegador, ...a: unknown[]) => Promise<unknown>;
      sobre[nome] = async (s: SessaoNavegador, ...a: unknown[]) => {
        await textoNoMotor(s);
        return f.call(motor, s, ...a);
      };
    }
    // `procurar` com acao "preencher" também escreve no campo (revisão do XUM-67).
    sobre.procurar = async (s: SessaoNavegador, alvo: Parameters<MotorNavegador["procurar"]>[1]) => {
      if (alvo.acao === "preencher") await textoNoMotor(s);
      return motor.procurar(s, alvo);
    };
    const envolvido = new Proxy(motor, {
      get(alvo, chave, receptor) {
        if (typeof chave === "string" && Object.hasOwn(sobre, chave)) return sobre[chave as keyof MotorNavegador];
        const v: unknown = Reflect.get(alvo, chave, receptor);
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(alvo) : v;
      },
    });
    envolvidos.set(motor, envolvido);
    crus.set(envolvido, motor);
    return envolvido;
  }

  async function zelar(qualquer: MotorNavegador, s: SessaoNavegador, situacao: SituacaoChrome): Promise<ResultadoZelo> {
    const motor = crus.get(qualquer) ?? qualquer;
    if (!mede(motor)) return { acao: "nada", saude: null, mexeu: false };
    // Com a pessoa no Chrome (controle, pedido, gravação, login) o zelador nem mede: nada muda debaixo dela, e o
    // histórico recomeça quando ela sai (a CPU de quem está mexendo à mão não conta como página degradada).
    const recomecar = () => { const z = zelos.get(s.agenteId); if (z) { z.amostras.splice(0); z.aliviado = false; } };
    if (situacao.comPessoa) { recomecar(); return { acao: "nada", saude: null, mexeu: false }; }
    const f0 = fechamentos.get(s.agenteId) ?? 0;
    const recursos = await motor.recursos(s);
    if (fechadoDesde(s.agenteId, f0)) return { acao: "nada", saude: null, mexeu: false };
    // Sem Chrome vivo deste perfil (ou sem como provar agora): nada a fazer, e nenhum comando sobe um Chrome novo. As
    // abas guardadas ficam (revisão do XUM-67): um CDP que não respondeu numa volta apagava a URL das descarregadas, que
    // passavam a aparecer e a reabrir como about:blank. Quem fecha o Chrome de verdade passa por `fechar`.
    if (!recursos) { recomecar(); return { acao: "nada", saude: null, mexeu: false }; }
    const z = zeloDe(s.agenteId);
    z.amostras.push({ em: o.agora(), cpuSeg: recursos.cpuSeg, memoriaBytes: recursos.memoriaBytes });
    if (z.amostras.length > AMOSTRAS_GUARDADAS) z.amostras.splice(0, z.amostras.length - AMOSTRAS_GUARDADAS);
    const saude = avaliarSaude(z.amostras, limites);
    const acao = acaoDoWatchdog(saude, situacao, z.aliviado);
    z.aliviado = acao !== "nada";
    if (acao === "reciclar") return { acao, saude, mexeu: false };
    const pressao = saude.pressao || (o.memoriaLivreDoHost ? o.memoriaLivreDoHost() < FRACAO_LIVRE_MINIMA_HOST : false);
    const g0 = z.geracao;
    const abas = await motor.abas(s);
    if (fechadoDesde(s.agenteId, f0)) return { acao, saude, mexeu: false };
    observar(z, abas);
    const vivos = new Set(recursos.alvos.map((t) => t.targetId));
    const abriram = new Set(recursos.alvos.filter((t) => t.openerId && vivos.has(t.openerId)).map((t) => t.openerId!));
    const popups = new Set(recursos.alvos.filter((t) => t.openerId && vivos.has(t.openerId)).map((t) => t.targetId));
    const zeladas: AbaZelada[] = abas.flatMap((a) => {
      const g = z.abas.get(a.id);
      if (!g) return [];
      const ligada = g.targetId !== null && (abriram.has(g.targetId) || popups.has(g.targetId));
      return [{ id: a.id, ativa: a.ativa, url: g.url, ciclo: g.ciclo, usoEm: g.usoEm, ligadaAPopup: ligada, comTextoNaoEnviado: g.textoNaoEnviado }];
    });
    const plano = planoDasAbas(zeladas, o.agora(), { pressao, aliviar: acao === "aliviar" });
    let mexeu = false;
    const tentar = async (id: string, como: string, f: () => Promise<boolean | void>) => {
      try { if ((await f()) !== false) mexeu = true; } catch (e) { avisar("navegador_zelo_falhou", { agente_id: s.agenteId, aba: id, como, erro: e instanceof Error ? e.message.slice(0, 120) : "desconhecido" }); }
    };
    // Cada ida confere, logo antes de entrar na fila do motor, que nenhuma troca de aba entrou depois da lista lida e que
    // a aba segue de fundo: o que entrar na fila depois roda depois, e o motor envolvido acorda o que vier para frente.
    for (const id of plano.acordar) {
      const g = z.abas.get(id);
      if (!quieto(z, g0) || fechadoDesde(s.agenteId, f0)) return { acao, saude, mexeu };
      // Só a ativa volta à URL guardada aqui; a descarregada de fundo ligada a popup acorda quando vier para frente.
      if (g && (g.ciclo === "congelada" || id === z.ativa)) await tentar(id, "acordar", () => acordar(motor, s, g));
    }
    for (const id of plano.congelar) {
      const g = z.abas.get(id);
      if (!quieto(z, g0) || fechadoDesde(s.agenteId, f0)) return { acao, saude, mexeu };
      if (!g?.targetId || id === z.ativa || g.ciclo !== "viva" || g.acordando) continue;
      const alvo = g.targetId;
      await tentar(id, "congelar", async () => { const ok = await motor.congelarAba(s, alvo, true); if (ok) g.ciclo = "congelada"; return ok; });
    }
    for (const id of plano.descarregar) {
      const g = z.abas.get(id);
      if (!quieto(z, g0) || fechadoDesde(s.agenteId, f0)) return { acao, saude, mexeu };
      if (!g?.targetId || id === z.ativa || g.ciclo === "descarregada" || g.acordando || g.textoNaoEnviado) continue;
      const alvo = g.targetId;
      await tentar(id, "descarregar", async () => { const ok = await motor.descarregarAba(s, alvo); if (ok) g.ciclo = "descarregada"; return ok; });
    }
    return { acao, saude, mexeu };
  }

  return {
    envolver,
    zelar,
    esquecer: (agenteId) => { zelos.delete(agenteId); },
    cicloDe: (agenteId, abaId) => zelos.get(agenteId)?.abas.get(abaId)?.ciclo ?? null,
    sobrepor(agenteId, abas) {
      const z = zelos.get(agenteId);
      if (!z) return { abas: [...abas], acordar: false };
      const ativa = abas.find((a) => a.ativa);
      const g = ativa ? z.abas.get(ativa.id) : undefined;
      // A descarregada que o stream já mostra fora de about:blank foi navegada: não é mais sobreposta.
      const lista = abas.map((a) => {
        const x = z.abas.get(a.id);
        return x?.ciclo === "descarregada" && a.url !== "about:blank" && a.url !== x.url ? a : sobrepor(z, [a])[0]!;
      });
      return { abas: lista, acordar: !!g && g.ciclo !== "viva" };
    },
    marcarTexto: (agenteId) => { marcarTexto(zeloDe(agenteId)); },
  };
}

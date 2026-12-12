/**
 * A Autonomia do quadro na tela (definido em 2026-12-10, ADR-205, fase 1): guarda o que veio do servidor para o quadro
 * aberto, o que está aberto (o popover, o painel ou a tela cheia) e trata os cliques. Mora fora de
 * web/lib/quadro-na-tela.ts (que já passa de 4 mil linhas): ela só repassa os eventos e desenha com o que sai daqui.
 *
 * A leitura é uma chamada por quadro, refeita só quando muda o que a conta olha (uma tarefa terminou ou reabriu); o
 * que espera a pessoa agora vem do quadro que já está na tela.
 */
import type { AutonomiaDoQuadroDto, Cadencia, PeriodoNaListaDto } from "../../src/contracts/autonomia.ts";
import type { QuadroDto } from "../../src/contracts/quadro.ts";
import { CADENCIAS_PRONTAS, cadenciaDoRascunho, caixaDaPrevia, painelDaAutonomia, rascunhoDe, reguaDaAutonomia, telaDaAutonomia, type AbertoNaAutonomia, type EsperaNaAutonomia, type MenuDaCadencia, type RascunhoDaCadencia } from "../telas/autonomia.ts";
import type { Html } from "../telas/quadro.ts";

export interface DepsDaAutonomia {
  quadro(): QuadroDto | null;
  /** A leitura do servidor; undefined = esta tela não tem a rota (o teste, o quadro de exemplo). */
  ler(quadroId: string, pedido?: { em?: number; periodos?: boolean }): Promise<{ autonomia: AutonomiaDoQuadroDto }> | undefined;
  desenhar(): void;
  focar(seletor: string): void;
  hora(ms: number): string;
  /** O nome do quadro no caminho da tela cheia. */
  nome(): string;
  /** Troca quando o balanço fecha (o `quadro.editar` da tela). True = trocou. Ausente = esta tela não troca. */
  mudarCadencia?(c: Cadencia): Promise<boolean>;
  /** O relógio da prévia do Personalizar (ausente = o do navegador). */
  agora?(): number;
}

/** O que a conta olha no quadro: quais tarefas estão terminadas e desde quando. Mudou, a leitura é refeita. */
export function assinaturaDaConta(q: QuadroDto): string {
  return q.tarefas.filter((t) => t.terminadaEm !== null).map((t) => `${t.id}:${t.terminadaEm}`).sort().join("|");
}

/** As tarefas que esperam a pessoa agora (a pergunta do bot, ADR-162). */
export function esperasDoQuadro(q: QuadroDto): EsperaNaAutonomia[] {
  return q.tarefas.filter((t) => t.esperaPessoa === true && t.terminadaEm === null).map((t) => ({ id: t.id, titulo: t.titulo, codigo: t.codigo }));
}

export function criarAutonomiaDoQuadro(d: DepsDaAutonomia) {
  let dados: { quadroId: string; assinatura: string; autonomia: AutonomiaDoQuadroDto } | null = null;
  let aberto: AbertoNaAutonomia = null;
  /** O quadro e a assinatura da leitura em voo (para não pedir duas vezes a mesma coisa). */
  let pedindo: string | null = null;
  /** O menu "O balanço fecha" da tela cheia, a troca em voo e a recusa dela. */
  let menu: MenuDaCadencia = null;
  let salvando = false;
  let erro: string | null = null;
  /** O que a pessoa está escolhendo no Personalizar (nasce da cadência que vale; some ao fechar). */
  let rascunho: RascunhoDaCadencia | null = null;
  /** A lista do menu "Ver o balanço de" (null = ainda não veio) e o período passado que a tela cheia mostra. */
  let periodos: PeriodoNaListaDto[] | null = null;
  let visto: Extract<AutonomiaDoQuadroDto, { ligada: true }> | null = null;
  const fecharMenu = () => { menu = null; erro = null; rascunho = null; };
  const esquecerPeriodos = () => { periodos = null; visto = null; };
  /** O pedido de fora (o cartão de balanço em Sua vez): abrir a tela cheia deste quadro, naquele período. */
  let pedida: { quadroId: string; em: number | null; ate: number } | null = null;
  const agora = () => d.agora?.() ?? Date.now();

  const ligada = () => {
    const q = d.quadro();
    return q && dados && dados.quadroId === q.id && dados.autonomia.ligada ? dados.autonomia : null;
  };

  /** Chamado a cada desenho do quadro: busca quando o quadro mudou ou quando a conta pode ter mudado. */
  function conferir(): void {
    const q = d.quadro();
    if (!q) { dados = null; aberto = null; fecharMenu(); esquecerPeriodos(); return; }
    if (dados && dados.quadroId !== q.id) { dados = null; aberto = null; fecharMenu(); esquecerPeriodos(); }
    const assinatura = assinaturaDaConta(q);
    const chave = `${q.id}#${assinatura}`;
    if (pedida && dados && dados.assinatura === assinatura) atenderPedida();
    if ((dados && dados.assinatura === assinatura) || pedindo === chave) return;
    const pedido = d.ler(q.id);
    if (!pedido) return;
    pedindo = chave;
    pedido.then((r) => {
      if (d.quadro()?.id !== q.id) return;
      dados = { quadroId: q.id, assinatura, autonomia: r.autonomia };
      // A conta mudou: a lista guardada ficou velha (o período passado à vista fica; ele quase nunca muda).
      periodos = null;
      atenderPedida();
      d.desenhar();
    }).catch(() => {
      // Sem a Autonomia o quadro segue inteiro: a régua só não aparece. A próxima mudança tenta de novo.
    }).finally(() => { if (pedindo === chave) pedindo = null; });
  }

  /** A conta pode ter mudado sem o quadro mudar (a cadência trocou, um Desfazer a devolveu): a próxima conferência relê. */
  function recarregar(): void {
    if (dados) dados = { ...dados, assinatura: "\u0000" };
    esquecerPeriodos();
  }

  /** Abre o menu dos períodos e busca a lista, se ainda não veio. */
  function abrirPeriodos(): void {
    const q = d.quadro();
    fecharMenu();
    menu = "periodos";
    if (!q || periodos) return;
    const pedido = d.ler(q.id, { periodos: true });
    if (!pedido) { periodos = []; return; }
    pedido.then((r) => {
      if (d.quadro()?.id !== q.id || !r.autonomia.ligada) return;
      periodos = r.autonomia.periodos ?? [];
    }, () => { erro = "Não consegui buscar os períodos. Tente de novo."; }).finally(() => { if (menu === "periodos") { d.desenhar(); d.focar('#au-menu-periodos .au-menu-item[aria-checked="true"]'); } });
  }

  /** Mostra o período que começa em `inicio`: o em curso volta ao que a régua já tem; um passado é lido do servidor. */
  function verPeriodo(inicio: number): void {
    const q = d.quadro(), a = ligada();
    if (!q || !a || salvando) return;
    const feito = () => { fecharMenu(); d.desenhar(); d.focar('[data-act="au-periodo"]'); };
    if (inicio >= a.atual.inicio) { visto = null; feito(); return; }
    const pedido = d.ler(q.id, { em: inicio });
    if (!pedido) return;
    salvando = true; erro = null;
    d.desenhar();
    pedido.then((r) => {
      salvando = false;
      if (d.quadro()?.id !== q.id || !r.autonomia.ligada) return;
      visto = r.autonomia.passado ? r.autonomia : null;
      feito();
    }, () => { salvando = false; erro = "Não consegui abrir esse período. Tente de novo."; d.desenhar(); });
  }

  /** Troca a cadência e relê a conta. O menu fecha só quando deu certo; a recusa fica escrita nele. */
  function trocar(c: Cadencia | null): void {
    if (!c) return;
    const mudar = d.mudarCadencia;
    if (!mudar || salvando) return;
    salvando = true; erro = null;
    d.desenhar();
    void mudar(c).then((ok) => {
      salvando = false;
      if (ok) { fecharMenu(); recarregar(); } else erro = "Não consegui mudar. Tente de novo.";
      d.desenhar();
      if (ok) d.focar('[data-act="au-cadencia"]');
    }, () => { salvando = false; erro = "Não consegui mudar. Tente de novo."; d.desenhar(); });
  }

  /**
   * Atende o pedido de fora quando o quadro dele está na tela e a conta já veio. Outro quadro na tela não o desfaz (a
   * tela ainda pode estar chegando ao quadro pedido); ele só caduca com o tempo.
   */
  function atenderPedida(): void {
    const q = d.quadro(), a = ligada();
    if (!pedida) return;
    if (agora() > pedida.ate) { pedida = null; return; }
    if (!q || !dados || dados.quadroId !== q.id || pedida.quadroId !== q.id) return;
    const p = pedida;
    pedida = null;
    if (!a) return;
    aberto = "cheia"; fecharMenu(); visto = null;
    if (p.em !== null && p.em < a.atual.inicio) verPeriodo(p.em);
  }

  function fechar(foco?: string): void {
    aberto = null; fecharMenu(); visto = null;
    d.desenhar();
    if (foco) d.focar(foco);
  }

  return {
    conferir,
    aberto: (): AbertoNaAutonomia => (ligada() ? aberto : null),
    /** A régua do topo do quadro (com o popover, se aberto); vazio enquanto não há leitura ou com a flag desligada. */
    regua(): Html | null {
      const a = ligada(), q = d.quadro();
      return a && q ? reguaDaAutonomia(a, { esperando: esperasDoQuadro(q).length, aberto }) : null;
    },
    painel(): Html | null {
      const a = ligada(), q = d.quadro();
      return a && q && aberto === "painel" ? painelDaAutonomia(a, { esperas: esperasDoQuadro(q), hora: d.hora }) : null;
    },
    /** A tela cheia: quando aberta, entra no lugar das colunas. */
    cheia(): Html | null {
      const a = ligada(), q = d.quadro();
      if (!a || !q || aberto !== "cheia") return null;
      const menuVisto = menu === "periodos" ? menu : d.mudarCadencia ? menu : null;
      return telaDaAutonomia(visto ?? a, { quadro: d.nome(), esperas: esperasDoQuadro(q), hora: d.hora, menu: menuVisto, salvando, erro, rascunho, agora: agora(), periodos, comPeriodos: true });
    },
    /** True = o clique era da Autonomia e já foi tratado. */
    aoClicar(act: string | undefined, dado: { cad?: string; v?: string } = {}): boolean {
      if (!act?.startsWith("au-") || !ligada()) return false;
      if (act === "au-periodo") { if (menu === "periodos") { fecharMenu(); d.desenhar(); d.focar('[data-act="au-periodo"]'); } else { abrirPeriodos(); d.desenhar(); d.focar('#au-menu-periodos .au-menu-item[aria-checked="true"]'); } return true; }
      if (act === "au-per") { const n = Number(dado.v); if (Number.isFinite(n)) verPeriodo(n); return true; }
      if (act === "au-cadencia") { const abrir = !menu; fecharMenu(); menu = abrir ? "lista" : null; d.desenhar(); d.focar(abrir ? '.au-menu-item[aria-checked="true"]' : '[data-act="au-cadencia"]'); return true; }
      if (act === "au-cadencia-lista") { fecharMenu(); menu = "lista"; d.desenhar(); d.focar('[data-act="au-personalizar"]:not([role="menuitemradio"])'); return true; }
      if (act === "au-personalizar") { const a = ligada(); fecharMenu(); menu = "personalizar"; rascunho = a ? rascunhoDe(a.cadencia) : null; d.desenhar(); d.focar('.au-seg-op[aria-checked="true"]'); return true; }
      if (act === "au-por-tarefas") { const a = ligada(); fecharMenu(); menu = "personalizar"; rascunho = a ? (a.cadencia.tipo === "casos" ? rascunhoDe(a.cadencia) : { ...rascunhoDe(a.cadencia), tipo: "minutos", n: "20", unidade: "tarefas" }) : null; d.desenhar(); d.focar("#au-p-n"); return true; }
      if (act === "au-cad") { const p = CADENCIAS_PRONTAS.find((x) => x.id === dado.cad); if (p) trocar(p.cadencia); return true; }
      if (act === "au-aplicar") { if (rascunho) trocar(cadenciaDoRascunho(rascunho)); return true; }
      if (act.startsWith("au-p-") && rascunho) {
        const v = dado.v ?? "";
        const n = Number(v);
        erro = null;
        if (act === "au-p-tipo" && (v === "minutos" || v === "dia" || v === "semana" || v === "mes")) rascunho = { ...rascunho, tipo: v };
        // Entrar em "tarefas" (ou sair) troca o número pelo mais comum da unidade: 30 min não vira 30 tarefas por acaso.
        else if (act === "au-p-unidade" && (v === "min" || v === "h" || v === "tarefas")) rascunho = (v === "tarefas") === (rascunho.unidade === "tarefas") ? { ...rascunho, unidade: v } : { ...rascunho, unidade: v, n: v === "tarefas" ? "20" : v === "h" ? "1" : "30" };
        else if (act === "au-p-atalho" && rascunho.unidade === "tarefas" && Number.isInteger(n) && n > 0) rascunho = { ...rascunho, n: String(n) };
        else if (act === "au-p-atalho" && Number.isInteger(n) && n > 0) rascunho = n % 60 === 0 ? { ...rascunho, n: String(n / 60), unidade: "h" } : { ...rascunho, n: String(n), unidade: "min" };
        else if (act === "au-p-hora" && Number.isInteger(n) && n >= 0 && n <= 23) rascunho = { ...rascunho, hora: n };
        else if (act === "au-p-dia" && Number.isInteger(n) && n >= 0 && n <= 6) rascunho = { ...rascunho, dia: n };
        else return true;
        d.desenhar();
        d.focar(`[data-act="${act}"][data-v="${v}"]`);
        return true;
      }
      if (act === "au-como") { aberto = aberto === "como" ? null : "como"; d.desenhar(); d.focar('[data-act="au-como"]'); return true; }
      if (act === "au-abrir") { aberto = aberto === "painel" ? null : "painel"; d.desenhar(); d.focar(aberto ? '[data-act="au-fechar"]' : '[data-act="au-abrir"]'); return true; }
      if (act === "au-cheia") { aberto = "cheia"; d.desenhar(); d.focar('[data-act="au-voltar"]'); return true; }
      if (act === "au-fechar" || act === "au-voltar") { fechar('[data-act="au-abrir"], [data-act="au-como"]'); return true; }
      return false;
    },
    /** O clique fora fecha o popover e o painel (a tela cheia só sai pelo caminho de volta). True = fechou algo. */
    aoClicarFora(alvo: { closest?: (seletor: string) => unknown } | null): boolean {
      if (menu) {
        if (alvo?.closest?.(".au-cad")) return false;
        fecharMenu();
        return true;
      }
      if (aberto !== "como" && aberto !== "painel") return false;
      if (alvo?.closest?.(".au-pop, .au-painel, [data-act='au-como'], [data-act='au-abrir']")) return false;
      aberto = null;
      return true;
    },
    /** Esc fecha o que estiver aberto. True = fechou. */
    aoTeclar(ev: { key: string }): boolean {
      if (ev.key !== "Escape" || !aberto || !ligada()) return false;
      if (menu) { const foco = menu === "periodos" ? '[data-act="au-periodo"]' : '[data-act="au-cadencia"]'; fecharMenu(); d.desenhar(); d.focar(foco); return true; }
      fechar('[data-act="au-abrir"], [data-act="au-como"]');
      return true;
    },
    /** A tarefa foi aberta a partir da Autonomia: o painel e a tela cheia saem da frente. */
    /**
     * A pessoa digitou o intervalo: o rascunho acompanha e só a prévia muda (devolvida para a tela trocar no lugar, sem
     * redesenhar o campo). null = não era um campo do Personalizar.
     */
    aoDigitar(id: string | undefined, valor: string): { previa: string; valida: boolean } | null {
      if (id !== "au-p-n" || !rascunho || menu !== "personalizar") return null;
      rascunho = { ...rascunho, n: valor };
      return { previa: caixaDaPrevia(rascunho, agora()), valida: cadenciaDoRascunho(rascunho) !== null };
    },
    /** A pessoa escolheu "outra" hora no seletor. True = era do Personalizar (e a tela foi redesenhada). */
    aoMudar(id: string | undefined, valor: string): boolean {
      if (id !== "au-p-outra" || !rascunho || menu !== "personalizar") return false;
      const h = Number(valor);
      if (valor !== "" && Number.isInteger(h) && h >= 0 && h <= 23) { rascunho = { ...rascunho, hora: h }; d.desenhar(); d.focar("#au-p-outra"); }
      return true;
    },
    aoAbrirTarefa(): void { aberto = null; fecharMenu(); visto = null; },
    recarregar,
    /** De fora do quadro: abre a tela cheia quando o quadro pedido estiver na tela (em = um instante do período; null = o em curso). */
    pedirCheia(quadroId: string, em: number | null): void { pedida = { quadroId, em, ate: agora() + 15_000 }; },
    menu: (): MenuDaCadencia => menu,
  };
}

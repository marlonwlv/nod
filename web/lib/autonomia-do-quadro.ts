/**
 * A Autonomia do quadro na tela (definido em 2026-12-10, ADR-205, fase 1): guarda o que veio do servidor para o quadro
 * aberto, o que está aberto (o popover, o painel ou a tela cheia) e trata os cliques. Mora fora de
 * web/lib/quadro-na-tela.ts (que já passa de 4 mil linhas): ela só repassa os eventos e desenha com o que sai daqui.
 *
 * A leitura é uma chamada por quadro, refeita só quando muda o que a conta olha (uma tarefa terminou ou reabriu); o
 * que espera a pessoa agora vem do quadro que já está na tela.
 */
import type { AutonomiaDoQuadroDto } from "../../src/contracts/autonomia.ts";
import type { QuadroDto } from "../../src/contracts/quadro.ts";
import { painelDaAutonomia, reguaDaAutonomia, telaDaAutonomia, type AbertoNaAutonomia, type EsperaNaAutonomia } from "../telas/autonomia.ts";
import type { Html } from "../telas/quadro.ts";

export interface DepsDaAutonomia {
  quadro(): QuadroDto | null;
  /** A leitura do servidor; undefined = esta tela não tem a rota (o teste, o quadro de exemplo). */
  ler(quadroId: string): Promise<{ autonomia: AutonomiaDoQuadroDto }> | undefined;
  desenhar(): void;
  focar(seletor: string): void;
  hora(ms: number): string;
  /** O nome do quadro no caminho da tela cheia. */
  nome(): string;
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

  const ligada = () => {
    const q = d.quadro();
    return q && dados && dados.quadroId === q.id && dados.autonomia.ligada ? dados.autonomia : null;
  };

  /** Chamado a cada desenho do quadro: busca quando o quadro mudou ou quando a conta pode ter mudado. */
  function conferir(): void {
    const q = d.quadro();
    if (!q) { dados = null; aberto = null; return; }
    if (dados && dados.quadroId !== q.id) { dados = null; aberto = null; }
    const assinatura = assinaturaDaConta(q);
    const chave = `${q.id}#${assinatura}`;
    if ((dados && dados.assinatura === assinatura) || pedindo === chave) return;
    const pedido = d.ler(q.id);
    if (!pedido) return;
    pedindo = chave;
    pedido.then((r) => {
      if (d.quadro()?.id !== q.id) return;
      dados = { quadroId: q.id, assinatura, autonomia: r.autonomia };
      d.desenhar();
    }).catch(() => {
      // Sem a Autonomia o quadro segue inteiro: a régua só não aparece. A próxima mudança tenta de novo.
    }).finally(() => { if (pedindo === chave) pedindo = null; });
  }

  function fechar(foco?: string): void {
    aberto = null;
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
      return a && q && aberto === "cheia" ? telaDaAutonomia(a, { quadro: d.nome(), esperas: esperasDoQuadro(q), hora: d.hora }) : null;
    },
    /** True = o clique era da Autonomia e já foi tratado. */
    aoClicar(act: string | undefined): boolean {
      if (!act?.startsWith("au-") || !ligada()) return false;
      if (act === "au-como") { aberto = aberto === "como" ? null : "como"; d.desenhar(); d.focar('[data-act="au-como"]'); return true; }
      if (act === "au-abrir") { aberto = aberto === "painel" ? null : "painel"; d.desenhar(); d.focar(aberto ? '[data-act="au-fechar"]' : '[data-act="au-abrir"]'); return true; }
      if (act === "au-cheia") { aberto = "cheia"; d.desenhar(); d.focar('[data-act="au-voltar"]'); return true; }
      if (act === "au-fechar" || act === "au-voltar") { fechar('[data-act="au-abrir"], [data-act="au-como"]'); return true; }
      return false;
    },
    /** O clique fora fecha o popover e o painel (a tela cheia só sai pelo caminho de volta). True = fechou algo. */
    aoClicarFora(alvo: { closest?: (seletor: string) => unknown } | null): boolean {
      if (aberto !== "como" && aberto !== "painel") return false;
      if (alvo?.closest?.(".au-pop, .au-painel, [data-act='au-como'], [data-act='au-abrir']")) return false;
      aberto = null;
      return true;
    },
    /** Esc fecha o que estiver aberto. True = fechou. */
    aoTeclar(ev: { key: string }): boolean {
      if (ev.key !== "Escape" || !aberto || !ligada()) return false;
      fechar('[data-act="au-abrir"], [data-act="au-como"]');
      return true;
    },
    /** A tarefa foi aberta a partir da Autonomia: o painel e a tela cheia saem da frente. */
    aoAbrirTarefa(): void { aberto = null; },
  };
}

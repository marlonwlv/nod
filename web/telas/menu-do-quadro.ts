/**
 * Cabeçalho do quadro mínimo (definido em 2026-11-10, pedido do Marlon: "todo esse cabeçalho tem que sumir"; referência:
 * o board do Multica). Uma linha só: o nome do quadro com um chevron discreto, que abre o menu do quadro, e, quando
 * existem, a meta e o prazo em cinza ao lado ("Engenharia · até 20 nov").
 *
 * Paper "K6-a · ajustes do quadro (04/12)", C e C2 (validação do Marlon: "não gostei desse menu, difícil de entender"):
 * o menu só troca de quadro (os quadros do bot, com ✓ no aberto, e "Novo quadro") e leva a "Configurar quadro…", um
 * modal com nome, meta, prazo, pessoas, Trazer do Linear, a atividade e Remover. As opções de exibição foram para o funil
 * e o selo "Em teste" saiu (o quadro é de todos desde o XUM-31).
 *
 * Só desenha: o aberto e o passo (o campo do prazo) moram em web/lib/barra-do-quadro.ts; as ações (data-act) são as de
 * sempre, tratadas em web/lib/quadro-na-tela.ts. Todo texto é dado e passa por `esc`.
 */
import { esc } from "../lib/escape.ts";
import { confiar, type Html } from "./quadro.ts";

/** Teto da meta (o mesmo do campo de antes; LIMITES do contrato). */
const LIMITE_META = 200;

/** Tela 18 do Paper: o ícone do quadro antes de "Produto / Quadro NOD". */
const ICONE_QUADRO = '<svg class="qd-ic qm-cab-ic" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="2"/><path d="M6 2.5v11"/></svg>';
const CHEVRON = '<svg class="qd-ic qm-cab-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>';

export type PassoDoMenu = "prazo" | null;

/** Um quadro do bot no menu (o seletor do ADA-14 em lista): o projeto vai à direita, em cinza. */
export interface QuadroNoMenu { id: string; nome: string; projeto: string | null }

export interface CabecalhoDoQuadro {
  /** O nome do quadro (ou "Quadro de <bot>"). */
  nome: string;
  /** Tela 18 do Paper: o projeto antes do nome ("Produto / Quadro NOD"); null = solto (só o nome). */
  projeto?: string | null;
  meta: string | null;
  /** "até 20 nov", ou null sem prazo. */
  prazoFrase: string | null;
  /** O progresso da meta e quanto falta ("3 de 8 feitas · faltam 4 dias"), para a linha de cima do menu. */
  progresso: string | null;
  /** A linha da importação do Linear (andando, ok ou erro), em cinza ao lado do nome. */
  importacao: { texto: string; tipo: "andando" | "ok" | "erro" } | null;
  aberto: boolean;
  passo: PassoDoMenu;
  editandoMeta: boolean;
  /** O select do prazo (menuDePrazo de quadro-real.ts), já pronto: o menu só o encaixa. */
  campoPrazo: Html | string;
  /** Pessoas e Atividade só com a API das pessoas (NOD-443). */
  pessoas: boolean;
  /** "Pessoas · 2" quando há gente no quadro. */
  nPessoas: number;
  /** Trazer do Linear: só a dona e sem importação andando. */
  trazer: boolean;
  /** Trocar de quadro (ADA-14): só quando o seletor tem o que escolher ou criar. */
  trocar: boolean;
  /** O popover do seletor (sem o botão: quem o abre é o item do menu); hoje só o formulário do "Novo quadro". */
  seletor?: Html | string;
  /** Paper C: o nome do bot ("Quadros da Ada") e os quadros dele; sem a lista (API antiga), só o quadro aberto. */
  bot?: string;
  quadros?: readonly QuadroNoMenu[];
  /** O id do quadro aberto (o ✓). */
  atual?: string;
  /** "Novo quadro" no menu (a flag deixa o 2º quadro). */
  podeNovo?: boolean;
  /** Paper C2: o modal "Configurar quadro" aberto. */
  configurando?: boolean;
}

const ICONE_QUADRO_IT = '<svg class="qd-ic qm-qm-ic" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="2"/><path d="M6 2.5v11M10 2.5v7"/></svg>';
const ICONE_MAIS = '<svg class="qd-ic qm-qm-ic" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>';
const ICONE_CONFIG = '<svg class="qd-ic qm-qm-ic" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="2"/><path d="M8 2v1.5M8 12.5V14M2 8h1.5M12.5 8H14M3.8 3.8l1 1M11.2 11.2l1 1M3.8 12.2l1-1M11.2 4.8l1-1"/></svg>';
const ICONE_CHECK = '<svg class="qd-ic qm-qm-check" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>';
const ICONE_LINEAR = '<svg class="qd-ic" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.5v7M5 6.5l3 3 3-3M3 12.5h10"/></svg>';
const ICONE_ATIVIDADE = '<svg class="qd-ic" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 8h2.5l1.5-4 3 8 1.5-4h2.5"/></svg>';
const ICONE_SEGUE = '<svg class="qd-ic qm-cfg-segue" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg>';
const ICONE_FECHAR = '<svg class="qd-ic" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>';

/** Teto do nome do quadro (LIMITES_QUADROS.nome; a web não importa valor do contrato, ADR-018). */
const LIMITE_NOME = 60;

/** O campo da meta (Enter salva, Esc desiste, vazio tira a meta); no celular, sozinho no topo. */
export function formDaMeta(meta: string | null, classe = ""): string {
  return `<form class="qd-meta-form${classe}" data-form="editar-meta" role="none"><label class="qd-sr" for="qd-meta-in">Meta do quadro (vazio tira)</label>` +
    `<input id="qd-meta-in" class="qd-meta-in" name="meta" maxlength="${LIMITE_META}" value="${esc(meta ?? "")}" placeholder="Qual é a meta? (opcional)" autocomplete="off"></form>`;
}

/**
 * Paper C: o menu do quadro (role=menu; as setas, Home/End e o Esc moram em barra-do-quadro.ts). Em cima os quadros do
 * bot, o aberto com ✓ (escolher troca na hora, ADA-14), e "Novo quadro"; embaixo, "Configurar quadro…".
 */
export function menuDoQuadro(c: CabecalhoDoQuadro): Html {
  const quadros = c.quadros?.length ? c.quadros : [{ id: c.atual ?? "", nome: c.nome, projeto: c.projeto ?? null }];
  const atual = c.atual ?? quadros[0]?.id ?? "";
  const itemDoQuadro = (q: QuadroNoMenu): string => {
    const sim = q.id === atual;
    return `<button type="button" role="menuitemradio" aria-checked="${sim}" class="qm-it qm-qm-it qm-qm-quadro${sim ? " qm-qm-atual" : ""}" data-act="quadro-escolher" data-id="${esc(q.id)}">` +
      `${ICONE_QUADRO_IT}<span class="qm-it-txt">${esc(q.nome)}</span>${q.projeto ? `<span class="qm-qm-sub">${esc(q.projeto)}</span>` : ""}<span class="qm-qm-marca">${sim ? ICONE_CHECK : ""}</span></button>`;
  };
  const itens = [
    `<p class="qm-qm-tit" role="none">${esc(c.bot ? `Quadros de ${c.bot}` : "Quadros")}</p>`,
    ...quadros.map(itemDoQuadro),
    c.podeNovo ? `<button type="button" role="menuitem" class="qm-it qm-qm-it qm-qm-novo" data-act="quadro-novo-menu">${ICONE_MAIS}<span class="qm-it-txt">Novo quadro</span></button>` : "",
    `<div class="qm-qm-sep" role="separator"></div>`,
    `<button type="button" role="menuitem" class="qm-it qm-qm-it" data-act="qcfg-abrir" aria-haspopup="dialog">${ICONE_CONFIG}<span class="qm-it-txt">Configurar quadro…</span></button>`,
  ].join("");
  return confiar(`<div class="qm-pop qm-pop-quadro" id="qm-pop-quadro" role="menu" aria-label="${esc(`Menu do quadro ${c.nome}`)}">${itens}</div>`);
}

/**
 * Paper C2: o modal "Configurar quadro" (o modal pequeno do kit, K5-c: 440, raio 14, cabeçalho e pé com divisória). Nome,
 * meta e prazo saem juntos no Salvar; Pessoas, Trazer do Linear, a atividade e Remover levam às telas de sempre.
 */
export function modalConfigurarQuadro(c: CabecalhoDoQuadro): Html {
  const pessoas = c.pessoas
    ? `<div class="qm-cfg-campo"><span class="qm-cfg-rot">Pessoas no quadro</span><div class="qm-cfg-pes"><span class="qm-cfg-pes-txt">${esc(c.nPessoas ? `Você e mais ${c.nPessoas}` : "Só você")}</span>` +
      `<button type="button" class="qm-cfg-bt" data-act="painel-pessoas">Convidar</button></div></div>`
    : "";
  const mais = [
    c.trazer ? `<button type="button" class="qm-cfg-it" data-act="trazer-linear">${ICONE_LINEAR}<span>Trazer do Linear…</span>${ICONE_SEGUE}</button>` : "",
    c.pessoas ? `<button type="button" class="qm-cfg-it" data-act="painel-atividade">${ICONE_ATIVIDADE}<span>Ver atividade do quadro</span>${ICONE_SEGUE}</button>` : "",
  ].join("");
  return confiar(`<div class="qm-modal-fundo" data-act="qcfg-fechar" aria-hidden="true"></div>` +
    `<div class="qm-modal qm-cfg" id="qm-cfg" role="dialog" aria-modal="true" aria-labelledby="qm-cfg-tit">` +
    `<form class="qm-cfg-form" data-form="configurar-quadro">` +
    `<div class="qm-cfg-cab"><h2 class="qm-cfg-tit" id="qm-cfg-tit">Configurar quadro</h2><button type="button" class="qm-cfg-x" data-act="qcfg-fechar" aria-label="Fechar">${ICONE_FECHAR}</button></div>` +
    `<div class="qm-cfg-corpo">` +
    `<label class="qm-cfg-campo"><span class="qm-cfg-rot">Nome</span><input id="qm-cfg-nome" class="qm-cfg-in" name="nome" maxlength="${LIMITE_NOME}" value="${esc(c.nome)}" autocomplete="off" required></label>` +
    `<div class="qm-cfg-linha"><label class="qm-cfg-campo qm-cfg-meta"><span class="qm-cfg-rot">Meta <span class="qm-cfg-opc">· opcional</span></span>` +
    `<input id="qm-cfg-meta" class="qm-cfg-in" name="meta" maxlength="${LIMITE_META}" value="${esc(c.meta ?? "")}" placeholder="Qual é a meta?" autocomplete="off"></label>` +
    `<div class="qm-cfg-campo qm-cfg-prazo"><span class="qm-cfg-rot" aria-hidden="true">Prazo</span>${c.campoPrazo}</div></div>` +
    `${pessoas}${mais ? `<div class="qm-cfg-mais">${mais}</div>` : ""}</div>` +
    `<div class="qm-cfg-pe"><button type="button" class="qm-cfg-remover" data-act="remover-quadro" title="O bot volta a ser um agente comum; a conversa e a memória ficam">Remover quadro</button>` +
    `<button type="button" class="qm-cfg-bt" data-act="qcfg-fechar">Cancelar</button><button type="submit" class="qm-cfg-bt qm-cfg-salvar">Salvar</button></div>` +
    `</form></div>`);
}

/**
 * O pedaço da esquerda da barra: o nome com o chevron, a meta e o prazo em cinza (o clique abre o menu no item Meta), a
 * linha da importação e o menu aberto. Sem meta e sem prazo, só o nome.
 */
export function cabecalhoDoQuadro(c: CabecalhoDoQuadro): Html {
  const resumo = [c.meta, c.prazoFrase].filter((x): x is string => !!x).join(" · ");
  const botao = `<button type="button" class="qm-cab-bt" data-act="qmenu-abrir" aria-haspopup="menu" aria-expanded="${c.aberto}"${c.aberto ? ' aria-controls="qm-pop-quadro"' : ""} title="Menu do quadro">` +
    `${ICONE_QUADRO}${c.projeto ? `<span class="qm-cab-proj">${esc(c.projeto)}</span><span class="qm-cab-sep" aria-hidden="true">/</span>` : ""}<span class="qm-cab-nome">${esc(c.nome)}</span>${CHEVRON}</button>`;
  const meta = resumo ? `<button type="button" class="qm-cab-meta" data-act="qmenu-abrir" data-foco="meta" aria-label="${esc(`${resumo}. Mudar em Configurar quadro`)}" aria-haspopup="dialog">${esc(resumo)}</button>` : "";
  // role=status também na falha (revisão 5 do PR #630): o topo é redesenhado a cada releitura e role=alert re-anunciaria.
  const imp = c.importacao ? `<span class="qd-imp qd-imp-${c.importacao.tipo} qm-cab-imp" role="status">${esc(c.importacao.texto)}</span>` : "";
  return confiar(`<span class="qm-cab-l">${botao}${meta}${imp}${c.aberto ? menuDoQuadro(c) : ""}${c.seletor ?? ""}</span>${c.configurando ? modalConfigurarQuadro(c) : ""}`);
}

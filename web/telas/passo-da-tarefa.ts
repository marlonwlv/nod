import type { PassoDoRun } from "../../src/contracts/quadro-comentarios.ts";
import { esc, hora } from "../lib/render.ts";

/**
 * NOD-515 (2026-12-02): a linha de um passo da tarefa. Antes era "✓ Rodou um comando" + a descrição em cinza, igual para
 * tudo. Agora cada passo tem:
 * - um ícone pelo TIPO do que fez (terminal, arquivo lido, arquivo editado, busca, web, navegador, computador, subagente,
 *   quadro, Linear, GitHub, mensagem a colega, outro app), no padrão da linha de ferramenta do chat principal
 *   (.pensar-ferr: ícone em tinta-3, rótulo em 500, a seta › que gira ao abrir);
 * - como rótulo principal a descrição humana que o bot escreveu ("Baixar as 195 pranchetas do Paper"), quando o resumo é
 *   uma descrição; senão o rótulo de sempre ("Leu um arquivo") e o resumo (o arquivo, a busca, o comando) em cinza;
 * - ao clicar, o detalhe técnico: o que fez, a ferramenta, a hora e o argumento inteiro (até 160);
 * - o erro à vista: o "!" num disco vermelho no lugar do ícone, "falhou" em vermelho e, no detalhe, o que se sabe dele.
 * Puro, em string (os testes leem o HTML). O resumo vem redigido do executor e do servidor (ADR-165); aqui só se escapa.
 */

export type TipoDoPasso = "terminal" | "leu" | "editou" | "busca" | "web" | "navegador" | "computador" | "subagente" | "quadro" | "linear" | "github" | "colega" | "tarefas" | "app" | "outro";

/** O que a linha precisa: o passo gravado traz tudo; o que chegou pelo frame traz a ferramenta, sem a hora. */
export type PassoNaLinha = Pick<PassoDoRun, "rotulo" | "resumo" | "falhou"> & Partial<Pick<PassoDoRun, "classe" | "ferramenta" | "em">>;

const svg = (d: string): string =>
  `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;

/**
 * Os ícones de 16 com traço 1,6, como o .pensar-ferr-ic do chat principal (NOD-523, Gil). O lápis, o monitor, o balão e
 * a grade de apps são os desenhos de web/lib/icones.ts; os outros não têm par lá.
 */
export const ICONE_DO_TIPO: Record<TipoDoPasso, string> = {
  terminal: svg('<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="m7.5 10 3 2.5-3 2.5M13 15.5h3.5"/>'),
  leu: svg('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>'),
  editou: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'),
  busca: svg('<circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/>'),
  web: svg('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.4 3.5 5.3 3.5 8.5s-1.1 6.1-3.5 8.5c-2.4-2.4-3.5-5.3-3.5-8.5S9.6 5.9 12 3.5"/>'),
  navegador: svg('<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M3 9h18M6.5 6.8h.01M9 6.8h.01"/>'),
  computador: svg('<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M8.5 20h7M12 16.5V20"/>'),
  subagente: svg('<circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/><circle cx="17" cy="7" r="2.5"/><path d="M9.5 7h5M7 9.5V14a3 3 0 0 0 3 3h4.5"/>'),
  quadro: svg('<rect x="3.5" y="4" width="17" height="16" rx="2.5"/><path d="M9.5 4v16M15 4v16"/>'),
  linear: svg('<path d="M4.5 13.5 10.5 19.5M4 9.8l10.2 10.2M5.7 6.3 17.7 18.3M8.6 4.4l11 11"/><circle cx="12" cy="12" r="8.5"/>'),
  github: svg('<circle cx="6.5" cy="6" r="2.2"/><circle cx="6.5" cy="18" r="2.2"/><circle cx="17.5" cy="8" r="2.2"/><path d="M6.5 8.2v7.6M17.5 10.2c0 3.8-5 3.3-9.6 6.4"/>'),
  colega: svg('<path d="M4 5h16v11H9l-5 4z"/>'),
  tarefas: svg('<path d="M9 6.5h11M9 12h11M9 17.5h11"/><path d="m3.5 6.5 1.3 1.3 2.2-2.6M3.5 12l1.3 1.3 2.2-2.6M3.5 17.5l1.3 1.3 2.2-2.6"/>'),
  app: svg('<rect x="4" y="4" width="6.5" height="6.5" rx="2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="2"/>'),
  outro: svg('<circle cx="12" cy="12" r="3"/>'),
};

/** O "!" num disco de 14: o passo que falhou (a cor é do CSS, --chat-critico-tinta). */
const ICONE_FALHOU = '<svg width="16" height="16" viewBox="0 0 14 14" aria-hidden="true" focusable="false"><circle cx="7" cy="7" r="6.5" fill="currentColor"/><path d="M7 3.6v4.1M7 10.1v.1" stroke="var(--chat-superficie)" stroke-width="1.7" stroke-linecap="round"/></svg>';

/** O nome técnico do tipo, no detalhe ("Comando no terminal · Bash"). */
const NOME_DO_TIPO: Record<TipoDoPasso, string> = {
  terminal: "Comando no terminal", leu: "Leitura de arquivo", editou: "Edição de arquivo", busca: "Busca", web: "Web",
  navegador: "Navegador do bot", computador: "Computador", subagente: "Subagente", quadro: "Quadro", linear: "Linear",
  github: "GitHub", colega: "Mensagem", tarefas: "Lista de tarefas", app: "App conectado", outro: "Ferramenta",
};

const TERMINAL = /^(Bash|BashOutput|KillShell|KillBash|Monitor|TaskStop|shell|local_shell|exec_command|unified_exec)$|(^|_)terminal$/;
const LEU = /^(Read|NotebookRead|view_image|LS)$|(^|_)ler_arquivo$|(^|_)arquivos$|(^|_)ler_texto$/;
const EDITOU = /^(Write|Edit|MultiEdit|NotebookEdit|apply_patch)$|(^|_)gravar_(arquivo|texto)$/;
const BUSCA = /^(Grep|Glob|ToolSearch)$|^(buscar_|apps_buscar)/;
const WEB = /^(WebSearch|WebFetch|web_search)$/;
const SUBAGENTE = /^(Agent|Task|spawn_agent)$/;
const TAREFAS = /^(TaskCreate|TaskUpdate|TaskList|TaskGet|TodoWrite)$/;
const COLEGA = /^(pedir_a_bot|responder_pedido|avisar_pessoa|pedir_a_pessoa|mandar_para_frente)$|(^|__)(SLACK_SEND_MESSAGE|SLACK_SCHEDULE_MESSAGE|GMAIL_SEND_EMAIL)/i;

/** O tipo pelo nome da ferramenta (o curto: a nativa como veio, a MCP sem `mcp__servidor__`). */
function tipoPeloNome(f: string): TipoDoPasso | null {
  if (TERMINAL.test(f)) return "terminal";
  if (EDITOU.test(f)) return "editou";
  if (LEU.test(f)) return "leu";
  if (WEB.test(f)) return "web";
  if (SUBAGENTE.test(f)) return "subagente";
  if (TAREFAS.test(f)) return "tarefas";
  if (COLEGA.test(f)) return "colega";
  if (f.startsWith("navegador_") || /^navegador__/.test(f)) return "navegador";
  if (f.startsWith("computador_") || f.startsWith("seu_computador_")) return "computador";
  if (/(^|_)quadro$|^gerir_quadro/.test(f)) return "quadro";
  if (/^linear(__|_)/i.test(f)) return "linear";
  if (/^github(_mcp)?(__|_)/i.test(f)) return "github";
  if (BUSCA.test(f)) return "busca";
  if (/__/.test(f)) return "app";
  return null;
}

/** Sem o nome (o app antigo, o frame sem `ferramenta`): o tipo pelo rótulo do domínio (src/domain/rotulo-ferramenta.ts). */
function tipoPeloRotulo(r: string): TipoDoPasso | null {
  if (/^(Rodou um comando|Leu a saída de um comando|Acompanhou um processo|Parou um processo)/.test(r)) return "terminal";
  if (/^(Editou|Escreveu) /.test(r)) return "editou";
  if (/^(Leu um arquivo|Viu uma imagem)/.test(r)) return "leu";
  if (/^(Abriu uma página|Pesquisou na web)/.test(r)) return "web";
  if (/^Procurou|^Buscou/.test(r)) return "busca";
  if (/^Chamou um subagente/.test(r)) return "subagente";
  if (/^Organizou as tarefas/.test(r)) return "tarefas";
  if (/^Usou o navegador/.test(r)) return "navegador";
  if (/^Usou (o|seu) computador/.test(r)) return "computador";
  if (/^(Consultou|Alterou) Linear/.test(r)) return "linear";
  if (/^(Consultou|Alterou) Github/i.test(r)) return "github";
  if (/^(Consultou|Alterou) /.test(r)) return "app";
  return null;
}

export function tipoDoPasso(p: Pick<PassoNaLinha, "rotulo"> & Partial<Pick<PassoNaLinha, "classe" | "ferramenta">>): TipoDoPasso {
  const pelo = (p.ferramenta ? tipoPeloNome(p.ferramenta) : null) ?? tipoPeloRotulo(p.rotulo);
  if (pelo) return pelo;
  switch (p.classe) {
    case "comando": return "terminal";
    case "arquivo": return "leu";
    case "busca": return "busca";
    case "app": return "app";
    default: return "outro";
  }
}

/**
 * O resumo é a descrição humana que o bot escreveu (o `description` do Bash, o do subagente) e não o argumento técnico
 * (um comando, um caminho, uma busca)? Começa por maiúscula, tem espaço e não tem cara de comando (barra, $, pipe, =).
 * Só vale para os tipos em que o resumo pode ser descrição: arquivo e busca já dizem o nome/termo, que é o útil.
 */
export function resumoEhDescricao(p: Pick<PassoNaLinha, "resumo">, tipo: TipoDoPasso): boolean {
  const r = p.resumo?.trim() ?? "";
  if (!r || tipo === "leu" || tipo === "editou" || tipo === "busca" || tipo === "web") return false;
  return /^\p{Lu}/u.test(r) && /\s/.test(r) && !/^[\p{Lu}_]+=|[|;&$`<>]|^\S*\//u.test(r);
}

/** A frase do detalhe de quem falhou. A saída nunca sai da máquina (ADR-165): o texto do erro fica lá. */
export const TEXTO_DO_ERRO = "Esta chamada deu erro. O texto do erro fica na máquina onde o bot roda (a saída das ferramentas não sai dela); o passo seguinte ou a fala do bot contam o que ele fez a respeito.";

/** Uma linha de passo: <details> com o ícone do tipo, o rótulo e a seta; aberto, o detalhe técnico. */
export function linhaDoPasso(p: PassoNaLinha): string {
  const tipo = tipoDoPasso(p);
  const descricao = resumoEhDescricao(p, tipo);
  const principal = descricao ? p.resumo!.trim() : p.rotulo;
  const secundario = !descricao && p.resumo ? `<span class="tk-passo-res">${esc(p.resumo)}</span>` : "";
  const ic = p.falhou ? ICONE_FALHOU : ICONE_DO_TIPO[tipo];
  // NOD-523 (Gil): no erro, só o " · falhou" e o "!" ficam em vermelho; o rótulo segue cinza. O leitor de tela ouve "(falhou)".
  const falhou = p.falhou ? '<span class="tk-passo-falhou" aria-hidden="true">· falhou</span><span class="sr-only"> (falhou)</span>' : "";
  const meta = [esc(p.rotulo), p.ferramenta ? `<code>${esc(p.ferramenta)}</code>` : esc(NOME_DO_TIPO[tipo]), p.em ? esc(hora(p.em)) : ""].filter(Boolean).join(" · ");
  const arg = p.resumo && !descricao ? `<div class="tk-passo-arg"><code>${esc(p.resumo)}</code></div>` : "";
  const erro = p.falhou ? `<div class="tk-passo-erro">${esc(TEXTO_DO_ERRO)}</div>` : "";
  return `<details class="tk-passo${p.falhou ? " falhou" : ""}" data-tipo="${tipo}" role="listitem"><summary class="tk-passo-cab"><span class="tk-passo-ic">${ic}</span><span class="tk-passo-rot">${esc(principal)}</span>${secundario}${falhou}<span class="tk-passo-seta" aria-hidden="true"></span></summary><div class="tk-passo-det"><div class="tk-passo-meta">${meta}</div>${arg}${erro}</div></details>`;
}

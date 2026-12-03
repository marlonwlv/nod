import type { SeletorDto } from "../../src/contracts/workspace-time.ts";
import { esc } from "../lib/render.ts";
import { contaAtual, conviteVale, gere, nomeDoWorkspace, PREFIXO_ENDERECO, textoDosPedidos, workspaceAtual } from "../lib/workspaces.ts";

/**
 * ADA-252 (ADR-201, Paper 00-componentes 05–09, 11, 13, 15, 21–25): o topo da barra com o nome do workspace e o seletor.
 * Só HTML: os cliques vão por `data-ws` (o que fazer) e são lidos por web/lib/seletor-workspace-na-tela.ts, que é dono do
 * menu (o `<dialog>` no computador, a folha de baixo no celular). Fora do registro de `data-act` do main de propósito: o
 * seletor vive fora das regiões redesenhadas.
 */

const ic = (corpo: string, tamanho = 16): string =>
  `<svg class="ws-ic" width="${tamanho}" height="${tamanho}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${corpo}</svg>`;
export const ICONES_WS = {
  envelope: ic('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 6.5 8.5 6.5 8.5-6.5"/>'),
  pessoas: ic('<circle cx="9" cy="8" r="3.2"/><path d="M3 20c.6-3.4 3-5.3 6-5.3s5.4 1.9 6 5.3"/><path d="M16 4.9a3.2 3.2 0 0 1 0 6.2"/><path d="M18 14.9c1.6.7 2.7 2.4 3 5.1"/>'),
  ajustes: ic('<circle cx="12" cy="12" r="3"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/>'),
  mais: ic('<path d="M12 5v14M5 12h14"/>'),
  conta: ic('<circle cx="9" cy="8" r="3.4"/><path d="M3 20c.7-3.4 3.2-5.4 6-5.4 1.4 0 2.7.5 3.8 1.4"/><path d="M18 14v6M15 17h6"/>'),
  marca: ic('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  chevron: ic('<path d="M7 10l5 5 5-5"/>', 14),
};

/** O botão do topo da barra (05, 13, 15, 21; no celular 23): o nome (cortado em 150 px pelo CSS), o ponto âmbar e o ⌄. */
export function htmlTopoDoWorkspace(o: { nome: string; ponto: boolean; aberto: boolean; trocando: boolean }): string {
  const ponto = o.ponto ? '<i class="ws-ponto" aria-hidden="true"></i>' : "";
  const rotulo = `Workspace ${o.nome}${o.ponto ? ", tem convite ou pedido esperando" : ""}${o.trocando ? ", abrindo" : ""}. Trocar de workspace`;
  return `<button type="button" class="ws-topo" data-act="ws-seletor" aria-haspopup="menu" aria-expanded="${o.aberto}" aria-label="${esc(rotulo)}" title="${esc(o.nome)}"><span class="ws-topo-nome">${esc(o.nome)}</span>${ponto}${ICONES_WS.chevron}</button>`;
}

const item = (ws: string, icone: string, nome: string, dados = ""): string =>
  `<button type="button" role="menuitem" class="ws-item" data-ws="${ws}"${dados}>${icone}<span class="ws-item-nome">${esc(nome)}</span></button>`;

export type OpcoesDoSeletor = { agora: number; ocupado: string | null; trocando: string | null };

/**
 * O seletor aberto (06 dono/admin, 07 membro, 08 no Pessoal, 09 duas contas, 22 com convite). Em cima, o que é do
 * workspace aberto (Convidar e Pessoas só para quem gere; Ajustes para todos); no meio, cada conta com o e-mail em cinza
 * e os workspaces dela (✓ no atual, "1 pedido" em âmbar); a conta guardada que caiu fica cinza com "Entrar de novo"
 * (11); embaixo, os convites da conta desta aba (Recusar / Entrar; o do domínio só Entrar), Criar e Adicionar conta.
 */
export function htmlSeletor(s: SeletorDto, o: OpcoesDoSeletor): string {
  const atual = workspaceAtual(s);
  const gestao = !!atual && !atual.pessoal && gere(atual.papel);
  const topo = [
    gestao ? item("convidar", ICONES_WS.envelope, "Convidar pessoas") : "",
    gestao ? item("pessoas", ICONES_WS.pessoas, "Pessoas") : "",
    item("ajustes", ICONES_WS.ajustes, "Ajustes", atual ? ` data-pessoal="${atual.pessoal}"` : ""),
  ].join("");
  const contas = s.contas.map((c) => {
    const cab = `<div class="ws-conta" role="presentation">${esc(c.email)}</div>`;
    if (c.expirada) {
      return `${cab}<button type="button" role="menuitem" class="ws-item ws-expirada" data-ws="entrar-de-novo" data-conta="${esc(c.email)}" aria-label="A sessão de ${esc(c.email)} expirou. Entrar de novo"><span class="ws-item-nome">Sessão expirada</span><span class="ws-item-fim">Entrar de novo</span></button>`;
    }
    if (!c.workspaces.length) {
      return `${cab}<button type="button" role="menuitem" class="ws-item ws-vazio" data-ws="criar"><span class="ws-item-nome">Nenhum workspace ainda</span><span class="ws-item-fim">Criar</span></button>`;
    }
    const linhas = c.workspaces.map((w) => {
      const nome = nomeDoWorkspace(w);
      const marcado = c.atual && w.atual;
      const indo = o.trocando === w.tenantId;
      const pedidos = w.pedidos > 0 ? `<span class="ws-item-fim ws-pedidos">${esc(textoDosPedidos(w.pedidos))}</span>` : "";
      const fim = `${pedidos}${marcado ? ICONES_WS.marca : indo ? '<span class="ws-anel-mini" aria-hidden="true"></span>' : ""}`;
      const conta = c.atual ? "" : ` data-conta="${esc(c.email)}"`;
      const extra = w.pedidos > 0 ? `, ${textoDosPedidos(w.pedidos)}` : "";
      return `<button type="button" role="menuitemradio" aria-checked="${marcado}" class="ws-item ws-workspace" data-ws="trocar" data-tenant="${esc(w.tenantId)}" data-nome="${esc(nome)}"${conta} aria-label="${esc(`${nome}${c.atual ? "" : ` (${c.email})`}${extra}`)}"><span class="ws-item-nome">${esc(nome)}</span>${fim}</button>`;
    }).join("");
    return `${cab}${linhas}`;
  }).join('<hr class="ws-sep">');
  const convites = (contaAtual(s)?.convites ?? []).filter((c) => conviteVale(c, o.agora)).map((c) => {
    const ocupado = o.ocupado === c.id ? " disabled" : "";
    const recusar = c.origem === "dominio" ? "" : `<button type="button" role="menuitem" class="ws-convite-bt ws-recusar" data-ws="recusar" data-convite="${esc(c.id)}"${ocupado} aria-label="Recusar o convite para ${esc(c.workspace)}">Recusar</button>`;
    const titulo = c.origem === "dominio" ? `Entrar no ${c.workspace}` : `Convite para ${c.workspace}`;
    return `<div class="ws-convite" role="group" aria-label="${esc(titulo)}"><span class="ws-convite-tit"><i class="ws-ponto" aria-hidden="true"></i><span>${esc(titulo)}</span></span><span class="ws-convite-acoes">${recusar}<button type="button" role="menuitem" class="ws-convite-bt ws-entrar" data-ws="entrar" data-convite="${esc(c.id)}" data-nome="${esc(c.workspace)}"${ocupado} aria-label="Entrar no ${esc(c.workspace)}">Entrar</button></span></div>`;
  }).join("");
  const fim = `${convites}${item("criar", ICONES_WS.mais, "Criar workspace")}${s.podeAdicionarConta ? item("adicionar-conta", ICONES_WS.conta, "Adicionar conta") : ""}`;
  return `<div class="ws-seletor" role="menu" aria-label="Workspaces" tabindex="-1">${topo}<hr class="ws-sep">${contas}<hr class="ws-sep">${fim}</div>`;
}

/** O seletor antes de o servidor responder (ou quando a leitura falhou). */
export function htmlSeletorSemDados(falhou: boolean): string {
  const corpo = falhou
    ? `<p class="ws-nota" role="status">Não deu para carregar os workspaces.</p><button type="button" role="menuitem" class="ws-item" data-ws="reler"><span class="ws-item-nome">Tentar de novo</span></button>`
    : '<p class="ws-nota" role="status">Carregando…</p>';
  return `<div class="ws-seletor" role="menu" aria-label="Workspaces" tabindex="-1">${corpo}</div>`;
}

// ------------------------------------------------------------------------------------------ criar workspace (249)

export type FormCriar = {
  nome: string;
  endereco: string;
  /** A pessoa mexeu no endereço: o nome não o sugere mais. */
  enderecoEditado: boolean;
  conferido: { endereco: string; problema: "formato" | "reservado" | "em_uso" | null } | null;
  criando: boolean;
  erro: string | null;
};

export const FORM_CRIAR_VAZIO: FormCriar = { nome: "", endereco: "", enderecoEditado: false, conferido: null, criando: false, erro: null };

/** Paper 249 J1-3 e J1-4: a frase do endereço na própria linha. */
export function fraseDoEndereco(p: "formato" | "reservado" | "em_uso" | null, endereco: string): string | null {
  if (p === "em_uso") return `${PREFIXO_ENDERECO}${endereco} já está em uso. Tente outro.`;
  if (p === "reservado") return `${PREFIXO_ENDERECO}${endereco} é reservado do nod. Tente outro.`;
  if (p === "formato") return "Use de 3 a 40 letras minúsculas, números ou hífen, sem hífen nas pontas.";
  return null;
}

/** O endereço que o nome sugere (o mesmo jeito do servidor: sem acento, minúsculas, hífen no lugar do resto). */
export function enderecoDoNome(nome: string): string {
  return nome.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "");
}

/** O rótulo do botão do Criar: "Criando…" em voo; depois de falhar, "Tentar de novo" (Paper 249 J1-5). */
export const rotuloDoCriar = (f: Pick<FormCriar, "criando" | "erro">): string => (f.criando ? "Criando…" : f.erro ? "Tentar de novo" : "Criar");

/** O que o pé diz quando a criação falhou (249 J1-5): o ⓘ vermelho e a frase curta, à esquerda dos botões. */
export const htmlFalhaDoCriar = (erro: string | null): string => (erro ? `${ic('<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/>', 14)}<span>${esc(erro)}</span>` : "");

/** O formulário do Criar (03–06): Nome e Endereço, com o erro do endereço na linha e o da criação no pé. */
export function htmlCriarWorkspace(f: FormCriar): string {
  const problema = f.conferido && f.conferido.endereco === f.endereco ? f.conferido.problema : null;
  const fraseEnd = fraseDoEndereco(problema, f.endereco);
  const pronto = f.nome.trim() !== "" && f.endereco !== "" && problema === null && !f.criando;
  return `<form class="ws-criar" data-ws-form="criar" novalidate>
    <div class="ws-criar-cab"><h2 id="ws-criar-titulo">Criar workspace</h2><button type="button" class="ws-fechar" data-ws="fechar" aria-label="Fechar">${ic('<path d="M6 6l12 12M18 6L6 18"/>')}</button></div>
    <div class="ws-criar-corpo">
      <label class="ws-campo"><span>Nome</span><input name="nome" data-ws-campo="nome" autocomplete="off" maxlength="60" value="${esc(f.nome)}" required /></label>
      <label class="ws-campo"><span>Endereço</span><span class="ws-endereco${fraseEnd ? " ws-com-erro" : ""}"><span class="ws-prefixo" aria-hidden="true">${esc(PREFIXO_ENDERECO)}</span><input name="endereco" data-ws-campo="endereco" autocomplete="off" spellcheck="false" maxlength="40" value="${esc(f.endereco)}" aria-label="Endereço: ${esc(PREFIXO_ENDERECO)}" aria-invalid="${fraseEnd ? "true" : "false"}"${fraseEnd ? ' aria-describedby="ws-criar-endereco-erro"' : ""} /></span></label>
      <p class="ws-erro-linha" id="ws-criar-endereco-erro" role="status">${fraseEnd ? esc(fraseEnd) : ""}</p>
    </div>
    <div class="ws-criar-pe"><p class="ws-criar-falhou" role="alert">${htmlFalhaDoCriar(f.erro)}</p><button type="button" class="bt" data-ws="fechar">Cancelar</button><button type="submit" class="bt pri"${pronto ? "" : " disabled"}>${rotuloDoCriar(f)}</button></div>
  </form>`;
}

// ------------------------------------------------------------------------------------------ tela de entrar (255 J1-2)

/** Na tela de entrar, as contas que este navegador guarda: "Voltar para <e-mail>" (a primeira conta continua). */
export function htmlVoltarParaContas(contas: readonly string[], voltando: { conta: string | null; erro: string | null } | undefined): string {
  if (!contas.length) return "";
  const botoes = contas.map((c) => `<button type="button" class="bt" data-act="ws-voltar-conta" data-conta="${esc(c)}"${voltando?.conta ? " disabled" : ""}>${voltando?.conta === c ? "Voltando…" : `Voltar para ${esc(c)}`}</button>`).join("");
  return `<div class="ws-voltar-contas" role="group" aria-label="Contas neste navegador">${botoes}${voltando?.erro ? `<p class="ws-erro" role="alert">${esc(voltando.erro)}</p>` : ""}<p class="ws-voltar-nota">Ou entre com outra conta:</p></div>`;
}

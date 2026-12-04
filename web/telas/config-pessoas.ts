import type { ConviteDto, LinkDto, MembroDto, PapelDto, WorkspaceAtualDto } from "../../src/contracts/workspace-time.ts";
import { ICONE } from "../lib/icones.ts";
import { grupoConfig, itemMenu, linhaConfig, menuLinha, seletorLinha } from "../lib/linha-config.ts";
import type { TelaPessoas } from "../lib/pessoas-workspace.ts";
import { esc } from "../lib/render.ts";
import { DIAS_DO_LINK, gere, htmlAvatarDaPessoa, LIMITES_DO_LINK, nomeDaPessoa, PREFIXO_ENDERECO } from "../lib/workspaces.ts";
import { fraseDoEndereco } from "./seletor-workspace.ts";

/**
 * ADA-252: Configurações › Pessoas (Paper 254 J1-1, 250 J1-2/J1-4/J2-1/J3-2) e › Workspace (274, sem tela no Paper: segue
 * o padrão da 01 — a linha única das Configurações, o "…" e o seletor nativo). Só HTML; o estado é de
 * web/lib/pessoas-workspace.ts e as ações vão por `data-act`/`data-form`/`data-act-change` com o prefixo `wsp-`.
 */

const DIA_MS = 86_400_000;
const ROTULO: Record<PapelDto, string> = { dono: "Dono", admin: "Admin", membro: "Membro" };
const O_QUE_PODE = { membro: "Usa os próprios bots e vê quem está no workspace.", admin: "Também convida, muda papéis e remove pessoas." } as const;

const inicioDoDia = (ms: number): number => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** "8 de dezembro". */
export const diaPorExtenso = (ms: number): string => new Date(ms).toLocaleDateString("pt-BR", { day: "numeric", month: "long" });
/** "hoje", "ontem", "há 3 dias". */
export function haQuantoTempo(ms: number, agora: number): string {
  const dias = Math.round((inicioDoDia(agora) - inicioDoDia(ms)) / DIA_MS);
  if (dias <= 0) return "hoje";
  if (dias === 1) return "ontem";
  return `há ${dias} dias`;
}
/**
 * "entrou hoje", "entrou em 10 de novembro" — também do dono: o Paper (254 J1-1) diz "criou o Leapy em 3 nov", mas depois
 * de passar a posse o dono pode não ter criado, e a data é de quando ele entrou.
 */
function quandoEntrou(ms: number, agora: number): string {
  const dias = Math.round((inicioDoDia(agora) - inicioDoDia(ms)) / DIA_MS);
  return dias <= 0 ? "entrou hoje" : dias === 1 ? "entrou ontem" : `entrou em ${diaPorExtenso(ms)}`;
}

const inicial = (texto: string): string => (texto.trim()[0] ?? "?").toUpperCase();
/** "Bia" de "Bia Souza": o botão diz quem sai (Paper 254 J1-4). */
const primeiroNome = (nome: string): string => nome.trim().split(/\s+/)[0] || nome;
/**
 * A01 (Paper 254 J1-1): o avatar da linha é a inicial REAL da pessoa na cor dela (a mesma em toda tela), nunca o "V" do
 * nome provisório "Você": sem nome, vale o e-mail.
 */
const avatar = (m: MembroDto): string => htmlAvatarDaPessoa({ nome: m.nome, email: m.email, chave: m.email ?? m.pessoaId });
/** O nome na linha: o da pessoa; sem nome ("Você"), a parte do e-mail. */
const nomeDe = (m: MembroDto): string => nomeDaPessoa(m.nome, m.email);
const avatarConvite = (email: string): string => `<span class="wsp-av wsp-av-convite" aria-hidden="true">${esc(inicial(email))}</span>`;
const botaoTexto = (acao: string, rotulo: string, extra: { dados?: Record<string, string>; classe?: string; desabilitado?: boolean; aria?: string } = {}): string =>
  `<button type="button" class="bt ${extra.classe ?? "sm"}" data-act="${acao}"${Object.entries(extra.dados ?? {}).map(([k, v]) => ` data-${k}="${esc(v)}"`).join("")}${extra.desabilitado ? " disabled" : ""}${extra.aria ? ` aria-label="${esc(extra.aria)}"` : ""}>${esc(rotulo)}</button>`;

/**
 * O cabeçalho (Paper 254 J1-1): o título, "Leapy · 3 pessoas" e, em Pessoas para quem gere, Histórico em texto e Convidar
 * em pílula (A04: o convite abre por aqui). Convidando (250 J1-2), Convidar some e fica o Cancelar que volta à lista.
 */
function cabecalho(d: WorkspaceAtualDto, t: TelaPessoas, titulo: string): string {
  const n = d.membros.length;
  const gestao = gere(d.papel) && !d.pessoal;
  const acoes = titulo === "Pessoas" && gestao
    ? `<span class="wsp-cab-acoes">${t.convidando
      ? botaoTexto("wsp-convidar-fechar", "Cancelar", { classe: "sm fantasma wsp-texto" })
      : botaoTexto("wsp-historico", t.historico ? "Fechar histórico" : "Histórico", { classe: "sm fantasma wsp-texto" }) + botaoTexto("wsp-convidar-abrir", "Convidar", { classe: "sm" })}</span>`
    : "";
  return `<div class="wsp-cab"><div><h2>${esc(titulo)}</h2><p class="intro">${esc(d.nome)} · ${n} ${n === 1 ? "pessoa" : "pessoas"}</p></div>${acoes}</div>`;
}

/**
 * M02 (Paper 254 J1-4): a confirmação do DS mora embaixo da própria linha — a caixa cinza com a pergunta, o que acontece e,
 * à direita, Cancelar em texto e a ação destrutiva em pílula com o texto vermelho.
 */
function caixaDeConfirmar(o: { rotulo: string; pergunta: string; explica: string; extra?: string; cancelar: string; confirmar: { acao: string; texto: string; dados?: Record<string, string>; perigo?: boolean; tipo?: "submit" }; ocupado: boolean }): string {
  const botao = o.confirmar.tipo === "submit"
    ? `<button type="submit" class="bt sm ${o.confirmar.perigo === false ? "pri" : "perigo"}"${o.ocupado ? " disabled" : ""}>${esc(o.confirmar.texto)}</button>`
    : botaoTexto(o.confirmar.acao, o.confirmar.texto, { dados: o.confirmar.dados ?? {}, classe: `sm ${o.confirmar.perigo === false ? "pri" : "perigo"}`, desabilitado: o.ocupado });
  return `<div class="wsp-confirma-caixa" role="group" aria-label="${esc(o.rotulo)}"><div class="wsp-confirma-txt"><b>${esc(o.pergunta)}</b><small>${esc(o.explica)}</small></div>${o.extra ?? ""}<div class="wsp-confirma-acoes">${botaoTexto(o.cancelar, "Cancelar", { classe: "sm fantasma wsp-texto" })}${botao}</div></div>`;
}

const aviso = (t: TelaPessoas): string => (t.aviso ? `<p class="wsp-aviso" role="alert">${esc(t.aviso)}</p>` : "");

/** O campo dos e-mails, o papel e Convidar (250 J1-2/J1-3), com o que não foi na própria linha embaixo (J4). */
function campoDeConvite(t: TelaPessoas): string {
  const papel = seletorLinha({ tipo: "seletor", acao: "wsp-papel-convite", rotulo: "Papel de quem você convida", opcoes: [{ valor: "membro", rotulo: "Membro", selecionado: t.papelConvite === "membro" }, { valor: "admin", rotulo: "Admin", selecionado: t.papelConvite === "admin" }] });
  const resultados = t.resultados.length
    ? `<ul class="wsp-resultados" role="status">${t.resultados.map((r) => `<li><span><b>${esc(r.email)}</b> ${esc(r.frase)}</span>${botaoTexto("wsp-tirar-resultado", "OK", { dados: { email: r.email }, classe: "sm fantasma", aria: `Tirar o aviso de ${r.email}` })}</li>`).join("")}</ul>`
    : "";
  return `<form class="wsp-convidar" data-form="wsp-convidar" novalidate>
    <label class="wsp-campo-emails"><span class="sr-only">E-mails para convidar</span><input id="wsp-emails" name="emails" type="text" inputmode="email" autocomplete="off" spellcheck="false" data-manter-foco="wsp-emails" placeholder="Digite ou cole e-mails" value="${esc(t.campo)}" />${papel}</label>
    <button type="submit" class="bt pri sm"${t.enviando ? " disabled" : ""}>${t.enviando ? "Convidando…" : "Convidar"}</button>
  </form>
  <p class="wsp-papel-nota">${esc(O_QUE_PODE[t.papelConvite])}</p>
  ${resultados}`;
}

function linhaDoConvite(c: ConviteDto, t: TelaPessoas, agora: number): string {
  const novo = t.novos.includes(c.email) && !c.vencido;
  const quando = c.reenviadoEm ? `reenviado ${haQuantoTempo(c.reenviadoEm, agora)}` : novo ? "enviado agora" : `enviado ${haQuantoTempo(c.criadoEm, agora)}`;
  const validade = c.vencido ? `venceu em ${diaPorExtenso(c.expiraEm)}` : `vale até ${diaPorExtenso(c.expiraEm)}`;
  const pedido = c.pedido ? ' · <span class="wsp-pedido">pediu um convite novo</span>' : "";
  const detalheHtml = `${novo ? '<i class="wsp-novo" aria-hidden="true"></i>' : ""}${esc(`${ROTULO[c.papel]} · ${quando} · ${validade}`)}${pedido}`;
  const id = `convite:${c.id}`;
  const itens = itemMenu("wsp-reenviar", ICONE.relogio, c.vencido || c.pedido ? "Renovar e reenviar" : "Reenviar convite", { dados: { id: c.id } })
    + itemMenu("wsp-cancelar-convite", ICONE.lixo, "Cancelar convite", { dados: { id: c.id }, perigo: true });
  return linhaConfig({ titulo: c.email, detalheHtml, icone: avatarConvite(c.email), classe: `wsp-convite${c.vencido ? " wsp-vencido" : ""}`, controle: { tipo: "menu", acao: "wsp-menu", aberto: t.menu === id, rotulo: `o convite de ${c.email}`, itens, dados: { id } } });
}

function linhaCancelada(c: ConviteDto): string {
  return linhaConfig({ titulo: c.email, detalhe: "Convite cancelado", icone: avatarConvite(c.email), classe: "wsp-convite wsp-cancelado", controle: { tipo: "html", html: botaoTexto("wsp-desfazer-convite", "Desfazer", { dados: { id: c.id }, aria: `Desfazer o cancelamento do convite de ${c.email}` }) } });
}

const ICONE_COPIADO = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>';

/** "Ninguém entrou ainda · vale até 8 de dezembro" (Paper 250 J2-2); com gente, quantos de quantos. */
export function detalheDoLink(l: Pick<LinkDto, "expiraEm" | "usos" | "limite">, agora: number): string {
  const resta = Math.max(0, Math.ceil((l.expiraEm - agora) / DIA_MS));
  const quem = l.usos === 0 ? "Ninguém entrou ainda" : `Entraram ${l.usos} de ${l.limite} ${l.limite === 1 ? "pessoa" : "pessoas"}`;
  return `${quem} · vale até ${diaPorExtenso(l.expiraEm)}${resta <= 1 ? " (vence logo)" : ""}`;
}

/** O link de convite (250 J2): desligado → Criar link; o formulário (validade e limite); ligado → Copiar e Desligar. */
function linhaDoLink(d: WorkspaceAtualDto, t: TelaPessoas, agora: number): string {
  const ic = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2.2-2.2a2.6 2.6 0 0 0-3.7-3.7l-.8.8"/><path d="M9.2 6.8a2.6 2.6 0 0 0-3.7 0L3.3 9a2.6 2.6 0 0 0 3.7 3.7l.8-.8"/></svg>';
  if (t.linkForm) {
    const f = t.linkForm;
    const dias = seletorLinha({ tipo: "seletor", acao: "wsp-link-dias", rotulo: "Vale por", opcoes: DIAS_DO_LINK.map((n) => ({ valor: String(n), rotulo: n === 1 ? "1 dia" : `${n} dias`, selecionado: n === f.dias })) });
    const limite = seletorLinha({ tipo: "seletor", acao: "wsp-link-limite", rotulo: "Até quantas pessoas", opcoes: LIMITES_DO_LINK.map((n) => ({ valor: String(n), rotulo: n === 1 ? "1 pessoa" : `${n} pessoas`, selecionado: n === f.limite })) });
    return `<div class="lc-linha wsp-link-form"><span class="lc-ic" aria-hidden="true">${ic}</span><span class="lc-txt"><b>Link de convite</b><small>Quem entrar por ele entra como Membro</small>
      <span class="wsp-link-escolhas"><span>Vale por</span>${dias}<span>até</span>${limite}</span>
      <span class="wsp-acoes-linha">${botaoTexto("wsp-link-cancelar", "Cancelar", { classe: "sm fantasma" })}${botaoTexto("wsp-link-criar", "Criar link", { classe: "sm pri", desabilitado: t.ocupado })}</span></span></div>`;
  }
  const l = d.link;
  if (!l) return linhaConfig({ titulo: "Link de convite", detalhe: "Desligado · quem tiver o link entra sem convite por e-mail", icone: ic, controle: { tipo: "html", html: botaoTexto("wsp-link-abrir", "Criar link") } });
  if (l.vencido || l.usos >= l.limite) {
    const porque = l.vencido ? `Venceu em ${diaPorExtenso(l.expiraEm)}` : `Já entraram ${l.usos} de ${l.limite} pessoas`;
    return linhaConfig({ titulo: "Link de convite", detalhe: `${porque} · ninguém mais entra por ele`, icone: ic, controle: { tipo: "html", html: botaoTexto("wsp-link-abrir", "Criar outro") } });
  }
  // M01 (Paper 250 J2-2): o cartão diz o link (o título), uma linha curta (quem entrou e até quando) e tem UMA ação
  // primária, Copiar link; Desligar fica em texto, embaixo, longe do Copiar.
  const detalhe = detalheDoLink(l, agora);
  // 250 J2-2: copiado, o botão vira "✓ Copiado" em verde, sem a caixa (um clique copia de novo).
  const botaoCopiar = t.copiado
    ? `<button type="button" class="bt sm wsp-copiado" data-act="wsp-link-copiar">${ICONE_COPIADO}Copiado</button>`
    : botaoTexto("wsp-link-copiar", "Copiar link", { classe: "sm pri" });
  const curto = l.url.replace(/^https?:\/\//, "");
  const desligar = `<p class="wsp-link-pe">${botaoTexto("wsp-link-desligar", "Desligar link", { classe: "sm fantasma wsp-texto" })}</p>`;
  return `${linhaConfig({ titulo: curto, detalhe, icone: ic, classe: "wsp-link", controle: { tipo: "html", html: botaoCopiar } })}${desligar}${t.copiado ? '<p class="sr-only" role="status">Link copiado</p>' : ""}`;
}

/** A linha de uma pessoa: o papel (seletor só para quem gere; ninguém muda o dono) e o "…" (Remover, Passar a posse). */
function linhaDoMembro(m: MembroDto, d: WorkspaceAtualDto, t: TelaPessoas, agora: number): string {
  const gestao = gere(d.papel) && !d.pessoal;
  const nome = nomeDe(m);
  const detalhe = [m.email, quandoEntrou(m.entrouEm, agora)].filter(Boolean).join(" · ");
  const base = { titulo: nome, ...(m.voce ? { selo: "você" } : {}), detalhe, icone: avatar(m), classe: `wsp-membro${m.voce ? " wsp-voce" : ""}` };
  // M02: remover e passar a posse confirmam embaixo da própria linha, que continua à vista (254 J1-4, J4-2).
  const confirmar = t.removendo === m.pessoaId
    ? caixaDeConfirmar({ rotulo: `Remover ${nome}`, pergunta: `Remover ${primeiroNome(nome)} do ${d.nome}?`, explica: `${primeiroNome(nome)} perde o acesso na hora; para voltar, precisa de um convite novo. Os bots vão junto para o Pessoal.`, cancelar: "wsp-remover-nao", confirmar: { acao: "wsp-remover-sim", texto: `Remover ${primeiroNome(nome)}`, dados: { id: m.pessoaId } }, ocupado: t.ocupado })
    : t.posse === m.pessoaId
      ? caixaDeConfirmar({ rotulo: `Passar a posse para ${nome}`, pergunta: `Passar a posse para ${primeiroNome(nome)}?`, explica: `${primeiroNome(nome)} vira dono do ${d.nome} e você vira admin.`, cancelar: "wsp-posse-nao", confirmar: { acao: "wsp-posse-sim", texto: "Passar a posse", dados: { id: m.pessoaId }, perigo: false }, ocupado: t.ocupado })
      : "";
  const muda = gestao && m.papel !== "dono" && !m.voce;
  const papel = muda
    ? seletorLinha({ tipo: "seletor", acao: "wsp-papel", rotulo: `Papel de ${nome}`, opcoes: [{ valor: "membro", rotulo: "Membro", selecionado: m.papel === "membro" }, { valor: "admin", rotulo: "Admin", selecionado: m.papel === "admin" }], dados: { id: m.pessoaId } })
    : `<span class="wsp-papel">${ROTULO[m.papel]}</span>`;
  const itens = [
    d.papel === "dono" && !m.voce ? itemMenu("wsp-posse", ICONE.pessoa, "Passar a posse", { dados: { id: m.pessoaId } }) : "",
    gestao && m.papel !== "dono" && !m.voce ? itemMenu("wsp-remover", ICONE.lixo, `Remover do ${d.nome}`, { dados: { id: m.pessoaId }, perigo: true }) : "",
  ].join("");
  const id = `membro:${m.pessoaId}`;
  const menu = itens ? menuLinha({ tipo: "menu", acao: "wsp-menu", aberto: t.menu === id, rotulo: nome, itens, dados: { id } }) : "";
  const linha = linhaConfig({ ...base, controle: { tipo: "html", html: `${papel}${menu}` } });
  return confirmar ? `<div class="wsp-com-confirma">${linha}${confirmar}</div>` : linha;
}

/** O rodapé "Sair do <workspace>" (254 J3): o dono escolhe quem fica; sozinho, a tela diz que precisa excluir. */
function rodapeSair(d: WorkspaceAtualDto, t: TelaPessoas): string {
  const outros = d.membros.filter((m) => !m.voce);
  const titulo = `Sair do ${d.nome}`;
  if (!outros.length) {
    const acao = d.papel === "dono" ? botaoTexto("secao-espaco", "Abrir Geral", { dados: { secao: "workspace" } }) : "";
    return grupoConfig(null, [linhaConfig({ titulo, detalhe: "Você é a única pessoa aqui. Para sair, exclua o workspace em Geral.", controle: { tipo: "html", html: acao } })]);
  }
  if (!t.sair) {
    const detalhe = d.papel === "dono" ? `Antes de sair, você escolhe quem fica com o ${d.nome}.` : "Seus bots vão com você para o seu Pessoal.";
    return grupoConfig(null, [linhaConfig({ titulo, detalhe, controle: { tipo: "html", html: botaoTexto("wsp-sair-abrir", "Sair…") } })]);
  }
  const escolha = d.papel === "dono"
    ? `<label class="wsp-sucessor"><span>Quem fica com o ${esc(d.nome)}</span>${seletorLinha({ tipo: "seletor", acao: "wsp-sucessor", rotulo: `Quem fica com o ${d.nome}`, opcoes: [{ valor: "", rotulo: "Escolha uma pessoa", selecionado: !t.sair.sucessor }, ...outros.map((m) => ({ valor: m.pessoaId, rotulo: nomeDe(m), selecionado: t.sair?.sucessor === m.pessoaId }))] })}</label>`
    : "";
  const linha = linhaConfig({ titulo, detalhe: d.papel === "dono" ? `Antes de sair, você escolhe quem fica com o ${d.nome}.` : "Seus bots vão com você para o seu Pessoal." });
  const caixa = caixaDeConfirmar({ rotulo: titulo, pergunta: `${titulo}?`, explica: "Seus bots vão com você para o seu Pessoal. Para voltar, alguém precisa convidar você de novo.", extra: escolha, cancelar: "wsp-sair-cancelar", confirmar: { acao: "wsp-sair", texto: "Sair" }, ocupado: t.ocupado });
  return grupoConfig(null, [`<div class="wsp-com-confirma wsp-sair">${linha}${caixa}</div>`]);
}

function historico(t: TelaPessoas): string {
  if (!t.historico) return "";
  const linhas = t.historico.length
    ? t.historico.map((e) => `<li><span>${esc(e.frase)}</span><time datetime="${new Date(e.em).toISOString()}">${esc(diaPorExtenso(e.em))}</time></li>`).join("")
    : '<li class="wsp-vazio">Nada aconteceu aqui ainda.</li>';
  return `<section class="lc-grupo wsp-historico" aria-label="Histórico"><h3 class="lc-grupo-tit">Histórico</h3><ol class="lc-lista">${linhas}</ol></section>`;
}

export function renderPessoas(t: TelaPessoas, agora: number): string {
  const d = t.dados;
  if (!d) {
    const corpo = t.erro ? `<p class="wsp-aviso" role="alert">${esc(t.erro)} ${botaoTexto("wsp-reler", "Tentar de novo", { classe: "sm fantasma" })}</p>` : '<p class="lc-vazio">Carregando…</p>';
    return `<section class="espaco-secao cfg-secao wsp-secao"><h2>Pessoas</h2>${corpo}</section>`;
  }
  const gestao = gere(d.papel) && !d.pessoal;
  const grupo = (papel: PapelDto) => d.membros.filter((m) => m.papel === papel).map((m) => linhaDoMembro(m, d, t, agora));
  const semDono = d.semDono && gestao
    ? `<div class="wsp-sem-dono" role="status"><span>O ${esc(d.nome)} está sem dono. Quem assume a posse decide quem fica com ele.</span>${botaoTexto("wsp-assumir", "Assumir a posse", { classe: "sm pri", desabilitado: t.ocupado })}</div>`
    : "";
  const convites = gestao && (d.convites.length || t.cancelados.length)
    ? grupoConfig("Convites", [...d.convites.map((c) => linhaDoConvite(c, t, agora)), ...t.cancelados.filter((c) => !d.convites.some((x) => x.id === c.id)).map(linhaCancelada)], { contagem: d.convites.length })
    : "";
  const link = gestao ? grupoConfig("Link de convite", [linhaDoLink(d, t, agora)]) : "";
  const donos = grupo("dono");
  const admins = grupo("admin");
  const membros = grupo("membro");
  return `<section class="espaco-secao cfg-secao wsp-secao wsp-pessoas">
    ${cabecalho(d, t, "Pessoas")}
    ${aviso(t)}
    ${semDono}
    ${historico(t)}
    ${gestao ? (t.convidando ? campoDeConvite(t) : "") : '<p class="lc-nota wsp-so-ler">Só o dono e os admins convidam e mudam papéis.</p>'}
    ${convites}
    ${t.convidando ? link : ""}
    ${donos.length ? grupoConfig("Dono", donos) : ""}
    ${admins.length ? grupoConfig("Admins", admins, { contagem: admins.length }) : ""}
    ${membros.length ? grupoConfig("Membros", membros, { contagem: membros.length }) : ""}
    ${rodapeSair(d, t)}
  </section>`;
}

/** Ajustes do workspace › Geral (274): nome, endereço, a entrada pelo domínio e Excluir (só o dono, digitando o nome). */
export function renderWorkspace(t: TelaPessoas): string {
  const d = t.dados;
  if (!d) {
    const corpo = t.erro ? `<p class="wsp-aviso" role="alert">${esc(t.erro)} ${botaoTexto("wsp-reler", "Tentar de novo", { classe: "sm fantasma" })}</p>` : '<p class="lc-vazio">Carregando…</p>';
    return `<section class="espaco-secao cfg-secao wsp-secao"><h2>Geral</h2>${corpo}</section>`;
  }
  const gestao = gere(d.papel) && !d.pessoal;
  const erroCampo = t.erroCampo ? `<p class="ws-erro-linha" role="alert">${esc(t.erroCampo)}</p>` : "";
  // A06: a terminologia do Paper — "Renomear" para o nome, "Mudar endereço" para o endereço (274 J1-1/J1-2).
  const editar = (campo: "nome" | "endereco") => (gestao ? botaoTexto("wsp-editar", campo === "nome" ? "Renomear" : "Mudar endereço", { dados: { campo } }) : "");
  const n = d.membros.length;
  const quantas = `${n} ${n === 1 ? "pessoa" : "pessoas"}`;
  const nome = t.editando === "nome"
    ? `<form class="lc-linha wsp-editar" data-form="wsp-salvar-nome" novalidate><span class="lc-txt"><label><b>Nome</b><input name="nome" maxlength="60" autocomplete="off" data-manter-foco="wsp-nome" value="${esc(d.nome)}" /></label>${erroCampo}</span><span class="lc-ctrl wsp-acoes-linha">${botaoTexto("wsp-editar-cancelar", "Cancelar", { classe: "sm fantasma" })}<button type="submit" class="bt sm pri"${t.ocupado ? " disabled" : ""}>Salvar</button></span></form>`
    : linhaConfig({ titulo: d.nome, detalhe: `O nome que ${n === 1 ? "aparece" : `as ${quantas} veem`} no seletor`, controle: { tipo: "html", html: editar("nome") } });
  const problema = t.endereco ? t.endereco.problema : null;
  const fraseEnd = t.endereco ? fraseDoEndereco(problema, t.endereco.valor) : null;
  const endereco = t.editando === "endereco"
    ? `<form class="lc-linha wsp-editar" data-form="wsp-salvar-endereco" novalidate><span class="lc-txt"><label><b>Endereço</b><span class="ws-endereco${fraseEnd ? " ws-com-erro" : ""}"><span class="ws-prefixo" aria-hidden="true">${esc(PREFIXO_ENDERECO)}</span><input name="endereco" maxlength="40" autocomplete="off" spellcheck="false" data-manter-foco="wsp-endereco" data-wsp-endereco value="${esc(t.endereco?.valor ?? d.endereco ?? "")}" aria-invalid="${fraseEnd ? "true" : "false"}" /></span></label><span class="ws-erro-linha" role="status">${esc(fraseEnd ?? "")}</span>${erroCampo}</span><span class="lc-ctrl wsp-acoes-linha">${botaoTexto("wsp-editar-cancelar", "Cancelar", { classe: "sm fantasma" })}<button type="submit" class="bt sm pri"${t.ocupado || problema ? " disabled" : ""}>Salvar</button></span></form>`
    : linhaConfig({ titulo: d.endereco ? `${PREFIXO_ENDERECO}${d.endereco}` : "Sem endereço", detalhe: "O endereço dos links e convites do workspace", controle: { tipo: "html", html: editar("endereco") } });
  const dominio = gestao && d.meuDominio
    ? grupoConfig("Acesso", [linhaConfig({ titulo: `Quem tem e-mail @${d.meuDominio} entra sozinho`, detalhe: d.dominio ? `Ligado: quem entra no nod com um e-mail @${d.dominio} vê o ${d.nome} no seletor e entra como membro.` : "Desligado: só entra quem você convidar.", controle: { tipo: "switch", ligado: !!d.dominio, acao: "wsp-dominio", desabilitado: t.ocupado } })])
    : "";
  // M02 (padrão 254 J1-4): Excluir confirma embaixo da própria linha, digitando o nome, com Cancelar em texto.
  const linhaExcluir = linhaConfig({ titulo: "Excluir workspace", detalhe: `Apaga o ${d.nome} para ${n === 1 ? "você" : `as ${quantas}`}. Não dá para desfazer.`, classe: "wsp-excluir", controle: { tipo: "html", html: t.excluindo ? "" : botaoTexto("wsp-excluir-abrir", "Excluir…", { classe: "sm perigo" }) } });
  const caixaExcluir = t.excluindo
    ? `<form data-form="wsp-excluir" novalidate>${caixaDeConfirmar({ rotulo: `Excluir o ${d.nome}`, pergunta: `Excluir o ${d.nome}?`, explica: "Todas as pessoas saem e os bots daqui são apagados.", extra: `<label class="wsp-confirmacao"><span>Digite <span class="wsp-nome-confirma">${esc(d.nome)}</span> para confirmar</span><input name="confirmacao" autocomplete="off" spellcheck="false" data-manter-foco="wsp-confirmacao" /></label>${erroCampo}`, cancelar: "wsp-excluir-cancelar", confirmar: { acao: "", texto: "Excluir workspace", tipo: "submit" }, ocupado: t.ocupado })}</form>`
    : "";
  const excluir = d.papel === "dono" ? grupoConfig(null, [`<div class="wsp-com-confirma">${linhaExcluir}${caixaExcluir}</div>`]) : "";
  return `<section class="espaco-secao cfg-secao wsp-secao wsp-workspace">
    ${cabecalho(d, t, "Geral")}
    ${aviso(t)}
    ${grupoConfig("Workspace", [nome, endereco])}
    ${!gestao ? '<p class="lc-nota wsp-so-ler">Só o dono e os admins mudam o nome e o endereço.</p>' : ""}
    ${dominio}
    ${excluir}
  </section>`;
}

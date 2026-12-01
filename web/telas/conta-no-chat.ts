import type { CadastroDto, ContagemEspacoDto, EntrarDto, EsperaPareamentoDto, EstadoContaDto, EstadoPareamentoDto, ImportarDto, PareamentoAbertoDto, PedirPareamentoDto, SessaoContaDto, SessoesDto, TrocarSenhaDto, VerificarDto } from "../../src/contracts/conta.ts";
import type { EtapaPeloChat } from "../../src/contracts/ferramentas-conta.ts";
import type { PonteGoogleConta, ResultadoGoogleConta } from "../../src/contracts/desktop-conta-app.ts";
import { AppDesatualizado, ErroApi } from "../lib/erro-api.ts";
import { esc } from "../lib/render.ts";
import { linhaProposta } from "../lib/card-proposta.ts";
import { nesteAparelho } from "../lib/aparelho.ts";
import { htmlQrDoPareamento, urlDoPareamento } from "./parear-qr.ts";

/**
 * NOD-345 (ADR-124, protótipo aprovado do Gil): criar conta, entrar, levar o espaço, recuperar a senha, ver as sessões e
 * conectar outro computador são CARTÕES NA CONVERSA — um ativo por vez; o que se resolve vira uma linha curta no fim.
 *
 * Os valores dos campos (e-mail, senha, código) vivem só no DOM do cartão e na chamada: nada vai para o estado da web,
 * para o localStorage nem para o transcript (o bloco é "ao vivo", nunca uma mensagem). As linhas resolvidas também não
 * citam a senha — no máximo o e-mail, que a pessoa digitou ali mesmo.
 */
/** O pedaço de `contaApi` (web/lib/api.ts) que os cartões usam; escrito aqui para os testes não puxarem o XHR. */
export type ApiConta = {
  estado(): Promise<EstadoContaDto>;
  cadastrar(email: string, senha: string): Promise<CadastroDto>;
  reenviar(): Promise<CadastroDto>;
  verificar(codigo: string): Promise<VerificarDto>;
  entrar(email: string, senha: string): Promise<EntrarDto>;
  importar(): Promise<ImportarDto>;
  outra(): Promise<unknown>;
  cancelar(): Promise<unknown>;
  recuperar(email: string): Promise<unknown>;
  trocarSenha(atual: string, nova: string): Promise<TrocarSenhaDto>;
  sessoes(): Promise<SessoesDto>;
  sairDasOutras(): Promise<{ encerradas: number }>;
  gerarPareamento(): Promise<{ codigo: string; expiraEm: number }>;
  pareamento(): Promise<{ pareamento: PareamentoAbertoDto }>;
  decidirPareamento(confirmar: boolean): Promise<{ estado: EstadoPareamentoDto }>;
  pedirPareamento(codigo: string): Promise<PedirPareamentoDto>;
  esperarPareamento(): Promise<EsperaPareamentoDto>;
  google(app: boolean): Promise<{ url: string }>;
  /** ADA-242 (NOD_ONBOARDING_TEXTO): conta só com o código do e-mail. Ausente = sem o caminho novo. */
  codigo?(email: string): Promise<CadastroDto>;
  /** ADA-242: a URL do Google dentro do app, com a porta e o estado do loopback do processo principal. */
  googleApp?(porta: number, estado: string): Promise<{ url: string }>;
};
/** Sem DOM nos tipos: o módulo compila também no tsconfig dos testes (o HTMLElement e o form da página cabem aqui). */
type ElAcao = { dataset: { [k: string]: string | undefined } };
type Formulario = object;

export type Etapa =
  | { tipo: "inicio"; cota?: boolean }
  | { tipo: "cadastro"; erro: string | null }
  | { tipo: "codigo"; email: string; restantes: number | null; vencido: boolean; reenviado: boolean; erro?: string | null; naoEnviado?: boolean }
  | { tipo: "escolha"; email: string; espaco: ContagemEspacoDto | null; falhou: boolean; confirmado: boolean; incerto?: boolean; semSessao?: boolean }
  | { tipo: "entrar"; erro: string | null }
  | { tipo: "recuperar"; enviadoPara: string | null }
  | { tipo: "senha"; erro: string | null; salva: number | null }
  | { tipo: "sessoes"; dados: SessoesDto | null; confirmar: boolean; erro: boolean }
  /** NOD-351: aberto pelo chat, antes do clique; o código só nasce em "Gerar código" (gerar invalida o anterior). */
  | { tipo: "parear-pronto" }
  | { tipo: "parear-gerar"; codigo: string; expiraEm: number; pedido: { aparelho: string; simbolos: string[] } | null; vencido: boolean }
  | { tipo: "parear-entrar"; simbolos: string[] | null; erro: string | null }
  /** #84 (revisão do PR #85): o código que chegou pelo link do QR espera o "Conectar a esta conta"; nada foi enviado. */
  | { tipo: "parear-confirmar"; codigo: string }
  | { tipo: "google-app" }
  /** ADA-242: só o e-mail (sem senha); o código que chega conclui. */
  | { tipo: "email"; erro: string | null }
  /** ADA-242: o Google dentro do app, esperando a volta pelo loopback (sem "Já terminei": o app sabe quando acaba). */
  | { tipo: "google-app-esperando" }
  /** NOD-505: a pessoa já está numa conta e o chat pediu "entrar": a conta atual, Trocar de conta e Sair, sem formulário. */
  | { tipo: "logado"; sair?: boolean };

/** NOD-505: a linha em que o cartão vira (`ok` = deu certo; `recusado` = fechado, recusado ou não deu). */
export type LinhaConta = { texto: string; tipo: "ok" | "recusado" };

/**
 * `equipe` (NOD-406): o endereço do "Entrar com Google" da equipe (ADR-030, o login de antes), quando o servidor entra
 * pelo Google e o Google para conta está desligado. Com o espaço provisório ligado, quem é da equipe e abre um navegador
 * novo cai no provisório: sem este link, a única porta seria o e-mail, que a pessoa de time não tem. Ausente = nada.
 */
export type VistaConta = { etapa: Etapa | null; ocupado: boolean; resolvidas: readonly (string | LinhaConta)[]; google: boolean; agora: number; equipe?: string | null; texto?: boolean; origem?: string | null; email?: string | null };

/** NOD-505: o ícone da conta no cabeçalho do cartão (o lugar do logo do app nos cartões de Conectar). */
const ICONE_CONTA = '<svg class="cp-logo cc-ic-conta" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="8.2"/><circle cx="10" cy="8" r="2.8"/><path d="M5 15.6c1.2-1.9 2.9-2.8 5-2.8s3.8.9 5 2.8"/></svg>';
const ICONE_X = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
const SIMBOLO: Record<string, string> = { sol: "☀️", lua: "🌙", estrela: "⭐", folha: "🍃", onda: "🌊", montanha: "⛰️", chave: "🔑", barco: "⛵", flor: "🌸", nuvem: "☁️", raio: "⚡", peixe: "🐟" };

/**
 * NOD-505: os botões no molde do card-proposta (web/card-proposta.css): `pri` = o verbo (cp-sim), `cc-link` = o texto
 * discreto (cp-nao, o "Agora não"), `danger` = o verbo destrutivo (só ele em vermelho), sem classe = o secundário com
 * contorno (cp-sec). Sem a classe `bt` do resto do app: o `.bt` de estilos.css brigava com o molde (borda, raio, hover).
 */
const papel = (classe = ""): string => {
  const c = classe.split(/\s+/).filter(Boolean);
  const base = c.includes("pri") ? "cp-sim" : c.includes("danger") ? "cp-sim cp-perigo" : c.includes("cc-link") ? "cp-nao" : "cp-sec";
  return [base, ...c.filter((x) => x !== "pri" && x !== "danger")].join(" ");
};
const bt = (act: string, rotulo: string, o: { classe?: string; ocupado?: boolean; dados?: Record<string, string> } = {}) =>
  `<button type="button" class="${papel(o.classe)}" data-act="${act}"${Object.entries(o.dados ?? {}).map(([k, v]) => ` data-${k}="${esc(v)}"`).join("")}${o.ocupado ? " disabled" : ""}>${rotulo}</button>`;
const enviar = (rotulo: string, ocupado: boolean, conferindo = "Conferindo…") =>
  `<button type="submit" class="${papel("pri")}"${ocupado ? ' disabled aria-busy="true"' : ""}>${esc(ocupado ? conferindo : rotulo)}</button>`;
const erroDe = (texto: string | null) => (texto ? `<p class="cc-erro" role="alert">${esc(texto)}</p>` : "");
const campoEmail = (rotulo = "E-mail") => `<label class="cc-campo">${rotulo}<input name="email" type="email" autocomplete="email" required maxlength="254" spellcheck="false" autocapitalize="off"></label>`;
const campoSenha = (nome: string, rotulo: string, nova: boolean) =>
  `<label class="cc-campo">${rotulo}<span class="cc-senha"><input name="${nome}" type="password" autocomplete="${nova ? "new-password" : "current-password"}" required ${nova ? 'minlength="12" ' : ""}maxlength="128"><button type="button" class="cc-mostrar" data-act="conta-mostrar" aria-pressed="false">Mostrar</button></span></label>`;
/**
 * NOD-505: o cartão de conta no molde dos cartões de ferramenta da conversa (`.cp`, web/lib/card-proposta.ts): alinhado
 * à esquerda na coluna da fala do bot, o cabeçalho com o ícone, o título com o estado ou o verbo e o X de fechar à
 * direita (`fechar` = a ação que fecha ESTE cartão: na escolha de levar o espaço, cancelar no servidor). Sem selo.
 */
type Fechar = { act: string; ocupado: boolean } | null;
let fecharAtual: Fechar = null;
const cartao = (titulo: string, corpo: string, rotulo = titulo) => {
  const x = fecharAtual ? `<button type="button" class="cc-x" data-act="${fecharAtual.act}" aria-label="Fechar" title="Fechar"${fecharAtual.ocupado ? " disabled" : ""}>${ICONE_X}</button>` : "";
  return `<div class="cp cc-conta" role="group" aria-label="${esc(rotulo)}"><div class="cc-cab"><h3 class="cp-titulo cc-titulo">${ICONE_CONTA}<span>${esc(titulo)}</span></h3>${x}</div>${corpo}</div>`;
};
/**
 * A ação do X de cada etapa: quem tem servidor esperando cancela lá; o resto só fecha o cartão. null = sem X: na escolha
 * incerta (a resposta da importação não chegou), "Tentar de novo" é a única saída; cancelar diria "continua só aqui"
 * sem prova, e a importação pode ter ido (revisão do PR #422).
 */
function fecharDaEtapa(e: Etapa): string | null {
  if (e.tipo === "escolha") return e.semSessao ? "conta-fechar" : e.incerto ? null : "conta-cancelar";
  if (e.tipo === "google-app-esperando") return "conta-google-cancelar";
  // Revisão independente do PR #422: o outro computador espera Sim ou Não; um X que só fechasse o deixaria esperando até
  // o código vencer, sem resposta. As duas escolhas são as saídas (como antes do molde).
  if (e.tipo === "parear-gerar" && e.pedido && !e.vencido) return null;
  return "conta-fechar";
}

const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

/** "3 bots, 12 conversas e 2 rotinas" (só o que tem; sem nada, null). */
export function resumoDoEspaco(c: ContagemEspacoDto | null): string | null {
  if (!c) return null;
  const partes = ([["bots", "bot", "bots"], ["conversas", "conversa", "conversas"], ["rotinas", "rotina", "rotinas"], ["artefatos", "artefato", "artefatos"]] as const)
    .filter(([k]) => c[k] > 0)
    .map(([k, um, varios]) => `${c[k]} ${c[k] === 1 ? um : varios}`);
  return partes.length ? new Intl.ListFormat("pt-BR", { style: "long", type: "conjunction" }).format(partes) : null;
}

/** "Mac · app do nod · usada agora" para a lista de sessões. */
function linhaSessao(s: SessaoContaDto, atual: string, agora: number): string {
  const min = Math.round((agora - s.ultimoUsoEm) / 60_000);
  const quando = min < 2 ? "usada agora" : min < 60 ? `usada há ${min} min` : min < 60 * 24 ? `usada há ${Math.round(min / 60)} h` : `usada há ${Math.round(min / 1440)} dias`;
  return `<li${s.id === atual ? ' class="cc-atual"' : ""}><span>${esc(s.aparelho)}</span><span class="cc-meta">${s.id === atual ? "esta sessão" : quando}</span></li>`;
}

const simbolos = (lista: readonly string[]) => `<p class="cc-simbolos" aria-label="${esc(lista.join(", "))}">${lista.map((s) => `<span title="${esc(s)}">${SIMBOLO[s] ?? esc(s)}</span>`).join("")}</p>`;

/** O cartão ativo. Puro: a vista entra, o HTML sai (os testes leem isto). */
export function htmlEtapa(e: Etapa, v: { ocupado: boolean; google: boolean; agora: number; equipe?: string | null; texto?: boolean; origem?: string | null; email?: string | null }): string {
  const act = fecharDaEtapa(e);
  fecharAtual = act ? { act, ocupado: v.ocupado } : null;
  try {
    return htmlDaEtapa(e, v);
  } finally {
    fecharAtual = null;
  }
}

function htmlDaEtapa(e: Etapa, v: { ocupado: boolean; google: boolean; agora: number; equipe?: string | null; texto?: boolean; origem?: string | null; email?: string | null }): string {
  const o = v.ocupado;
  // `bt`: o mesmo alvo de toque dos outros links do rodapé (44 px no celular, ADR-094).
  const equipe = v.equipe ? `<a class="cp-nao cc-link" href="${esc(v.equipe)}">Sou da equipe: entrar com Google</a>` : "";
  switch (e.tipo) {
    case "inicio":
      return cartao(
        "Guarde seu espaço numa conta",
        `<p class="cc-texto">${e.cota ? "Você usou as mensagens sem conta. Crie uma conta para continuar: nada do que você fez se perde, e sua mensagem ficou no campo." : `Hoje ele está só ${nesteAparelho()}. Com uma conta, você entra de qualquer lugar e não perde nada.`}</p>
        <div class="cc-acoes cc-coluna">${v.google ? bt("conta-google", "Continuar com Google", { classe: "pri", ocupado: o }) : ""}${bt("conta-ir", e.cota && !v.google ? "Criar conta" : "Usar e-mail", { classe: v.google ? "" : "pri", dados: { etapa: v.texto ? "email" : "cadastro" } })}${bt("conta-fechar", "Agora não", { classe: "cc-link" })}</div>
        <p class="cc-rodape">${bt("conta-ir", "Já tenho conta com e-mail", { classe: "cc-link", dados: { etapa: "entrar" } })}${bt("conta-ir", "Tenho um código", { classe: "cc-link", dados: { etapa: "parear-entrar" } })}${equipe}</p>`,
        "Criar conta ou entrar",
      );
    case "cadastro":
      return cartao(
        "Criar conta com e-mail",
        `<form data-form="conta-cadastro" class="cc-form">${campoEmail()}${campoSenha("senha", "Senha", true)}<p class="cc-dica">Pelo menos 12 caracteres. Uma frase curta vale.</p>${erroDe(e.erro)}
        <div class="cc-acoes">${enviar("Criar conta", o, "Criando…")}${bt("conta-ir", "Voltar", { classe: "cc-link", dados: { etapa: "inicio" } })}</div></form>`,
      );
    case "codigo": {
      const aviso = e.erro
        ? erroDe(e.erro)
        : e.vencido
        ? `<p class="cc-erro" role="alert">Esse código venceu. Peça outro.</p>`
        : e.restantes !== null
          ? `<p class="cc-erro" role="alert">Código errado. Restam ${e.restantes}.</p>`
          : e.naoEnviado ? `<p class="cc-erro" role="alert">Não conseguimos mandar o e-mail agora. Tente mandar outro.</p>`
          : e.reenviado ? `<p class="cc-ok" role="status">Mandamos outro código.</p>` : "";
      const form = e.vencido
        ? `<div class="cc-acoes">${bt("conta-reenviar", "Mandar outro código", { classe: "pri", ocupado: o })}</div>`
        : `<form data-form="conta-codigo" class="cc-form"><label class="cc-campo">Código de 6 números<input name="codigo" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 \\-]{6,8}" maxlength="8" required class="cc-codigo"></label>${aviso}
          <div class="cc-acoes">${enviar("Confirmar", o)}${bt("conta-reenviar", "Mandar outro", { classe: "cc-link", ocupado: o })}</div></form>`;
      const topo = e.naoEnviado ? `<p class="cc-texto">O código para <b>${esc(e.email)}</b> ainda não saiu.</p>` : `<p class="cc-texto">Mandamos um código para <b>${esc(e.email)}</b>. Ele vale por 15 minutos.</p>`;
      return cartao("Confira seu e-mail", `${topo}${e.vencido ? aviso : ""}${form}`);
    }
    case "escolha": {
      const resumo = resumoDoEspaco(e.espaco);
      const topo = e.confirmado ? `<p class="cc-ok" role="status">E-mail confirmado.</p>` : "";
      if (e.semSessao) {
        // 401/403: esta aba já não tem sessão no espaço (a importação pode ter ido e a resposta se perdido). Não dá para
        // prometer "nada mudou": o caminho é entrar na conta e conferir lá.
        return cartao("Entre para conferir", `${topo}<p class="cc-texto">Não deu para confirmar daqui. Se o seu espaço foi levado, ele está em <b>${esc(e.email)}</b>: entre nessa conta para ver.</p>
          <div class="cc-acoes">${bt("conta-ir-entrar", "Entrar", { classe: "pri", ocupado: o })}</div>`);
      }
      if (e.incerto) {
        // A resposta não chegou: o servidor pode ter levado. "Nada mudou" seria promessa sem prova; tentar de novo é
        // seguro (a importação que já foi devolve a mesma resposta) e é a única saída oferecida.
        return cartao("Não deu para confirmar", `${topo}<p class="cc-texto">A conexão caiu antes da resposta. Tente de novo para saber se o seu espaço foi levado.</p>
          <div class="cc-acoes">${bt("conta-importar", o ? "Conferindo…" : "Tentar de novo", { classe: "pri", ocupado: o })}</div>`);
      }
      if (e.falhou) {
        return cartao("Não deu para levar", `${topo}<p class="cc-texto">Nada mudou: seu espaço continua ${nesteAparelho()}, do jeito que estava.</p>
          <div class="cc-acoes">${bt("conta-importar", o ? "Levando…" : "Tentar de novo", { classe: "pri", ocupado: o })}${bt("conta-cancelar", "Continuar sem conta", { classe: "cc-link", ocupado: o })}</div>`);
      }
      return cartao(
        "Levar o que você fez para esta conta?",
        `${topo}<p class="cc-texto"><b>${esc(e.email)}</b> já tem um espaço. ${resumo ? `${maiuscula(nesteAparelho())} você tem ${esc(resumo)}.` : `${maiuscula(nesteAparelho().replace(/^neste/, "este"))} ainda não tem nada seu.`} Levar junta os dois: nada se perde.</p>
        <div class="cc-acoes cc-coluna">${bt("conta-importar", o ? "Levando…" : "Levar para esta conta", { classe: "pri", ocupado: o })}${bt("conta-outra", "Usar outra conta", { ocupado: o })}${bt("conta-cancelar", "Agora não", { classe: "cc-link", ocupado: o })}</div>`,
      );
    }
    case "entrar":
      return cartao(
        "Entrar na sua conta",
        `<form data-form="conta-entrar" class="cc-form">${campoEmail()}${campoSenha("senha", "Senha", false)}${erroDe(e.erro)}
        <div class="cc-acoes">${enviar("Entrar", o)}${bt("conta-fechar", "Agora não", { classe: "cc-link" })}</div></form>
        <p class="cc-rodape">${bt("conta-ir", "Esqueci a senha", { classe: "cc-link", dados: { etapa: "recuperar" } })}${bt("conta-ir", "Criar conta", { classe: "cc-link", dados: { etapa: "cadastro" } })}${equipe}</p>`,
      );
    case "recuperar":
      return e.enviadoPara
        ? cartao("Confira seu e-mail", `<p class="cc-texto" role="status">Se existir uma conta com <b>${esc(e.enviadoPara)}</b>, mandamos um link para criar uma senha nova. Ele vale por 30 minutos e uma vez só.</p><div class="cc-acoes">${bt("conta-fechar", "Ok", { classe: "pri" })}</div>`)
        : cartao("Recuperar a senha", `<form data-form="conta-recuperar" class="cc-form">${campoEmail("E-mail da conta")}<div class="cc-acoes">${enviar("Mandar link", o, "Mandando…")}${bt("conta-ir", "Voltar", { classe: "cc-link", dados: { etapa: "entrar" } })}</div></form>`);
    case "senha":
      return e.salva !== null
        ? cartao("Senha nova salva", `<p class="cc-texto" role="status">${e.salva > 0 ? `Encerramos ${e.salva === 1 ? "a outra sessão" : `as outras ${e.salva} sessões`}; esta continua aberta.` : "Esta sessão continua aberta."}</p><div class="cc-acoes">${bt("conta-fechar", "Ok", { classe: "pri" })}${bt("conta-ir", "Ver sessões", { classe: "cc-link", dados: { etapa: "sessoes" } })}</div>`)
        : cartao(
          "Trocar a senha",
          `<form data-form="conta-senha" class="cc-form">${campoSenha("atual", "Senha atual", false)}${campoSenha("nova", "Senha nova", true)}${campoSenha("nova2", "Repita a senha nova", true)}<p class="cc-dica">Pelo menos 12 caracteres. As outras sessões saem; esta fica. Computadores conectados seguem até você removê-los em Computadores.</p>${erroDe(e.erro)}
          <div class="cc-acoes">${enviar("Salvar senha", o, "Salvando…")}${bt("conta-fechar", "Cancelar", { classe: "cc-link" })}</div></form>`,
        );
    case "sessoes": {
      if (!e.dados) return e.erro
        ? cartao("Sessões", `<p class="cc-erro" role="alert">Não deu para carregar as sessões.</p><div class="cc-acoes">${bt("conta-sessoes-reler", "Tentar de novo", { classe: "pri" })}</div>`)
        : cartao("Sessões", `<p class="cc-texto" role="status">Carregando…</p>`);
      const outras = e.dados.sessoes.filter((s) => s.id !== e.dados!.atual && s.revogadaEm === null).length;
      const lista = `<ul class="cc-sessoes">${e.dados.sessoes.filter((s) => s.revogadaEm === null).map((s) => linhaSessao(s, e.dados!.atual, v.agora)).join("")}</ul>`;
      if (outras === 0) return cartao("Sessões", `${lista}<p class="cc-texto">Só esta sessão está aberta.</p><div class="cc-acoes">${bt("conta-fechar", "Ok", { classe: "pri" })}</div>`);
      const n = outras === 1 ? "1 sessão" : `${outras} sessões`;
      return e.confirmar
        ? cartao("Sair das outras sessões?", `${lista}<p class="cc-texto">Quem estiver nelas precisa entrar de novo. Esta continua aberta. Computadores conectados saem em Computadores.</p><div class="cc-acoes">${bt("conta-sair-outras", o ? "Saindo…" : `Sair de ${n}`, { classe: "danger", ocupado: o })}${bt("conta-sessoes-voltar", "Cancelar", { classe: "cc-link", ocupado: o })}</div>`)
        : cartao("Sessões", `${lista}<div class="cc-acoes">${bt("conta-sessoes-confirmar", "Sair das outras")}${bt("conta-fechar", "Fechar", { classe: "cc-link" })}</div>`);
    }
    case "parear-gerar": {
      if (e.vencido) return cartao("O código venceu", `<p class="cc-texto">Ele vale por 5 minutos e uma vez só.</p><div class="cc-acoes">${bt("conta-parear-gerar", "Gerar novo código", { classe: "pri", ocupado: o })}${bt("conta-fechar", "Fechar", { classe: "cc-link" })}</div>`);
      if (e.pedido) {
        return cartao(
          `Conectar ${nesteAparelho().replace(/^neste/, "este")}?`,
          `<p class="cc-texto"><b>${esc(e.pedido.aparelho)}</b> quer entrar na sua conta. Os símbolos abaixo são os mesmos que aparecem nele?</p>${simbolos(e.pedido.simbolos)}
          <div class="cc-acoes">${bt("conta-parear-decidir", "Sim, conectar", { classe: "pri", ocupado: o, dados: { confirmar: "sim" } })}${bt("conta-parear-decidir", "Não reconheço", { classe: "cc-link", ocupado: o, dados: { confirmar: "nao" } })}</div>`,
        );
      }
      const seg = Math.max(0, Math.round((e.expiraEm - v.agora) / 1000));
      // #84: com um endereço que o celular alcança, o QR leva o mesmo código no link; o código digitado continua valendo.
      const qr = htmlQrDoPareamento(v.origem ?? null, e.codigo);
      const como = qr
        ? `<p class="cc-texto">No celular, aponte a câmera para o QR code:</p>${qr}<p class="cc-texto">Ou, no outro computador, abra o nod, toque em <b>Tenho um código</b> e digite:</p>`
        : `<p class="cc-texto">No outro computador, abra o nod e toque em <b>Tenho um código</b>. Digite:</p>`;
      return cartao(
        qr ? "Conectar celular ou outro computador" : "Conectar outro computador",
        `${como}<p class="cc-codigo-grande" aria-label="${esc(e.codigo.split("").join(" "))}">${esc(e.codigo.slice(0, 3))} ${esc(e.codigo.slice(3))}</p><p class="cc-dica">Vale por 5 minutos (${Math.floor(seg / 60)}:${String(seg % 60).padStart(2, "0")}) e uma vez só. Gerar outro invalida este.</p>
        <div class="cc-acoes">${bt("conta-fechar", "Cancelar", { classe: "cc-link" })}</div>`,
      );
    }
    case "parear-pronto":
      return urlDoPareamento(v.origem ?? null, "000000")
        ? cartao("Conectar celular ou outro computador", `<p class="cc-texto">Gere um código aqui. No celular, é só apontar a câmera para o QR code; no outro computador, digite o código em <b>Tenho um código</b>. Ele vale por 5 minutos e uma vez só.</p><div class="cc-acoes">${bt("conta-parear-gerar", "Gerar código", { classe: "pri", ocupado: o })}${bt("conta-fechar", "Cancelar", { classe: "cc-link" })}</div>`)
        : cartao("Conectar outro computador", `<p class="cc-texto">Gere um código aqui e digite no outro computador, em <b>Tenho um código</b>. Ele vale por 5 minutos e uma vez só.</p><div class="cc-acoes">${bt("conta-parear-gerar", "Gerar código", { classe: "pri", ocupado: o })}${bt("conta-fechar", "Cancelar", { classe: "cc-link" })}</div>`);
    case "parear-confirmar":
      // #84 (revisão do PR #85): sem este clique, o link sozinho trocaria a sessão deste aparelho para a conta de quem
      // gerou o código (CSRF de login). Os símbolos só existem depois do pedido (o servidor os sorteia no POST); antes
      // dele, o que dá para conferir é o próprio código, que está na tela do computador da conta.
      return cartao(
        "Conectar a esta conta?",
        `<p class="cc-texto">Este link pede para conectar este aparelho à conta do computador que mostra este código:</p><p class="cc-codigo-grande" aria-label="${esc(e.codigo.split("").join(" "))}">${esc(e.codigo.slice(0, 3))} ${esc(e.codigo.slice(3))}</p><p class="cc-texto">Continue só se esse código está agora na tela de um computador seu. Se este aparelho já está numa conta, ele sai dela e passa para a conta desse computador.</p><p class="cc-dica">Não reconhece o código? Cancele: nada é enviado.</p>
        <div class="cc-acoes">${bt("conta-parear-confirmar", "Conectar a esta conta", { classe: "pri", ocupado: o })}${bt("conta-fechar", "Cancelar", { classe: "cc-link", ocupado: o })}</div>`,
      );
    case "parear-entrar":
      return e.simbolos
        ? cartao("Confirme no outro computador", `<p class="cc-texto">Lá vai aparecer um pedido com estes símbolos. Confira e toque em <b>Sim, conectar</b>.</p>${simbolos(e.simbolos)}<p class="cc-dica" role="status">Esperando a confirmação…</p><div class="cc-acoes">${bt("conta-fechar", "Cancelar", { classe: "cc-link" })}</div>`)
        : cartao(
          "Entrar com código",
          `<form data-form="conta-parear-pedir" class="cc-form"><label class="cc-campo">Código do outro computador<input name="codigo" inputmode="numeric" autocomplete="off" pattern="[0-9 \\-]{6,8}" maxlength="8" required class="cc-codigo"></label>${erroDe(e.erro)}
          <div class="cc-acoes">${enviar("Entrar com código", o)}${bt("conta-ir", "Voltar", { classe: "cc-link", dados: { etapa: "inicio" } })}</div></form>`,
        );
    case "email":
      return cartao(
        "Entrar com e-mail",
        `<form data-form="conta-email" class="cc-form">${campoEmail()}<p class="cc-dica">Mandamos um código de 6 números. Sem senha.</p>${erroDe(e.erro)}
        <div class="cc-acoes">${enviar("Mandar código", o, "Mandando…")}${bt("conta-ir", "Voltar", { classe: "cc-link", dados: { etapa: "inicio" } })}</div></form>`,
      );
    case "logado": {
      // NOD-505: quem já está numa conta nunca vê o formulário vazio. A nota aponta o caminho da conta de um app.
      // Gil (01/12): quem cai aqui quase sempre queria conectar um app, então nada fica em destaque (Trocar de conta é o
      // secundário, Sair e Fechar em texto) e Sair confirma no próprio cartão: ele derruba a sessão e o cartão apareceu
      // sem a pessoa pedir.
      if (e.sair) {
        return cartao(
          v.email ? `Sair da conta ${v.email}?` : "Sair da conta?",
          `<p class="cc-texto">Este navegador sai da conta e volta para a tela de entrar. Seus bots e rotinas continuam como estão.</p>
          <div class="cc-acoes">${bt("conta-sair-confirmar", o ? "Saindo…" : "Sair", { classe: "danger", ocupado: o })}${bt("conta-sair-voltar", "Cancelar", { classe: "cc-link", ocupado: o })}</div>`,
          "Sair da conta",
        );
      }
      const titulo = v.email ? `Você já está na sua conta como ${v.email}` : "Você já está na sua conta do nod";
      return cartao(
        titulo,
        `<p class="cc-texto">Para conectar outra conta de um app, como o Gmail, peça ao bot ou abra o app no Marketplace e toque em Adicionar outra conta.</p>
        <div class="cc-acoes">${bt("conta-trocar", "Trocar de conta", { ocupado: o })}${bt("conta-sair", "Sair", { classe: "cc-link", ocupado: o })}${bt("conta-fechar", "Fechar", { classe: "cc-link", ocupado: o })}</div>`,
        v.email ? `Conta no nod: ${v.email}` : "Conta no nod",
      );
    }
    case "google-app-esperando":
      return cartao("Termine no navegador", `<p class="cc-texto">Abrimos o Google no seu navegador. Quando terminar lá, o app continua sozinho.</p><div class="cc-acoes">${bt("conta-google-cancelar", "Cancelar", { classe: "cc-link" })}</div>`);
    case "google-app":
      return cartao("Termine no navegador", `<p class="cc-texto">Abrimos o Google no seu navegador. Quando terminar lá, volte aqui.</p><div class="cc-acoes">${bt("conta-reler", "Já terminei", { classe: "pri", ocupado: o })}${bt("conta-fechar", "Cancelar", { classe: "cc-link" })}</div>`);
  }
}

/** O bloco ao vivo inteiro: as linhas do que já se resolveu e o cartão ativo. Vazio = nada a mostrar. */
export function htmlBlocoConta(v: VistaConta): string {
  if (!v.etapa && v.resolvidas.length === 0) return "";
  // NOD-505: a linha do cartão resolvido é a mesma dos cartões de ferramenta (linhaProposta: ícone e texto, à esquerda).
  const linhas = v.resolvidas.map((l) => {
    const { texto, tipo } = typeof l === "string" ? { texto: l, tipo: "ok" as const } : l;
    return linhaProposta({ tipo, texto: esc(texto), classe: "cc-resolvida" });
  }).join("");
  return `<section class="cc-bloco" aria-label="Conta no nod">${linhas}${v.etapa ? htmlEtapa(v.etapa, v) : ""}</section>`;
}

/** A mesma regra do servidor (problemaDaSenha): conta por ponto de código, um emoji é um caractere. */
export const SENHA_CURTA = "A senha precisa de pelo menos 12 caracteres.";
export const senhaCurta = (senha: string): boolean => [...senha].length < 12;

/**
 * NOD-406: o link "Sou da equipe: entrar com Google" (o login de equipe de antes, que troca o cookie do provisório).
 * Só com o login de equipe pelo Google, sem o Google para conta (que já tem o próprio botão) e na web: no app, o Google
 * abre no navegador do sistema, sem a sessão do app.
 */
export function linkDaEquipe(s: { loginGoogle: boolean; contaGoogle: boolean; noApp: boolean; url: string }): string | null {
  return s.loginGoogle && !s.contaGoogle && !s.noApp ? s.url : null;
}

/**
 * NOD-406 (revisões r5 a r7): o que fazer com o pedido "Conectar este Mac?" guardado (ADR-069). Abre direto só para uma
 * conta ou a pessoa da equipe; num espaço provisório o Mac ficaria preso a um espaço descartável, então a pessoa entra
 * primeiro ("entrar") e o pedido segue guardado. "esperar" = não mexe: não deu para ler, a volta recusada do Google já
 * diz o motivo, ou há um código ou uma escolha em andamento (a conversão pelo código abre o pedido depois).
 */
export type PassoPareamento = "abrir" | "entrar" | "esperar";
export function decidirPareamento(s: {
  modoLido: boolean;
  contas: boolean;
  estado: { conta?: unknown; legado?: unknown; verificando?: unknown; escolha?: unknown } | null;
  volta?: string | null;
}): PassoPareamento {
  if (!s.modoLido) return "esperar";
  if (!s.contas) return "abrir";
  if (!s.estado) return "esperar";
  if (s.estado.conta || s.estado.legado) return "abrir";
  if (s.volta === "recusado" || s.estado.verificando || s.estado.escolha) return "esperar";
  return "entrar";
}

/**
 * #78: a saída "Entrar na sua conta" da etapa da IA do onboarding. Só na web (fora do app), com contas ligadas e num
 * espaço sem conta e sem equipe: o provisório que a web abre sozinha para quem chega sem sessão. É ali que cai quem já
 * usa o nod noutro computador e abre pelo celular; sem a saída, a camada da IA cobria a tela e o menu da conta.
 */
export function saidaParaConta(s: { contas: boolean; noApp: boolean; estado: { conta?: unknown; legado?: unknown } | null }): boolean {
  return s.contas && !s.noApp && s.estado !== null && !s.estado.conta && !s.estado.legado;
}

/** NOD-406: no app, a equipe sai do provisório pela ponte do processo principal (o Google abriria fora do app). */
export function equipeNoApp(s: { loginGoogle: boolean; contaGoogle: boolean; noApp: boolean; ponte: boolean }): boolean {
  return s.loginGoogle && !s.contaGoogle && s.noApp && s.ponte;
}

/**
 * NOD-406: a marca (localStorage) de que este navegador já entrou pelo Google da equipe. Com ela, a sessão que venceu ou
 * caiu volta à tela de entrar (com "Entrar com Google") em vez de abrir um espaço provisório descartável.
 */
export const CHAVE_EQUIPE = "nod-equipe";
export function abreProvisorio(s: { saiu: boolean; recusado: boolean; bootstrap: boolean; noApp: boolean; equipe: boolean; pareando: boolean }): boolean {
  // Com um pedido de pareamento do app (ADR-069), o Mac se liga à conta de quem entra, nunca a um provisório.
  return !s.saiu && !s.recusado && s.bootstrap && !s.noApp && !s.equipe && !s.pareando;
}

/** A frase de um erro da API para dentro do cartão (limite, entrada, rede). */
export function fraseDoErro(e: unknown): string {
  if (e instanceof AppDesatualizado) return "Atualize o app do nod para entrar numa conta por aqui.";
  if (e instanceof ErroApi) {
    if (e.status === 429) return "Muitas tentativas. Espere um pouco e tente de novo.";
    // A mensagem da API é fixa por código (TABELA_ERROS): a frase sai só do código. A senha curta é barrada antes, aqui.
    if (e.codigo === "entrada_invalida") return "Confira o que foi digitado.";
    if (e.codigo === "estado_invalido") return "Isso não vale mais. Comece de novo.";
    if (e.status === 0 || e.status >= 500) return "Não deu para falar com o nod agora. Tente de novo.";
  }
  return "Não deu certo. Tente de novo.";
}

export type DepsConta = {
  api: () => ApiConta;
  /** A conversa do bot Nod (onde abre o que começa pelo menu); null = sem ele, abre na conversa da tela. */
  conversaDoNod: () => { conversaId: string; agenteId: string } | null;
  conversaDaTela: () => string | null;
  irParaConversa: (conversaId: string, agenteId: string) => void;
  aoMudar: () => void;
  google: () => boolean;
  /** NOD-406: o "Entrar com Google" da equipe (VistaConta.equipe); null ou ausente = nada. */
  equipe?: () => string | null;
  noApp: () => boolean;
  /** Entrou noutro espaço (conta, importação, redefinição, pareamento): o app troca a chave; a web recarrega. */
  entrou: (trocaApp: string | null) => Promise<void>;
  /** A conta mudou (criada, senha): o menu relê o estado. */
  contaMudou: (estado: EstadoContaDto | null) => void;
  abrirUrl: (url: string) => void;
  agora: () => number;
  /** Relógio dos polls (pareamento): os testes trocam por um falso. */
  intervalo?: (fn: () => void, ms: number) => () => void;
  /** Lê um campo do formulário (na página, FormData; nos testes, um falso). */
  campo: (form: Formulario, nome: string) => string;
  /** #84: o endereço onde este nod está aberto (o link do QR do pareamento); ausente ou null = só o código digitado. */
  origem?: () => string | null;
  /** NOD-351: a pessoa já escreveu algo num campo do cartão de conta aberto? Ausente = não. */
  digitado?: () => boolean;
  /** ADA-242 (NOD_ONBOARDING_TEXTO): "Usar e-mail" pede só o código, sem senha. Ausente = como antes. */
  texto?: () => boolean;
  /** ADA-242: a ponte do Google no app (Mac e Windows); null = app de antes ou web, e o Google segue como antes. */
  googleNoApp?: () => PonteGoogleConta | null;
  /**
   * NOD-505: o e-mail da conta em que a pessoa já está (conta ou login de antes, do GET /api/conta); null = não está
   * numa conta (provisório) ou ainda não leu. Com ele, o "entrar" que vem do chat vira o cartão `logado`.
   */
  emailDaConta?: () => string | null;
  /** NOD-505: o "Sair" do cartão logado (o mesmo do menu da conta: sai desta sessão e vai para a tela de entrada). */
  sair?: () => Promise<void>;
  /** NOD-505: depois de uma troca de cartão feita pela pessoa (clique), põe o foco no primeiro campo ou no verbo. */
  focar?: () => void;
};

/** ADA-242: o que a volta do Google no app vira (linha resolvida); null = segue pelo estado do servidor (convertida, escolher). */
export function linhaDoGoogleApp(r: ResultadoGoogleConta): string | null {
  switch (r) {
    case "convertida": case "escolher": return null;
    case "recusado": return "O Google não confirmou esse e-mail. Use o e-mail com código; nada mudou.";
    case "sessao": return "A sessão deste app mudou no meio do caminho. Clique em Continuar com Google de novo.";
    case "sem_resposta": return "O Google não voltou a tempo. Clique em Continuar com Google de novo.";
    default: return "Não deu para ligar o Google agora. Tente de novo ou use o e-mail.";
  }
}

/** NOD-505: para onde vai o foco depois de uma troca de cartão feita pela pessoa (deps.focar, em web/main.ts). */
// Revisão independente do PR #422: o primeiro campo; sem campo, o primeiro botão das ações que não é o verbo destrutivo
// (no logado, Trocar de conta; na confirmação de sair, Cancelar). O X do cabeçalho fica fora (fecharia com Enter).
export const FOCO_DO_CARTAO = ".cc-bloco .cc-conta input, .cc-bloco .cc-conta .cc-acoes button:not(.cp-perigo)";

/** NOD-351: as etapas que o frame `conta.abrir` pode abrir. Record total no tipo: etapa nova no contrato não compila sem estar aqui. */
const ETAPAS_PELO_CHAT: Record<EtapaPeloChat, true> = { inicio: true, entrar: true, senha: true, recuperar: true, sessoes: true, "parear-gerar": true, logado: true };

/**
 * NOD-351: a etapa que um pedido do chat pode trocar sem a pessoa perder nada: nenhuma, a de início, o pareamento antes
 * de gerar ou vencido, as sessões sem a confirmação aberta e os cartões que já terminaram (link pedido, senha salva).
 */
export function emRepouso(e: Etapa | null): boolean {
  if (e === null) return true;
  switch (e.tipo) {
    case "inicio": case "parear-pronto": return true;
    // A confirmação de sair aberta não se troca nem recolhe sozinha (a pessoa está decidindo).
    case "logado": return !e.sair;
    case "sessoes": return !e.confirmar;
    case "recuperar": return e.enviadoPara !== null;
    case "senha": return e.salva !== null;
    case "parear-gerar": return e.vencido;
    default: return false;
  }
}

const ETAPAS_DIRETAS = new Set(["inicio", "cota", "cadastro", "entrar", "recuperar", "senha", "sessoes", "parear-entrar"]);

/** O controlador: uma etapa ativa, as linhas resolvidas e a conversa onde o bloco mora. */
export function criarContaNoChat(deps: DepsConta) {
  let etapa: Etapa | null = null;
  let ocupado = false;
  let resolvidas: LinhaConta[] = [];
  let conversaId: string | null = null;
  /** NOD-351: a etapa atual foi aberta pelo chat e a pessoa ainda não tocou nela (outro pedido do chat pode trocá-la). */
  let intocada = false;
  let pararPoll: (() => void) | null = null;
  const campo = deps.campo;
  const intervalo = deps.intervalo ?? ((fn, ms) => { const t = setInterval(fn, ms); return () => clearInterval(t); });

  const mudar = (e: Etapa | null) => {
    etapa = e;
    intocada = false;
    deps.aoMudar();
    if (e?.tipo === "sessoes" && !e.dados && !e.erro) void carregarSessoes(e);
  };
  const resolver = (linha: string, tipo: LinhaConta["tipo"] = "ok") => { pollParar(); resolvidas = [...resolvidas, { texto: linha, tipo }].slice(-6); mudar(null); };
  /** NOD-505: troca de cartão pedida pela pessoa (clique): depois do desenho, o foco vai para o primeiro campo ou o verbo. */
  const irPara = (e: Etapa | null) => { mudar(e); deps.focar?.(); };
  function pollParar() { pararPoll?.(); pararPoll = null; }
  function poll(fn: () => Promise<boolean>, ms = 2000) {
    pollParar();
    let rodando = false;
    pararPoll = intervalo(() => {
      if (rodando) return;
      rodando = true;
      void fn().then((parar) => { if (parar) pollParar(); }, () => undefined).finally(() => { rodando = false; });
    }, ms);
  }
  /** "Conferindo…": o botão fica desabilitado e um segundo clique (ou Enter) não manda de novo. */
  async function trabalhar(fn: () => Promise<void>): Promise<void> {
    if (ocupado) return;
    ocupado = true;
    deps.aoMudar();
    try { await fn(); } finally { ocupado = false; deps.aoMudar(); }
  }
  const comErro = async (fn: () => Promise<void>, aoErro: (frase: string) => void) => {
    try { await fn(); } catch (e) { aoErro(fraseDoErro(e)); }
  };

  async function carregarSessoes(aberta: Extract<Etapa, { tipo: "sessoes" }>): Promise<void> {
    try {
      const dados = await deps.api().sessoes();
      if (etapa === aberta) mudar({ ...aberta, dados });
    } catch {
      if (etapa === aberta) mudar({ ...aberta, erro: true });
    }
  }

  async function etapaInicial(qual: string): Promise<Etapa> {
    switch (qual) {
      case "cota": return { tipo: "inicio", cota: true };
      case "cadastro": return { tipo: "cadastro", erro: null };
      case "email": return deps.texto?.() && deps.api().codigo ? { tipo: "email", erro: null } : { tipo: "cadastro", erro: null };
      case "entrar": return { tipo: "entrar", erro: null };
      case "recuperar": return { tipo: "recuperar", enviadoPara: null };
      case "senha": return { tipo: "senha", erro: null, salva: null };
      case "parear-entrar": return { tipo: "parear-entrar", simbolos: null, erro: null };
      case "sessoes": return { tipo: "sessoes", dados: null, confirmar: false, erro: false };
      case "logado": return { tipo: "logado" };
      default: return { tipo: "inicio" };
    }
  }

  /** Abre um cartão. `pelaInterface`: começou pelo menu, então vai para a conversa do Nod. */
  async function abrir(qual: string, pelaInterface = true, erro: string | null = null): Promise<void> {
    pollParar();
    const nod = pelaInterface ? deps.conversaDoNod() : null;
    conversaId = nod?.conversaId ?? deps.conversaDaTela();
    if (nod) deps.irParaConversa(nod.conversaId, nod.agenteId);
    if (qual === "parear-gerar") return gerarPareamento();
    // NOD-406: o "entrar" pode abrir já com o motivo (a volta recusada do Google da equipe).
    mudar(qual === "entrar" && erro ? { tipo: "entrar", erro } : await etapaInicial(ETAPAS_DIRETAS.has(qual) ? qual : "inicio"));
  }

  /**
   * NOD-351: o frame `conta.abrir` (um bot chamou abrir_conta). O cartão abre na conversa DO FRAME, não na da tela nem na
   * do Nod, e só com uma etapa da lista do chat (o frame é dado: etapa fora dela, ou conversa vazia, não abre nada). Não
   * passa por cima do que a pessoa está fazendo: com um envio em curso ou uma etapa fora do repouso (formulário,
   * código, escolha, confirmação, pareamento em curso), o pedido é ignorado, a não ser que essa etapa também tenha vindo
   * do chat e a pessoa ainda não tenha tocado nela nem escrito nada (aí o pedido novo vale, mesmo noutra conversa). Não chama API nenhuma: o frame chega em
   * todas as abas e aparelhos da pessoa, e o pareamento abre no botão "Gerar código" (gerar invalida o código anterior).
   * Em outra conversa, as linhas resolvidas da anterior não vão junto.
   */
  async function abrirPeloChat(qual: unknown, conversa: unknown): Promise<boolean> {
    if (typeof qual !== "string" || !Object.hasOwn(ETAPAS_PELO_CHAT, qual)) return false;
    if (typeof conversa !== "string" || !conversa) return false;
    if (ocupado) return false;
    if (!emRepouso(etapa) && !(intocada && !(deps.digitado?.() ?? false))) return false;
    pollParar();
    if (conversa !== conversaId) resolvidas = [];
    conversaId = conversa;
    // NOD-505: o frame é dado. Quem já está numa conta nunca recebe o formulário de entrar vazio pelo chat: vê a conta
    // atual, com Trocar de conta e Sair (o servidor já manda `logado`; esta guarda cobre o servidor de antes).
    const etapaDoChat = qual === "entrar" && deps.emailDaConta?.() ? "logado" : qual;
    mudar(etapaDoChat === "parear-gerar" ? { tipo: "parear-pronto" } : await etapaInicial(etapaDoChat));
    intocada = true;
    return true;
  }

  /** Retoma o que ficou aberto no servidor (código pendente, escolha). Chamado no boot e na volta do Google. */
  async function retomar(): Promise<EstadoContaDto | null> {
    const e = await deps.api().estado().catch(() => null);
    deps.contaMudou(e);
    if (!e) return null;
    if (e.escolha) { conversaId ??= deps.conversaDoNod()?.conversaId ?? deps.conversaDaTela(); mudar({ tipo: "escolha", email: e.escolha.email, espaco: e.escolha.espaco, falhou: false, confirmado: false }); }
    else if (e.verificando && !etapa) { conversaId ??= deps.conversaDoNod()?.conversaId ?? deps.conversaDaTela(); mudar({ tipo: "codigo", email: e.verificando.email, restantes: null, vencido: false, reenviado: false }); }
    return e;
  }

  async function irParaEscolha(email: string, confirmado: boolean): Promise<void> {
    const e = await deps.api().estado().catch(() => null);
    mudar({ tipo: "escolha", email, espaco: e?.escolha?.espaco ?? null, falhou: false, confirmado });
  }

  async function gerarPareamento(): Promise<void> {
    await trabalhar(async () => {
      try {
        const { codigo, expiraEm } = await deps.api().gerarPareamento();
        mudar({ tipo: "parear-gerar", codigo, expiraEm, pedido: null, vencido: false });
        poll(async () => {
          if (etapa?.tipo !== "parear-gerar") return true;
          if (deps.agora() >= etapa.expiraEm && !etapa.pedido) { mudar({ ...etapa, vencido: true }); return true; }
          const { pareamento: p } = await deps.api().pareamento();
          if (etapa?.tipo !== "parear-gerar") return true;
          if (p?.estado === "pedido" && p.simbolos) { mudar({ ...etapa, pedido: { aparelho: p.aparelho ?? "Outro computador", simbolos: p.simbolos } }); return true; }
          if (!p || p.estado === "trocado") { mudar({ ...etapa, vencido: true }); return true; }
          deps.aoMudar(); // o relógio do código
          return false;
        });
      } catch (e) {
        resolver(fraseDoErro(e), "recusado");
      }
    });
  }

  function tocando<A extends unknown[], R>(m: Record<string, (...a: A) => R>): Record<string, (...a: A) => R> {
    return Object.fromEntries(Object.entries(m).map(([k, f]) => [k, (...a: A) => { intocada = false; return f(...a); }]));
  }

  const acoes: Record<string, (el: ElAcao) => Promise<void> | void> = {
    "conta-abrir": (el) => abrir(el.dataset.etapa ?? "inicio", true),
    "conta-ir": (el) => { pollParar(); void etapaInicial(el.dataset.etapa ?? "inicio").then(irPara); },
    // NOD-505: o cartão logado. Trocar abre o formulário de entrar (entrar noutra conta troca a sessão); Sair é o do menu.
    "conta-trocar": () => { pollParar(); irPara({ tipo: "entrar", erro: null }); },
    "conta-sair": () => { if (etapa?.tipo === "logado") irPara({ tipo: "logado", sair: true }); },
    "conta-sair-voltar": () => { if (etapa?.tipo === "logado") irPara({ tipo: "logado" }); },
    "conta-sair-confirmar": () => trabalhar(async () => {
      if (etapa?.tipo !== "logado" || !etapa.sair) return;
      if (!deps.sair) return resolver("Para sair, abra Configurações, na seção Conta.", "recusado");
      try { await deps.sair(); } catch (e) { resolver(fraseDoErro(e), "recusado"); }
    }),
    "conta-fechar": () => {
      pollParar();
      const e = etapa;
      // Fechar o código ou o cartão de início deixa o espaço como está; a linha só diz isso.
      const feito = (e?.tipo === "recuperar" && e.enviadoPara !== null) || (e?.tipo === "senha" && e.salva !== null);
      resolver(e?.tipo === "inicio" ? `Seu espaço continua só ${nesteAparelho()}. Dá para criar a conta depois, pelo menu.` : e?.tipo === "recuperar" && e.enviadoPara ? "Link de recuperação pedido." : e?.tipo === "senha" && e.salva !== null ? "Senha nova salva." : e?.tipo === "logado" ? "Cartão de conta fechado. Nada mudou." : "Fechado.", feito ? "ok" : "recusado");
    },
    "conta-google": () => {
      const ponte = deps.noApp() && deps.texto?.() ? deps.googleNoApp?.() ?? null : null;
      return ponte ? googleNoApp(ponte) : trabalhar(async () => {
      try {
        const { url } = await deps.api().google(deps.noApp());
        if (deps.noApp()) mudar({ tipo: "google-app" });
        deps.abrirUrl(url);
      } catch (e) {
        resolver(fraseDoErro(e), "recusado");
      }
    });
    },
    "conta-google-cancelar": async () => {
      if (etapa?.tipo !== "google-app-esperando") return;
      resolver("Fechado. Nada mudou.", "recusado");
      await deps.googleNoApp?.()?.cancelar().catch(() => undefined);
    },
    "conta-reler": () => trabalhar(async () => {
      const e = await retomar();
      if (etapa?.tipo !== "google-app") return;
      if (e?.conta) resolver(`Conta criada: ${e.conta.email}.`);
    }),
    "conta-reenviar": () => trabalhar(async () => {
      if (etapa?.tipo !== "codigo") return;
      const atual = etapa;
      await comErro(async () => { const r = await deps.api().reenviar(); mudar({ ...atual, vencido: false, restantes: null, reenviado: r.enviado, naoEnviado: !r.enviado, erro: null }); }, (erro) => mudar({ ...atual, reenviado: false, restantes: null, erro }));
    }),
    "conta-importar": () => trabalhar(async () => {
      if (etapa?.tipo !== "escolha") return;
      const atual = etapa;
      try {
        const r = await deps.api().importar();
        if (r.resultado === "falhou") return mudar({ ...atual, falhou: true, incerto: false });
        const resumo = resumoDoEspaco(r.contagem);
        resolver(`Levado para ${atual.email}${resumo ? `: ${resumo}` : ""}.`);
        await deps.entrou(r.trocaApp);
      } catch (e) {
        // Recusa do servidor (4xx) = a transação voltou, nada mudou. Sem resposta (rede) ou 5xx de fora = não se sabe.
        // 401/403 = sem sessão aqui (talvez porque a importação já foi): nem "nada mudou", nem "tente de novo".
        const status = e instanceof ErroApi ? e.status : 0;
        const semSessao = status === 401 || status === 403;
        const recusado = !semSessao && status >= 400 && status < 500;
        mudar({ ...atual, falhou: true, incerto: !recusado && !semSessao, semSessao });
      }
    }),
    "conta-ir-entrar": () => irPara({ tipo: "entrar", erro: null }),
    "conta-outra": () => trabalhar(async () => {
      await deps.api().outra().catch(() => undefined);
      irPara({ tipo: "cadastro", erro: null });
    }),
    "conta-cancelar": () => trabalhar(async () => {
      await deps.api().cancelar().catch(() => undefined);
      resolver(`Seu espaço continua só ${nesteAparelho()}.`, "recusado");
    }),
    "conta-sessoes-confirmar": () => { if (etapa?.tipo === "sessoes") mudar({ ...etapa, confirmar: true }); },
    "conta-sessoes-voltar": () => { if (etapa?.tipo === "sessoes") mudar({ ...etapa, confirmar: false }); },
    "conta-sessoes-reler": () => { if (etapa?.tipo === "sessoes") mudar({ ...etapa, dados: null, confirmar: false, erro: false }); },
    "conta-sair-outras": () => trabalhar(async () => {
      try {
        const { encerradas } = await deps.api().sairDasOutras();
        resolver(encerradas === 1 ? "1 sessão encerrada." : `${encerradas} sessões encerradas.`);
      } catch (e) {
        resolver(fraseDoErro(e), "recusado");
      }
    }),
    "conta-parear-gerar": () => gerarPareamento(),
    // #84 (revisão do PR #85): só aqui o código do link do QR sai do aparelho.
    "conta-parear-confirmar": () => (etapa?.tipo === "parear-confirmar" ? pedirCodigo(etapa.codigo) : undefined),
    "conta-parear-decidir": (el) => trabalhar(async () => {
      const confirmar = el.dataset.confirmar === "sim";
      try {
        const { estado } = await deps.api().decidirPareamento(confirmar);
        resolver(estado === "confirmado" ? "Computador conectado." : confirmar ? "O pedido não vale mais. Gere outro código." : "Pedido recusado. Ninguém entrou.", estado === "confirmado" ? "ok" : "recusado");
      } catch (e) {
        resolver(fraseDoErro(e), "recusado");
      }
    }),
  };

  /**
   * ADA-242 (ADR-157 §3): o Google dentro do app. O processo principal abre o loopback, a página pede a URL com o
   * desafio, o processo principal abre o navegador e troca o código com a prova. A espera (até 5 min) não prende o
   * cartão em "ocupado": Cancelar fecha a porta e a volta tardia é ignorada.
   */
  async function googleNoApp(ponte: PonteGoogleConta): Promise<void> {
    let url: string;
    try {
      ocupado = true;
      deps.aoMudar();
      const a = await ponte.abrir();
      if (!a || !deps.api().googleApp) throw new AppDesatualizado();
      url = (await deps.api().googleApp!(a.porta, a.estado)).url;
    } catch (e) {
      await ponte.cancelar().catch(() => undefined);
      return resolver(fraseDoErro(e), "recusado");
    } finally {
      ocupado = false;
    }
    mudar({ tipo: "google-app-esperando" });
    const { resultado } = await ponte.ir(url).catch(() => ({ resultado: "falhou" as const }));
    if (etapa?.tipo !== "google-app-esperando") return; // cancelado ou trocado
    const linha = linhaDoGoogleApp(resultado);
    if (linha) return resolver(linha, "recusado");
    etapa = null;
    const e = await retomar();
    if (resultado === "convertida") resolver(e?.conta ? `Conta criada: ${e.conta.email}. Seu espaço agora entra de qualquer lugar.` : "Google ligado à sua conta.");
    else if (!e?.escolha) resolver("Esse Google já tem conta. Abra o menu e entre nela.", "recusado");
  }

  const forms: Record<string, (form: Formulario) => Promise<void>> = {
    "conta-email": (form) => trabalhar(async () => {
      const email = campo(form, "email").trim();
      const pedirCodigo = deps.api().codigo;
      if (!pedirCodigo) return mudar({ tipo: "cadastro", erro: null });
      await comErro(async () => {
        const r = await pedirCodigo(email);
        mudar({ tipo: "codigo", email: r.email, restantes: null, vencido: false, reenviado: false, naoEnviado: !r.enviado });
      }, (erro) => mudar({ tipo: "email", erro }));
    }),
    "conta-cadastro": (form) => trabalhar(async () => {
      const email = campo(form, "email").trim();
      if (senhaCurta(campo(form, "senha"))) return mudar({ tipo: "cadastro", erro: SENHA_CURTA });
      await comErro(async () => {
        const r = await deps.api().cadastrar(email, campo(form, "senha"));
        mudar({ tipo: "codigo", email: r.email, restantes: null, vencido: false, reenviado: false, naoEnviado: !r.enviado });
      }, (erro) => mudar({ tipo: "cadastro", erro }));
    }),
    "conta-codigo": (form) => trabalhar(async () => {
      if (etapa?.tipo !== "codigo") return;
      const atual = etapa;
      const codigo = campo(form, "codigo");
      await comErro(async () => {
        const r = await deps.api().verificar(codigo);
        if (r.resultado === "errado") {
          if (r.restantes <= 0) return mudar({ ...atual, vencido: true, restantes: null });
          return mudar({ ...atual, restantes: r.restantes, reenviado: false, erro: null });
        }
        if (r.resultado === "vencido") return mudar({ ...atual, vencido: true, restantes: null });
        // Pessoa de time (ADR-030): o e-mail está provado, mas ela entra só pelo Google.
        if (r.resultado === "pelo_google") return mudar({ tipo: "cadastro", erro: `${r.email} entra pelo Google. Volte e use Continuar com o Google.` });
        if (r.resultado === "convertida") {
          resolver(`Conta criada: ${r.email}. Seu espaço agora entra de qualquer lugar.`);
          deps.contaMudou(await deps.api().estado().catch(() => null));
          return;
        }
        await irParaEscolha(r.email, true);
      }, (erro) => mudar({ ...atual, restantes: null, reenviado: false, erro }));
    }),
    "conta-entrar": (form) => trabalhar(async () => {
      await comErro(async () => {
        const r = await deps.api().entrar(campo(form, "email").trim(), campo(form, "senha"));
        if (r.resultado === "recusado") return mudar({ tipo: "entrar", erro: "E-mail ou senha não conferem. Se você excluiu a conta há mais de 30 dias, ela e os dados foram apagados." });
        if (r.resultado === "escolher") return irParaEscolha(r.email, false);
        resolver("Você entrou na sua conta.");
        await deps.entrou(r.trocaApp);
      }, (erro) => mudar({ tipo: "entrar", erro }));
    }),
    "conta-recuperar": (form) => trabalhar(async () => {
      const email = campo(form, "email").trim();
      // Resposta neutra: o mesmo cartão exista a conta ou não (só o limite e o e-mail inválido mudam a frase).
      await comErro(async () => { await deps.api().recuperar(email); mudar({ tipo: "recuperar", enviadoPara: email }); }, (frase) => resolver(frase));
    }),
    "conta-senha": (form) => trabalhar(async () => {
      const nova = campo(form, "nova");
      if (nova !== campo(form, "nova2")) return mudar({ tipo: "senha", erro: "As duas senhas novas não são iguais.", salva: null });
      if (senhaCurta(nova)) return mudar({ tipo: "senha", erro: SENHA_CURTA, salva: null });
      await comErro(async () => {
        const r = await deps.api().trocarSenha(campo(form, "atual"), nova);
        mudar(r.resultado === "trocada" ? { tipo: "senha", erro: null, salva: r.encerradas } : { tipo: "senha", erro: "A senha atual não confere.", salva: null });
      }, (erro) => mudar({ tipo: "senha", erro, salva: null }));
    }),
    "conta-parear-pedir": (form) => pedirCodigo(campo(form, "codigo")),
  };

  /** No computador (ou celular) novo: manda o código e espera a confirmação no que já está na conta. */
  function pedirCodigo(codigo: string): Promise<void> {
    return trabalhar(async () => {
      await comErro(async () => {
        const r = await deps.api().pedirPareamento(codigo);
        if (r.resultado === "invalido") return mudar({ tipo: "parear-entrar", simbolos: null, erro: "Esse código não vale. Gere outro no computador onde você já entrou." });
        mudar({ tipo: "parear-entrar", simbolos: r.simbolos, erro: null });
        poll(async () => {
          if (etapa?.tipo !== "parear-entrar") return true;
          const s = await deps.api().esperarPareamento();
          if (s.estado === "esperando") return false;
          if (s.estado === "entrou") { resolver("Computador conectado."); await deps.entrou(s.trocaApp); }
          // Este computador tinha trabalho no espaço provisório: a mesma escolha do "entrar" (levar ou não).
          else if (s.estado === "escolher") await irParaEscolha(s.email, false);
          else mudar({ tipo: "parear-entrar", simbolos: null, erro: s.estado === "recusado" ? "O pedido foi recusado no outro computador." : "O código venceu. Gere outro." });
          return true;
        });
      }, (erro) => mudar({ tipo: "parear-entrar", simbolos: null, erro }));
    });
  }

  return {
    /** O bloco ao vivo desta conversa (vazio fora dela). */
    blocoNaConversa(id: string): string {
      // O estado pode chegar antes da frota (boot): o cartão pendente se liga à conversa do Nod quando ela existir.
      if ((etapa || resolvidas.length) && !conversaId) conversaId = deps.conversaDoNod()?.conversaId ?? deps.conversaDaTela();
      if (id !== conversaId) return "";
      return htmlBlocoConta({ etapa, ocupado, resolvidas, google: deps.google(), agora: deps.agora(), equipe: deps.equipe?.() ?? null, texto: (deps.texto?.() ?? false) && !!deps.api().codigo, origem: deps.origem?.() ?? null, email: deps.emailDaConta?.() ?? null });
    },
    /**
     * NOD-505 (o padrão da ADR-191 para os cartões que esperam a pessoa): ela mandou uma mensagem nesta conversa, então
     * o cartão de conta que estava parado aqui recolhe numa linha. Só o que não perde nada: em repouso (logado, início,
     * sessões sem a confirmação, pareamento antes do código) ou aberto pelo chat, intocado e sem nada digitado. Um
     * formulário em uso, um código esperando ou um envio em curso ficam.
     *
     * O bloco é ao vivo e mora no fim da conversa (nunca vira mensagem do transcript): uma linha resolvida antes da
     * mensagem nova ficaria embaixo dela e de tudo o que viesse depois, presa no fim (o problema 2 da ADR-191). Por isso
     * as linhas de antes saem aqui; a linha do cartão recolhido agora também sai na mensagem seguinte (revisão do PR #422).
     */
    conversaSeguiu(id: string): boolean {
      if (id !== conversaId) return false;
      if (resolvidas.length) { resolvidas = []; deps.aoMudar(); }
      if (!etapa || ocupado) return false;
      if (!emRepouso(etapa) && !(intocada && !(deps.digitado?.() ?? false))) return false;
      resolver("Cartão de conta fechado: a conversa seguiu.", "recusado");
      return true;
    },
    abrir,
    abrirPeloChat,
    /**
     * #84: o código que veio no link do QR abre, na conversa do Nod, a confirmação "Conectar a esta conta". Não manda
     * nada: o pedido só sai no clique (revisão do PR #85, CSRF de login). Código fora do formato não abre nada.
     */
    async confirmarCodigoDoLink(codigo: string): Promise<void> {
      if (!/^\d{6}$/.test(codigo)) return;
      await abrir("parear-entrar");
      mudar({ tipo: "parear-confirmar", codigo });
    },
    retomar,
    /** A volta do Google (`?conta=`): o que o servidor fez vira a linha ou o cartão certo. */
    async aoVoltarDoGoogle(r: string): Promise<void> {
      conversaId ??= deps.conversaDoNod()?.conversaId ?? deps.conversaDaTela();
      const e = await retomar();
      if (r === "recusado") resolver("O Google não confirmou esse e-mail. Crie com e-mail e senha; nada mudou.", "recusado");
      else if (r === "convertida" && e?.conta) resolver(`Conta criada: ${e.conta.email}.`);
      else if (r === "entrou") resolver("Você entrou na sua conta.");
    },
    /** Outra sessão: nada do cartão anterior fica. */
    descartar(): void { pollParar(); etapa = null; ocupado = false; resolvidas = []; conversaId = null; },
    // Qualquer toque da pessoa no cartão o tira do "aberto pelo chat e intocado".
    acoes: tocando(acoes),
    forms: tocando(forms),
    /** Para os testes. */
    etapa: () => etapa,
  };
}

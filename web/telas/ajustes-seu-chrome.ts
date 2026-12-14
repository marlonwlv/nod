import type { RespostaSeuChrome, SeuChromeDto } from "../../src/contracts/seu-chrome.ts";
import { grupoConfig, linhaConfig } from "../lib/linha-config.ts";
import { esc } from "../lib/render.ts";
import type { TelaSeuChrome } from "../lib/seu-chrome.ts";

/**
 * Configurações › Computadores › "Seu Chrome" (ADR-208; Paper "Seu Chrome"): os bots usam abas do Chrome da pessoa, pela
 * extensão do nod. Três momentos: instalar a extensão, conectar (o código que ela confirma na extensão) e, conectado,
 * ligar ou desligar "Os bots usam este Chrome" e desconectar.
 */
const SISTEMA: Record<SeuChromeDto["plataforma"], string> = { darwin: "Mac", win32: "Windows", linux: "Linux" };

function linhasDoChrome(c: SeuChromeDto): string[] {
  return [
    linhaConfig({
      titulo: c.nome,
      detalhe: c.ligado ? `Extensão ${c.versao} · ${SISTEMA[c.plataforma]}` : "O Chrome está fechado ou a extensão está desligada.",
      status: c.ligado ? { texto: "Conectado", tom: "ok", vivo: true } : { texto: "Desligado", tom: "neutro", vivo: true },
    }),
    linhaConfig({
      titulo: "Os bots usam este Chrome",
      detalhe: c.usar
        ? "Na conversa, o bot abre as páginas numa aba do seu Chrome, com os logins que você já tem. Rotinas e salas seguem no navegador do bot."
        : "Desligado: os bots usam o navegador deles. Este Chrome continua conectado.",
      controle: { tipo: "switch", ligado: c.usar, acao: "chrome-usar", dados: { chrome: c.id, usar: c.usar ? "0" : "1" } },
    }),
    linhaConfig({ titulo: "Desconectar", detalhe: "A extensão deixa de receber pedidos dos bots. Para voltar, conecte de novo.", perigo: true, controle: { tipo: "link", acao: "chrome-desconectar", dados: { chrome: c.id } } }),
  ];
}

function linhaDoCodigo(tela: TelaSeuChrome): string {
  const codigo = tela.pareamento!.codigo;
  return linhaConfig({
    titulo: tela.entregue ? "Confirme no Chrome" : "Digite este código na extensão",
    detalhe: tela.entregue
      ? "Abrimos uma aba da extensão. Confira se o código é o mesmo e toque em Conectar. Vale por 2 minutos."
      : "No Chrome, toque no ícone do nod, depois em Conectar ao nod, e digite o código. Vale por 2 minutos.",
    controle: { tipo: "html", html: `<code class="lc-selo cfg-chrome-codigo" aria-label="Código ${esc(codigo.split("").join(" "))}">${esc(codigo)}</code>` },
    attrs: 'role="status"',
  });
}

export function htmlAjustesSeuChrome(p: { dados: RespostaSeuChrome | null; tela: TelaSeuChrome }): string {
  const d = p.dados;
  // Sem a resposta do servidor ainda, ou servidor sem o recurso (extensaoId vazio): o bloco não aparece.
  if (!d || d.extensaoId === "") return "";
  const { tela } = p;
  const linhas: string[] = d.chromes.flatMap(linhasDoChrome);
  const conectarOutro = d.chromes.length > 0 && !tela.esteConectado && tela.extensao === "instalada";
  if (d.chromes.length === 0 || conectarOutro) {
    const instalar = `<a class="bt sm${tela.extensao === "instalada" ? "" : " pri"}" href="${esc(d.loja)}" target="_blank" rel="noopener" data-act="chrome-instalar">Instalar no Chrome</a>`;
    const conectar = `<button type="button" class="bt sm${tela.extensao === "instalada" ? " pri" : ""}" data-act="chrome-conectar">${tela.extensao === "instalada" ? "Conectar" : "Já instalei"}</button>`;
    linhas.push(linhaConfig({
      titulo: conectarOutro ? "Conectar este Chrome" : "Usar o seu Chrome",
      detalhe: tela.extensao === "sem_chrome"
        ? "Os bots abrem abas no seu Chrome, num grupo só deles, com os logins que você já tem. Instale a extensão do nod no Chrome e conecte com um código."
        : "Os bots abrem abas no seu Chrome, num grupo só deles, com os logins que você já tem. Você vê tudo e para quando quiser.",
      controle: { tipo: "html", html: tela.extensao === "instalada" ? conectar : `${conectar}${instalar}` },
    }));
  }
  if (tela.pareamento) linhas.push(linhaDoCodigo(tela));
  if (tela.erro) linhas.push(linhaConfig({ titulo: tela.erro, status: { texto: "Não deu", tom: "erro", vivo: true } }));
  const nota = "O bot só mexe nas abas que ele mesmo abre. Bancos, corretoras, cofres de senha, contas e sites do governo ficam bloqueados até você liberar o site na extensão. Para parar: o menu da extensão, Alt+Shift+K ou o Cancelar da faixa do Chrome.";
  return `<section class="espaco-secao cfg-secao cfg-seu-chrome" aria-label="Seu Chrome">${grupoConfig("Seu Chrome", linhas, { id: "seu-chrome", nota })}</section>`;
}

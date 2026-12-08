import type { PayloadPropostaApp } from "../../src/contracts/apps.ts";
import type { Proposta } from "../../src/contracts/conversa.ts";
import { cardProposta } from "../lib/card-proposta.ts";
import { botao, esc } from "../lib/render.ts";
import { ICONE_DA_PAGINA } from "./paginas.ts";

const FONTE: Readonly<Record<PayloadPropostaApp["fonte"], string>> = { tarefas: "o quadro do bot", conector: "um app conectado", arquivo: "um arquivo do bot", bot: "o que o bot mantém", pacote: "o pacote instalado" };
const FORMA: Readonly<Record<PayloadPropostaApp["forma"], string>> = { lista: "lista", quadro: "quadro", painel: "painel de números", doc: "doc", html: "tela do app" };

/** A frase que "Ajustar" põe na caixa: o ajuste é feito pela conversa (o card segue aberto até Criar). */
export const fraseDeAjustar = (nome: string): string => `No app ${nome}, ajusta `;

/**
 * NOD-445 (Bloco 2): o card Criar / Ajustar do app pedido pela conversa ("cria um app de vagas para a Nina"): nome, para
 * qual bot, o ícone (no título, decorativo: aria-hidden, o nome já diz o app), fonte, forma, quem vê e a regra do "pede
 * você". Criar confirma a proposta (decisoes/:id/decidir cria o app, que chega à pílula como o último pontinho); Ajustar
 * leva à caixa com a frase começada. `aberto` = a decisão de mesmo id aberta (quem chama confere).
 */
export function renderCardApp(p: Pick<Proposta, "id" | "estado">, c: PayloadPropostaApp, aberto: boolean): string {
  if (c.pacote) return renderCardInstalar(p, c, c.pacote, aberto);
  const fonte = `${FONTE[c.fonte]}${c.fonteRef ? ` (${c.fonteRef})` : ""}`;
  const linhas = [
    esc(`Mostra ${fonte} como ${FORMA[c.forma]}`),
    esc("Quem vê: só você"),
    esc(c.regraPede ? `Pede você quando: ${c.regraPede}` : "Sem regra: o app nunca acende o laranja"),
  ];
  const desfecho = p.estado === "confirmada" ? `<p class="cp-rodape">${esc(`${c.nome} está na pílula de ${c.alvoNome}.`)}</p>`
    : p.estado === "recusada" ? '<p class="cp-rodape">App não criado.</p>' : "";
  return cardProposta({
    id: p.id,
    classe: "card-app",
    logo: `<span class="cp-logo cp-app-ic" aria-hidden="true">${ICONE_DA_PAGINA[c.icone] ?? ICONE_DA_PAGINA.app}</span>`,
    titulo: aberto ? `Criar o app ${c.nome} para ${c.alvoNome}` : `App ${c.nome} de ${c.alvoNome}`,
    linhas,
    acoes: aberto ? `${botao("decidir-proposta", "Criar", { classe: "cp-sim", id: p.id })}${botao("preencher-prompt", "Ajustar", { classe: "cp-nao", dados: { texto: fraseDeAjustar(c.nome) } })}` : "",
    rodape: desfecho,
  });
}

/**
 * ADA-351: o card Instalar / Agora não de um app de terceiro (gerir_apps instalar). Diz de onde vem (repositório, autor,
 * versão), que é da comunidade (não revisado pelo nod) e o que ele vai pedir; instalar não concede nada: a página do app
 * pede cada permissão depois. A descrição e os motivos são texto do pacote (de fora): só escapados, nunca HTML.
 */
function renderCardInstalar(p: Pick<Proposta, "id" | "estado">, c: PayloadPropostaApp, pac: NonNullable<PayloadPropostaApp["pacote"]>, aberto: boolean): string {
  const linhas = [
    esc(`${pac.repo} · v${pac.versao}${pac.autor ? ` · de ${pac.autor}` : ""}`),
    esc(pac.permissoes.length ? `Vai pedir: ${pac.permissoes.map((x) => x.frase.toLowerCase()).join("; ")}` : "Não pede permissão nenhuma"),
    esc("App da comunidade, não revisado pelo nod. Instalar não dá acesso a nada: a página do app pede cada permissão."),
  ];
  // O texto do pacote (a descrição e o motivo de cada permissão) fica nos Detalhes, escapado.
  const detalhes: [string, string][] = [
    ...(pac.descricao ? [["O que faz", esc(pac.descricao)] as [string, string]] : []),
    ...pac.permissoes.map((x) => [x.frase, esc(x.motivo ? `“${x.motivo}”, diz o app (${x.id})` : x.id)] as [string, string]),
  ];
  const desfecho = p.estado === "confirmada" ? `<p class="cp-rodape">${esc(`${c.nome} está na pílula de ${c.alvoNome}.`)}</p>`
    : p.estado === "recusada" ? '<p class="cp-rodape">App não instalado.</p>' : "";
  return cardProposta({
    id: p.id,
    classe: "card-app card-instalar",
    logo: `<span class="cp-logo cp-app-ic" aria-hidden="true">${ICONE_DA_PAGINA[c.icone] ?? ICONE_DA_PAGINA.app}</span>`,
    titulo: aberto ? `Instalar o app ${c.nome} em ${c.alvoNome}` : `App ${c.nome} de ${c.alvoNome}`,
    linhas,
    detalhes,
    acoes: aberto ? `${botao("decidir-proposta", "Instalar", { classe: "cp-sim", id: p.id })}${botao("recusar-decisao", "Agora não", { classe: "cp-nao", id: p.id })}` : "",
    rodape: desfecho,
  });
}

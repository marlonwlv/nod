import {
  ACOES_GERIR_WORKSPACE,
  LEITURAS_DO_WORKSPACE,
  type ArgsGerirWorkspace,
  type EscopoDoWorkspace,
  type ErroGerirWorkspace,
  type ResultadoGerirWorkspace,
  type ServicoWorkspaceDoTime,
  type WorkspaceParaBot,
} from "../contracts/ferramentas-workspace-time.ts";
import type { CasoNod, ContextoFerramenta, SaidaCasoDeUso } from "../contracts/servicos.ts";
import type { WorkspaceAtualDto } from "../contracts/workspace-time.ts";
import { ehErroDeDominio, type ErroDeDominio } from "../domain/erro.ts";
import { log } from "../obs/log.ts";
import { EXECUTORES_WORKSPACE } from "./acoes/workspace.ts";
import { normalizar } from "./gerir-maquinas.ts";
import type { Deps } from "./tipos.ts";

/**
 * gerir_workspace (definido em 2026-12-01, ADA-252, ADR-200, ADR-135): a via do chat das ações de Ajustes › Pessoas, para
 * QUALQUER bot, na conversa com a pessoa. Cada ação chama o MESMO método do serviço da tela (EXECUTORES_WORKSPACE), no
 * escopo da pessoa dona do turno — o modelo não escolhe escopo, workspace nem quem pede. Quem pode o quê é o serviço que
 * diz (o papel é conferido lá e de novo nas funções do dono); a recusa dele volta como uma frase para o bot contar.
 *
 * Em duas fases, como o importar do gerir_canvas (NOD-263): `conferirGerirWorkspace` roda na tx do turno (as cercas) e
 * devolve o pedido; `executarPedidoDoWorkspace` roda FORA dela, porque o serviço abre a própria transação — abrir outra
 * com a do turno segurando conexão é o deadlock de pool da NOD-266. A rota interna faz as duas (chamar-ferramenta.ts);
 * `gerirWorkspace` (a entrada de DESPACHO) as junta para quem chama o caso inteiro (os testes).
 *
 * Cercas (as do gerir_times): o turno é do bot, é conversa ou criação, de primeira mão (sem procuração de colega) e não
 * foi parado. Para mudar algo, nada de fora entrou no turno (risco "muda": roda direto em todo modo, só a pedido direto da
 * pessoa). Ver e o histórico só leem; o link (a URL que deixa entrar) só sai em turno limpo, e o que voltam vai rotulado
 * como conteúdo não confiável (os nomes são escritos pelas outras pessoas do workspace).
 */

const MODOS = new Set(["conversa", "criacao"]);
const INSTRUCAO: Record<ErroGerirWorkspace, string> = {
  fora_da_conversa: "Nada mudou. gerir_workspace só vale na conversa com a pessoa, a pedido dela.",
  indisponivel: "Nada mudou. O workspace do time não está ligado neste nod: diga isso em uma frase.",
  entrada_invalida: "Nada mudou. Corrija o pedido e chame gerir_workspace de novo.",
  nao_permitido: "Nada mudou. Conte à pessoa em uma frase por que não deu; não tente por outro caminho.",
  nao_encontrado: "Nada mudou. As opções estão em opcoes: pergunte à pessoa qual é e chame de novo.",
  nome_ambiguo: "Nada mudou. Há mais de uma opção: pergunte à pessoa qual (pelo e-mail) e chame de novo com ele.",
  recusado: "Nada mudou. Conte à pessoa em uma frase o motivo.",
};

const falhaData = (erro: ErroGerirWorkspace, o: { detalhe?: string; opcoes?: string[] } = {}): ResultadoGerirWorkspace => ({
  ok: false,
  erro,
  instrucao: o.detalhe ? `${o.detalhe} ${INSTRUCAO[erro]}` : INSTRUCAO[erro],
  ...(o.opcoes ? { opcoes: o.opcoes } : {}),
});
const falha = (erro: ErroGerirWorkspace, o: { detalhe?: string; opcoes?: string[] } = {}): SaidaCasoDeUso<ResultadoGerirWorkspace> => ({ data: falhaData(erro, o) });

/** O que a fase 1 deixa para o efeito: o escopo da sessão do turno, os argumentos e se o link pode sair. */
export type PedidoWorkspace = { escopo: EscopoDoWorkspace; args: ArgsGerirWorkspace; comLink: boolean };

const CAMPOS: readonly (keyof ArgsGerirWorkspace)[] = ["acao", "emails", "papel", "convite", "desfazer", "pessoa", "dias", "limite", "nome", "endereco"];
/** O que cada ação exige (o schema é plano; o resto o serviço confere). */
function faltaNaAcao(a: ArgsGerirWorkspace): string | null {
  switch (a.acao) {
    case "convidar":
      return a.emails?.length ? null : "convidar precisa de emails";
    case "reenviar_convite":
    case "cancelar_convite":
      return a.convite?.trim() ? null : `${a.acao} precisa do convite (o e-mail)`;
    case "mudar_papel":
      return !a.pessoa?.trim() ? "mudar_papel precisa da pessoa" : !a.papel ? "mudar_papel precisa do papel (membro ou admin)" : null;
    case "ajustar":
      return a.nome?.trim() || a.endereco?.trim() ? null : "ajustar precisa do nome ou do endereço";
    default:
      return null;
  }
}

/** FASE 1, na tx do turno: as cercas. Devolve o pedido (o efeito) ou a recusa. */
export async function conferirGerirWorkspace(deps: Deps, input: ContextoFerramenta & ArgsGerirWorkspace): Promise<{ pedido: PedidoWorkspace } | SaidaCasoDeUso<ResultadoGerirWorkspace>> {
  const turno = await deps.repos.turnos.buscar(input.turnoId);
  const modo = input.plano?.modoTurno ?? turno?.origem ?? null;
  if (!turno || turno.agenteId !== input.agenteId || turno.conversaId !== input.conversaId || !modo || !MODOS.has(modo) || turno.profundidade > 0) return falha("fora_da_conversa");
  if (turno.sobProcuracaoDe != null && turno.sobProcuracaoDe !== deps.escopo.pessoaId) return falha("fora_da_conversa", { detalhe: "Este turno é um pedido de outra pessoa." });
  const agente = await deps.repos.agentes.buscar(input.agenteId);
  if (!agente || agente.ownerId !== deps.escopo.pessoaId) return falha("fora_da_conversa", { detalhe: "O workspace é da pessoa: só um bot dela, falando com ela, mexe nele." });
  if (turno.pararSolicitadoEm != null || turno.estado === "interrompido") return falha("fora_da_conversa", { detalhe: "Este turno foi parado." });
  if (!deps.services.workspaceDoTime) return falha("indisponivel");
  if (!(ACOES_GERIR_WORKSPACE as readonly string[]).includes(input.acao)) return falha("entrada_invalida", { detalhe: `A ação "${String(input.acao).slice(0, 30)}" não existe.` });
  const leitura = LEITURAS_DO_WORKSPACE.includes(input.acao);
  const limpo = turno.entradaConfianca === "confiavel" && input.plano?.confiancaEntrada !== "nao_confiavel" && !(await deps.repos.turnos.contaminado(turno.id));
  if (!leitura && !limpo) return falha("fora_da_conversa", { detalhe: "Este turno leu conteúdo de fora: o workspace só muda a pedido direto da pessoa (peça que ela repita o pedido)." });
  const args = Object.fromEntries(CAMPOS.filter((c) => input[c] !== undefined).map((c) => [c, input[c]])) as ArgsGerirWorkspace;
  const falta = faltaNaAcao(args);
  if (falta) return falha("entrada_invalida", { detalhe: `${falta}.` });
  return { pedido: { escopo: { tenantId: deps.escopo.tenantId, pessoaId: deps.escopo.pessoaId }, args, comLink: limpo } };
}

const dia = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** O workspace da tela do jeito que o bot o recebe. A URL do link só em turno limpo (o DTO já a tira de quem não gere). */
export function workspaceParaBot(w: WorkspaceAtualDto, comLink: boolean): WorkspaceParaBot {
  return {
    nome: w.nome,
    endereco: w.endereco,
    pessoal: w.pessoal,
    seu_papel: w.papel,
    sem_dono: w.semDono,
    dominio: w.dominio,
    membros: w.membros.map((m) => ({ nome: m.nome, email: m.email, papel: m.papel, voce: m.voce })),
    convites: w.convites.map((c) => ({ email: c.email, papel: c.papel, vale_ate: dia(c.expiraEm), vencido: c.vencido, pediu_outro: c.pedido })),
    link: w.link ? { ...(comLink ? { url: w.link.url } : {}), papel: w.link.papel, vale_ate: dia(w.link.expiraEm), limite: w.link.limite, usos: w.link.usos, vencido: w.link.vencido } : null,
  };
}

/** A causa do serviço (src/use-cases/workspaces-time.ts) numa frase para o bot contar; o código vira o `erro`. */
const FRASE_DA_CAUSA: Record<string, string> = {
  papel: "Só o dono e os admins do workspace fazem isso, e ninguém muda o papel do dono por aqui (a posse se passa na tela).",
  "só dono ou admin": "Só o dono e os admins do workspace fazem isso; quem pediu é membro.",
  "não é membro": "Quem pediu não está mais neste workspace.",
  "sem conta": "Quem pediu ainda não tem conta do nod neste workspace.",
  workspace: "Este workspace não existe mais.",
  "workspace ou pessoa": "Essa pessoa não está neste workspace.",
  convite: "Esse convite não está mais aberto (já foi aceito, recusado ou cancelado).",
  pessoal: "Este é o workspace Pessoal: nele não há convites nem papéis. Para trazer pessoas, ela cria um workspace do time no seletor de workspaces.",
  endereco_em_uso: "Esse endereço já é de outro workspace.",
  endereco_reservado: "Esse endereço é reservado.",
  endereco_formato: "O endereço vai de 3 a 40 caracteres: letras minúsculas, números e hífen no meio.",
  "convite já resolvido": "Esse convite já foi aceito, recusado ou cancelado.",
  "não dá para desfazer": "Já não dá para desfazer o cancelamento desse convite.",
  nao_saiu: "O convite foi renovado, mas o e-mail não saiu. Dá para reenviar de novo daqui a pouco.",
  "link em paralelo": "Outro link foi criado agora mesmo; peça ver para pegar o que vale.",
  nome: "O nome do workspace vai de 1 a 60 caracteres.",
  papel_invalido: "O papel é membro ou admin.",
  emails: "Nenhum e-mail válido no pedido.",
  "emails: muitos": "No máximo 50 e-mails por vez: divida em partes.",
  link: "O link vale 1, 7 ou 30 dias, para 1 a 500 pessoas.",
};

function recusa(e: ErroDeDominio): ResultadoGerirWorkspace {
  const causa = typeof e.cause === "string" ? e.cause : "";
  // A causa "papel" é a do papel pedido inválido na entrada e a do papel de quem pede na função do dono.
  const frase = e.codigo === "entrada_invalida" && causa === "papel" ? FRASE_DA_CAUSA.papel_invalido : FRASE_DA_CAUSA[causa];
  const erro: ErroGerirWorkspace = e.codigo === "nao_permitido" ? "nao_permitido" : e.codigo === "nao_encontrado" ? "nao_encontrado" : e.codigo === "entrada_invalida" ? "entrada_invalida" : "recusado";
  return falhaData(erro, { detalhe: frase ?? `Não deu (${e.codigo}).` });
}

/** Acha a pessoa do workspace pelo id, pelo e-mail ou pelo nome (sem diferenciar maiúsculas e acentos). */
export function acharPessoa(pedido: string, membros: readonly { pessoaId: string; nome: string; email: string | null }[]): { ok: true; id: string; nome: string } | { ok: false; erro: "nao_encontrado" | "nome_ambiguo"; opcoes: string[] } {
  const p = pedido.trim();
  const rotulo = (m: { nome: string; email: string | null }) => (m.email ? `${m.nome} (${m.email})` : m.nome);
  const porId = membros.find((m) => m.pessoaId === p);
  if (porId) return { ok: true, id: porId.pessoaId, nome: porId.nome };
  const porEmail = membros.find((m) => m.email !== null && m.email.toLowerCase() === p.toLowerCase());
  if (porEmail) return { ok: true, id: porEmail.pessoaId, nome: porEmail.nome };
  const chave = normalizar(p);
  const iguais = chave ? membros.filter((m) => normalizar(m.nome) === chave) : [];
  const achados = iguais.length > 0 || !chave ? iguais : membros.filter((m) => normalizar(m.nome).split(" ").includes(chave));
  if (achados.length === 1 && achados[0]) return { ok: true, id: achados[0].pessoaId, nome: achados[0].nome };
  if (achados.length > 1) return { ok: false, erro: "nome_ambiguo", opcoes: achados.map(rotulo) };
  return { ok: false, erro: "nao_encontrado", opcoes: membros.map(rotulo) };
}

function acharConvite(pedido: string, convites: readonly { id: string; email: string }[]): { ok: true; id: string; email: string } | { ok: false; opcoes: string[] } {
  const p = pedido.trim().toLowerCase();
  const c = convites.find((x) => x.id === pedido.trim() || x.email.toLowerCase() === p);
  return c ? { ok: true, id: c.id, email: c.email } : { ok: false, opcoes: convites.map((x) => x.email) };
}

const ROTULO_DO_RESULTADO: Record<string, string> = { enviado: "convite enviado", ja_convidado: "já tinha convite aberto", ja_membro: "já está no workspace", invalido: "e-mail inválido", nao_saiu: "o e-mail não saiu" };

async function rodar(s: ServicoWorkspaceDoTime, p: PedidoWorkspace): Promise<ResultadoGerirWorkspace> {
  const { escopo, args: a } = p;
  switch (a.acao) {
    case "ver": {
      const w = workspaceParaBot(await s.estado(escopo), p.comLink);
      const papel = w.seu_papel === "membro" ? " A pessoa é membro: convidar, mudar papéis e o link são do dono e dos admins." : "";
      return { ok: true, acao: "ver", workspace: w, instrucao: `Responda só o que a pessoa perguntou, em poucas linhas.${papel}` };
    }
    case "historico": {
      const eventos = (await s.historico(escopo)).slice(0, 30).map((e) => ({ dia: dia(e.em), frase: e.frase }));
      return { ok: true, acao: "historico", eventos, instrucao: "Do mais novo para o mais antigo (até 30). Conte só o que a pessoa perguntou." };
    }
    case "convidar": {
      const r = await EXECUTORES_WORKSPACE["workspace.convidar"](s, escopo, { emails: a.emails ?? [], ...(a.papel ? { papel: a.papel } : {}) });
      const enviados = r.envios.filter((x) => x.resultado === "enviado").length;
      const outros = r.envios.filter((x) => x.resultado !== "enviado").map((x) => `${x.email}: ${ROTULO_DO_RESULTADO[x.resultado] ?? x.resultado}`);
      const feito = `${enviados === 1 ? "1 convite enviado" : `${enviados} convites enviados`} como ${a.papel ?? "membro"}${outros.length ? `; ${outros.join("; ")}` : ""}${r.invalidos.length ? `; não são e-mail: ${r.invalidos.join(", ")}` : ""}`;
      return { ok: true, acao: "convidar", feito, envios: r.envios.map((x) => ({ email: x.email, resultado: x.resultado })), invalidos: r.invalidos, instrucao: "Conte em uma frase quem foi convidado e o que não deu. O convite vale 7 dias; quem já tem conta recebe no chat do Nod, quem não tem, por e-mail." };
    }
    case "reenviar_convite":
    case "cancelar_convite": {
      const w = await s.estado(escopo);
      // Desfazer o cancelamento: o convite já saiu da lista de abertos, então só pelo id que o cancelar devolveu.
      // O id vai ao banco como uuid: o que não tem a forma de um nunca chega lá (o 22P02 seria um 500, não uma recusa).
      if (a.acao === "cancelar_convite" && a.desfazer && !UUID.test((a.convite ?? "").trim())) return falhaData("entrada_invalida", { detalhe: "Para desfazer, mande em convite o id que o cancelar_convite devolveu." });
      const c = a.acao === "cancelar_convite" && a.desfazer ? { ok: true as const, id: (a.convite ?? "").trim(), email: a.convite ?? "" } : acharConvite(a.convite ?? "", w.convites);
      if (!c.ok) return falhaData("nao_encontrado", { detalhe: `Não há convite aberto para "${a.convite ?? ""}".`, opcoes: c.opcoes });
      if (a.acao === "reenviar_convite") {
        const r = await EXECUTORES_WORKSPACE["workspace.reenviar_convite"](s, escopo, { conviteId: c.id });
        return { ok: true, acao: a.acao, feito: `Convite de ${r.email} reenviado; vale até ${dia(r.expiraEm)}`, instrucao: "Conte em uma frase curta." };
      }
      await EXECUTORES_WORKSPACE["workspace.cancelar_convite"](s, escopo, { conviteId: c.id, desfazer: a.desfazer === true });
      return a.desfazer
        ? { ok: true, acao: a.acao, feito: "Cancelamento desfeito: o convite voltou a valer", instrucao: "Conte em uma frase curta." }
        : { ok: true, acao: a.acao, feito: `Convite de ${c.email} cancelado (para desfazer agora: cancelar_convite com convite ${c.id} e desfazer true)`, instrucao: "Conte em uma frase curta; não cite o id." };
    }
    case "criar_link": {
      const l = await EXECUTORES_WORKSPACE["workspace.criar_link"](s, escopo, { ...(a.dias !== undefined ? { dias: a.dias } : {}), ...(a.limite !== undefined ? { limite: a.limite } : {}), ...(a.papel ? { papel: a.papel } : {}) });
      // Um link aberto por workspace: pedir de novo devolve o mesmo (o serviço), com os ajustes de quando ele nasceu.
      const outro = (a.papel !== undefined && a.papel !== l.papel) || (a.limite !== undefined && a.limite !== l.limite);
      const link = { url: l.url, papel: l.papel, vale_ate: dia(l.expiraEm), limite: l.limite };
      return {
        ok: true,
        acao: "criar_link",
        feito: `Link de convite como ${l.papel}, para até ${l.limite} pessoas, vale até ${link.vale_ate}`,
        link,
        instrucao: `${outro ? "Já havia um link aberto e ele continua o mesmo (para mudar o papel ou o limite, desligue e crie de novo). " : ""}Mande a URL para a pessoa copiar e lembre que quem tiver o link entra.`,
      };
    }
    case "desligar_link": {
      await EXECUTORES_WORKSPACE["workspace.desligar_link"](s, escopo, {});
      return { ok: true, acao: "desligar_link", feito: "Link de convite desligado: quem tinha a URL não entra mais", instrucao: "Conte em uma frase curta." };
    }
    case "mudar_papel": {
      const w = await s.estado(escopo);
      const alvo = acharPessoa(a.pessoa ?? "", w.membros);
      if (!alvo.ok) return falhaData(alvo.erro, { detalhe: alvo.erro === "nome_ambiguo" ? `Há mais de uma pessoa chamada "${a.pessoa ?? ""}".` : `"${a.pessoa ?? ""}" não está neste workspace.`, opcoes: alvo.opcoes });
      await EXECUTORES_WORKSPACE["workspace.mudar_papel"](s, escopo, { pessoaId: alvo.id, papel: a.papel ?? "" });
      return { ok: true, acao: "mudar_papel", feito: `${alvo.nome} agora é ${a.papel}`, instrucao: "Conte em uma frase curta; a pessoa é avisada no chat do Nod dela." };
    }
    case "ajustar": {
      const r = await EXECUTORES_WORKSPACE["workspace.ajustar"](s, escopo, { ...(a.nome !== undefined ? { nome: a.nome } : {}), ...(a.endereco !== undefined ? { endereco: a.endereco } : {}) });
      return { ok: true, acao: "ajustar", feito: `O workspace se chama ${r.nome}${r.endereco ? `, no endereço ${r.endereco}` : ""}`, instrucao: "Conte em uma frase curta." };
    }
  }
}

/** O EFEITO, fora da tx do turno: roda o pedido no serviço da tela; a recusa do serviço vira o resultado legível. */
export async function executarPedidoDoWorkspace(s: ServicoWorkspaceDoTime | undefined, p: PedidoWorkspace): Promise<ResultadoGerirWorkspace> {
  if (!s) return falhaData("indisponivel");
  try {
    const r = await rodar(s, p);
    log("info", "gerir_workspace", { acao: p.args.acao, ok: r.ok });
    return r;
  } catch (e) {
    if (!ehErroDeDominio(e)) throw e;
    log("info", "gerir_workspace", { acao: p.args.acao, ok: false, codigo: e.codigo });
    return recusa(e);
  }
}

/** O resultado do workspace que traz o que outras pessoas escreveram (nomes, frases do histórico): rótulo não confiável. */
export const resultadoDeFora = (r: ResultadoGerirWorkspace): boolean => r.ok && (r.acao === "ver" || r.acao === "historico");

/** As duas fases sobre os mesmos Deps (a entrada de DESPACHO; produção separa em chamar-ferramenta.ts). */
export const gerirWorkspace: CasoNod<Deps, "gerir_workspace"> = async (deps, input) => {
  const c = await conferirGerirWorkspace(deps, input);
  if (!("pedido" in c)) return c;
  return { data: await executarPedidoDoWorkspace(deps.services.workspaceDoTime, c.pedido) };
};

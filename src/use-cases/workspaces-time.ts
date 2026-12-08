import type { EnviadorEmail } from "../adapters/email/enviador.ts";
import type { ContaNoSeletorDto, ConviteDto, EnvioDeConviteDto, EventoDto, LinkDto, PreviaConviteDto, SeletorDto, WorkspaceAtualDto } from "../contracts/workspace-time.ts";
import type { PayloadMensagem } from "../contracts/mensagem.ts";
import { ErroDeDominio } from "../domain/erro.ts";
import {
  DIA_MS,
  emailDeConvite,
  enderecoSugerido,
  gere,
  iniciaisDe,
  LEMBRETE_MS,
  lerDiasDoLink,
  lerEndereco,
  lerLimiteDoLink,
  lerListaDeEmails,
  lerPapelDeConvite,
  MAX_CONVITES_POR_DIA,
  MAX_EMAILS_POR_ENVIO,
  nomeDoWorkspace,
  problemaDoEndereco,
  ROTULO_PAPEL,
  textoDaExclusao,
  textoDaPosse,
  textoDeBoasVindas,
  textoDeQuemEntrou,
  textoDeQuemSaiu,
  textoDoConviteNoChat,
  textoDoPapelNovo,
  nomeParaOsOutros,
  VALIDADE_CONVITE_MS,
  type Papel,
  type PapelDeConvite,
} from "../domain/workspace-time.ts";
import { vincularEscopo } from "../db/tx.ts";
import { log } from "../obs/log.ts";
import type * as RepoContas from "../repositories/contas.repo.ts";
import type * as RepoWs from "../repositories/workspaces-time.repo.ts";
import { hmacConta } from "../services/segredos-conta.ts";
import type { Escopo, Tx } from "../shared/types.ts";
import type { Quem, SessaoNova } from "./conta.ts";
import { importarEspaco } from "./importar-espaco.ts";

/**
 * O workspace do time (ADA-252, ADR-201): o seletor, a troca, criar, convidar, entrar pelo convite, Pessoas (papel,
 * remover, sair levando os bots), renomear, endereço, excluir e o domínio da empresa.
 *
 * Quem chama é o adaptador HTTP (rotas/workspaces-time.ts) ou o executor das ações do chat. Aqui não há HTTP: o
 * resultado que troca a sessão deste aparelho traz `sessao`, e o adaptador põe o cookie.
 *
 * Regras que valem para tudo:
 *  - a escrita de identidade passa pelas funções do dono (o repositório); o papel de quem pede é conferido lá, de novo;
 *  - o aviso no chat (convite, quem entrou, papel novo) sai DEPOIS do commit, na transação da pessoa que recebe; a falha
 *    dele não desfaz a ação (fica no log);
 *  - o token do convite nunca vai para log nem para quem não pode copiá-lo (só dono e admin veem o link).
 */

type PayloadWorkspace = Extract<PayloadMensagem, { kind: "workspace" }>;
export type Aviso = { escopo: Escopo; texto: string; payload: PayloadWorkspace };

export type DepsWorkspaces = {
  transacao<T>(fn: (trx: Tx) => Promise<T>): Promise<T>;
  segredo: string;
  enviador: EnviadorEmail;
  /** URL pública do app: o link do convite é `${urlBase}/c/<token>`. */
  urlBase: string;
  agora(): number;
  ws: typeof RepoWs;
  contas: typeof RepoContas;
  /** A troca de sessão do serviço de conta (ADR-201 §1), na transação de quem chama. */
  trocar(trx: Tx, q: Quem, destino: Escopo): Promise<{ sessao: SessaoNova; trocaApp: string | null }>;
  /** O Nod escreve no chat da pessoa (transação escopada dela). */
  avisar(a: Aviso): Promise<void>;
  /** As sessões revogadas por aqui saem do cache da guarda na hora. */
  esquecerSessoes(escopo: Escopo): void;
};

export type ComSessao<T> = T & { sessao: SessaoNova; trocaApp: string | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** QA-380 (r452): a janela em que reenviar o mesmo convite de novo devolve o mesmo, sem token novo nem outro e-mail. */
const REENVIO_RECENTE_S = 60;
const naoPermitido = (cause: string) => new ErroDeDominio("nao_permitido", { cause });
const invalido = (cause: string) => new ErroDeDominio("entrada_invalida", { cause });
const naoEncontrado = (cause: string) => new ErroDeDominio("nao_encontrado", { cause });
const estadoInvalido = (cause: string) => new ErroDeDominio("estado_invalido", { cause });

/** O código das funções do dono vira o erro da tabela fixa (erros.ts); a causa vai só ao log e à tela que a conhece. */
function erroDoCodigo(codigo: string): ErroDeDominio {
  switch (codigo) {
    case "nao_permitido":
      return naoPermitido("papel");
    case "nao_encontrado":
      return naoEncontrado("workspace ou pessoa");
    case "endereco_em_uso":
      return estadoInvalido("endereco_em_uso");
    case "dominio_em_uso":
      return estadoInvalido("dominio_em_uso");
    case "dominio_publico":
      return invalido("dominio_publico");
    case "precisa_sucessor":
      return invalido("precisa_sucessor");
    case "sozinho":
      return estadoInvalido("sozinho");
    case "nome_diferente":
      return invalido("nome_diferente");
    default:
      return invalido(codigo);
  }
}

export function servicoWorkspaces(d: DepsWorkspaces) {
  const { ws, contas } = d;

  /** O token do convite: HMAC do id e da validade (reenviar troca a validade e, com ela, o token). Só o HMAC dele vai ao banco. */
  const tokenDo = (id: string, expiraEm: number) => hmacConta(d.segredo, "convite", id, String(expiraEm)).toString("base64url");
  const hashDo = (token: string) => hmacConta(d.segredo, "convite-hash", token);
  const linkDo = (token: string) => `${d.urlBase}/c/${token}`;

  async function avisarDepois(avisos: Aviso[]): Promise<void> {
    for (const a of avisos) {
      await d.avisar(a).catch((erro: unknown) => log("aviso", "workspace_aviso_falhou", { tenant_id: a.escopo.tenantId, pessoa_id: a.escopo.pessoaId, tipo: a.payload.tipo, erro: erro instanceof Error ? erro.name : "desconhecido" }));
    }
  }

  /** A conta da sessão. Pessoa de antes das contas (com e-mail provado pelo Google, ADR-030) ganha a conta agora. */
  async function contaDe(trx: Tx, escopo: Escopo): Promise<{ id: string; email: string }> {
    const ja = await contas.contaDaPessoa(trx, escopo);
    if (ja) return { id: ja.id, email: ja.email };
    const email = await contas.emailLegado(trx, escopo);
    if (!email) throw naoPermitido("sem conta");
    const existente = await contas.contaPorEmail(trx, email);
    const contaId = existente?.id ?? (await contas.criarConta(trx, email)) ?? (await contas.contaPorEmail(trx, email))?.id;
    if (!contaId) throw estadoInvalido("conta não criada");
    // A conta desse e-mail já pode estar neste tenant por outra pessoa (não deveria): aí não liga de novo.
    if (!(await contas.ligarContaPessoa(trx, contaId, escopo)) && !(await contas.contaDaPessoa(trx, escopo))) throw estadoInvalido("conta já ligada a outra pessoa");
    return { id: contaId, email };
  }

  /**
   * A pessoa de antes (sem conta, com o e-mail do login Google) ganha a conta antes de ser desligada por outra pessoa
   * (remover, excluir), como no sair: sem ela não há Pessoal para onde levar os bots nem chat para o aviso, e com o e-mail
   * apagado pela função do dono ela ficaria sem como entrar (QA do PR #427). Sem e-mail nenhum, segue sem conta.
   */
  async function contaSeTiverEmail(trx: Tx, escopo: Escopo): Promise<void> {
    if ((await contas.contaDaPessoa(trx, escopo)) || !(await contas.emailLegado(trx, escopo))) return;
    await contaDe(trx, escopo);
  }

  function exigirSessao(q: Quem): { escopo: Escopo; sid: string } {
    if (!q.escopo || !q.sid) throw naoPermitido("sem sessão");
    return { escopo: q.escopo, sid: q.sid };
  }

  async function papelDe(trx: Tx, escopo: Escopo): Promise<Papel> {
    const p = await ws.papelNoWorkspace(trx, escopo);
    if (!p) throw naoPermitido("não é membro");
    return p;
  }

  async function exigirGestao(trx: Tx, escopo: Escopo): Promise<{ papel: Papel; dados: RepoWs.DadosDoWorkspace }> {
    const papel = await papelDe(trx, escopo);
    if (!gere(papel)) throw naoPermitido("só dono ou admin");
    const dados = await ws.dadosDoWorkspace(trx, escopo.tenantId);
    if (!dados || dados.excluido) throw naoEncontrado("workspace");
    if (dados.pessoal) throw estadoInvalido("pessoal");
    return { papel, dados };
  }

  /** Onde a conta lê o aviso: o workspace dela usado por último (o convite chega no chat de quem já tem conta). */
  async function ondeAvisar(trx: Tx, contaId: string, exceto?: string): Promise<Escopo | null> {
    const lista = await ws.workspacesDaConta(trx, contaId);
    const alvo = [...lista].filter((w) => w.tenantId !== exceto).sort((a, b) => (b.ultimoUsoEm ?? 0) - (a.ultimoUsoEm ?? 0))[0];
    return alvo ? { tenantId: alvo.tenantId, pessoaId: alvo.pessoaId } : null;
  }

  /** O Pessoal da conta (quem sai leva os bots para ele); sem Pessoal, nasce agora (ADR-201 §6), sem a apresentação de novo. */
  async function pessoalDa(trx: Tx, contaId: string, nome: string, de: Escopo): Promise<Escopo> {
    const r = await ws.criarWorkspace(trx, { contaId, nome: "Pessoal", endereco: null, pessoaNome: nome.slice(0, 80) || "Você", pessoaIniciais: iniciaisDe(nome), pessoal: true });
    if (r.status !== "ok" || !r.escopo) throw estadoInvalido(`pessoal: ${r.status}`);
    await ws.herdarApresentacao(trx, de, r.escopo, d.agora());
    return r.escopo;
  }

  /** Desliga a pessoa (já desligada pela função do dono): sessões, cortes e cache; leva os bots para o Pessoal. */
  async function levarEmbora(trx: Tx, alvo: Escopo, contaId: string | null, nome: string): Promise<{ pessoal: Escopo | null; bots: number }> {
    await contas.revogarOutrasSessoes(trx, alvo, null);
    // O token MCP é uma sessão de fora (0173): cai junto (QA do PR #427). As chaves de máquina caem no importarEspaco.
    await vincularEscopo(trx, alvo);
    await contas.revogarTokensMcpDoEspaco(trx, alvo);
    if (!contaId) {
      // Sem conta e sem e-mail (o login de desenvolvimento): não há Pessoal para onde levar. As rotinas param e as chaves caem.
      await trx`update rotinas set estado = 'pausada', retomar_em = null where tenant_id = ${alvo.tenantId} and owner_id = ${alvo.pessoaId} and (estado = 'ativa' or retomar_em is not null)`;
      await contas.revogarChavesDoEspaco(trx, alvo);
      return { pessoal: null, bots: 0 };
    }
    const pessoal = await pessoalDa(trx, contaId, nome, alvo);
    const contagem = await importarEspaco(trx, alvo, pessoal);
    return { pessoal, bots: contagem.bots };
  }

  async function seletorDaConta(trx: Tx, escopo: Escopo, atual: boolean): Promise<ContaNoSeletorDto | null> {
    const conta = await contas.contaDaPessoa(trx, escopo);
    if (!conta) {
      // Pessoa do login de antes, sem conta: o seletor mostra só o workspace dela (e o Criar, que liga a conta).
      // Sem e-mail nenhum (o login de desenvolvimento): o workspace aparece sem o cabeçalho da conta.
      const dados = await ws.dadosDoWorkspace(trx, escopo.tenantId);
      const email = (await contas.emailLegado(trx, escopo)) ?? "";
      if (!dados) return null;
      const papel = (await ws.papelNoWorkspace(trx, escopo)) ?? "membro";
      // O convite para o e-mail do login de antes também aparece: a conta nasce no aceite (contaDe).
      const convites: ContaNoSeletorDto["convites"] = email
        ? (await ws.convitesParaOEmail(trx, email, null)).filter((c) => c.tenantId !== escopo.tenantId).map((c) => ({ id: c.id, tenantId: c.tenantId, workspace: c.workspace, papel: c.papel, quem: c.quem, expiraEm: c.expiraEm, origem: "convite" }))
        : [];
      return { email, atual, expirada: false, workspaces: [{ tenantId: dados.tenantId, nome: dados.nome, pessoal: dados.pessoal, papel, atual, pedidos: gere(papel) && !dados.pessoal ? await ws.pedidosAbertos(trx, dados.tenantId) : 0 }], convites };
    }
    const lista = await ws.workspacesDaConta(trx, conta.id);
    const workspaces = await Promise.all(
      lista.map(async (w) => ({ tenantId: w.tenantId, nome: w.nome, pessoal: w.pessoal, papel: w.papel, atual: atual && w.tenantId === escopo.tenantId, pedidos: gere(w.papel) && !w.pessoal ? await ws.pedidosAbertos(trx, w.tenantId) : 0 })),
    );
    const convites: ContaNoSeletorDto["convites"] = (await ws.convitesParaOEmail(trx, conta.email, conta.id)).map((c) => ({ id: c.id, tenantId: c.tenantId, workspace: c.workspace, papel: c.papel, quem: c.quem, expiraEm: c.expiraEm, origem: "convite" }));
    const ids = new Set(convites.map((c) => c.tenantId));
    for (const w of await ws.workspacesDoDominio(trx, conta.id)) {
      if (!ids.has(w.tenantId)) convites.push({ id: `dominio:${w.tenantId}`, tenantId: w.tenantId, workspace: w.nome, papel: "membro", quem: null, expiraEm: null, origem: "dominio" });
    }
    return { email: conta.email, atual, expirada: false, workspaces, convites };
  }

  const api = {
    // ------------------------------------------------------------------------------------------ seletor e troca

    /** O seletor: a conta desta aba e as outras que o navegador guarda (ADR-201 §9). `outras` já vem conferida. */
    async seletor(q: Quem, outras: { escopo: Escopo; viva: boolean; email: string | null }[]): Promise<SeletorDto> {
      const { escopo } = exigirSessao(q);
      return d.transacao(async (trx) => {
        const lista: ContaNoSeletorDto[] = [];
        const atual = await seletorDaConta(trx, escopo, true);
        if (atual) lista.push(atual);
        for (const o of outras) {
          if (!o.viva) {
            if (o.email && !lista.some((c) => c.email === o.email)) lista.push({ email: o.email, atual: false, expirada: true, workspaces: [], convites: [] });
            continue;
          }
          const c = await seletorDaConta(trx, o.escopo, false);
          if (c && !lista.some((x) => x.email === c.email)) lista.push(c);
        }
        return { contas: lista, podeAdicionarConta: lista.length < 5 };
      });
    },

    /** Trocar para outro workspace da MESMA conta (J1): sessão nova lá, a daqui revogada, uso marcado. */
    async trocar(q: Quem, e: { tenantId: unknown }): Promise<ComSessao<{ tenantId: string }>> {
      const { escopo } = exigirSessao(q);
      if (typeof e.tenantId !== "string") throw invalido("tenantId");
      const tenantId = e.tenantId;
      return d.transacao(async (trx) => {
        const conta = await contaDe(trx, escopo);
        const pessoaId = await ws.pessoaDaContaNoTenant(trx, conta.id, tenantId);
        // A mesma resposta para o workspace que não existe e o que não é da conta (Paper 252 J6-6).
        if (!pessoaId) throw naoEncontrado("workspace");
        const destino = { tenantId, pessoaId };
        await ws.marcarUso(trx, destino);
        const r = await d.trocar(trx, q, destino);
        return { tenantId, ...r };
      });
    },

    /** O endereço sugerido e se está livre (Paper 249 J1-2..4: o campo diz na hora). */
    async conferirEndereco(e: { nome?: unknown; endereco?: unknown }): Promise<{ endereco: string; livre: boolean; problema: "formato" | "reservado" | "em_uso" | null }> {
      const nome = nomeDoWorkspace(e.nome);
      const endereco = lerEndereco(e.endereco) ?? (nome ? enderecoSugerido(nome) : "");
      const p = problemaDoEndereco(endereco);
      if (p) return { endereco, livre: false, problema: p };
      const livre = await d.transacao((trx) => ws.enderecoLivre(trx, endereco));
      return { endereco, livre, problema: livre ? null : "em_uso" };
    },

    /** Criar workspace (249): nasce com a pessoa dona e já abre nele (J1-6). Nada pela metade: uma transação só (J1-5). */
    async criar(q: Quem, e: { nome: unknown; endereco?: unknown }): Promise<ComSessao<{ tenantId: string; nome: string; endereco: string }>> {
      const { escopo } = exigirSessao(q);
      const nome = nomeDoWorkspace(e.nome);
      if (!nome) throw invalido("nome");
      const endereco = lerEndereco(e.endereco) ?? enderecoSugerido(nome);
      const p = problemaDoEndereco(endereco);
      if (p) throw invalido(p === "reservado" ? "endereco_reservado" : "endereco_formato");
      const avisos: Aviso[] = [];
      const criado = await d.transacao(async (trx) => {
        const conta = await contaDe(trx, escopo);
        const eu = await ws.nomeDaPessoa(trx, escopo);
        const r = await ws.criarWorkspace(trx, { contaId: conta.id, nome, endereco, pessoaNome: eu?.nome ?? "Você", pessoaIniciais: eu?.iniciais ?? "VC", pessoal: false });
        if (r.status !== "ok" || !r.escopo) throw erroDoCodigo(r.status);
        // 249 J1-6: o workspace novo abre vazio, com o Nod; a apresentação não volta para quem já a viu.
        await ws.herdarApresentacao(trx, escopo, r.escopo, d.agora());
        avisos.push({ escopo: r.escopo, texto: textoDeBoasVindas({ workspace: nome, criou: true }), payload: { kind: "workspace", tipo: "entrou", workspace: nome, tenantId: r.escopo.tenantId } });
        const s = await d.trocar(trx, q, r.escopo);
        log("info", "workspace_criado", { tenant_id: r.escopo.tenantId });
        return { tenantId: r.escopo.tenantId, nome, endereco, ...s };
      });
      // A linha do Nod sai antes da resposta: quando a web recarrega no workspace novo, o Nod e a conversa já existem.
      await avisarDepois(avisos);
      return criado;
    },

    // ------------------------------------------------------------------------------------------ Ajustes › Pessoas

    async estado(escopo: Escopo): Promise<WorkspaceAtualDto> {
      return d.transacao(async (trx) => {
        const dados = await ws.dadosDoWorkspace(trx, escopo.tenantId);
        if (!dados || dados.excluido) throw naoEncontrado("workspace");
        const papel = await papelDe(trx, escopo);
        const membros = await ws.membrosDoWorkspace(trx, escopo.tenantId);
        const gestao = gere(papel) && !dados.pessoal;
        const agora = d.agora();
        const abertos = gestao ? await ws.convitesDoWorkspace(trx, escopo.tenantId) : [];
        const convites: ConviteDto[] = abertos.filter((c) => c.tipo === "email").map((c) => ({ id: c.id, email: c.email!, papel: c.papel, criadoEm: c.criadoEm, expiraEm: c.expiraEm, vencido: c.expiraEm <= agora, pedido: c.pedidoEm !== null, reenviadoEm: c.reenviadoEm }));
        const l = abertos.find((c) => c.tipo === "link");
        const link: LinkDto | null = l ? { id: l.id, url: linkDo(tokenDo(l.id, l.expiraEm)), papel: l.papel, expiraEm: l.expiraEm, limite: l.limite ?? 0, usos: l.usos, vencido: l.expiraEm <= agora } : null;
        const conta = await contas.contaDaPessoa(trx, escopo);
        const meuDominio = conta ? conta.email.split("@")[1] ?? null : null;
        return {
          tenantId: dados.tenantId,
          nome: dados.nome,
          endereco: dados.endereco,
          pessoal: dados.pessoal,
          papel,
          dominio: gestao ? await ws.dominioDoWorkspace(trx, escopo.tenantId) : null,
          meuDominio: gestao ? meuDominio : null,
          semDono: !membros.some((m) => m.papel === "dono"),
          membros: membros.map((m) => ({ ...m, voce: m.pessoaId === escopo.pessoaId })),
          convites,
          link,
          pedidos: convites.filter((c) => c.pedido).length,
        };
      });
    },

    /** Convidar por e-mail (250 J1): cada endereço volta com o seu resultado (o erro fica na própria linha, J4-2). */
    async convidar(escopo: Escopo, e: { emails: unknown; papel?: unknown }): Promise<{ envios: EnvioDeConviteDto[]; invalidos: string[] }> {
      const papel = e.papel === undefined ? "membro" : lerPapelDeConvite(e.papel);
      if (!papel) throw invalido("papel");
      const { validos, invalidos } = lerListaDeEmails(e.emails);
      if (validos.length === 0 && invalidos.length === 0) throw invalido("emails");
      if (validos.length > MAX_EMAILS_POR_ENVIO) throw invalido("emails: muitos");
      const avisos: Aviso[] = [];
      const emails: { para: string; link: string; expiraEm: number }[] = [];
      const { envios, workspace, quem } = await d.transacao(async (trx) => {
        const { dados } = await exigirGestao(trx, escopo);
        const conta = await contaDe(trx, escopo);
        if ((await ws.convitesDaContaNoDia(trx, conta.id)) + validos.length > MAX_CONVITES_POR_DIA) throw new ErroDeDominio("limite_atingido", { cause: "convites por dia" });
        const eu = await ws.nomeDaPessoa(trx, escopo);
        const membros = new Set((await ws.membrosDoWorkspace(trx, escopo.tenantId)).map((m) => m.email).filter(Boolean));
        const lista: EnvioDeConviteDto[] = [];
        for (const email of validos) {
          if (membros.has(email)) {
            lista.push({ email, resultado: "ja_membro" });
            continue;
          }
          const aberto = await ws.conviteAbertoDoEmail(trx, escopo.tenantId, email);
          if (aberto && aberto.expiraEm > d.agora()) {
            lista.push({ email, resultado: "ja_convidado" });
            continue;
          }
          let id: string;
          const expiraEm = d.agora() + VALIDADE_CONVITE_MS;
          if (aberto) {
            // Vencido: convidar de novo renova o mesmo (validade e token novos).
            id = aberto.id;
            await ws.renovarConvite(trx, id, hashDo(tokenDo(id, expiraEm)), expiraEm);
          } else {
            id = crypto.randomUUID();
            const criado = await ws.criarConviteEmail(trx, { id, tenantId: escopo.tenantId, email, papel, hash: hashDo(tokenDo(id, expiraEm)), criadoPor: escopo.pessoaId, expiraEm });
            if (!criado) {
              lista.push({ email, resultado: "ja_convidado" });
              continue;
            }
          }
          await ws.registrarEvento(trx, { tenantId: escopo.tenantId, tipo: "convidou", atorId: escopo.pessoaId, alvoEmail: email, papel });
          const contaDoConvidado = await contas.contaPorEmail(trx, email);
          // Sem conta, a pessoa do login de antes com esse e-mail também recebe no chat (ADR-030).
          const onde = contaDoConvidado ? await ondeAvisar(trx, contaDoConvidado.id) : await contas.pessoaLegadaPorEmail(trx, email);
          if (onde) avisos.push({ escopo: onde, texto: textoDoConviteNoChat({ quem: eu?.exibicao ?? "Alguém", workspace: dados.nome, papel, expiraEm }), payload: { kind: "workspace", tipo: "convite", workspace: dados.nome, tenantId: escopo.tenantId, conviteId: id, papel, expiraEm } });
          else emails.push({ para: email, link: linkDo(tokenDo(id, expiraEm)), expiraEm });
          lista.push({ email, resultado: "enviado" });
        }
        return { envios: lista, workspace: dados.nome, quem: eu?.exibicao ?? "Alguém" };
      });
      for (const m of emails) {
        const ok = await d.enviador.enviar(emailDeConvite({ para: m.para, quem, workspace, link: m.link, expiraEm: m.expiraEm }) as never).then(() => true, () => false);
        if (!ok) {
          const x = envios.find((v) => v.email === m.para);
          if (x) x.resultado = "nao_saiu";
        }
      }
      await avisarDepois(avisos);
      return { envios, invalidos };
    },

    /** Reenviar (250 J3-2): validade nova e token novo; o aviso sai de novo. Atende o pedido de convite novo. */
    async reenviar(escopo: Escopo, conviteId: string): Promise<ConviteDto & { naoSaiu?: true }> {
      const avisos: Aviso[] = [];
      let email: { para: string; link: string; expiraEm: number; quem: string; workspace: string } | null = null;
      const dto = await d.transacao(async (trx) => {
        const { dados } = await exigirGestao(trx, escopo);
        const c = UUID.test(conviteId) ? await ws.convitePorId(trx, conviteId, true) : null;
        if (!c || c.tenantId !== escopo.tenantId || c.tipo !== "email" || c.estado !== "aberto") throw naoEncontrado("convite");
        const minhaConta = await contaDe(trx, escopo);
        // QA-380 (r452): reenviado agora há pouco (a linha está travada acima, então o reenvio em paralelo espera e cai aqui):
        // devolve o convite como está, sem token novo e sem outro e-mail. O link que acabou de sair continua valendo.
        if (await ws.reenviadoHaPouco(trx, c.id, REENVIO_RECENTE_S)) return { id: c.id, email: c.email!, papel: c.papel, criadoEm: c.criadoEm, expiraEm: c.expiraEm, vencido: false, pedido: false, reenviadoEm: c.reenviadoEm };
        if ((await ws.convitesDaContaNoDia(trx, minhaConta.id)) >= MAX_CONVITES_POR_DIA) throw new ErroDeDominio("limite_atingido", { cause: "convites por dia" });
        const expiraEm = d.agora() + VALIDADE_CONVITE_MS;
        await ws.renovarConvite(trx, c.id, hashDo(tokenDo(c.id, expiraEm)), expiraEm);
        await ws.registrarEvento(trx, { tenantId: escopo.tenantId, tipo: "convite_reenviado", atorId: escopo.pessoaId, alvoEmail: c.email, papel: c.papel });
        const eu = await ws.nomeDaPessoa(trx, escopo);
        const conta = await contas.contaPorEmail(trx, c.email!);
        const onde = conta ? await ondeAvisar(trx, conta.id) : await contas.pessoaLegadaPorEmail(trx, c.email!);
        if (onde) avisos.push({ escopo: onde, texto: textoDoConviteNoChat({ quem: eu?.exibicao ?? "Alguém", workspace: dados.nome, papel: c.papel, expiraEm }), payload: { kind: "workspace", tipo: "convite", workspace: dados.nome, tenantId: escopo.tenantId, conviteId: c.id, papel: c.papel, expiraEm } });
        else email = { para: c.email!, link: linkDo(tokenDo(c.id, expiraEm)), expiraEm, quem: eu?.exibicao ?? "Alguém", workspace: dados.nome };
        return { id: c.id, email: c.email!, papel: c.papel, criadoEm: c.criadoEm, expiraEm, vencido: false, pedido: false, reenviadoEm: d.agora() };
      });
      // O convite já foi renovado (token novo) no commit: a falha do e-mail volta como aviso na linha, não como erro.
      const e = email as typeof email;
      const saiu = e ? await d.enviador.enviar(emailDeConvite(e) as never).then(() => true, () => false) : true;
      await avisarDepois(avisos);
      return { ...dto, ...(saiu ? {} : { naoSaiu: true }) };
    },

    /** Cancelar (250 J3-4) e desfazer o cancelamento na própria linha. */
    async cancelar(escopo: Escopo, conviteId: string, desfazer = false): Promise<{ ok: true }> {
      await d.transacao(async (trx) => {
        await exigirGestao(trx, escopo);
        const c = UUID.test(conviteId) ? await ws.convitePorId(trx, conviteId, true) : null;
        if (!c || c.tenantId !== escopo.tenantId) throw naoEncontrado("convite");
        if (desfazer) {
          if (!(await ws.reabrirConvite(trx, c.id))) throw estadoInvalido("não dá para desfazer");
          return;
        }
        if (!(await ws.resolverConvite(trx, c.id, "cancelado"))) throw estadoInvalido("convite já resolvido");
        await ws.registrarEvento(trx, { tenantId: escopo.tenantId, tipo: c.tipo === "link" ? "link_desligado" : "convite_cancelado", atorId: escopo.pessoaId, alvoEmail: c.email, papel: c.papel });
      });
      return { ok: true };
    },

    /** Criar o link (250 J2-1): validade 1, 7 ou 30 dias, até N pessoas. Um link aberto por workspace: pedir de novo devolve o mesmo. */
    async criarLink(escopo: Escopo, e: { dias?: unknown; limite?: unknown; papel?: unknown }): Promise<LinkDto> {
      const dias = e.dias === undefined ? 7 : lerDiasDoLink(e.dias);
      const limite = e.limite === undefined ? 10 : lerLimiteDoLink(e.limite);
      const papel = e.papel === undefined ? "membro" : lerPapelDeConvite(e.papel);
      if (!dias || !limite || !papel) throw invalido("link");
      return d.transacao(async (trx) => {
        await exigirGestao(trx, escopo);
        const ja = await ws.linkAberto(trx, escopo.tenantId);
        const agora = d.agora();
        // Pedir de novo com o mesmo papel e limite devolve o link aberto; pedido diferente desliga o antigo e cria outro.
        const mesmoPedido = ja && (e.papel === undefined || ja.papel === papel) && (e.limite === undefined || ja.limite === limite) && e.dias === undefined;
        if (ja && mesmoPedido && ja.expiraEm > agora && ja.usos < (ja.limite ?? 0)) return { id: ja.id, url: linkDo(tokenDo(ja.id, ja.expiraEm)), papel: ja.papel, expiraEm: ja.expiraEm, limite: ja.limite ?? 0, usos: ja.usos, vencido: false };
        if (ja) await ws.resolverConvite(trx, ja.id, "cancelado");
        const id = crypto.randomUUID();
        const expiraEm = agora + dias * DIA_MS;
        if (!(await ws.criarLink(trx, { id, tenantId: escopo.tenantId, papel, hash: hashDo(tokenDo(id, expiraEm)), criadoPor: escopo.pessoaId, expiraEm, limite }))) throw estadoInvalido("link em paralelo");
        await ws.registrarEvento(trx, { tenantId: escopo.tenantId, tipo: "link_criado", atorId: escopo.pessoaId, papel });
        return { id, url: linkDo(tokenDo(id, expiraEm)), papel, expiraEm, limite, usos: 0, vencido: false };
      });
    },

    async desligarLink(escopo: Escopo): Promise<{ ok: true }> {
      await d.transacao(async (trx) => {
        await exigirGestao(trx, escopo);
        const l = await ws.linkAberto(trx, escopo.tenantId);
        if (!l) return;
        await ws.resolverConvite(trx, l.id, "cancelado");
        await ws.registrarEvento(trx, { tenantId: escopo.tenantId, tipo: "link_desligado", atorId: escopo.pessoaId });
      });
      return { ok: true };
    },

    // ------------------------------------------------------------------------------------------ entrar pelo convite

    /** A página do convite antes de entrar (251 J4, J5-2). A mesma resposta para o que não existe e o que não vale. */
    async previa(token: unknown): Promise<PreviaConviteDto> {
      if (typeof token !== "string" || !/^[A-Za-z0-9_-]{20,100}$/.test(token)) return { estado: "invalido" };
      return d.transacao(async (trx) => {
        const c = await ws.convitePorHash(trx, hashDo(token));
        if (!c || c.estado !== "aberto") return { estado: "invalido" as const };
        const dados = await ws.dadosDoWorkspace(trx, c.tenantId);
        if (!dados || dados.excluido || dados.pessoal) return { estado: "invalido" as const };
        const quem = (await ws.nomeDaPessoa(trx, { tenantId: c.tenantId, pessoaId: c.criadoPor }))?.nome ?? "Alguém";
        const estado = c.expiraEm <= d.agora() ? "vencido" : c.tipo === "link" && c.usos >= (c.limite ?? 0) ? "esgotado" : "aberto";
        return { estado, workspace: dados.nome, quem, papel: c.papel, expiraEm: c.expiraEm, tipo: c.tipo, pedido: c.pedidoEm !== null };
      });
    },

    /**
     * Entrar (251): pelo token do link ou do e-mail, pelo id do convite (a mensagem do Nod e o seletor) ou pelo domínio
     * da empresa (`dominio:<tenant>`). Entra, avisa quem convidou e abre o workspace neste aparelho.
     */
    async aceitar(q: Quem, e: { token?: unknown; conviteId?: unknown }): Promise<ComSessao<{ tenantId: string; workspace: string; novo: boolean }>> {
      const { escopo } = exigirSessao(q);
      const avisos: Aviso[] = [];
      const r = await d.transacao(async (trx) => {
        const conta = await contaDe(trx, escopo);
        const eu = await ws.nomeDaPessoa(trx, escopo);
        const nome = eu?.nome ?? conta.email.split("@")[0] ?? "Você";
        const iniciais = eu?.iniciais ?? iniciaisDe(nome);
        let destino: Escopo;
        let novo = true;
        let quemConvidou: string | null = null;
        if (typeof e.conviteId === "string" && e.conviteId.startsWith("dominio:")) {
          const tenantId = e.conviteId.slice("dominio:".length);
          const x = await ws.entrarPorDominio(trx, { contaId: conta.id, tenantId, nome, iniciais });
          if (x.status === "invalido" || !x.pessoaId) throw naoEncontrado("convite");
          destino = { tenantId, pessoaId: x.pessoaId };
          novo = x.status === "ok";
        } else {
          let hash: Buffer;
          if (typeof e.token === "string" && /^[A-Za-z0-9_-]{20,100}$/.test(e.token)) hash = hashDo(e.token);
          else if (typeof e.conviteId === "string" && UUID.test(e.conviteId)) {
            // Pelo id, só o convite por e-mail (a mensagem do Nod e o seletor): o do link vale só com o token, senão
            // quem soubesse o id do link entraria sem ele.
            const c = await ws.convitePorId(trx, e.conviteId);
            if (!c || c.tipo !== "email") throw naoEncontrado("convite");
            hash = hashDo(tokenDo(c.id, c.expiraEm));
          } else throw invalido("convite");
          const x = await ws.aceitarConvite(trx, { hash, contaId: conta.id, nome, iniciais });
          if (x.status === "vencido") throw estadoInvalido("vencido");
          if (x.status === "esgotado") throw estadoInvalido("esgotado");
          if (x.status === "outro_email") throw naoPermitido("outro_email");
          if ((x.status !== "ok" && x.status !== "ja_membro") || !x.escopo) throw naoEncontrado("convite");
          destino = x.escopo;
          novo = x.status === "ok";
          if (novo && x.conviteId) {
            const c = await ws.convitePorId(trx, x.conviteId);
            quemConvidou = c?.criadoPor ?? null;
          }
        }
        const dados = await ws.dadosDoWorkspace(trx, destino.tenantId);
        const workspace = dados?.nome ?? "workspace";
        if (novo) {
          // O dono é avisado quando alguém entra (escopo do Marlon, 01/12), e quem convidou, se for outra pessoa.
          const membros = await ws.membrosDoWorkspace(trx, destino.tenantId);
          const avisar = new Set(membros.filter((m) => m.papel === "dono").map((m) => m.pessoaId));
          if (quemConvidou) avisar.add(quemConvidou);
          avisar.delete(destino.pessoaId);
          for (const p of avisar) avisos.push({ escopo: { tenantId: destino.tenantId, pessoaId: p }, texto: textoDeQuemEntrou({ quem: nomeParaOsOutros(nome, conta.email), workspace }), payload: { kind: "workspace", tipo: "entrou", workspace, tenantId: destino.tenantId } });
          // 251 J1-2: quem entrou lê no Nod do workspace como e por quem (e o app abre nessa conversa).
          const papel = membros.find((m) => m.pessoaId === destino.pessoaId)?.papel ?? "membro";
          const convidou = quemConvidou ? membros.find((m) => m.pessoaId === quemConvidou) : undefined;
          const quem = convidou ? nomeParaOsOutros(convidou.nome, convidou.email) : null;
          avisos.push({ escopo: destino, texto: textoDeBoasVindas({ workspace, criou: false, papel, quem }), payload: { kind: "workspace", tipo: "entrou", workspace, tenantId: destino.tenantId } });
        }
        // 251 J1-2: entrou e abre o workspace com o Nod dela, sem a apresentação de novo.
        if (novo) await ws.herdarApresentacao(trx, escopo, destino, d.agora());
        await ws.marcarUso(trx, destino);
        const s = await d.trocar(trx, q, destino);
        return { tenantId: destino.tenantId, workspace, novo, ...s };
      });
      await avisarDepois(avisos);
      return r;
    },

    /** Recusar (251 J1-6): só o convite por e-mail da própria conta. A linha some do seletor e o ponto também. */
    async recusar(q: Quem, e: { conviteId?: unknown }): Promise<{ ok: true }> {
      const { escopo } = exigirSessao(q);
      if (typeof e.conviteId !== "string" || !UUID.test(e.conviteId)) throw invalido("convite");
      const conviteId = e.conviteId;
      await d.transacao(async (trx) => {
        const conta = await contaDe(trx, escopo);
        const c = await ws.convitePorId(trx, conviteId, true);
        if (!c || c.tipo !== "email" || c.email !== conta.email) throw naoEncontrado("convite");
        if (!(await ws.resolverConvite(trx, c.id, "recusado"))) return;
        await ws.registrarEvento(trx, { tenantId: c.tenantId, tipo: "recusou", atorId: null, alvoEmail: c.email, papel: c.papel });
      });
      return { ok: true };
    },

    /** Pedir um convite novo (251 J4-1): o dono e os admins veem "1 pedido". Só quem tem o link vencido pede. */
    async pedirOutro(token: unknown): Promise<{ ok: true }> {
      if (typeof token !== "string" || !/^[A-Za-z0-9_-]{20,100}$/.test(token)) throw naoEncontrado("convite");
      await d.transacao(async (trx) => {
        const c = await ws.convitePorHash(trx, hashDo(token));
        if (!c || c.estado !== "aberto" || c.tipo !== "email" || c.expiraEm > d.agora()) throw naoEncontrado("convite");
        await ws.marcarPedido(trx, c.id);
      });
      return { ok: true };
    },

    // ------------------------------------------------------------------------------------------ papéis e saída

    async mudarPapel(escopo: Escopo, alvo: string, e: { papel: unknown }): Promise<{ ok: true }> {
      const papel = lerPapelDeConvite(e.papel);
      if (!papel) throw invalido("papel");
      const avisos: Aviso[] = [];
      await d.transacao(async (trx) => {
        const { dados } = await exigirGestao(trx, escopo);
        const antes = (await ws.membrosDoWorkspace(trx, escopo.tenantId)).find((m) => m.pessoaId === alvo);
        const s = await ws.mudarPapel(trx, escopo, alvo, papel);
        if (s !== "ok") throw erroDoCodigo(s);
        const eu = await ws.nomeDaPessoa(trx, escopo);
        if (antes && antes.papel !== papel && alvo !== escopo.pessoaId) avisos.push({ escopo: { tenantId: escopo.tenantId, pessoaId: alvo }, texto: textoDoPapelNovo({ workspace: dados.nome, papel, quem: eu?.exibicao ?? "Alguém" }), payload: { kind: "workspace", tipo: "papel", workspace: dados.nome, tenantId: escopo.tenantId, papel } });
      });
      await avisarDepois(avisos);
      return { ok: true };
    },

    /** Passar a posse (254 J4) ou assumir a de um workspace sem dono (os times de antes). */
    async passarPosse(escopo: Escopo, alvo: string): Promise<{ ok: true }> {
      const avisos: Aviso[] = [];
      await d.transacao(async (trx) => {
        const dados = await ws.dadosDoWorkspace(trx, escopo.tenantId);
        if (!dados || dados.excluido || dados.pessoal) throw naoEncontrado("workspace");
        const s = await ws.passarPosse(trx, escopo, alvo);
        if (s !== "ok") throw erroDoCodigo(s);
        const eu = await ws.nomeDaPessoa(trx, escopo);
        if (alvo !== escopo.pessoaId) avisos.push({ escopo: { tenantId: escopo.tenantId, pessoaId: alvo }, texto: textoDaPosse({ workspace: dados.nome, quem: eu?.exibicao ?? "Alguém" }), payload: { kind: "workspace", tipo: "posse", workspace: dados.nome, tenantId: escopo.tenantId } });
      });
      await avisarDepois(avisos);
      return { ok: true };
    },

    /** Remover alguém (254 J1-4): a pessoa sai levando os bots para o Pessoal dela (D6) e é avisada lá. */
    async remover(escopo: Escopo, alvo: string): Promise<{ ok: true; bots: number }> {
      if (alvo === escopo.pessoaId) throw invalido("use sair");
      const avisos: Aviso[] = [];
      let alvoEscopo: Escopo | null = null;
      const r = await d.transacao(async (trx) => {
        const { dados } = await exigirGestao(trx, escopo);
        const nome = (await ws.nomeDaPessoa(trx, { tenantId: escopo.tenantId, pessoaId: alvo }))?.nome ?? "Você";
        await contaSeTiverEmail(trx, { tenantId: escopo.tenantId, pessoaId: alvo });
        const s = await ws.desligarMembro(trx, escopo, alvo, null);
        if (s.status !== "ok") throw erroDoCodigo(s.status);
        alvoEscopo = { tenantId: escopo.tenantId, pessoaId: alvo };
        const levou = await levarEmbora(trx, alvoEscopo, s.contaId, nome);
        if (levou.pessoal) avisos.push({ escopo: levou.pessoal, texto: textoDeQuemSaiu({ workspace: dados.nome, removida: true, bots: levou.bots }), payload: { kind: "workspace", tipo: "saiu", workspace: dados.nome, tenantId: escopo.tenantId } });
        return { ok: true as const, bots: levou.bots };
      });
      if (alvoEscopo) d.esquecerSessoes(alvoEscopo);
      await avisarDepois(avisos);
      return r;
    },

    /** Sair (254 J3): o dono passa a posse a `sucessor`; leva os bots e abre o Pessoal neste aparelho. */
    async sair(q: Quem, e: { sucessor?: unknown }): Promise<ComSessao<{ bots: number }>> {
      const { escopo } = exigirSessao(q);
      const sucessor = typeof e.sucessor === "string" && UUID.test(e.sucessor) ? e.sucessor : null;
      const avisos: Aviso[] = [];
      const r = await d.transacao(async (trx) => {
        const dados = await ws.dadosDoWorkspace(trx, escopo.tenantId);
        if (!dados || dados.excluido) throw naoEncontrado("workspace");
        if (dados.pessoal) throw estadoInvalido("pessoal");
        const quemSou = await ws.nomeDaPessoa(trx, escopo);
        const nome = quemSou?.nome ?? "Você";
        // A pessoa do login de antes (ADR-030, sem conta) ganha a conta ANTES de desligar: sem ela, não há Pessoal para
        // onde levar os bots e a saída voltava inteira (revisão do PR #427).
        await contaDe(trx, escopo);
        // Só o dono passa a posse ao sair (a função ignora o sucessor dos outros): o aviso de posse sai só nesse caso.
        const eraDono = (await ws.papelNoWorkspace(trx, escopo)) === "dono";
        const s = await ws.desligarMembro(trx, escopo, escopo.pessoaId, sucessor);
        if (s.status !== "ok") throw erroDoCodigo(s.status);
        if (!s.contaId) throw estadoInvalido("sem conta");
        if (sucessor && eraDono) avisos.push({ escopo: { tenantId: escopo.tenantId, pessoaId: sucessor }, texto: textoDaPosse({ workspace: dados.nome, quem: quemSou?.exibicao ?? "Alguém" }), payload: { kind: "workspace", tipo: "posse", workspace: dados.nome, tenantId: escopo.tenantId } });
        const levou = await levarEmbora(trx, escopo, s.contaId, nome);
        const pessoal = levou.pessoal!;
        avisos.push({ escopo: pessoal, texto: textoDeQuemSaiu({ workspace: dados.nome, removida: false, bots: levou.bots }), payload: { kind: "workspace", tipo: "saiu", workspace: dados.nome, tenantId: escopo.tenantId } });
        await ws.marcarUso(trx, pessoal);
        const sessao = await d.trocar(trx, q, pessoal);
        return { bots: levou.bots, ...sessao };
      });
      d.esquecerSessoes(escopo);
      await avisarDepois(avisos);
      return r;
    },

    // ------------------------------------------------------------------------------------------ workspace (274)

    async ajustar(escopo: Escopo, e: { nome?: unknown; endereco?: unknown }): Promise<{ nome: string; endereco: string | null }> {
      const nome = e.nome === undefined || e.nome === null ? null : nomeDoWorkspace(e.nome);
      if (e.nome !== undefined && e.nome !== null && !nome) throw invalido("nome");
      const endereco = e.endereco === undefined || e.endereco === null ? null : lerEndereco(e.endereco);
      if (endereco) {
        const p = problemaDoEndereco(endereco);
        if (p) throw invalido(p === "reservado" ? "endereco_reservado" : "endereco_formato");
      }
      return d.transacao(async (trx) => {
        await papelDe(trx, escopo);
        const s = await ws.ajustarWorkspace(trx, escopo, { nome, endereco });
        if (s !== "ok") throw erroDoCodigo(s);
        const dados = await ws.dadosDoWorkspace(trx, escopo.tenantId);
        return { nome: dados?.nome ?? nome ?? "", endereco: dados?.endereco ?? null };
      });
    },

    /** Excluir (274): só o dono, com o nome digitado. Todos saem; quem fica sem workspace ganha um Pessoal; o dono abre o próximo. */
    async excluir(q: Quem, e: { confirmacao: unknown }): Promise<ComSessao<{ ok: true }>> {
      const { escopo } = exigirSessao(q);
      if (typeof e.confirmacao !== "string") throw invalido("confirmacao");
      const confirmacao = e.confirmacao;
      const avisos: Aviso[] = [];
      const esquecer: Escopo[] = [];
      const r = await d.transacao(async (trx) => {
        const dados = await ws.dadosDoWorkspace(trx, escopo.tenantId);
        if (!dados) throw naoEncontrado("workspace");
        // O dono do login de antes (sem conta) ganha a conta antes: é para ela que ele volta (revisão do PR #427).
        await contaDe(trx, escopo);
        const membros = await ws.membrosDoWorkspace(trx, escopo.tenantId);
        const eu = membros.find((m) => m.pessoaId === escopo.pessoaId);
        // Só o dono exclui (a função do dono confere de novo); quem não é dono não chega a criar conta para ninguém.
        if (eu?.papel === "dono") for (const m of membros) await contaSeTiverEmail(trx, { tenantId: escopo.tenantId, pessoaId: m.pessoaId });
        const x = await ws.excluirWorkspace(trx, escopo, confirmacao);
        if (x.status !== "ok") throw erroDoCodigo(x.status);
        let meuDestino: Escopo | null = null;
        for (const m of x.membros) {
          const alvo = { tenantId: escopo.tenantId, pessoaId: m.pessoaId };
          await contas.revogarOutrasSessoes(trx, alvo, null);
          await vincularEscopo(trx, alvo);
          await trx`update rotinas set estado = 'pausada', retomar_em = null where tenant_id = ${alvo.tenantId} and owner_id = ${alvo.pessoaId} and (estado = 'ativa' or retomar_em is not null)`;
          await contas.revogarChavesDoEspaco(trx, alvo);
          await contas.revogarTokensMcpDoEspaco(trx, alvo);
          esquecer.push(alvo);
          if (!m.contaId) continue;
          const nome = membros.find((p) => p.pessoaId === m.pessoaId)?.nome ?? "Você";
          // Ninguém fica sem workspace (ADR-201 §8): sem outro, nasce o Pessoal.
          const onde = (await ondeAvisar(trx, m.contaId)) ?? (await pessoalDa(trx, m.contaId, nome, alvo));
          if (m.pessoaId === escopo.pessoaId) meuDestino = onde;
          else avisos.push({ escopo: onde, texto: textoDaExclusao({ workspace: dados.nome, quem: eu ? nomeParaOsOutros(eu.nome, eu.email) : "O dono" }), payload: { kind: "workspace", tipo: "excluido", workspace: dados.nome, tenantId: escopo.tenantId } });
        }
        if (!meuDestino) throw estadoInvalido("sem destino");
        await ws.marcarUso(trx, meuDestino);
        const s = await d.trocar(trx, q, meuDestino);
        log("info", "workspace_excluido", { tenant_id: escopo.tenantId, membros: x.membros.length });
        return { ok: true as const, ...s };
      });
      for (const e2 of esquecer) d.esquecerSessoes(e2);
      await avisarDepois(avisos);
      return r;
    },

    /** Domínio da empresa (274): liga ou desliga o domínio do e-mail de quem pede. */
    async dominio(escopo: Escopo, e: { ligar: unknown }): Promise<{ dominio: string | null; ligado: boolean }> {
      if (typeof e.ligar !== "boolean") throw invalido("ligar");
      const ligar = e.ligar;
      return d.transacao(async (trx) => {
        await exigirGestao(trx, escopo);
        const s = await ws.ligarDominio(trx, escopo, ligar);
        if (s.status !== "ok") throw erroDoCodigo(s.status);
        return { dominio: s.dominio, ligado: ligar };
      });
    },

    /** Histórico (254 J6): uma frase por evento, do mais novo para o mais antigo. Dono e admin. */
    async historico(escopo: Escopo): Promise<EventoDto[]> {
      return d.transacao(async (trx) => {
        await exigirGestao(trx, escopo);
        const nomes = await ws.nomesDoTenant(trx, escopo.tenantId);
        const eventos = await ws.eventosDoWorkspace(trx, escopo.tenantId);
        return eventos.map((ev) => ({ em: ev.em, frase: fraseDoEvento(ev, nomes) }));
      });
    },

    /** Laço de fundo (escopo do Marlon, 01/12): o lembrete do convite pendente sai uma vez, 3 dias depois. */
    async lembrarPendentes(max = 50): Promise<number> {
      const avisos: Aviso[] = [];
      const emails: { para: string; link: string; expiraEm: number; quem: string; workspace: string }[] = [];
      await d.transacao(async (trx) => {
        for (const c of await ws.convitesParaLembrar(trx, d.agora() - LEMBRETE_MS, max)) {
          await ws.marcarLembrete(trx, c.id);
          const conta = await contas.contaPorEmail(trx, c.email!);
          const onde = conta ? await ondeAvisar(trx, conta.id) : null;
          if (onde) avisos.push({ escopo: onde, texto: textoDoConviteNoChat({ quem: c.quem, workspace: c.workspace, papel: c.papel, expiraEm: c.expiraEm }), payload: { kind: "workspace", tipo: "convite", workspace: c.workspace, tenantId: c.tenantId, conviteId: c.id, papel: c.papel, expiraEm: c.expiraEm } });
          else emails.push({ para: c.email!, link: linkDo(tokenDo(c.id, c.expiraEm)), expiraEm: c.expiraEm, quem: c.quem, workspace: c.workspace });
        }
      });
      for (const m of emails) await d.enviador.enviar(emailDeConvite({ ...m, lembrete: true }) as never).catch(() => log("aviso", "workspace_lembrete_nao_saiu", {}));
      await avisarDepois(avisos);
      return avisos.length + emails.length;
    },

    /** Para os testes e a página do convite: o token de um convite (nunca sai para quem não pode copiá-lo). */
    tokenDoConvite(c: { id: string; expiraEm: number }): string {
      return tokenDo(c.id, c.expiraEm);
    },
  };
  return api;
}

const ROTULO = (p: Papel | null) => (p ? ROTULO_PAPEL[p].toLowerCase() : "membro");

/** Uma frase por evento (254 J6-1). */
export function fraseDoEvento(ev: RepoWs.Evento, nomes: Map<string, string>): string {
  const ator = (ev.atorId && nomes.get(ev.atorId)) || "Alguém";
  const alvo = (ev.alvoId && nomes.get(ev.alvoId)) || ev.alvoEmail || "alguém";
  switch (ev.tipo) {
    case "criou":
      return `${ator} criou o workspace`;
    case "convidou":
      return `${ator} convidou ${alvo} como ${ROTULO(ev.papel)}`;
    case "convite_reenviado":
      return `${ator} reenviou o convite de ${alvo}`;
    case "convite_cancelado":
      return `${ator} cancelou o convite de ${alvo}`;
    case "link_criado":
      return `${ator} criou o link de convite`;
    case "link_desligado":
      return `${ator} desligou o link de convite`;
    case "entrou":
      return `${ator} entrou como ${ROTULO(ev.papel)}`;
    case "recusou":
      return `${alvo} recusou o convite`;
    case "papel":
      return `${ator} mudou ${alvo} para ${ROTULO(ev.papel)}`;
    case "posse":
      return ev.atorId === ev.alvoId ? `${ator} assumiu a posse` : `${ator} passou a posse para ${alvo}`;
    case "removeu":
      return `${ator} removeu ${alvo}`;
    case "saiu":
      return `${ator} saiu`;
    case "renomeou":
      return `${ator} renomeou o workspace`;
    case "endereco":
      return `${ator} mudou o endereço`;
    case "dominio_ligado":
      return `${ator} ligou a entrada pelo domínio da empresa`;
    case "dominio_desligado":
      return `${ator} desligou a entrada pelo domínio da empresa`;
    case "excluiu":
      return `${ator} excluiu o workspace`;
    default:
      return ev.tipo;
  }
}

export type ServicoWorkspaces = ReturnType<typeof servicoWorkspaces>;
export type { PapelDeConvite };

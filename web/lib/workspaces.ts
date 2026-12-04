import type { ContaNoSeletorDto, ConviteNoSeletorDto, PapelDto, SeletorDto, WorkspaceNoSeletorDto } from "../../src/contracts/workspace-time.ts";
import { AppDesatualizado, ErroApi } from "./erro-api.ts";

/**
 * ADA-252 (ADR-201): o workspace do time na web — o seletor do topo da barra, a troca, o convite (no seletor e no chat),
 * criar e as outras contas do navegador. Sem DOM: quem desenha é web/telas/seletor-workspace.ts e quem liga à tela é
 * web/lib/seletor-workspace-na-tela.ts. Tudo só existe com a flag (`modo.contas.workspaces`); desligada, nada daqui roda.
 */

/** Paper 252 J1-3 (definido em 2026-12-01): a troca é um corte seco; o anel só aparece se ela passar de 80 ms. */
export const ESPERA_DO_ANEL_MS = 80;
/** Os dias e o limite do link (os mesmos de src/domain/workspace-time.ts, que a web não pode importar). */
export const DIAS_DO_LINK = [1, 7, 30] as const;
export const LIMITES_DO_LINK = [1, 5, 10, 25, 50, 100] as const;
/** O começo do endereço do workspace, como o Paper mostra (249 J1-2). */
export const PREFIXO_ENDERECO = "nodbot.ai/w/";

export const gere = (p: PapelDto | null | undefined): boolean => p === "dono" || p === "admin";

/**
 * O nome que a tela mostra (Paper 00/06–09): o Pessoal se chama sempre "Pessoal", mesmo quando o tenant nasceu com o nome
 * antigo do espaço provisório ("Espaço de Você"); os outros, o nome que o dono deu.
 */
export const nomeDoWorkspace = (w: Pick<WorkspaceNoSeletorDto, "nome" | "pessoal">): string => (w.pessoal ? "Pessoal" : w.nome);

/** As cores das pessoas (Paper 254 J1-1: M violeta, R laranja, B rosa): as do design system para avatar, sem o preto e o creme. */
export const CORES_DE_PESSOA = ["#8B5CF6", "#F08A24", "#E152B0", "#3B93F0", "#2FBFA0", "#E8483F", "#10AB61", "#8B5E3C"] as const;

/** "Você" (o nome provisório de quem ainda não disse o nome) nunca vira avatar nem título: vale o e-mail. */
const nomeProvisorio = (nome: string | null | undefined): boolean => !nome || !nome.trim() || /^voc[eê]$/i.test(nome.trim());

/** O nome de uma pessoa na tela: o dela; sem nome (ou "Você"), a parte do e-mail antes do @, com a inicial maiúscula. */
export function nomeDaPessoa(nome: string | null | undefined, email: string | null | undefined): string {
  if (!nomeProvisorio(nome)) return nome!.trim();
  const local = (email ?? "").split("@")[0]?.trim() ?? "";
  return local ? local[0]!.toUpperCase() + local.slice(1) : "Sem nome";
}

/** A inicial do avatar (uma letra, Paper 254 J1-1), do nome real ou do e-mail; nunca do "Você". */
export const inicialDaPessoa = (nome: string | null | undefined, email: string | null | undefined): string => (nomeDaPessoa(nome, email)[0] ?? "?").toUpperCase();

/** O índice da cor do avatar, o mesmo em toda tela para a mesma pessoa: um hash estável da chave (o id da pessoa ou o e-mail). */
export function indiceDaCorDaPessoa(chave: string): number {
  let h = 0;
  for (const c of chave) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % CORES_DE_PESSOA.length;
}

/** A cor do avatar (o CSS usa a classe `wsp-av-c<i>`, sem estilo inline). */
export const corDaPessoa = (chave: string): string => CORES_DE_PESSOA[indiceDaCorDaPessoa(chave)]!;

/** O avatar redondo de uma pessoa: a inicial real em branco na cor dela (Paper 254 J1-1, 00/02 rodapé, 00/23 topo). */
export const htmlAvatarDaPessoa = (o: { nome: string | null | undefined; email: string | null | undefined; chave: string; classe?: string }): string =>
  `<span class="wsp-av wsp-av-c${indiceDaCorDaPessoa(o.chave)}${o.classe ? ` ${o.classe}` : ""}" aria-hidden="true">${inicialDaPessoa(o.nome, o.email).replace(/[&<>"']/g, "")}</span>`;

export function contaAtual(s: SeletorDto | null): ContaNoSeletorDto | null {
  return s?.contas.find((c) => c.atual) ?? null;
}

export function workspaceAtual(s: SeletorDto | null): WorkspaceNoSeletorDto | null {
  return contaAtual(s)?.workspaces.find((w) => w.atual) ?? null;
}

/** O convite ainda vale (o do domínio não vence). */
export const conviteVale = (c: ConviteNoSeletorDto, agora: number): boolean => c.expiraEm === null || c.expiraEm > agora;

/** Os convites que a conta desta aba pode aceitar daqui (os das outras contas pedem trocar de conta antes). */
export function convitesAbertos(s: SeletorDto | null, agora: number): ConviteNoSeletorDto[] {
  return (contaAtual(s)?.convites ?? []).filter((c) => conviteVale(c, agora));
}

/** Paper 00/21 (ADA-251): o ponto âmbar no nome do workspace — um convite esperando ou um pedido de convite novo. */
export function temPonto(s: SeletorDto | null, agora: number): boolean {
  if (convitesAbertos(s, agora).length > 0) return true;
  return (s?.contas ?? []).some((c) => c.workspaces.some((w) => w.pedidos > 0));
}

/** "1 pedido", "3 pedidos". */
export const textoDosPedidos = (n: number): string => `${n} ${n === 1 ? "pedido" : "pedidos"}`;

/** Os e-mails que a pessoa digitou ou colou (vírgula, ponto e vírgula, espaço ou linha), sem repetir. */
export function lerEmails(texto: string): string[] {
  const vistos = new Set<string>();
  for (const parte of texto.split(/[\s,;]+/)) {
    const e = parte.trim().replace(/^<|>$/g, "").toLowerCase();
    if (e) vistos.add(e);
  }
  return [...vistos];
}

/** A frase do erro de um pedido daqui, pelo código (a mensagem do servidor é genérica; o código diz o caso). */
export function fraseDoErroDoWorkspace(e: unknown, casos: Partial<Record<string, string>> = {}): string {
  if (e instanceof AppDesatualizado) return "Atualize o app do nod para trocar de workspace.";
  if (e instanceof ErroApi) {
    const caso = casos[e.codigo];
    if (caso) return caso;
    if (e.status === 0) return e.message;
    if (e.status === 429) return "Muitas tentativas agora. Espere um pouco e tente de novo.";
    if (e.codigo === "nao_permitido") return "Você não tem permissão para isso neste workspace.";
    if (e.codigo === "nao_encontrado") return "Isso não existe mais. Atualize e tente de novo.";
  }
  return "Não deu certo. Tente de novo.";
}

export type ApiDosWorkspaces = {
  seletor(): Promise<SeletorDto>;
  trocar(tenantId: string, conta?: string): Promise<{ trocaApp: string | null }>;
  aceitar(o: { conviteId: string } | { token: string }): Promise<{ trocaApp: string | null; workspace: string }>;
  recusar(conviteId: string): Promise<{ ok: true }>;
  adicionarConta(): Promise<{ ok: true }>;
  sairDaConta(o: { conta: string } | { todas: true }): Promise<{ ok: true; saiu: number }>;
};

/** Para onde vai a troca: o workspace (de outra conta deste navegador, com `conta`) e o nome, para o topo mudar na hora. */
export type Troca = { tenantId: string; conta: string | null; nome: string };

export type EstadoDosWorkspaces = {
  seletor: SeletorDto | null;
  /** A leitura do seletor falhou (o topo segue com o último nome). */
  falhou: boolean;
  /** A troca em voo: o topo já mostra o nome novo (corte seco, Paper 252 J1-3). */
  trocando: Troca | null;
  /** Passaram 80 ms e a troca não voltou: o anel aparece. */
  anel: boolean;
  /** O convite com o pedido em voo (Entrar ou Recusar), para o botão não ir duas vezes. */
  ocupado: string | null;
  /** O que aconteceu com cada convite por esta tela (a mensagem do Nod vira linha, Paper 251 J1-8). */
  resolvidos: ReadonlyMap<string, "recusado" | "entrou">;
  /** Sobe a cada mudança: entra na chave do desenho da barra e da conversa. */
  versao: number;
};

export type DepsDosWorkspaces = {
  api: () => ApiDosWorkspaces;
  aoMudar: () => void;
  /** Depois de trocar a sessão: o app troca a chave (true = ele cuida); a web recarrega no `/`. false = o app falhou. */
  depoisDaTroca: (trocaApp: string | null) => Promise<boolean>;
  /** O aviso curto que some sozinho (a troca que falhou, o convite que não vale mais). */
  avisar: (frase: string) => void;
  agendar: (fn: () => void, ms: number) => () => void;
  /** A tela de entrar (depois de Adicionar conta ou do Entrar de novo). */
  irParaEntrar: () => void;
  agora: () => number;
};

const FALHA_DO_APP = "O app não conseguiu trocar de workspace. Feche e abra o nod para tentar de novo.";

export function criarWorkspaces(d: DepsDosWorkspaces) {
  let e: EstadoDosWorkspaces = { seletor: null, falhou: false, trocando: null, anel: false, ocupado: null, resolvidos: new Map(), versao: 0 };
  let cancelarAnel: (() => void) | null = null;
  let leitura: Promise<void> | null = null;
  const mudar = (p: Partial<EstadoDosWorkspaces>): void => {
    e = { ...e, ...p, versao: e.versao + 1 };
    d.aoMudar();
  };
  const resolver = (id: string, como: "recusado" | "entrou"): ReadonlyMap<string, "recusado" | "entrou"> => new Map([...e.resolvidos, [id, como]]);

  function ler(): Promise<void> {
    leitura ??= d.api().seletor()
      .then((seletor) => mudar({ seletor, falhou: false }))
      .catch(() => mudar({ falhou: true }))
      .finally(() => { leitura = null; });
    return leitura;
  }

  /** Sessão trocada pelo servidor: o app troca a chave, a web recarrega. Só volta se o app falhou. */
  async function seguir(trocaApp: string | null): Promise<void> {
    if (await d.depoisDaTroca(trocaApp)) return;
    terminarTroca();
    d.avisar(FALHA_DO_APP);
  }

  function terminarTroca(): void {
    cancelarAnel?.();
    cancelarAnel = null;
    mudar({ trocando: null, anel: false });
  }

  return {
    estado: (): EstadoDosWorkspaces => e,
    versao: (): number => e.versao,
    ler,
    /** O nome no topo: o de destino durante a troca (corte seco), senão o atual. */
    nomeNoTopo(): string | null {
      const atual = workspaceAtual(e.seletor);
      return e.trocando?.nome ?? (atual ? nomeDoWorkspace(atual) : null);
    },

    /** Paper 252 J1: trocar de workspace (de outra conta do navegador, com `conta`). Falhou: aviso curto e fica onde estava. */
    async trocar(t: Troca): Promise<void> {
      if (e.trocando) return;
      const atual = workspaceAtual(e.seletor);
      if (atual?.tenantId === t.tenantId && !t.conta) return;
      mudar({ trocando: t, anel: false });
      cancelarAnel = d.agendar(() => { if (e.trocando === t) mudar({ anel: true }); }, ESPERA_DO_ANEL_MS);
      try {
        const r = await d.api().trocar(t.tenantId, t.conta ?? undefined);
        await seguir(r.trocaApp);
      } catch (erro) {
        terminarTroca();
        const fica = atual ? ` Você continua no ${nomeDoWorkspace(atual)}.` : "";
        const frase = erro instanceof AppDesatualizado ? fraseDoErroDoWorkspace(erro) : erro instanceof ErroApi && erro.codigo === "nao_permitido" && t.conta ? `A sessão de ${t.conta} expirou. Use "Entrar de novo".` : `Não deu para abrir o ${t.nome}.${fica}`;
        d.avisar(frase);
        if (t.conta) void ler();
      }
    },

    /** Entrar pelo convite (seletor ou mensagem do Nod): entra e abre o workspace neste aparelho. */
    async aceitar(conviteId: string, workspace: string): Promise<void> {
      if (e.ocupado || e.trocando) return;
      mudar({ ocupado: conviteId });
      try {
        const r = await d.api().aceitar({ conviteId });
        mudar({ ocupado: null, resolvidos: resolver(conviteId, "entrou"), trocando: { tenantId: "", conta: null, nome: r.workspace || workspace } });
        await seguir(r.trocaApp);
      } catch (erro) {
        mudar({ ocupado: null });
        d.avisar(fraseDoErroDoWorkspace(erro, {
          estado_invalido: `O convite para o ${workspace} venceu ou já foi usado. Peça um novo a quem convidou.`,
          nao_encontrado: `O convite para o ${workspace} não vale mais.`,
          nao_permitido: `Este convite é para outro e-mail. Entre com a conta convidada para aceitar.`,
        }));
        void ler();
      }
    },

    /** Recusar (251 J1-6): a linha some do seletor e o ponto também. */
    async recusar(conviteId: string): Promise<void> {
      if (e.ocupado) return;
      mudar({ ocupado: conviteId });
      try {
        await d.api().recusar(conviteId);
        mudar({ ocupado: null, resolvidos: resolver(conviteId, "recusado") });
      } catch (erro) {
        mudar({ ocupado: null });
        d.avisar(fraseDoErroDoWorkspace(erro, { nao_encontrado: "Esse convite não vale mais." }));
      }
      await ler();
    },

    /** 255 J1: a conta de agora fica guardada neste navegador e esta aba vai para a tela de entrar. */
    async adicionarConta(): Promise<void> {
      try {
        await d.api().adicionarConta();
        d.irParaEntrar();
      } catch (erro) {
        d.avisar(fraseDoErroDoWorkspace(erro, { limite_atingido: "Este navegador já guarda o máximo de contas. Saia de uma antes de adicionar outra." }));
      }
    },

    /** 255 J5-1: a conta guardada cuja sessão caiu — sai da lista e vai entrar de novo. */
    async entrarDeNovo(conta: string): Promise<void> {
      try {
        await d.api().sairDaConta({ conta });
        await d.api().adicionarConta();
        d.irParaEntrar();
      } catch (erro) {
        d.avisar(fraseDoErroDoWorkspace(erro));
      }
    },

    /** Sair de todas as contas guardadas deste navegador (a desta aba sai pelo Sair de sempre, depois). */
    async sairDeTodas(): Promise<void> {
      await d.api().sairDaConta({ todas: true }).catch(() => undefined);
    },

    /** O estado de um convite que a mensagem do Nod mostra. */
    resolvido(conviteId: string): "recusado" | "entrou" | null {
      return e.resolvidos.get(conviteId) ?? null;
    },
  };
}

export type Workspaces = ReturnType<typeof criarWorkspaces>;

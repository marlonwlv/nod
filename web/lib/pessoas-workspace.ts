import type { ConviteDto, EnvioDeConviteDto, EventoDto, WorkspaceAtualDto } from "../../src/contracts/workspace-time.ts";
import { fraseDoErroDoWorkspace, lerEmails } from "./workspaces.ts";

/**
 * ADA-252: o controlador de Configurações › Pessoas (254 e 250) e › Workspace (274). Lê `GET workspace` ao abrir a seção e
 * guarda o estado da tela fora do reducer (como Aprovações e Cofre); o desenho é web/telas/config-pessoas.ts. As ações
 * vão por `data-act` (prefixo `wsp-`), pelos formulários (`data-form`) e pelos seletores (`data-act-change`) do main.
 */

export type PapelConvite = "admin" | "membro";

/** Uma linha embaixo do campo dos e-mails: o que não foi (Paper 250 J4-1/J4-2: o erro fica na própria linha). */
export type ResultadoDoEnvio = { email: string; frase: string };

export type TelaPessoas = {
  dados: WorkspaceAtualDto | null;
  carregando: boolean;
  /** A leitura falhou. */
  erro: string | null;
  /** A última ação que não deu certo (a frase fica no topo da seção). */
  aviso: string | null;
  papelConvite: PapelConvite;
  /** O que fica no campo depois de convidar: só os e-mails que não foram (J4-3: o e-mail volta ao campo para editar). */
  campo: string;
  resultados: ResultadoDoEnvio[];
  /** Os e-mails que acabaram de ir (o ponto azul "enviado agora", J1-4). */
  novos: string[];
  enviando: boolean;
  /**
   * A260 (A04, Paper 254 J1-1 × 250 J1-2): o campo dos e-mails e o link só aparecem depois do Convidar do cabeçalho (ou do
   * "Convidar pessoas" do seletor). Enviado sem nada para corrigir, a tela volta à lista enxuta.
   */
  convidando: boolean;
  /** O "…" aberto: `convite:<id>`, `membro:<pessoaId>` ou `link`. */
  menu: string | null;
  /** Os convites cancelados agora, com Desfazer na própria linha (J3-4). */
  cancelados: ConviteDto[];
  /** Remover alguém pede a confirmação na própria linha (254 J1-4). */
  removendo: string | null;
  /** Passar a posse pede a confirmação na própria linha. */
  posse: string | null;
  /** O formulário do link aberto (J2-1): validade e limite. */
  linkForm: { dias: number; limite: number } | null;
  copiado: boolean;
  /** O histórico (254 J6): null = fechado. */
  historico: EventoDto[] | null;
  /** Sair do workspace: aberto, com o sucessor escolhido (o dono escolhe quem fica). */
  sair: { sucessor: string | null } | null;
  ocupado: boolean;
  // ------------------------------------------------------------------ Workspace (274)
  /** Que campo está em edição em Ajustes › Workspace. */
  editando: "nome" | "endereco" | null;
  /** O endereço conferido enquanto a pessoa digita. */
  endereco: { valor: string; problema: "formato" | "reservado" | "em_uso" | null } | null;
  excluindo: boolean;
  erroCampo: string | null;
};

export const TELA_PESSOAS_INICIAL: TelaPessoas = {
  dados: null, carregando: false, erro: null, aviso: null, papelConvite: "membro", campo: "", resultados: [], novos: [], enviando: false, convidando: false,
  menu: null, cancelados: [], removendo: null, posse: null, linkForm: null, copiado: false, historico: null, sair: null, ocupado: false,
  editando: null, endereco: null, excluindo: false, erroCampo: null,
};

export type ApiDePessoas = {
  estado(): Promise<WorkspaceAtualDto>;
  historico(): Promise<{ eventos: EventoDto[] }>;
  ajustar(o: { nome?: string; endereco?: string }): Promise<{ nome: string; endereco: string | null }>;
  convidar(emails: string[], papel: PapelConvite): Promise<{ envios: EnvioDeConviteDto[]; invalidos: string[] }>;
  /** `naoSaiu`: o convite foi renovado, mas o e-mail falhou (a falha não desfaz a renovação). */
  reenviar(conviteId: string): Promise<ConviteDto & { naoSaiu?: true }>;
  cancelar(conviteId: string, desfazer?: boolean): Promise<{ ok: true }>;
  criarLink(o: { dias: number; limite: number; papel: PapelConvite }): Promise<unknown>;
  desligarLink(): Promise<{ ok: true }>;
  mudarPapel(pessoaId: string, papel: PapelConvite): Promise<{ ok: true }>;
  passarPosse(pessoaId: string): Promise<{ ok: true }>;
  remover(pessoaId: string): Promise<{ ok: true; bots: number }>;
  dominio(ligar: boolean): Promise<{ dominio: string | null; ligado: boolean }>;
};

export type DepsDePessoas = {
  api: () => ApiDePessoas | null;
  render: () => void;
  /** Sair e excluir trocam a sessão deste aparelho (rotas da conta). */
  sair: (sucessor: string | null) => Promise<{ trocaApp: string | null }>;
  excluir: (confirmacao: string) => Promise<{ trocaApp: string | null }>;
  conferirEndereco: (nome: string, endereco: string) => Promise<{ endereco: string; problema: "formato" | "reservado" | "em_uso" | null }>;
  depoisDaTroca: (trocaApp: string | null) => Promise<boolean>;
  copiar: (texto: string) => Promise<void>;
  /** O nome do workspace mudou: o topo da barra relê. */
  mudouNome: () => void;
  /** O campo dos e-mails depois de convidar (o que não foi volta para editar): o valor vivo do campo, não o atributo. */
  campoDeEmails?: (valor: string) => void;
  agendar: (fn: () => void, ms: number) => () => void;
};

/** A frase de um e-mail que não foi (J4-1, J4-2). */
export function fraseDoEnvio(r: EnvioDeConviteDto["resultado"] | "invalido"): string {
  switch (r) {
    case "ja_membro": return "já está no workspace";
    case "ja_convidado": return "já tem um convite aberto";
    case "invalido": return "não parece um e-mail";
    case "nao_saiu": return "o e-mail não saiu; tente de novo";
    default: return "enviado";
  }
}

export function criarTelaPessoas(d: DepsDePessoas) {
  let t: TelaPessoas = TELA_PESSOAS_INICIAL;
  let pedido = 0;
  let cancelarCopiado: (() => void) | null = null;
  let cancelarEndereco: (() => void) | null = null;
  const mudar = (p: Partial<TelaPessoas>): void => {
    t = { ...t, ...p };
    d.render();
  };

  async function carregar(): Promise<void> {
    const api = d.api();
    if (!api) return;
    const meu = ++pedido;
    mudar({ carregando: true });
    try {
      const dados = await api.estado();
      if (meu === pedido) mudar({ dados, carregando: false, erro: null });
    } catch (e) {
      if (meu === pedido) mudar({ carregando: false, erro: fraseDoErroDoWorkspace(e, { nao_encontrado: "Este workspace não existe mais." }) });
    }
  }

  /** Uma ação de Pessoas: fecha o "…", grava e relê. O erro fica no topo da seção, em frase. */
  async function gravar(fn: (api: ApiDePessoas) => Promise<unknown>, depois: Partial<TelaPessoas> = {}, casos: Partial<Record<string, string>> = {}): Promise<boolean> {
    const api = d.api();
    if (!api || t.ocupado) return false;
    mudar({ ocupado: true, menu: null, aviso: null });
    try {
      await fn(api);
      t = { ...t, ...depois, ocupado: false };
      await carregar();
      return true;
    } catch (e) {
      mudar({ ocupado: false, aviso: fraseDoErroDoWorkspace(e, casos) });
      return false;
    }
  }

  async function convidar(texto: string): Promise<void> {
    const api = d.api();
    const emails = lerEmails(texto);
    if (!api || !emails.length || t.enviando) return;
    mudar({ enviando: true, aviso: null, campo: texto });
    try {
      const r = await api.convidar(emails, t.papelConvite);
      const naoForam = r.envios.filter((x) => x.resultado !== "enviado");
      const resultados: ResultadoDoEnvio[] = [
        ...r.invalidos.map((email) => ({ email, frase: fraseDoEnvio("invalido") })),
        ...naoForam.map((x) => ({ email: x.email, frase: fraseDoEnvio(x.resultado) })),
      ];
      // O que precisa de correção (inválido ou não saiu) volta ao campo; o resto só fica dito na linha.
      const voltam = [...r.invalidos, ...naoForam.filter((x) => x.resultado === "nao_saiu").map((x) => x.email)];
      // Tudo foi: volta à lista, com os enviados em Convites (250 J1-4). Algo para corrigir: o campo fica aberto com ele.
      const limpo = !resultados.length;
      t = { ...t, enviando: false, resultados, novos: r.envios.filter((x) => x.resultado === "enviado").map((x) => x.email), campo: voltam.join(", "), convidando: !limpo, linkForm: limpo ? null : t.linkForm };
      d.campoDeEmails?.(t.campo);
      await carregar();
    } catch (e) {
      mudar({ enviando: false, aviso: fraseDoErroDoWorkspace(e, { entrada_invalida: "Confira os e-mails: no máximo 50 por vez." }) });
    }
  }

  async function sair(): Promise<void> {
    const dados = t.dados;
    if (!dados || !t.sair || t.ocupado) return;
    const dono = dados.papel === "dono";
    if (dono && !t.sair.sucessor) { mudar({ aviso: `Escolha quem fica com o ${dados.nome} antes de sair.` }); return; }
    mudar({ ocupado: true, aviso: null });
    try {
      const r = await d.sair(dono ? t.sair.sucessor : null);
      if (await d.depoisDaTroca(r.trocaApp)) return;
      mudar({ ocupado: false, aviso: "Você saiu, mas o app não conseguiu abrir o Pessoal. Feche e abra o nod." });
    } catch (e) {
      mudar({ ocupado: false, aviso: fraseDoErroDoWorkspace(e, { estado_invalido: `Você é a única pessoa no ${dados.nome}. Para sair, exclua o workspace.`, entrada_invalida: `Escolha quem fica com o ${dados.nome} antes de sair.` }) });
    }
  }

  async function excluir(confirmacao: string): Promise<void> {
    const dados = t.dados;
    if (!dados || t.ocupado) return;
    if (confirmacao.trim() !== dados.nome) { mudar({ erroCampo: `Digite ${dados.nome} exatamente como está, para confirmar.` }); return; }
    mudar({ ocupado: true, erroCampo: null, aviso: null });
    try {
      const r = await d.excluir(confirmacao.trim());
      if (await d.depoisDaTroca(r.trocaApp)) return;
      mudar({ ocupado: false, aviso: "O workspace foi excluído, mas o app não conseguiu abrir o próximo. Feche e abra o nod." });
    } catch (e) {
      mudar({ ocupado: false, erroCampo: fraseDoErroDoWorkspace(e, { entrada_invalida: `Digite ${dados.nome} exatamente como está, para confirmar.`, nao_permitido: "Só o dono pode excluir o workspace." }) });
    }
  }

  async function salvarCampo(campo: "nome" | "endereco", valor: string): Promise<void> {
    const v = valor.trim();
    if (!v) { mudar({ erroCampo: campo === "nome" ? "O nome não pode ficar vazio." : "Escolha um endereço." }); return; }
    const ok = await gravar((api) => api.ajustar(campo === "nome" ? { nome: v } : { endereco: v.toLowerCase() }), { editando: null, endereco: null, erroCampo: null }, {
      estado_invalido: "Esse endereço já está em uso. Tente outro.",
      entrada_invalida: campo === "nome" ? "Use um nome de até 60 letras." : "Esse endereço não serve: use letras minúsculas, números ou hífen, e nada reservado do nod.",
    });
    if (ok && campo === "nome") d.mudouNome();
    if (!ok) t = { ...t, erroCampo: t.aviso, aviso: null };
  }

  function conferirEndereco(valor: string): void {
    cancelarEndereco?.();
    const v = valor.trim().toLowerCase();
    t = { ...t, endereco: { valor: v, problema: null } };
    if (!v) return;
    cancelarEndereco = d.agendar(() => {
      void d.conferirEndereco(t.dados?.nome ?? "", v).then((r) => {
        if (t.endereco?.valor !== v) return;
        // O endereço que já é deste workspace não está "em uso" para ele.
        const problema = r.problema === "em_uso" && v === t.dados?.endereco ? null : r.problema;
        mudar({ endereco: { valor: v, problema } });
      }).catch(() => undefined);
    }, 300);
  }

  const dado = (el: HTMLElement, k: string): string => el.dataset[k] ?? "";
  const papelDe = (v: string): PapelConvite => (v === "admin" ? "admin" : "membro");

  const acoes: Record<string, (el: HTMLElement) => Promise<void> | void> = {
    "wsp-menu": (el) => mudar({ menu: t.menu === dado(el, "id") ? null : dado(el, "id"), removendo: null, posse: null }),
    "wsp-reenviar": async (el) => {
      let naoSaiu = false;
      const ok = await gravar(async (api) => { naoSaiu = (await api.reenviar(dado(el, "id"))).naoSaiu === true; }, {}, { estado_invalido: "O e-mail não saiu. Tente de novo." });
      // O convite foi renovado (validade e link novos) mesmo quando o e-mail falha: a linha diz, e reenviar de novo resolve.
      if (ok && naoSaiu) mudar({ aviso: "A validade do convite foi renovada, mas o e-mail não saiu. Tente reenviar de novo." });
    },
    "wsp-cancelar-convite": (el) => {
      const c = t.dados?.convites.find((x) => x.id === dado(el, "id"));
      if (!c) return;
      void gravar((api) => api.cancelar(c.id), { cancelados: [...t.cancelados.filter((x) => x.id !== c.id), c] });
    },
    "wsp-desfazer-convite": (el) => {
      const id = dado(el, "id");
      void gravar((api) => api.cancelar(id, true), { cancelados: t.cancelados.filter((x) => x.id !== id) }, { estado_invalido: "Não dá mais para desfazer esse cancelamento." });
    },
    "wsp-convidar-abrir": () => mudar({ convidando: true, menu: null, removendo: null, posse: null, historico: null }),
    "wsp-convidar-fechar": () => mudar({ convidando: false, resultados: [], campo: "", linkForm: null }),
    "wsp-tirar-resultado": (el) => mudar({ resultados: t.resultados.filter((r) => r.email !== dado(el, "email")) }),
    "wsp-link-abrir": () => mudar({ linkForm: { dias: 7, limite: 10 }, menu: null }),
    "wsp-link-cancelar": () => mudar({ linkForm: null }),
    "wsp-link-criar": () => {
      const f = t.linkForm ?? { dias: 7, limite: 10 };
      void gravar((api) => api.criarLink({ dias: f.dias, limite: f.limite, papel: "membro" }), { linkForm: null });
    },
    "wsp-link-copiar": async () => {
      const url = t.dados?.link?.url;
      if (!url) return;
      try { await d.copiar(url); } catch { mudar({ aviso: "Não deu para copiar. Selecione o link e copie." }); return; }
      cancelarCopiado?.();
      mudar({ copiado: true });
      cancelarCopiado = d.agendar(() => mudar({ copiado: false }), 2000);
    },
    "wsp-link-desligar": () => void gravar((api) => api.desligarLink()),
    "wsp-remover": (el) => mudar({ removendo: dado(el, "id"), posse: null, menu: null }),
    "wsp-remover-nao": () => mudar({ removendo: null }),
    "wsp-remover-sim": (el) => void gravar((api) => api.remover(dado(el, "id")), { removendo: null }),
    "wsp-posse": (el) => mudar({ posse: dado(el, "id"), removendo: null, menu: null }),
    "wsp-posse-nao": () => mudar({ posse: null }),
    "wsp-posse-sim": (el) => void gravar((api) => api.passarPosse(dado(el, "id")), { posse: null }),
    "wsp-assumir": () => {
      const eu = t.dados?.membros.find((m) => m.voce);
      if (eu) void gravar((api) => api.passarPosse(eu.pessoaId));
    },
    "wsp-historico": async () => {
      if (t.historico) { mudar({ historico: null }); return; }
      const api = d.api();
      if (!api) return;
      try { mudar({ historico: (await api.historico()).eventos }); } catch (e) { mudar({ aviso: fraseDoErroDoWorkspace(e) }); }
    },
    "wsp-sair-abrir": () => mudar({ sair: { sucessor: null }, aviso: null }),
    "wsp-sair-cancelar": () => mudar({ sair: null, aviso: null }),
    "wsp-sair": () => void sair(),
    "wsp-editar": (el) => mudar({ editando: dado(el, "campo") === "endereco" ? "endereco" : "nome", erroCampo: null, endereco: null }),
    "wsp-editar-cancelar": () => mudar({ editando: null, erroCampo: null, endereco: null }),
    "wsp-dominio": () => {
      const ligado = !!t.dados?.dominio;
      void gravar((api) => api.dominio(!ligado), {}, { estado_invalido: "Esse domínio já entra sozinho em outro workspace.", entrada_invalida: "Esse é um domínio de e-mail público: não dá para ligar." });
    },
    "wsp-excluir-abrir": () => mudar({ excluindo: true, erroCampo: null }),
    "wsp-excluir-cancelar": () => mudar({ excluindo: false, erroCampo: null }),
    "wsp-reler": () => void carregar(),
  };

  const change: Record<string, (valor: string, el: HTMLSelectElement) => Promise<void> | void> = {
    "wsp-papel-convite": (v) => { t = { ...t, papelConvite: papelDe(v) }; },
    "wsp-papel": (v, el) => void gravar((api) => api.mudarPapel(el.dataset.id ?? "", papelDe(v))),
    "wsp-link-dias": (v) => { t = { ...t, linkForm: { ...(t.linkForm ?? { dias: 7, limite: 10 }), dias: Number(v) || 7 } }; },
    "wsp-link-limite": (v) => { t = { ...t, linkForm: { ...(t.linkForm ?? { dias: 7, limite: 10 }), limite: Number(v) || 10 } }; },
    "wsp-sucessor": (v) => { t = { ...t, sair: { sucessor: v || null } }; },
  };

  const forms: Record<string, (form: HTMLFormElement) => Promise<void>> = {
    "wsp-convidar": (form) => convidar(String(new FormData(form).get("emails") ?? "")),
    "wsp-salvar-nome": (form) => salvarCampo("nome", String(new FormData(form).get("nome") ?? "")),
    "wsp-salvar-endereco": (form) => salvarCampo("endereco", String(new FormData(form).get("endereco") ?? "")),
    "wsp-excluir": (form) => excluir(String(new FormData(form).get("confirmacao") ?? "")),
  };

  return {
    estado: (): TelaPessoas => t,
    /** Abrir a seção relê (Pessoas e Workspace dividem o mesmo estado); o que estava pela metade fecha. `convidar`: já no campo. */
    abrir(convidar = false): void {
      t = { ...TELA_PESSOAS_INICIAL, dados: t.dados, papelConvite: t.papelConvite, convidando: convidar };
      void carregar();
    },
    carregar,
    conferirEndereco,
    acoes,
    change,
    forms,
  };
}

export type TelaDePessoas = ReturnType<typeof criarTelaPessoas>;

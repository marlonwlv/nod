import { abrirFolha, folhaAberta, type FolhaAberta } from "./folha.ts";
import { ErroApi } from "./erro-api.ts";
import { esc } from "./render.ts";
import type { Workspaces } from "./workspaces.ts";
import { enderecoDoNome, FORM_CRIAR_VAZIO, fraseDoEndereco, htmlCriarWorkspace, htmlFalhaDoCriar, htmlSeletor, htmlSeletorSemDados, rotuloDoCriar, type FormCriar } from "../telas/seletor-workspace.ts";

/**
 * ADA-252: o seletor de workspace na tela. No computador, um `<dialog>` modal ancorado embaixo do nome do workspace (como
 * o menu da conta); no celular, a folha de baixo de sempre (web/lib/folha.ts). Também o Criar workspace (249) e o anel da
 * troca (252 J1-3). Fica fora das regiões do main: a barra pode se redesenhar com o menu aberto.
 */

export type SecaoDoSeletor = "pessoas" | "workspace" | "geral";

export type DepsDoSeletor = {
  doc: Document;
  ws: Workspaces;
  celular: () => boolean;
  agora: () => number;
  /** Abre Configurações na seção; `convidar` põe o foco no campo dos e-mails. */
  abrirSecao: (secao: SecaoDoSeletor, convidar: boolean) => void;
  conferirEndereco: (nome: string, endereco: string | null) => Promise<{ endereco: string; problema: "formato" | "reservado" | "em_uso" | null }>;
  criar: (nome: string, endereco: string) => Promise<{ trocaApp: string | null }>;
  depoisDaTroca: (trocaApp: string | null) => Promise<boolean>;
  agendar: (fn: () => void, ms: number) => () => void;
};

const ITENS = '[role="menuitem"]:not([disabled]), [role="menuitemradio"]:not([disabled])';

/** A chave estável de um botão do seletor: o foco volta a ele depois de redesenhar. */
function chaveDe(el: Element | null): string | null {
  if (!(el instanceof HTMLElement) || !el.dataset.ws) return null;
  return [el.dataset.ws, el.dataset.tenant ?? "", el.dataset.conta ?? "", el.dataset.convite ?? ""].join("|");
}

/** Paper 249 J1-2: o endereço confere enquanto a pessoa digita, sem um pedido por tecla. */
export const ESPERA_DO_ENDERECO_MS = 300;

export function criarSeletorNaTela(d: DepsDoSeletor) {
  let menu: HTMLDialogElement | null = null;
  let folha: FolhaAberta | null = null;
  let ancora: HTMLElement | null = null;
  let anel: HTMLElement | null = null;

  const raiz = (): HTMLElement | null => menu ?? folha?.el ?? null;
  const html = (): string => {
    const e = d.ws.estado();
    return e.seletor ? htmlSeletor(e.seletor, { agora: d.agora(), ocupado: e.ocupado, trocando: e.trocando?.tenantId ?? null }) : htmlSeletorSemDados(e.falhou);
  };

  function fechar(): void {
    if (menu) { const m = menu; menu = null; if (m.open) m.close(); m.remove(); }
    if (folha) { const f = folha; folha = null; f.fechar(false); }
    ancora?.setAttribute("aria-expanded", "false");
    ancora?.focus({ preventScroll: true });
  }

  function agir(el: HTMLElement): void {
    const qual = el.dataset.ws;
    switch (qual) {
      case "convidar": fechar(); d.abrirSecao("pessoas", true); return;
      case "pessoas": fechar(); d.abrirSecao("pessoas", false); return;
      case "ajustes": fechar(); d.abrirSecao(el.dataset.pessoal === "true" ? "geral" : "workspace", false); return;
      case "trocar": fechar(); void d.ws.trocar({ tenantId: el.dataset.tenant ?? "", conta: el.dataset.conta ?? null, nome: el.dataset.nome ?? "" }); return;
      case "entrar": fechar(); void d.ws.aceitar(el.dataset.convite ?? "", el.dataset.nome ?? ""); return;
      case "recusar": void d.ws.recusar(el.dataset.convite ?? ""); return;
      case "criar": fechar(); abrirCriar(); return;
      case "adicionar-conta": fechar(); void d.ws.adicionarConta(); return;
      case "entrar-de-novo": fechar(); void d.ws.entrarDeNovo(el.dataset.conta ?? ""); return;
      case "reler": void d.ws.ler(); return;
      default:
    }
  }

  function teclas(ev: KeyboardEvent, caixa: HTMLElement): void {
    const itens = [...caixa.querySelectorAll<HTMLElement>(ITENS)];
    if (!itens.length) return;
    const i = itens.indexOf(d.doc.activeElement as HTMLElement);
    const proximo = ev.key === "ArrowDown" ? (i + 1) % itens.length : ev.key === "ArrowUp" ? (i <= 0 ? itens.length - 1 : i - 1) : ev.key === "Home" ? 0 : ev.key === "End" ? itens.length - 1 : -1;
    if (proximo < 0) return;
    ev.preventDefault();
    itens[proximo]?.focus();
  }

  function ligar(caixa: HTMLElement): void {
    caixa.addEventListener("click", (ev) => {
      const el = (ev.target as Element | null)?.closest?.<HTMLElement>("[data-ws]");
      if (!el || !caixa.contains(el) || (el as HTMLButtonElement).disabled) return;
      ev.stopPropagation();
      agir(el);
    });
    caixa.addEventListener("keydown", (ev) => teclas(ev, caixa));
  }

  /** O nome do workspace foi apertado: abre (ou fecha, se já aberto) e relê a lista. */
  function abrir(el: HTMLElement): void {
    if (raiz()) { fechar(); return; }
    ancora = el;
    el.setAttribute("aria-expanded", "true");
    void d.ws.ler();
    if (d.celular()) {
      folha = abrirFolha(d.doc, { id: "ws-folha", titulo: "Workspaces", corpo: html(), voltarPara: ".ws-topo", aoFechar: () => { folha = null; ancora?.setAttribute("aria-expanded", "false"); } });
      folha.el.classList.add("ws-folha");
      ligar(folha.el);
      return;
    }
    const m = d.doc.createElement("dialog");
    m.className = "bot-menu ws-menu";
    m.innerHTML = html();
    m.addEventListener("click", (ev) => { if (ev.target === m) fechar(); });
    m.addEventListener("close", () => { if (menu === m) { menu = null; m.remove(); ancora?.setAttribute("aria-expanded", "false"); } });
    ligar(m);
    d.doc.body.append(m);
    menu = m;
    m.showModal();
    const r = el.getBoundingClientRect();
    m.style.left = `${Math.max(8, r.left)}px`;
    m.style.top = `${r.bottom + 4}px`;
    m.querySelector<HTMLElement>(ITENS)?.focus();
  }

  /** O estado mudou (a lista chegou, um convite saiu): redesenha o que está aberto, com o foco no mesmo botão. */
  function redesenhar(): void {
    sincronizarAnel();
    const caixa = raiz();
    if (!caixa) return;
    const alvo = menu ?? caixa.querySelector<HTMLElement>(".qd-folha-corpo");
    if (!alvo) return;
    const novo = html();
    const atual = menu ? menu.innerHTML : alvo.innerHTML;
    if (atual === novo) return;
    const chave = chaveDe(d.doc.activeElement);
    alvo.innerHTML = novo;
    const volta = chave ? [...alvo.querySelectorAll<HTMLElement>("[data-ws]")].find((x) => chaveDe(x) === chave) : null;
    (volta && !(volta as HTMLButtonElement).disabled ? volta : alvo.querySelector<HTMLElement>(ITENS))?.focus({ preventScroll: true });
  }

  /**
   * Paper 252 J1-3: o anel no meio do palco, só depois de 80 ms de troca. É corte seco: o anel cobre o palco inteiro (a
   * conversa do workspace de antes some), e a barra fica com o nome novo no topo.
   */
  function sincronizarAnel(): void {
    const e = d.ws.estado();
    if (e.anel && e.trocando) {
      if (!anel) {
        anel = d.doc.createElement("div");
        anel.className = "ws-anel";
        anel.setAttribute("role", "status");
        const palco = d.doc.querySelector<HTMLElement>("main.stage")?.getBoundingClientRect();
        if (palco && palco.width > 0) Object.assign(anel.style, { left: `${palco.left}px`, top: `${palco.top}px`, width: `${palco.width}px`, height: `${palco.height}px` });
        d.doc.body.append(anel);
      }
      anel.innerHTML = `<span class="ws-anel-giro" aria-hidden="true"></span><span class="sr-only">Abrindo ${esc(e.trocando.nome || "o workspace")}…</span>`;
    } else if (anel) {
      anel.remove();
      anel = null;
    }
  }

  // ---------------------------------------------------------------------------------------- Criar workspace (249)

  function abrirCriar(): void {
    let f: FormCriar = { ...FORM_CRIAR_VAZIO };
    let cancelarConferir: (() => void) | null = null;
    let pedido = 0;
    let caixa: HTMLElement;
    let fecharCriar: () => void;
    if (d.celular()) {
      const fo = abrirFolha(d.doc, { id: "ws-criar-folha", titulo: "Criar workspace", corpo: htmlCriarWorkspace(f), voltarPara: ".ws-topo" });
      fo.el.classList.add("ws-folha");
      caixa = fo.el;
      fecharCriar = () => fo.fechar();
    } else {
      const dlg = d.doc.createElement("dialog");
      dlg.className = "bot-dialogo ws-criar-dialogo";
      dlg.setAttribute("aria-labelledby", "ws-criar-titulo");
      dlg.innerHTML = htmlCriarWorkspace(f);
      dlg.addEventListener("close", () => { dlg.remove(); d.doc.querySelector<HTMLElement>(".ws-topo")?.focus(); });
      d.doc.body.append(dlg);
      dlg.showModal();
      caixa = dlg;
      fecharCriar = () => dlg.close();
    }
    const campo = (n: string) => caixa.querySelector<HTMLInputElement>(`[data-ws-campo="${n}"]`);
    const atualizar = (): void => {
      const problema = f.conferido && f.conferido.endereco === f.endereco ? f.conferido.problema : null;
      const frase = fraseDoEndereco(problema, f.endereco);
      const linha = caixa.querySelector<HTMLElement>("#ws-criar-endereco-erro");
      if (linha) linha.textContent = frase ?? "";
      caixa.querySelector(".ws-endereco")?.classList.toggle("ws-com-erro", !!frase);
      const end = campo("endereco");
      end?.setAttribute("aria-invalid", frase ? "true" : "false");
      if (frase) end?.setAttribute("aria-describedby", "ws-criar-endereco-erro");
      else end?.removeAttribute("aria-describedby");
      const falhou = caixa.querySelector<HTMLElement>(".ws-criar-falhou");
      if (falhou) falhou.innerHTML = htmlFalhaDoCriar(f.erro);
      const enviar = caixa.querySelector<HTMLButtonElement>('button[type="submit"]');
      if (enviar) {
        enviar.disabled = f.nome.trim() === "" || f.endereco === "" || problema !== null || f.criando;
        enviar.textContent = rotuloDoCriar(f);
      }
    };
    const conferir = (): void => {
      cancelarConferir?.();
      const meu = ++pedido;
      const { nome, endereco } = f;
      cancelarConferir = d.agendar(() => {
        if (!endereco) return;
        void d.conferirEndereco(nome, endereco).then((r) => {
          if (meu !== pedido) return;
          f = { ...f, conferido: { endereco: r.endereco, problema: r.problema } };
          atualizar();
        }).catch(() => undefined);
      }, ESPERA_DO_ENDERECO_MS);
    };
    caixa.addEventListener("input", (ev) => {
      const el = ev.target as HTMLInputElement;
      if (el.dataset.wsCampo === "nome") {
        f = { ...f, nome: el.value, erro: null };
        if (!f.enderecoEditado) {
          f = { ...f, endereco: enderecoDoNome(el.value) };
          const end = campo("endereco");
          if (end) end.value = f.endereco;
        }
      } else if (el.dataset.wsCampo === "endereco") {
        const limpo = el.value.toLowerCase().replace(/\s+/g, "-");
        if (limpo !== el.value) el.value = limpo;
        f = { ...f, endereco: limpo, enderecoEditado: limpo !== "", erro: null };
      } else return;
      atualizar();
      conferir();
    });
    caixa.addEventListener("click", (ev) => {
      const el = (ev.target as Element | null)?.closest?.<HTMLElement>('[data-ws="fechar"]');
      if (el) fecharCriar();
    });
    caixa.addEventListener("submit", (ev) => {
      ev.preventDefault();
      if (f.criando || !f.nome.trim() || !f.endereco) return;
      f = { ...f, criando: true, erro: null };
      atualizar();
      void d.criar(f.nome.trim(), f.endereco).then(
        async (r) => {
          if (await d.depoisDaTroca(r.trocaApp)) return;
          f = { ...f, criando: false, erro: "Criado, mas o app não abriu. Feche e abra o nod." };
          atualizar();
        },
        (erro: unknown) => {
          // Paper 249 J1-3/J1-4/J1-5: o endereço em uso volta na linha dele; o resto diz no pé que não deu (a criação é uma
          // transação só: nada fica pela metade) e o botão vira "Tentar de novo".
          if (erro instanceof ErroApi && erro.codigo === "estado_invalido") f = { ...f, criando: false, conferido: { endereco: f.endereco, problema: "em_uso" } };
          else if (erro instanceof ErroApi && erro.codigo === "entrada_invalida") { f = { ...f, criando: false }; conferir(); }
          else f = { ...f, criando: false, erro: "Não deu para criar." };
          atualizar();
        },
      );
    });
    campo("nome")?.focus();
  }

  return {
    abrir,
    fechar,
    redesenhar,
    abrirCriar,
    sincronizarAnel,
    aberto: (): boolean => raiz() !== null,
    /** O seletor no celular é a folha aberta agora (a folha da tarefa pode tê-la trocado). */
    folhaDoSeletor: (): boolean => !!folha && folhaAberta() === folha,
  };
}

export type SeletorNaTela = ReturnType<typeof criarSeletorNaTela>;

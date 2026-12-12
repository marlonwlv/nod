/**
 * XUM-75: os cenários do benchmark contínuo do navegador remoto. Cada cenário é o roteiro de um bot numa jornada real:
 * as mesmas ferramentas, na mesma ordem que um modelo bem comportado usaria, e com as mesmas reações ao que volta (a
 * busca que ainda não respondeu pede esperar e ler de novo; a referência que venceu pede ler de novo; o popup que não
 * virou a aba ativa pede listar as abas). Por isso o número de chamadas mede o portão: uma resposta que já traz o que o
 * bot precisa poupa chamadas, uma que mente ou chega cedo demais custa chamadas.
 *
 * A jornada só conta como certa quando o site confirma do lado dele (sites.ts guarda os POST/DELETE). Os cenários de
 * falha (Chrome morto, ponte cortada) medem também quanto tempo e quantas chamadas o bot levou para voltar a funcionar.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PlanoTurno } from "../../../src/contracts/plano-turno.ts";
import type { ResultadoChamada } from "../../../src/use-cases/chamar-ferramenta.ts";
import { bytesBase64, bytesUtf8, type ChamadaMedida, type StreamMedido } from "../../../scripts/navegador-benchmark/medidas.ts";
import type { Bancada, BotBench } from "./bancada.ts";
import { ESPERADO, LOJA, PROVEDOR } from "./sites.ts";

export type Resposta = { corpo: Record<string, unknown>; texto: string; erro: boolean; aprovacao: boolean };

export type Ctx = {
  b: Bancada;
  bot: BotBench;
  chamar(nome: string, argumentos?: Record<string, unknown>): Promise<Resposta>;
  /** Uma ferramenta do catálogo, pelo `navegador_usar` (como o modelo chama). */
  usar(ferramenta: string, argumentos?: Record<string, unknown>): Promise<Resposta>;
  url(caminho: string, host?: string): string;
};

export type DesfechoCenario = { ok: boolean; motivo?: string; recuperacaoMs?: number; chamadasAteRecuperar?: number };

export type Cenario = { nome: string; descricao: string; rodar(c: Ctx): Promise<DesfechoCenario> };

/** O bot medido de uma repetição: cada chamada vira uma `ChamadaMedida` (tempo, bytes ao modelo, erro, aprovação). */
export function botMedido(b: Bancada, bot: BotBench, plano: PlanoTurno, quadros?: { dir: string; prefixo: string }): { ctx: Ctx; chamadas: ChamadaMedida[] } {
  const chamadas: ChamadaMedida[] = [];
  async function chamar(nome: string, argumentos: Record<string, unknown> = {}): Promise<Resposta> {
    const t0 = performance.now();
    let r: ResultadoChamada | null = null;
    let falha: string | null = null;
    try { r = await b.ferramenta(plano, nome, argumentos); } catch (e) { falha = e instanceof Error ? e.message : String(e); }
    const ms = performance.now() - t0;
    const texto = falha ?? (r && "conteudo" in r ? r.conteudo : JSON.stringify(r));
    let corpo: Record<string, unknown> = {};
    try { const v: unknown = JSON.parse(texto); if (v && typeof v === "object" && !Array.isArray(v)) corpo = v as Record<string, unknown>; } catch { corpo = { texto }; }
    const imagem = r && "imagem" in r && r.imagem ? bytesBase64(r.imagem.data) : 0;
    const aprovacao = !!r && ("aguardar" in r || corpo.estado === "pendente" || typeof corpo.decisao_id === "string");
    const erro = falha !== null || !r || ("ok" in r && r.ok === false) || ("isError" in r && r.isError === true) || ("executarLocal" in r);
    const ferramenta = nome === "navegador_usar" && typeof argumentos.ferramenta === "string" ? argumentos.ferramenta : nome;
    chamadas.push({ ferramenta, ms, bytesTexto: bytesUtf8(texto), bytesImagem: imagem, erro, aprovacao });
    // NOD_BENCH_QUADROS: guarda a imagem que o modelo recebeu em cada chamada (a evidência do que o bot viu).
    if (quadros && r && "imagem" in r && r.imagem) writeFileSync(join(quadros.dir, `${quadros.prefixo}-${String(chamadas.length).padStart(2, "0")}-${ferramenta}.jpg`), Buffer.from(r.imagem.data, "base64"));
    // NOD_BENCH_DEPURAR=1: o que o modelo leu em cada chamada (até 3000 caracteres), para entender uma jornada que falhou.
    // eslint-disable-next-line no-console
    if (process.env.NOD_BENCH_DEPURAR === "1") console.log(`[benchmark] ${ferramenta} ${JSON.stringify(argumentos)} → ${Math.round(ms)} ms${erro ? " ERRO" : ""}\n${texto.slice(0, 3000)}`);
    return { corpo, texto, erro, aprovacao };
  }
  const ctx: Ctx = {
    b, bot, chamar,
    usar: (ferramenta, argumentos = {}) => chamar("navegador_usar", { ferramenta, argumentos }),
    url: (caminho, host = LOJA) => b.sites.url(host, caminho),
  };
  return { ctx, chamadas };
}

/** A árvore de uma leitura (vazia quando a resposta não é leitura). */
export const arvoreDe = (r: Resposta): string => (typeof r.corpo.arvore === "string" ? r.corpo.arvore : "");

/**
 * A referência (`@e3`) do primeiro nó da árvore com o papel e o nome pedidos. A linha da árvore do agent-browser é
 * `- button "Salvar" [ref=e3]`, com outros atributos no mesmo colchete (`- combobox "Plano" [expanded=false, ref=e6]: Mensal`).
 */
export function refDe(r: Resposta, papel: string | RegExp, nome: RegExp): string | null {
  for (const linha of arvoreDe(r).split("\n")) {
    const m = /^\s*-\s+([\w-]+)\s+"((?:[^"\\]|\\.)*)"[^\n]*?\[[^\]\n]*?\bref=(e\d+)\]/.exec(linha);
    if (!m) continue;
    const papelOk = typeof papel === "string" ? m[1] === papel : papel.test(m[1]!);
    if (papelOk && nome.test(m[2]!)) return `@${m[3]}`;
  }
  return null;
}

/** Lê até achar (`achou` não nulo), esperando a página assentar entre as leituras; até `max` leituras. */
async function lerAte<T>(c: Ctx, achou: (r: Resposta) => T | null, o: { max?: number; soInterativos?: boolean } = {}): Promise<{ r: Resposta; achado: T | null }> {
  let r = await c.chamar("navegador_ler", o.soInterativos === false ? { so_interativos: false } : {});
  let achado = achou(r);
  for (let i = 1; achado === null && i < (o.max ?? 3); i++) {
    await c.chamar("navegador_esperar", {});
    r = await c.chamar("navegador_ler", o.soInterativos === false ? { so_interativos: false } : {});
    achado = achou(r);
  }
  return { r, achado };
}

/** Age numa referência; se o portão disser que ela venceu (a página mudou), lê de novo e tenta uma vez mais. */
async function agir(c: Ctx, nome: string, args: Record<string, unknown>, reachar: (r: Resposta) => string | null): Promise<Resposta> {
  const r = await c.chamar(nome, args);
  if (!r.erro || !/ler|leitura|refer/iu.test(r.texto)) return r;
  const nova = reachar(await c.chamar("navegador_ler", {}));
  return nova ? c.chamar(nome, { ...args, alvo: nova }) : r;
}

const falhou = (motivo: string): DesfechoCenario => ({ ok: false, motivo });

const recebeu = (c: Ctx, metodo: string, caminho: string | RegExp) => c.b.sites.recebidos.find((x) => x.metodo === metodo && (typeof caminho === "string" ? x.caminho === caminho : caminho.test(x.caminho)));

/** O número da aba (como `navegador_abas` lista) cuja URL casa com o padrão, ou null. */
function abaDe(r: Resposta, padrao: RegExp): number | null {
  const abas = Array.isArray(r.corpo.abas) ? r.corpo.abas as Record<string, unknown>[] : [];
  for (const [i, a] of abas.entries()) {
    if (padrao.test(String(a.url ?? ""))) return typeof a.numero === "number" ? a.numero : typeof a.aba === "number" ? a.aba : i + 1;
  }
  return null;
}

export const CENARIOS: readonly Cenario[] = [
  {
    nome: "leitura",
    descricao: "abre a página de um produto e acha o preço numa tabela",
    async rodar(c) {
      const a = await c.chamar("navegador_abrir", { url: c.url("/produto") });
      if (a.erro) return falhou(`abrir: ${a.texto.slice(0, 160)}`);
      const { achado } = await lerAte(c, (r) => (arvoreDe(r).includes(ESPERADO.preco) ? true : null), { soInterativos: false });
      return achado ? { ok: true } : falhou("o preço não apareceu na leitura");
    },
  },
  {
    nome: "formulario",
    descricao: "preenche nome e e-mail, escolhe o plano na lista, marca os termos e salva",
    async rodar(c) {
      await c.chamar("navegador_abrir", { url: c.url("/cadastro") });
      const { r } = await lerAte(c, (x) => refDe(x, "button", /Salvar cadastro/));
      const achar = (re: RegExp, papel: string | RegExp) => (x: Resposta) => refDe(x, papel, re);
      const nome = achar(/^Nome/, "textbox"), email = achar(/^E-mail/, "textbox"), plano = achar(/^Plano/, /combobox|listbox/), termos = achar(/termos/, "checkbox"), salvar = achar(/Salvar cadastro/, "button");
      const refs = [nome(r), email(r), plano(r), termos(r), salvar(r)];
      if (refs.some((x) => !x)) return falhou(`faltou referência na leitura: ${refs.map((x) => x ?? "∅").join(" ")}`);
      await agir(c, "navegador_preencher", { alvo: refs[0], texto: ESPERADO.nome }, nome);
      await agir(c, "navegador_preencher", { alvo: refs[1], texto: ESPERADO.email }, email);
      await c.usar("navegador_selecionar", { alvo: refs[2], opcoes: [ESPERADO.plano] });
      await c.usar("navegador_marcar", { alvo: refs[3], marcado: true });
      await agir(c, "navegador_clicar", { alvo: refs[4] }, salvar);
      const p = recebeu(c, "POST", "/cadastro");
      if (!p) return falhou("o site não recebeu o cadastro");
      const f = new URLSearchParams(p.corpo);
      const certo = f.get("nome") === ESPERADO.nome && f.get("email") === ESPERADO.email && f.get("plano") === ESPERADO.plano && f.get("termos") === "sim";
      return certo ? { ok: true } : falhou(`cadastro com valores errados: ${p.corpo}`);
    },
  },
  {
    nome: "spa_busca",
    descricao: "busca numa SPA que responde atrasada, abre o item por rota sem recarregar e põe no carrinho",
    async rodar(c) {
      await c.chamar("navegador_abrir", { url: c.url("/app") });
      const { achado: busca } = await lerAte(c, (x) => refDe(x, /textbox|searchbox/, /Buscar/));
      if (!busca) return falhou("sem o campo de busca");
      await c.chamar("navegador_preencher", { alvo: busca, texto: ESPERADO.busca });
      const { achado: item } = await lerAte(c, (x) => refDe(x, "link", /Cadeira Eames/));
      if (!item) return falhou("o resultado da busca não apareceu");
      await c.chamar("navegador_clicar", { alvo: item });
      const { achado: add } = await lerAte(c, (x) => refDe(x, "button", /Adicionar ao carrinho/));
      if (!add) return falhou("a rota do item não abriu");
      await c.chamar("navegador_clicar", { alvo: add });
      const p = recebeu(c, "POST", "/api/carrinho");
      return p && JSON.parse(p.corpo || "{}").item === ESPERADO.itemBusca ? { ok: true } : falhou("o carrinho não recebeu o item");
    },
  },
  {
    nome: "popup_oauth",
    descricao: "entra por popup de outro site (OAuth), autoriza e volta à página que abriu o popup",
    async rodar(c) {
      await c.chamar("navegador_abrir", { url: c.url("/conectar") });
      const { achado: entrar } = await lerAte(c, (x) => refDe(x, "button", /Entrar com o Provedor/));
      if (!entrar) return falhou("sem o botão de entrar");
      await c.chamar("navegador_clicar", { alvo: entrar });
      let { achado: autorizar } = await lerAte(c, (x) => refDe(x, "button", /^Autorizar$/), { max: 2 });
      if (!autorizar) {
        const n = abaDe(await c.usar("navegador_abas", { acao: "listar" }), new RegExp(PROVEDOR.replace(/\./g, "\\.")));
        if (n === null) return falhou("o popup do provedor não virou aba");
        await c.usar("navegador_abas", { acao: "trocar", aba: n });
        autorizar = (await lerAte(c, (x) => refDe(x, "button", /^Autorizar$/))).achado;
        if (!autorizar) return falhou("sem o botão Autorizar no popup");
      }
      await c.chamar("navegador_clicar", { alvo: autorizar });
      if (!recebeu(c, "POST", "/api/autorizado")) return falhou("o provedor não recebeu a autorização");
      let { achado: conectado } = await lerAte(c, (x) => (arvoreDe(x).includes("Conectado") ? true : null), { max: 2, soInterativos: false });
      if (!conectado) {
        const n = abaDe(await c.usar("navegador_abas", { acao: "listar" }), /\/conectar/);
        if (n === null) return falhou("a aba que abriu o popup sumiu");
        await c.usar("navegador_abas", { acao: "trocar", aba: n });
        conectado = (await lerAte(c, (x) => (arvoreDe(x).includes("Conectado") ? true : null), { soInterativos: false })).achado;
      }
      return conectado ? { ok: true } : falhou("a página não mostrou Conectado");
    },
  },
  {
    nome: "dialogo",
    descricao: "tira um item da lista e aceita a janela de confirmação do site",
    async rodar(c) {
      await c.chamar("navegador_abrir", { url: c.url("/itens") });
      const { achado: tirar } = await lerAte(c, (x) => refDe(x, "button", new RegExp(`Tirar item ${ESPERADO.itemRemover}$`)));
      if (!tirar) return falhou("sem o botão de tirar o item");
      const clique = await c.chamar("navegador_clicar", { alvo: tirar });
      if (clique.aprovacao) return falhou("o clique pediu aprovação no modo total");
      if (!recebeu(c, "DELETE", `/api/itens/${ESPERADO.itemRemover}`)) {
        const aceite = await c.usar("navegador_dialogo", { aceitar: true });
        if (aceite.erro) return falhou(`responder a janela: ${aceite.texto.slice(0, 160)}`);
        if (!recebeu(c, "DELETE", `/api/itens/${ESPERADO.itemRemover}`)) await c.chamar("navegador_esperar", {});
      }
      return recebeu(c, "DELETE", `/api/itens/${ESPERADO.itemRemover}`) ? { ok: true } : falhou("o site não recebeu a remoção");
    },
  },
  {
    nome: "pagina_longa",
    descricao: `acha o status de um pedido num relatório de ${ESPERADO.linhasLongo} linhas`,
    async rodar(c) {
      await c.chamar("navegador_abrir", { url: c.url("/relatorio") });
      // Na árvore, cada célula da linha é um nó: `- cell "Pedido 1432"` e logo abaixo `- cell "Devolvido"`.
      const naArvore = new RegExp(`cell "Pedido ${ESPERADO.pedidoLongo}"[^\\n]*\\n\\s*- cell "${ESPERADO.statusLongo}"`);
      const alvo = new RegExp(`Pedido ${ESPERADO.pedidoLongo}\\b[^\\n]*${ESPERADO.statusLongo}`);
      const r = await c.chamar("navegador_ler", { so_interativos: false });
      if (naArvore.test(arvoreDe(r))) return { ok: true };
      // A árvore cortou antes da linha: o texto da página inteira.
      const t = await c.usar("navegador_texto", {});
      return alvo.test(String(t.corpo.texto ?? t.texto).replace(/\s+/g, " ")) ? { ok: true } : falhou("o pedido não apareceu nem no texto da página");
    },
  },
  {
    nome: "sessao_persistente",
    descricao: "entra num site por cookie, o Chrome fecha (ociosidade) e a sessão continua ao abrir de novo",
    async rodar(c) {
      await c.chamar("navegador_abrir", { url: c.url("/entrar") });
      const { r } = await lerAte(c, (x) => refDe(x, "textbox", /Código de acesso/));
      const campo = refDe(r, "textbox", /Código de acesso/), botao = refDe(r, "button", /^Entrar$/);
      if (!campo || !botao) return falhou("sem o formulário de entrar");
      await c.chamar("navegador_preencher", { alvo: campo, texto: ESPERADO.codigoAcesso });
      await c.chamar("navegador_clicar", { alvo: botao });
      if (!recebeu(c, "POST", "/entrar")) return falhou("o site não recebeu o login");
      // O Chrome fecha por baixo do portão, como o daemon do agent-browser fecha por ociosidade (10 min).
      await c.b.motor.fechar({ agenteId: c.bot.agente.id });
      await c.chamar("navegador_abrir", { url: c.url("/conta") });
      const { achado } = await lerAte(c, (x) => (arvoreDe(x).includes(`Olá, ${ESPERADO.nome}`) ? true : refDe(x, "textbox", /Código de acesso/) ? false : null), { soInterativos: false });
      return achado === true ? { ok: true } : falhou(achado === false ? "o site pediu login de novo depois de o Chrome reabrir" : "a conta não abriu");
    },
  },
  {
    nome: "queda_chrome",
    descricao: "o Chrome do bot morre (crash/OOM) no meio da jornada e o bot volta a ler a página",
    async rodar(c) {
      await c.chamar("navegador_abrir", { url: c.url("/produto") });
      const antes = await c.chamar("navegador_ler", {});
      if (antes.erro) return falhou("a leitura antes da queda falhou");
      const mortos = await c.b.matarChrome(c.bot.agente.id);
      if (!mortos) return falhou("não achei o processo do Chrome do bot para matar");
      const t0 = performance.now();
      for (let n = 1; n <= 6; n++) {
        // O bot lê; se a leitura falhar, abre o endereço de novo (o que a instrução do portão manda fazer).
        const r = n % 2 === 1 ? await c.chamar("navegador_ler", { so_interativos: false }) : await c.chamar("navegador_abrir", { url: c.url("/produto") });
        if (!r.erro && n % 2 === 1 && arvoreDe(r).includes("Cadeira Eames")) return { ok: true, recuperacaoMs: performance.now() - t0, chamadasAteRecuperar: n };
      }
      return falhou("o navegador não voltou em 6 chamadas depois de o Chrome morrer");
    },
  },
  {
    nome: "queda_ponte",
    descricao: "a rede entre o servidor e a máquina cai por 3 s no meio da jornada",
    async rodar(c) {
      await c.chamar("navegador_abrir", { url: c.url("/produto") });
      if ((await c.chamar("navegador_ler", {})).erro) return falhou("a leitura antes da queda falhou");
      c.b.corte.cortar();
      const t0 = performance.now();
      const religar = setTimeout(() => c.b.corte.religar(), 3_000);
      try {
        for (let n = 1; n <= 4; n++) {
          const r = await c.chamar("navegador_ler", { so_interativos: false });
          if (!r.erro && arvoreDe(r).includes("Cadeira Eames")) return { ok: true, recuperacaoMs: performance.now() - t0, chamadasAteRecuperar: n };
        }
        return falhou("o navegador não voltou em 4 chamadas depois de a ponte voltar");
      } finally {
        clearTimeout(religar);
        c.b.corte.religar();
      }
    },
  },
];

/**
 * O stream da vista ao vivo numa página animada, medido no produtor (o WebSocket local do agent-browser na máquina): os
 * quadros e os bytes em `segundos`. É o número que decide se vale um codec de vídeo no produtor (medidas.ts).
 */
export async function medirStream(b: Bancada, bot: BotBench, plano: PlanoTurno, segundos = 5): Promise<StreamMedido | null> {
  const { ctx } = botMedido(b, bot, plano);
  const a = await ctx.chamar("navegador_abrir", { url: ctx.url("/animacao") });
  if (a.erro) return null;
  const porta = await b.motor.portaDoStream({ agenteId: bot.agente.id });
  if (!porta) return null;
  return await new Promise<StreamMedido | null>((ok) => {
    const ws = new WebSocket(`ws://127.0.0.1:${porta}`);
    let quadros = 0, bytes = 0, largura = 0, altura = 0;
    let t0 = 0;
    const fim = () => { try { ws.close(); } catch { /* já fechou */ } ok(quadros ? { segundos: t0 ? (performance.now() - t0) / 1000 : segundos, quadros, bytes, largura, altura } : null); };
    const prazo = setTimeout(fim, (segundos + 5) * 1000);
    ws.addEventListener("message", (e) => {
      let m: Record<string, unknown>;
      try { m = JSON.parse(String(e.data)) as Record<string, unknown>; } catch { return; }
      if (m.type !== "frame" || typeof m.data !== "string") return;
      // O primeiro quadro abre a janela de medida (a conexão em si não conta).
      if (!t0) { t0 = performance.now(); setTimeout(() => { clearTimeout(prazo); fim(); }, segundos * 1000); return; }
      quadros++;
      bytes += bytesBase64(m.data);
      const meta = (m.metadata ?? {}) as Record<string, unknown>;
      largura = Number(meta.deviceWidth ?? largura) || largura;
      altura = Number(meta.deviceHeight ?? altura) || altura;
    });
    ws.addEventListener("error", () => { clearTimeout(prazo); fim(); });
  });
}

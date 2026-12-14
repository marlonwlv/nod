import { MOTIVOS_FALHA_NAVEGADOR, type MotivoFalhaNavegador, type ResultadoComandoNavegador } from "../../../contracts/navegador-maquina.ts";
import { PLATAFORMAS_MAQUINA, type PlataformaMaquina } from "../../../contracts/maquina.ts";
import { ID_DA_EXTENSAO_NOD, LOJA_DA_EXTENSAO_NOD, type RespostaPuxarSeuChrome, type RespostaSeuChrome } from "../../../contracts/seu-chrome.ts";
import { ErroDeDominio } from "../../../domain/erro.ts";
import type { Escopo } from "../../../shared/types.ts";
import type { Deps } from "../../../use-cases/tipos.ts";
import type { IdentidadeSeuChrome, SeuChrome } from "../../navegador/seu-chrome.ts";
import type { CtxPublico, Rota } from "../roteador.ts";
import { CORPO_MAX_RESULTADO_COMPUTADOR, lerCorpo } from "../util.ts";

/**
 * O Chrome da pessoa (ADR-208), nas duas pontas.
 *
 * Da pessoa (sessão, sob /api/t/:tenant): ver os Chromes conectados, pedir o código de pareamento, ligar e desligar
 * "Os bots usam este Chrome" e desconectar.
 *
 * Da extensão (públicas, sob /api/extensao): `parear` troca o código pela chave; `puxar`, `resultado` e `sair` valem com
 * `Authorization: Bearer <chave>`. A extensão chama do service worker, que manda `Origin: chrome-extension://<id>`: só
 * a origem da extensão do nod (ou nenhuma) passa, e nunca a de uma página.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const esperar = (ms: number) => new Promise<void>((ok) => { const t = setTimeout(ok, ms); t.unref?.(); });
const VERSAO = /^\d{1,4}(\.\d{1,6}){1,3}$/;

function resultado(b: Record<string, unknown>): ResultadoComandoNavegador {
  if (typeof b.id !== "string" || !UUID.test(b.id)) throw new ErroDeDominio("entrada_invalida");
  if (b.ok === true) return { id: b.id, ok: true, ...(b.valor === undefined ? {} : { valor: b.valor }) };
  if (b.ok !== false || typeof b.motivo !== "string" || !(MOTIVOS_FALHA_NAVEGADOR as readonly string[]).includes(b.motivo) || typeof b.detalhe !== "string") throw new ErroDeDominio("entrada_invalida");
  return { id: b.id, ok: false, motivo: b.motivo as MotivoFalhaNavegador, detalhe: b.detalhe.slice(0, 2000) };
}

export function rotasSeuChrome(o: {
  portao: SeuChrome;
  dentro: <T>(escopo: Escopo, fn: (d: Deps) => Promise<T>) => Promise<T>;
  agora: () => number;
  /** Ids de extensão aceitos na `Origin` (o da loja; em teste, o da pasta carregada). */
  extensoes?: readonly string[];
  longpollMs?: number;
  /** O servidor está saindo (deploy): a puxada volta vazia na hora. */
  drenando?: () => boolean;
}): Rota[] {
  const origens = new Set((o.extensoes ?? [ID_DA_EXTENSAO_NOD]).map((id) => `chrome-extension://${id}`));
  const puxando = new Map<string, object>();
  const lista = async (escopo: Escopo): Promise<RespostaSeuChrome> => ({ chromes: await o.portao.listar(escopo), extensaoId: ID_DA_EXTENSAO_NOD, loja: LOJA_DA_EXTENSAO_NOD });

  /** A origem da extensão do nod, ou nenhuma (um cliente sem navegador). false = já respondeu 403. */
  function origemAceita(ctx: CtxPublico): boolean {
    const origem = ctx.req.headers.origin;
    if (origem === undefined || origens.has(origem)) return true;
    ctx.json(403, { codigo: "nao_permitido" });
    return false;
  }
  /** A extensão da chave. null = já respondeu (403 de origem ou 401 de chave: a extensão esquece o pareamento no 401). */
  async function extensao(ctx: CtxPublico): Promise<IdentidadeSeuChrome | null> {
    if (!origemAceita(ctx)) return null;
    const auth = ctx.req.headers.authorization ?? "";
    const versao = String(ctx.req.headers["x-nod-extensao"] ?? "");
    const identidade = auth.startsWith("Bearer ") ? await o.portao.autorizar(auth.slice(7), VERSAO.test(versao) ? versao : "") : null;
    if (!identidade) { ctx.json(401, { codigo: "nao_permitido" }); return null; }
    return identidade;
  }

  const daPessoa: Rota[] = [
    { metodo: "GET", padrao: /^\/seu-chrome$/, async handler(ctx) { ctx.json(200, await lista(ctx.escopo)); } },
    {
      metodo: "POST", acao: "seu_chrome.conectar", padrao: /^\/seu-chrome\/pareamento$/, async handler(ctx) {
        const pessoa = await o.dentro(ctx.escopo, (d) => d.repos.pessoas.buscar(ctx.escopo.pessoaId));
        ctx.json(200, await o.portao.abrirPareamento(ctx.escopo, pessoa?.nome ?? ""));
      },
    },
    {
      metodo: "POST", acao: "seu_chrome.usar", padrao: /^\/seu-chrome\/(?<id>[^/]+)\/usar$/, async handler(ctx) {
        const c = obj(await ctx.corpo());
        if (typeof c.usar !== "boolean" || Object.keys(c).some((k) => k !== "usar")) throw new ErroDeDominio("entrada_invalida");
        await o.portao.definirUsar(ctx.escopo, ctx.params.id!, c.usar);
        ctx.json(200, await lista(ctx.escopo));
      },
    },
    {
      metodo: "POST", acao: "seu_chrome.desconectar", padrao: /^\/seu-chrome\/(?<id>[^/]+)\/desconectar$/, async handler(ctx) {
        if (!(await o.portao.desconectar(ctx.escopo, ctx.params.id!))) throw new ErroDeDominio("nao_encontrado");
        ctx.json(200, await lista(ctx.escopo));
      },
    },
  ];

  const daExtensao: Rota[] = [
    {
      metodo: "POST", publica: true, padrao: /^\/extensao\/parear$/, async handler(ctx) {
        if (!origemAceita(ctx)) return;
        const c = obj(await ctx.corpo());
        const plataforma = (PLATAFORMAS_MAQUINA as readonly unknown[]).includes(c.plataforma) ? (c.plataforma as PlataformaMaquina) : null;
        if (typeof c.codigo !== "string" || c.codigo.length > 40 || typeof c.nome !== "string" || !c.nome.trim() || c.nome.length > 80 || !plataforma || typeof c.versao !== "string" || !VERSAO.test(c.versao)) throw new ErroDeDominio("entrada_invalida");
        const origem = String(ctx.req.headers["x-forwarded-for"] ?? ctx.req.socket.remoteAddress ?? "").split(",")[0]!.trim();
        const r = await o.portao.parear({ codigo: c.codigo, nome: c.nome, plataforma, versao: c.versao }, origem);
        if (r === "muitas_tentativas") { ctx.json(429, { codigo: "muitas_tentativas" }); return; }
        if (!r) { ctx.json(404, { codigo: "codigo_invalido" }); return; }
        ctx.json(200, r);
      },
    },
    {
      /** O long-poll da extensão (até 20 s): cada volta é a presença dela; sai na hora com os comandos que chegarem. */
      metodo: "POST", publica: true, padrao: /^\/extensao\/puxar$/, async handler(ctx) {
        const i = await extensao(ctx);
        if (!i) return;
        const recursos = obj(await ctx.corpo()).recursos;
        const anunciados = Array.isArray(recursos) ? recursos.filter((r): r is string => typeof r === "string").slice(0, 16) : [];
        // Uma puxada por Chrome: a nova toma o lugar da anterior (o service worker que reiniciou no meio do long-poll).
        const minha = {};
        puxando.set(i.id, minha);
        const canal = o.portao.canal;
        try {
          const ate = o.agora() + (o.longpollMs ?? 20_000);
          let atual: IdentidadeSeuChrome = i;
          do {
            if (ctx.res.destroyed || puxando.get(i.id) !== minha) return;
            // QA-501: desligado ou desconectado no meio da puxada vale na hora (a identidade é a de quando ela começou).
            const vigente = o.portao.vigente(i);
            if (!vigente) { ctx.json(401, { codigo: "nao_permitido" }); return; }
            atual = vigente;
            o.portao.presenca(atual, anunciados);
            if (o.drenando?.()) break;
            if (canal.temPara(i, i.id)) { ctx.json(200, { comandos: canal.puxar(i, i.id), usar: atual.usar } satisfies RespostaPuxarSeuChrome); return; }
            await esperar(250);
          } while (o.agora() < ate);
          if (!ctx.res.destroyed && !ctx.res.headersSent) ctx.json(200, { comandos: [], usar: atual.usar } satisfies RespostaPuxarSeuChrome);
        } finally {
          if (puxando.get(i.id) === minha) puxando.delete(i.id);
          else if (!ctx.res.destroyed && !ctx.res.headersSent) ctx.json(200, { comandos: [], usar: i.usar } satisfies RespostaPuxarSeuChrome);
        }
      },
    },
    {
      /** A resposta a um comando (a imagem da página vem aqui: o mesmo teto do resultado do computador). */
      metodo: "POST", publica: true, padrao: /^\/extensao\/resultado$/, async handler(ctx) {
        const i = await extensao(ctx);
        if (!i) return;
        const b = obj(await lerCorpo(ctx.req, { max: CORPO_MAX_RESULTADO_COMPUTADOR }));
        ctx.json(200, { aceito: o.portao.canal.resultado(i, i.id, resultado(b)) });
      },
    },
    {
      /** "Desconectar" tocado na própria extensão. */
      metodo: "POST", publica: true, padrao: /^\/extensao\/sair$/, async handler(ctx) {
        const i = await extensao(ctx);
        if (!i) return;
        await o.portao.desconectar(i, i.id);
        ctx.json(200, { ok: true });
      },
    },
  ];
  return [...daPessoa, ...daExtensao];
}

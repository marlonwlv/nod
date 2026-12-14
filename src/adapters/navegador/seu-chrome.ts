import { randomInt } from "node:crypto";
import { PAREAMENTO_SEU_CHROME_MS, RECURSO_USAR_SEU_CHROME, RECURSOS_SEU_CHROME, SEU_CHROME_MAX, type PareamentoSeuChrome, type PedidoParearSeuChrome, type RespostaParearSeuChrome, type SeuChromeDto } from "../../contracts/seu-chrome.ts";
import { abrirTxEscopada } from "../../db/tx.ts";
import { ErroDeDominio } from "../../domain/erro.ts";
import { seuChromeRepo, type SeuChromeGuardado } from "../../repositories/seu-chrome.repo.ts";
import { casaHash, cunharChaveMaquina, escopoAlegado, hashDaChave } from "../../services/token-maquina.ts";
import type { Db, Escopo } from "../../shared/types.ts";
import { criarCanalNavegador, type CanalNavegador } from "./canal-maquina.ts";

/**
 * O Chrome da pessoa (ADR-208): o pareamento da extensão do nod, a chave dela e a fila de comandos.
 *
 * A fila é um `canal-maquina` só das extensões (o id do Chrome conectado no lugar do id da máquina): a extensão puxa
 * (`POST /api/extensao/puxar`), executa cada comando `motor` pelo `chrome.debugger` e responde. Fica separada da fila
 * das máquinas de propósito: um Chrome conectado não é um aparelho com o app do nod, e nada do lugar "mac" o enxerga.
 *
 * O pareamento tem um toque de cada lado, como no Builders Bot (estudado em 2026-12-14): a pessoa logada pede um código
 * na tela (dois minutos, uma vez), a extensão mostra a página "Conectar este Chrome" e só então manda o código. A chave
 * volta uma vez e o servidor guarda o hash (o molde da chave de máquina, ADR-031).
 *
 * Em memória: os códigos e a presença. Um servidor reiniciado perde os códigos abertos (a pessoa pede outro) e vê as
 * extensões de novo na puxada seguinte.
 */

/** definido em 2026-12-14: sem O/0 e I/1, para ler em voz alta e digitar sem erro; 8 letras = 40 bits em dois minutos. */
const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const TAMANHO_CODIGO = 8;
/** definido em 2026-12-14: a chave conferida vale um minuto na memória (uma puxada a cada 20 s não vai ao banco toda vez). */
const AUTORIZACAO_MS = 60_000;
/** definido em 2026-12-14: quem erra dez códigos em um minuto espera o minuto acabar. */
const ERROS_POR_MINUTO = 10;

export type IdentidadeSeuChrome = Escopo & { id: string; nome: string; plataforma: SeuChromeGuardado["plataforma"]; usar: boolean };

export const normalizarCodigo = (v: unknown): string => (typeof v === "string" ? v.toUpperCase().replace(/[^A-Z0-9]/g, "") : "");
/** "ABCD-EFGH": como a tela e a extensão mostram. */
export const formatarCodigo = (c: string): string => `${c.slice(0, 4)}-${c.slice(4)}`;

export type SeuChrome = ReturnType<typeof criarSeuChrome>;

export function criarSeuChrome(o: { db: Db; agora: () => number; aoMudar?: (escopo: Escopo) => void; sortear?: (max: number) => number }) {
  const canal: CanalNavegador = criarCanalNavegador({ agora: o.agora });
  const codigos = new Map<string, { escopo: Escopo; pessoa: string; expiraEm: number }>();
  const autorizados = new Map<string, { identidade: IdentidadeSeuChrome; ate: number }>();
  const erros = new Map<string, { n: number; desde: number }>();
  /**
   * QA-501: o que mudou num Chrome depois que a puxada aberta dele foi autorizada (desligar o uso, desconectar). A puxada
   * renova a presença a cada volta com a identidade de quando começou; sem isto ela devolvia o Chrome aos bots por até 20 s
   * e, desconectado, ainda levava comandos. Some quando a chave é conferida de novo no banco ou depois de dois minutos.
   */
  const revistos = new Map<string, { usar: boolean | null; em: number }>();
  const sortear = o.sortear ?? randomInt;
  const repo = <T>(escopo: Escopo, fn: (r: ReturnType<typeof seuChromeRepo>) => Promise<T>): Promise<T> => abrirTxEscopada(o.db, escopo)((trx) => fn(seuChromeRepo(trx, escopo)));
  const esquecerChave = (id: string) => { for (const [k, a] of autorizados) if (a.identidade.id === id) autorizados.delete(k); };
  const mudou = (escopo: Escopo) => { try { o.aoMudar?.(escopo); } catch { /* o aviso da tela nunca derruba o pareamento */ } };

  function varrer(): void {
    const agora = o.agora();
    for (const [c, v] of codigos) if (v.expiraEm <= agora) codigos.delete(c);
    for (const [k, v] of erros) if (agora - v.desde > 60_000) erros.delete(k);
    for (const [k, v] of autorizados) if (v.ate <= agora) autorizados.delete(k);
    for (const [k, v] of revistos) if (agora - v.em > 2 * 60_000) revistos.delete(k);
  }

  const dto = (escopo: Escopo, c: SeuChromeGuardado): SeuChromeDto => ({ ...c, ligado: canal.ligada(escopo, c.id) });

  return {
    canal,

    /** Os Chromes conectados da pessoa, com quem está puxando agora. */
    async listar(escopo: Escopo): Promise<SeuChromeDto[]> {
      return (await repo(escopo, (r) => r.vivos())).map((c) => dto(escopo, c));
    },

    /** A pessoa logada pede um código para conectar um Chrome. Um por pessoa: o pedido novo apaga o anterior. */
    async abrirPareamento(escopo: Escopo, pessoa: string): Promise<PareamentoSeuChrome> {
      varrer();
      if ((await repo(escopo, (r) => r.vivos())).length >= SEU_CHROME_MAX) throw new ErroDeDominio("estado_invalido", { cause: "limite" });
      for (const [c, v] of codigos) if (v.escopo.tenantId === escopo.tenantId && v.escopo.pessoaId === escopo.pessoaId) codigos.delete(c);
      let codigo = "";
      do { codigo = Array.from({ length: TAMANHO_CODIGO }, () => ALFABETO[sortear(ALFABETO.length)]).join(""); } while (codigos.has(codigo));
      const expiraEm = o.agora() + PAREAMENTO_SEU_CHROME_MS;
      codigos.set(codigo, { escopo: { tenantId: escopo.tenantId, pessoaId: escopo.pessoaId }, pessoa: pessoa.slice(0, 80), expiraEm });
      return { codigo: formatarCodigo(codigo), expiraEm };
    },

    /**
     * A extensão manda o código depois do toque da pessoa em "Conectar este Chrome". Código errado, vencido ou já usado:
     * null (a rota responde 404 sem dizer qual dos três). `origem` é quem pede (o IP), só para o teto de erros.
     */
    async parear(p: PedidoParearSeuChrome, origem: string): Promise<RespostaParearSeuChrome | "muitas_tentativas" | null> {
      varrer();
      const e = erros.get(origem);
      if (e && e.n >= ERROS_POR_MINUTO) return "muitas_tentativas";
      const codigo = normalizarCodigo(p.codigo);
      const achado = codigos.get(codigo);
      if (!achado || achado.expiraEm <= o.agora()) {
        erros.set(origem, { n: (e?.n ?? 0) + 1, desde: e?.desde ?? o.agora() });
        return null;
      }
      codigos.delete(codigo);
      const cunhada = cunharChaveMaquina(achado.escopo);
      const criado = await repo(achado.escopo, async (r) => ((await r.vivos()).length >= SEU_CHROME_MAX ? null : r.criar({ nome: p.nome, plataforma: p.plataforma, versao: p.versao, hash: cunhada.hash }, o.agora())));
      if (!criado) return null;
      mudou(achado.escopo);
      return { id: criado.id, chave: cunhada.chave, pessoa: achado.pessoa };
    },

    /** A chave da extensão, antes de existir sessão (o molde de `autorizarChaveMaquina`). null = não vale (ou foi desconectada). */
    async autorizar(chave: unknown, versao: string): Promise<IdentidadeSeuChrome | null> {
      const escopo = escopoAlegado(chave);
      if (!escopo || typeof chave !== "string") return null;
      const hash = hashDaChave(chave);
      const k = hash.toString("hex");
      const guardada = autorizados.get(k);
      if (guardada && guardada.ate > o.agora()) return guardada.identidade;
      const achado = await repo(escopo, async (r) => {
        const c = await r.buscarVivoPorHash(hash);
        if (!c || !casaHash(c.hash, hash)) return null;
        await r.marcarVisto(c.id, versao || c.versao, o.agora());
        return c;
      });
      if (!achado) { autorizados.delete(k); return null; }
      revistos.delete(achado.id);
      const identidade: IdentidadeSeuChrome = { ...escopo, id: achado.id, nome: achado.nome, plataforma: achado.plataforma, usar: achado.usar };
      autorizados.set(k, { identidade, ate: o.agora() + AUTORIZACAO_MS });
      return identidade;
    },

    /** A identidade de uma puxada aberta, com o que a pessoa mudou depois dela. null = o Chrome foi desconectado. */
    vigente(i: IdentidadeSeuChrome): IdentidadeSeuChrome | null {
      const r = revistos.get(i.id);
      if (!r) return i;
      return r.usar === null ? null : { ...i, usar: r.usar };
    },

    /** A puxada da extensão conta como presença; `usar` entra nos recursos para o lugar decidir sem ir ao banco. */
    presenca(i: IdentidadeSeuChrome, recursos: readonly string[]): void {
      const conhecidos = recursos.filter((r) => (RECURSOS_SEU_CHROME as readonly string[]).includes(r));
      canal.presenca(i, i.id, { plataforma: i.plataforma, nome: i.nome, recursos: i.usar ? [...conhecidos, RECURSO_USAR_SEU_CHROME] : conhecidos });
    },

    /** O Chrome da pessoa que os bots podem usar agora (ligado e com "usar"), o de contato mais recente. */
    emUso(escopo: Escopo): { id: string; nome: string } | null {
      const m = canal.ligadas(escopo).find((x) => x.recursos.includes(RECURSO_USAR_SEU_CHROME));
      return m ? { id: m.maquinaId, nome: m.nome } : null;
    },

    async definirUsar(escopo: Escopo, id: string, usar: boolean): Promise<SeuChromeDto> {
      const c = await repo(escopo, (r) => r.definirUsar(id, usar));
      if (!c) throw new ErroDeDominio("nao_encontrado");
      esquecerChave(id);
      varrer();
      revistos.set(id, { usar, em: o.agora() });
      // A presença de agora segue a escolha na hora (a puxada seguinte confirma): desligar não espera 20 s.
      const viva = canal.ligadas(escopo).find((x) => x.maquinaId === id);
      if (viva) canal.presenca(escopo, id, { plataforma: viva.plataforma, nome: viva.nome, recursos: usar ? [...viva.recursos.filter((r) => r !== RECURSO_USAR_SEU_CHROME), RECURSO_USAR_SEU_CHROME] : viva.recursos.filter((r) => r !== RECURSO_USAR_SEU_CHROME) });
      mudou(escopo);
      return dto(escopo, c);
    },

    /** "Desconectar" (pela tela ou pela própria extensão): a chave para de valer e quem esperava dela recebe `indisponivel`. */
    async desconectar(escopo: Escopo, id: string): Promise<boolean> {
      const saiu = await repo(escopo, (r) => r.desconectar(id, o.agora()));
      esquecerChave(id);
      varrer();
      revistos.set(id, { usar: null, em: o.agora() });
      canal.esquecerMaquina(id);
      if (saiu) mudou(escopo);
      return saiu;
    },

    /** Só testes. */
    codigosAbertos: () => codigos.size,
  };
}

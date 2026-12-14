import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { expect, it } from "vitest";
import { rotasSeuChrome } from "../../src/adapters/http/rotas/seu-chrome.ts";
import { criarSeuChrome } from "../../src/adapters/navegador/seu-chrome.ts";
import type { Escopo } from "../../src/shared/types.ts";
import { db } from "../helpers/db.ts";
import { TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";

/**
 * QA (r613): a puxada da extensão que já estava aberta quando a pessoa desliga "Os bots usam este Chrome" ou desconecta
 * o Chrome não pode devolver o Chrome aos bots. A puxada renova a presença a cada volta (250 ms) com a identidade de
 * quando começou.
 */
const PEDIDO = { nome: "Chrome no Linux", plataforma: "linux" as const, versao: "1.1.0" };

function ctxPuxar(chave: string) {
  const res = Object.assign(new EventEmitter(), { destroyed: false, headersSent: false });
  let resposta: { status: number; corpo: unknown } | null = null;
  const ctx = {
    req: { headers: { authorization: `Bearer ${chave}`, "x-nod-extensao": "1.1.0" }, socket: { remoteAddress: "127.0.0.1" } },
    res,
    escopo: null,
    params: {},
    corpo: async () => ({ recursos: ["snapshot"] }),
    json(status: number, corpo: unknown) { resposta = { status, corpo }; res.headersSent = true; },
  };
  return { ctx, resposta: () => resposta };
}

describeIntegracao("QA r613: a puxada aberta não devolve o Chrome aos bots", () => {
  async function pareado(longpollMs: number) {
    const dona: Escopo = { tenantId: TENANT_PADRAO, pessoaId: randomUUID() };
    const portao = criarSeuChrome({ db, agora: Date.now });
    const rotas = rotasSeuChrome({ portao, dentro: async () => { throw new Error("não usado"); }, agora: Date.now, longpollMs });
    const puxar = rotas.find((r) => r.padrao.source.includes("puxar"))!;
    const { codigo } = await portao.abrirPareamento(dona, "Marlon");
    const p = await portao.parear({ ...PEDIDO, codigo }, "pessoa");
    if (!p || p === "muitas_tentativas") throw new Error("devia parear");
    return { dona, portao, puxar, p };
  }

  it("desligar o uso no meio da puxada vale na hora", async () => {
    const { dona, portao, puxar, p } = await pareado(1_500);
    const c = ctxPuxar(p.chave);
    const rodando = puxar.handler(c.ctx as never);
    await new Promise((ok) => setTimeout(ok, 300));
    expect(portao.emUso(dona)?.id).toBe(p.id);
    await portao.definirUsar(dona, p.id, false);
    expect(portao.emUso(dona)).toBeNull();
    await new Promise((ok) => setTimeout(ok, 600));
    // A puxada ainda aberta não pode trazer o "usar" de volta.
    expect(portao.emUso(dona)).toBeNull();
    await rodando;
  });

  it("desconectar no meio da puxada tira o Chrome e não entrega comando a ele", async () => {
    const { dona, portao, puxar, p } = await pareado(1_500);
    const c = ctxPuxar(p.chave);
    const rodando = puxar.handler(c.ctx as never);
    await new Promise((ok) => setTimeout(ok, 300));
    expect(await portao.desconectar(dona, p.id)).toBe(true);
    await new Promise((ok) => setTimeout(ok, 600));
    expect(portao.emUso(dona)).toBeNull();
    expect(portao.canal.ligada(dona, p.id)).toBe(false);
    // Um comando mandado agora ao Chrome desconectado volta `indisponivel` na hora, e a puxada aberta não o leva.
    const r = await portao.canal.enviar(dona, p.id, { tipo: "motor", agenteId: randomUUID(), operacao: "url", args: [] }, 1_000);
    expect(r).toMatchObject({ ok: false, motivo: "indisponivel" });
    await rodando;
    expect((c.resposta()?.corpo as { comandos?: unknown[] } | undefined)?.comandos ?? []).toEqual([]);
  });
});

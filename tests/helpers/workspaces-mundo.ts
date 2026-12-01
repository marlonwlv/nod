import { randomUUID } from "node:crypto";
import { vincularEscopo } from "../../src/db/tx.ts";
import * as repoContas from "../../src/repositories/contas.repo.ts";
import * as repoWorkspaces from "../../src/repositories/workspaces-time.repo.ts";
import type { Escopo, Tx } from "../../src/shared/types.ts";
import { avisarNoChatDoNod } from "../../src/use-cases/aviso-do-workspace.ts";
import type { Quem } from "../../src/use-cases/conta.ts";
import { servicoWorkspaces, type Aviso, type ServicoWorkspaces } from "../../src/use-cases/workspaces-time.ts";
import { comConta, ip, mundo, type Mundo } from "./conta-mundo.ts";
import { depsSobreTrx, executar } from "./deps-l6.ts";

/**
 * ADA-252 (ADR-200): o serviço do workspace sobre a transação de teste, ao lado do serviço de conta (`mundo`). Cada
 * `d.transacao` é um savepoint; o aviso do Nod roda de verdade no escopo de quem recebe e fica anotado em `avisos`.
 */
export type MundoWs = Mundo & { w: ServicoWorkspaces; avisos: Aviso[]; esquecidas: Escopo[] };

export function mundoWs(trx: Tx): MundoWs {
  const m = mundo(trx);
  const avisos: Aviso[] = [];
  const esquecidas: Escopo[] = [];
  const w = servicoWorkspaces({
    transacao: (fn) => trx.savepoint((sp) => fn(sp as unknown as Tx)) as never,
    segredo: "segredo-de-teste-com-mais-de-32-caracteres",
    enviador: m.caixa,
    urlBase: "https://nod.teste",
    agora: () => m.agora.t,
    ws: repoWorkspaces,
    contas: repoContas,
    trocar: (t, q, destino) => m.s.trocarNaTransacao(t, q, destino),
    avisar: async (a) => {
      avisos.push(a);
      await trx.savepoint(async (sp) => {
        const t = sp as unknown as Tx;
        await vincularEscopo(t, a.escopo);
        await executar(depsSobreTrx(t, a.escopo), avisarNoChatDoNod, { texto: a.texto, payload: a.payload });
      });
    },
    esquecerSessoes: (e) => esquecidas.push(e),
  });
  return { ...m, w, avisos, esquecidas };
}

/** Uma conta com sessão no Pessoal (o provisório convertido do ADR-124 já nasce pessoal). */
export async function pessoaComConta(m: MundoWs, nome?: string): Promise<Quem & { email: string }> {
  const q = await comConta(m, `${(nome ?? "p").toLowerCase()}-${randomUUID().slice(0, 8)}@empresa-teste.com.br`);
  return { ...q, ip: ip() };
}

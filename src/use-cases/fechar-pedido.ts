import type { Decisao } from "../contracts/decisao.ts";
import { TIPOS_PEDIDO_A_PESSOA } from "../contracts/pedido.ts";
import type { ErroFecharPedido, PedidoAbertoDoBot, ResultadoFecharPedido } from "../contracts/ferramentas-fechar-pedido.ts";
import type { CasoNod, SaidaCasoDeUso } from "../contracts/servicos.ts";
import { fraseCurtaDoPedido } from "../domain/pedido-dispensado.ts";
import { dispensarDecisao } from "./dispensar-decisao.ts";
import type { Deps } from "./tipos.ts";

/**
 * fechar_pedido (XUM-43): o caminho no chat de `cartoes.dispensar`. O mesmo executor do × da tela (`dispensarDecisao`), só
 * para os pedidos do PRÓPRIO bot que esperam a pessoa (decisão `pergunta` aberta, dona e decisora = a pessoa do turno).
 * Cercas, como as do ajustar_navegador: o turno é do próprio bot, numa conversa (ou criação) com a pessoa, a pedido dela —
 * não a pedido de colega nem de outra pessoa, nem com conteúdo de fora no turno (ADR-026): uma página lida não fecha o
 * pedido. `semRetomada`: o bot já está no turno em que a pessoa pediu; acordá-lo de novo com "a pessoa fechou" seria um
 * segundo turno para o mesmo fato.
 */

const MODOS = new Set(["conversa", "criacao"]);
const RECUSA: Record<ErroFecharPedido, string> = {
  fora_do_turno: "fechar_pedido só vale numa conversa com a pessoa, a pedido dela. Nada mudou.",
  // A mensagem da pessoa já fecha o pedido aberto da conversa antes do turno nascer (ADR-191, seguir conversando): sem
  // aberto, o que ela pediu para fechar já está fechado — o bot não diz "não há pedido" como se nada tivesse acontecido.
  sem_pedido_aberto: "Nenhum pedido seu está aberto esperando a pessoa: se ela pediu para fechar um, ele já está fechado (a mensagem dela fecha o pedido aberto da conversa). Nada mudou agora: diga isso a ela em uma frase e não abra outro igual.",
  nao_encontrado: "Esse decisao_id não é um pedido seu aberto esperando a pessoa. Nada mudou: chame fechar_pedido sem decisao_id para ver os abertos.",
};
const recusa = (erro: ErroFecharPedido): SaidaCasoDeUso<ResultadoFecharPedido> => ({ data: { ok: false, erro, instrucao: RECUSA[erro] } });
const resumo = (d: Pick<Decisao, "id" | "frase">): PedidoAbertoDoBot => ({ decisao_id: d.id, frase: fraseCurtaDoPedido(d.frase) });

/**
 * Os três tipos de pedir_a_pessoa (pergunta, falta_de_dado, permissao), os mesmos que o × da tela fecha (QA-240): só com
 * 'pergunta', o "falta um dado" de uma frente caía em sem_pedido_aberto e o bot dizia "já está fechado" com o cartão aberto.
 */
const TIPOS: ReadonlySet<string> = new Set<string>(TIPOS_PEDIDO_A_PESSOA);

/** Os pedidos abertos deste bot que esperam a pessoa do escopo (a Sua vez dela, filtrada). Os mais novos primeiro. */
async function abertosDoBot(deps: Deps, agenteId: string): Promise<Decisao[]> {
  const pessoa = deps.escopo.pessoaId;
  const todas = await deps.repos.decisoes.listarSuaVez(deps.agora());
  return todas
    .filter((d) => d.agenteId === agenteId && TIPOS.has(d.tipo) && (d.estado === "pendente" || d.estado === "reaberta") && d.ownerId === pessoa && d.decisorId === pessoa)
    .sort((a, b) => Date.parse(b.criadoEm) - Date.parse(a.criadoEm));
}

export const fecharPedido: CasoNod<Deps, "fechar_pedido"> = async (deps, input) => {
  const turno = await deps.repos.turnos.buscar(input.turnoId);
  const modo = input.plano?.modoTurno ?? turno?.origem ?? null;
  if (!turno || turno.agenteId !== input.agenteId || turno.conversaId !== input.conversaId || !modo || !MODOS.has(modo)) return recusa("fora_do_turno");
  if (turno.sobProcuracaoDe || turno.profundidade > 0 || turno.entradaConfianca !== "confiavel" || input.plano?.confiancaEntrada === "nao_confiavel" || (await deps.repos.turnos.contaminado(turno.id))) return recusa("fora_do_turno");
  const abertos = await abertosDoBot(deps, input.agenteId);
  let alvo: Decisao | undefined;
  if (typeof input.decisao_id === "string") {
    alvo = abertos.find((d) => d.id === input.decisao_id);
    if (!alvo) return recusa("nao_encontrado");
  } else {
    if (abertos.length === 0) return recusa("sem_pedido_aberto");
    if (abertos.length > 1) {
      return { data: { ok: true, abertos: abertos.map(resumo), instrucao: "Há mais de um pedido aberto. Nada mudou: pergunte à pessoa qual fechar e chame de novo com o decisao_id dele." } };
    }
    alvo = abertos[0]!;
  }
  // Revisão do PR #460: `semRetomada` só quando o pedido é do MESMO fio (conversa e frente/task) deste turno. O de outro fio
  // (uma frente, com sessão própria, ou outra conversa) acorda quem pediu com PEDIDO_FECHADO_PELA_PESSOA, como o × da tela:
  // sem isso, aquele turno ficava esperando um pedido que já não existe.
  const original = alvo.turnoId ? await deps.repos.turnos.buscar(alvo.turnoId) : null;
  const mesmoFio = !original || (original.conversaId === turno.conversaId && (original.trabalhoId ?? null) === (turno.trabalhoId ?? null));
  const r = await dispensarDecisao(deps, mesmoFio ? { decisaoId: alvo.id, semRetomada: true } : { decisaoId: alvo.id });
  return { data: { ok: true, fechado: resumo(r.data.decisao), instrucao: "Fechado. Diga à pessoa em uma frase que fechou e siga sem o que o pedido pedia; não abra outro igual agora." }, events: r.events };
};

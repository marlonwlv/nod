import { ehPedidoDoNavegador } from "../domain/pedido-dispensado.ts";
import { TIPOS_DISPENSAVEIS_ABERTOS, type Decisao, type TipoDecisao } from "../contracts/decisao.ts";
import type { RuntimeEvent } from "../contracts/evento.ts";
import { ErroDeDominio } from "../domain/erro.ts";
import { ajudaDoComputador } from "./ajuda-do-computador.ts";
import { autoriaPessoa, evento, PRAZO_DECISAO_PADRAO_MS } from "./autoria-evento.ts";
import { registrarDesfechoRotina } from "./disparar-rotina.ts";
import { enfileirarRetomada } from "./enfileirar-retomada.ts";
import { avisarFalhaDelegacao } from "./entregar-resposta-peer.ts";
import { fecharGemeas } from "./fechar-gemeas.ts";
import type { DepsSuaVez } from "./listar-sua-vez.ts";
import type { CasoDeUso } from "./tipos.ts";
import { sincronizarDasDecisoes } from "./trabalhos.ts";

/**
 * Abertas que saem pelo × / "Dispensar" (TIPOS_DISPENSAVEIS_ABERTOS): as que se respondem com texto
 * — dispensar NÃO é responder (EMENDA 16 intacta: a resposta de pedir_a_pessoa continua sendo texto)
 * — e, definido em 2026-09-24 (ADR-045), o "Retomar" de uma conversa que o Mac interrompeu: a pessoa
 * pode preferir não retomar, e o card não tinha outra saída além de vencer.
 */
const DISPENSAVEIS_ABERTAS: ReadonlySet<TipoDecisao> = new Set<TipoDecisao>(TIPOS_DISPENSAVEIS_ABERTOS);

export function podeDispensar(d: Pick<Decisao, "estado" | "tipo">): boolean {
  if (d.estado === "vencida") return true;
  return (d.estado === "pendente" || d.estado === "reaberta") && DISPENSAVEIS_ABERTAS.has(d.tipo);
}

/**
 * FASE 1 — quem clicou (dona ou decisora designada). × no card (definido em 2026-09-24): a conversa
 * da Nina acumulou cartões "falta um dado" vencidos de rotinas que rodaram sem Gmail, e o único botão
 * era "Reabrir" — a pessoa não tinha como tirar da tela o que já não importava. Dispensar fecha como
 * 'decidida' com desfecho 'dispensada', sem texto da pessoa (a pergunta aberta acorda o turno que pediu com a frase
 * fixa PEDIDO_FECHADO_PELA_PESSOA, XUM-43 / emenda da ADR-045 de 2026-12-03). Se a decisão nasceu com uma proposta de
 * mesmo id (acesso, mudança de rotina) e ela ainda está pendente, a proposta é recusada junto: senão
 * o card da proposta voltaria à conversa com botões que dariam estado_invalido. Quando quem dispensa
 * é a DONA (o caso comum), a fase 2 roda aqui mesmo, na mesma transação; senão a rota a roda como a
 * dona (ADR-007: o que exige owner = pessoa roda na transação dela).
 */
export async function dispensarDecisao(deps: DepsSuaVez, input: { decisaoId: string; semRetomada?: true }): Promise<{ data: { decisao: Decisao }; events: RuntimeEvent[] }> {
  const atual = await deps.repos.decisoes.buscar(input.decisaoId);
  if (!atual) throw new ErroDeDominio("nao_encontrado", { cause: "decisão" });
  if (!podeDispensar(atual)) throw new ErroDeDominio("estado_invalido", { cause: `decisão ${atual.tipo} ${atual.estado} não se dispensa` });
  const agora = deps.agora();
  const decisao = await deps.repos.decisoes.dispensar(atual.id, { por: deps.escopo.pessoaId, agora, antes: atual.estado });
  if (!decisao) {
    // QA r243: o `update` condicional (estado = antes) também volta vazio quando outra transação fechou o pedido entre a
    // leitura e a escrita (duplo clique no ×, duas abas, o × junto com o fechar_pedido do bot). Isso é "já não está
    // aberto" (409, que a tela trata como resultado), não falta de permissão (403).
    const agoraNoBanco = await deps.repos.decisoes.buscar(atual.id);
    if (agoraNoBanco && agoraNoBanco.estado !== atual.estado) throw new ErroDeDominio("estado_invalido", { cause: `decisão ${agoraNoBanco.tipo} já saiu de ${atual.estado}` });
    throw new ErroDeDominio("nao_permitido", { cause: "nem dona nem decisora" });
  }
  const proposta = await deps.repos.propostas.buscar(atual.id);
  if (proposta && proposta.estado === "pendente") await deps.repos.propostas.decidir(proposta.id, "recusada");
  const events = [evento(deps.escopo, { kind: "decisao_decidida", autoria: autoriaPessoa(deps.escopo), agora, conversaId: decisao.conversaId, turnoId: decisao.turnoId, dados: { decisao_id: decisao.id, tipo: decisao.tipo, dispensada: true } })];
  // `semRetomada` (XUM-43): quem fecha é o próprio bot, no turno em que a pessoa pediu ("fecha esse pedido"): ele já sabe.
  if (decisao.ownerId === deps.escopo.pessoaId) events.push(...(await depoisDeDispensar(deps, { decisao, ...(input.semRetomada ? { semRetomada: true as const } : {}) })).events);
  // Sem retomada (o bot fechou pelo chat), a vista do navegador ainda precisa soltar o pedido depois do commit.
  if (input.semRetomada && decisao.tipo === "pergunta" && ehPedidoDoNavegador(decisao.frase)) deps.aposCommit?.({ tipo: "pedidos_dispensados", decisaoIds: [decisao.id] });
  return { data: { decisao }, events };
}

export type SaidaDepoisDeDispensar = { gemeas: string[]; rotinaId: string | null; computadorDevolvido: boolean; turnoRetomadaId?: string | null };

/**
 * Spec D, item 6 (definido em 2026-11-12): o "Agora não" do pedido de ajuda do computador é a recusa da pessoa, e o bot
 * a recebe — o turno que pediu ajuda encerrou esperando a devolução, e sem esta entrada o bot ficava parado. A frase é
 * fixa: não repete o motivo (texto do bot) nem pede de novo o mesmo passo.
 */
export const RECUSA_DA_AJUDA = "A pessoa respondeu \"Agora não\" ao seu pedido de ajuda no computador e não entrou. Não peça de novo o mesmo passo agora: siga com o que dá para fazer sem ele, ou diga em uma frase o que ficou faltando.";

/**
 * XUM-43 (pedido do Marlon, 03/12/2026): o Fechar (×) de um pedido que espera a pessoa — o login, o código e a ajuda do
 * navegador do bot, ou a pergunta de pedir_a_pessoa. O turno que pediu encerrou esperando, e sem esta entrada o bot nem
 * sabia que a pessoa desistiu (e às vezes pedia de novo). Frase fixa, como a da ajuda: não repete o pedido (texto do bot)
 * e diz para não abrir outro igual agora.
 */
export const PEDIDO_FECHADO_PELA_PESSOA = "A pessoa fechou o seu pedido sem fazer o que ele pedia: ele não faz mais sentido para ela. Não abra outro pedido igual agora: siga com o que dá para fazer sem ele, ou diga em uma frase o que ficou faltando.";

/**
 * FASE 2 — pela DONA (definido em 2026-09-24): o que dispensar muda fora da própria decisão.
 * 1. As gêmeas abertas do grupo "×N" fecham por regra:gemea_resolvida (fechar-gemeas.ts).
 * 2. Pedido ainda ABERTO de uma execução de rotina: a janela fica 'passou_em_branco', motivo
 *    'pedido_dispensado' — a execução não entregou e ninguém vai responder (uma linha por janela,
 *    ADR-045). Vencido não: o gate vencido já tem a causa verdadeira (ninguem_respondeu_o_gate, do
 *    varredor) e "Limpar vencidos" escreveria uma linha na conversa por item limpo.
 * 3. Pedido de ajuda do computador do bot (computador_pedir_ajuda guarda o id): o bot recupera o
 *    computador — senão toda ação dele responderia "a pessoa está com o computador" para sempre.
 *
 * `semRetomada` (definido em 2026-11-20, ADR-191): quem dispensa é a mensagem nova da pessoa, que já cria o turno dela —
 * o "Agora não" da ajuda (RECUSA_DA_AJUDA) viraria um segundo turno, e o bot fica sabendo pela linha do pedido dispensado.
 */
export async function depoisDeDispensar(deps: DepsSuaVez, input: { decisao: Decisao; semRetomada?: true }): Promise<{ data: SaidaDepoisDeDispensar; events: RuntimeEvent[] }> {
  const d = input.decisao;
  // Com `semRetomada`, quem chama solta a vista (seguir-conversando junta os do navegador num aviso só; dispensarDecisao, abaixo).
  if (!input.semRetomada && d.tipo === "pergunta" && ehPedidoDoNavegador(d.frase)) deps.aposCommit?.({ tipo: "pedidos_dispensados", decisaoIds: [d.id] });
  const gemeas = await fecharGemeas(deps, d);
  const events = [...gemeas.events];
  let rotinaId: string | null = null;
  let deColega = false;
  const antes = d.desfecho?.tipo === "dispensada" ? d.desfecho.antes : null;
  if (d.turnoId && (antes === "pendente" || antes === "reaberta")) {
    const r = await registrarDesfechoRotina(deps, { turnoId: d.turnoId, desfecho: "passou_em_branco", motivo: "pedido_dispensado" });
    if ("execucao" in r.data) {
      rotinaId = r.data.rotina.id;
      events.push(...(r.events ?? []));
    } else {
      // definido em 2026-10-15 (NOD-257, H3): a pergunta dispensada de um pedido de colega — quem pediu é avisado (uma
      // vez; espera outro colega pendente na cadeia). Fora de delegação, avisarFalhaDelegacao não faz nada.
      const aviso = await avisarFalhaDelegacao(deps, { turnoId: d.turnoId, motivo: "a pessoa deixou a pergunta sem resposta" });
      deColega = !("ignorado" in aviso.data && aviso.data.ignorado === "nao_e_tarefa_peer");
      events.push(...(aviso.events ?? []));
    }
  }
  const ajuda = await devolverComputador(deps, d);
  let turnoRetomadaId: string | null = null;
  // Spec D, item 6: só o pedido ainda aberto (o "Limpar vencidos" não acorda o bot) e com o turno que pediu. XUM-43: o
  // Fechar de qualquer pedido que espera a pessoa (navegador, pergunta) também avisa o bot — fora da rotina (a janela já
  // ficou em branco) e do pedido de colega (quem pediu já foi avisado acima).
  const entradaTexto = ajuda.eraAjuda ? RECUSA_DA_AJUDA : d.tipo === "pergunta" && rotinaId === null && !deColega ? PEDIDO_FECHADO_PELA_PESSOA : null;
  if (entradaTexto && !input.semRetomada && d.turnoId && (antes === "pendente" || antes === "reaberta")) {
    const original = await deps.repos.turnos.buscar(d.turnoId);
    // Um trabalho pode ter pedido duas respostas no mesmo turno. Fechar uma não o acorda enquanto a outra continua
    // aberta: a retomada ganharia da pergunta que vence em seguida e deixaria o trabalho `rodando` em vez de `falhou`
    // (observado na CI do PR #460, run 47255120020). Fora de trabalho, cada pedido continua acordando o fio de origem.
    const aindaEsperaOutra = original?.trabalhoId ? (await deps.repos.decisoes.abertasDoTrabalho(original.trabalhoId)).length > 0 : false;
    if (original && !aindaEsperaOutra) {
      const agora = deps.agora();
      const { turno, nova } = await enfileirarRetomada(deps, { original, prazoEm: agora + PRAZO_DECISAO_PADRAO_MS, entradaTexto, reenvios: original.reenvios + 1 });
      turnoRetomadaId = turno?.id ?? null;
      if (turno && nova) events.push(evento(deps.escopo, { kind: "turno_criado", autoria: autoriaPessoa(deps.escopo), agora, conversaId: d.conversaId, turnoId: turno.id, dados: { origem: "retomada", retoma_turno_id: original.id, decisao_id: d.id } }));
    }
  }
  // Revisão do épico (S2, 2026-10-08): dispensada, a decisão não segura mais a task do turno dela.
  events.push(...(await sincronizarDasDecisoes(deps, [d])));
  return { data: { gemeas: gemeas.data.fechadas, rotinaId, computadorDevolvido: ajuda.devolvido, turnoRetomadaId }, events };
}

/**
 * Só a 'pergunta' que o próprio computador guardou em ajuda_decisao_id. Aguardando a pessoa → volta
 * ao bot, com a ação registrada como a "Devolver ao bot" da tela. Takeover em curso (controle
 * 'pessoa') só termina por devolução explícita (ADR-037): aí sai só o vínculo com o pedido.
 */
async function devolverComputador(deps: DepsSuaVez, d: Decisao): Promise<{ eraAjuda: boolean; devolvido: boolean }> {
  if (d.tipo !== "pergunta") return { eraAjuda: false, devolvido: false };
  // NOD-96: no computador da pessoa o pedido de ajuda é da tela do bot (ajudaDoComputador).
  const c = await ajudaDoComputador(deps.repos, d.agenteId);
  if (!c || c.ajudaDecisaoId !== d.id) return { eraAjuda: false, devolvido: false };
  const devolver = c.controle === "aguardando_pessoa";
  await c.configurar(devolver ? { controle: "bot", ajuda: null, ajudaDecisaoId: null, atividadeEm: deps.agora() } : { ajuda: null, ajudaDecisaoId: null });
  if (devolver) await c.registrarDevolver();
  return { eraAjuda: true, devolvido: devolver };
}

export const dispensarDecisaoComoCaso: CasoDeUso<{ decisaoId: string }, { decisao: Decisao }> = dispensarDecisao;

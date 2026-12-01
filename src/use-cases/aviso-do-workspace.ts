import type { PayloadMensagem } from "../contracts/mensagem.ts";
import type { RuntimeEvent } from "../contracts/evento.ts";
import { autoriaAgente, evento } from "./apoio-l7.ts";
import { garantirNod } from "./onboarding.ts";
import type { CasoDeUso } from "./tipos.ts";

type PayloadWorkspace = Extract<PayloadMensagem, { kind: "workspace" }>;

/**
 * ADA-252 (ADR-201 §5): o Nod da pessoa avisa no chat dela o que aconteceu num workspace (o convite com Entrar / Recusar,
 * quem entrou, o papel novo, a posse, quem saiu, a exclusão). Roda na transação escopada de QUEM RECEBE: garante o Nod
 * (como o `GET /onboarding`) e grava a linha na conversa dele, com o evento para a tela atualizar na hora.
 */
export const avisarNoChatDoNod: CasoDeUso<{ texto: string; payload: PayloadWorkspace }, { mensagemId: string | null }> = async (deps, input) => {
  const r = await garantirNod(deps, {});
  const nod = r.data.nod;
  const autoria = autoriaAgente(nod.id, deps.escopo.pessoaId);
  // ADR-026: o texto leva o nome do workspace e de quem convidou, escritos por OUTRA pessoa (qualquer conta cria um
  // workspace e convida o e-mail de qualquer um). A marca é do conteúdo: o aviso entra não confiável no histórico do Nod.
  const m = await deps.repos.mensagens.criar({ conversaId: nod.conversaId, autoria, kind: "sistema", texto: input.texto, payload: input.payload, confianca: "nao_confiavel" });
  const events: RuntimeEvent[] = [...(r.events ?? [])];
  if (m) events.push(evento(deps, "mensagem_criada", autoria, { mensagem_id: m.id, kind: "sistema" }, { conversaId: nod.conversaId }));
  return { data: { mensagemId: m?.id ?? null }, events };
};

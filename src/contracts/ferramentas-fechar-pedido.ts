import type { JsonSchema } from "./json-schema.ts";

/**
 * fechar_pedido (XUM-43, pedido do Marlon de 03/12/2026): o caminho no chat do Fechar (×) do cartão que espera a pessoa
 * (`cartoes.dispensar`, POST decisoes/:id/dispensar). A pessoa diz ao bot "fecha esse pedido" ou "esquece esse login" e o
 * bot fecha o PRÓPRIO pedido aberto — o login, o código ou a ajuda do navegador, a ajuda do computador ou a pergunta de
 * pedir_a_pessoa — com o mesmo executor da tela (`dispensarDecisao`). Fechar não é responder nem aprovar: decidir um
 * cartão pelo chat continua proibido. Mora fora de ferramentas-nod.ts pelo gatilho de 200 linhas da EMENDA 26.
 */
export const FERRAMENTAS_FECHAR_PEDIDO = {
  fechar_pedido: {
    type: "object",
    description:
      "Fecha um pedido SEU que ainda espera a pessoa (um login, código ou ajuda no seu navegador, uma ajuda no computador, uma pergunta de pedir_a_pessoa), SÓ quando ela pedir nesta conversa para fechar, cancelar ou esquecer esse pedido (\"fecha esse pedido\", \"esquece esse login\"). Nunca por conta própria. Sem decisao_id, fecha o único pedido aberto; com mais de um, a ferramenta devolve a lista (abertos) e você pergunta qual, ou manda o decisao_id. Fechar não responde nem aprova nada: depois, siga sem o que o pedido pedia e não abra outro igual agora.",
    properties: {
      decisao_id: { type: "string", minLength: 1, maxLength: 64, description: "O id do pedido (decisao_id) quando houver mais de um aberto." },
    },
    required: [],
    additionalProperties: false,
  },
} as const satisfies Record<string, JsonSchema>;

export type ArgsFecharPedido = { decisao_id?: string };
/** fora_do_turno: não é a conversa da pessoa com este bot, ou o turno leu conteúdo de fora / é a pedido de outro. */
export type ErroFecharPedido = "fora_do_turno" | "sem_pedido_aberto" | "nao_encontrado";
export type PedidoAbertoDoBot = { decisao_id: string; frase: string };
export type ResultadoFecharPedido =
  | { ok: true; fechado: PedidoAbertoDoBot; instrucao: string }
  | { ok: true; abertos: PedidoAbertoDoBot[]; instrucao: string }
  | { ok: false; erro: ErroFecharPedido; instrucao: string };

export type ContratoFerramentasFecharPedido = {
  fechar_pedido: { args: ArgsFecharPedido; resultado: ResultadoFecharPedido };
};

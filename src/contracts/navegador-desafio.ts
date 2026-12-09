/**
 * XUM-60: o motivo tipado que entregou o navegador do bot à pessoa (o `desafio` do pedido de ajuda). O fluxo sai do tipo,
 * nunca da frase livre: só `dois_fatores` aceita o código do campo privado; `dialogo` também marca a janela do site aberta
 * na leitura. `outro` cobre o pedido humano que não é nenhum dos quatro (um QR code, trocar a senha).
 */
export const TIPOS_DESAFIO_NAVEGADOR = ["captcha", "dois_fatores", "dialogo", "permissao", "outro"] as const;
export type TipoDesafioNavegador = (typeof TIPOS_DESAFIO_NAVEGADOR)[number];
export type DesafioNavegador = { tipo: TipoDesafioNavegador };

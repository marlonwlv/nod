/**
 * XUM-60: o motivo tipado que entregou o navegador do bot à pessoa (o `desafio` do pedido de ajuda). O fluxo sai do tipo,
 * nunca da frase livre: só `dois_fatores` aceita o código do campo privado; `dialogo` também marca a janela do site aberta
 * na leitura. `outro` cobre o pedido humano que não é nenhum dos quatro (um QR code, trocar a senha).
 *
 * XUM-74: o desafio detectado leva também o detalhe (qual CAPTCHA, qual janela, qual permissão), de onde veio (o motor,
 * a página ou o bot que declarou) e o caminho de recuperação explícito que o bot segue. Os campos novos são opcionais na
 * vista: a web de antes segue lendo só o `tipo`.
 */
export const TIPOS_DESAFIO_NAVEGADOR = ["captcha", "dois_fatores", "dialogo", "permissao", "outro"] as const;
export type TipoDesafioNavegador = (typeof TIPOS_DESAFIO_NAVEGADOR)[number];

/** XUM-74: o detalhe de cada tipo. Fora da lista vira `outro` (a página não escolhe o texto que o bot lê). */
export const DETALHES_DESAFIO_NAVEGADOR = {
  captcha: ["recaptcha", "hcaptcha", "turnstile", "texto", "outro"],
  dois_fatores: ["campo_codigo", "outro"],
  dialogo: ["alerta", "confirmacao", "pergunta", "sair_da_pagina", "autenticacao_http", "outro"],
  permissao: ["localizacao", "notificacoes", "camera", "microfone", "tela", "area_transferencia", "midi", "outro"],
  outro: ["outro"],
} as const satisfies Record<TipoDesafioNavegador, readonly string[]>;
export type DetalheDesafioNavegador<T extends TipoDesafioNavegador = TipoDesafioNavegador> = (typeof DETALHES_DESAFIO_NAVEGADOR)[T][number];

/** De onde veio: o motor viu (a janela do site), a página mostra (CAPTCHA, campo de código, permissão pedida) ou o bot declarou. */
export const ORIGENS_DESAFIO_NAVEGADOR = ["motor", "pagina", "declarado"] as const;
export type OrigemDesafioNavegador = (typeof ORIGENS_DESAFIO_NAVEGADOR)[number];

/**
 * XUM-74: o caminho de saída de cada desafio, explícito para o bot (nunca deduzido da frase):
 * - `pessoa_resolve`: o nod já entregou o navegador à pessoa (CAPTCHA); o bot encerra o turno e espera;
 * - `codigo_privado`: pedir o código com `navegador_pedir_ajuda` tipo dois_fatores (a pessoa digita num campo privado);
 * - `responder_dialogo`: responder a janela do site com `navegador_dialogo`;
 * - `pessoa_decide_permissao`: o Chrome do bot não concede permissão sozinho; se a tarefa precisa, pedir à pessoa;
 * - `pedir_ajuda`: o resto, com `navegador_pedir_ajuda` e o tipo.
 */
export const CAMINHOS_RECUPERACAO_DESAFIO = ["pessoa_resolve", "codigo_privado", "responder_dialogo", "pessoa_decide_permissao", "pedir_ajuda"] as const;
export type CaminhoRecuperacaoDesafio = (typeof CAMINHOS_RECUPERACAO_DESAFIO)[number];
export type RecuperacaoDesafioNavegador = {
  caminho: CaminhoRecuperacaoDesafio;
  /** A ferramenta que o bot chama para sair (null = nenhuma: encerrar o turno e esperar a pessoa). */
  ferramenta: "navegador_pedir_ajuda" | "navegador_dialogo" | null;
  /** Os argumentos tipados da saída, quando há (ex.: `{ tipo: "dois_fatores" }`). */
  argumentos: Record<string, string | boolean> | null;
  instrucao: string;
};

export type DesafioNavegador = { tipo: TipoDesafioNavegador; detalhe?: DetalheDesafioNavegador; origem?: OrigemDesafioNavegador };
/** O desafio que o bot lê na saída da ferramenta: tipo, detalhe, origem e a saída. */
export type DesafioDetectadoNavegador = { tipo: TipoDesafioNavegador; detalhe: DetalheDesafioNavegador; origem: OrigemDesafioNavegador; recuperacao: RecuperacaoDesafioNavegador };

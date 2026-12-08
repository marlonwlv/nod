/**
 * QA r457: o texto que só tem caracteres invisíveis (U+200B, U+2060, U+FEFF, outros de formatação \p{Cf}, controle e os
 * "brancos" de Hangul/Braille) não é texto. O `.trim()` sozinho deixava passar: o aviso saía como balão em branco e
 * gastava o aviso do turno; o pedido a colega abria um turno nele sem pedido nenhum.
 */
const INVISIVEL = /[\p{Cc}\p{Cf}\p{Z}\sᅟᅠ⠀ㅤﾠ]|͏|឴|឵|[᠋-᠏]|[︀-️]|[\u{E0100}-\u{E01EF}]/gu;

/** true quando não sobra nada visível (vazio, só espaço ou só invisível). */
export function semTextoVisivel(texto: string): boolean {
  return texto.replace(INVISIVEL, "") === "";
}

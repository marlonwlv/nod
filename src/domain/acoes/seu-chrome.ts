import type { DefinicaoAcao } from "../../contracts/acoes.ts";

/**
 * O Chrome da pessoa (ADR-208; NOD-391, ADR-135). As rotas são da dona (src/adapters/http/rotas/seu-chrome.ts).
 *
 * definido em 2026-12-14: conectar um Chrome pede um toque na extensão, dentro do próprio Chrome, e não nasce de um
 * pedido na conversa; ligar, desligar e desconectar mudam o que os bots alcançam com as contas da pessoa e ficam na
 * tela (Configurações › Seu Chrome) e no menu da extensão até a onda das máquinas ganhar o caminho no chat.
 */
const falta = { estado: "falta", onda: "NOD-396" } as const;

export const ACOES_SEU_CHROME = [
  {
    id: "seu_chrome.conectar",
    titulo: "Pedir o código para conectar o Chrome da pessoa pela extensão do nod",
    schema: { type: "object", properties: {}, required: [], additionalProperties: false },
    risco: "muda",
    cartaoNoChat: false,
    chat: falta,
  },
  {
    id: "seu_chrome.usar",
    titulo: "Ligar ou desligar o uso de um Chrome conectado pelos bots",
    schema: { type: "object", properties: { id: { type: "string", maxLength: 36 }, usar: { type: "boolean" } }, required: ["id", "usar"], additionalProperties: false },
    risco: "muda",
    cartaoNoChat: false,
    chat: falta,
  },
  {
    id: "seu_chrome.desconectar",
    titulo: "Desconectar um Chrome da pessoa",
    schema: { type: "object", properties: { id: { type: "string", maxLength: 36 } }, required: ["id"], additionalProperties: false },
    risco: "muda",
    cartaoNoChat: false,
    chat: falta,
  },
] as const satisfies readonly DefinicaoAcao[];

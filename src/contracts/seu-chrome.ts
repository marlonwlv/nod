/**
 * O Chrome da pessoa (ADR-208): o que a web, o servidor e a extensão do nod trocam. Só tipos e `as const`.
 *
 * A extensão (`extensao-chrome/`) controla abas do Chrome da própria pessoa pelo `chrome.debugger`, num grupo de abas do
 * nod. Ela fala com o servidor por HTTPS, com a chave que ganhou no pareamento, e PUXA os comandos (ADR-021): os mesmos
 * `ComandoNavegadorMaquina` do tipo `motor` que o app do Mac recebe, respondidos com o mesmo `ResultadoComandoNavegador`.
 */
import type { PlataformaMaquina } from "./maquina.ts";

/** O id da extensão do nod (fixado pela `key` do manifesto; o mesmo na Chrome Web Store e na pasta carregada à mão). */
export const ID_DA_EXTENSAO_NOD = "hlmkcbnegkfaeffpldmlkdnpogdegcae";
/** A página da extensão na Chrome Web Store. */
export const LOJA_DA_EXTENSAO_NOD = `https://chromewebstore.google.com/detail/${ID_DA_EXTENSAO_NOD}`;

/** definido em 2026-12-14: o código de pareamento vale dois minutos e uma vez só. */
export const PAREAMENTO_SEU_CHROME_MS = 2 * 60_000;
/** definido em 2026-12-14: até cinco Chromes conectados por pessoa (perfis e computadores); o sexto pede para tirar um. */
export const SEU_CHROME_MAX = 5;

/** O que a extensão anuncia a cada puxada: ela conhece a operação `snapshot` (árvore e imagem na mesma ida). */
export const RECURSOS_SEU_CHROME = ["snapshot"] as const;
/** O recurso que o SERVIDOR põe na presença quando a pessoa deixou os bots usarem aquele Chrome. */
export const RECURSO_USAR_SEU_CHROME = "usar";

/** Um Chrome conectado, na tela (Configurações › Seu Chrome). */
export type SeuChromeDto = {
  id: string;
  /** "Chrome no Mac", ou o nome do perfil que a extensão mandou. */
  nome: string;
  plataforma: PlataformaMaquina;
  versao: string;
  /** "Os bots usam este Chrome". */
  usar: boolean;
  /** A extensão está puxando agora (o Chrome está aberto e a extensão, ligada). */
  ligado: boolean;
  criadoEm: number;
  vistoEm: number | null;
};

/** GET /seu-chrome. */
export type RespostaSeuChrome = { chromes: readonly SeuChromeDto[]; extensaoId: string; loja: string };

/** POST /seu-chrome/pareamento: o código que a pessoa confirma na extensão. */
export type PareamentoSeuChrome = { codigo: string; expiraEm: number };

/** POST /api/extensao/parear (sem sessão: o código é a prova). */
export type PedidoParearSeuChrome = { codigo: string; nome: string; plataforma: PlataformaMaquina; versao: string };
/** `chave` aparece só aqui, uma vez; o servidor guarda o hash. */
export type RespostaParearSeuChrome = { id: string; chave: string; pessoa: string };

/** POST /api/extensao/puxar: o long-poll da extensão. `usar` volta para o popup dizer "os bots estão desligados aqui". */
export type RespostaPuxarSeuChrome = { comandos: readonly import("./navegador-maquina.ts").ComandoNavegadorMaquina[]; usar: boolean };

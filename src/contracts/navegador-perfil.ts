import type { VistaNavegador } from "./navegador-do-bot.ts";

/**
 * XUM-66 (ADR-190): o perfil do Chrome do bot, sempre explícito. `persistente` (o padrão): o perfil do bot no lugar onde
 * o navegador roda, cifrado, com os logins guardados. `anonima` (a "aba anônima", como a pessoa a conhece): um perfil
 * vazio e temporário, numa sessão à parte; nada fica salvo quando o Chrome fecha. No motor ela se chama `incognito`.
 * Um nunca vira o outro sozinho: a troca é pedida pelo bot e fecha o Chrome do outro modo.
 */
export type PerfilNavegador = NonNullable<VistaNavegador["perfil"]>;
export const PERFIS_NAVEGADOR = ["persistente", "anonima"] as const satisfies readonly PerfilNavegador[];

/**
 * NOD-511 (ADR-094, emenda de 2026-12-02): o GET /api/sessao da ABERTURA do app manda este cabeçalho, e só ele renova o
 * prazo do cookie. As outras leituras de /api/sessao (a sonda da rede, a conferência quando o canal cai) podem estar em
 * voo enquanto um login troca o cookie, e uma resposta atrasada com Set-Cookie devolveria o cookie anterior ao aparelho.
 */
export const CABECALHO_ABERTURA = "x-nod-abertura" as const;

import type { PlataformaMaquina } from "../contracts/maquina.ts";
import type { Conn, Escopo } from "../shared/types.ts";
import { data, ms, msOuNull } from "./conversao.ts";

/**
 * Os Chromes que a pessoa conectou pela extensão do nod (0206, ADR-208). Guarda só o hash da chave; nenhum método
 * devolve o hash para fora, exceto `buscarVivoPorHash`, que existe para a comparação em tempo constante. Só a dona lê
 * e grava (owner_id no filtro, além do RLS; a tabela é `privado`).
 */
export type SeuChromeGuardado = { id: string; nome: string; plataforma: PlataformaMaquina; versao: string; usar: boolean; criadoEm: number; vistoEm: number | null };

type Linha = { id: string; nome: string; plataforma: PlataformaMaquina; versao: string; usar: boolean; criado_em: Date; visto_em: Date | null };
const chrome = (l: Linha): SeuChromeGuardado => ({ id: l.id, nome: l.nome, plataforma: l.plataforma, versao: l.versao, usar: l.usar, criadoEm: ms(l.criado_em), vistoEm: msOuNull(l.visto_em) });

export function seuChromeRepo(conn: Conn, escopo: Escopo) {
  return {
    /** Os Chromes conectados (os desconectados não voltam), o mais novo primeiro. */
    async vivos(): Promise<SeuChromeGuardado[]> {
      const linhas = await conn<Linha[]>`
        select id, nome, plataforma, versao, usar, criado_em, visto_em from seu_chrome_extensoes
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and revogado_em is null
        order by criado_em desc`;
      return linhas.map(chrome);
    },

    async criar(e: { nome: string; plataforma: PlataformaMaquina; versao: string; hash: Buffer }, agora: number): Promise<SeuChromeGuardado | null> {
      const [l] = await conn<Linha[]>`
        insert into seu_chrome_extensoes (tenant_id, owner_id, nome, plataforma, versao, hash, criado_em, visto_em)
        values (${escopo.tenantId}, ${escopo.pessoaId}, ${e.nome.trim().slice(0, 80)}, ${e.plataforma}, ${e.versao.slice(0, 20)}, ${e.hash}, ${data(agora)}, ${data(agora)})
        returning id, nome, plataforma, versao, usar, criado_em, visto_em`;
      return l ? chrome(l) : null;
    },

    /** A linha viva da chave, com o hash guardado para o `timingSafeEqual` de quem autoriza. */
    async buscarVivoPorHash(hash: Buffer): Promise<(SeuChromeGuardado & { hash: Buffer }) | null> {
      const [l] = await conn<(Linha & { hash: Buffer })[]>`
        select id, nome, plataforma, versao, usar, criado_em, visto_em, hash from seu_chrome_extensoes
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and hash = ${hash} and revogado_em is null`;
      return l ? { ...chrome(l), hash: l.hash } : null;
    },

    /** A extensão apareceu: a hora e a versão dela (ela se atualiza sozinha pela loja). */
    async marcarVisto(id: string, versao: string, agora: number): Promise<void> {
      await conn`update seu_chrome_extensoes set visto_em = ${data(agora)}, versao = ${versao.slice(0, 20)}
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and id = ${id} and revogado_em is null`;
    },

    /** "Os bots usam este Chrome". null = não é um Chrome conectado da pessoa. */
    async definirUsar(id: string, usar: boolean): Promise<SeuChromeGuardado | null> {
      const [l] = await conn<Linha[]>`update seu_chrome_extensoes set usar = ${usar}
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and id = ${id} and revogado_em is null
        returning id, nome, plataforma, versao, usar, criado_em, visto_em`;
      return l ? chrome(l) : null;
    },

    /** "Desconectar": a chave para de valer. false = já não estava conectado. */
    async desconectar(id: string, agora: number): Promise<boolean> {
      const r = await conn`update seu_chrome_extensoes set revogado_em = ${data(agora)}
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and id = ${id} and revogado_em is null
        returning 1`;
      return r.length > 0;
    },
  };
}

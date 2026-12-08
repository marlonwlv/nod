import { nomeParaOsOutros, type Papel, type PapelDeConvite } from "../domain/workspace-time.ts";
import type { Conn, Escopo } from "../shared/types.ts";

/**
 * Workspace do time (ADA-252, ADR-201). As tabelas da 0191 são globais como as da conta (sem RLS, exceção em
 * gate-rls.ts): toda consulta repete o tenant no WHERE. A escrita em tenants, pessoas, membros e na remoção de
 * conta_pessoas passa só pelas funções do dono (nod_*), que conferem o papel de quem pede e devolvem um código.
 * Recebe o pool ou uma transação sem escopo.
 */

const ms = (d: Date) => d.getTime();
const msOuNull = (d: Date | null) => (d ? d.getTime() : null);

export type WorkspaceDaConta = { tenantId: string; pessoaId: string; nome: string; pessoal: boolean; papel: Papel; ultimoUsoEm: number | null };
export type Membro = { pessoaId: string; nome: string; iniciais: string; email: string | null; papel: Papel; entrouEm: number };
export type Convite = {
  id: string;
  tenantId: string;
  tipo: "email" | "link";
  email: string | null;
  papel: PapelDeConvite;
  criadoPor: string;
  criadoEm: number;
  expiraEm: number;
  limite: number | null;
  usos: number;
  estado: "aberto" | "aceito" | "recusado" | "cancelado";
  lembreteEm: number | null;
  reenviadoEm: number | null;
  pedidoEm: number | null;
};
export type Evento = { em: number; tipo: string; atorId: string | null; alvoId: string | null; alvoEmail: string | null; papel: Papel | null };
export type DadosDoWorkspace = { tenantId: string; nome: string; endereco: string | null; pessoal: boolean; excluido: boolean };

type LinhaConvite = {
  id: string; tenant_id: string; tipo: "email" | "link"; email: string | null; papel: PapelDeConvite; criado_por: string; criado_em: Date;
  expira_em: Date; limite: number | null; usos: number; estado: Convite["estado"]; lembrete_em: Date | null; reenviado_em: Date | null; pedido_em: Date | null;
};
const paraConvite = (l: LinhaConvite): Convite => ({
  id: l.id, tenantId: l.tenant_id, tipo: l.tipo, email: l.email, papel: l.papel, criadoPor: l.criado_por, criadoEm: ms(l.criado_em),
  expiraEm: ms(l.expira_em), limite: l.limite, usos: l.usos, estado: l.estado, lembreteEm: msOuNull(l.lembrete_em),
  reenviadoEm: msOuNull(l.reenviado_em), pedidoEm: msOuNull(l.pedido_em),
});

// ------------------------------------------------------------------------------------------- leitura

/** Os workspaces da conta (não excluídos), do usado por último para o mais antigo. */
export async function workspacesDaConta(conn: Conn, contaId: string): Promise<WorkspaceDaConta[]> {
  const linhas = await conn<{ tenant_id: string; pessoa_id: string; nome: string; pessoal: boolean; papel: Papel | null; ultimo_uso_em: Date | null }[]>`
    select cp.tenant_id, cp.pessoa_id, t.nome, t.pessoal, m.papel, cp.ultimo_uso_em
      from conta_pessoas cp
      join tenants t on t.id = cp.tenant_id and t.excluido_em is null
      left join membros m on m.tenant_id = cp.tenant_id and m.pessoa_id = cp.pessoa_id
     where cp.conta_id = ${contaId}
     order by t.pessoal desc, lower(t.nome), cp.tenant_id`;
  return linhas.map((l) => ({ tenantId: l.tenant_id, pessoaId: l.pessoa_id, nome: l.nome, pessoal: l.pessoal, papel: l.papel ?? "membro", ultimoUsoEm: msOuNull(l.ultimo_uso_em) }));
}

export async function dadosDoWorkspace(conn: Conn, tenantId: string): Promise<DadosDoWorkspace | null> {
  const [l] = await conn<{ id: string; nome: string; endereco: string | null; pessoal: boolean; excluido: boolean }[]>`
    select id, nome, endereco, pessoal, (excluido_em is not null) as excluido from tenants where id = ${tenantId}`;
  return l ? { tenantId: l.id, nome: l.nome, endereco: l.endereco, pessoal: l.pessoal, excluido: l.excluido } : null;
}

export async function papelNoWorkspace(conn: Conn, escopo: Escopo): Promise<Papel | null> {
  const [l] = await conn<{ p: Papel | null }[]>`select nod_papel_no_workspace(${escopo.tenantId}, ${escopo.pessoaId}) as p`;
  return l?.p ?? null;
}

export async function enderecoLivre(conn: Conn, endereco: string): Promise<boolean> {
  const [l] = await conn<{ n: number }[]>`select count(*)::int as n from tenants where endereco = ${endereco}`;
  return (l?.n ?? 0) === 0;
}

/** Quem está no workspace, com o e-mail da conta (ou o do login de antes, para quem ainda não tem conta). */
export async function membrosDoWorkspace(conn: Conn, tenantId: string): Promise<Membro[]> {
  const linhas = await conn<{ pessoa_id: string; nome: string; iniciais: string; email: string | null; papel: Papel; entrou_em: Date }[]>`
    select m.pessoa_id, p.nome, p.iniciais, coalesce(c.email, p.email) as email, m.papel, m.entrou_em
      from membros m
      join pessoas p on p.tenant_id = m.tenant_id and p.id = m.pessoa_id
      left join conta_pessoas cp on cp.tenant_id = m.tenant_id and cp.pessoa_id = m.pessoa_id
      left join contas c on c.id = cp.conta_id
     where m.tenant_id = ${tenantId}
     order by case m.papel when 'dono' then 0 when 'admin' then 1 else 2 end, lower(p.nome)`;
  return linhas.map((l) => ({ pessoaId: l.pessoa_id, nome: l.nome, iniciais: l.iniciais, email: l.email, papel: l.papel, entrouEm: ms(l.entrou_em) }));
}

/** A conta ligada à pessoa do tenant (null = sem conta: pessoa do login de antes ou removida). */
export async function contaDoMembro(conn: Conn, escopo: Escopo): Promise<{ id: string; email: string } | null> {
  const [l] = await conn<{ id: string; email: string }[]>`
    select c.id, c.email from conta_pessoas cp join contas c on c.id = cp.conta_id
     where cp.tenant_id = ${escopo.tenantId} and cp.pessoa_id = ${escopo.pessoaId}`;
  return l ?? null;
}

/** A pessoa da conta num tenant (null = a conta não está nele). */
export async function pessoaDaContaNoTenant(conn: Conn, contaId: string, tenantId: string): Promise<string | null> {
  const [l] = await conn<{ pessoa_id: string }[]>`
    select cp.pessoa_id from conta_pessoas cp join tenants t on t.id = cp.tenant_id and t.excluido_em is null
     where cp.conta_id = ${contaId} and cp.tenant_id = ${tenantId}`;
  return l?.pessoa_id ?? null;
}

export async function marcarUso(conn: Conn, escopo: Escopo): Promise<void> {
  await conn`update conta_pessoas set ultimo_uso_em = clock_timestamp() where tenant_id = ${escopo.tenantId} and pessoa_id = ${escopo.pessoaId}`;
}

/** O nome guardado da pessoa e, em `exibicao`, como ela aparece para as outras (sem o "Você" provisório: o e-mail). */
export async function nomeDaPessoa(conn: Conn, escopo: Escopo): Promise<{ nome: string; iniciais: string; exibicao: string } | null> {
  const [l] = await conn<{ nome: string; iniciais: string; email: string | null }[]>`
    select p.nome, p.iniciais, coalesce(c.email, p.email) as email
      from pessoas p
      left join conta_pessoas cp on cp.tenant_id = p.tenant_id and cp.pessoa_id = p.id
      left join contas c on c.id = cp.conta_id
     where p.tenant_id = ${escopo.tenantId} and p.id = ${escopo.pessoaId}
     limit 1`;
  return l ? { nome: l.nome, iniciais: l.iniciais, exibicao: nomeParaOsOutros(l.nome, l.email) } : null;
}

// ------------------------------------------------------------------------------------------- convites

export async function convitesDoWorkspace(conn: Conn, tenantId: string): Promise<Convite[]> {
  const linhas = await conn<LinhaConvite[]>`
    select id, tenant_id, tipo, email, papel, criado_por, criado_em, expira_em, limite, usos, estado, lembrete_em, reenviado_em, pedido_em
      from convites where tenant_id = ${tenantId} and estado = 'aberto' order by criado_em desc limit 500`;
  return linhas.map(paraConvite);
}

export async function convitePorId(conn: Conn, id: string, travar = false): Promise<Convite | null> {
  const [l] = travar
    ? await conn<LinhaConvite[]>`select id, tenant_id, tipo, email, papel, criado_por, criado_em, expira_em, limite, usos, estado, lembrete_em, reenviado_em, pedido_em from convites where id = ${id} for update`
    : await conn<LinhaConvite[]>`select id, tenant_id, tipo, email, papel, criado_por, criado_em, expira_em, limite, usos, estado, lembrete_em, reenviado_em, pedido_em from convites where id = ${id}`;
  return l ? paraConvite(l) : null;
}

export async function convitePorHash(conn: Conn, hash: Buffer): Promise<Convite | null> {
  const [l] = await conn<LinhaConvite[]>`select id, tenant_id, tipo, email, papel, criado_por, criado_em, expira_em, limite, usos, estado, lembrete_em, reenviado_em, pedido_em from convites where token_hash = ${hash}`;
  return l ? paraConvite(l) : null;
}

/** Os convites abertos e válidos para este e-mail, em workspaces de que a conta ainda não é membro. */
export async function convitesParaOEmail(conn: Conn, email: string, contaId: string | null): Promise<(Convite & { workspace: string; quem: string })[]> {
  const linhas = await conn<(LinhaConvite & { workspace: string; quem: string; quem_email: string | null })[]>`
    select c.id, c.tenant_id, c.tipo, c.email, c.papel, c.criado_por, c.criado_em, c.expira_em, c.limite, c.usos, c.estado,
           c.lembrete_em, c.reenviado_em, c.pedido_em, t.nome as workspace, p.nome as quem, coalesce(qc.email, p.email) as quem_email
      from convites c
      join tenants t on t.id = c.tenant_id and t.excluido_em is null
      join pessoas p on p.tenant_id = c.tenant_id and p.id = c.criado_por
      left join conta_pessoas qcp on qcp.tenant_id = c.tenant_id and qcp.pessoa_id = c.criado_por
      left join contas qc on qc.id = qcp.conta_id
     where c.email = ${email} and c.estado = 'aberto' and c.expira_em > clock_timestamp()
       and (${contaId}::uuid is null or not exists (select 1 from conta_pessoas cp where cp.conta_id = ${contaId}::uuid and cp.tenant_id = c.tenant_id))
     order by c.criado_em desc limit 20`;
  return linhas.map((l) => ({ ...paraConvite(l), workspace: l.workspace, quem: nomeParaOsOutros(l.quem, l.quem_email) }));
}

/** Convite novo por e-mail; null = já há um aberto para esse e-mail no workspace (quem chama reenvia o de lá). */
export async function criarConviteEmail(conn: Conn, c: { id: string; tenantId: string; email: string; papel: PapelDeConvite; hash: Buffer; criadoPor: string; expiraEm: number }): Promise<boolean> {
  const r = await conn`insert into convites (id, tenant_id, tipo, email, papel, token_hash, criado_por, expira_em)
    values (${c.id}, ${c.tenantId}, 'email', ${c.email}, ${c.papel}, ${c.hash}, ${c.criadoPor}, ${new Date(c.expiraEm)})
    on conflict do nothing returning 1`;
  return r.length > 0;
}

export async function conviteAbertoDoEmail(conn: Conn, tenantId: string, email: string): Promise<Convite | null> {
  const [l] = await conn<LinhaConvite[]>`select id, tenant_id, tipo, email, papel, criado_por, criado_em, expira_em, limite, usos, estado, lembrete_em, reenviado_em, pedido_em
    from convites where tenant_id = ${tenantId} and tipo = 'email' and email = ${email} and estado = 'aberto' for update`;
  return l ? paraConvite(l) : null;
}

/** O link aberto do workspace (um só). */
export async function linkAberto(conn: Conn, tenantId: string): Promise<Convite | null> {
  const [l] = await conn<LinhaConvite[]>`select id, tenant_id, tipo, email, papel, criado_por, criado_em, expira_em, limite, usos, estado, lembrete_em, reenviado_em, pedido_em
    from convites where tenant_id = ${tenantId} and tipo = 'link' and estado = 'aberto'`;
  return l ? paraConvite(l) : null;
}

export async function criarLink(conn: Conn, c: { id: string; tenantId: string; papel: PapelDeConvite; hash: Buffer; criadoPor: string; expiraEm: number; limite: number }): Promise<boolean> {
  const r = await conn`insert into convites (id, tenant_id, tipo, papel, token_hash, criado_por, expira_em, limite)
    values (${c.id}, ${c.tenantId}, 'link', ${c.papel}, ${c.hash}, ${c.criadoPor}, ${new Date(c.expiraEm)}, ${c.limite})
    on conflict do nothing returning 1`;
  return r.length > 0;
}

/** Reenviar: validade nova, token novo (o link antigo deixa de valer), lembrete zerado, pedido atendido. */
export async function renovarConvite(conn: Conn, id: string, hash: Buffer, expiraEm: number): Promise<boolean> {
  const r = await conn`update convites set token_hash = ${hash}, expira_em = ${new Date(expiraEm)}, reenviado_em = clock_timestamp(), lembrete_em = null, pedido_em = null
    where id = ${id} and estado = 'aberto'`;
  return r.count > 0;
}

/**
 * QA-380 (r452): o convite foi reenviado há menos de `segundos` (o relógio do banco, o mesmo que grava `reenviado_em`). O
 * reenvio repetido (o bot que chama de novo depois de um timeout, o clique duplo na tela) não troca o link nem manda outro
 * e-mail: cada reenvio gerava token novo e matava o link do e-mail anterior.
 */
export async function reenviadoHaPouco(conn: Conn, id: string, segundos: number): Promise<boolean> {
  const [l] = await conn<{ recente: boolean }[]>`select coalesce(reenviado_em > clock_timestamp() - make_interval(secs => ${segundos}), false) as recente from convites where id = ${id}`;
  return l?.recente === true;
}

export async function resolverConvite(conn: Conn, id: string, estado: "recusado" | "cancelado"): Promise<boolean> {
  const r = await conn`update convites set estado = ${estado}, resolvido_em = clock_timestamp() where id = ${id} and estado = 'aberto'`;
  return r.count > 0;
}

/** Desfazer o cancelamento (Paper 250 J3-4): volta a aberto se ainda não há outro aberto para o mesmo e-mail. */
export async function reabrirConvite(conn: Conn, id: string): Promise<boolean> {
  const r = await conn`update convites c set estado = 'aberto', resolvido_em = null
    where c.id = ${id} and c.estado = 'cancelado' and c.expira_em > clock_timestamp()
      and not exists (select 1 from convites o where o.tenant_id = c.tenant_id and o.estado = 'aberto' and o.id <> c.id
                        and ((c.tipo = 'email' and o.tipo = 'email' and o.email = c.email) or (c.tipo = 'link' and o.tipo = 'link')))`;
  return r.count > 0;
}

export async function marcarPedido(conn: Conn, id: string): Promise<boolean> {
  const r = await conn`update convites set pedido_em = clock_timestamp() where id = ${id} and estado = 'aberto' and pedido_em is null`;
  return r.count > 0;
}

/** Os convites por e-mail que passaram de 3 dias sem lembrete e ainda valem (laço de fundo). Trava cada um. */
export async function convitesParaLembrar(conn: Conn, antesDe: number, max: number): Promise<(Convite & { workspace: string; quem: string })[]> {
  const linhas = await conn<(LinhaConvite & { workspace: string; quem: string; quem_email: string | null })[]>`
    select c.id, c.tenant_id, c.tipo, c.email, c.papel, c.criado_por, c.criado_em, c.expira_em, c.limite, c.usos, c.estado,
           c.lembrete_em, c.reenviado_em, c.pedido_em, t.nome as workspace, p.nome as quem, coalesce(qc.email, p.email) as quem_email
      from convites c
      join tenants t on t.id = c.tenant_id and t.excluido_em is null
      join pessoas p on p.tenant_id = c.tenant_id and p.id = c.criado_por
      left join conta_pessoas qcp on qcp.tenant_id = c.tenant_id and qcp.pessoa_id = c.criado_por
      left join contas qc on qc.id = qcp.conta_id
     where c.tipo = 'email' and c.estado = 'aberto' and c.lembrete_em is null
       and coalesce(c.reenviado_em, c.criado_em) < ${new Date(antesDe)} and c.expira_em > clock_timestamp()
     order by c.criado_em limit ${max} for update of c skip locked`;
  return linhas.map((l) => ({ ...paraConvite(l), workspace: l.workspace, quem: nomeParaOsOutros(l.quem, l.quem_email) }));
}

export async function marcarLembrete(conn: Conn, id: string): Promise<void> {
  await conn`update convites set lembrete_em = clock_timestamp() where id = ${id}`;
}

/** Pedidos de convite novo esperando o dono ou um admin (os vencidos com pedido). */
export async function pedidosAbertos(conn: Conn, tenantId: string): Promise<number> {
  const [l] = await conn<{ n: number }[]>`select count(*)::int as n from convites where tenant_id = ${tenantId} and estado = 'aberto' and pedido_em is not null`;
  return l?.n ?? 0;
}

// ------------------------------------------------------------------------------------------- funções do dono

type Codigo = string;
const um = <T>(linhas: readonly T[]): T => {
  const l = linhas[0];
  if (!l) throw new Error("função do dono sem linha");
  return l;
};

export async function criarWorkspace(conn: Conn, c: { contaId: string; nome: string; endereco: string | null; pessoaNome: string; pessoaIniciais: string; pessoal: boolean }): Promise<{ status: Codigo; escopo: Escopo | null }> {
  const l = um(await conn<{ o_status: string; o_tenant_id: string | null; o_pessoa_id: string | null }[]>`
    select * from nod_criar_workspace(${c.contaId}, ${c.nome}, ${c.endereco}, ${c.pessoaNome}, ${c.pessoaIniciais}, ${c.pessoal})`);
  return { status: l.o_status, escopo: l.o_tenant_id && l.o_pessoa_id ? { tenantId: l.o_tenant_id, pessoaId: l.o_pessoa_id } : null };
}

export async function aceitarConvite(conn: Conn, c: { hash: Buffer; contaId: string; nome: string; iniciais: string }): Promise<{ status: Codigo; escopo: Escopo | null; conviteId: string | null; tenantId: string | null }> {
  const l = um(await conn<{ o_status: string; o_tenant_id: string | null; o_pessoa_id: string | null; o_convite_id: string | null }[]>`
    select * from nod_aceitar_convite(${c.hash}, ${c.contaId}, ${c.nome}, ${c.iniciais})`);
  return { status: l.o_status, escopo: l.o_tenant_id && l.o_pessoa_id ? { tenantId: l.o_tenant_id, pessoaId: l.o_pessoa_id } : null, conviteId: l.o_convite_id, tenantId: l.o_tenant_id };
}

export async function workspacesDoDominio(conn: Conn, contaId: string): Promise<{ tenantId: string; nome: string }[]> {
  const linhas = await conn<{ o_tenant_id: string; o_nome: string }[]>`select * from nod_workspaces_do_dominio(${contaId})`;
  return linhas.map((l) => ({ tenantId: l.o_tenant_id, nome: l.o_nome }));
}

export async function entrarPorDominio(conn: Conn, c: { contaId: string; tenantId: string; nome: string; iniciais: string }): Promise<{ status: Codigo; pessoaId: string | null }> {
  const l = um(await conn<{ o_status: string; o_pessoa_id: string | null }[]>`select * from nod_entrar_por_dominio(${c.contaId}, ${c.tenantId}, ${c.nome}, ${c.iniciais})`);
  return { status: l.o_status, pessoaId: l.o_pessoa_id };
}

export async function mudarPapel(conn: Conn, ator: Escopo, alvo: string, papel: PapelDeConvite): Promise<Codigo> {
  return um(await conn<{ r: string }[]>`select nod_mudar_papel(${ator.tenantId}, ${ator.pessoaId}, ${alvo}, ${papel}) as r`).r;
}

export async function passarPosse(conn: Conn, ator: Escopo, alvo: string): Promise<Codigo> {
  return um(await conn<{ r: string }[]>`select nod_passar_posse(${ator.tenantId}, ${ator.pessoaId}, ${alvo}) as r`).r;
}

export async function desligarMembro(conn: Conn, ator: Escopo, alvo: string, sucessor: string | null): Promise<{ status: Codigo; contaId: string | null }> {
  const l = um(await conn<{ o_status: string; o_conta_id: string | null }[]>`select * from nod_desligar_membro(${ator.tenantId}, ${ator.pessoaId}, ${alvo}, ${sucessor})`);
  return { status: l.o_status, contaId: l.o_conta_id };
}

export async function ajustarWorkspace(conn: Conn, ator: Escopo, c: { nome: string | null; endereco: string | null }): Promise<Codigo> {
  return um(await conn<{ r: string }[]>`select nod_ajustar_workspace(${ator.tenantId}, ${ator.pessoaId}, ${c.nome}, ${c.endereco}) as r`).r;
}

export async function excluirWorkspace(conn: Conn, ator: Escopo, confirmacao: string): Promise<{ status: Codigo; membros: { pessoaId: string; contaId: string | null }[] }> {
  const linhas = await conn<{ o_status: string; o_pessoa_id: string | null; o_conta_id: string | null }[]>`select * from nod_excluir_workspace(${ator.tenantId}, ${ator.pessoaId}, ${confirmacao})`;
  const status = linhas[0]?.o_status ?? "nao_encontrado";
  return { status, membros: status === "ok" ? linhas.filter((l) => l.o_pessoa_id).map((l) => ({ pessoaId: l.o_pessoa_id!, contaId: l.o_conta_id })) : [] };
}

export async function ligarDominio(conn: Conn, ator: Escopo, ligar: boolean): Promise<{ status: Codigo; dominio: string | null }> {
  const l = um(await conn<{ o_status: string; o_dominio: string | null }[]>`select * from nod_ligar_dominio(${ator.tenantId}, ${ator.pessoaId}, ${ligar})`);
  return { status: l.o_status, dominio: l.o_dominio };
}

export async function dominioDoWorkspace(conn: Conn, tenantId: string): Promise<string | null> {
  const [l] = await conn<{ d: string | null }[]>`select nod_dominio_do_workspace(${tenantId}) as d`;
  return l?.d ?? null;
}

// ------------------------------------------------------------------------------------------- histórico

export async function registrarEvento(conn: Conn, e: { tenantId: string; tipo: string; atorId: string | null; alvoId?: string | null; alvoEmail?: string | null; papel?: Papel | null }): Promise<void> {
  await conn`insert into eventos_workspace (tenant_id, tipo, ator_id, alvo_id, alvo_email, papel)
    values (${e.tenantId}, ${e.tipo}, ${e.atorId}, ${e.alvoId ?? null}, ${e.alvoEmail ?? null}, ${e.papel ?? null})`;
}

export async function eventosDoWorkspace(conn: Conn, tenantId: string, max = 200): Promise<Evento[]> {
  const linhas = await conn<{ em: Date; tipo: string; ator_id: string | null; alvo_id: string | null; alvo_email: string | null; papel: Papel | null }[]>`
    select em, tipo, ator_id, alvo_id, alvo_email, papel from eventos_workspace where tenant_id = ${tenantId} order by em desc limit ${max}`;
  return linhas.map((l) => ({ em: ms(l.em), tipo: l.tipo, atorId: l.ator_id, alvoId: l.alvo_id, alvoEmail: l.alvo_email, papel: l.papel }));
}

/** Os nomes das pessoas do tenant (inclusive quem saiu), para o histórico dizer quem fez o quê. */
export async function nomesDoTenant(conn: Conn, tenantId: string): Promise<Map<string, string>> {
  const linhas = await conn<{ id: string; nome: string }[]>`select id, nome from pessoas where tenant_id = ${tenantId}`;
  return new Map(linhas.map((l) => [l.id, l.nome]));
}

/** Convites (e reenvios) feitos pela conta nas últimas 24 h, em todos os workspaces dela (o teto contra spam). */
export async function convitesDaContaNoDia(conn: Conn, contaId: string): Promise<number> {
  const [l] = await conn<{ n: number }[]>`
    select count(*)::int as n from eventos_workspace e
      join conta_pessoas cp on cp.tenant_id = e.tenant_id and cp.pessoa_id = e.ator_id
     where cp.conta_id = ${contaId} and e.tipo in ('convidou', 'convite_reenviado') and e.em > clock_timestamp() - interval '1 day'`;
  return l?.n ?? 0;
}

/**
 * Quem já passou pela apresentação do nod não a vê de novo no workspace que nasce para a mesma conta (criar, entrar pelo
 * convite, o Pessoal de quem sai ou é removido): o Paper mostra o workspace novo vazio, com o Nod (249 J1-6, 251 J1-2,
 * 254 J1-6). `preferencias` tem RLS: a leitura vai no escopo de origem e a escrita no de destino, só se o destino ainda
 * não começou a dele; o vínculo da transação volta ao que era. Precisa de uma transação.
 */
export async function herdarApresentacao(conn: Conn, de: Escopo, para: Escopo, agora: number): Promise<boolean> {
  const [antes] = await conn<{ t: string | null; p: string | null }[]>`select current_setting('nod.tenant_id', true) as t, current_setting('nod.pessoa_id', true) as p`;
  const vincular = async (e: { tenantId: string; pessoaId: string }) => {
    await conn`select set_config('nod.tenant_id', ${e.tenantId}, true), set_config('nod.pessoa_id', ${e.pessoaId}, true)`;
  };
  try {
    await vincular(de);
    const [o] = await conn<{ feito: boolean }[]>`
      select onboarding_concluido_em is not null as feito from preferencias where tenant_id = ${de.tenantId} and owner_id = ${de.pessoaId}`;
    if (!o?.feito) return false;
    await vincular(para);
    const linhas = await conn`
      insert into preferencias (tenant_id, owner_id, onboarding_etapa, onboarding_concluido_em) values (${para.tenantId}, ${para.pessoaId}, 'concluido', ${new Date(agora)})
      on conflict (tenant_id, owner_id) do update set onboarding_etapa = 'concluido', onboarding_concluido_em = excluded.onboarding_concluido_em, atualizado_em = clock_timestamp()
        where preferencias.onboarding_etapa is null
      returning 1`;
    return linhas.length > 0;
  } finally {
    await vincular({ tenantId: antes?.t ?? "", pessoaId: antes?.p ?? "" });
  }
}

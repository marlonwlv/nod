import type { AppSlack, CanalSlack, DesfechoEventoSlack, EstadoSlack, ModoResposta, OndeFala, PessoaSlack, QuemFala, ThreadSlack } from "../contracts/slack.ts";
import type { Conn, Escopo } from "../shared/types.ts";
import { data, ms, msOuNull } from "./conversao.ts";

interface LinhaApp {
  id: string;
  agente_id: string;
  estado: EstadoSlack;
  hash: Buffer;
  prefixo: string;
  app_id: string | null;
  team_id: string | null;
  team_nome: string | null;
  bot_user_id: string | null;
  client_id: string | null;
  instalado_por: string | null;
  escopos: string[];
  quem_fala: QuemFala;
  onde_fala: OndeFala;
  modo_resposta: ModoResposta;
  pedido_admin_em: Date | null;
  ultimo_evento_em: Date | null;
  criado_em: Date;
}

const COLUNAS_APP = "id, agente_id, estado, hash, prefixo, app_id, team_id, team_nome, bot_user_id, client_id, instalado_por, escopos, quem_fala, onde_fala, modo_resposta, pedido_admin_em, ultimo_evento_em, criado_em";

/** O app com o hash, que só a rota pública usa para comparar em tempo constante. Nunca vai à tela. */
export type AppSlackComHash = AppSlack & { hash: Buffer };

const paraApp = (l: LinhaApp): AppSlackComHash => ({
  id: l.id,
  agenteId: l.agente_id,
  estado: l.estado,
  hash: l.hash,
  prefixo: l.prefixo,
  appId: l.app_id,
  teamId: l.team_id,
  teamNome: l.team_nome,
  botUserId: l.bot_user_id,
  clientId: l.client_id,
  instaladoPor: l.instalado_por,
  escopos: l.escopos,
  quemFala: l.quem_fala,
  ondeFala: l.onde_fala,
  modoResposta: l.modo_resposta,
  pedidoAdminEm: msOuNull(l.pedido_admin_em),
  ultimoEventoEm: msOuNull(l.ultimo_evento_em),
  criadoEm: ms(l.criado_em),
});

export const semHash = ({ hash: _h, ...app }: AppSlackComHash): AppSlack => app;

export type MudancaApp = Partial<{
  estado: EstadoSlack;
  appId: string;
  teamId: string;
  teamNome: string;
  botUserId: string;
  clientId: string;
  instaladoPor: string;
  escopos: string[];
  quemFala: QuemFala;
  ondeFala: OndeFala;
  modoResposta: ModoResposta;
  pedidoAdminEm: number | null;
}>;

interface LinhaThread { id: string; app_id: string; canal_id: string; chave_thread: string; conversa_id: string; dm: boolean; canal_nome: string | null }
const paraThread = (l: LinhaThread): ThreadSlack => ({
  id: l.id, appId: l.app_id, canalId: l.canal_id, chaveThread: l.chave_thread, conversaId: l.conversa_id, dm: l.dm, canalNome: l.canal_nome,
});

const RETENCAO_EVENTOS_MS = 72 * 3_600_000;
/** ADA-338: os states do OAuth vencem em 10 min; a linha fica 1 dia (para o log e o "já usado") e sai na poda. */
const RETENCAO_ESTADOS_MS = 24 * 3_600_000;

/** ADA-338 (0192): o state consumido no retorno do Slack. */
export type EstadoOAuthConsumido = { id: string; modo: "web" | "app"; desafio: string | null };
/** ADA-338: o código do loopback trocado pelo app (o `code` do Slack continua cifrado). */
export type CodigoDoAppConsumido = { appId: string; desafio: string; codeCifrado: string };

/**
 * ADR-200 (0189): o app do Slack de cada bot, os canais e as pessoas liberados, as threads que viraram conversa e o
 * dedupe dos eventos. Sob RLS só a dona vê os dela; o WHERE repete isso (ADR-003).
 */
export function slackRepo(conn: Conn, escopo: Escopo) {
  return {
    /** Um vivo por bot (índice único parcial): criar com um vivo de pé falha no banco, de propósito. */
    async criarApp(e: { id?: string; agenteId: string; prefixo: string; hash: Buffer }, agora: number): Promise<AppSlack | null> {
      const [l] = await conn<LinhaApp[]>`
        insert into slack_apps (tenant_id, owner_id, id, agente_id, prefixo, hash, criado_em)
        values (${escopo.tenantId}, ${escopo.pessoaId}, ${e.id ?? conn`gen_random_uuid()`}, ${e.agenteId}, ${e.prefixo}, ${e.hash}, ${data(agora)})
        returning ${conn.unsafe(COLUNAS_APP)}`;
      return l ? semHash(paraApp(l)) : null;
    },

    /**
     * Trava (advisory, até o fim da tx) o token de configuração da pessoa: o refresh do Slack é de uso único, então dois
     * "Levar ao Slack" ao mesmo tempo não podem girá-lo juntos (o segundo queimaria o refresh que o primeiro já trocou).
     */
    async travarConfiguracao(): Promise<void> {
      await conn`select pg_advisory_xact_lock(hashtext(${escopo.tenantId}), hashtext(${`slack-config:${escopo.pessoaId}`}))`;
    },

    async appVivoDoAgente(agenteId: string): Promise<AppSlack | null> {
      const [l] = await conn<LinhaApp[]>`select ${conn.unsafe(COLUNAS_APP)} from slack_apps
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and agente_id = ${agenteId} and removido_em is null`;
      return l ? semHash(paraApp(l)) : null;
    },

    async appsVivos(): Promise<AppSlack[]> {
      const linhas = await conn<LinhaApp[]>`select ${conn.unsafe(COLUNAS_APP)} from slack_apps
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and removido_em is null order by criado_em`;
      return linhas.map((l) => semHash(paraApp(l)));
    },

    /**
     * O app pelo hash do token, na transação do escopo que o token alega (o padrão da ADR-031). `travar` = FOR UPDATE
     * até o fim da tx: eventos do mesmo app entram um de cada vez.
     */
    async appPorHash(hash: Buffer, opcoes?: { travar?: boolean }): Promise<AppSlackComHash | null> {
      const [l] = opcoes?.travar
        ? await conn<LinhaApp[]>`select ${conn.unsafe(COLUNAS_APP)} from slack_apps
            where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and hash = ${hash} and removido_em is null for update`
        : await conn<LinhaApp[]>`select ${conn.unsafe(COLUNAS_APP)} from slack_apps
            where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and hash = ${hash} and removido_em is null`;
      return l ? paraApp(l) : null;
    },

    async mudarApp(id: string, m: MudancaApp): Promise<AppSlack | null> {
      const cols: Record<string, unknown> = {};
      if (m.estado !== undefined) cols.estado = m.estado;
      if (m.appId !== undefined) cols.app_id = m.appId;
      if (m.teamId !== undefined) cols.team_id = m.teamId;
      if (m.teamNome !== undefined) cols.team_nome = m.teamNome;
      if (m.botUserId !== undefined) cols.bot_user_id = m.botUserId;
      if (m.clientId !== undefined) cols.client_id = m.clientId;
      if (m.instaladoPor !== undefined) cols.instalado_por = m.instaladoPor;
      if (m.escopos !== undefined) cols.escopos = conn.array(m.escopos);
      if (m.quemFala !== undefined) cols.quem_fala = m.quemFala;
      if (m.ondeFala !== undefined) cols.onde_fala = m.ondeFala;
      if (m.modoResposta !== undefined) cols.modo_resposta = m.modoResposta;
      if (m.pedidoAdminEm !== undefined) cols.pedido_admin_em = m.pedidoAdminEm === null ? null : data(m.pedidoAdminEm);
      if (Object.keys(cols).length === 0) return this.appVivoPorId(id);
      const [l] = await conn<LinhaApp[]>`update slack_apps set ${conn(cols)}
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and id = ${id} and removido_em is null
        returning ${conn.unsafe(COLUNAS_APP)}`;
      return l ? semHash(paraApp(l)) : null;
    },

    async appVivoPorId(id: string): Promise<AppSlack | null> {
      const [l] = await conn<LinhaApp[]>`select ${conn.unsafe(COLUNAS_APP)} from slack_apps
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and id = ${id} and removido_em is null`;
      return l ? semHash(paraApp(l)) : null;
    },

    /** Remover é marca (o histórico das conversas aponta para o app). Idempotente. */
    async removerApp(id: string, agora: number): Promise<boolean> {
      const r = await conn`update slack_apps set removido_em = ${data(agora)}
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and id = ${id} and removido_em is null`;
      return r.count === 1;
    },

    async marcarEvento(id: string, agora: number): Promise<void> {
      await conn`update slack_apps set ultimo_evento_em = ${data(agora)}
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and id = ${id}`;
    },

    async canais(appId: string): Promise<CanalSlack[]> {
      const linhas = await conn<{ canal_id: string; nome: string; privado: boolean }[]>`select canal_id, nome, privado from slack_canais
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and app_id = ${appId} order by nome`;
      return linhas.map((l) => ({ canalId: l.canal_id, nome: l.nome, privado: l.privado }));
    },

    /** Troca a lista inteira de canais liberados (o modal D1 salva a lista). */
    async definirCanais(appId: string, canais: readonly CanalSlack[]): Promise<void> {
      await conn`delete from slack_canais where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and app_id = ${appId}`;
      for (const c of canais) {
        await conn`insert into slack_canais (tenant_id, owner_id, app_id, canal_id, nome, privado)
          values (${escopo.tenantId}, ${escopo.pessoaId}, ${appId}, ${c.canalId}, ${c.nome}, ${c.privado})
          on conflict (tenant_id, app_id, canal_id) do update set nome = excluded.nome, privado = excluded.privado`;
      }
    },

    async pessoas(appId: string): Promise<PessoaSlack[]> {
      const linhas = await conn<{ slack_user_id: string; nome: string; pessoa_nod_id: string | null; liberada_em: Date }[]>`
        select slack_user_id, nome, pessoa_nod_id, liberada_em from slack_pessoas
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and app_id = ${appId} order by nome`;
      return linhas.map((l) => ({ slackUserId: l.slack_user_id, nome: l.nome, pessoaNodId: l.pessoa_nod_id, liberadaEm: ms(l.liberada_em) }));
    },

    /** Libera uma pessoa do Slack (escolhida no D1 ou pelo card C2). Idempotente: liberar de novo só atualiza o nome. */
    async liberarPessoa(appId: string, p: { slackUserId: string; nome: string }, agora: number): Promise<void> {
      await conn`insert into slack_pessoas (tenant_id, owner_id, app_id, slack_user_id, nome, liberada_em)
        values (${escopo.tenantId}, ${escopo.pessoaId}, ${appId}, ${p.slackUserId}, ${p.nome}, ${data(agora)})
        on conflict (tenant_id, app_id, slack_user_id) do update set nome = excluded.nome`;
    },

    async tirarPessoa(appId: string, slackUserId: string): Promise<boolean> {
      const r = await conn`delete from slack_pessoas
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and app_id = ${appId} and slack_user_id = ${slackUserId}`;
      return r.count === 1;
    },

    /** `travar` = FOR UPDATE até o fim da tx: contar os turnos da thread e enfileirar mais um é um passo só. */
    async thread(appId: string, canalId: string, chaveThread: string, opcoes?: { travar?: boolean }): Promise<ThreadSlack | null> {
      const [l] = opcoes?.travar
        ? await conn<LinhaThread[]>`select id, app_id, canal_id, chave_thread, conversa_id, dm, canal_nome from slack_threads
            where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and app_id = ${appId} and canal_id = ${canalId} and chave_thread = ${chaveThread} for update`
        : await conn<LinhaThread[]>`select id, app_id, canal_id, chave_thread, conversa_id, dm, canal_nome from slack_threads
            where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and app_id = ${appId} and canal_id = ${canalId} and chave_thread = ${chaveThread}`;
      return l ? paraThread(l) : null;
    },

    async threadDaConversa(conversaId: string): Promise<ThreadSlack | null> {
      const [l] = await conn<LinhaThread[]>`select id, app_id, canal_id, chave_thread, conversa_id, dm, canal_nome from slack_threads
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and conversa_id = ${conversaId}`;
      return l ? paraThread(l) : null;
    },

    async threadsDoApp(appId: string): Promise<ThreadSlack[]> {
      const linhas = await conn<LinhaThread[]>`select id, app_id, canal_id, chave_thread, conversa_id, dm, canal_nome from slack_threads
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and app_id = ${appId} order by criado_em desc`;
      return linhas.map(paraThread);
    },

    /**
     * Liga a thread do Slack à conversa. Se outra transação ligou a mesma thread antes (dois eventos ao mesmo tempo), não
     * grava e devolve null: quem chamou relê com `thread` e usa a conversa que ganhou.
     */
    async ligarThread(t: Omit<ThreadSlack, "id">): Promise<ThreadSlack | null> {
      const [l] = await conn<LinhaThread[]>`insert into slack_threads (tenant_id, owner_id, app_id, canal_id, chave_thread, conversa_id, dm, canal_nome)
        values (${escopo.tenantId}, ${escopo.pessoaId}, ${t.appId}, ${t.canalId}, ${t.chaveThread}, ${t.conversaId}, ${t.dm}, ${t.canalNome})
        on conflict (tenant_id, app_id, canal_id, chave_thread) do nothing
        returning id, app_id, canal_id, chave_thread, conversa_id, dm, canal_nome`;
      return l ? paraThread(l) : null;
    },

    /** O dedupe dos reenvios do Slack: true se o evento é novo (gravou), false se já tinha chegado. */
    async registrarEvento(appId: string, eventId: string, desfecho: DesfechoEventoSlack, agora: number, turnoId: string | null = null): Promise<boolean> {
      const r = await conn`insert into slack_eventos (tenant_id, owner_id, app_id, event_id, desfecho, turno_id, em)
        values (${escopo.tenantId}, ${escopo.pessoaId}, ${appId}, ${eventId}, ${desfecho}, ${turnoId}, ${data(agora)})
        on conflict (tenant_id, app_id, event_id) do nothing`;
      return r.count === 1;
    },

    async mudarDesfechoDoEvento(appId: string, eventId: string, desfecho: DesfechoEventoSlack, turnoId: string | null, quem: string | null = null): Promise<void> {
      await conn`update slack_eventos set desfecho = ${desfecho}, turno_id = ${turnoId}, quem = ${quem}
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and app_id = ${appId} and event_id = ${eventId}`;
    },

    /** A janela do dedupe: os eventos das últimas 72 h. O Slack reenvia por minutos, então a sobra é larga. */
    /** C2: quem pediu para falar e ainda não foi liberado (dos eventos guardados, 72 h), do mais recente ao mais antigo. */
    async pedidosDeLiberacao(appId: string): Promise<{ slackUserId: string; em: number }[]> {
      const rows = await conn<{ quem: string; em: Date }[]>`
        select e.quem, max(e.em) as em from slack_eventos e
        where e.tenant_id = ${escopo.tenantId} and e.owner_id = ${escopo.pessoaId} and e.app_id = ${appId}
          and e.desfecho = 'pedir_liberacao' and e.quem is not null
          and not exists (select 1 from slack_pessoas p where p.tenant_id = e.tenant_id and p.app_id = e.app_id and p.slack_user_id = e.quem)
        group by e.quem order by max(e.em) desc limit 20`;
      return rows.map((r) => ({ slackUserId: r.quem, em: r.em.getTime() }));
    },
    /** ADA-338: o link de consentimento nasceu; o nonce do state só vale uma vez (ver `consumirEstadoOAuth`). */
    async registrarEstadoOAuth(e: { appId: string; nonceHash: Buffer; modo: "web" | "app"; desafio: string | null; expiraEm: number }, agora: number): Promise<void> {
      await conn`delete from slack_oauth_estados
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and app_id = ${e.appId} and criado_em < ${data(agora - RETENCAO_ESTADOS_MS)}`;
      await conn`insert into slack_oauth_estados (tenant_id, owner_id, app_id, nonce_hash, modo, desafio, expira_em, criado_em)
        values (${escopo.tenantId}, ${escopo.pessoaId}, ${e.appId}, ${e.nonceHash}, ${e.modo}, ${e.desafio}, ${data(e.expiraEm)}, ${data(agora)})`;
    },

    /** Uso único: só o primeiro retorno com este nonce, dentro da validade, leva a linha. O segundo recebe null. */
    async consumirEstadoOAuth(appId: string, nonceHash: Buffer, agora: number): Promise<EstadoOAuthConsumido | null> {
      const [l] = await conn<{ id: string; modo: "web" | "app"; desafio: string | null }[]>`update slack_oauth_estados set usado_em = ${data(agora)}
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and app_id = ${appId} and nonce_hash = ${nonceHash}
          and usado_em is null and expira_em > ${data(agora)}
        returning id, modo, desafio`;
      return l ?? null;
    },

    /** Modo app: o retorno guarda o `code` do Slack (cifrado) atrás de um código nosso de uso único para o loopback. */
    async guardarCodigoDoApp(estadoId: string, e: { codigoHash: Buffer; codeCifrado: string; expiraEm: number }): Promise<void> {
      await conn`update slack_oauth_estados set codigo_hash = ${e.codigoHash}, code_cifrado = ${e.codeCifrado}, codigo_expira_em = ${data(e.expiraEm)}
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and id = ${estadoId} and modo = 'app' and codigo_hash is null`;
    },

    /**
     * Uso único: a troca leva o `code` cifrado uma vez e apaga a cópia (a prova é conferida depois, por quem chamou:
     * prova errada também queima o código, como na troca do Google).
     */
    async consumirCodigoDoApp(codigoHash: Buffer, agora: number): Promise<CodigoDoAppConsumido | null> {
      const [l] = await conn<{ app_id: string; desafio: string; code_cifrado: string }[]>`update slack_oauth_estados s set trocado_em = ${data(agora)}, code_cifrado = null
        from (select id, code_cifrado from slack_oauth_estados
              where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and codigo_hash = ${codigoHash}
                and modo = 'app' and trocado_em is null and codigo_expira_em > ${data(agora)} and code_cifrado is not null
              for update) antes
        where s.tenant_id = ${escopo.tenantId} and s.id = antes.id
        returning s.app_id, s.desafio, antes.code_cifrado`;
      return l ? { appId: l.app_id, desafio: l.desafio, codeCifrado: l.code_cifrado } : null;
    },

    async podarEventos(appId: string, agora: number): Promise<number> {
      const r = await conn`delete from slack_eventos
        where tenant_id = ${escopo.tenantId} and owner_id = ${escopo.pessoaId} and app_id = ${appId} and em < ${data(agora - RETENCAO_EVENTOS_MS)}`;
      return r.count;
    },
  };
}

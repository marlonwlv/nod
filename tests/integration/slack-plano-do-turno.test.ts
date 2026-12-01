import { randomBytes, randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { emitirPlanoTurno } from "../../src/use-cases/emitir-plano-turno.ts";
import { agenteComConversa, autoriaPessoa } from "../helpers/fabricas.ts";
import { PESSOA_MARLON, TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { depsSobre, servicosDeTeste } from "../helpers/l5.ts";
import { withRollback } from "../helpers/with-rollback.ts";

/**
 * ADR-200 (D8), QA do PR: o corte do turno do Slack pelo caminho real. O domínio (montarPlano com `doSlack`) tem teste
 * unitário; aqui é o `emitirPlanoTurno` que descobre, pela thread ligada à conversa, que o turno nasceu no Slack. Sem
 * isto, trocar a detecção por `false` deixava o turno do canal com os apps, o Sobre mim e os colegas da dona. As frentes
 * abertas dela também entravam no prompt do Slack (achado do QA, corrigido em montarPlano).
 */
const MARLON = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_MARLON };
const CATALOGO = [{ nome: "listar_contatos", descricao: "lista", schema: { type: "object" as const }, readOnlyHint: true }];

describeIntegracao("bot no Slack: o plano do turno pelo emitirPlanoTurno (ADR-200, D8)", () => {
  it("a conversa de uma thread do Slack sai sem os apps, o Sobre mim, os colegas, as rotinas e as frentes da dona; a conversa interna mantém", async () => {
    await withRollback(MARLON, async (trx) => {
      const { repos, agenteId, conversaId } = await agenteComConversa(trx, MARLON, { nome: "Elis" });
      await repos.agentes.atualizarPerfil(agenteId, { confirmado: true });
      const colega = await agenteComConversa(trx, MARLON, { nome: "ColegaDaDona" });
      await repos.agentes.atualizarPerfil(colega.agenteId, { confirmado: true, descricao: "DESCRICAO-DO-COLEGA" });
      await repos.perfil.atualizar({ sobreMim: "SOBRE-MIM-DA-DONA" });
      await repos.rotinas.criar({ agenteId, conversaId, cron: "0 8 * * *", fusoIana: "America/Sao_Paulo", instrucao: "ROTINA-DA-DONA", fonte: "f", entregavel: "e", limitesAprovacao: "l", politicaSemDado: "p", proximaExecucao: Date.now() + 3_600_000 });
      await repos.trabalhos.criar({ agenteId, conversaId, titulo: "FRENTE-DA-DONA", origem: "pessoa", forma: "frente" });
      const conector = await repos.conectores.criar({ nome: "Exemplo", slug: "exemplo", transporte: "stdio", comando: "node", declaracao: "nao-toca" });
      await repos.conectores.registrarSonda(conector?.id ?? "", { ok: true, catalogo: CATALOGO, agora: Date.now() });
      const consentimento = await repos.mensagens.criar({ conversaId, autoria: autoriaPessoa(PESSOA_MARLON), kind: "consentimento", texto: "ok", confianca: "confiavel" });
      await repos.concessoes.conceder({ agenteId, conectorId: conector?.id ?? "", capacidade: "listar_contatos", mensagemId: consentimento?.id ?? "" });

      // A thread do Slack: uma conversa própria do bot, ligada ao app (como o abrirTurnoDoSlack faz).
      const app = await repos.slack.criarApp({ agenteId, prefixo: "planod8x", hash: randomBytes(32) }, Date.now());
      await repos.slack.mudarApp(app!.id, { estado: "conectado", teamId: "T0001", botUserId: "U0BOT", instaladoPor: "U0DONO", quemFala: "time" });
      const daThread = await repos.conversas.criar({ tipo: "propria", agenteId, visibility: "privado" });
      await repos.slack.ligarThread({ appId: app!.id, canalId: "C1", chaveThread: "100.1", conversaId: daThread!.id, dm: false, canalNome: "produto" });

      const agora = () => Date.now();
      const deps = depsSobre(repos, MARLON, { services: servicosDeTeste({ agora }), agora, trx });
      const plano = async (conversa: string) => {
        const t = await repos.turnos.enfileirar({ executor: "catcher", conversaId: conversa, agenteId, origem: "conversa", prazoEm: agora() + 600_000, profundidade: 0, entradaTexto: "o que tem aí?", entradaConfianca: "nao_confiavel", modelo: "m" });
        return (await emitirPlanoTurno(deps, { turnoId: t?.id ?? "", machineId: randomUUID(), executor: "catcher", appsSobDemanda: { teto: 10 } })).data;
      };
      const DA_DONA = ["SOBRE-MIM-DA-DONA", "ColegaDaDona", "DESCRICAO-DO-COLEGA", "ROTINA-DA-DONA", "FRENTE-DA-DONA"];

      // A referência: o mesmo bot, na conversa interna, leva o app e o que é da dona.
      const interno = await plano(conversaId);
      expect(interno.catalogo.ferramentas.map((f) => f.nome)).toContain("exemplo__listar_contatos");
      for (const s of DA_DONA) expect(interno.promptSistema, s).toContain(s);

      const doSlack = await plano(daThread!.id);
      expect(doSlack.catalogo.ferramentas.map((f) => f.nome)).toEqual(["pedir_aprovacao"]);
      expect(doSlack.catalogo.servidores).toEqual([]);
      for (const s of DA_DONA) expect(doSlack.promptSistema, s).not.toContain(s);
    });
  });
});

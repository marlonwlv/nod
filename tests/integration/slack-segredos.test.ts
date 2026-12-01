import { expect, it } from "vitest";
import { chaveMestraLocal } from "../../src/adapters/cofre/chave-mestra.ts";
import { criarChavesDoTenant } from "../../src/adapters/cofre/chaves-do-tenant.ts";
import { criarSlackFalso } from "../../src/adapters/slack/falso.ts";
import { ErroDeDominio } from "../../src/domain/erro.ts";
import { criarRepos } from "../../src/repositories/index.ts";
import type { Escopo, Tx } from "../../src/shared/types.ts";
import type { DepsDoCofre } from "../../src/use-cases/cofre-envelope.ts";
import {
  botToken, clientSecret, guardarBotToken, guardarCredenciaisDoApp, guardarTokenDeConfiguracao, revogarSegredosDoBot, signingSecret,
  temTokenDeConfiguracao, tokenDeConfiguracao,
} from "../../src/use-cases/slack/segredos.ts";
import { ANA, MARLON } from "../helpers/deps-l6.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";
import { vincularEscopo } from "../../src/db/tx.ts";

/** ADR-200: os segredos do Slack no cofre (ADR-195). Token de configuração renovado sozinho; segredos por bot; nada vaza. */
const CREDENCIAL = "56".repeat(32);
const T0 = 1_795_100_000_000;
const H = 3_600_000;

const depsDe = (trx: Tx, escopo: Escopo, agora: () => number): DepsDoCofre => ({ repos: criarRepos(trx, escopo), escopo, agora });

describeIntegracao("bot no Slack: segredos no cofre (ADR-200)", () => {
  it("o token de configuração com folga é usado como está; perto de vencer, renova pelo refresh e guarda o novo", async () => {
    await withRollback(MARLON, async (trx) => {
      let t = T0;
      const deps = depsDe(trx, MARLON, () => t);
      const chaves = criarChavesDoTenant({ mestra: chaveMestraLocal(CREDENCIAL) });
      const slack = criarSlackFalso();
      expect(await temTokenDeConfiguracao(deps)).toBe(false);
      await guardarTokenDeConfiguracao(deps, chaves, { token: "xoxe.xoxp-original", refreshToken: "xoxe-r1", expiraEm: T0 + 12 * H });
      expect(await temTokenDeConfiguracao(deps)).toBe(true);

      expect(await tokenDeConfiguracao(deps, chaves, slack)).toBe("xoxe.xoxp-original");
      expect(slack.chamadas).not.toContain("rotacionarTokenDeConfiguracao");

      t = T0 + 11.5 * H;
      const novo = await tokenDeConfiguracao(deps, chaves, slack);
      expect(novo).not.toBe("xoxe.xoxp-original");
      expect(slack.chamadas).toEqual(["rotacionarTokenDeConfiguracao"]);
      expect(await tokenDeConfiguracao(deps, chaves, slack)).toBe(novo);
      expect(slack.chamadas).toHaveLength(1);

      const [linha] = await trx`select string_agg(valor_cifrado, '') as v from cofre_itens where app = 'slack'`;
      expect(String(linha?.v)).not.toContain("xoxe");
    });
  });

  it("sem token, ou com o refresh recusado pelo Slack, pede o cartão (slack_sem_config)", async () => {
    await withRollback(MARLON, async (trx) => {
      const deps = depsDe(trx, MARLON, () => T0);
      const chaves = criarChavesDoTenant({ mestra: chaveMestraLocal(CREDENCIAL) });
      const slack = criarSlackFalso();
      await expect(tokenDeConfiguracao(deps, chaves, slack)).rejects.toMatchObject({ codigo: "slack_sem_config" });
      await guardarTokenDeConfiguracao(deps, chaves, { token: "x", refreshToken: "r", expiraEm: T0 - 1 });
      slack.falhar("rotacionarTokenDeConfiguracao", "invalid_refresh_token");
      const e = await tokenDeConfiguracao(deps, chaves, slack).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(ErroDeDominio);
      expect(e).toMatchObject({ codigo: "slack_sem_config" });
    });
  });

  it("segredos por bot: guarda, lê, e remover o bot revoga os dele sem tocar no de outro bot", async () => {
    await withRollback(MARLON, async (trx) => {
      const deps = depsDe(trx, MARLON, () => T0);
      const chaves = criarChavesDoTenant({ mestra: chaveMestraLocal(CREDENCIAL) });
      const elis = (await agenteComConversa(trx, MARLON, { nome: "Elis" })).agenteId;
      const vera = (await agenteComConversa(trx, MARLON, { nome: "Vera" })).agenteId;
      await guardarCredenciaisDoApp(deps, chaves, elis, { clientId: "c", clientSecret: "cs-elis", signingSecret: "ss-elis" });
      await guardarBotToken(deps, chaves, elis, "xoxb-elis");
      await guardarCredenciaisDoApp(deps, chaves, vera, { clientId: "c", clientSecret: "cs-vera", signingSecret: "ss-vera" });

      expect(await signingSecret(deps, chaves, elis)).toBe("ss-elis");
      expect(await clientSecret(deps, chaves, elis)).toBe("cs-elis");
      expect(await botToken(deps, chaves, elis)).toBe("xoxb-elis");
      expect(await botToken(deps, chaves, vera)).toBeNull();

      expect(await revogarSegredosDoBot(deps, elis)).toBe(3);
      expect(await signingSecret(deps, chaves, elis)).toBeNull();
      expect(await signingSecret(deps, chaves, vera)).toBe("ss-vera");
    });
  });

  it("RLS: a Ana não lê o signing secret do bot do Marlon", async () => {
    await withRollback(MARLON, async (trx) => {
      const chaves = criarChavesDoTenant({ mestra: chaveMestraLocal(CREDENCIAL) });
      const elis = (await agenteComConversa(trx, MARLON, { nome: "Elis" })).agenteId;
      await guardarCredenciaisDoApp(depsDe(trx, MARLON, () => T0), chaves, elis, { clientId: "c", clientSecret: "cs", signingSecret: "ss" });
      await vincularEscopo(trx, ANA);
      expect(await signingSecret(depsDe(trx, ANA, () => T0), chaves, elis)).toBeNull();
    });
  });
});

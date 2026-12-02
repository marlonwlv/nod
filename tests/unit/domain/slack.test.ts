import { describe, expect, it } from "vitest";
import { ACESSO_PADRAO, decidirAcesso, type RegrasDeAcesso } from "../../../src/domain/slack/acesso.ts";
import { ESTADOS_SLACK, podePassar, recebeEventos, textoDoEstado } from "../../../src/domain/slack/estado-instalacao.ts";
import { ehAgente, ESCOPOS_MINIMOS, EVENTOS_DO_BOT, escoposDoApp, escoposQueFaltam, manifestoComAgente, montarManifesto, PROMPTS_SUGERIDOS } from "../../../src/domain/slack/manifesto.ts";
import { dividirEmPartes, paraMrkdwn } from "../../../src/domain/slack/mrkdwn.ts";
import { slackDisponivel, TEXTO_SLACK_SO_COMPARTILHADO } from "../../../src/domain/slack/onde-roda.ts";
import { avisoDoPerfilSlack, PERFIL_TURNO_SLACK, recursoLiberadoNoSlack } from "../../../src/domain/slack/perfil-do-turno.ts";
import { fioDoPainel, limparMencao, rotearEvento, type EventoSlack } from "../../../src/domain/slack/rotear-evento.ts";
import { avaliarFlags } from "../../../src/domain/flags-remotas.ts";
import { conteudoDeFora, linhaDaConversa, regrasDoCanalSlack } from "../../../src/domain/slack/entrada-do-turno.ts";

const BOT = "UBOT0001";
const DONO = "UDONO001";

describe("ADR-200 · flag e decisões do Marlon (D2, D8)", () => {
  it("canal.slack nasce desligada", () => {
    expect(avaliarFlags([], { pessoaId: "p", tenantId: "t", agora: 0 })["canal.slack"]).toBe(false);
  });

  it("D2: Slack só no modo compartilhado, e a recusa diz o que fazer", () => {
    expect(slackDisponivel("compartilhado")).toBe(true);
    expect(slackDisponivel("local")).toBe(false);
    expect(TEXTO_SLACK_SO_COMPARTILHADO).toMatch(/endereço público/);
    expect(TEXTO_SLACK_SO_COMPARTILHADO).toMatch(/navegador|Ajustes › Servidor/);
  });

  it("D8: o turno do Slack não usa conectores pessoais, cofre, computador nem navegador logado", () => {
    for (const r of Object.keys(PERFIL_TURNO_SLACK) as (keyof typeof PERFIL_TURNO_SLACK)[]) expect(recursoLiberadoNoSlack(r)).toBe(false);
    expect(avisoDoPerfilSlack("Elis")).toMatch(/^No Slack, Elis responde com o que sabe/);
    expect(avisoDoPerfilSlack("Elis")).toMatch(/Gmail.*cofre.*computador/);
  });
});

describe("ADR-200 · manifesto", () => {
  const base = { nome: "Elis", urlEventos: "https://nod.exemplo/api/slack/eventos/sk_x", urlRetornoOAuth: "https://nod.exemplo/api/slack/instalar/retorno" };

  it("leva nome, escopos mínimos, eventos e os endereços do nod", () => {
    const m = montarManifesto(base) as { display_information: { name: string; background_color: string }; features: { bot_user: { display_name: string } }; oauth_config: { redirect_urls: string[]; scopes: { bot: string[] } }; settings: { event_subscriptions: { request_url: string; bot_events: string[] }; socket_mode_enabled: boolean } };
    expect(m.display_information.name).toBe("Elis");
    expect(m.features.bot_user.display_name).toBe("Elis");
    expect(m.oauth_config.scopes.bot).toEqual([...ESCOPOS_MINIMOS]);
    expect(m.oauth_config.redirect_urls).toEqual([base.urlRetornoOAuth]);
    expect(m.settings.event_subscriptions.request_url).toBe(base.urlEventos);
    expect(m.settings.event_subscriptions.bot_events).toEqual([...EVENTOS_DO_BOT]);
    expect(m.settings.socket_mode_enabled).toBe(false);
    expect(m.display_information.background_color).toBe("#2f2f33");
  });

  it("corta nome longo, troca cor inválida pelo padrão e aceita cor válida", () => {
    const longo = montarManifesto({ ...base, nome: "  Um nome de bot muito comprido para o Slack aceitar  ", cor: "vermelho" }) as { display_information: { name: string; background_color: string } };
    expect(longo.display_information.name.length).toBeLessThanOrEqual(35);
    expect(longo.display_information.background_color).toBe("#2f2f33");
    const cor = montarManifesto({ ...base, cor: "#AA00FF" }) as { display_information: { background_color: string } };
    expect(cor.display_information.background_color).toBe("#aa00ff");
  });

  it("ADA-338: declara o app como agente de IA (assistant_view, assistant:write e os eventos do painel)", () => {
    const m = montarManifesto({ ...base, descricao: "Cuida do produto" }) as { features: { assistant_view: { assistant_description: string; suggested_prompts: unknown[] } }; oauth_config: { scopes: { bot: string[] } }; settings: { event_subscriptions: { bot_events: string[] } } };
    expect(m.features.assistant_view.assistant_description).toBe("Cuida do produto");
    expect(m.features.assistant_view.suggested_prompts).toHaveLength(PROMPTS_SUGERIDOS.length);
    expect(PROMPTS_SUGERIDOS.every((p) => p.title.length <= 40)).toBe(true);
    expect(m.oauth_config.scopes.bot).toContain("assistant:write");
    expect(m.settings.event_subscriptions.bot_events).toEqual(expect.arrayContaining(["assistant_thread_started", "assistant_thread_context_changed"]));
  });

  it("ADA-338: o manifesto antigo ganha o agente sem perder o endereço de eventos, o nome nem escopos que já tinha", () => {
    const antigo = { display_information: { name: "Elis", description: "Bot do produto" }, features: { bot_user: { display_name: "Elis" } }, oauth_config: { redirect_urls: ["r"], scopes: { bot: ["chat:write", "extra:read"] } }, settings: { event_subscriptions: { request_url: "https://nod/api/slack/eventos/sk_x", bot_events: ["app_mention"] } } };
    const m = manifestoComAgente(antigo) as typeof antigo & { features: { assistant_view: { assistant_description: string } } };
    expect(m.settings.event_subscriptions.request_url).toBe("https://nod/api/slack/eventos/sk_x");
    expect(m.display_information.name).toBe("Elis");
    expect(m.features.bot_user.display_name).toBe("Elis");
    expect(m.features.assistant_view.assistant_description).toBe("Bot do produto");
    expect(m.oauth_config.scopes.bot).toEqual(expect.arrayContaining(["extra:read", ...ESCOPOS_MINIMOS]));
    expect(new Set(m.oauth_config.scopes.bot).size).toBe(m.oauth_config.scopes.bot.length);
    expect(m.settings.event_subscriptions.bot_events).toEqual(expect.arrayContaining([...EVENTOS_DO_BOT]));
  });

  it("ADA-338: escopos que faltam (o convite) e ehAgente", () => {
    expect(escoposQueFaltam(escoposDoApp())).toEqual([]);
    expect(escoposQueFaltam(["chat:write"])).toContain("assistant:write");
    expect(ehAgente(["assistant:write"])).toBe(true);
    expect(ehAgente(["chat:write"])).toBe(false);
  });

  it("ADA-338: o fio do painel só com ids no formato do Slack", () => {
    const ev = (a: Record<string, unknown>): EventoSlack => ({ type: "assistant_thread_started", assistant_thread: a });
    expect(fioDoPainel(ev({ user_id: "U1", channel_id: "D1", thread_ts: "1700000000.000100" }))).toEqual({ quem: "U1", canal: "D1", threadTs: "1700000000.000100" });
    expect(fioDoPainel(ev({ user_id: "U1", channel_id: "<script>", thread_ts: "1700000000.000100" }))).toBeNull();
    expect(fioDoPainel(ev({ user_id: "U1", channel_id: "D1" }))).toBeNull();
    expect(fioDoPainel({ type: "assistant_thread_started" })).toBeNull();
  });

  it("FOTO_POR_MENSAGEM liga o chat:write.customize", () => {
    expect(escoposDoApp(false)).not.toContain("chat:write.customize");
    expect(escoposDoApp(true)).toContain("chat:write.customize");
  });
});

describe("ADR-200 · roteamento de evento", () => {
  const msg = (e: Partial<EventoSlack>): EventoSlack => ({ type: "message", user: "UDANIEL1", channel: "C1", ts: "100.1", text: "oi", ...e });

  it("menção no canal responde na thread da própria mensagem", () => {
    const r = rotearEvento({ type: "app_mention", user: "UDANIEL1", channel: "C1", ts: "100.1", text: `<@${BOT}> resume o canal` }, BOT, "so_mencoes");
    expect(r).toMatchObject({ tipo: "responder", origem: "mencao", chaveThread: "100.1", responderEm: "100.1", texto: "resume o canal", dm: false });
  });

  it("menção dentro de uma thread responde nessa thread", () => {
    const r = rotearEvento({ type: "app_mention", user: "UDANIEL1", channel: "C1", ts: "105.2", thread_ts: "100.1", text: `<@${BOT}> e agora?` }, BOT, "so_mencoes");
    expect(r).toMatchObject({ tipo: "responder", chaveThread: "100.1", responderEm: "100.1" });
  });

  it("DM sem thread é uma conversa só e responde direto na DM", () => {
    const r = rotearEvento(msg({ channel: "D1", channel_type: "im" }), BOT, "so_mencoes");
    expect(r).toMatchObject({ tipo: "responder", origem: "dm", dm: true, chaveThread: "dm", responderEm: null });
  });

  it("ignora mensagem de bot, do próprio bot e editada (sem laço entre bots)", () => {
    expect(rotearEvento(msg({ bot_id: "B1", channel_type: "im" }), BOT, "seguir_thread")).toMatchObject({ tipo: "ignorar", motivo: "de_bot" });
    expect(rotearEvento(msg({ user: BOT, channel_type: "im" }), BOT, "seguir_thread")).toMatchObject({ tipo: "ignorar", motivo: "proprio_bot" });
    expect(rotearEvento(msg({ subtype: "message_changed", channel_type: "im" }), BOT, "seguir_thread")).toMatchObject({ tipo: "ignorar", motivo: "subtipo" });
  });

  it("mensagem de canal com menção é ignorada: o app_mention do mesmo texto já responde", () => {
    expect(rotearEvento(msg({ channel_type: "channel", text: `<@${BOT}> oi` }), BOT, "seguir_thread")).toMatchObject({ tipo: "ignorar", motivo: "ja_vem_por_app_mention" });
  });

  it("so_mencoes ignora o resto do canal; seguir_thread responde só dentro de thread conhecida", () => {
    expect(rotearEvento(msg({ channel_type: "channel", thread_ts: "100.1" }), BOT, "so_mencoes")).toMatchObject({ tipo: "ignorar", motivo: "modo_so_mencoes" });
    expect(rotearEvento(msg({ channel_type: "channel" }), BOT, "seguir_thread")).toMatchObject({ tipo: "ignorar", motivo: "nao_mencionado" });
    expect(rotearEvento(msg({ channel_type: "channel", thread_ts: "100.1" }), BOT, "seguir_thread")).toMatchObject({ tipo: "responder", origem: "thread", exigeThreadConhecida: true });
  });

  it("marca anexo e limpa a menção", () => {
    expect(rotearEvento(msg({ channel_type: "im", subtype: "file_share", files: [{}] }), BOT, "so_mencoes")).toMatchObject({ tipo: "responder", temAnexo: true });
    expect(limparMencao(`oi <@${BOT}>  tudo bem`, BOT)).toBe("oi tudo bem");
  });
});

describe("ADR-200 · acesso (Opção A)", () => {
  const regras = (r: Partial<RegrasDeAcesso>): RegrasDeAcesso => ({ ...ACESSO_PADRAO, slackDoDono: DONO, ...r });

  it("padrão só_eu: o dono fala, os outros pedem liberação", () => {
    expect(decidirAcesso(regras({}), DONO, { id: "C1", dm: false })).toEqual({ tipo: "pode" });
    expect(decidirAcesso(regras({}), "UDANIEL1", { id: "C1", dm: false })).toEqual({ tipo: "pedir_liberacao" });
  });

  it("time libera todo mundo; escolhidas e liberadas pelo C2 também passam", () => {
    expect(decidirAcesso(regras({ quemFala: "time" }), "UX", { id: "C1", dm: false })).toEqual({ tipo: "pode" });
    expect(decidirAcesso(regras({ quemFala: "escolhidas", pessoasLiberadas: ["UDANIEL1"] }), "UDANIEL1", { id: "C1", dm: true })).toEqual({ tipo: "pode" });
    expect(decidirAcesso(regras({ pessoasLiberadas: ["UDANIEL1"] }), "UDANIEL1", { id: "D1", dm: true })).toEqual({ tipo: "pode" });
  });

  it("alguns_canais barra canal fora da lista até para o dono, mas não a DM", () => {
    const r = regras({ quemFala: "time", ondeFala: "alguns_canais", canaisLiberados: ["C1"] });
    expect(decidirAcesso(r, DONO, { id: "C2", dm: false })).toEqual({ tipo: "canal_fora" });
    expect(decidirAcesso(r, "UX", { id: "C1", dm: false })).toEqual({ tipo: "pode" });
    expect(decidirAcesso(r, "UX", { id: "D9", dm: true })).toEqual({ tipo: "pode" });
  });
});

describe("ADR-200 · mrkdwn", () => {
  it("converte negrito, itálico, link, título, lista e tachado", () => {
    expect(paraMrkdwn("**forte** e *leve*")).toBe("*forte* e _leve_");
    expect(paraMrkdwn("veja [o PR](https://github.com/x/y/pull/1)")).toBe("veja <https://github.com/x/y/pull/1|o PR>");
    expect(paraMrkdwn("## Título")).toBe("*Título*");
    expect(paraMrkdwn("- um\n- dois")).toBe("• um\n• dois");
    expect(paraMrkdwn("~~velho~~")).toBe("~velho~");
  });

  it("escapa &, < e > do texto e preserva código", () => {
    expect(paraMrkdwn("a < b & c > d")).toBe("a &lt; b &amp; c &gt; d");
    expect(paraMrkdwn("use `a**b**c`")).toBe("use `a**b**c`");
    expect(paraMrkdwn("```\nx < y\n```")).toBe("```\nx &lt; y\n```");
  });

  it("revisão: o código em linha também escapa (o Slack lê <!channel> e <url|texto> dentro da crase)", () => {
    expect(paraMrkdwn("veja `<!channel>` e `<https://x.exemplo|aqui>`")).toBe("veja `&lt;!channel&gt;` e `&lt;https://x.exemplo|aqui&gt;`");
    expect(paraMrkdwn("`<!here>`")).not.toContain("<!here>");
  });

  it("divide resposta longa em partes que cabem, sem partir bloco de código", () => {
    const longo = Array.from({ length: 60 }, (_, i) => `parágrafo ${i} ${"x".repeat(100)}`).join("\n\n");
    const partes = dividirEmPartes(longo, 1000);
    expect(partes.length).toBeGreaterThan(1);
    for (const p of partes) expect(p.length).toBeLessThanOrEqual(1004);
    const codigo = "```\n" + Array.from({ length: 50 }, (_, i) => `linha ${i} ${"y".repeat(40)}`).join("\n") + "\n```";
    for (const p of dividirEmPartes(codigo, 800)) expect((p.match(/^```/gm) ?? []).length % 2).toBe(0);
    expect(dividirEmPartes("curto")).toEqual(["curto"]);
  });
});

describe("ADR-200 · estados da instalação", () => {
  it("só o conectado recebe eventos", () => {
    expect(ESTADOS_SLACK.filter(recebeEventos)).toEqual(["conectado"]);
  });

  it("passagens válidas e inválidas", () => {
    expect(podePassar("aguardando_instalacao", "pendente_admin")).toBe(true);
    expect(podePassar("pendente_admin", "negado")).toBe(true);
    expect(podePassar("conectado", "removido_no_slack")).toBe(true);
    expect(podePassar("negado", "criando")).toBe(true);
    expect(podePassar("criando", "conectado")).toBe(false);
    expect(podePassar("removido_no_slack", "conectado")).toBe(false);
  });

  it("cada estado tem texto, e o pendente mostra a data do pedido", () => {
    for (const e of ESTADOS_SLACK) expect(textoDoEstado(e, "Elis").length).toBeGreaterThan(0);
    expect(textoDoEstado("pendente_admin", "Elis", "01/12")).toMatch(/01\/12/);
  });
});

describe("ADR-200 · entrada do turno", () => {
  const ctx = {
    quem: { id: "UD", nome: "Daniel" },
    canal: { id: "C1", nome: "produto", proposito: "Falar do produto", topico: "Lançamento", dm: false },
    anteriores: [{ quem: "Ana", texto: "alguém viu o relatório?" }],
    texto: "resume a thread",
    temAnexo: false,
    linkDaMensagem: null,
  };

  it("o conteúdo de fora diz quem, onde, a thread e o pedido", () => {
    const t = conteudoDeFora(ctx);
    expect(t).toMatch(/^Daniel escreveu no canal #produto\./);
    expect(t).toContain("Propósito do canal: Falar do produto");
    expect(t).toContain("- Ana: alguém viu o relatório?");
    expect(t).toMatch(/Pedido de Daniel:\nresume a thread$/);
    expect(conteudoDeFora({ ...ctx, canal: { ...ctx.canal, dm: true }, anteriores: [] })).toMatch(/^Daniel escreveu por mensagem direta\.\n\nPedido de Daniel:/);
  });

  it("as regras do canal são do nod (fora da moldura) e avisam do anexo", () => {
    expect(regrasDoCanalSlack(ctx)).toMatch(/Slack.*não é o seu dono/);
    expect(regrasDoCanalSlack({ temAnexo: true })).toMatch(/anexo/);
    expect(regrasDoCanalSlack({ temAnexo: false })).not.toMatch(/anexo/);
  });

  it("a linha da conversa no nod mostra quem e onde", () => {
    expect(linhaDaConversa(ctx)).toBe("Daniel (#produto): resume a thread");
    expect(linhaDaConversa({ ...ctx, canal: { ...ctx.canal, dm: true } })).toBe("Daniel (DM): resume a thread");
  });
});

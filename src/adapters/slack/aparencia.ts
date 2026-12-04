import type { ChavesDoTenant } from "../cofre/chaves-do-tenant.ts";
import type { Agente } from "../../contracts/agente.ts";
import type { ClienteSlack } from "../../contracts/cliente-slack.ts";
import { ErroSlack } from "./erro.ts";
import { pixelsDoIcone, LADO_PADRAO_ICONE } from "../../domain/slack/icone.ts";
import { aparenciaNoSlack, manifestoComAparencia } from "../../domain/slack/manifesto.ts";
import { log } from "../../obs/log.ts";
import { codificarPng } from "../../services/png.ts";
import type { Escopo } from "../../shared/types.ts";
import type { Deps } from "../../use-cases/tipos.ts";
import { tokenDeConfiguracao } from "../../use-cases/slack/segredos.ts";

/**
 * ADA-341: o app do Slack de um bot com a cara de agora dele no nod: o ícone (o personagem, com a forma e a cor) pelo
 * `apps.icon.set` e o nome, o título e a descrição pelo manifesto. Roda fora da transação (fala com o Slack) e nunca
 * derruba quem chamou: falhou, fica no log e o app segue como estava.
 *
 * Quem chama: o "Levar ao Slack" logo depois de criar o app, o "Atualizar no Slack" e o efeito depois do commit de toda
 * mudança de perfil (`slack_aparencia`, de registrarVersaoDoPerfil), atrás da flag `canal.slack`. E o `garantir`, quando
 * a dona abre o painel do Slack do bot: o app instalado antes desta mudança (ou cujo envio falhou) recebe a foto e os
 * textos sem reinstalar; uma vez por aparência por processo (o `apps.icon.set` é Tier 2).
 */
export type DepsAparencia = {
  dentro<T>(escopo: Escopo, fn: (d: Deps) => Promise<T>): Promise<T>;
  chaves: ChavesDoTenant;
  cliente: ClienteSlack;
  agora(): number;
  ligadoPara(escopo: Escopo): boolean;
};

export function pngDoIcone(a: Pick<Agente, "forma" | "cor">): Uint8Array {
  return codificarPng(pixelsDoIcone(a, LADO_PADRAO_ICONE), LADO_PADRAO_ICONE, LADO_PADRAO_ICONE);
}

/** Só o ícone, com um token de configuração já em mãos (o levar e o atualizar). Devolve se entrou. */
export async function enviarIcone(cliente: ClienteSlack, tokenConfig: string, appId: string, a: Pick<Agente, "id" | "forma" | "cor">): Promise<boolean> {
  try {
    await cliente.definirIcone(tokenConfig, appId, pngDoIcone(a));
    return true;
  } catch (e) {
    log("aviso", "slack_icone_falhou", { agente_id: a.id, causa: e instanceof ErroSlack ? e.codigo : (e as Error).name });
    return false;
  }
}

/** O que, mudando, pede reenvio: a foto (forma e cor) e os textos. */
function chaveDaAparencia(a: Pick<Agente, "forma" | "cor" | "nome" | "titulo" | "descricao">): string {
  return JSON.stringify([a.forma, a.cor, a.nome, a.titulo, a.descricao]);
}

export function criarAparenciaNoSlack(deps: DepsAparencia) {
  /** Por app do Slack: a aparência que já foi inteira (ícone e textos) neste processo. */
  const enviadas = new Map<string, string>();

  async function sincronizar(escopo: Escopo, agenteId: string, mudou: { icone: boolean; textos: boolean }, soSeMudou = false): Promise<void> {
    if (!deps.ligadoPara(escopo) || (!mudou.icone && !mudou.textos)) return;
    const alvo = await deps.dentro(escopo, async (d) => {
      const agente = await d.repos.agentes.buscar(agenteId);
      if (!agente || agente.excluidoEm || agente.ownerId !== escopo.pessoaId) return null;
      const app = await d.repos.slack.appVivoDoAgente(agenteId);
      // Só o app que existe no Slack (tem appId) e não está sendo criado nem removido.
      if (!app?.appId || app.estado === "criando" || app.estado === "removido_no_slack") return null;
      if (soSeMudou && enviadas.get(app.appId) === chaveDaAparencia(agente)) return null;
      const config = await tokenDeConfiguracao({ repos: d.repos, escopo, agora: deps.agora }, deps.chaves, deps.cliente);
      return { agente, appId: app.appId, config };
    });
    if (!alvo) return;
    const { agente, appId, config } = alvo;
    const chave = chaveDaAparencia(agente);
    if (soSeMudou && enviadas.get(appId) === chave) return;
    if (mudou.textos) {
      const atual = await deps.cliente.exportarManifesto(config, appId);
      await deps.cliente.atualizarApp(config, appId, manifestoComAparencia(atual, aparenciaNoSlack(agente)));
    }
    const iconeFoi = mudou.icone ? await enviarIcone(deps.cliente, config, appId, agente) : true;
    if (mudou.textos && mudou.icone && iconeFoi) enviadas.set(appId, chave);
    else enviadas.delete(appId);
  }

  const registrarFalha = (agenteId: string) => (e: unknown) => {
    log("aviso", "slack_aparencia_falhou", { agente_id: agenteId, causa: e instanceof ErroSlack ? e.codigo : (e as Error).name });
  };

  return {
    /** O perfil mudou: manda o que mudou. */
    sincronizar: (escopo: Escopo, agenteId: string, mudou: { icone: boolean; textos: boolean }): Promise<void> =>
      sincronizar(escopo, agenteId, mudou).catch(registrarFalha(agenteId)),
    /** A dona abriu o painel: manda tudo, a não ser que esta aparência já tenha ido neste processo. */
    garantir: (escopo: Escopo, agenteId: string): Promise<void> =>
      sincronizar(escopo, agenteId, { icone: true, textos: true }, true).catch(registrarFalha(agenteId)),
  };
}

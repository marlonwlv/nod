import type { RuntimeEvent } from "../contracts/evento.ts";
import type { CasoNod } from "../contracts/servicos.ts";
import { ErroDeDominio } from "../domain/erro.ts";
import { avaliarVigia, entradaDaVigia, juntarMudancas, LIMITE_SO_COMENTARIO, prDaUrl, VIGIA_PRAZO_MS, type FimDaEntrega, type FimDaVigia, type LeituraPrVigiado, type MudancaVigia } from "../domain/pr-vigiado.ts";
import { ehVoltaDoFundo } from "../domain/cota-da-ia.ts";
import { log } from "../obs/log.ts";
import type { AlvoVigia, PrVigiado } from "../repositories/prs-vigiados.repo.ts";
import { enfileirarVolta, origemDaVolta } from "./me-chame-as.ts";
import type { CasoDeUso, Deps } from "./tipos.ts";
import { sincronizarTrabalho } from "./trabalhos.ts";

/**
 * O PR vigiado (definido em 2026-12-09, XUM-45, o modelo do T3 Code aprovado pelo Marlon). `vigiar_pr` grava a vigia da
 * task (ou da conversa do bot, sem task) e o turno encerra; o laço de fundo (src/adapters/fundo/prs-vigiados.ts) lê os
 * PRs e chama `processarPrsVigiados` no escopo de cada pessoa. Quando algo muda, o último turno da task volta na mesma
 * sessão com o que mudou (a volta pelo fato, que não conta no alarme de três voltas sem novidade); se um turno da task
 * ainda roda, o que mudou fica guardado e sai na volta seguinte do laço.
 */

const alvoDe = (t: { agenteId: string; trabalhoId?: string | null; conversaId: string }): AlvoVigia => ({ agenteId: t.agenteId, trabalhoId: t.trabalhoId ?? null, conversaId: t.conversaId });
/**
 * definido em 2026-12-09 (revisão do PR #505): por quanto tempo o PR que a credencial não leu (`sem_acesso`) fica recusado
 * na mesma task ou conversa. Sem isso, vigiar de novo dava outra volta "não consigo ler" a cada 30 s, fora do alarme de
 * três voltas (a volta da vigia é pelo fato). Um dia cobre a sessão de trabalho; depois a credencial pode ter mudado.
 */
const SEM_ACESSO_RECUSA_MS = 24 * 60 * 60_000;

export const vigiarPr: CasoNod<Deps, "vigiar_pr"> = async (deps, input) => {
  const turno = await deps.repos.turnos.buscarTravado(input.turnoId);
  if (!turno || turno.agenteId !== input.agenteId) throw new ErroDeDominio("nao_permitido", { cause: "turno de outro bot" });
  if (deps.vigiaDePr?.has(deps.escopo.tenantId.toLowerCase()) !== true) {
    return { data: { ok: false, erro: "sem_vigia", instrucao: "O Nod não lê os PRs do GitHub nesta conta. Para esperar a CI, use esperar_comando com gh pr checks <n> --watch -R dono/repo e encerre o turno." } };
  }
  const pr = prDaUrl(input.pr_url);
  if (!pr) return { data: { ok: false, erro: "pr_invalido", instrucao: "Passe a URL de um PR do GitHub: https://github.com/dono/repo/pull/N." } };
  if (turno.estado !== "despachando" || turno.pararSolicitadoEm !== null) return { data: { ok: false, erro: "turno_parado", instrucao: "A pessoa parou este trabalho. Não vigie o PR: encerre o turno." } };
  const trabalho = turno.trabalhoId ? await deps.repos.trabalhos.buscar(turno.trabalhoId) : null;
  if (trabalho?.estado === "parado") return { data: { ok: false, erro: "task_fechada", instrucao: "Esta task foi parada pela pessoa. Não vigie o PR: encerre o turno." } };
  if (await deps.repos.prsVigiados.semAcessoDesde(alvoDe(turno), pr, deps.agora() - SEM_ACESSO_RECUSA_MS)) {
    return { data: { ok: false, erro: "sem_acesso", instrucao: `O Nod não consegue ler ${pr.url} com a credencial do servidor. Confira a URL; para esperar a CI, use esperar_comando com gh pr checks ${pr.numero} --watch -R ${pr.repo} e encerre o turno.` } };
  }
  const motivo = input.motivo.trim().replace(/\s+/g, " ").slice(0, 300);
  const { vigia, nova } = await deps.repos.prsVigiados.vigiar({ ...alvoDe(turno), turnoRaizId: origemDaVolta(turno), url: pr.url, repo: pr.repo, numero: pr.numero, ate: input.ate ?? "checks", motivo: motivo || "o PR", }, deps.agora());
  log("info", "pr_vigiado", { vigia_id: vigia.id, turno_id: turno.id, trabalho_id: turno.trabalhoId ?? null, nova });
  return {
    data: {
      ok: true,
      vigia_id: vigia.id,
      nova,
      instrucao: `Combinado: o Nod vigia ${pr.url} — a CI, o conflito com a base, o merge e os reviews e comentários de outras pessoas — e você volta sozinho nesta mesma sessão quando algo mudar, mesmo depois de um push. Não rode gh pr checks --watch nem fique checando: termine o que falta, diga em uma frase o que vai esperar e encerre o turno. Ao devolver o trabalho à pessoa, chame parar_de_vigiar_pr.`,
    },
  };
};

export const pararDeVigiarPr: CasoNod<Deps, "parar_de_vigiar_pr"> = async (deps, input) => {
  const turno = await deps.repos.turnos.buscar(input.turnoId);
  if (!turno || turno.agenteId !== input.agenteId) throw new ErroDeDominio("nao_permitido", { cause: "turno de outro bot" });
  const pr = input.pr_url === undefined ? undefined : prDaUrl(input.pr_url);
  if (pr === null) return { data: { ok: false, erro: "pr_invalido", instrucao: "Passe a URL de um PR do GitHub (https://github.com/dono/repo/pull/N), ou nada para parar todos." } };
  const paradas = await deps.repos.prsVigiados.pararDoAlvo(alvoDe(turno), deps.agora(), pr);
  const events = turno.trabalhoId ? await sincronizarTrabalho(deps, turno.trabalhoId) : [];
  return {
    data: { ok: true, paradas: paradas.length, instrucao: paradas.length === 0 ? "Nenhum PR era vigiado aqui." : `Pronto: ${paradas.length === 1 ? "o PR deixou" : `${paradas.length} PRs deixaram`} de ser vigiado${paradas.length === 1 ? "" : "s"}. O Nod não te chama mais por ${paradas.length === 1 ? "ele" : "eles"}.` },
    events,
  };
};

/** As vigias ativas da pessoa, para o laço saber o que ler (o PR que várias vigiam é lido uma vez). */
export const listarPrsVigiados: CasoDeUso<Record<string, never>, { url: string; repo: string; numero: number }[]> = async (deps) => {
  const ativas = await deps.repos.prsVigiados.ativas();
  return { data: ativas.map((v) => ({ url: v.url, repo: v.repo, numero: v.numero })) };
};

/**
 * Revisão do PR #505: o laço não lê mais a conta (NOD_PRS_VIGIADOS=0, o tenant saiu da trava, a credencial saiu do
 * servidor). Sem quem as leia, as vigias não acabam nem pelo prazo e a task que elas seguram fica "esperando" para
 * sempre. O boot encerra as desta pessoa e solta as tasks, em silêncio (acordar todos os bots junto, logo depois de a
 * operação desligar o laço, seria o contrário do que ela pediu).
 */
export const encerrarVigiasDesligadas: CasoDeUso<Record<string, never>, { encerradas: number }> = async (deps) => {
  const agora = deps.agora();
  const events: RuntimeEvent[] = [];
  let encerradas = 0;
  for (const v of await deps.repos.prsVigiados.ativas()) {
    if (!(await deps.repos.prsVigiados.encerrar(v.id, "desligada", agora))) continue;
    encerradas++;
    if (v.trabalhoId) events.push(...(await sincronizarTrabalho(deps, v.trabalhoId)));
  }
  if (encerradas > 0) log("info", "prs_vigiados_desligados", { encerradas });
  return { data: { encerradas }, events };
};

export type ResultadoVigias = { lidas: number; acordadas: number; guardadas: number; encerradas: number };

/**
 * Uma volta do laço no escopo da pessoa: `leituras` traz cada PR lido (url → leitura; null = o PR não veio, e a vigia
 * espera a próxima). Para cada vigia ativa: avalia, grava e, havendo mudança, entrega.
 *
 * `lidasEm` (revisão do PR #505): quando as leituras começaram. Na troca de cor do deploy, as duas cores rodam o laço por
 * alguns segundos; a que leu antes pode gravar depois e voltar a vigia ao passado (a CI "rodando" de novo, o head velho
 * como push novo), e a CI seguinte contava duas vezes. A vigia gravada depois desse instante fica com o que tem: a leitura
 * é mais velha que ela, e a próxima volta do laço lê de novo.
 */
export const processarPrsVigiados: CasoDeUso<{ leituras: ReadonlyMap<string, LeituraPrVigiado | null>; lidasEm?: number }, ResultadoVigias> = async (deps, input) => {
  const r: ResultadoVigias = { lidas: 0, acordadas: 0, guardadas: 0, encerradas: 0 };
  const events: RuntimeEvent[] = [];
  const agora = deps.agora();
  for (const ativa of await deps.repos.prsVigiados.ativas()) {
    const v = await deps.repos.prsVigiados.buscarTravado(ativa.id);
    if (!v) continue;
    if (input.lidasEm !== undefined && v.lidoEm !== null && v.lidoEm >= input.lidasEm) continue;
    // A task parada pela pessoa leva a vigia junto, em silêncio.
    const trabalho = v.trabalhoId ? await deps.repos.trabalhos.buscar(v.trabalhoId) : null;
    if (trabalho?.estado === "parado") {
      await deps.repos.prsVigiados.encerrar(v.id, "task_parada", agora);
      r.encerradas++;
      continue;
    }
    const leitura = input.leituras.get(v.url);
    // Revisão do PR #505: a primeira leitura não trouxe o PR (null = NOT_FOUND: não existe, número errado, repo fora da
    // credencial). Sem isso a vigia ficava calada 7 dias e a task, presa como esperando. Acaba avisando o bot, que pode
    // esperar pelo gh da máquina (esperar_comando). Depois de uma leitura boa, o null espera a próxima, como a falha.
    if (leitura === null && v.vigia.linhaBase) {
      if (!(await entregar(deps, v, [], "sem_acesso", events))) continue;
      await deps.repos.prsVigiados.encerrar(v.id, "sem_acesso", agora);
      r.encerradas++;
      log("aviso", "pr_vigiado_sem_acesso", { vigia_id: v.id });
      if (v.trabalhoId) events.push(...(await sincronizarTrabalho(deps, v.trabalhoId)));
      continue;
    }
    if (leitura === undefined || leitura === null) {
      // Sem leitura nova, só o prazo e o que ficou guardado andam.
      const guardado = v.novidades ?? [];
      const soNaEntrega = v.vigia.soComentario + (soComentarios(guardado) ? 1 : 0);
      const fimGuardado = fimDasMudancas(guardado, soNaEntrega) ?? (guardado.length === 0 && agora - v.mudouEm >= VIGIA_PRAZO_MS ? "prazo" : null);
      if (guardado.length === 0 && fimGuardado === null) continue;
      if (!(await entregar(deps, v, guardado, fimGuardado, events))) continue;
      await deps.repos.prsVigiados.definirNovidades(v.id, null, soNaEntrega);
      if (guardado.length > 0) r.acordadas++;
      if (fimGuardado !== null) {
        await deps.repos.prsVigiados.encerrar(v.id, fimGuardado, agora);
        r.encerradas++;
        if (v.trabalhoId) events.push(...(await sincronizarTrabalho(deps, v.trabalhoId)));
      }
      continue;
    }
    r.lidas++;
    const a = avaliarVigia(v.vigia, leitura);
    const mudancas = juntarMudancas(v.novidades ?? [], a.mudancas);
    // Revisão do PR #505: o freio do T3 conta ACORDADAS. avaliarVigia soma esta leitura; guardada (turno vivo), ela não
    // conta, e a entrega do que juntou conta uma vez (senão 10 comentários lidos durante um turno longo esgotavam a vigia
    // numa acordada só). A conta zerada por progresso (CI, push, conflito) fica zerada.
    const semEsta = a.proximo.soComentario - (soComentarios(a.mudancas) ? 1 : 0);
    const soNaEntrega = semEsta + (soComentarios(mudancas) ? 1 : 0);
    const fimPrazo = mudancas.length === 0 && a.mudancas.length === 0 && agora - v.mudouEm >= VIGIA_PRAZO_MS;
    const fim: FimDaEntrega | null = (a.fim === "esgotou" ? null : a.fim) ?? fimDasMudancas(mudancas, soNaEntrega) ?? (fimPrazo ? "prazo" : null);
    const entregue = mudancas.length > 0 || fim !== null ? await entregar(deps, v, mudancas, fim, events) : true;
    const proximo = { ...a.proximo, soComentario: entregue ? soNaEntrega : semEsta };
    await deps.repos.prsVigiados.gravarLeitura(v.id, { vigia: proximo, segura: a.segura, novidades: entregue ? null : mudancas, agora, mudou: a.mudancas.length > 0 });
    if (!entregue) {
      r.guardadas++;
      continue;
    }
    if (mudancas.length > 0) r.acordadas++;
    if (fim !== null) {
      await deps.repos.prsVigiados.encerrar(v.id, fim, agora);
      r.encerradas++;
    }
    // A vigia que deixou de segurar (a CI terminou) solta a task; a que passou a segurar a prende.
    if (v.trabalhoId && (a.segura !== v.segura || fim !== null)) events.push(...(await sincronizarTrabalho(deps, v.trabalhoId)));
  }
  return { data: r, events };
};

/**
 * Entrega o que mudou ao último turno da task (ou da conversa do bot): false = um turno da cadeia ainda roda ou espera na
 * fila (fica guardado para a próxima volta do laço). A volta que dorme (me_chame_as) leva o texto e acorda agora; senão
 * nasce uma volta nova, que reabre a task terminada. As duas contam como fato (fora do alarme de três voltas) e, com
 * comentário de fora no texto, nascem contaminadas (ADR-062).
 */
async function entregar(deps: Deps, v: PrVigiado, mudancas: readonly MudancaVigia[], fim: FimDaEntrega | null, events: RuntimeEvent[]): Promise<boolean> {
  const agora = deps.agora();
  const ultimoId = await deps.repos.prsVigiados.ultimoTurno(alvoDe(v));
  const ultimo = ultimoId ? await deps.repos.turnos.buscar(ultimoId) : null;
  if (!ultimo) return true; // a conversa sumiu: nada a acordar (a vigia segue o fim dela)
  const texto = entradaDaVigia({ url: v.url, motivo: v.motivo, mudancas, fim });
  const deFora = mudancas.some((m) => m.tipo === "comentarios" || (m.tipo === "ci_falhou" && m.deFora === true));
  if (ultimo.estado === "despachando") return false;
  if (ultimo.estado === "pendente") {
    // A volta que dorme leva o que mudou; a que já vai rodar (ou o turno na fila) recebe na próxima volta do laço.
    if (ultimo.acordarEm == null || ultimo.acordarEm <= agora) return false;
    // Revisão do PR #505: só a volta que o bot marcou. A fala da pessoa adiada pela cota (origem conversa) e a volta que o
    // nod marcou para o fundo (cota, nova tentativa) também dormem com acordar_em: levar o texto nelas furava a espera da
    // conta e punha "[nod]" na frente do que a pessoa disse. Ficam; o guardado sai depois que elas rodarem.
    if (ultimo.origem !== "retomada" || ehVoltaDoFundo(ultimo.entradaTexto)) return false;
    if (!(await deps.repos.prsVigiados.acordarVoltaComTexto(ultimo.id, texto, agora))) return false;
    if (deFora) await deps.repos.turnos.contaminar(ultimo.id, agora);
    log("info", "pr_vigiado_acordou", { vigia_id: v.id, turno_id: ultimo.id, jeito: "volta_dormindo", fim });
    if (v.trabalhoId) events.push(...(await sincronizarTrabalho(deps, v.trabalhoId)));
    return true;
  }
  const res = await enfileirarVolta(deps, ultimo, { acordarEm: agora, entradaTexto: texto, motivo: v.motivo, daVigia: true });
  if (!res) return true; // a task fechou: não há volta
  events.push(...res.events);
  if (res.volta) {
    await deps.repos.turnos.marcarVoltaPorFato(res.volta.id, agora);
    if (deFora) await deps.repos.turnos.contaminar(res.volta.id, agora);
    log("info", "pr_vigiado_acordou", { vigia_id: v.id, turno_id: res.volta.id, jeito: "volta_nova", fim });
  }
  if (v.trabalhoId) events.push(...(await sincronizarTrabalho(deps, v.trabalhoId)));
  return true;
}

const soComentarios = (ms: readonly MudancaVigia[]): boolean => ms.length > 0 && ms.every((m) => m.tipo === "comentarios");

/** O fim que ficou guardado com as mudanças (a entrega esperou um turno vivo): o merge, o fechamento ou o freio. */
function fimDasMudancas(mudancas: readonly MudancaVigia[], soComentario: number): FimDaVigia | null {
  if (mudancas.some((m) => m.tipo === "mergeado")) return "mergeado";
  if (mudancas.some((m) => m.tipo === "fechado")) return "fechado";
  return soComentarios(mudancas) && soComentario >= LIMITE_SO_COMENTARIO ? "esgotou" : null;
}

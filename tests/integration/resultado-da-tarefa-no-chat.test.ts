import { createHash, randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import type { ResultadoTurno, Turno } from "../../src/contracts/turno.ts";
import { ANEXOS_NO_RETORNO } from "../../src/domain/retorno-do-lote.ts";
import { lerAnexo } from "../../src/use-cases/anexos.ts";
import { publicarArtefato } from "../../src/use-cases/artefatos.ts";
import { assentarTurno } from "../../src/use-cases/assentar-turno.ts";
import { lerConversa } from "../../src/use-cases/enviar-mensagem.ts";
import { refazerRetornoDoLote } from "../../src/use-cases/fechar-lote.ts";
import { abrirFrentes, devolverResumo } from "../../src/use-cases/frentes.ts";
import { receberMidiaDoBot } from "../../src/use-cases/midia-do-bot.ts";
import { sincronizarTrabalho } from "../../src/use-cases/trabalhos.ts";
import { contexto, depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa, autoriaAgente } from "../helpers/fabricas.ts";
import { PESSOA_MARLON, TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { depsSobre as depsL5, servicosDeTeste } from "../helpers/l5.ts";
import { withRollback } from "../helpers/with-rollback.ts";

/**
 * XUM-88 (13/12): a tarefa aberta por um pedido no chat anexa o resultado (PDF, imagem, artefato) dentro dela; o chat
 * recebia só "Entregue · Ver" e a fala do bot dizendo "está anexado acima", sem anexo. Agora o retorno do lote leva a lista
 * ao bot e o servidor prende os MESMOS anexos (sem copiar os bytes) à fala que fecha o pedido; o artefato ganha a linha no
 * chat. Cada arquivo aparece uma vez, mesmo que o bot o anexe de novo ou duas tarefas entreguem os mesmos bytes.
 */
const MARLON = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_MARLON };
const SINAIS = { attempted: true, rejected: false, promptSubmitted: true, producedOutput: true };
const sucesso: ResultadoTurno = { desfecho: "sucesso", texto: "ok", sessaoCli: null, sinais: SINAIS, custoUsd: 0, tokens: { entrada: 1, saida: 1, cacheLeitura: 0, cacheCriacao: 0 }, ferramentasChamadas: [], negacoesPermissao: [] };
const limite = (voltaEm: number): ResultadoTurno => ({
  desfecho: "falha", motivoFalha: "limite_do_plano", limiteVoltaEm: voltaEm, erroCru: "Claude AI usage limit reached", texto: "", sessaoCli: null, custoUsd: 0, sinais: { ...SINAIS, producedOutput: false },
  tokens: { entrada: 0, saida: 0, cacheLeitura: 0, cacheCriacao: 0 }, ferramentasChamadas: [], negacoesPermissao: [],
});
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a5c00000000049454e44ae426082", "hex");
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

type Trx = Parameters<Parameters<typeof withRollback>[1]>[0];
async function montar(trx: Trx, origem: "conversa" | "rotina" = "conversa") {
  const ada = await agenteComConversa(trx, MARLON, { nome: "Ada" });
  const { deps, repos } = depsSobre(trx, MARLON);
  const maquina = randomUUID();
  const dono = (await repos.turnos.enfileirar({ executor: "catcher", conversaId: ada.conversaId, agenteId: ada.agenteId, origem, prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "faça o ofício ilustrado e a capa", entradaConfianca: "confiavel", modelo: "sonnet", harness: "claude-cli" }))!;
  const abrir = async (titulos: string[], avisarACadaUma = false) => {
    const r = await abrirFrentes(deps, { ...contexto(dono.agenteId, dono.conversaId, dono.id), frentes: titulos.map((titulo) => ({ titulo, pedido: `Faça: ${titulo}` })), avisar_a_cada_uma: avisarACadaUma });
    if (!r.data.ok) throw new Error(`deveria abrir: ${r.data.instrucao}`);
    await repos.turnos.assentar(dono.id, { estado: "concluido" });
    return r.data.frentes.map((f) => f.trabalho_id);
  };
  const turnoDa = async (trabalhoId: string) => (await repos.turnos.doTrabalho(trabalhoId))[0]!;
  /** O bot da frente anexa um arquivo e a fala final dela o leva (como o assentar faz). */
  const anexarNaFrente = async (trabalhoId: string, nome: string, bytes: Buffer, mime: "application/pdf" | "image/png") => {
    const t = await turnoDa(trabalhoId);
    const a = await repos.anexos.criarDoBot({ conversaId: ada.conversaId, turnoId: t.id, machineId: null, nome, mime, conteudo: bytes, tamanho: bytes.length, semBytes: false, caminhoRelativo: `Ada/${nome}`, sha256: sha(bytes) });
    return a!.anexo.id;
  };
  const terminar = async (trabalhoId: string, feito: string) => {
    const t = await turnoDa(trabalhoId);
    await devolverResumo(deps, { ...contexto(t.agenteId, t.conversaId, t.id), feito });
    const fala = await repos.mensagens.criar({ conversaId: ada.conversaId, turnoId: t.id, autoria: autoriaAgente(ada.agenteId, PESSOA_MARLON), kind: "texto", texto: "Pronto, segue anexado.", confianca: "confiavel" });
    await repos.anexos.prenderDoTurno(t.id, fala!.id);
    await repos.turnos.assentar(t.id, { estado: "concluido" });
    await sincronizarTrabalho(deps, trabalhoId);
    return fala!;
  };
  const retornoDe = async () => (await repos.turnos.listarDaConversa(ada.conversaId, 500)).filter((t) => t.origem === "retomada" && t.retomaTurnoId === dono.id);
  const despachar = async (turnoId: string) => {
    await repos.turnos.reivindicar({ machineId: maquina, agora: Date.now() });
    expect((await repos.turnos.buscar(turnoId))?.estado).toBe("despachando");
  };
  const assentar = (t: Turno, texto: string) => assentarTurno(deps, { turnoId: t.id, machineId: maquina, seqLocal: 1, fala: { tipo: "texto", texto }, resultado: sucesso, executor: "local", harness: "claude-cli" });
  const totalDeAnexos = async () => (await trx<{ n: number }[]>`select count(*)::int as n from anexos where conversa_id = ${ada.conversaId}`)[0]!.n;
  return { ada, deps, repos, dono, maquina, abrir, turnoDa, anexarNaFrente, terminar, retornoDe, despachar, assentar, totalDeAnexos };
}

describeIntegracao("XUM-88: o resultado da tarefa aberta pelo chat volta ao chat", () => {
  it("o PDF e a imagem das tarefas chegam à fala que fecha o pedido: os mesmos anexos, uma vez cada, abrindo na conversa; o artefato fica no chat uma vez", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const [oficio, capa] = await m.abrir(["Ofício ilustrado", "Capa"]);
      const pdf = await m.anexarNaFrente(oficio!, "oficio-ilustrado.pdf", PDF, "application/pdf");
      // A outra tarefa entrega os mesmos bytes do PDF (aparece uma vez só) e uma imagem.
      await m.anexarNaFrente(capa!, "copia.pdf", PDF, "application/pdf");
      const png = await m.anexarNaFrente(capa!, "capa.png", PNG, "image/png");
      const tCapa = await m.turnoDa(capa!);
      const art = await publicarArtefato(m.deps, { ...contexto(m.ada.agenteId, m.ada.conversaId, tCapa.id), titulo: "Checklist do ofício", html: "<p>ok</p>" });
      expect("erro" in art.data).toBe(false);
      const falaDaTarefa = await m.terminar(oficio!, "Ofício ilustrado pronto");
      await m.terminar(capa!, "Capa pronta");

      // O JSON que volta ao bot traz a lista de arquivos de cada tarefa e a instrução de não dizer "acima".
      const [retorno, ...mais] = await m.retornoDe();
      expect(mais).toHaveLength(0);
      expect(retorno!.entradaTexto).toContain(ANEXOS_NO_RETORNO);
      const json = JSON.parse(retorno!.entradaTexto.split("\n")[1]!) as { titulo: string; anexos?: unknown }[];
      expect(json.map((f) => [f.titulo, f.anexos])).toEqual([
        ["Ofício ilustrado", [{ nome: "oficio-ilustrado.pdf", tipo: "pdf" }]],
        ["Capa", [{ nome: "capa.png", tipo: "imagem" }]],
      ]);
      // Regression: ISSUE-001 — o artefato da tarefa aparecia DUAS vezes no chat principal (a linha da tarefa já é `chat`
      // e o fecho repetia outra no turno do retorno). Found by /qa on 2026-12-13 (QA do #559, visto no Chrome real).
      // O artefato que a tarefa publicou já está no chat principal (destino `chat`), uma linha só.
      const linhasDoArtefato = (await m.repos.mensagens.listarDaConversa(m.ada.conversaId, 500)).filter((x) => x.kind === "artefato");
      expect(linhasDoArtefato.map((x) => x.turnoId)).toEqual([tCapa.id]);
      const noChat = (await lerConversa(m.deps, { conversaId: m.ada.conversaId })).data.mensagens.filter((x) => x.kind === "artefato");
      expect(noChat.map((x) => [x.id, x.destino])).toEqual([[linhasDoArtefato[0]!.id, "chat"]]);

      // O bot do chat anexa de novo o mesmo PDF: recebe o id que já vai na fala dele, sem guardar os bytes de novo.
      await m.despachar(retorno!.id);
      const antes = await m.totalDeAnexos();
      const deNovo = await receberMidiaDoBot(m.deps, {
        plano: { turnoId: retorno!.id, conversaId: m.ada.conversaId, machineId: m.maquina, pastaDoBot: "Ada" },
        cabecalho: { nome: "oficio-ilustrado.pdf", caminhoRelativo: "Ada/oficio-ilustrado.pdf", sha256: sha(PDF), mime: "application/pdf" },
        conteudo: PDF,
        sha256Recebido: sha(PDF),
      });
      expect(deNovo.data).toMatchObject({ ok: true, id: pdf, novo: false });
      expect(await m.totalDeAnexos()).toBe(antes);

      const { data } = await m.assentar(retorno!, "Segue o ofício ilustrado, com a capa.");
      expect(data.mensagem?.anexos?.map((a) => a.id)).toEqual([pdf, png]);
      expect(await m.totalDeAnexos()).toBe(antes);

      // A leitura da conversa (o chat principal) mostra os anexos na fala do retorno, e a tarefa segue com os dela.
      const conversa = (await lerConversa(m.deps, { conversaId: m.ada.conversaId })).data.mensagens;
      expect(conversa.find((x) => x.id === data.mensagem!.id)?.anexos).toEqual([
        expect.objectContaining({ id: pdf, nome: "oficio-ilustrado.pdf", mime: "application/pdf", origem: "bot" }),
        expect.objectContaining({ id: png, nome: "capa.png", mime: "image/png", origem: "bot" }),
      ]);
      expect(conversa.find((x) => x.id === falaDaTarefa.id)?.anexos?.map((a) => a.id)).toEqual([pdf]);
      // O clique abre a mesma prévia: os bytes saem pela rota da conversa.
      expect((await lerAnexo(m.deps, { conversaId: m.ada.conversaId, anexoId: pdf })).data.bytes.equals(PDF)).toBe(true);
    });
  });

  it("o retorno que não escreve nada ganha a fala vazia só para levar os arquivos", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const [oficio] = await m.abrir(["Ofício ilustrado"]);
      const pdf = await m.anexarNaFrente(oficio!, "oficio.pdf", PDF, "application/pdf");
      await m.terminar(oficio!, "Pronto");
      const [retorno] = await m.retornoDe();
      await m.despachar(retorno!.id);
      const { data } = await m.assentar(retorno!, "");
      expect(data.mensagem).toMatchObject({ kind: "texto", texto: "", turnoId: retorno!.id });
      expect(data.mensagem?.anexos?.map((a) => a.id)).toEqual([pdf]);
    });
  });

  it("QA do #559: a fala do retorno que já traz os mesmos bytes não repete o arquivo; o anexo marcado para um retorno não troca de retorno", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const [oficio] = await m.abrir(["Ofício ilustrado"]);
      const pdf = await m.anexarNaFrente(oficio!, "oficio.pdf", PDF, "application/pdf");
      await m.terminar(oficio!, "Pronto");
      const [retorno] = await m.retornoDe();
      // A marca vale uma vez: outro turno não toma o anexo que já tem o seu retorno.
      expect(await m.repos.anexos.marcarParaORetorno([pdf], m.dono.id)).toEqual([]);
      expect(await m.repos.anexos.contarDoRetorno(retorno!.id)).toBe(1);
      // O turno do retorno já tem os mesmos bytes como mídia própria (gravada direto, sem passar pelo doBotPorSha).
      await m.despachar(retorno!.id);
      const proprio = (await m.repos.anexos.criarDoBot({ conversaId: m.ada.conversaId, turnoId: retorno!.id, machineId: null, nome: "oficio-de-novo.pdf", mime: "application/pdf", conteudo: PDF, tamanho: PDF.length, semBytes: false, caminhoRelativo: "Ada/oficio-de-novo.pdf", sha256: sha(PDF) }))!.anexo.id;
      const { data } = await m.assentar(retorno!, "Segue o ofício.");
      expect(data.mensagem?.anexos?.map((a) => a.id)).toEqual([proprio]);
    });
  });

  it("o anexo de outra conversa (o pedido feito numa sala abre as frentes na conversa do bot) não vai ao retorno", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const outra = await agenteComConversa(trx, MARLON, { nome: "Tuca" });
      const [oficio] = await m.abrir(["Ofício ilustrado"]);
      const t = await m.turnoDa(oficio!);
      await m.repos.anexos.criarDoBot({ conversaId: outra.conversaId, turnoId: t.id, machineId: null, nome: "fora.pdf", mime: "application/pdf", conteudo: PDF, tamanho: PDF.length, semBytes: false, caminhoRelativo: "Ada/fora.pdf", sha256: sha(PDF) });
      const fala = await m.repos.mensagens.criar({ conversaId: outra.conversaId, turnoId: t.id, autoria: autoriaAgente(m.ada.agenteId, PESSOA_MARLON), kind: "texto", texto: "fora", confianca: "confiavel" });
      await m.repos.anexos.prenderDoTurno(t.id, fala!.id);
      await m.terminar(oficio!, "Pronto");
      const [retorno] = await m.retornoDe();
      expect(retorno!.entradaTexto).not.toContain("fora.pdf");
      expect(await m.repos.anexos.contarDoRetorno(retorno!.id)).toBe(0);
    });
  });

  it("revisão: o retorno que bate no limite vira volta e os arquivos vão com ela (não ficam presos ao turno que caiu)", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      await trx`update agentes set harness = 'claude-cli', modelo = 'sonnet' where id = ${m.ada.agenteId}`;
      const l5 = depsL5(m.repos, MARLON, { services: servicosDeTeste({}), trx });
      const [oficio] = await m.abrir(["Ofício ilustrado"]);
      const pdf = await m.anexarNaFrente(oficio!, "oficio.pdf", PDF, "application/pdf");
      await m.terminar(oficio!, "Pronto");
      const [retorno] = await m.retornoDe();
      const lote = (await m.repos.frentes.loteDoRetorno(retorno!.id))!;
      // O retorno roda e bate no limite do Claude: o caminho do assentamento de verdade (aposLimiteNoFundo).
      await m.despachar(retorno!.id);
      const voltaEm = Date.now() + 3_600_000;
      const r = await assentarTurno(l5, { turnoId: retorno!.id, machineId: m.maquina, seqLocal: 1, fala: { tipo: "texto", texto: "" }, resultado: limite(voltaEm), executor: "local", harness: "claude-cli", prontosDaPessoa: ["claude-cli"] });
      expect(r.data.esperaDaCota).toBe("espera");
      // O turno que caiu não ganha uma fala vazia "parcial" só para levar o PDF.
      expect((await m.repos.mensagens.listarDaConversa(m.ada.conversaId, 500)).filter((x) => x.turnoId === retorno!.id && x.kind === "texto")).toEqual([]);
      const voltaId = (await m.repos.frentes.buscarLote(lote.id))!.retornoTurnoId!;
      expect(voltaId).not.toBe(retorno!.id);
      expect(await m.repos.anexos.contarDoRetorno(retorno!.id)).toBe(0);
      expect(await m.repos.anexos.contarDoRetorno(voltaId)).toBe(1);
      // A volta acorda, fala, e o PDF vai preso à fala dela.
      expect((await m.repos.turnos.reivindicar({ machineId: m.maquina, agora: voltaEm + 1 }))?.id).toBe(voltaId);
      const { data } = await m.assentar((await m.repos.turnos.buscar(voltaId))!, "Segue o ofício.");
      expect(data.mensagem?.anexos?.map((a) => a.id)).toEqual([pdf]);
    });
  });

  it("revisão: com avisar a cada uma, o mesmo arquivo de duas tarefas do pedido aparece uma vez só", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const [oficio, capa] = await m.abrir(["Ofício ilustrado", "Capa"], true);
      const pdf = await m.anexarNaFrente(oficio!, "oficio.pdf", PDF, "application/pdf");
      await m.anexarNaFrente(capa!, "copia.pdf", PDF, "application/pdf");
      const png = await m.anexarNaFrente(capa!, "capa.png", PNG, "image/png");
      await m.terminar(oficio!, "Ofício pronto");
      const [primeiro] = await m.retornoDe();
      expect(await m.repos.anexos.contarDoRetorno(primeiro!.id)).toBe(1);
      await m.terminar(capa!, "Capa pronta");
      const segundo = (await m.retornoDe()).find((t) => t.id !== primeiro!.id)!;
      expect(segundo).toBeTruthy();
      const json = JSON.parse(segundo.entradaTexto.split("\n")[1]!) as { anexos?: unknown }[];
      expect(json.map((f) => f.anexos)).toEqual([[{ nome: "capa.png", tipo: "imagem" }]]);
      expect(await m.repos.anexos.contarDoRetorno(segundo.id)).toBe(1);
      const ids = (await trx<{ id: string; retorno_turno_id: string | null }[]>`select id, retorno_turno_id from anexos where retorno_turno_id is not null order by criado_em, id`).map((l) => [l.id, l.retorno_turno_id]);
      expect(ids).toEqual([[pdf, primeiro!.id], [png, segundo.id]]);
    });
  });

  it("o retorno que caiu é refeito com os arquivos; uma tarefa aberta por rotina não muda", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const [oficio] = await m.abrir(["Ofício ilustrado"]);
      await m.anexarNaFrente(oficio!, "oficio.pdf", PDF, "application/pdf");
      await m.terminar(oficio!, "Pronto");
      const [retorno] = await m.retornoDe();
      expect(await m.repos.anexos.contarDoRetorno(retorno!.id)).toBe(1);
      await m.repos.turnos.interromper(retorno!.id, "sem_progresso");
      await refazerRetornoDoLote(m.deps, (await m.repos.turnos.buscar(retorno!.id))!);
      const copia = (await m.retornoDe()).find((t) => t.id !== retorno!.id);
      expect(copia).toBeTruthy();
      expect(await m.repos.anexos.contarDoRetorno(retorno!.id)).toBe(0);
      expect(await m.repos.anexos.contarDoRetorno(copia!.id)).toBe(1);
    });
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx, "rotina");
      const [oficio] = await m.abrir(["Relatório da rotina"]);
      await m.anexarNaFrente(oficio!, "relatorio.pdf", PDF, "application/pdf");
      await m.terminar(oficio!, "Pronto");
      const [retorno] = await m.retornoDe();
      expect(retorno!.entradaTexto).not.toContain(ANEXOS_NO_RETORNO);
      expect(retorno!.entradaTexto).not.toContain("relatorio.pdf");
      expect(await m.repos.anexos.contarDoRetorno(retorno!.id)).toBe(0);
    });
  });
});

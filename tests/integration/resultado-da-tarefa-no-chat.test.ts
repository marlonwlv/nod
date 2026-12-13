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
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a5c00000000049454e44ae426082", "hex");
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

type Trx = Parameters<Parameters<typeof withRollback>[1]>[0];
async function montar(trx: Trx, origem: "conversa" | "rotina" = "conversa") {
  const ada = await agenteComConversa(trx, MARLON, { nome: "Ada" });
  const { deps, repos } = depsSobre(trx, MARLON);
  const maquina = randomUUID();
  const dono = (await repos.turnos.enfileirar({ executor: "catcher", conversaId: ada.conversaId, agenteId: ada.agenteId, origem, prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "faça o ofício ilustrado e a capa", entradaConfianca: "confiavel", modelo: "sonnet", harness: "claude-cli" }))!;
  const abrir = async (titulos: string[]) => {
    const r = await abrirFrentes(deps, { ...contexto(dono.agenteId, dono.conversaId, dono.id), frentes: titulos.map((titulo) => ({ titulo, pedido: `Faça: ${titulo}` })), avisar_a_cada_uma: false });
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
  it("o PDF, a imagem e o artefato das tarefas chegam à fala que fecha o pedido: os mesmos anexos, uma vez cada, abrindo na conversa", async () => {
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
      // O artefato da tarefa ganha a linha no chat, no turno do retorno (fora da tarefa), com o mesmo payload.
      const linhasDoArtefato = (await m.repos.mensagens.listarDaConversa(m.ada.conversaId, 500)).filter((x) => x.kind === "artefato");
      expect(linhasDoArtefato.map((x) => x.turnoId)).toEqual([tCapa.id, retorno!.id]);
      expect(linhasDoArtefato[1]!.payload).toEqual(linhasDoArtefato[0]!.payload);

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

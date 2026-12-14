import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { criarSeuChrome } from "../../src/adapters/navegador/seu-chrome.ts";
import { RECURSO_USAR_SEU_CHROME, SEU_CHROME_MAX } from "../../src/contracts/seu-chrome.ts";
import { vincularEscopo } from "../../src/db/tx.ts";
import { seuChromeRepo } from "../../src/repositories/seu-chrome.repo.ts";
import { cunharChaveMaquina } from "../../src/services/token-maquina.ts";
import type { Escopo } from "../../src/shared/types.ts";
import { db } from "../helpers/db.ts";
import { expectRejected } from "../helpers/expect-rejected.ts";
import { TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

/**
 * O Chrome da pessoa (0206, ADR-208): a tabela sob RLS e o pareamento da extensão de ponta a ponta no banco. Pessoas
 * aleatórias (a tabela não referencia `pessoas`): o que o adaptador grava fora do rollback fica no banco de teste, sem
 * dono real e sem colidir com outro teste.
 */
const pessoa = (): Escopo => ({ tenantId: TENANT_PADRAO, pessoaId: randomUUID() });

describeIntegracao("seu_chrome_extensoes: só a dona vê, acha e desconecta (ADR-208)", () => {
  it("guarda só o hash; outra pessoa não lista, não acha e não mexe; desconectado deixa de ser vivo", async () => {
    const dona = pessoa();
    const outra = pessoa();
    await withRollback(dona, async (trx) => {
      const agora = Date.now();
      const cunhada = cunharChaveMaquina(dona);
      const criado = (await seuChromeRepo(trx, dona).criar({ nome: "  Chrome no Mac  ", plataforma: "darwin", versao: "1.1.0", hash: cunhada.hash }, agora))!;
      expect(criado).toMatchObject({ nome: "Chrome no Mac", plataforma: "darwin", versao: "1.1.0", usar: true, criadoEm: agora, vistoEm: agora });

      const [linha] = await trx`select * from seu_chrome_extensoes where id = ${criado.id}`;
      expect(linha).toMatchObject({ owner_id: dona.pessoaId, visibility: "privado", revogado_em: null });
      expect(JSON.stringify({ ...linha, hash: (linha?.hash as Buffer).toString("hex") })).not.toContain(cunhada.chave.split(".")[1]);
      expect(await seuChromeRepo(trx, dona).buscarVivoPorHash(cunhada.hash)).toMatchObject({ id: criado.id });

      await vincularEscopo(trx, outra);
      const daOutra = seuChromeRepo(trx, outra);
      expect(await daOutra.vivos()).toEqual([]);
      expect(await daOutra.buscarVivoPorHash(cunhada.hash)).toBeNull();
      expect(await daOutra.definirUsar(criado.id, false)).toBeNull();
      expect(await daOutra.desconectar(criado.id, agora)).toBe(false);
      expect(await trx`select id from seu_chrome_extensoes where hash = ${cunhada.hash}`).toHaveLength(0);

      await vincularEscopo(trx, dona);
      const daDona = seuChromeRepo(trx, dona);
      expect(await daDona.definirUsar(criado.id, false)).toMatchObject({ usar: false });
      await daDona.marcarVisto(criado.id, "1.2.0", agora + 5_000);
      expect((await daDona.vivos())[0]).toMatchObject({ versao: "1.2.0", vistoEm: agora + 5_000, usar: false });
      expect(await daDona.desconectar(criado.id, agora)).toBe(true);
      expect(await daDona.desconectar(criado.id, agora)).toBe(false);
      expect(await daDona.vivos()).toEqual([]);
      expect(await daDona.buscarVivoPorHash(cunhada.hash)).toBeNull();
    });
  });

  it("o banco recusa plataforma desconhecida, nome vazio e visibilidade de equipe", async () => {
    const dona = pessoa();
    await withRollback(dona, async (trx) => {
      const hash = cunharChaveMaquina(dona).hash;
      await expectRejected(trx, () => trx`insert into seu_chrome_extensoes (tenant_id, owner_id, nome, plataforma, versao, hash) values (${dona.tenantId}, ${dona.pessoaId}, 'Chrome', 'android', '1.1.0', ${hash})`);
      await expectRejected(trx, () => trx`insert into seu_chrome_extensoes (tenant_id, owner_id, nome, plataforma, versao, hash) values (${dona.tenantId}, ${dona.pessoaId}, '  ', 'darwin', '1.1.0', ${hash})`);
      await expectRejected(trx, () => trx`insert into seu_chrome_extensoes (tenant_id, owner_id, nome, plataforma, versao, hash, visibility) values (${dona.tenantId}, ${dona.pessoaId}, 'Chrome', 'darwin', '1.1.0', ${hash}, 'equipe')`);
    });
  });
});

describeIntegracao("o pareamento da extensão (ADR-208)", () => {
  const novo = (agora: { ms: number }, mudou: Escopo[] = []) => criarSeuChrome({ db, agora: () => agora.ms, aoMudar: (e) => { mudou.push(e); } });
  const PEDIDO = { nome: "Chrome no Mac", plataforma: "darwin" as const, versao: "1.1.0" };

  it("o código vale uma vez e dois minutos; a chave autoriza; a presença diz se os bots podem usar", async () => {
    const dona = pessoa();
    const agora = { ms: Date.now() };
    const mudou: Escopo[] = [];
    const chrome = novo(agora, mudou);

    const { codigo, expiraEm } = await chrome.abrirPareamento(dona, "Marlon");
    expect(codigo).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/u);
    expect(expiraEm).toBe(agora.ms + 2 * 60_000);
    expect(await chrome.parear({ ...PEDIDO, codigo: "AAAA-AAAA" }, "1.2.3.4")).toBeNull();
    // A extensão manda o código como a pessoa o vê (com traço, em minúsculas): vale igual.
    const pareado = await chrome.parear({ ...PEDIDO, codigo: codigo.toLowerCase() }, "1.2.3.4");
    if (!pareado || pareado === "muitas_tentativas") throw new Error("o pareamento devia valer");
    expect(pareado.pessoa).toBe("Marlon");
    expect(mudou).toHaveLength(1);
    // Uma vez só.
    expect(await chrome.parear({ ...PEDIDO, codigo }, "1.2.3.4")).toBeNull();

    const identidade = (await chrome.autorizar(pareado.chave, "1.1.0"))!;
    expect(identidade).toMatchObject({ tenantId: dona.tenantId, pessoaId: dona.pessoaId, id: pareado.id, usar: true });
    expect(await chrome.autorizar(`${pareado.chave}x`, "1.1.0")).toBeNull();
    expect(await chrome.autorizar("qualquer-coisa", "1.1.0")).toBeNull();

    expect(chrome.emUso(dona)).toBeNull();
    expect((await chrome.listar(dona))[0]).toMatchObject({ id: pareado.id, ligado: false });
    chrome.presenca(identidade, ["snapshot", "inventado"]);
    expect(chrome.emUso(dona)).toEqual({ id: pareado.id, nome: "Chrome no Mac" });
    expect(chrome.canal.ligadas(dona)[0]?.recursos).toEqual(["snapshot", RECURSO_USAR_SEU_CHROME]);
    expect((await chrome.listar(dona))[0]).toMatchObject({ ligado: true });
    // De outra pessoa, nada.
    expect(chrome.emUso(pessoa())).toBeNull();

    // "Os bots usam este Chrome" desligado: continua conectado, mas não é lugar de bot; vale na hora.
    expect(await chrome.definirUsar(dona, pareado.id, false)).toMatchObject({ usar: false, ligado: true });
    expect(chrome.emUso(dona)).toBeNull();
    expect((await chrome.autorizar(pareado.chave, "1.1.0"))!.usar).toBe(false);
    await chrome.definirUsar(dona, pareado.id, true);
    expect(chrome.emUso(dona)).not.toBeNull();

    // Desconectar: a chave morre na hora e quem esperava do Chrome recebe `indisponivel`.
    const espera = chrome.canal.enviar(dona, pareado.id, { tipo: "motor", agenteId: randomUUID(), operacao: "url", args: [] }, 5_000);
    expect(await chrome.desconectar(dona, pareado.id)).toBe(true);
    expect(await espera).toMatchObject({ ok: false, motivo: "indisponivel" });
    expect(await chrome.autorizar(pareado.chave, "1.1.0")).toBeNull();
    expect(chrome.emUso(dona)).toBeNull();
    expect(await chrome.listar(dona)).toEqual([]);
  });

  it("código vencido não vale; o pedido novo apaga o anterior; dez erros em um minuto travam a origem", async () => {
    const dona = pessoa();
    const agora = { ms: Date.now() };
    const chrome = novo(agora);

    const primeiro = await chrome.abrirPareamento(dona, "Marlon");
    const segundo = await chrome.abrirPareamento(dona, "Marlon");
    expect(chrome.codigosAbertos()).toBe(1);
    expect(await chrome.parear({ ...PEDIDO, codigo: primeiro.codigo }, "a")).toBeNull();
    agora.ms += 2 * 60_000;
    expect(await chrome.parear({ ...PEDIDO, codigo: segundo.codigo }, "a")).toBeNull();

    const terceiro = await chrome.abrirPareamento(dona, "Marlon");
    for (let i = 0; i < 10; i++) expect(await chrome.parear({ ...PEDIDO, codigo: "ZZZZ-ZZZZ" }, "atacante")).toBeNull();
    expect(await chrome.parear({ ...PEDIDO, codigo: terceiro.codigo }, "atacante")).toBe("muitas_tentativas");
    // Outra origem (a pessoa de verdade) não é travada pelo erro alheio.
    expect(await chrome.parear({ ...PEDIDO, codigo: terceiro.codigo }, "pessoa")).toMatchObject({ pessoa: "Marlon" });
  });

  it(`o ${SEU_CHROME_MAX + 1}º Chrome é recusado ao pedir o código`, async () => {
    const dona = pessoa();
    const agora = { ms: Date.now() };
    const chrome = novo(agora);
    for (let i = 0; i < SEU_CHROME_MAX; i++) {
      const { codigo } = await chrome.abrirPareamento(dona, "Marlon");
      expect(await chrome.parear({ ...PEDIDO, nome: `Chrome ${i + 1}`, codigo }, "pessoa")).not.toBeNull();
    }
    await expect(chrome.abrirPareamento(dona, "Marlon")).rejects.toMatchObject({ codigo: "estado_invalido" });
    expect(await chrome.listar(dona)).toHaveLength(SEU_CHROME_MAX);
  });
});

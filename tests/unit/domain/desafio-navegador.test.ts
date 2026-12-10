import { describe, expect, it } from "vitest";
import { CAMINHOS_RECUPERACAO_DESAFIO, DETALHES_DESAFIO_NAVEGADOR, TIPOS_DESAFIO_NAVEGADOR } from "../../../src/contracts/navegador-desafio.ts";
import { classificarDesafio, desafioDeclarado, detalheDoCaptcha, detalheDoDialogo, lerSinaisDaPagina, recuperacaoDe, SEM_SINAIS, tipoDoPedidoDeAjuda } from "../../../src/domain/desafio-navegador.ts";

describe("XUM-74: sinais da página (dado não confiável)", () => {
  it("aceita a string de antes (só o CAPTCHA) e o objeto novo", () => {
    expect(lerSinaisDaPagina("recaptcha")).toEqual({ captcha: "recaptcha", codigo: false, permissoes: [] });
    expect(lerSinaisDaPagina("cloudflare")).toEqual({ captcha: "turnstile", codigo: false, permissoes: [] });
    expect(lerSinaisDaPagina({ captcha: null, codigo: true, permissoes: [{ tipo: "midi", estado: "pendente" }] })).toEqual({ captcha: null, codigo: true, permissoes: [{ tipo: "midi", estado: "pendente" }] });
  });

  it("qualquer outra coisa vira sem sinais; texto fora da lista vira outro; estados estranhos saem", () => {
    for (const v of [null, undefined, 42, [], true, ""]) expect(lerSinaisDaPagina(v)).toEqual(SEM_SINAIS);
    expect(lerSinaisDaPagina({ captcha: "<script>", codigo: "true", permissoes: [{ tipo: "tudo", estado: "negada" }, { tipo: "camera", estado: "concedida" }, null, "x"] }))
      .toEqual({ captcha: "outro", codigo: false, permissoes: [{ tipo: "outro", estado: "negada" }] });
  });

  it("lê no máximo as 5 permissões mais recentes", () => {
    const permissoes = Array.from({ length: 9 }, (_, i) => ({ tipo: i === 8 ? "tela" : "camera", estado: "negada" }));
    const s = lerSinaisDaPagina({ permissoes });
    expect(s.permissoes).toHaveLength(5);
    expect(s.permissoes.at(-1)).toEqual({ tipo: "tela", estado: "negada" });
  });

  it("os detalhes do motor e do detector caem na lista do contrato", () => {
    expect(detalheDoDialogo("alert")).toBe("alerta");
    expect(detalheDoDialogo("CONFIRM")).toBe("confirmacao");
    expect(detalheDoDialogo("prompt")).toBe("pergunta");
    expect(detalheDoDialogo("beforeunload")).toBe("sair_da_pagina");
    expect(detalheDoDialogo("basic_auth")).toBe("autenticacao_http");
    expect(detalheDoDialogo(undefined)).toBe("outro");
    expect(detalheDoCaptcha("hcaptcha")).toBe("hcaptcha");
    expect(detalheDoCaptcha("")).toBeNull();
  });
});

describe("XUM-74: classificação com prioridade", () => {
  it("janela do site > CAPTCHA > código > permissão", () => {
    const tudo = { captcha: "recaptcha" as const, codigo: true, permissoes: [{ tipo: "camera" as const, estado: "negada" as const }] };
    expect(classificarDesafio({ dialogos: [{ tipo: "confirm" }], sinais: tudo })).toMatchObject({ tipo: "dialogo", detalhe: "confirmacao", origem: "motor" });
    expect(classificarDesafio({ sinais: tudo })).toMatchObject({ tipo: "captcha", detalhe: "recaptcha", origem: "pagina" });
    expect(classificarDesafio({ sinais: { ...tudo, captcha: null } })).toMatchObject({ tipo: "dois_fatores", detalhe: "campo_codigo" });
    expect(classificarDesafio({ sinais: { ...tudo, captcha: null, codigo: false } })).toMatchObject({ tipo: "permissao", detalhe: "camera", estado: "negada" });
    expect(classificarDesafio({ sinais: SEM_SINAIS })).toBeNull();
    expect(classificarDesafio({})).toBeNull();
  });

  it("a permissão pendente mais recente ganha; sem pendente, a negada mais recente", () => {
    const p = (tipo: "camera" | "tela" | "localizacao", estado: "pendente" | "negada") => ({ tipo, estado });
    expect(classificarDesafio({ sinais: { ...SEM_SINAIS, permissoes: [p("camera", "pendente"), p("tela", "pendente"), p("localizacao", "negada")] } })).toMatchObject({ detalhe: "tela", estado: "pendente" });
    expect(classificarDesafio({ sinais: { ...SEM_SINAIS, permissoes: [p("camera", "negada"), p("localizacao", "negada")] } })).toMatchObject({ detalhe: "localizacao", estado: "negada" });
  });
});

describe("XUM-74: caminho de recuperação explícito", () => {
  it("todo tipo e detalhe do contrato tem um caminho da lista, com a ferramenta coerente e instrução", () => {
    for (const tipo of TIPOS_DESAFIO_NAVEGADOR) {
      for (const detalhe of DETALHES_DESAFIO_NAVEGADOR[tipo]) {
        for (const estado of [undefined, "pendente", "negada"] as const) {
          const r = recuperacaoDe(tipo, detalhe, estado);
          expect(CAMINHOS_RECUPERACAO_DESAFIO).toContain(r.caminho);
          expect(r.instrucao.length).toBeGreaterThan(40);
          if (r.caminho === "pessoa_resolve") expect(r.ferramenta).toBeNull();
          if (r.caminho === "responder_dialogo") expect(r.ferramenta).toBe("navegador_dialogo");
          if (r.caminho === "codigo_privado" || r.caminho === "pessoa_decide_permissao" || r.caminho === "pedir_ajuda") expect(r.ferramenta).toBe("navegador_pedir_ajuda");
          if (r.ferramenta === "navegador_pedir_ajuda") expect(TIPOS_DESAFIO_NAVEGADOR).toContain(r.argumentos?.tipo);
        }
      }
    }
  });

  it("os caminhos que importam: código pelo campo privado, Basic Auth com a pessoa, permissão sem contornar", () => {
    expect(recuperacaoDe("dois_fatores", "campo_codigo")).toMatchObject({ caminho: "codigo_privado", argumentos: { tipo: "dois_fatores" } });
    expect(recuperacaoDe("dialogo", "autenticacao_http")).toMatchObject({ caminho: "pedir_ajuda", argumentos: { tipo: "dialogo" } });
    expect(recuperacaoDe("dialogo", "pergunta").instrucao).toContain("Senha ou código nunca vão ali");
    expect(recuperacaoDe("permissao", "localizacao", "negada").instrucao).toContain("Não tente contornar");
    expect(recuperacaoDe("captcha", "texto").instrucao).toContain("Encerre o turno");
  });
});

describe("XUM-74: o tipo do pedido de ajuda", () => {
  const codigo = classificarDesafio({ sinais: { ...SEM_SINAIS, codigo: true } });
  it("outro com sinal concreto vira o sinal; sem sinal fica outro", () => {
    expect(tipoDoPedidoDeAjuda("outro", codigo)).toMatchObject({ tipo: "dois_fatores", origem: "pagina" });
    expect(tipoDoPedidoDeAjuda("outro", null)).toEqual(desafioDeclarado("outro"));
  });
  it("um tipo concreto declarado nunca é trocado; o mesmo tipo ganha o detalhe da página", () => {
    expect(tipoDoPedidoDeAjuda("permissao", codigo)).toMatchObject({ tipo: "permissao", detalhe: "outro", origem: "declarado" });
    const camera = classificarDesafio({ sinais: { ...SEM_SINAIS, permissoes: [{ tipo: "camera", estado: "negada" }] } });
    expect(tipoDoPedidoDeAjuda("permissao", camera)).toMatchObject({ tipo: "permissao", detalhe: "camera", origem: "declarado", estado: "negada" });
  });
});

import { describe, expect, it } from "vitest";
import { classificarComando } from "../../../src/domain/comando.ts";
import { decidirQuedaDaEspera, esperaEhCiDoPr, esperaTrouxeResultadoDeCi, ESPERA_SEM_CONTATO_MS, ESPERA_SEM_INICIO_MS, esperaSemNoticia, fraseDaVolta, instrucaoDaRecusa, MAX_QUEDAS_ESPERA, SAIDA_ESPERA_MAX, ultimasLinhas, validarPedidoEspera } from "../../../src/domain/espera-comando.ts";
import { motivoDaEsperaNegada } from "../../../src/domain/espera-em-laco.ts";

/** ADR-099 item 4 (parte 2, definido em 2026-10-12): as regras puras do `esperar_comando`. */
describe("esperar_comando: o pedido", () => {
  it("os comandos que acompanham até o fim passam (gh pr checks --watch, gh run watch, kubectl rollout status)", () => {
    for (const comando of ["gh pr checks 845 --watch -R gamefik/app", "gh run watch 123 -R gamefik/app --exit-status", "kubectl rollout status deploy/app --timeout=30m", "  gh pr checks 845 --watch  "]) {
      const v = validarPedidoEspera({ comando, motivo: "a CI do PR #845" });
      expect(v, comando).toMatchObject({ ok: true, pedido: { comando: comando.trim(), motivo: "a CI do PR #845" } });
    }
  });

  it("o laço com sleep e o sleep longo da ADR-089 são recusados com a instrução de usar um watch", () => {
    for (const comando of ["while true; do gh pr checks 845; sleep 30; done", "until gh run view 1 --exit-status; do sleep 15; done", "sleep 600 && gh pr checks 845"]) {
      const v = validarPedidoEspera({ comando, motivo: "a CI" });
      expect(v, comando).toMatchObject({ ok: false, erro: "laco_com_sleep" });
      if (!v.ok) expect(instrucaoDaRecusa(v)).toContain("gh pr checks <n> --watch");
    }
  });

  it("vazio, longo, script de várias linhas e motivo vazio são recusados", () => {
    expect(validarPedidoEspera({ comando: "  ", motivo: "x" })).toMatchObject({ ok: false, erro: "comando_vazio" });
    expect(validarPedidoEspera({ comando: "a".repeat(4_001), motivo: "x" })).toMatchObject({ ok: false, erro: "comando_longo" });
    expect(validarPedidoEspera({ comando: "gh pr checks 1\ngh pr checks 2", motivo: "x" })).toMatchObject({ ok: false, erro: "multilinha" });
    expect(validarPedidoEspera({ comando: "gh pr checks 1 --watch", motivo: "   " })).toMatchObject({ ok: false, erro: "motivo_vazio" });
  });

  it("gh run watch só lê: roda direto no manual, como gh run view", () => {
    expect(classificarComando("gh run watch 123 -R gamefik/app").tipo).toBe("leitura");
    expect(classificarComando("gh pr checks 845 --watch").tipo).toBe("leitura");
  });

  it("a negação do laço com sleep aponta o esperar_comando quando ele está no catálogo", () => {
    const espera = { tipo: "laco_com_sleep" as const, segundos: 30 };
    expect(motivoDaEsperaNegada(espera, true, true)).toContain("esperar_comando");
    expect(motivoDaEsperaNegada(espera, true, false)).not.toContain("esperar_comando");
  });
});

describe("esperar_comando: a saída, a queda e a volta", () => {
  it("as últimas linhas cabem no teto e começam numa linha inteira", () => {
    const texto = Array.from({ length: 2_000 }, (_, i) => `linha ${i}`).join("\n");
    const cauda = ultimasLinhas(texto);
    expect(cauda.length).toBeLessThanOrEqual(SAIDA_ESPERA_MAX);
    expect(cauda.endsWith("linha 1999")).toBe(true);
    expect(cauda.startsWith("linha ")).toBe(true);
    expect(ultimasLinhas("ok\r\n")).toBe("ok");
  });

  it("relançar conta queda; na MAX_QUEDAS_ESPERA-ésima desiste", () => {
    expect(MAX_QUEDAS_ESPERA).toBe(3);
    expect(decidirQuedaDaEspera(0)).toEqual({ tipo: "relancar", quedas: 1 });
    expect(decidirQuedaDaEspera(1)).toEqual({ tipo: "relancar", quedas: 2 });
    expect(decidirQuedaDaEspera(2)).toEqual({ tipo: "desistir", quedas: 3 });
  });

  it("sem notícia: nunca começou em 3 min, ou parou de dar notícia por 30 min", () => {
    const criadoEm = 1_000_000;
    expect(esperaSemNoticia({ criadoEm, vistoEm: null, agora: criadoEm + ESPERA_SEM_INICIO_MS - 1 })).toBeNull();
    expect(esperaSemNoticia({ criadoEm, vistoEm: null, agora: criadoEm + ESPERA_SEM_INICIO_MS })).toBe("sem_inicio");
    expect(esperaSemNoticia({ criadoEm, vistoEm: criadoEm, agora: criadoEm + ESPERA_SEM_CONTATO_MS - 1 })).toBeNull();
    expect(esperaSemNoticia({ criadoEm, vistoEm: criadoEm, agora: criadoEm + ESPERA_SEM_CONTATO_MS })).toBe("sem_contato");
  });

  it("a frase da volta: código, comando e saída num bloco; a queda diz o motivo; a terceira manda perguntar à pessoa", () => {
    const fim = fraseDaVolta({ estado: "terminou", comando: "gh pr checks 845 --watch", motivo: "a CI do PR #845", codigo: 1, saida: "X tests ```falhou```" });
    expect(fim).toContain("O comando que você esperava terminou (código 1): a CI do PR #845");
    expect(fim).toContain("$ gh pr checks 845 --watch");
    expect(fim).toContain("X tests '''falhou'''");
    expect(fraseDaVolta({ estado: "terminou", comando: "c", motivo: "m", codigo: null, saida: "" })).toContain("sem código");
    expect(fraseDaVolta({ estado: "caiu", comando: "c", motivo: "m", causa: "sem_contato" })).toContain("A espera caiu: a máquina deste trabalho ficou mais de 30 min sem dar notícia");
    const tres = fraseDaVolta({ estado: "caiu", comando: "c", motivo: "m", causa: "quedas" });
    expect(tres).toContain("caiu 3 vezes");
    expect(tres).toContain("pergunte como seguir");
  });
});

describe("XUM-45: a CI do PR da tarefa vira a volta nativa (esperaEhCiDoPr)", () => {
  const PR = "https://github.com/marlonwlv/nod/pull/503";
  it.each([
    ["gh pr checks 503 --watch"],
    ["gh pr checks 503 --watch -R marlonwlv/nod"],
    ["gh pr checks --watch 503 --repo marlonwlv/nod"],
    ["gh pr checks 503 --watch --fail-fast -i 30"],
    ["gh pr checks #503 --watch --required --interval=20"],
    ["gh pr checks https://github.com/marlonwlv/nod/pull/503 --watch"],
    ["  gh  pr  checks 503  --watch  -R MarlonWLV/Nod  "],
    ["gh pr checks 503 --watch -R https://github.com/marlonwlv/nod"],
  ])("%s → volta nativa", (comando) => {
    expect(esperaEhCiDoPr(comando, PR)).toBe(true);
  });

  it.each([
    ["sem --watch sai na hora", "gh pr checks 503"],
    ["outro PR", "gh pr checks 504 --watch"],
    ["outro repo", "gh pr checks 503 --watch -R gamefik/nod"],
    ["URL de outro repo", "gh pr checks https://github.com/gamefik/nod/pull/503 --watch"],
    ["-R e URL em conflito", "gh pr checks https://github.com/marlonwlv/nod/pull/503 --watch -R gamefik/nod"],
    ["sem PR explícito (o do branch atual)", "gh pr checks --watch"],
    ["encadeado: o que vem depois a volta não faria", "gh pr checks 503 --watch && gh pr merge 503 --squash"],
    ["pipe", "gh pr checks 503 --watch | tail -5"],
    ["redirecionamento", "gh pr checks 503 --watch > ci.log"],
    ["subshell", "gh pr checks $(cat pr.txt) --watch"],
    ["QA: subshell escondida no valor de uma opção", "gh pr checks 503 --watch -i $(reboot)"],
    ["QA: crase no valor de uma opção", "gh pr checks 503 --watch --interval=`id`"],
    ["opção desconhecida", "gh pr checks 503 --watch --web"],
    ["gh run watch fica no esperar_comando", "gh run watch 123 -R marlonwlv/nod"],
    ["deploy fica no esperar_comando", "kubectl rollout status deploy/app"],
    ["opção sem o valor", "gh pr checks 503 --watch -R"],
    ["dois PRs", "gh pr checks 503 504 --watch"],
  ])("%s → fica no esperar_comando", (_nome, comando) => {
    expect(esperaEhCiDoPr(comando, PR)).toBe(false);
  });

  it("a tarefa sem URL de PR do GitHub nunca converte", () => {
    expect(esperaEhCiDoPr("gh pr checks 503 --watch", "https://gitlab.com/o/r/-/merge_requests/503")).toBe(false);
    expect(esperaEhCiDoPr("gh pr checks 503 --watch", "")).toBe(false);
  });
});

describe("XUM-45: o gh pr checks --watch que saiu com o resultado da CI é fato, em qualquer turno (esperaTrouxeResultadoDeCi)", () => {
  const OK = "lint-typecheck\tpass\t2m1s\thttps://github.com/o/r/actions/runs/1/job/1\t\nunit\tpass\t5m\thttps://github.com/o/r/actions/runs/1/job/2\t\n";
  const FALHOU = "lint-typecheck\tpass\t2m1s\thttps://x\t\nunit\tfail\t5m\thttps://x\t\n";
  // Com --watch e sem TTY, o gh reimprime a tabela a cada volta: a primeira ainda pendente, a última terminada.
  const REIMPRESSA = "unit\tpending\t0\thttps://x\t\nlint\tpending\t0\thttps://x\t\nunit\tpass\t5m\thttps://x\t\nlint\tskipping\t0\thttps://x\t\n";

  it.each([
    ["passou, sem quadro e com -R", "gh pr checks 845 --watch -R gamefik/app", 0, OK],
    ["falhou (código 1 com a tabela)", "gh pr checks 845 --watch", 1, FALHOU],
    ["o PR do branch atual", "gh pr checks --watch", 0, OK],
    ["pela URL", "gh pr checks https://github.com/o/r/pull/9 --watch --fail-fast", 1, FALHOU],
    ["a tabela reimpressa: vale o último estado de cada check", "gh pr checks 845 --watch", 0, REIMPRESSA],
  ])("%s → fato", (_n, comando, codigo, saida) => {
    expect(esperaTrouxeResultadoDeCi({ comando, codigo, saida })).toBe(true);
  });

  it.each([
    ["erro do GraphQL (o PR não existe)", "gh pr checks 845 --watch", 1, "GraphQL: Could not resolve to a PullRequest with the number of 845."],
    ["PR sem CI (rascunho)", "gh pr checks 845 --watch", 1, "no checks reported on the 'feat' branch"],
    ["rede", "gh pr checks 845 --watch", 1, "error connecting to api.github.com"],
    ["ainda pendente (código 8)", "gh pr checks 845 --watch", 8, OK],
    ["a última tabela ainda tem check pendente", "gh pr checks 845 --watch", 0, `${OK}unit\tpending\t0\thttps://x\t\n`],
    ["sem --watch", "gh pr checks 845", 0, OK],
    ["morto por sinal (sem código)", "gh pr checks 845 --watch", null, OK],
    ["sem saída", "gh pr checks 845 --watch", 0, null],
    ["outro comando com a mesma saída", "gh run watch 123", 0, OK],
    ["encadeado", "gh pr checks 845 --watch && echo ok", 0, OK],
  ])("%s → não é fato (segue contando no alarme)", (_n, comando, codigo, saida) => {
    expect(esperaTrouxeResultadoDeCi({ comando, codigo, saida })).toBe(false);
  });
});

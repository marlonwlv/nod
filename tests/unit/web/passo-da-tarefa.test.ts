import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONSULTA_CELULAR } from "../../../web/lib/celular.ts";
import { ICONE_DO_TIPO, linhaDoPasso, resumoEhDescricao, TEXTO_DO_ERRO, tipoDoPasso } from "../../../web/telas/passo-da-tarefa.ts";

/**
 * NOD-515 (2026-12-02): a linha do passo da tarefa — o ícone pelo tipo, a descrição humana como rótulo, o detalhe técnico ao
 * abrir e o erro à vista. Antes: "✓ Rodou um comando" + o resumo em cinza, igual para tudo.
 */
describe("o tipo do passo", () => {
  it("pelo nome da ferramenta (nativa ou MCP sem o servidor)", () => {
    const casos: [string, string][] = [
      ["Bash", "terminal"], ["Monitor", "terminal"], ["computador_terminal", "terminal"],
      ["Read", "leu"], ["ler_arquivo", "leu"], ["Edit", "editou"], ["Write", "editou"], ["apply_patch", "editou"],
      ["Grep", "busca"], ["Glob", "busca"], ["buscar_conversas", "busca"], ["WebSearch", "web"], ["WebFetch", "web"],
      ["navegador_abrir", "navegador"], ["computador_observar", "computador"], ["seu_computador_ver", "computador"],
      ["Agent", "subagente"], ["Task", "subagente"], ["gerir_quadro", "quadro"], ["TaskCreate", "tarefas"],
      ["linear__LINEAR_CREATE_LINEAR_COMMENT", "linear"], ["github__GITHUB_CREATE_PR", "github"],
      ["pedir_a_bot", "colega"], ["slack--shiva__SLACK_SEND_MESSAGE", "colega"], ["notion__NOTION_SEARCH", "app"],
    ];
    for (const [ferramenta, tipo] of casos) expect(tipoDoPasso({ rotulo: "x", ferramenta }), ferramenta).toBe(tipo);
  });

  it("sem o nome (frame de app antigo), pelo rótulo; sem nada, pela classe", () => {
    expect(tipoDoPasso({ rotulo: "Rodou um comando" })).toBe("terminal");
    expect(tipoDoPasso({ rotulo: "Editou um arquivo" })).toBe("editou");
    expect(tipoDoPasso({ rotulo: "Usou o navegador" })).toBe("navegador");
    expect(tipoDoPasso({ rotulo: "Alterou Linear" })).toBe("linear");
    expect(tipoDoPasso({ rotulo: "Mexeu no quadro", classe: "app" })).toBe("app");
    expect(tipoDoPasso({ rotulo: "???", classe: "outro" })).toBe("outro");
    for (const tipo of Object.keys(ICONE_DO_TIPO)) expect(ICONE_DO_TIPO[tipo as keyof typeof ICONE_DO_TIPO]).toMatch(/^<svg [^>]*aria-hidden="true"/);
  });
});

describe("a linha do passo", () => {
  it("a descrição humana do comando é o rótulo; o técnico vai para o detalhe", () => {
    const h = linhaDoPasso({ rotulo: "Rodou um comando", resumo: "Baixar as 195 pranchetas exportadas do Paper", falhou: false, ferramenta: "Bash", classe: "comando", em: new Date(2026, 11, 2, 14, 32).getTime() });
    expect(h).toContain('data-tipo="terminal"');
    expect(h).toContain('<span class="tk-passo-rot">Baixar as 195 pranchetas exportadas do Paper</span>');
    expect(h).not.toContain('<span class="tk-passo-rot">Rodou um comando</span>');
    expect(h).toContain('<div class="tk-passo-meta">Rodou um comando · <code>Bash</code> · 14:32</div>');
    expect(h).toMatch(/^<details class="tk-passo" [^>]*><summary class="tk-passo-cab"><span class="tk-passo-ic"><svg/);
    expect(h).toContain('<span class="tk-passo-seta" aria-hidden="true"></span>');
  });

  it("o comando cru, o arquivo e a busca ficam como resumo cinza, e inteiros no detalhe", () => {
    const cmd = linhaDoPasso({ rotulo: "Rodou um comando", resumo: "npm test -- tests/unit/web", falhou: false, ferramenta: "Bash" });
    expect(cmd).toContain('<span class="tk-passo-rot">Rodou um comando</span><span class="tk-passo-res">npm test -- tests/unit/web</span>');
    expect(cmd).toContain('<div class="tk-passo-arg"><code>npm test -- tests/unit/web</code></div>');
    const arq = linhaDoPasso({ rotulo: "Leu um arquivo", resumo: "Trabalhos e tarefas.md", falhou: false, ferramenta: "Read" });
    expect(arq).toContain('<span class="tk-passo-rot">Leu um arquivo</span><span class="tk-passo-res">Trabalhos e tarefas.md</span>');
    expect(arq).toContain('data-tipo="leu"');
  });

  it("o que falhou: o \"!\" no lugar do ícone, \"falhou\" e a explicação ao abrir", () => {
    const h = linhaDoPasso({ rotulo: "Rodou um comando", resumo: "Derrubar o túnel e listar as pranchetas", falhou: true, ferramenta: "Bash" });
    expect(h).toContain('<details class="tk-passo falhou"');
    // NOD-523 (Gil): o " · falhou" em vermelho (escondido do leitor, que ouve o "(falhou)").
    expect(h).toContain('<span class="tk-passo-falhou" aria-hidden="true">· falhou</span><span class="sr-only"> (falhou)</span>');
    expect(h).toContain(`<div class="tk-passo-erro">${TEXTO_DO_ERRO}</div>`);
    expect(h).not.toContain(ICONE_DO_TIPO.terminal);
  });

  it("o texto de fora é escapado", () => {
    const h = linhaDoPasso({ rotulo: "Rodou <b>", resumo: "Abrir <img src=x onerror=alert(1)> agora", falhou: false, ferramenta: "<x>" });
    expect(h).not.toContain("<img");
    expect(h).not.toContain("<b>");
    expect(h).not.toContain("<x>");
  });

  it("descrição × argumento técnico", () => {
    expect(resumoEhDescricao({ resumo: "Conferir túnel e listar pranchetas" }, "terminal")).toBe(true);
    expect(resumoEhDescricao({ resumo: "Comparativo Paper e vídeo ADA-252" }, "subagente")).toBe(true);
    for (const r of ["git status", "npm run check", "PGPASSWORD=•••• psql", "/usr/bin/env node x", "Rodar | grep x", null, ""]) expect(resumoEhDescricao({ resumo: r }, "terminal"), String(r)).toBe(false);
    expect(resumoEhDescricao({ resumo: "Plano de engenharia.md" }, "leu")).toBe(false);
  });

  it("o desenho segue o padrão da linha de ferramenta (seta › que gira, foco visível, erro em vermelho)", () => {
    const css = readFileSync("web/chat.css", "utf8");
    expect(css).toContain('.tk-timeline .tk-passo-seta::before { content: "›"; }');
    expect(css).toContain(".tk-timeline .tk-passo[open] .tk-passo-seta { transform: rotate(90deg); }");
    expect(css).toContain(".tk-timeline .tk-passo-cab:focus-visible { outline: 2px solid var(--focus-ring);");
    expect(css).toMatch(/\.tk-timeline \.tk-passo-falhou \{[^}]*color: var\(--danger\)/);
    // NOD-523 (Gil): ícone de 16 e traço 1,6 como o .pensar-ferr-ic; a linha com a largura do texto (a seta junto do rótulo);
    // o rótulo de quem falhou continua cinza.
    expect(ICONE_DO_TIPO.terminal).toMatch(/^<svg width="16" height="16" [^>]*stroke-width="1.6"/);
    expect(css).toMatch(/\.tk-timeline \.tk-passo-cab \{[^}]*width: fit-content/);
    expect(css).not.toMatch(/\.tk-passo\.falhou \.tk-passo-rot/);
  });

  it("revisão do PR 435: no celular a linha que abre tem o alvo de toque de 44 px, como o .pensar > summary", () => {
    const mobile = readFileSync("web/mobile.css", "utf8");
    const bloco = [...mobile.matchAll(new RegExp(`@media ${CONSULTA_CELULAR.replace(/[()]/g, "\\$&")} \\{([^]*?)\\n\\}`, "g"))].map((m) => m[1]).join("\n");
    expect(bloco).toMatch(/\.tk-timeline \.tk-passo-cab[^{]*\{[^}]*min-height: 44px/);
  });
});

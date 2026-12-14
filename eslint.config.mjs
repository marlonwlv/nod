// Fronteiras de camada por glob de DIRETÓRIO (herdado, docs/praticas-herdadas.md §3).
// O tsconfig.domain.json guarda a PUREZA (sem Node, sem DOM); este arquivo guarda a DIREÇÃO
// entre camadas. Cada mensagem ensina o caminho certo, não só proíbe.
// Mover um diretório sem atualizar este arquivo desliga a fronteira em silêncio (risco aceito, ADR-018).
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import { COMPONENTES_LEGADOS, COR_E_FONTE_LITERAIS_LEGADAS } from "./eslint/componentes-legados.mjs";

/** Bloco de fronteira: `files` proíbe `padroes` com uma mensagem que ensina. */
const fronteira = (files, padroes, mensagem, opcoes = {}) => ({
  files,
  rules: {
    "@typescript-eslint/no-restricted-imports": [
      "error",
      {
        patterns: [{ group: padroes, message: mensagem, ...opcoes }],
      },
    ],
  },
});

// Componentes legados do design system (docs/design-system/componentes.md, eslint/componentes-legados.mjs). Regra do
// núcleo `no-restricted-imports` com `importNames`: import novo de um componente antigo é erro, e a mensagem diz o
// substituto. Um bloco com a lista inteira para o front e os testes e, para cada arquivo da allowlist (os usos de antes
// da regra), um bloco com a lista SEM o que ele já usava — a mesma regra num bloco posterior substitui a anterior para
// aquele arquivo. Não colide com o bloco de `conceder` (src/**) nem com as fronteiras (são do typescript-eslint).
const padraoLegado = (c) => ({
  // `**/pasta/arquivo` pega o import de outra pasta; `./arquivo`, o da mesma pasta (nenhum nome legado se repete em
  // arquivos homônimos de pastas diferentes, então o `./` não pega o vizinho errado).
  group: [`**/${c.modulo.split("/").slice(-2).join("/")}`, `./${c.modulo.split("/").at(-1)}`],
  importNames: c.nomes,
  message: `componente do design system antigo (${c.motivo}). Use ${c.substituto}. Ver docs/design-system/componentes.md.`,
});
const ARQUIVOS_DO_FRONT = ["web/**/*.ts", "web/**/*.tsx", "desktop/**/*.ts", "desktop/**/*.tsx", "tests/**/*.ts", "tests/**/*.tsx"];
const legadosPermitidos = [...new Set(COMPONENTES_LEGADOS.flatMap((c) => c.usos))];
const blocosDeComponentesLegados = [
  { files: ARQUIVOS_DO_FRONT, rules: { "no-restricted-imports": ["error", { patterns: COMPONENTES_LEGADOS.map(padraoLegado) }] } },
  ...legadosPermitidos.map((arquivo) => {
    const restantes = COMPONENTES_LEGADOS.filter((c) => !c.usos.includes(arquivo));
    return { files: [arquivo], rules: { "no-restricted-imports": restantes.length ? ["error", { patterns: restantes.map(padraoLegado) }] : "off" } };
  }),
];

// Cor e fonte só por token (ADR-070/167): em .ts/.tsx do front, cor hex/rgb() num estilo (prop `style`, atributo
// fill/stroke/color, ou `color: #…` dentro de uma string de HTML/CSS) e `font-family`/`fontFamily` escritas direto são
// erro. Cor entra como token em web/tokens.css e se usa com var(--…); fonte, var(--font-…). Dado que não é estilo (a
// cor de marca de um app no catálogo) não casa. Os CSS já têm cores-por-token.test.ts e fontes-por-token.test.ts.
const COR_LITERAL = "(?:#[0-9a-fA-F]{3}(?:[0-9a-fA-F]|[0-9a-fA-F]{3}|[0-9a-fA-F]{5})?(?![0-9a-zA-Z_-])|\\b(?:rgba?|hsla?)\\()";
const PROP_DE_COR = "(?:color|background(?:-color)?|border(?:-[a-z]+)?(?:-color)?|fill|stroke|outline(?:-color)?|box-shadow|stop-color)";
const MSG_COR = "cor literal em componente: crie/ use um token de web/tokens.css e escreva var(--…) (ADR-070, docs/design-system/componentes.md).";
const MSG_FONTE = "fonte literal em componente: use var(--font-…) de web/tokens.css ou herde (ADR-167, docs/design-system/componentes.md).";
const blocoCorEFonte = {
  files: ["web/**/*.ts", "web/**/*.tsx", "desktop/**/*.ts", "desktop/**/*.tsx"],
  ignores: [...COR_E_FONTE_LITERAIS_LEGADAS, "web/vendor/**"],
  rules: {
    "no-restricted-syntax": [
      "error",
      { selector: `Property[key.name=/^(color|background|backgroundColor|borderColor|border|fill|stroke|outlineColor|boxShadow|stopColor)$/] > Literal[value=/${COR_LITERAL}/]`, message: MSG_COR },
      { selector: `JSXAttribute[name.name=/^(fill|stroke|color|stopColor)$/] > Literal[value=/${COR_LITERAL}/]`, message: MSG_COR },
      { selector: `TemplateElement[value.raw=/${PROP_DE_COR}\\s*[:=]\\s*["']?[^;"'>]*${COR_LITERAL}/i]`, message: MSG_COR },
      { selector: `Literal[value=/${PROP_DE_COR}\\s*[:=]\\s*["']?[^;"'>]*${COR_LITERAL}/i]`, message: MSG_COR },
      { selector: "Property[key.name='fontFamily']", message: MSG_FONTE },
      { selector: "TemplateElement[value.raw=/font-family\\s*:/i]", message: MSG_FONTE },
      { selector: "Literal[value=/font-family\\s*:/i]", message: MSG_FONTE },
    ],
  },
};

export default tseslint.config(
  {
    ignores: ["dist/**", "release/**", "node_modules/**", "prototypes/**", "docs/**", "web/public/**", ".claude/**", "**/.wrangler/**"],
  },
  { files: ["desktop/setup.js", "desktop/windows/setup-windows.js"], languageOptions: { globals: { window: "readonly", document: "readonly" } } },
  // A extensão do Chrome (ADR-208) é JS puro, sem build: roda no service worker e nas páginas da própria extensão.
  { files: ["extensao-chrome/**/*.js"], languageOptions: { globals: { fetch: "readonly", AbortSignal: "readonly", AbortController: "readonly", setTimeout: "readonly", clearTimeout: "readonly", setInterval: "readonly", clearInterval: "readonly", document: "readonly", window: "readonly", getSelection: "readonly", getComputedStyle: "readonly", HTMLTextAreaElement: "readonly", HTMLSelectElement: "readonly", HTMLInputElement: "readonly", Event: "readonly", crypto: "readonly", URL: "readonly", navigator: "readonly", location: "readonly", console: "readonly", TextEncoder: "readonly", btoa: "readonly", atob: "readonly", self: "readonly", Element: "readonly", Node: "readonly", MouseEvent: "readonly", KeyboardEvent: "readonly", InputEvent: "readonly" } } },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.mjs"],
    languageOptions: { globals: { process: "readonly", console: "readonly" } },
  },
  {
    files: ["**/*.ts", "**/*.tsx", "**/*.mjs"],
    rules: {
      // Sem `allow`: o único lugar com console é src/obs/log.ts (um eslint-disable, datado).
      "no-console": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },

  fronteira(
    ["src/domain/**/*.ts"],
    ["node:*", "postgres", "**/db/**", "**/repositories/**", "**/services/**", "**/use-cases/**", "**/adapters/**", "**/obs/**", "**/shared/types*"],
    "domínio é puro: receba dados e `agora: number` por parâmetro; só src/contracts e outros arquivos de src/domain entram aqui (ADR-018).",
  ),
  fronteira(
    ["src/contracts/**/*.ts"],
    ["node:*", "postgres", "**/db/**", "**/domain/**", "**/repositories/**", "**/services/**", "**/use-cases/**", "**/adapters/**", "**/obs/**"],
    "contratos são só tipos e `as const`: nada de fora de src/contracts entra aqui (EMENDA 26).",
  ),
  fronteira(
    ["src/use-cases/**/*.ts"],
    ["**/db/client*", "postgres", "**/adapters/**", "**/repositories/**"],
    "caso de uso recebe repos, services e tx pelo parâmetro deps; nunca abre conexão nem fala com HTTP/executor (ADR-018).",
    { allowTypeImports: true },
  ),
  fronteira(
    ["src/repositories/**/*.ts"],
    ["**/use-cases/**", "**/adapters/**", "**/services/**"],
    "repositório só conhece Conn e escopo: quem orquestra é o caso de uso (Práticas §1).",
  ),
  fronteira(
    ["src/services/**/*.ts"],
    ["**/db/**", "postgres", "**/repositories/**", "**/adapters/http/**"],
    "src/services é SEM BANCO (EMENDA 3): laço de fundo que abre transação mora em src/adapters/fundo; persistência entra por callback injetado.",
  ),
  fronteira(
    ["src/adapters/fundo/**/*.ts"],
    ["**/adapters/http/**"],
    "laço de fundo não conhece HTTP: publica eventos e abre transações por pessoa (EMENDA 3).",
  ),
  fronteira(
    ["src/adapters/executor/**/*.ts", "src/adapters/mcp-proxy/**/*.ts"],
    ["**/db/**", "**/repositories/**", "**/use-cases/**", "postgres"],
    "executor e proxy recebem plano e sinks; quem grava é o servidor (ADR-018, ADR-024).",
    { allowTypeImports: true },
  ),
  // definido em 2026-09-24 (ADR-048): conector nativo roda em processo filho com o stdout como canal
  // JSON-RPC — sem banco, sem caso de uso e sem src/obs/log.ts (que escreve no stdout).
  fronteira(
    ["src/adapters/conectores-locais/**/*.ts"],
    ["**/db/**", "**/repositories/**", "**/use-cases/**", "**/services/**", "**/obs/**", "**/adapters/http/**", "postgres"],
    "conector nativo é processo filho: recebe tudo pelo ambiente que o servidor montou e só fala JSON-RPC no stdout (ADR-048).",
    { allowTypeImports: true },
  ),
  fronteira(
    ["web/**/*.ts", "web/**/*.tsx"],
    ["**/src/**", "node:*", "postgres"],
    "a web só faz `import type` de src/contracts e src/shared/types.ts; dado chega pela API (ADR-018, ADR-020).",
    { allowTypeImports: true },
  ),
  // definido em 2026-09-24 (ADR-044): conceder é ato da PESSOA. Chamam conceder/concederLote só o botão
  // da decisão de acesso (decidir-acesso.ts) e a concessão manual por capacidade da tela Conectores
  // (rota de pessoa); conceder-acessos-da-rotina.ts concede o que a rotina declarou quando a pessoa a
  // confirma (emenda de 2026-09-24, "rotina nasce com o acesso"); duplicar-agente.ts leva à cópia as
  // concessões do bot da PRÓPRIA dona quando ela clica em Duplicar — só a rota de pessoa o chama, nenhuma
  // ferramenta (emenda de 2026-09-28 da ADR-034). acoes/acessos.ts (emenda de 2026-11-07, ADA-241, ADR-158) é o
  // executor único do nível em lote e do padrão do app: roda pelo clique da pessoa (tela ou card do lote) ou pelo
  // modo do bot com porRegra registrado (como o dar_acesso, ADR-082); Ler e alterar sempre espera a pessoa, e o
  // padrão que o bot novo herda foi a própria dona quem definiu.
  // Regra do núcleo (no-restricted-imports), não a do typescript-eslint: a mesma regra num segundo
  // bloco SUBSTITUIRIA as fronteiras de camada acima para estes arquivos.
  {
    files: ["src/**/*.ts"],
    ignores: ["src/use-cases/conceder.ts", "src/use-cases/decidir-acesso.ts", "src/adapters/http/rotas/concessoes.ts", "src/**/conceder-acessos-da-rotina.ts", "src/use-cases/duplicar-agente.ts", "src/use-cases/acoes/acessos.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/conceder.ts"],
              importNames: ["conceder", "concederLote"],
              message: "concessão nasce do clique da pessoa: decida pela decisão de acesso (decidir-acesso.ts), nunca por ferramenta, laço ou outro caso de uso (ADR-044).",
            },
          ],
        },
      ],
    },
  },

  {
    files: ["tests/**/*.ts"],
    ignores: ["tests/concurrency/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "TemplateElement[value.raw=/\\b(DELETE\\s+FROM|TRUNCATE)\\b/i]",
          message: "teste de integração usa withRollback, nunca limpa tabela; só tests/concurrency tem limpeza própria (Práticas §O que não trazer).",
        },
        {
          selector: "Literal[value=/\\b(DELETE\\s+FROM|TRUNCATE)\\b/i]",
          message: "teste de integração usa withRollback, nunca limpa tabela; só tests/concurrency tem limpeza própria (Práticas §O que não trazer).",
        },
      ],
    },
  },
  ...blocosDeComponentesLegados,
  blocoCorEFonte,
);

// Componentes do design system ANTIGO (docs/design-system/componentes.md). Pedido do Marlon de 02/12/2026: os bots que
// implementam telas seguiam usando botões, diálogos e menus velhos por engano. Cada entrada aqui:
//  - tem `@deprecated` no JSDoc do export (o editor risca o nome e diz o substituto);
//  - vira erro de lint em import novo (`no-restricted-imports` com `importNames`, eslint.config.mjs);
//  - lista em `usos` os arquivos que já importavam o nome quando a regra entrou: a allowlist para a CI não quebrar.
//    Cada uso é um item de migração. Migrou? Tire o arquivo daqui (tests/unit/web/componentes-legados.test.ts falha
//    se um arquivo da lista não importa mais o nome, para a lista só encolher).
// Componente novo NÃO entra aqui sem `@deprecated` no export e a linha na tabela de componentes.md.

/** @typedef {{ modulo: string; nomes: string[]; substituto: string; motivo: string; usos: string[] }} ComponenteLegado */

/** @type {ComponenteLegado[]} */
export const COMPONENTES_LEGADOS = [
  {
    modulo: "web/telas/gestao-agentes.ts",
    nomes: ["pedirGestao"],
    substituto: "pedirConfirmacao (web/telas/gestao-agentes.ts, XUM-6: .dlg-ds, botão em pílula) ou confirmarNoReact (web/react/dialogos/confirmar.tsx)",
    motivo: "diálogo de formulário com o botão cheio (.bt.pri) e o pé antigo",
    usos: ["web/main.ts", "tests/unit/web/nod370-confirmar.test.ts"],
  },
  {
    modulo: "web/telas/criar-bot.ts",
    nomes: ["htmlSeletorForma", "htmlSeletorCor"],
    substituto: "htmlFormasDoDialogo / htmlCoresDoDialogo (web/telas/criar-bot.ts, tela 09 do Paper)",
    motivo: "seletor de forma e cor do Criar bot antigo (cb-formas/cb-cores), duplicado do seletor do diálogo",
    usos: ["tests/unit/web/personagem-adr174.test.ts"],
  },
  {
    modulo: "web/telas/dialogo-handoff.ts",
    nomes: ["abrirDialogoDeHandoff"],
    substituto: "abrirHandoffNoReact (web/react/dialogos/handoff.tsx, Dialog do Base UI)",
    motivo: "<dialog> nativo; fica só como a volta ?dialogos-react=0 (ADR-179 item 4)",
    usos: ["web/main.ts", "web/lib/quadro-na-tela.ts"],
  },
  {
    modulo: "web/telas/rodar-mais-uma-dialogo.ts",
    nomes: ["abrirRodarMaisUma"],
    substituto: "confirmarNoReact (web/react/dialogos/confirmar.tsx)",
    motivo: "<dialog> nativo; fica só como a volta ?dialogos-react=0 (ADR-179 item 4)",
    usos: ["web/main.ts"],
  },
  {
    modulo: "web/telas/parear-mac.ts",
    nomes: ["abrirPareamento"],
    substituto: "abrirPareamentoNoReact (web/react/dialogos/parear-mac.tsx)",
    motivo: "<dialog> nativo; fica só como a volta ?dialogos-react=0 (ADR-179 item 4)",
    usos: ["web/main.ts"],
  },
  {
    modulo: "web/telas/luz.ts",
    nomes: ["abrirLuz"],
    substituto: "abrirLuzNoReact (web/react/dialogos/luz.tsx)",
    motivo: "tela cheia da mídia em <dialog> nativo; fica só como a volta ?dialogos-react=0 (ADR-179 item 4)",
    usos: ["web/main.ts"],
  },
  {
    modulo: "web/lib/menu-modo.ts",
    nomes: ["abrirMenuModo"],
    substituto: "abrirMenuModoNoReact (web/react/dialogos/menu-modo.tsx, Menu do Base UI)",
    motivo: "dropdown em <dialog> nativo; fica só como a volta ?dialogos-react=0 (ADR-179 item 4)",
    usos: ["web/main.ts"],
  },
  {
    modulo: "web/lib/menu-ia.ts",
    nomes: ["abrirMenuIa"],
    substituto: "abrirMenuIaNoReact (web/react/dialogos/menu-ia.tsx, Menu do Base UI)",
    motivo: "dropdown em <dialog> nativo; fica só como a volta ?dialogos-react=0 (ADR-179 item 4)",
    usos: ["web/main.ts", "tests/unit/web/react/dialogos/menu-ia.test.tsx"],
  },
  {
    modulo: "web/telas/aviso-termos-dialogo.ts",
    nomes: ["abrirAvisoDosTermos"],
    substituto: "avisarTermosNoReact (web/react/dialogos/aviso-termos.tsx)",
    motivo: "<dialog> nativo; fica só como a volta ?dialogos-react=0 (ADR-179 item 4)",
    usos: ["web/main.ts"],
  },
  {
    modulo: "web/lib/paleta-na-tela.ts",
    nomes: ["criarPaleta"],
    substituto: "criarPaletaNoReact (web/react/dialogos/paleta.tsx)",
    motivo: "paleta ⌘K desenhada por string; fica só como a volta ?dialogos-react=0 (ADR-179 item 4)",
    usos: ["web/main.ts"],
  },
];

/** Arquivos com cor hex ou fonte escritas direto antes da regra (eslint.config.mjs, bloco "cor e fonte só por token"). */
export const COR_E_FONTE_LITERAIS_LEGADAS = [
  "web/lib/icones-arquivo.ts",
  "web/telas/onboarding-logos.ts",
  "web/lib/qr.ts",
  "web/lib/diagrama-config.ts",
  "web/telas/artefatos-vivos.ts",
  "web/lib/canvas-motor.ts",
  "desktop/ilha-html.ts",
  "desktop/loopback.ts",
];

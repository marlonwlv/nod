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
  // Confirmados pelo Marlon em 02/12/2026 (eram a lista "a confirmar" do guia).
  {
    modulo: "web/telas/gestao-agentes.ts",
    nomes: ["dialogo"],
    substituto: "pedirConfirmacao (web/telas/gestao-agentes.ts, XUM-6) ou confirmarNoReact para confirmação; MenuAncorado / abrirMenuDeHtmlNoReact (web/react/dialogos/) para menu",
    motivo: "abre o <dialog> nativo dos menus antigos (bot-menu); fora de gestao-agentes.ts só a volta ?dialogos-react=0 o usa",
    usos: ["web/main.ts", "web/lib/menu-ia.ts", "web/lib/menu-modo.ts", "web/telas/consentimento-voz.ts", "web/telas/ligacao-controle.ts"],
  },
  {
    modulo: "web/telas/consentimento-voz.ts",
    nomes: ["pedirConsentimentoVoz"],
    substituto: "sem substituto ainda: não usar em código novo, falar com o Gil (caminho provável: confirmarNoReact com corpo próprio)",
    motivo: "diálogo nativo com o botão cheio (.bt.pri), sem versão React",
    usos: ["web/main.ts", "web/telas/ditado-controle.ts", "web/telas/ligacao-controle.ts"],
  },
  {
    modulo: "web/telas/detalhes.ts",
    nomes: ["chaveCelular"],
    substituto: "switchLinha (web/lib/linha-config.ts, NOD-367)",
    motivo: "switch do celular (NOD-382) duplicado do switch da linha de configuração",
    usos: ["web/telas/perfil-celular.ts"],
  },
  {
    modulo: "web/lib/linha-config.ts",
    nomes: ["segmentado"],
    substituto: "sem substituto ainda: não usar em código novo, falar com o Gil",
    motivo: "segmentado por string (radiogroup, NOD-119), sem importador; o padrão de segmentado ainda não foi definido",
    usos: [],
  },
  {
    modulo: "web/react/marketplace/pecas.tsx",
    nomes: ["Segmentado"],
    substituto: "sem substituto ainda: não usar em código novo, falar com o Gil",
    motivo: "segmentado só do Marketplace (aria-pressed), fora do padrão; o padrão de segmentado ainda não foi definido",
    usos: ["web/react/marketplace/quem-pode-usar.tsx"],
  },
  {
    modulo: "web/react/marketplace/pecas.tsx",
    nomes: ["IconeApps", "IconePlugins", "IconeBots", "IconeAvancado", "IconeBusca", "IconeFechar", "IconeVoltar", "IconeSeguir", "IconeAbaixo", "IconeExterno", "IconeCadeado"],
    substituto: "ICONE (web/lib/icones.ts)",
    motivo: "ícones desenhados só para o Marketplace, duplicados do conjunto ICONE",
    usos: ["web/react/marketplace/conectar-com-chave.tsx", "web/react/marketplace/contas-do-app.tsx", "web/react/marketplace/marketplace.tsx", "web/react/marketplace/quem-pode-usar.tsx", "web/react/marketplace/vitrine.tsx"],
  },
  {
    modulo: "web/react/onboarding/pecas.tsx",
    nomes: ["Gira", "Girando"],
    substituto: ".bt-girando (web/ds.css) no botão; .ds-esqueleto / .ds-shimmer para o carregando",
    motivo: "spinner ob-gira, duplicado do .bt-girando do design system",
    usos: ["web/react/onboarding/cartao-ia.tsx", "web/react/onboarding/executor.tsx", "web/react/onboarding/ligacao.tsx"],
  },
  {
    modulo: "web/telas/pedidos-iguais.ts",
    nomes: ["renderPedidosIguais"],
    substituto: "sem substituto ainda: não usar em código novo, falar com o Gil (o cartão de decisão atual é o renderItem/.dec-cartao de web/telas/sua-vez.ts)",
    motivo: "aprov-card com o chip Esc e o botão cheio que o cartão atual tirou",
    usos: ["web/telas/sua-vez.ts", "tests/unit/web/config-aprovacoes.test.ts"],
  },
  {
    modulo: "web/telas/previa-troca-dialogo.ts",
    nomes: ["abrirPreviaDaTroca"],
    substituto: "sem substituto ainda: não usar em código novo, falar com o Gil",
    motivo: "<dialog> nativo sem versão React",
    usos: ["web/main.ts"],
  },
];

/**
 * Legados que não são um export (o lint de import não os alcança): o teste tests/unit/web/componentes-legados.test.ts
 * procura o uso nos arquivos e compara com estas listas, que só encolhem. Confirmados pelo Marlon em 02/12/2026.
 *  - AVISO_DE_ESTADO_ERRO: `avisoDeEstado` no tom `erro` (sobrepõe o avisoErro). Use avisoErro (web/lib/card-proposta.ts)
 *    ou AvisoDeErro (React). Os outros tons seguem atuais.
 *  - BOTAO_CHEIO: a classe `.bt.pri` (botão cheio), inclusive o `bt pri` do confirmarNoReact. O único botão cheio do
 *    app é o Enviar; use o `.bt` em pílula (o .dlg-ds do pedirConfirmacao, XUM-6).
 */
export const AVISO_DE_ESTADO_ERRO = {
  padrao: String.raw`tom:\s*[^,}\n]*"erro"`,
  usos: ["web/telas/conversa.ts", "web/telas/ditado-controle.ts", "web/telas/ia-fora.ts", "web/telas/ligacao.ts", "tests/unit/web/design-system.test.ts"],
};

export const BOTAO_CHEIO = {
  padrao: String.raw`\bbt pri\b|\.bt\.pri\b|classe:\s*["'\x60]pri\b|\bpri bt\b`,
  usos: [
    "web/densidade.css",
    "web/design-system.ts",
    // ADA-252 (PR #427): escritos antes da regra (#431) e o Paper do workspace pede o primário preto (K5-c Criar, 250 J2-2 Copiar link).
    "web/telas/config-pessoas.ts",
    "web/telas/seletor-workspace.ts",
    "web/workspaces.css",
    "web/ds.css",
    "web/estilos.css",
    "web/interface.css",
    "web/lib/computador-pessoa.ts",
    "web/lib/computador.ts",
    "web/lib/executar-rotina.ts",
    "web/ligacao.css",
    "web/main.ts",
    "web/navegacao.css",
    "web/navegador.css",
    "web/personagem.css",
    "web/provedores-ia.css",
    "web/react/dialogos/confirmar.tsx",
    "web/react/dialogos/parear-mac.tsx",
    "web/react/ligacao/ligacao.tsx",
    "web/react/onboarding/apresentacao.tsx",
    "web/react/onboarding/dialogo-aviso.tsx",
    "web/react/telas/conectores-avancado.tsx",
    "web/react/telas/nova-rotina.tsx",
    "web/react/telas/nova-sala.tsx",
    "web/react/telas/rotinas.tsx",
    "web/telas/atualizacao-app.ts",
    "web/telas/card-barra.ts",
    "web/telas/card-liberar.ts",
    "web/telas/card-pasta.ts",
    "web/telas/computador.ts",
    "web/telas/conectores.ts",
    "web/telas/config-cofre.ts",
    "web/telas/consentimento-voz.ts",
    "web/telas/conta-no-chat.ts",
    "web/telas/contas-ia.ts",
    "web/telas/contas-lista.ts",
    "web/telas/conversa-texto.ts",
    "web/telas/conversa.ts",
    "web/telas/criar-bot.ts",
    "web/telas/detalhes.ts",
    "web/telas/gestao-agentes.ts",
    "web/telas/ia-fora.ts",
    "web/telas/instalar-ssh.ts",
    "web/telas/inteligencia.ts",
    "web/telas/lembrete-conta.ts",
    "web/telas/ligacao.ts",
    "web/telas/maquinas.ts",
    "web/telas/marketplace-canvas.ts",
    "web/telas/marketplace.ts",
    "web/telas/minha-conta.ts",
    "web/telas/nova-rotina.ts",
    "web/telas/oi-de-novo-passo.ts",
    "web/telas/onde-trabalham.ts",
    "web/telas/parear-mac.ts",
    "web/telas/pedidos-iguais.ts",
    "web/telas/rascunhos-de-envio.ts",
    "web/telas/remover-computador.ts",
    "web/telas/reportar-bug.ts",
    "web/telas/rotina-precisa.ts",
    "web/telas/rotinas.ts",
    "web/telas/sala.ts",
    "web/telas/slack.ts",
    "web/telas/sua-vez.ts",
    "web/telas/webhook.ts",
  ],
};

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

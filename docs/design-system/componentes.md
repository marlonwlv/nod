# Componentes do design system: atuais, legados e o que falta migrar

Pedido do Marlon (02/12/2026): quem implementa tela no nod (pessoa ou bot) seguia usando componentes do design system
antigo — botão cheio, diálogo e dropdown em `<dialog>` nativo, seletores duplicados. Este documento diz o que usar, e o
código trava o resto.

O design system atual: base grafite e tudo por opacidade (`web/tokens.css`), escala de 7 tamanhos, azul só para o que é
novo, cor do agente só na identidade, sem gradiente, cards que parecem continuação da mensagem, sem botão cheio (o único
é o Enviar) e sem fundo chapado. Decisões: [ADR-070](../adr/adr-070-design-system-grafite-e-cor-do-agente.md),
[ADR-167](../adr/adr-167-visual-e-design-system.md), [ADR-179](../adr/adr-179-front-em-react-por-regioes.md) e
[ADR-180](../adr/adr-180-bibliotecas-da-migracao-react-e-grade-do-quadro.md). A vitrine viva é `/design-system.html`
(`web/design-system.ts`).

## Como a regra funciona

- **Fonte única:** [`eslint/componentes-legados.mjs`](../../eslint/componentes-legados.mjs) lista cada componente
  legado, o substituto e os arquivos que já o usavam quando a regra entrou (`usos`, a allowlist).
- **`@deprecated`** no JSDoc de cada export legado: o editor risca o nome e mostra o substituto.
- **Lint** (`eslint.config.mjs`, `no-restricted-imports` com `importNames`): import novo de componente legado em
  `web/**`, `desktop/**` ou `tests/**` é erro, com a mensagem dizendo o substituto. Os arquivos da allowlist só podem
  seguir importando o que já importavam.
- **A lista só encolhe:** `tests/unit/web/componentes-legados.test.ts` falha se um arquivo da allowlist não importa mais
  o nome (tire-o da lista ao migrar), se um nome perder o `@deprecated` ou se sair desta página.
- **Cor e fonte só por token:** em `.ts`/`.tsx` do front, cor hex/`rgb()` num estilo (`style`, `fill`/`stroke`,
  `color: #…` numa string de HTML) e `font-family`/`fontFamily` literais são erro de lint (`no-restricted-syntax`). Nos
  CSS, `cores-por-token.test.ts` (cor) e `fontes-por-token.test.ts` (fonte). Os arquivos de antes da regra estão em
  `COR_E_FONTE_LITERAIS_LEGADAS` e no `LEGADO` do teste de fontes.

Marcar um componente novo como legado: `@deprecated` no export, a entrada em `componentes-legados.mjs` com os `usos`
atuais e a linha nas tabelas abaixo.

## 1. Componentes atuais e quando usar

| Componente | Onde | Quando usar |
|---|---|---|
| `cardProposta` | `web/lib/card-proposta.ts` (+ `web/card-proposta.css`, NOD-399) | Proposta de ação na conversa: título com o verbo, até 3 linhas, Detalhes recolhido, botão com o verbo e "Agora não" em texto. |
| `linhaProposta` | `web/lib/card-proposta.ts` | O card depois de decidido, encolhido numa linha (confirmado, recusado, expirado, esperando). |
| `avisoErro` | `web/lib/card-proposta.ts` | Erro na conversa: fundo neutro, "!" vermelho pequeno, uma frase e um botão normal. Nunca cartão vermelho. |
| `AvisoDeErro` | `web/react/marketplace/pecas.tsx` | O mesmo `avisoErro`, em React. |
| `botao` | `web/lib/render.ts` | Botão base (`.bt`) de UI desenhada por string. Sem `pri`: o único botão cheio do app é o Enviar. |
| `.cc-molde` | `web/computador-cartoes.css` | Molde do cartão do Computador e dos pedidos no computador (sem borda, raio 24, sombra fina). |
| `.dec-cartao` (`renderItem`) | `web/telas/sua-vez.ts`, `web/ds.css` (XUM-5) | Cartões de decisão na conversa e em Sua vez: mascote e nome no topo, ações em pílula. |
| `linhaConfig` / `grupoConfig` / `switchLinha` | `web/lib/linha-config.ts` (NOD-367) | Linha de configuração: título, detalhe, status com ponto de cor e um controle (switch, select nativo, menu "…", link). |
| `avisoDeEstado` | `web/lib/aviso-estado.ts` | Aviso de estado (alerta, ok, info) dentro de telas. Erro na conversa vai por `avisoErro`. |
| `pedirConfirmacao` | `web/telas/gestao-agentes.ts` (XUM-6, `.dlg-ds`) | Confirmação desenhada por string no visual atual: × no topo, Cancelar fantasma, botão em pílula, `perigo` em vermelho. |
| `confirmarNoReact` | `web/react/dialogos/confirmar.tsx` | Confirmação em React (Dialog do Base UI). |
| `MenuAncorado` / `montarMenu` | `web/react/dialogos/menu-ancorado.tsx` | Dropdown/menu ancorado num botão (Menu do Base UI). |
| `abrirMenuDeHtmlNoReact` | `web/react/dialogos/menu-de-html.tsx` | Menu do Base UI a partir do HTML de menu que já existe (menus da barra, pílula, fala). |
| `abrirHandoffNoReact`, `abrirLuzNoReact`, `abrirPareamentoNoReact`, `avisarTermosNoReact`, `criarPaletaNoReact`, `abrirMenuModoNoReact`, `abrirMenuIaNoReact` | `web/react/dialogos/*.tsx` | A versão React de cada diálogo e menu específico (ADR-179 item 4). |
| `htmlFormasDoDialogo` / `htmlCoresDoDialogo` | `web/telas/criar-bot.ts` (tela 09 do Paper) | Seletor de forma e de cor do bot. |
| `ICONE` | `web/lib/icones.ts` | Ícones de traço de menus, gaveta e Configurações. |
| `.ds-titulo-*`, `.ds-corpo*`, `.ds-rotulo`, `.ds-legenda`, `.ds-shimmer`, `.ds-esqueleto`, `.ds-kbd` | `web/ds.css` | Tipografia da escala, carregando e atalhos. |
| Tokens (`--base`, `--ink-*`, `--borda-*`, `--fs-*`, `--raio-*`, `--sombra-*`, `--dur-*`, `--font-*`) | `web/tokens.css` | Toda cor, fonte, raio, sombra e duração. Nada literal num componente. |

## 2. Legados e seus substitutos

São 11 componentes marcados com `@deprecated` e barrados no lint.

| Legado | Onde | Por que é legado | Substituto |
|---|---|---|---|
| `pedirGestao` | `web/telas/gestao-agentes.ts` | Diálogo de formulário com o botão cheio (`.bt.pri`) e o pé antigo. | `pedirConfirmacao` (XUM-6) ou `confirmarNoReact` |
| `htmlSeletorForma` | `web/telas/criar-bot.ts` | Seletor de forma do Criar bot antigo (`cb-formas`), duplicado; sem uso no app. | `htmlFormasDoDialogo` |
| `htmlSeletorCor` | `web/telas/criar-bot.ts` | Seletor de cor antigo (`cb-cores`), duplicado; sem uso no app. | `htmlCoresDoDialogo` |
| `abrirDialogoDeHandoff` | `web/telas/dialogo-handoff.ts` | `<dialog>` nativo; só a volta `?dialogos-react=0`. | `abrirHandoffNoReact` |
| `abrirRodarMaisUma` | `web/telas/rodar-mais-uma-dialogo.ts` | `<dialog>` nativo; só a volta. | `confirmarNoReact` |
| `abrirPareamento` | `web/telas/parear-mac.ts` | `<dialog>` nativo; só a volta. | `abrirPareamentoNoReact` |
| `abrirLuz` | `web/telas/luz.ts` | Tela cheia da mídia em `<dialog>` nativo; só a volta. | `abrirLuzNoReact` |
| `abrirMenuModo` | `web/lib/menu-modo.ts` | Dropdown em `<dialog>` nativo; só a volta. | `abrirMenuModoNoReact` |
| `abrirMenuIa` | `web/lib/menu-ia.ts` | Dropdown em `<dialog>` nativo; só a volta. | `abrirMenuIaNoReact` |
| `abrirAvisoDosTermos` | `web/telas/aviso-termos-dialogo.ts` | `<dialog>` nativo; só a volta. | `avisarTermosNoReact` |
| `criarPaleta` | `web/lib/paleta-na-tela.ts` | Paleta ⌘K desenhada por string; só a volta. | `criarPaletaNoReact` |

Os sete "só a volta" continuam no `main.ts` de propósito enquanto existir a chave `?dialogos-react=0` (ADR-179): a
migração deles é apagar o caminho nativo quando a chave sair.

### A confirmar (não marcados)

Precisam de decisão de design/produto antes de virar legado:

| Componente | Onde | Dúvida |
|---|---|---|
| `dialogo` | `web/telas/gestao-agentes.ts` | Abre o `<dialog>` nativo dos menus antigos (`bot-menu`), mas também é a base do `pedirConfirmacao` atual. Legado só para menu? |
| `pedirConsentimentoVoz` | `web/telas/consentimento-voz.ts` | Diálogo nativo com botão cheio, sem versão React própria; migrar para `confirmarNoReact` com corpo próprio? |
| `chaveCelular` | `web/telas/detalhes.ts` | Switch do celular (NOD-382, alvo de 44 px) ao lado do `switchLinha` da NOD-367. Unificar? |
| `segmentado` | `web/lib/linha-config.ts` | Segmentado por string (radiogroup, NOD-119) sem importador; e o `Segmentado` React do Marketplace usa `aria-pressed`. Qual é o padrão? |
| `Segmentado`, `Icone*` | `web/react/marketplace/pecas.tsx` | Peças só do Marketplace: promover a peça comum ou trocar por `ICONE`? |
| `Gira`, `Girando` | `web/react/onboarding/pecas.tsx` | Spinner `ob-gira` ao lado do `.bt-girando` do `ds.css`. |
| `avisoDeEstado` (tom `erro`) | `web/lib/aviso-estado.ts` | Para erro, sobrepõe `avisoErro`; e ainda pinta `.bt.pri` cheio (`ds.css`). |
| `renderPedidosIguais` | `web/telas/pedidos-iguais.ts` | `aprov-card` com o chip "Esc" que o cartão atual tirou. |
| `abrirPreviaDaTroca` | `web/telas/previa-troca-dialogo.ts` | `<dialog>` nativo sem versão React ainda. |
| `confirmarNoReact` (visual) | `web/react/dialogos/confirmar.tsx` | O comportamento é o atual, mas o botão ainda é `bt pri` cheio; o visual atual é o `.dlg-ds` do XUM-6. |
| `.bt.pri` (classe) | `web/estilos.css`, `web/interface.css`, `web/ds.css` | Botão cheio usado em ~120 arquivos por classe, fora do alcance de um lint de import. |

## 3. Usos legados que faltam migrar

13 usos em 5 arquivos (cada linha é um item de migração; linhas de import, chamada e tipo).

| Componente | Arquivo | Linhas |
|---|---|---|
| `pedirGestao` | `web/main.ts` | 72, 6436, 6443, 6449, 6452, 8426, 8818, 9636, 12361, 13754 |
| `pedirGestao` | `tests/unit/web/nod370-confirmar.test.ts` | 2, 63, 73, 84, 95, 105 |
| `htmlSeletorForma`, `htmlSeletorCor` | `tests/unit/web/personagem-adr174.test.ts` | 9, 72, 76, 77 |
| `abrirDialogoDeHandoff` | `web/main.ts` | 7, 1435 |
| `abrirDialogoDeHandoff` | `web/lib/quadro-na-tela.ts` | 17, 292, 3446 |
| `abrirRodarMaisUma` | `web/main.ts` | 55, 2718 |
| `abrirPareamento` | `web/main.ts` | 130, 5622 |
| `abrirLuz` | `web/main.ts` | 76, 8234 |
| `abrirMenuModo` | `web/main.ts` | 88, 4764 |
| `abrirMenuIa` | `web/main.ts` | 89, 4577 |
| `abrirMenuIa` | `tests/unit/web/react/dialogos/menu-ia.test.tsx` | 5, 116 |
| `abrirAvisoDosTermos` | `web/main.ts` | 54, 8165, 8191 |
| `criarPaleta` | `web/main.ts` | 295, 361, 362 |

Cor e fonte literais de antes da regra (migrar para token): `web/lib/icones-arquivo.ts`, `web/telas/onboarding-logos.ts`,
`web/lib/qr.ts`, `web/lib/diagrama-config.ts`, `web/telas/artefatos-vivos.ts`, `web/lib/canvas-motor.ts`,
`desktop/ilha-html.ts`, `desktop/loopback.ts` (TS/TSX); `web/chat-formato.css` e `web/interface.css` (uma
`font-family` cada).

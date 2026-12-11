# ADR-202 — Uma sessão autoritativa para aba e target do navegador

Status: aceita (2026-12-07, XUM-52) · Emenda a [ADR-190](adr-190-o-navegador-do-bot.md), sem mudar perfil, lugar ou
política de aprovação.

## Contexto

O benchmark XUM-51 encontrou três fontes para “onde o bot está”: a aba guardada no gate, a aba ativa anunciada pelo
`agent-browser` e o target real em que o daemon executa. Elas podiam divergir; nesse estado, a vista mostrava uma aba,
enquanto árvore, screenshot ou ação usavam outra, inclusive `about:blank`.

## Decisão

Cada bot tem uma `BrowserSession` em memória, fonte única de `abaId`, `targetId`, URL, geração e referências. A geração
só cresce e toda troca de aba, target, URL, viewport ou desligamento invalida as referências da geração anterior.

Uma observação do stream pode escolher a aba, mas nunca confirma o target. Antes de ler ou agir quando o target não está
confirmado, o gate consulta as abas, prefere uma página HTTP(S) a `about:blank`, seleciona explicitamente a aba no motor,
confere a URL do target e só então confirma a sessão. Abrir e trocar aba confirmam o target com o resultado da própria
operação. Screenshot sob demanda e stream também passam pela reconciliação.

O `targetId` real, quando o `agent-browser` o fornece, atravessa também a ponte remota; versões que ainda não o enviam
usam o id da aba como identidade compatível até a próxima confirmação.

## Consequências

- refs nunca sobrevivem à troca de geração;
- `about:blank` deixa de ganhar de uma página útil já aberta;
- gate, motor local e motor remoto compartilham o mesmo contrato de target;
- snapshot atômico de árvore e imagem continua sendo uma decisão separada.

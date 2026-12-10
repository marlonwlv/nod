# XUM-74 · Detecção tipada de desafios e permissões

## No app real (`evidencia.mp4`, 101 s; DEPOIS gravado no SHA 0c745820)

O nod inteiro (`boot.ts`, o mesmo do `npm start`), com `NOD_LOGIN=stub`, Postgres próprio, a web do build e Chrome +
agent-browser reais no servidor, com a contenção de rede ligada. O turno do Xumbrega chama as ferramentas pelo portão
real, como o turno chamaria; nenhum modelo roda. ANTES = origin/main 57339d30; DEPOIS = este PR.

| Cena | ANTES · origin/main | DEPOIS · PR #535 |
|---|---|---|
| `navegador_abrir` browserleaks.com/geo (o site pede a localização; o Chrome sem janela nega) | `ok: true`, nada sobre a permissão | `desafio: permissao · localizacao · negada`, saída `pessoa_decide_permissao` (pedir ajuda tipo permissao), sem pedido à pessoa |
| `navegador_abrir` authenticationtest.com/totpChallenge (login com o campo "MFA Code") | nada | `desafio: dois_fatores · campo_codigo`, saída `codigo_privado` |
| `navegador_pedir_ajuda` sem tipo ("o site pede o código do seu autenticador") | pedido `outro`: cartão genérico "Já resolvi / Abrir o navegador", sem campo do código | pedido `dois_fatores` (origem: página): o cartão traz o campo privado do código, que vai direto para a página |

Prints: `antes-*.png`, `depois-*.png` e `antes-depois.png`; dados brutos: `app-antes.json` e `app-depois.json`.

## Prova automática

- `tests/unit/adapters/navegadores.test.ts` (XUM-74): 12 casos que falham contra a origin/main e passam aqui.
- `tests/unit/domain/desafio-navegador.test.ts`: o classificador, a lista fechada e a recuperação de todo tipo e detalhe.
- `tests/concurrency/desafio-navegador-chrome.test.ts`: agent-browser + Chromium reais. A localização é negada e lida
  como permissão; o `one-time-code` e o "MFA Code" do login contam como 2FA; o cupom não conta.

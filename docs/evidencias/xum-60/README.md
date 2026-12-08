# XUM-60 · Controle humano e desafios tipados

Portão real (`criarNavegadores`) sobre o motor real (agent-browser + Chromium 1255), com os repositórios do tamanho
do que o portão usa (como no teste de unidade). ANTES = origin/main a485e5f6; DEPOIS = este branch. O site de teste é
local, então a contenção de rede (XUM-56) fica desligada só neste roteiro.

| Cena | ANTES | DEPOIS |
|---|---|---|
| Lote `clicar Continuar` (abre um reCAPTCHA) → `clicar Próximo passo` | os dois cliques rodam; controle segue com o bot | para no passo 1, `estado: aguardando_pessoa`, `desafio_humano: {tipo: "captcha"}`, controle com a pessoa |
| Ajuda aberta para CAPTCHA e chega um código pelo campo privado | código `481516` digitado na página | `estado_invalido`; campo vazio |

O roteiro (`evidencia-xum60.mts`) fica anexado ao card; os resultados brutos estão em `antes.json` e `depois.json`.

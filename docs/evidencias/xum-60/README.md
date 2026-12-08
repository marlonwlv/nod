# XUM-60 · Controle humano e desafios tipados

## No app real (`evidencia.mp4`, 75 s; DEPOIS gravado no SHA 96446086)

O nod inteiro (`boot.ts`, o mesmo do `npm start`), `NOD_LOGIN=stub`, Postgres próprio, web do build de cada lado e
Chrome + agent-browser reais no servidor. O turno do Xumbrega roda pelo portão real um lote `abrir` a demo pública do
reCAPTCHA (google.com/recaptcha/api2/demo) → `ler`. Nenhum modelo roda: a ferramenta é chamada como o turno chamaria.

| | ANTES · origin/main | DEPOIS · PR #519 |
|---|---|---|
| Lote | os 2 passos rodam, `ok: true`, sem desafio | para no passo 1, `estado: aguardando_pessoa`, `desafio_humano: {tipo: "captcha"}` |
| Controle no servidor logo depois | `bot` | `pessoa` |
| Conversa | nenhum pedido | cartão "A Xumbrega precisa de você no navegador" (CAPTCHA) |
| Painel | só vira da pessoa quando ela abre por conta própria | já com ela: faixa "Precisa de você" e "Você está no controle · Já resolvi" |

Prints: `app-antes-*.png`, `app-depois-*.png`; dados brutos: `app-antes.json`, `app-depois.json`.

## Complemento: o portão isolado (`complemento-portao.mp4`)

Portão real (`criarNavegadores`) sobre o motor real (agent-browser + Chromium 1255), com os repositórios do tamanho
do que o portão usa (como no teste de unidade). ANTES = origin/main a485e5f6; DEPOIS = este branch. O site de teste é
local, então a contenção de rede (XUM-56) fica desligada só neste roteiro.

| Cena | ANTES | DEPOIS |
|---|---|---|
| Lote `clicar Continuar` (abre um reCAPTCHA) → `clicar Próximo passo` | os dois cliques rodam; controle segue com o bot | para no passo 1, `estado: aguardando_pessoa`, `desafio_humano: {tipo: "captcha"}`, controle com a pessoa |
| Ajuda aberta para CAPTCHA e chega um código pelo campo privado | código `481516` digitado na página | `estado_invalido`; campo vazio |

O roteiro (`evidencia-xum60.mts`) fica anexado ao card; os resultados brutos estão em `antes.json` e `depois.json`.

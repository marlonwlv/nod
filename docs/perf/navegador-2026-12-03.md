# Perf do navegador do bot — por que está lento e o que muda

Chico (QA), 03/12/2026. Repo `marlonwlv/nod`, base `origin/main` 90985772 (rc.16). Branch `frente/lentidao-do-navegador-do-bot-1534ff`.

**Resumo.** No caminho do PC (o navegador roda na máquina da pessoa e o servidor manda cada comando pelo long-poll),
**31% do tempo de um roteiro típico não era o Chrome: era a fila e o portão** (5,8 s de 17 s, medido no localhost, sem
rede). Três correções de baixo risco tiram 89% disso e metade do Chrome a frio: o roteiro foi de **16,9 s para 13,1 s
(mediana de 3, −23%)**. Tirando o g1, que demora porque o site é pesado: **9,8 s → 5,4 s (−45%)**. O que sobra é o
Chrome, o site e o tamanho da leitura que vai ao modelo (até 21 mil tokens por `navegador_ler`).

## Como medi

- **Máquina:** Linux nod-motor-teste, 8 vCPU, 31 GB, Chrome for Testing 159, agent-browser 0.43.0. **O Windows da Orgo
  (computer-2511) está fora: a ORGO_API_KEY dá 401.** O que é específico do Windows está marcado como **hipótese**.
- **Ponta a ponta** (`tests/concurrency/navegador-medir-pc-chrome.test.ts`, opt-in `NOD_MEDIR_NAVEGADOR=1`): servidor
  completo + ponte HTTP real + o laço da máquina como `win32` (o mesmo do app do Windows) + o motor de verdade. O bot
  chama as ferramentas pelo HTTP interno, como o CLI. Separa o tempo do motor (na máquina) do tempo de canal+portão.
- **Só o motor** (`scripts/medir-navegador.ts`): cada processo do agent-browser cronometrado, árvore, CPU e RAM (PSS) do
  Chrome; e o mesmo roteiro direto pelo Playwright (uma conexão CDP) como piso.
- **Roteiro:** abrir Wikipedia pt → ler → preencher a busca "Machado de Assis" → Enter → ler → clicar "Dom Casmurro" →
  texto → abrir g1 → ler → print. Bot em modo total (sem aprovações no meio), ninguém assistindo a vista.
- Os relatórios de QA citados (`qa-navegador-no-windows-4a7239`, `aceite-rc-14-no-windows-3e2391`) **não estão nesta
  máquina**; usei os números do pedido (50 processos, 3,6 GB em 3 abas, tarefas de 13–19 s, CPU 93% em 2 vCPU).

## O caminho de uma ação (PC/Mac)

```
modelo → POST /api/interno/ferramentas/navegador_x  (servidor)
  → portão  src/adapters/fundo/navegadores.ts  passo() → comPasso() → efeito() → conferirDesafio()
     cada ferramenta = 2 a 4 operações do motor (ex.: clicar = caixa + clique + url + detector de CAPTCHA)
  → motor remoto  src/adapters/navegador/motor-remoto.ts → canal-maquina.ts enviar() (fila em memória)
  → long-poll  POST /api/maquina/navegador/puxar  src/adapters/http/rotas/ponte.ts:599 (a máquina puxa)
  → laço da máquina  src/adapters/executor/navegador.ts:318 → motor local
  → motor-agent-browser.ts rodar():589 → spawn de UM processo do CLI agent-browser por operação
     → daemon do agent-browser (vivo entre comandos) → CDP → Chrome
  → POST navegador/resultado → canal resolve → portão → resposta ao modelo
```

## Medido (mediana de 3 rodadas ponta a ponta, ms)

| Passo | Antes | Depois | Motor (depois) | Canal+portão antes → depois | Ops |
|---|---:|---:|---:|---:|---|
| abrir Wikipedia (Chrome a frio) | 2473 | 1265 | 1171 | 668 → 94 | 3 |
| ler Wikipedia | 533 | 212 | 156 | 376 → 57 | 2 |
| preencher busca | 787 | 108 | 52 | 727 → 56 | 3 → 2 |
| tecla Enter | 1316 | 712 | 638 | 917 → 74 | 4 |
| ler resultado (artigo) | 2115 | 2051 | 1976 | 332 → 78 | 2 |
| clicar resultado | 1300 | 159 | 91 | 1203 → 64 | 4 → 3 |
| texto do artigo | 303 | 94 | 35 | 268 → 59 | 1 |
| abrir g1 | 7109 | 6554 | 6487 | 556 → 66 | 3 |
| ler g1 | 505 | 643 | 578 | 323 → 51 | 2 |
| ver g1 (print) | 558 | 194 | 125 | 436 → 62 | 2 |
| **Total** | **16 882** (16,6–18,6 s) | **13 110** (12,1–13,6 s) | | **5 784 → 666** | 26 → 24 |

Outros números:
- **Playwright direto, mesmo roteiro:** 8,3–9,3 s (abrir a frio com o launch: 0,5 s; ler o artigo: 0,6 s; g1: 5–6 s).
- **Custo fixo de um processo do agent-browser** (`get url`): 10–16 ms no Linux. 25–29 processos por roteiro.
- **Chrome a frio:** a "pergunta da identificação" (`eval navigator.userAgent` numa sessão à parte + `close`) custava
  0,77 s com o Chrome no cache do disco e 2,0 s na primeira vez, **antes** do `open` (1,0–1,8 s).
- **Leitura:** Wikipedia capa 306 refs / 16 mil chars (~4,6 mil tokens); **artigo "Machado de Assis": 3 251 refs, 180
  mil chars (~51 mil tokens)** — o proxy corta em 75 mil chars, então o modelo recebe ~21 mil tokens numa leitura; g1:
  112 refs / 7,6 mil chars. O `snapshot -i` do artigo leva 1,5–2,0 s no agent-browser (Playwright `ariaSnapshot`: 0,6 s).
- **Chrome:** 25 processos, **PSS 1,2 GB, soma do RSS 3,3 GB**, 32–42 s de CPU no roteiro. A soma do RSS conta a mesma
  memória várias vezes: os "3,6 GB" do QA no Windows (Gerenciador de Tarefas) devem ser a mesma conta (hipótese).

## Gargalos, priorizados (impacto × esforço)

| # | Gargalo | Número | Onde | Melhoria | Impacto | Esforço | Status |
|---|---|---|---|---|---|---|---|
| 1 | Long-poll olha a fila a cada 250 ms: cada operação espera parada | canal+portão 5,8 s de 17 s; ~220 ms por operação | `rotas/ponte.ts:616` (`await esperar(250)`) | Acordar o long-poll no `enviar` do canal (`esperarComando`) | Alto | Baixo | **Feito** — 5,8 s → 0,67 s |
| 2 | Chrome extra a frio para perguntar a identificação, a cada processo do motor/app | 0,77–2,0 s no 1º comando | `motor-agent-browser.ts:544` (`identificacaoDoChrome`) | Guardar no disco por binário (caminho+tamanho+data do agent-browser e do Chrome) e por 24 h | Alto no 1º uso (app reaberto, motor reiniciado) | Baixo | **Feito** — 2,47 s → 1,27 s |
| 3 | Caixa do alvo + anel de 300 ms em todo clique/preencher, mesmo sem ninguém vendo | +1 operação e +300 ms por clique | `navegadores.ts:1202` e `:1145` (`MS_MIRAR_ANTES`) | Só com a vista ao vivo aberta (`vivo.assistindo`) | Médio (rotinas e bots em 2º plano) | Baixo | **Feito** — clicar 1,30 s → 0,16 s |
| 4 | Operações extras por ferramenta: `url` depois de clicar/tecla, detector de CAPTCHA depois de abrir/ler/clicar/tecla/ver, `tab` depois de abrir | 10 das 24 operações do roteiro; no PC real cada uma = 1 ida e volta de rede + 1 processo | `navegadores.ts:1111-1118`, `:1467`, `:1028` | Um `eval` só que devolve `{url, desafio}`; ou uma operação composta "pós-ação" que roda na máquina (1 ida e volta) | **Alto no Windows/rede** (hipótese: 10 × RTT 50–150 ms + 10 × spawn) | Médio | Proposto |
| 5 | Um processo do CLI por operação | 10–16 ms no Linux; **Windows: hipótese 50–150 ms** (CreateProcess + Defender varrendo `agent-browser.exe` e o conhost) × 25–29 | `motor-agent-browser.ts:502` (`executorPadrao`) e `:589` | Falar direto com o daemon (socket/porta que o CLI já usa) ou `agent-browser batch` para as compostas | Alto no Windows | Médio-alto (protocolo do daemon não é API pública; versão fixa 0.43.0 ajuda) | Proposto |
| 6 | Leitura enorme vai inteira ao modelo | até 75 mil chars (~21 mil tokens) por `navegador_ler`; fica no contexto dos passos seguintes | `navegadores.ts:1033-1040`; corte em `shared/constantes.ts:72` | Teto próprio do navegador (~20 mil chars) com "use `dentro` ou `ler_mais`"; ou `snapshot -i -c -d N`; ou `--delta` nas releituras da mesma página | **Alto no tempo do modelo** (não medido aqui: depende do modelo) | Médio (muda o comportamento do bot; pede avaliação com o Mr Mime/QA Sintético) | Proposto |
| 7 | `snapshot -i` lento em página grande | 1,5–2,0 s no artigo (Playwright 0,6 s) | agent-browser 0.43.0 | Leitura com escopo (`dentro: "main"`) por padrão em páginas grandes; reportar upstream | Médio | Médio | Proposto |
| 8 | `abrir` espera o `load` de sites pesados | g1: 6,2–8,5 s (Playwright 5–6 s) | agent-browser `open` | Medir `--wait domcontentloaded`/commit e ler logo; a leitura vazia já manda esperar | Médio | Baixo-médio | Proposto (medir antes) |
| 9 | Chrome pesado no Windows | 25 processos / 1,2 GB PSS aqui; 50 processos / 3,6 GB e CPU 93% em 2 vCPU no QA | flags em `ARGS_CHROME_DO_BOT` | Hipótese: `--renderer-process-limit=2`, `--disable-background-networking`, `--disable-component-update`, `--disable-renderer-backgrounding` off; excluir a pasta do perfil do Defender na instalação | Médio | Baixo (flags) / médio (Defender pede admin) | Proposto, confirmar no Windows |
| 10 | Stream ao vivo (#332) | não medido (sem espectador no roteiro) | `vivo.ts`, `INTERVALO_QUADRO_MS` | Conferir CPU com a vista aberta no Windows; baixar a taxa de quadros quando a janela não está em foco | ? | Baixo | Confirmar no Windows |
| 11 | Mesmo long-poll de 250 ms no computador | — | `rotas/ponte.ts:470` e `:572` | Mesmo acordar por evento no canal do computador | Médio | Baixo | Proposto |

## O que foi feito (branch `frente/lentidao-do-navegador-do-bot-1534ff`)

1. **Long-poll acorda no comando** — `canal-maquina.ts`: `esperarComando(maquinaId, ms)`; `enviar` acorda quem está
   no long-poll da máquina. `ponte.ts`: o laço troca `esperar(250)` por `canal.esperarComando(id, 250)` (os 250 ms
   seguem para presença, drenagem e socket fechado). Teste: `navegador-maquina.test.ts`.
2. **Identificação do Chrome guardada** — `motor-agent-browser.ts`: `identidade.json` na pasta dos navegadores, chave =
   plataforma + caminho/tamanho/data do agent-browser e do Chrome, vale 24 h; o conteúdo do arquivo é conferido (só
   identificação de Chrome com janela, sem quebra de linha, até 400 chars); gravação atômica (tmp + rename), 0600.
   Teste: `motor-agent-browser.test.ts`.
3. **Caixa e anel só com alguém assistindo** — `navegadores.ts` ganha `assistindo?(escopo, agenteId)` (ausente =
   assistindo, como antes); `vivo.ts` ganha `assistindo`; `compor.ts` liga os dois. Testes: `navegadores.test.ts`,
   `navegador-vivo.test.ts`.
4. Medidores: `tests/concurrency/navegador-medir-pc-chrome.test.ts` (opt-in) e `scripts/medir-navegador.ts`.

## Para confirmar no Windows quando a chave da Orgo voltar

1. Rodar o mesmo roteiro no app rc.16 e no build deste branch e comparar o tempo por ferramenta (o canal+portão deve
   cair para ~100 ms por ferramenta mais o RTT até o servidor).
2. **Custo de um processo do `agent-browser.exe`** (`Measure-Command { agent-browser get url --session … }` × 20), com e
   sem a pasta do nod excluída do Defender. Se passar de ~50 ms, a #5 sobe para o topo.
3. **Chrome a frio** no 1º `navegador_abrir` depois de reabrir o app: deve cair o tempo da sessão de identidade (conferir
   que `%LOCALAPPDATA%\…\navegadores\identidade.json` aparece e que o Chrome atualizado refaz a pergunta).
4. **Memória e CPU** com 1 e 3 abas pelo PSS/"Conjunto de trabalho privado", não pela soma; testar as flags da #9.
5. CPU do stream ao vivo com a vista aberta (#10) e em 2 vCPU.
6. RTT real servidor↔PC por operação (o `canal+portão` do medidor, agora com rede) para dimensionar a #4.

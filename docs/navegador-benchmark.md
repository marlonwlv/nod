# Benchmark contínuo do navegador remoto (XUM-75)

O épico P2 do benchmark XUM-51 pediu um benchmark que meça o navegador do bot como o bot o usa: correção, turnos,
bytes, latência e recuperação em cenários reais, e não só a latência média. Ele roda toda noite e à mão, sobre o
caminho inteiro de produção do navegador remoto, e fica vermelho quando alguma métrica piora contra a base guardada.

## O que roda

`tests/concurrency/navegador-benchmark-chrome.test.ts`, com a bancada de `tests/helpers/navegador-benchmark/`:

- **Caminho real, nada falso no comando**: servidor completo com `NOD_NAVEGADOR_NA_MAQUINA=1` → ponte HTTP de verdade
  (chave de máquina, long-poll `navegador/puxar`) → laço do navegador da máquina (o mesmo do app do Mac e do motor do
  Windows/Linux) → motor agent-browser → o Chromium fixado da CI. O bot chama as ferramentas pelo HTTP interno com o
  token do turno, como o CLI, no modo de aprovação `total`.
- **Sites locais por nome** (`loja.nod-bench.test`, `provedor.nod-bench.test`): o `.test` nunca resolve na internet; a
  contenção de rede é a real (XUM-56), só com o resolvedor trocado para esses nomes darem 127.0.0.1.
- **Perfil limpo**: cada repetição de cada cenário usa um bot novo (a pasta do Chrome é por bot).
- **Certo é o que o site confirma**: nas jornadas que mudam algo (formulário, carrinho, autorização, remoção, login), o
  servidor dos sites guarda os POST/DELETE e a jornada só conta quando chegou o pedido com os valores esperados. Nas de
  leitura (preço, relatório, página depois da queda), conta quando o bot achou o valor que o site serviu.

Os cenários são roteiros de bot com as reações de um modelo bem comportado (ler de novo quando a busca ainda não
respondeu, ler de novo quando a referência venceu, listar as abas quando o popup não virou a aba ativa). Assim o número
de chamadas mede o portão: uma resposta que já traz o que o bot precisa poupa chamadas, uma que chega cedo demais custa.

| Cenário | Jornada | O que pega |
|---|---|---|
| `leitura` | abre um produto e acha o preço numa tabela | leitura básica, bytes de uma página comum |
| `formulario` | preenche nome e e-mail, escolhe o plano, marca os termos e salva | refs, `selecionar`, `marcar`, POST com os valores |
| `spa_busca` | busca numa SPA que responde em 400 ms, abre o item por `pushState` e põe no carrinho | assentamento (XUM-64), rota sem recarregar |
| `popup_oauth` | entra por popup de outro site, autoriza e volta à página que abriu | popup como aba (XUM-65), `postMessage`, `window.close` |
| `dialogo` | tira um item e aceita o `confirm` do site | janela do site bloqueante (XUM-60/69) |
| `pagina_longa` | acha o status de um pedido num relatório de 1.500 linhas | bytes de árvore grande (XUM-72) |
| `sessao_persistente` | entra por cookie, o Chrome fecha por baixo e a sessão continua | perfil persistente, sem login de novo |
| `queda_chrome` | o Chrome morre (SIGKILL) e o bot volta a ler | recuperação de crash/OOM |
| `queda_ponte` | a rede servidor→máquina cai por 3 s | reconexão do long-poll |

E o **stream**: a vista ao vivo numa página animada (a página inteira muda a cada quadro, o pior caso honesto),
medida no produtor (o WebSocket do agent-browser na máquina) por 5 s.

## O que se mede

Por cenário, com 3 repetições por padrão (`scripts/navegador-benchmark/medidas.ts`):

- **Acerto**: jornadas certas / repetições.
- **Chamadas**: mediana das chamadas de ferramenta por jornada (os turnos do bot).
- **Bytes ao modelo**: mediana do texto (UTF-8) mais a imagem (decodificada) que voltaram ao modelo por jornada.
- **Latência**: p50/p95 da jornada e de cada chamada, e p50/p95 por ferramenta.
- **Portão + ponte**: a fração do tempo das chamadas que não é o motor da máquina (o motor passa por um cronômetro).
- **Aprovações**: chamadas que pararam num pedido à pessoa. No modo `total`, qualquer uma é um bug.
- **Recuperação** (só nos cenários de falha): tempo do momento da falha até a primeira chamada que voltou a funcionar, e
  quantas chamadas isso custou.
- **Stream**: quadros, kbit/s, quadros/s e kB por quadro.

## Comparação com a base

`docs/navegador-benchmark/base.json` guarda, por cenário, acerto, chamadas, bytes, p95 da jornada e p95 da recuperação.
O job reprova quando:

- alguma jornada sai errada (acerto abaixo de 100%) ou algum cenário da base sumiu;
- o bot precisou de **uma chamada a mais** que a base (o roteiro é fixo: chamada a mais é o portão piorando);
- os bytes ao modelo passaram de **15%** acima da base (a imagem JPEG varia uns bytes entre Chromes);
- o p95 da jornada passou de **2× a base + 1,5 s**, ou o p95 da recuperação de **2× a base + 5 s** (o runner
  hospedado oscila; só regressão grande de tempo reprova);
- o stream da vista ao vivo não foi medido (a vista não abriu ou não mandou quadro: o relatório ficaria sem o dado do
  codec).

Chamada a menos e cenário novo não reprovam: o resumo avisa para atualizar a base.

## Rodar e atualizar a base

- **Toda noite** às 06:30 UTC e **à mão** em Actions → `navegador-benchmark` → Run workflow (escolhe as repetições). O
  resumo vai para a página do run; `relatorio.json`, `rodadas.json` (cada chamada de cada jornada) e `resumo.md` vão
  para o artefato. Não bloqueia PR nem deploy.
- **Local** (com o Postgres de teste migrado e um Chromium):

  ```bash
  NOD_NAVEGADOR_BENCH=1 NOD_CHROME=<chrome> DATABASE_URL_TEST=… DATABASE_URL_DONO=… \
    npx vitest run --project concurrency tests/concurrency/navegador-benchmark-chrome.test.ts
  ```

  `NOD_BENCH_REPETICOES` (1 a 20), `NOD_BENCH_CENARIOS=leitura,dialogo` (só alguns; a comparação fica só com eles),
  `NOD_BENCH_SAIDA` (a pasta do relatório) e `NOD_BENCH_DEPURAR=1` (imprime o que o modelo leu em cada chamada).
- **Atualizar a base** quando uma melhora entrar de propósito: Run workflow com "Regravar a base" marcado; a base nova
  vem no artefato (`base.json`) e entra num PR, revisada como código. A regravação reprova sem gravar quando alguma
  jornada sai errada ou o stream não mede, e a rodada parcial (`NOD_BENCH_CENARIOS`) só troca os cenários que rodou. A
  base deve sair do runner do GitHub, não de uma máquina de desenvolvimento: a origem gravada diz onde ela foi medida e
  o teste de unidade reprova `base.json` que não saiu do runner.
- **Por que só o runner** (11 de dezembro de 2026, run 48731101948): a primeira noite reprovou 4 cenários por bytes com
  a base medida na máquina de engenharia. O texto que volta ao modelo era idêntico byte a byte; o JPEG das leituras saía
  11–20% maior no runner com o mesmo Chrome 156 (outra renderização de fontes). Não era regressão: a base foi regravada
  com esse run e a folga de 15% nos bytes continua.

## Medidas e o que elas já mostram

A base de `base.json` hoje é a do run noturno 48731101948 no runner do GitHub (imagem 11–20% maior que nas medidas abaixo, texto igual). As duas medidas abaixo, feitas na máquina de engenharia: Linux x64, Chrome
for Testing 156, 3 repetições, 27/27 jornadas certas e nenhuma aprovação no modo total.

| Cenário | Chamadas antes → depois | Bytes ao modelo antes → depois | Jornada p95 antes → depois | Recuperação p95 antes → depois |
|---|---|---|---|---|
| leitura | 2 → 2 | 24.166 → 24.321 | 9,2 s → 5,7 s | — |
| formulario | 7 → 7 | 18.378 → 18.533 | 14,2 s → 10,0 s | — |
| spa_busca | 7 → 7 | 49.511 → 49.666 | 15,0 s → 11,6 s | — |
| popup_oauth | 6 → 6 | 44.590 → 44.745 | 16,8 s → 13,7 s | — |
| dialogo | 4 → 4 | 16.361 → 16.999 | **38,1 s → 5,5 s** | — |
| pagina_longa | 2 → **3** | **294.159 → 182.332** | 8,0 s → 4,7 s | — |
| sessao_persistente | 6 → 6 | 27.134 → 28.568 | 14,5 s → 10,4 s | — |
| queda_chrome | 5 → 5 | 53.775 → 49.024 | 11,4 s → 7,9 s | 6,0 s → 4,7 s |
| queda_ponte | 3 → 3 | 48.014 → 48.169 | 8,7 s → 7,0 s | 3,9 s → 3,8 s |

"Antes" é a `main` de 10 de dezembro de 2026 (`c091ea56`); "depois" é a de 11 de dezembro, com XUM-66 a XUM-74 já
dentro. O que dá para ler:

- **O `confirm` do site prendia o clique por ~32 s** (p95 de `navegador_clicar` no `dialogo`); com o XUM-69 a jornada
  inteira caiu de 38 s para 5,5 s.
- **O relatório longo ficou 38% mais leve e custa uma chamada a mais**: com o XUM-72 a leitura vem paginada (~77 kB de
  texto em vez de ~189 kB), e a linha procurada não está na primeira página, então o bot pede o texto da página. É a
  troca esperada; a base nova já tem as 3 chamadas.
- **A imagem é o grosso dos bytes**: toda leitura traz o JPEG da mesma geração (XUM-53), 60–95% dos bytes ao modelo.
- **Recuperação**: o Chrome morto volta em ~4–5 s com 3 chamadas (ler falha → abrir → ler); a ponte cortada por 3 s
  volta sozinha na primeira chamada, ~0,8 s depois de a rede voltar.
- **O texto das respostas cresceu ~150 bytes por jornada** (os campos novos de telemetria e estado da página): dentro
  da folga, mas é o tipo de deriva que o benchmark existe para mostrar.

## Codec de vídeo no produtor

O XUM-75 pediu para avaliar codec de vídeo no produtor **só se necessário**. A regra fica no código
(`CODEC_TETO_KBPS`, 2 Mbit/s, o que um celular em 4G fraco sustenta) e a decisão sai em todo relatório.

Na página animada (o pior caso: a página inteira muda a cada quadro), 1280×720, o produtor manda entre 5,5 e 11,8
Mbit/s conforme a carga da máquina (28 a 60 quadros/s, ~24,5 kB por quadro), antes e depois do XUM-71. Pela regra,
**vale avaliar** codec de vídeo no produtor, mas só para esse pior caso. A medida é no produtor, sem ninguém assistindo
por uma rede lenta, então ela ainda não passa pela qualidade adaptativa do XUM-71 (que baixa resolução, JPEG e
quadros/s pela banda de quem assiste). O próximo passo é medir a vista por uma rede de ~1,5 Mbit/s; se mesmo com o
XUM-71 o stream animado passar do teto, abre-se um card de codec (H.264/VP8 no produtor, sem reencodar JPEG no cliente,
como o XUM-51 recomendou).

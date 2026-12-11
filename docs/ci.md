# CI: uma vez, no lançamento

Definido em 2026-12-02 ("CI só no lançamento", aprovado pelo Marlon). A suíte completa leva de 10 a 25 minutos, e
antes ela rodava duas vezes por lançamento: no PR e de novo na `main`, sobre o merge squash, antes do deploy. Agora ela
roda uma vez, no PR, e a `main` só repete quando não dá para provar que o código é o mesmo.

## Na máquina

Enquanto trabalha, rode só os testes do que mudou e o typecheck:

```bash
npx vitest run caminho/do/teste.test.ts   # ou a pasta do que você mexeu
npm run typecheck
```

A suíte completa (`npm run check`) não é mais etapa obrigatória na máquina. Ela fica para quando a mudança é transversal
(config do vitest, helpers de teste, migração) ou para investigar algo que só a CI pegou.

## No PR

1. Trabalhe em rascunho: o PR rascunho não roda CI.
2. Antes de pedir a CI, traga a `main` para o branch (`git merge origin/main`, sem rebase). Com o branch em dia, o
   lançamento usa a CI do PR e a `main` não roda tudo de novo (ver abaixo).
3. `gh pr ready <n>` e `gh pr checks <n> --watch`: essa é a CI do lançamento, e ela roda a suíte inteira, sempre.
4. Verde: merge squash. Se a `main` andou entre a CI e o merge, o merge ainda vale; só a `main` vai rodar a suíte antes
   do deploy.

A CI nunca pula no PR, nem em PR de documentação.

## Na `main`: a CI do PR vale quando o código é o mesmo

No push à `main`, o job `equivalente` do `ci.yml` (`scripts/ci/ci-equivalente.ts`) confere pela API do GitHub, com o
token só de leitura:

1. o commit é o merge squash de **um** PR mesclado na `main`;
2. a **árvore** do commit é igual à árvore do head do PR, e o head **contém** a `main` de antes do merge (o pai do
   commit). Isso só acontece quando o PR estava em dia com a `main` no merge, e então o squash é byte a byte o código
   que a CI do PR testou. Só a árvore não basta: com um revert na `main` entre a CI e o merge, a árvore bate, mas a CI
   do PR testou o head junto com o que o revert tirou;
3. um run do `ci.yml` de `pull_request` nesse head terminou `success`, com cada check obrigatório da proteção da `main`
   (`lint-typecheck`, `unit`, `integracao`, `e2e 1/2`, `e2e 2/2`, `navegador`, `gitleaks`) em `success` e nenhum job
   falho ou cancelado. O run do PR rascunho, com tudo pulado, não conta.

Provado, os jobs da suíte pulam, o run do `ci` fecha verde em segundos e o `deploy.yml` segue, como sempre, depois do
`ci` verde. Faltando qualquer prova (push direto, revert, a `main` andou, API fora do ar), a suíte roda inteira na
`main` antes do deploy, como antes. O resumo do job diz qual dos dois aconteceu e por quê.

O `deploy.yml` não mudou: ele continua esperando o `ci` verde do push à `main`.

Por que não ligar o "Require branches to be up to date" na proteção: ele obrigaria a atualizar o branch e rodar a CI de
novo a cada merge de outra pessoa, mesmo quando ninguém vai lançar agora. A conferência da árvore dá a mesma garantia só
quando importa, e a `main` cobre o resto.

## Rodar a suíte inteira na `main`

- À mão: Actions → `ci` → Run workflow (qualquer branch). Roda sempre a suíte inteira e não faz deploy.
- Toda noite, às 05:30 UTC, a suíte inteira roda na `main` (também sem deploy) e pega o que só aparece com o tempo.
- O `fuzz-noturno` segue às 06:00 UTC.
- O `navegador-benchmark` (XUM-75) roda às 06:30 UTC: mede o navegador remoto contra a base e fica vermelho com regressão
  ([navegador-benchmark.md](navegador-benchmark.md)). Não bloqueia PR nem deploy.

## Testes instáveis: quarentena

Um teste que cai na CI sem relação com o diff não pode segurar o lançamento:

1. Se der, corrija a causa na hora: espere pelo evento em vez do relógio e isole os dados.
2. Se não der, ponha o teste em `tests/quarentena.ts`, com o arquivo, o nome completo (os `describe` e o `it`,
   separados por " > "), a issue no Linear (team NOD), a data e o motivo, com os runs que caíram.
3. Na CI, os passos obrigatórios pulam o teste com a issue na nota (`↓ … [quarentena NOD-xxx]`), e o passo
   "Quarentena (não bloqueia)" do mesmo job roda só os testes da lista (`NOD_QUARENTENA=so`), com `continue-on-error`.
   A queda aparece no log e na anotação, mas o job fica verde.
4. Fora da CI nada muda: na máquina de quem mexe, o teste roda como sempre.
5. Sair da quarentena é corrigir a causa e tirar a linha no mesmo PR. Nenhum teste é apagado.

O `retry` do vitest na CI (uma segunda tentativa, desde 2026-11-04) continua valendo para todos os testes.

### Em quarentena

| Teste | Issue |
|---|---|
| `rotina-no-chat-chrome`: NOD-444, caso 390 (celular) | NOD-512 |
| `atualizacao-windows`: o PowerShell solto roda o script interno | NOD-513 |
| `atualizacao-windows`: o script sobrevive ao taskkill /T | NOD-514 |

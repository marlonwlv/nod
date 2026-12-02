/**
 * Quarentena de testes instáveis (definido em 2026-12-02, "CI só no lançamento"). Um teste daqui que cai na CI sem
 * relação com o diff não bloqueia mais o lançamento: nos jobs obrigatórios ele é pulado (com a issue na nota) e roda
 * num passo à parte, `continue-on-error`, no mesmo job (tests/setup/quarentena.ts, scripts/ci/quarentena.ts). O teste
 * NÃO é apagado nem muda: fora da CI (na máquina de quem mexe) ele roda como sempre.
 *
 * Regras:
 * - Só entra o que caiu na CI sem relação com o diff (o run e o motivo vão no campo `motivo`) e não deu para corrigir
 *   na hora. O que dá para corrigir (espera por evento em vez de tempo, isolamento de dados) se corrige.
 * - Cada entrada tem uma issue no Linear (team NOD). Sair da quarentena = corrigir a causa e tirar a linha daqui, no
 *   mesmo PR. O passo da quarentena mostra se ele ainda cai: verde por uma semana não basta, precisa da causa.
 * - `teste` é o nome completo como o vitest mostra: os `describe` e o `it`, separados por " > ".
 */
export type EmQuarentena = {
  arquivo: string;
  teste: string;
  issue: string;
  desde: string;
  motivo: string;
};

export const QUARENTENA: readonly EmQuarentena[] = [
  {
    arquivo: "tests/concurrency/rotina-no-chat-chrome.test.ts",
    teste: "NOD-444: “+ Nova” rotina começa no chat (Chrome real) > 390 (celular, toque): “Nova rotina” do perfil fecha o perfil e abre a conversa com a frase e o foco; completar e enviar mostra o card",
    issue: "NOD-512",
    desde: "2026-12-02",
    motivo: "7 quedas nos jobs navegador 1/2 e 2/2 entre 25/11 e 02/12 (runs 46801902415, 46709185595, 46579064772…), em PRs que não tocam a tela de rotinas; o card aparece e a mensagem da pessoa não está na conversa. Não reproduz local (10/10, inclusive com o Chromium da CI).",
  },
  {
    arquivo: "tests/windows/atualizacao-windows.test.ts",
    teste: "a troca do motor no Windows de verdade (#358) > o PowerShell solto roda o script interno (o detached não roda)",
    issue: "NOD-513",
    desde: "2026-12-02",
    motivo: "Caiu nas duas tentativas (41,6 s) no windows-latest hospedado sem relação com o diff; depende do tempo de partida do PowerShell no runner.",
  },
  {
    arquivo: "tests/windows/atualizacao-windows.test.ts",
    teste: "a troca do motor no Windows de verdade (#358) > o script sobrevive ao taskkill /T do motor que o disparou (o PararMotor da instalação)",
    issue: "NOD-514",
    desde: "2026-12-02",
    motivo: "Caiu nas duas tentativas no windows-latest hospedado sem relação com o diff; o script dorme 2 s + 2 s e a espera de 45 s cobre um PowerShell que às vezes nem sobe.",
  },
];

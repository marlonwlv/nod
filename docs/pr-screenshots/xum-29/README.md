# XUM-29 · QR nítido e controle no navegador ao pedir ajuda

PR: https://github.com/marlonwlv/nod/pull/453

[Vídeo antes/depois](./antes-depois.mp4) · [Antes](./antes-clique.png) · [Depois](./depois-clique.png)

## Reprodução e resultado

Chrome real, agent-browser 0.43.0, componente `montarVistaNavegador` real servido por Vite,
`criarVivoNavegador` → `criarVivoDaMaquina` → ponte HTTP/WebSocket → `iniciarNavegadorDaMaquina`
→ stream local. A fila de máquina e o relay são os do produto. O estado de ajuda e as operações REST
são controlados pela bancada; não se usa banco nem turno de IA. A máquina anuncia o caminho `darwin`,
mas o processo de Chrome roda em Linux. A página de vinculação e o QR são sintéticos, locais, sem login.

O viewport da página é 800×1000. Antes, o stream anuncia 1280×720 e envia JPEG 576×720; a imagem
visível e o cálculo da posição divergem. Clicar no centro de Recarregar QR não renova o código.
Depois, o JPEG é 800×1000 e o quadro leva o viewport correto: o mesmo clique renova o QR. A barra
recarrega a página e Devolver retorna o controle ao bot. A pílula explicita o controle da pessoa.

O decodificador jsQR reconheceu o QR sintético nos dois casos. Reproduzimos a perda de resolução,
mas não uma falha de escaneamento do QR real do WhatsApp; também não comprovamos login real,
execução em hardware macOS ou retomada de um turno persistido. Nada do WhatsApp foi acessado.
A resolução nova exige atualizar o motor/app e iniciar um daemon novo; servidor e web corrigem as
coordenadas e a indicação de controle. Daemons antigos ainda transmitem com a qualidade anterior.

## Verificação

Quatro regressões falharam antes: viewport sobrescrito por status, quadro com coordenadas erradas,
limites/qualidade de transmissão e pedido de ajuda sem ação para assumir. Depois passaram.

Arquivos executados: `navegadores.test.ts`, `navegador-vivo.test.ts`, `motor-agent-browser.test.ts`,
`navegador-maquina.test.ts`, `navegador-tela.test.tsx` e `navegador-vista.test.ts`: 243 testes.
Um teste existente de teto de frames do WebSocket estourou o prazo sob carga; o arquivo isolado
passou nos 16 testes. `npm run typecheck` passou nos cinco projetos; lint-staged passou nos dez
arquivos TS; gitleaks passou sem achados no repositório a publicar.

O vídeo foi inspecionado por quadros extraídos com ffmpeg e pelos estados completos antes/depois:
QR, expirado, clique, recarregar e devolução. Ele identifica o card e o PR no cabeçalho e no rodapé.
A suíte completa e a CI ficam para o lançamento; o PR permanece em rascunho, sem merge/deploy.

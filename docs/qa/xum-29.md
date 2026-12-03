# XUM-29 — Nitidez e controle do navegador

## Causa reproduzida

Chrome real, agent-browser 0.43.0, Linux, perfil descartável. Abrir página, mudar viewport para
1280×1500, só então habilitar o stream: a página continua 1280×1500, mas o stream começa com
metadados 1280×720 e JPEG 614×720. A captura é reduzida e o cliente calcula o clique como se a
imagem tivesse a proporção dos metadados. O botão visível recebe coordenadas de outro ponto.
Habilitar o stream antes do resize ou reaplicar o tamanho depois do enable produz metadados e
JPEG 1280×1500; o clique funciona. Não é só um problema de CSS.

O motor agora sincroniza a geometria ao habilitar a captura; JPEG do stream e do print usam
qualidade 95. O mesmo motor roda no servidor e no executor da máquina (Mac/PC); o transporte
remoto repassa os quadros e inputs sem redimensionamento adicional. A correção do motor exige
atualização do app/motor remoto; uma mudança só no servidor não altera o código já instalado.

A ajuda já entrega `controle=pessoa` no servidor. A pílula agora mostra isso explicitamente,
preserva o motivo na faixa e permite devolver pelo caminho existente. Ajuda antiga com
`precisa_de_voce` pode assumir pelo botão/toque. Uma entrada aguardando preparação é descartada
se o controle for devolvido nesse intervalo. As guardas de dona, token de máquina e segredo
na página permanecem; a sincronização lê somente `innerWidth`/`innerHeight`.

## Sobreposição

- #446 / XUM-15: entrega do primeiro quadro e preservação do quadro ao abrir o pedido.
- #443 / XUM-22: cartão de login e espaçamento.
- #444 / XUM-23: abrir a URL correta ao entrar manualmente e persistência do login.

Nenhum desses commits foi copiado. Este PR parte da main e corrige captura/geometria e
controle. Há proximidade de arquivos com #446; conferir integração quando ambos forem aprovados.

## Provas e limites

Testes do motor, canal ao vivo e interface; fumaça opcional com Chrome real e página local,
sem rede ou credencial. Teste de regressão do motor falhou antes da correção. Vídeo e resultados
completos são acrescentados ao terminar a bancada. Sem prova de macOS físico, leitura por câmera,
login real ou conversas do WhatsApp. Não houve merge nem deploy.

## Resultado da bancada (2026-12-02)

- App completo com `NOD_LOGIN=stub`, PostgreSQL efêmero próprio e Chrome real. Página de
  demonstração com QR sintético (sem WhatsApp, sessão real ou conversa privada).
- No painel: página 754×1449. Antes: JPEG 375×720, metadados 1280×720; clique no centro visual
  do botão deixou “QR expirado”. Depois: JPEG e metadados 754×1449; mesmo clique renovou.
- O QR renderizado no print do app foi decodificado por `jsQR` para a mensagem sintética
  esperada. Isso prova a imagem nessa resolução; não substitui uma câmera física.
- Durante a ajuda, `navegador_ler` retornou `aguardando_pessoa` sem ler a página. Recarregar
  pela barra carregou novamente a página. Devolver deixou `controle=bot`, `pedido=null`;
  a chamada seguinte voltou a ler o link da página recarregada.
- 275 testes passaram: motor/canal/interface (140), regressões de ajuda/login/ponte remota
  (134), fumaça nova do stream no Chrome real (1). Typecheck completo, lint dos arquivos
  alterados, `git diff --check` e gitleaks passaram. Sem suíte completa/CI nesta entrega draft.
- Vídeo revisado por extração de quadros em intervalos de 1 s e nos estados de clique,
  recarga e devolução. O corte mostra o painel real; as legendas laterais são anotações.

[Vídeo antes/depois](../pr-screenshots/xum-29/xum-29-antes-depois.mp4)

## Entrega

Uma rodada local de implementação/QA, sem subagentes. Início da investigação: 17:36 UTC;
primeiro commit/PR draft: 17:47–17:49 UTC; prova do app concluída: 17:53 UTC.
A revisão humana e o lançamento estão pendentes. O card deve ficar em Evidência.
Não houve merge, deploy, autenticação no WhatsApp nem leitura de conversas.

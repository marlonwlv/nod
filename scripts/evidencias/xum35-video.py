#!/usr/bin/env python3
"""Converte capturas PNG de XUM35_VIDEO=1 em vídeo, preservando intervalos reais.
Uso: python3 scripts/evidencias/xum35-video.py ROOT_CAPTURAS antes|depois DESTINO
Requer ffmpeg com drawtext. Não inventa quadros: só repete a captura até a próxima.
"""
import json
import pathlib
import subprocess
import sys

raiz, fase, destino = pathlib.Path(sys.argv[1]), sys.argv[2], pathlib.Path(sys.argv[3])
destino.mkdir(parents=True, exist_ok=True)
for indice in sorted(raiz.glob('*/quadros.json')):
    quadros = json.loads(indice.read_text())
    if not quadros:
        raise ValueError(f'Sem quadros: {indice.parent.name}')
    linhas = []
    for i, quadro in enumerate(quadros):
        imagem = (indice.parent / quadro['arquivo']).resolve()
        if imagem.suffix != '.png':
            raise ValueError('Use PNG; JPEG do screencast apresentou corrupção neste Chrome')
        linhas.append("file '" + str(imagem).replace("'", "'\\''") + "'")
        duracao = (quadros[i + 1]['em'] - quadro['em']) / 1000 if i + 1 < len(quadros) else 3
        linhas.append(f'duration {max(duracao, 0.001):.3f}')
    linhas.append(linhas[-2])
    lista = indice.parent / 'video.ffconcat'
    lista.write_text('\n'.join(linhas) + '\n')
    legenda = indice.parent / 'legenda.txt'
    legenda.write_text(f'XUM35 / PR461 | {fase.upper()} | {indice.parent.name} | modelo simulado')
    saida = destino / f'{fase}-{indice.parent.name}.mp4'
    filtro = (f'pad=iw:ih+64:0:64:black,drawtext=textfile={legenda.resolve()}:fontcolor=white:fontsize=20:x=16:y=8,'
              "drawtext=text='tempo do vídeo %{pts\\:hms}':fontcolor=white:fontsize=18:x=16:y=36,fps=12")
    subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0',
                    '-i', str(lista), '-vf', filtro, '-c:v', 'libx264', '-preset', 'fast', '-crf', '25',
                    '-threads', '2', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(saida)], check=True)
    print(f'{saida.name}: {len(quadros)} capturas, {quadros[-1]["em"] - quadros[0]["em"]} ms + 3s final')

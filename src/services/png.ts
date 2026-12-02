import { crc32, deflateSync } from "node:zlib";

/**
 * ADA-339: PNG de pixels RGBA (8 bits, sem entrelaçar), para o ícone do app do Slack (src/domain/slack/icone.ts). Sem
 * dependência: assinatura, IHDR, um IDAT com as linhas filtro 0 comprimidas e IEND.
 */
export function codificarPng(rgba: Uint8Array, largura: number, altura: number): Uint8Array {
  if (rgba.length !== largura * altura * 4) throw new RangeError("pixels não batem com o tamanho");
  const linha = largura * 4;
  const cru = Buffer.alloc((linha + 1) * altura);
  for (let y = 0; y < altura; y++) {
    cru[y * (linha + 1)] = 0;
    cru.set(rgba.subarray(y * linha, (y + 1) * linha), y * (linha + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(largura, 0);
  ihdr.writeUInt32BE(altura, 4);
  ihdr[8] = 8; // bits por canal
  ihdr[9] = 6; // RGBA
  return new Uint8Array(Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pedaco("IHDR", ihdr),
    pedaco("IDAT", deflateSync(cru, { level: 9 })),
    pedaco("IEND", Buffer.alloc(0)),
  ]));
}

function pedaco(tipo: string, dados: Buffer): Buffer {
  const cabeca = Buffer.alloc(8);
  cabeca.writeUInt32BE(dados.length, 0);
  cabeca.write(tipo, 4, "ascii");
  const fim = Buffer.alloc(4);
  fim.writeUInt32BE(crc32(Buffer.concat([cabeca.subarray(4), dados])) >>> 0, 0);
  return Buffer.concat([cabeca, dados, fim]);
}

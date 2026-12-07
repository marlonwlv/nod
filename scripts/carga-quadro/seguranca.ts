export function validarDestino(portaBanco: number, portaApi: number, ambiente: { regime: string; porta: number | null }): void {
  if (!Number.isInteger(portaBanco) || portaBanco < 1024 || portaBanco > 65535 || portaBanco === 5434 ||
      !Number.isInteger(portaApi) || portaApi < 1024 || portaApi > 65535 || portaApi === 8888 ||
      ambiente.regime !== 'efemero' || ambiente.porta !== portaBanco) {
    throw new Error('API e banco devem apontar ao mesmo ambiente efêmero explícito');
  }
}

export function pessoaSintetica(pessoas: { id: string; nome: string }[]): string {
  const encontradas = pessoas.filter(p => p.nome === 'Pessoa de carga');
  if (encontradas.length !== 1) throw new Error('identidade sintética exclusiva ausente');
  return encontradas[0]!.id;
}

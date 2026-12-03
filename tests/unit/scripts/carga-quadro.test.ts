import { describe, it, expect } from 'vitest';
import { validarDestino, pessoaSintetica } from '../../../scripts/carga-quadro/seguranca.ts';

describe('destino da carga sintética', () => {
  it('recusa API diária, banco diferente ou ambiente não descartável', () => {
    for (const [banco, api, regime, porta] of [[5549,8888,'efemero',5549],[5549,8993,'efemero',5434],[5549,8993,'persistente',5549],[5549,8993,'desconhecido',5549],[5434,8993,'efemero',5434]] as const) {
      expect(() => validarDestino(banco, api, { regime, porta })).toThrow();
    }
    expect(() => validarDestino(5549,8993,{regime:'efemero',porta:5549})).not.toThrow();
  });
  it('não usa a primeira pessoa como fallback', () => {
    expect(() => pessoaSintetica([{id:'real',nome:'Outra pessoa'}])).toThrow();
    expect(pessoaSintetica([{id:'real',nome:'Outra pessoa'},{id:'sintetica',nome:'Pessoa de carga'}])).toBe('sintetica');
    expect(() => pessoaSintetica([{id:'a',nome:'Pessoa de carga'},{id:'b',nome:'Pessoa de carga'}])).toThrow();
  });
});

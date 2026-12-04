import { afterEach, expect, it } from 'vitest';
import { montarBlocosNoReact, type BlocosNoReact } from '../../../../web/react/html/regiao-por-html.tsx';
import { estadoInicial } from '../../../../web/estado/reducer.ts';
import { renderFalaViva } from '../../../../web/telas/conversa.ts';
import { ATIVIDADE_VAZIA, comFerramenta } from '../../../../web/lib/atividade.ts';

let regiao: BlocosNoReact | undefined;
afterEach(() => regiao?.desmontar());
it('troca ferramenta/reflexão no mesmo rótulo e mascote, sem reiniciar a entrada', () => {
  document.body.innerHTML = '<div id="vivo"></div>';
  const el = document.getElementById('vivo')!;
  regiao = montarBlocosNoReact(el, 'vivo');
  const turno = { turnoId: 'transicao', conversaId: 'c', estado: 'rodando' as const, executor: null, machineId: null, desde: 1 };
  const agente = { id: 'a', nome: 'Assistente', cor: 'c-blue' as const, forma: 'shape-pebble' as const };
  const desenhar = (agora: number, atividade = ATIVIDADE_VAZIA) => regiao!.desenhar([{ chave: 'vivo:transicao', html: renderFalaViva(turno, atividade, agente, { ...estadoInicial, agora }, '').html }]);
  desenhar(1000);
  const rotulo = el.querySelector('.indicador-rotulo');
  const mascote = el.querySelector('nod-mascote');
  desenhar(2000, comFerramenta(ATIVIDADE_VAZIA, 'Rodando um comando', { texto: 'Rodando um comando', frentes: false }));
  expect(el.querySelector('.indicador-rotulo')).toBe(rotulo);
  expect(el.querySelector('nod-mascote')).toBe(mascote);
  expect(rotulo?.textContent).toBe('Rodando no terminal');
  desenhar(3000);
  expect(el.querySelector('.indicador-rotulo')).toBe(rotulo);
  expect(el.querySelector('nod-mascote')).toBe(mascote);
});

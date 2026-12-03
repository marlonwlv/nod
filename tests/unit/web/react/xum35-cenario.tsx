import '../../../../web/lib/mascote-elemento.ts';
import { estadoInicial, reduzir, type Estado } from '../../../../web/estado/reducer.ts';
import { blocosAoVivo, blocosDoHistorico } from '../../../../web/telas/conversa.ts';
import { montarBlocosNoReact } from '../../../../web/react/html/regiao-por-html.tsx';
import { prepararTransicaoDoIndicador } from '../../../../web/lib/transicao-do-indicador.ts';
import type { ConversaDto } from '../../../../src/contracts/api.ts';
import type { Mensagem } from '../../../../src/contracts/mensagem.ts';
import type { TipoFrame } from '../../../../src/contracts/frame.ts';

const agora = Date.now();
const conversa: ConversaDto = { conversa: { tenantId: 't', id: 'c', ownerId: 'p', visibility: 'privado', tipo: 'propria', agenteId: 'a', salaId: null, sessaoCli: null, criadoEm: agora }, mensagens: [], turnosPendentes: [], turnosEmCurso: [], turnosCancelados: [], propostas: [], fios: [] };
const frota = { agentes: [{ id: 'a', nome: 'Assistente', conversaId: 'c', cor: 'c-blue', forma: 'shape-pebble', ownerId: 'p' }] } as Estado['frota'];
let estado: Estado = { ...estadoInicial, frota, agora, sessao: { pessoaId: 'p', tenantId: 't' } as Estado['sessao'], conversas: { c: { ...conversa, carregadaEm: agora } } };
const timeline = document.getElementById('timeline')!;
const historico = montarBlocosNoReact(document.getElementById('timeline-historico')!, 'historico');
const vivo = montarBlocosNoReact(document.getElementById('timeline-ao-vivo')!, 'vivo');
let mensagens: Mensagem[] = [];
let seq = 0;
let indicador: Element | null = null;
let rotulo: Element | null = null;
let amostrar = false;
const amostras: { y: number; opacidade: number; baloes: number; scroll: number }[] = [];
function quadro() {
  if (amostrar) {
    const el = timeline.querySelector('.indicador');
    const r = timeline.querySelector('.indicador-rotulo');
    amostras.push({ y: el?.getBoundingClientRect().top ?? -1, opacidade: r ? Number(getComputedStyle(r).opacity) : -1, baloes: timeline.querySelectorAll('.bubble').length, scroll: timeline.scrollTop });
  }
  requestAnimationFrame(quadro);
}
quadro();
function desenhar() {
  const fim = prepararTransicaoDoIndicador(timeline);
  const c = estado.conversas.c!;
  historico.desenhar(blocosDoHistorico(c, estado));
  vivo.desenhar(blocosAoVivo(c, estado));
  fim();
}
function frame(tipo: TipoFrame, dados: Record<string, unknown> = {}) {
  estado = reduzir(estado, { tipo: 'frame', frame: { streamId: 's', seq: ++seq, pessoaId: 'p', tipo, dados: { conversaId: 'c', turnoId: 't1', ...dados } }, agora: agora + seq * 1000 });
  desenhar();
}
function reler() {
  estado = reduzir(estado, { tipo: 'hidratar-conversa', conversa: { ...conversa, mensagens, turnosEmCurso: estado.turnosVivos.t1 ? [{ id: 't1', estado: 'despachando', desde: agora, despachadoEm: agora, agenteId: 'a', trabalhoId: null, mensagemId: null }] : [] }, agora: agora + seq * 1000 + 1 });
  desenhar();
}
const api = {
  historico() { mensagens = Array.from({ length: 20 }, (_, n) => ({ tenantId: 't', id: `antiga${n}`, conversaId: 'c', turnoId: null, autoria: { autor_tipo: 'agente', autor_id: 'a' } as Mensagem['autoria'], kind: 'texto' as const, texto: `Histórico ${n}`, payload: null, confianca: 'confiavel' as const, parcial: false, criadoEm: agora - 10000 + n })); reler(); timeline.scrollTop = 120; },
  iniciar() { frame('turno.iniciado', { kind: 'turno_despachado' }); },
  observar() { indicador = timeline.querySelector('.indicador'); rotulo = timeline.querySelector('.indicador-rotulo'); amostras.length = 0; amostrar = true; },
  ferramenta() { frame('turno.atividade', { rotulo: 'Rodando um comando', emUso: { texto: 'Rodando um comando', frentes: false }, id: 'f1', ferramenta: 'Bash' }); },
  fala(n: number) {
    const antes = timeline.querySelector('.indicador')?.getBoundingClientRect().top;
    const scroll = timeline.scrollTop;
    const primeiro = timeline.querySelector('.bubble');
    frame('turno.fala');
    mensagens = [...mensagens, { tenantId: 't', id: `m${n}`, conversaId: 'c', turnoId: 't1', autoria: { autor_tipo: 'agente', autor_id: 'a' } as Mensagem['autoria'], kind: 'texto', texto: `Mensagem ${n} completa.`, payload: null, confianca: 'confiavel', parcial: false, criadoEm: agora + n }];
    reler();
    const depois = timeline.querySelector('.indicador')?.getBoundingClientRect().top;
    const balao = timeline.querySelector(`[data-mensagem="m${n}"] .bubble`);
    return { antes, depois, scrollAntes: scroll, scrollDepois: timeline.scrollTop, primeiroPreservado: !primeiro || primeiro === timeline.querySelector('.bubble'), opacidade: balao ? getComputedStyle(balao).opacity : null };
  },
  reconectar() { reler(); reler(); },
  fim(tipo: 'turno.encerrado' | 'turno.interrompido' = 'turno.encerrado') { frame(tipo); },
  tardio() { frame('turno.atividade', { rotulo: 'Rodando um comando', emUso: { texto: 'Rodando um comando', frentes: false } }); frame('turno.fala'); frame('turno.encerrado'); reler(); },
  resultado() { amostrar = false; return { amostras, mesmoIndicador: indicador === timeline.querySelector('.indicador'), mesmoRotulo: rotulo === timeline.querySelector('.indicador-rotulo'), mensagens: [...timeline.querySelectorAll('.bubble')].map(e => e.textContent), indicadores: timeline.querySelectorAll('.indicador').length, html: timeline.innerHTML }; },
};
Object.assign(window, { prova: api });

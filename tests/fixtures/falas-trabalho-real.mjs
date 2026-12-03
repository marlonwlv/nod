import { Buffer } from "node:buffer";
// XUM-35: somente o modelo/protocolo é simulado. Efeitos abaixo usam SO/HTTP/Chrome reais.
import { readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { abrirChrome, avaliar } from '../../scripts/carga-tela/cdp.ts';
const url = process.env.TESTE_NOD_FALAS_URL;
const caso = process.env.TESTE_NOD_FALAS_CASO;
const arquivo = join(process.cwd(), 'resultado-local.json');
export const falas = caso === 'cartao-retomado' ? ['Retomei com sua resposta.', 'Confirmei o resultado.', 'Retomada concluída.'] : ['Primeira mensagem pronta.', 'Segunda mensagem pronta.', 'Trabalho concluído.'];
export const temFerramenta = caso !== 'simples' && caso !== 'final';
const registrar = async (efeito, dado) => {
  await globalThis.fetch(`${url}/efeito`, { method: 'POST', body: JSON.stringify({ efeito, dado, em: Date.now() }) });
};
async function navegador() {
  const { cdp, chrome } = await abrirChrome(0, join(process.cwd(), 'chrome-ferramenta'));
  try {
    await cdp.enviar('Page.enable');
    const carregou = new Promise(resolve => { const tirar = cdp.ouvir('Page.loadEventFired', () => { tirar(); resolve(); }); });
    await cdp.enviar('Page.navigate', { url: `${url}/site` });
    await carregou;
    const antes = await avaliar(cdp, 'document.querySelector("output").textContent');
    await cdp.enviar('Input.dispatchMouseEvent', { type: 'mousePressed', x: 100, y: 120, button: 'left', clickCount: 1 });
    await cdp.enviar('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 100, y: 120, button: 'left', clickCount: 1 });
    const depois = await avaliar(cdp, 'document.querySelector("output").textContent');
    if (antes !== 'Pendente' || depois !== 'Total: 42') throw new Error('clique_sem_efeito');
    if (process.env.TESTE_NOD_FALAS_FOTOS) {
      await avaliar(cdp, `document.title = 'XUM35 / PR461 — Chrome real / site local'; document.body.insertAdjacentHTML('beforeend', '<h2 style="position:absolute;top:200px">XUM35 / PR461 — Chrome real / site local — clique concluído</h2>')`);
      const foto = await cdp.enviar('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(process.env.TESTE_NOD_FALAS_FOTOS, 'ferramenta-chrome.png'), Buffer.from(foto.data, 'base64'));
    }
    await registrar('chrome-navegar-ler-clicar', { antes, depois });
    return depois;
  } finally { cdp.fechar(); chrome.kill(); }
}
async function pedirCartao() {
  const args = process.argv.slice(2);
  let command = process.execPath, proxyArgs = [join(process.cwd(), 'proxy.mjs')], env = process.env;
  const mcp = args.find(a => a.startsWith('mcp_servers=') || a.startsWith('mcp_servers.nod='));
  const launcher = mcp && /args = \["([^"]+)"\]/.exec(mcp)?.[1];
  if (launcher) proxyArgs = [launcher];
  const indice = args.indexOf('--mcp-config');
  if (indice >= 0) {
    const config = JSON.parse(await readFile(args[indice + 1], 'utf8')).mcpServers.nod;
    command = config.command; proxyArgs = config.args; env = { ...env, ...config.env };
  }
  const proxy = spawn(command, proxyArgs, { env, stdio: ['pipe', 'pipe', 'inherit'] });
  const linhas = createInterface({ input: proxy.stdout });
  let id = 0;
  const chamar = (method, params) => new Promise((resolve, reject) => {
    const atual = ++id;
    const ler = linha => { const r = JSON.parse(linha); if (r.id === atual) { linhas.off('line', ler); if (r.error) reject(new Error('rpc_cartao')); else resolve(r.result); } };
    proxy.once('error', reject);
    proxy.once('exit', () => reject(new Error('proxy_encerrou_sem_resposta')));
    linhas.on('line', ler);
    proxy.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: atual, method, params }) + '\n');
  });
  try {
    await chamar('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'xum35', version: '1' } });
    const r = await chamar('tools/call', { name: 'pedir_a_pessoa', arguments: { tipo: 'pergunta', texto: 'Qual valor devo usar?', opcoes: ['42', '84'] } });
    if (r.isError) throw new Error('cartao_recusado');
    await registrar('cartao-criado-via-MCP', true);
  } finally { linhas.close(); proxy.stdin.end(); proxy.kill(); }
}
export async function etapa(i) {
  if (i === 0 && caso === 'cartao') await pedirCartao();
  let filho;
  let saiu;
  if (i === 0 && ['lenta', 'cancelar'].includes(caso)) {
    filho = spawn(process.execPath, ['-e', 'process.stdout.write("pronto\\n"); process.stdin.resume(); process.stdin.on("end",()=>process.stdout.write("terminou"))']);
    saiu = new Promise((resolve, reject) => { filho.on('error', reject); filho.on('close', resolve); });
    await new Promise(resolve => filho.stdout.once('data', resolve));
    await registrar('processo-bloqueado', { pid: filho.pid });
  }
  if (i === 0 && ['sequenciais', 'complexo'].includes(caso)) {
    const texto = caso === 'complexo' ? await navegador() : '42';
    await writeFile(arquivo, JSON.stringify({ valor: Number(texto.replace('Total: ', '')) }));
    await registrar('arquivo-escrito', JSON.parse(await readFile(arquivo, 'utf8')));
  }
  if (i === 1 && ['sequenciais', 'complexo'].includes(caso)) {
    const dados = JSON.parse(await readFile(arquivo, 'utf8'));
    if (dados.valor !== 42) throw new Error('dependencia_quebrada');
    await writeFile(arquivo, JSON.stringify({ dobro: dados.valor * 2 }));
    await registrar('arquivo-transformado', JSON.parse(await readFile(arquivo, 'utf8')));
  }
  if (i === 0 && caso === 'navegador') await navegador();
  if (i === 0 && caso === 'recuperacao') {
    try { await readFile(arquivo, 'utf8'); throw new Error('arquivo_ja_existia'); }
    catch (erro) { if (erro.code !== 'ENOENT') throw erro; await registrar('erro-real-ENOENT', erro.code); }
  }
  if (i === 1 && caso === 'recuperacao') {
    await writeFile(arquivo, 'recuperado');
    await registrar('recuperado', await readFile(arquivo, 'utf8'));
  }
  if (i === 0 && caso === 'paralelas') {
    const resultados = await Promise.all(['a', 'b'].map(async nome => {
      const r = await globalThis.fetch(`${url}/paralela/${nome}`);
      return r.text();
    }));
    await registrar('paralelas-concluidas', resultados);
  }
  const resposta = await (await globalThis.fetch(`${url}/${i}`)).text();
  if (filho) { filho.stdin.end(); await saiu; await registrar('processo-concluido', true); }
  return i === 0 && caso === 'recuperacao' ? 'erro-ferramenta' : resposta;
}

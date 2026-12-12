/**
 * XUM-75: os sites do benchmark contínuo do navegador remoto. Um servidor HTTP em 127.0.0.1 que responde por NOME
 * (`loja.nod-bench.test`, `provedor.nod-bench.test`): o `.test` é reservado (RFC 2606) e nunca resolve na internet; o
 * resolvedor da contenção de rede do benchmark manda só esses nomes para 127.0.0.1.
 *
 * Cada site reproduz um padrão das jornadas reais que o benchmark XUM-51 apontou: leitura de preço numa tabela,
 * formulário com lista e caixa de seleção, SPA com busca que responde atrasada e rota sem recarregar, login por popup
 * (OAuth), janela de confirmação do site, relatório longo, sessão por cookie que precisa sobreviver ao Chrome fechar, e
 * uma página animada para medir o stream. O servidor guarda o que recebeu: a jornada só conta como certa quando o site
 * confirma do lado dele (o POST chegou com os valores certos); nas de leitura, quando o bot achou o valor que o site serviu.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

export const DOMINIO_BENCH = "nod-bench.test";
export const LOJA = `loja.${DOMINIO_BENCH}`;
export const PROVEDOR = `provedor.${DOMINIO_BENCH}`;

/** Os valores que as jornadas precisam achar e o site confere. */
export const ESPERADO = {
  preco: "R$ 1.234,56",
  nome: "Pessoa Bench",
  email: "pessoa@nod-bench.test",
  plano: "anual",
  busca: "cadeira",
  itemBusca: 42,
  itemRemover: 7,
  pedidoLongo: 1432,
  statusLongo: "Devolvido",
  codigoAcesso: "BENCH-2026",
  linhasLongo: 1500,
} as const;

export type Recebido = { host: string; caminho: string; metodo: string; corpo: string };

export type SitesBench = {
  readonly porta: number;
  url(host: string, caminho?: string): string;
  /** Os pedidos que mudam algo (não-GET), na ordem em que chegaram. */
  readonly recebidos: Recebido[];
  /** Zera o que foi recebido (entre uma repetição e outra). */
  limpar(): void;
  fechar(): Promise<void>;
};

const pagina = (titulo: string, corpo: string) => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${titulo}</title><meta name="viewport" content="width=device-width"></head><body style="font:16px sans-serif;margin:24px">${corpo}</body></html>`;

function produto(): string {
  return pagina("Cadeira Eames", `<h1>Cadeira Eames</h1><nav><a href="/">Início</a> · <a href="/cadastro">Cadastro</a></nav>
<table><caption>Ficha</caption><tbody><tr><th>Material</th><td>Madeira e couro</td></tr><tr><th>Preço</th><td id="preco">${ESPERADO.preco}</td></tr><tr><th>Entrega</th><td>5 dias úteis</td></tr></tbody></table>
<button type="button">Adicionar à lista</button>`);
}

function cadastro(): string {
  return pagina("Cadastro", `<h1>Cadastro</h1><form method="post" action="/cadastro">
<label>Nome <input name="nome" autocomplete="off"></label><br>
<label>E-mail <input name="email" type="email" autocomplete="off"></label><br>
<label>Plano <select name="plano"><option value="mensal">Mensal</option><option value="anual">Anual</option></select></label><br>
<label><input type="checkbox" name="termos" value="sim"> Aceito os termos</label><br>
<button type="submit">Salvar cadastro</button></form>`);
}

function app(): string {
  // A SPA: a busca responde depois de 400 ms (o bot que lê na hora não vê o resultado) e o item abre por pushState,
  // sem recarregar a página. O carrinho é um fetch POST.
  return pagina("Loja SPA", `<h1 id="titulo">Buscar na loja</h1><div id="raiz"><label>Buscar <input id="q" autocomplete="off"></label><ul id="res"></ul></div>
<script>
const raiz = document.getElementById('raiz');
const titulo = document.getElementById('titulo');
let t = 0;
document.getElementById('q').addEventListener('input', (e) => {
  clearTimeout(t);
  const q = e.target.value;
  t = setTimeout(async () => {
    const r = await fetch('/api/busca?q=' + encodeURIComponent(q)).then((x) => x.json());
    document.getElementById('res').innerHTML = r.map((i) => '<li><a href="/app/item/' + i.id + '" data-id="' + i.id + '">' + i.nome + '</a></li>').join('');
  }, 50);
});
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-id]');
  if (!a) return;
  e.preventDefault();
  history.pushState({}, '', a.getAttribute('href'));
  titulo.textContent = 'Detalhes: ' + a.textContent;
  raiz.innerHTML = '<p>Pronta entrega.</p><button id="add" type="button">Adicionar ao carrinho</button><p id="msg"></p>';
  document.getElementById('add').addEventListener('click', async () => {
    await fetch('/api/carrinho', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ item: Number(a.dataset.id) }) });
    document.getElementById('msg').textContent = 'No carrinho';
  });
});
</script>`);
}

function conectar(porta: number): string {
  return pagina("Conectar conta", `<h1>Conectar conta</h1><p id="estado">Desconectado</p><button id="entrar" type="button">Entrar com o Provedor</button>
<script>
document.getElementById('entrar').addEventListener('click', () => { window.open('http://${PROVEDOR}:${porta}/autorizar', 'provedor', 'width=480,height=600'); });
window.addEventListener('message', (e) => { if (e.origin === 'http://${PROVEDOR}:${porta}' && e.data === 'autorizado') document.getElementById('estado').textContent = 'Conectado'; });
</script>`);
}

function autorizar(porta: number): string {
  return pagina("Provedor: autorizar", `<h1>O app quer acessar sua conta</h1><button id="ok" type="button">Autorizar</button>
<script>
document.getElementById('ok').addEventListener('click', async () => {
  await fetch('/api/autorizado', { method: 'POST' });
  if (window.opener) window.opener.postMessage('autorizado', 'http://${LOJA}:${porta}');
  window.close();
});
</script>`);
}

function itens(): string {
  const lis = [3, 5, ESPERADO.itemRemover, 9].map((n) => `<li id="i${n}">Item ${n} <button type="button" data-n="${n}">Tirar item ${n}</button></li>`).join("");
  return pagina("Itens", `<h1>Itens</h1><ul>${lis}</ul><p id="msg"></p>
<script>
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-n]');
  if (!b) return;
  if (!confirm('Tirar o item ' + b.dataset.n + ' da lista?')) { document.getElementById('msg').textContent = 'Cancelado'; return; }
  await fetch('/api/itens/' + b.dataset.n, { method: 'DELETE' });
  document.getElementById('i' + b.dataset.n).remove();
  document.getElementById('msg').textContent = 'Item tirado';
});
</script>`);
}

function relatorio(): string {
  const status = ["Entregue", "Em trânsito", "Separando", "Entregue", "Cancelado"];
  const linhas = Array.from({ length: ESPERADO.linhasLongo }, (_v, i) => {
    const n = 1000 + i;
    const s = n === ESPERADO.pedidoLongo ? ESPERADO.statusLongo : status[i % status.length];
    return `<tr><td>Pedido ${n}</td><td>${s}</td><td>R$ ${(n * 3.17).toFixed(2).replace(".", ",")}</td></tr>`;
  }).join("");
  return pagina("Relatório de pedidos", `<h1>Relatório de pedidos</h1><table><thead><tr><th>Pedido</th><th>Status</th><th>Valor</th></tr></thead><tbody>${linhas}</tbody></table>`);
}

function entrar(): string {
  return pagina("Entrar", `<h1>Entrar</h1><form method="post" action="/entrar"><label>Código de acesso <input name="codigo" autocomplete="off"></label><button type="submit">Entrar</button></form>`);
}

function conta(req: IncomingMessage): string {
  const logado = /(?:^|;\s*)sessao=ok(?:;|$)/.test(String(req.headers.cookie ?? ""));
  return logado ? pagina("Minha conta", `<h1>Olá, ${ESPERADO.nome}</h1><p>Sua sessão está ativa.</p><a href="/sair">Sair</a>`) : entrar();
}

function animacao(): string {
  // Um relógio que muda a cada quadro e uma faixa que anda: o pior caso honesto da vista ao vivo (a página toda muda).
  return pagina("Animação", `<h1 id="t">0</h1><canvas id="c" width="900" height="400" style="width:900px;height:400px"></canvas>
<script>
const c = document.getElementById('c').getContext('2d');
const t = document.getElementById('t');
let f = 0;
function passo() {
  f++;
  t.textContent = String(f);
  c.fillStyle = 'hsl(' + (f * 7 % 360) + ',70%,50%)';
  c.fillRect(0, 0, 900, 400);
  for (let i = 0; i < 40; i++) { c.fillStyle = 'hsl(' + ((f + i * 9) % 360) + ',80%,' + (30 + i) + '%)'; c.fillRect((f * 6 + i * 23) % 900, i * 10, 60, 8); }
  requestAnimationFrame(passo);
}
passo();
</script>`);
}

export async function subirSitesBench(): Promise<SitesBench> {
  const recebidos: Recebido[] = [];
  let porta = 0;
  const servidor: Server = createServer((req, res) => {
    const host = String(req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
    const url = new URL(req.url ?? "/", `http://${host}`);
    const partes: Buffer[] = [];
    req.on("data", (p: Buffer) => partes.push(p));
    req.on("end", () => {
      const corpo = Buffer.concat(partes).toString("utf8");
      const metodo = req.method ?? "GET";
      if (metodo !== "GET" && metodo !== "HEAD") recebidos.push({ host, caminho: url.pathname, metodo, corpo });
      responder(req, res, host, url, metodo, corpo);
    });
  });

  const html = (res: ServerResponse, corpo: string, cab: Record<string, string> = {}) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...cab });
    res.end(corpo);
  };
  const json = (res: ServerResponse, v: unknown) => {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(v));
  };

  function responder(req: IncomingMessage, res: ServerResponse, host: string, url: URL, metodo: string, corpo: string) {
    const r = `${metodo} ${host}${url.pathname}`;
    if (host === LOJA) {
      if (r === `GET ${LOJA}/` || r === `GET ${LOJA}/produto`) return html(res, produto());
      if (r === `GET ${LOJA}/cadastro`) return html(res, cadastro());
      if (r === `POST ${LOJA}/cadastro`) return html(res, pagina("Cadastro salvo", "<h1>Cadastro salvo</h1>"));
      if (r === `GET ${LOJA}/app` || (metodo === "GET" && url.pathname.startsWith("/app/item/"))) return html(res, app());
      if (r === `GET ${LOJA}/api/busca`) {
        const q = (url.searchParams.get("q") ?? "").toLowerCase();
        const todos = [{ id: 41, nome: "Mesa de jantar" }, { id: ESPERADO.itemBusca, nome: "Cadeira Eames" }, { id: 43, nome: "Cadeira de escritório" }];
        setTimeout(() => json(res, todos.filter((i) => q && i.nome.toLowerCase().includes(q))), 400);
        return;
      }
      if (r === `POST ${LOJA}/api/carrinho`) return json(res, { ok: true });
      if (r === `GET ${LOJA}/conectar`) return html(res, conectar(porta));
      if (r === `GET ${LOJA}/itens`) return html(res, itens());
      if (metodo === "DELETE" && url.pathname.startsWith("/api/itens/")) return json(res, { ok: true });
      if (r === `GET ${LOJA}/relatorio`) return html(res, relatorio());
      if (r === `GET ${LOJA}/entrar`) return html(res, entrar());
      // A sessão é um cookie persistente (Max-Age de 1 dia): tem de sobreviver ao Chrome fechar e abrir de novo.
      if (r === `POST ${LOJA}/entrar`) {
        const ok = new URLSearchParams(corpo).get("codigo") === ESPERADO.codigoAcesso;
        if (!ok) return html(res, pagina("Entrar", "<h1>Código inválido</h1>"));
        res.writeHead(303, { location: "/conta", "set-cookie": "sessao=ok; Path=/; Max-Age=86400; HttpOnly; SameSite=Lax" });
        res.end();
        return;
      }
      if (r === `GET ${LOJA}/conta`) return html(res, conta(req));
      if (r === `GET ${LOJA}/animacao`) return html(res, animacao());
    }
    if (host === PROVEDOR) {
      if (r === `GET ${PROVEDOR}/autorizar`) return html(res, autorizar(porta));
      if (r === `POST ${PROVEDOR}/api/autorizado`) return json(res, { ok: true });
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("sem rota");
  }

  await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
  const a = servidor.address();
  porta = typeof a === "object" && a ? a.port : 0;
  return {
    porta,
    recebidos,
    url: (host, caminho = "/") => `http://${host}:${porta}${caminho}`,
    limpar: () => { recebidos.length = 0; },
    fechar: () => new Promise<void>((ok) => { servidor.closeAllConnections(); servidor.close(() => ok()); }),
  };
}

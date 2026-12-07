/**
 * XUM-57 (política única para ações do navegador): o que um clique vai atingir, lido da página pelo SERVIDOR, para a
 * mesma classificação valer pelos quatro caminhos até um elemento — a referência da leitura, o seletor CSS, a busca por
 * papel/texto e o pixel. JS de página fixo deste arquivo, rodado pelo `avaliar` do motor (local ou remoto, sem operação
 * nova na fila da máquina); o que vem do bot (seletor, texto, ponto) entra como literal JSON ou número já conferido.
 *
 * Resultado: `{ alvos: [{ papel, nome, editavel }], opaco }`. `opaco`: o ponto cai num quadro de outro site (ou
 * embed/object), que o servidor não lê; o portão trata como o pior caso. `{ invalido: true }`: o seletor não é CSS que
 * o navegador entenda (o agent-browser aceita outras sintaxes); o portão cai para o texto pelo motor.
 */

/** Marca no começo de cada JS deste arquivo (os testes reconhecem o pedido por ela). */
export const MARCA_ALVOS = "/*nod:alvos*/";
/** definido em 2026-12-07: até 20 elementos por seletor ou busca; o mais grave decide. */
export const ALVOS_MAX = 20;

/** As funções comuns: o interativo mais próximo, o papel e o nome acessível (sem o valor de um campo de digitar). */
const COMUM = `
  const INTERATIVO = 'a[href],button,input,textarea,select,summary,[onclick],[contenteditable=""],[contenteditable="true"],' + ['button', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'option', 'switch', 'checkbox', 'radio', 'textbox', 'searchbox', 'combobox'].map((r) => '[role="' + r + '"]').join(',');
  const limpo = (x) => String(x || '').replace(/\\s+/g, ' ').trim();
  const descrever = (bruto, doc) => {
    const e = (bruto.closest && bruto.closest(INTERATIVO)) || bruto;
    const tag = e.tagName.toLowerCase(); const tipo = (e.getAttribute('type') || '').toLowerCase();
    const botaoInput = tag === 'input' && ['button', 'submit', 'reset', 'image'].includes(tipo);
    const editavel = (tag === 'input' && !botaoInput && !['checkbox', 'radio', 'file', 'range', 'color', 'hidden'].includes(tipo)) || tag === 'textarea' || tag === 'select' || e.isContentEditable === true;
    const papel = e.getAttribute('role') || (tag === 'a' ? 'link' : tag === 'button' || botaoInput ? 'button' : editavel ? 'textbox' : tag);
    let nome = '';
    const ids = e.getAttribute('aria-labelledby');
    if (ids) nome = ids.split(/\\s+/).map((id) => { const l = doc.getElementById(id); return l ? l.innerText || l.textContent : ''; }).join(' ');
    if (!limpo(nome)) nome = e.getAttribute('aria-label') || '';
    if (!limpo(nome) && !editavel) {
      // O texto de um input de botão é o value (ou o padrão do navegador para submit); o resto, o texto visível.
      if (botaoInput) nome = e.value || e.getAttribute('alt') || (tipo === 'submit' ? 'Enviar' : '');
      else {
        const t = limpo(e.innerText || e.textContent);
        // Um contêiner grande (o clique caiu no meio de um bloco de texto) não é o rótulo de um botão.
        nome = e === bruto && !e.matches(INTERATIVO) && t.length > 80 ? '' : t;
      }
    }
    if (!limpo(nome) && !editavel) { const img = e.querySelector && e.querySelector('img[alt]'); nome = e.getAttribute('title') || (img ? img.getAttribute('alt') : '') || ''; }
    return { papel, nome: limpo(nome).slice(0, 200), editavel };
  };`;

/** Os elementos que o seletor CSS acha (até ALVOS_MAX), cada um pelo interativo mais próximo. */
export function jsAlvosDoSeletor(seletor: string): string {
  return `${MARCA_ALVOS}(() => {${COMUM}
  let lista;
  try { lista = document.querySelectorAll(${JSON.stringify(seletor)}); } catch { return { invalido: true }; }
  return { alvos: Array.from(lista).slice(0, ${ALVOS_MAX}).map((e) => descrever(e, document)), opaco: false };
})()`;
}

/**
 * O elemento sob o ponto (CSS px da janela, os mesmos do `mouse`), descendo por shadow root aberto e por quadro do mesmo
 * site; quadro de outro site, embed e object são opacos.
 */
export function jsAlvoNoPonto(x: number, y: number): string {
  return `${MARCA_ALVOS}(() => {${COMUM}
  let doc = document; let px = ${Number(x)}; let py = ${Number(y)};
  for (let passo = 0; passo < 10; passo++) {
    let e = doc.elementFromPoint(px, py);
    while (e && e.shadowRoot) { const dentro = e.shadowRoot.elementFromPoint(px, py); if (!dentro || dentro === e) break; e = dentro; }
    if (!e || e === doc.body || e === doc.documentElement) return { alvos: [], opaco: false };
    const tag = e.tagName.toLowerCase();
    if (tag === 'embed' || tag === 'object') return { alvos: [], opaco: true };
    if (tag === 'iframe' || tag === 'frame') {
      let interno = null;
      try { interno = e.contentDocument; } catch { interno = null; }
      if (!interno) return { alvos: [], opaco: true };
      const r = e.getBoundingClientRect();
      px = px - r.left - e.clientLeft; py = py - r.top - e.clientTop; doc = interno;
      continue;
    }
    return { alvos: [descrever(e, doc)], opaco: false };
  }
  return { alvos: [], opaco: true };
})()`;
}

/** Como agent-browser `find`: papel (implícito ou role=), texto, rótulo ou placeholder; o nome, quando há, filtra. */
export function jsAlvosDaBusca(por: "papel" | "texto" | "rotulo" | "placeholder", valor: string, nome: string | null): string {
  return `${MARCA_ALVOS}(() => {${COMUM}
  const por = ${JSON.stringify(por)}; const valor = ${JSON.stringify(valor)}; const filtro = ${JSON.stringify(nome ?? "")}.toLowerCase();
  const v = valor.toLowerCase();
  const IMPLICITOS = { button: 'button,input[type=submit],input[type=button],input[type=reset],input[type=image]', link: 'a[href]', checkbox: 'input[type=checkbox]', radio: 'input[type=radio]', textbox: 'input:not([type]),input[type=text],input[type=email],input[type=search],textarea', combobox: 'select' };
  let achados = [];
  if (por === 'papel') {
    const css = '[role="' + v.replace(/["\\\\]/g, '') + '"]' + (IMPLICITOS[v] ? ',' + IMPLICITOS[v] : '');
    achados = Array.from(document.querySelectorAll(css));
  } else if (por === 'placeholder') {
    achados = Array.from(document.querySelectorAll('[placeholder]')).filter((e) => (e.getAttribute('placeholder') || '').toLowerCase().includes(v));
  } else if (por === 'rotulo') {
    achados = Array.from(document.querySelectorAll('label')).filter((l) => limpo(l.innerText).toLowerCase().includes(v)).map((l) => l.control || l)
      .concat(Array.from(document.querySelectorAll('[aria-label]')).filter((e) => (e.getAttribute('aria-label') || '').toLowerCase().includes(v)));
  } else {
    const andar = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    for (let n = andar.nextNode(); n && achados.length < ${ALVOS_MAX * 5}; n = andar.nextNode()) if ((n.nodeValue || '').toLowerCase().includes(v) && n.parentElement) achados.push(n.parentElement);
    achados = achados.concat(Array.from(document.querySelectorAll('input[type=submit],input[type=button]')).filter((e) => (e.value || '').toLowerCase().includes(v)));
  }
  const vistos = new Set(); const alvos = [];
  for (const e of achados) {
    const d = descrever(e, document);
    const chave = d.papel + '|' + d.nome;
    if (filtro && !d.nome.toLowerCase().includes(filtro)) continue;
    if (vistos.has(chave)) continue;
    vistos.add(chave); alvos.push(d);
    if (alvos.length >= ${ALVOS_MAX}) break;
  }
  return { alvos, opaco: false };
})()`;
}

export type AlvoLido = { papel: string; nome: string; editavel: boolean };
/** O que o JS devolveu, conferido; null quando não veio no formato (o avaliar falhou ou a página não respondeu). */
export function lerAlvos(v: unknown): { alvos: AlvoLido[]; opaco: boolean } | { invalido: true } | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (o.invalido === true) return { invalido: true };
  if (!Array.isArray(o.alvos)) return null;
  const alvos = o.alvos.flatMap((a): AlvoLido[] => {
    if (typeof a !== "object" || a === null) return [];
    const r = a as Record<string, unknown>;
    return typeof r.papel === "string" ? [{ papel: r.papel, nome: typeof r.nome === "string" ? r.nome.slice(0, 200) : "", editavel: r.editavel === true }] : [];
  });
  return { alvos: alvos.slice(0, ALVOS_MAX), opaco: o.opaco === true };
}

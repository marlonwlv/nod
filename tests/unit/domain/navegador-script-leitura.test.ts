import { describe, expect, it } from "vitest";
import { scriptSoLeitura } from "../../../src/domain/navegador-script-leitura.ts";

const passa = (js: string) => expect(scriptSoLeitura(js), js).toEqual({ ok: true });
const recusa = (js: string) => expect(scriptSoLeitura(js).ok, js).toBe(false);

describe("XUM-57: navegador_avaliar só roda JavaScript que lê", () => {
  it("leituras comuns passam", () => {
    passa("1+1");
    passa("document.title");
    passa("location.href");
    passa("document.forms[0].elements[1].value");
    passa("document.querySelectorAll('a[href]').length");
    passa("[...document.querySelectorAll('h2')].map((h) => h.innerText.trim()).filter(Boolean).join('\\n')");
    passa("Array.from(document.querySelectorAll('tr'), (tr) => tr.innerText.replace(/\\s+/g, ' '))");
    passa("(() => { const saida = []; for (const a of document.links) saida.push(a.href); return saida.slice(0, 20); })()");
    passa("JSON.stringify({ largura: innerWidth, altura: innerHeight, rolado: scrollY })");
    passa("getComputedStyle(document.body).getPropertyValue('font-size')");
    passa("`${document.title} — ${location.pathname}`");
    passa("const n = document.images.length, m = document.links.length; n + m");
    passa("let total = 0; document.querySelectorAll('.preco').forEach((p) => { total += Number(p.innerText.replace(',', '.')) || 0; }); total");
    passa("new URL(location.href).searchParams.get('q')");
    passa("document.querySelector('#saldo')?.innerText ?? ''");
    passa("const ver = (el) => el.getBoundingClientRect().height > 0; [...document.querySelectorAll('button')].filter((b) => ver(b)).map((b) => b.innerText)");
    passa("typeof /x/.test('x')");
    passa("Object.keys(window.dataLayer ?? {}).length");
  });

  it("clicar, enviar e disparar evento pelo script recusa", () => {
    recusa("document.querySelector('#pagar').click()");
    recusa("document.forms[0].submit()");
    recusa("document.forms[0].requestSubmit()");
    recusa("el.dispatchEvent(new MouseEvent('click', { bubbles: true }))");
    recusa("document.querySelector('form').reset()");
    recusa("HTMLElement.prototype.click.call(document.querySelector('#pagar'))");
  });

  it("função do próprio site recusa (app.pagar(), store.dispatch)", () => {
    recusa("window.app.pagar()");
    recusa("store.dispatch({ type: 'PAGAR' })");
    recusa("checkout()");
    recusa("app.pagar?.()");
    recusa("new app.Pagamento()");
  });

  it("navegar e mexer no DOM recusa", () => {
    recusa("location = 'https://exemplo.com'");
    recusa("location.href = 'https://exemplo.com'");
    recusa("window.location.assign('https://exemplo.com')");
    recusa("location.reload()");
    recusa("history.back()");
    recusa("window.open('https://exemplo.com')");
    recusa("document.querySelector('#email').value = 'a@b.c'");
    recusa("document.body.innerHTML = ''");
    recusa("el.setAttribute('disabled', '')");
    recusa("el.remove()");
    recusa("document.body.appendChild(document.createElement('iframe'))");
    recusa("el.style.display = 'none'");
    recusa("contador.valor++");
    recusa("++contador.valor");
    recusa("document.querySelectorAll('input')[0].checked = true");
    recusa("({ a: el.value } = { a: 'x' })");
    recusa("[el.value] = ['x']");
    recusa("for (el.value of ['x']) {}");
    recusa("Object.assign(el, { value: 'x' })");
    recusa("window.dataLayer.push({ event: 'compra' })");
  });

  it("montar o nome para escapar da regra recusa (ofuscação)", () => {
    recusa("el['cli' + 'ck']()");
    recusa("const k = 'cli' + 'ck'; el[k]()");
    recusa("const k = 'cli' + 'ck'; const f = el[k]; f()");
    recusa("el['click']()");
    recusa("el.cl\\u0069ck()");
    recusa("const { [k]: f } = el; [0].map(f, el)");
    recusa("[0].map(el.click, el)");
    recusa("[0].forEach(app.pagar)");
    recusa("const f = app.pagar; f()");
    recusa("const f = app.pagar; [0].forEach(f)");
    recusa("[app.pagar].forEach((f) => f())");
    recusa("(0, app.pagar)()");
    recusa("(app.pagar)()");
    recusa("app.pagar`x`");
    recusa("[].constructor.constructor('return 1')()");
    recusa("Function('return 1')()");
    recusa("eval('1')");
    recusa("setTimeout(() => 1)");
    recusa("Reflect.apply(app.pagar, app, [])");
    recusa("JSON.stringify({}, app.pagar)");
    recusa("'x'.replace(/x/, app.pagar)");
    recusa("Promise.resolve(1).then(app.pagar)");
    recusa("new Promise(app.pagar)");
    recusa("String => String()");
    recusa("const map = app.pagar; map()");
    recusa("with (app) pagar()");
  });

  it("comentário, regex ambígua e string fingida não escondem código", () => {
    recusa("1 /* */; app.pagar()");
    recusa("1 // \napp.pagar()");
    // `/` depois de ) ou } pode ser divisão ou regex: recusa em vez de adivinhar.
    recusa("if (1) /\"/.test(''); app.pagar(); '\"'");
    recusa("(1) / 1; app.pagar(); / 1");
    // Depois de um template a `/` é divisão: o código entre as barras é código (e é lido).
    recusa("`a`/1;app.pagar();1/1");
    recusa("'a' / 1; app.pagar(); 1 / 1");
    // Palavra reservada como propriedade (`a.in`) é valor: a barra é divisão, e o que vem depois é código.
    recusa("a.in /1;app.pagar();1/1");
    recusa("a.return /1;app.pagar();1/1");
    // Palavra que pode ser variável (`of`, `await`) não vira nome nem antecede barra.
    recusa("const of = 1; of /1;app.pagar();1/1");
    recusa("await /1;app.pagar();1/1");
    passa("const metade = innerWidth / 2; metade");
    passa("[document.title].map((t) => t.replace(/a/g, 'b'))");
  });

  it("segredo e sessão recusam mesmo só lidos", () => {
    recusa("document.cookie");
    recusa("localStorage.getItem('token')");
    recusa("window['local' + 'Storage']");
    recusa("navigator.credentials");
    recusa("fetch('https://exemplo.com')");
    recusa("navigator.sendBeacon('https://exemplo.com', 'x')");
  });

  it("o motivo diz o que barrou e onde", () => {
    const v = scriptSoLeitura("document.querySelector('#pagar').click()");
    expect(v).toMatchObject({ ok: false, motivo: expect.stringContaining("click"), trecho: expect.stringContaining("click") });
    expect(scriptSoLeitura("x".repeat(4001))).toMatchObject({ ok: false, motivo: "expressão longa demais" });
  });
});

/**
 * XUM-74: o script de início de página que registra os pedidos de permissão do site (localização, notificações, câmera,
 * microfone, tela, área de transferência, MIDI). Roda antes de qualquer script da página (AGENT_BROWSER_INIT_SCRIPTS),
 * em cada documento, e só ANOTA: não concede, não nega, não muda a resposta que a página recebe. Guarda só o que travou:
 * o pedido que o navegador negou (o Chrome sem janela nega sozinho) ou o que ainda espera resposta (a janela de permissão
 * aberta, no Chrome com janela). O pedido concedido ou que falhou por outro motivo (sem GPS, prazo) sai do registro.
 *
 * QA-459 (ADR-190, o bot não pode ser reconhecível pelo site): a vigia não deixa marca que a página ache.
 * - O registro mora no fechamento do script, nunca no `window` (nada de símbolo, chave ou propriedade nova).
 * - As funções trocadas são `Proxy` da original, instaladas onde a original mora (no protótipo, ou no `Notification`),
 *   com o mesmo descritor: `name`, `length`, `typeof` e "propriedade própria" seguem os nativos. O `toString` também: o
 *   `Function.prototype.toString` vira um Proxy que responde pela original quando chamado num dos nossos.
 * - O erro síncrono (argumento errado) sai sem as linhas da vigia na pilha (a do Proxy e as de dentro dela).
 * - `DETECTAR_DESAFIO` lê o registro chamando `Geolocation.prototype.getCurrentPosition` com a ficha secreta do bot
 *   (`fichaDaVigia`, derivada do segredo do motor): só quem sabe a ficha recebe a lista; qualquer outro argumento cai na
 *   função nativa como sempre. A ficha só existe no script gravado na pasta do bot e na avaliação que o motor manda.
 *
 * Limites: uma página que troque o `getCurrentPosition` depois da vigia vê a ficha quando o motor lê (só a deste bot, sem
 * nada que diga "nod"); o `toString` de outro documento (um iframe) chamado nas nossas funções responde sem o nome; o
 * callback da localização roda por dentro de uma função da vigia (a pilha dele mostra a linha). A
 * página pode forjar o pedido, mas o registro só vira dica tipada para o bot (nunca concede permissão nem entrega o
 * navegador à pessoa sozinho).
 */
import { createHash, hkdfSync } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** Onde `DETECTAR_DESAFIO` põe a ficha; o motor troca pela do bot antes de avaliar (`comFichaDaVigia`). */
export const MARCA_FICHA_VIGIA = "__nod_ficha_vigia__";

/** A ficha da vigia de um bot: estável entre reinícios (o daemon de pé segue lendo), secreta para o site. */
export function fichaDaVigia(segredo: Buffer, agenteId: string): string {
  return Buffer.from(hkdfSync("sha256", segredo, Buffer.alloc(0), `nod-vigia-permissoes:${agenteId}`, 16)).toString("hex");
}

/** Troca a marca pela ficha (só hex: cabe dentro da string do JS sem escapar). */
export function comFichaDaVigia(expressao: string, ficha: string): string {
  if (!/^[0-9a-f]{32}$/.test(ficha)) throw new Error("ficha da vigia inválida");
  return expressao.includes(MARCA_FICHA_VIGIA) ? expressao.split(MARCA_FICHA_VIGIA).join(ficha) : expressao;
}

export function jsVigiaPermissoes(ficha: string): string {
  if (!/^[0-9a-f]{32}$/.test(ficha)) throw new Error("ficha da vigia inválida");
  return `(() => {
  "use strict";
  const F = ${JSON.stringify(ficha)};
  const G = window.Geolocation && Geolocation.prototype;
  try { if (G && Array.isArray(Reflect.apply(G.getCurrentPosition, navigator.geolocation, [F]))) return; } catch {}
  const reg = [];
  const lista = () => reg.slice(-5).map((p) => ({ tipo: p.tipo, estado: p.estado }));
  const marcar = (tipo) => { const e = { tipo, estado: "pendente" }; reg.push(e); if (reg.length > 10) reg.shift(); return e; };
  const tirar = (e) => { const i = reg.indexOf(e); if (i >= 0) reg.splice(i, 1); };
  const negou = (err) => !!err && (err.name === "NotAllowedError" || err.name === "SecurityError" || err.code === 1);
  const fim = (e, p, concedido) => { if (p && typeof p.then === "function") Promise.prototype.then.call(p, (r) => { if (concedido(r)) tirar(e); else e.estado = "negada"; }, (err) => { if (negou(err)) e.estado = "negada"; else tirar(e); }); else tirar(e); return p; };
  const limpar = (err) => { try { if (err && typeof err.stack === "string") { const l = err.stack.split("\\n"); const i = l.findIndex((x) => /^\\s+at Object\\.apply /.test(x)); if (i > 0) { l.splice(1, i); err.stack = l.join("\\n"); } } } catch {} };
  const originais = new WeakMap();
  const trocar = (dono, nome, anotar) => {
    try {
      const d = dono && Object.getOwnPropertyDescriptor(dono, nome);
      if (!d || typeof d.value !== "function") return;
      const o = d.value;
      const p = new Proxy(o, { apply(t, self, args) {
        if (args[0] === F) return lista();
        try { return anotar(t, self, args); } catch (err) { limpar(err); throw err; }
      } });
      originais.set(p, o);
      Object.defineProperty(dono, nome, { ...d, value: p });
    } catch {}
  };
  trocar(Function.prototype, "toString", (t, self, args) => Reflect.apply(t, originais.has(self) ? originais.get(self) : self, args));
  const sempre = () => true;
  const promessa = (tipo, concedido) => (t, self, args) => { const e = marcar(typeof tipo === "function" ? tipo(args) : tipo); try { return fim(e, Reflect.apply(t, self, args), concedido); } catch (err) { tirar(e); throw err; } };
  if (window.Notification) trocar(Notification, "requestPermission", promessa("notificacoes", (r) => r === "granted"));
  if (window.PushManager) trocar(PushManager.prototype, "subscribe", promessa("notificacoes", sempre));
  const geo = (t, self, args) => {
    const [ok, erro] = args;
    if (typeof ok !== "function" || (erro != null && typeof erro !== "function")) return Reflect.apply(t, self, args);
    const e = marcar("localizacao");
    const a = Array.prototype.slice.call(args);
    a[0] = function () { tirar(e); return Reflect.apply(ok, this, arguments); };
    a[1] = function (err) { if (err && err.code === 1) e.estado = "negada"; else tirar(e); if (typeof erro === "function") return Reflect.apply(erro, this, arguments); };
    try { return Reflect.apply(t, self, a); } catch (err) { tirar(e); throw err; }
  };
  if (G) { trocar(G, "getCurrentPosition", geo); trocar(G, "watchPosition", geo); }
  if (window.MediaDevices) {
    trocar(MediaDevices.prototype, "getUserMedia", promessa((args) => (args[0] && args[0].video ? "camera" : "microfone"), sempre));
    trocar(MediaDevices.prototype, "getDisplayMedia", promessa("tela", sempre));
  }
  if (window.Clipboard) for (const n of ["read", "readText"]) trocar(Clipboard.prototype, n, promessa("area_transferencia", sempre));
  if (window.Navigator) trocar(Navigator.prototype, "requestMIDIAccess", promessa("midi", sempre));
})();`;
}

/** O nome do arquivo na pasta do bot (o hash muda com o script: o daemon novo pega a versão nova). */
export const arquivoDaVigia = (js: string): string => `vigia-permissoes-${createHash("sha256").update(js).digest("hex").slice(0, 12)}.js`;

/**
 * Grava o script do bot na pasta dele (uma vez por pasta e processo; atômico) e devolve o caminho. Falhou, null: o
 * navegador sobe sem a vigia (a permissão segue só pela declarada), nunca deixa de subir por ela.
 */
export function criarVigiaPermissoes(): { garantir(pasta: string, ficha: string): Promise<string | null>; caminho(pasta: string): string | null } {
  const prontas = new Map<string, string>();
  return {
    caminho: (pasta) => prontas.get(pasta) ?? null,
    async garantir(pasta, ficha) {
      const js = jsVigiaPermissoes(ficha);
      const destino = join(pasta, arquivoDaVigia(js));
      if (prontas.get(pasta) === destino) return destino;
      try {
        await mkdir(pasta, { recursive: true });
        const atual = await readFile(destino, "utf8").catch(() => null);
        if (atual !== js) {
          const tmp = `${destino}.${process.pid}.tmp`;
          await writeFile(tmp, js, { mode: 0o600 });
          await rename(tmp, destino);
        }
        prontas.set(pasta, destino);
        return destino;
      } catch {
        return null;
      }
    },
  };
}

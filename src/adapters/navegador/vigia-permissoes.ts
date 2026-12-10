/**
 * XUM-74: o script de início de página que registra os pedidos de permissão do site (localização, notificações, câmera,
 * microfone, tela, área de transferência, MIDI). Roda antes de qualquer script da página (AGENT_BROWSER_INIT_SCRIPTS),
 * em cada documento, e só ANOTA: não concede, não nega, não muda a resposta que a página recebe. O registro fica numa
 * chave `Symbol.for("nod.permissoes")` não enumerável e guarda só o que travou: o pedido que o navegador negou (o Chrome
 * sem janela nega sozinho) ou o que ainda espera resposta (a janela de permissão aberta, no Chrome com janela). O pedido
 * concedido ou que falhou por outro motivo (sem GPS, prazo) sai do registro. `DETECTAR_DESAFIO` lê os 5 últimos.
 *
 * A página pode forjar ou apagar o registro: ele é só uma dica tipada para o bot (nunca concede permissão nem entrega o
 * navegador à pessoa sozinho), então o pior caso é o bot ler uma permissão que não houve.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const CHAVE_PERMISSOES = "nod.permissoes";

export const JS_VIGIA_PERMISSOES = `(() => {
  const K = Symbol.for(${JSON.stringify(CHAVE_PERMISSOES)});
  if (window[K]) return;
  const reg = [];
  try { Object.defineProperty(window, K, { value: reg, enumerable: false }); } catch { return; }
  const marcar = (tipo) => { const e = { tipo, estado: "pendente", em: Date.now() }; reg.push(e); if (reg.length > 10) reg.shift(); return e; };
  const tirar = (e) => { const i = reg.indexOf(e); if (i >= 0) reg.splice(i, 1); };
  const negou = (err) => !!err && (err.name === "NotAllowedError" || err.name === "SecurityError" || err.code === 1);
  const fim = (e, p, concedido) => { p.then((r) => { if (concedido(r)) tirar(e); else e.estado = "negada"; }, (err) => { if (negou(err)) e.estado = "negada"; else tirar(e); }); return p; };
  const nativo = (f, nome) => { try { Object.defineProperty(f, "toString", { value: () => "function " + nome + "() { [native code] }" }); } catch {} return f; };
  const trocar = (alvo, nome, f) => { try { if (alvo && typeof alvo[nome] === "function") { const o = alvo[nome]; alvo[nome] = nativo(f(o), nome); } } catch {} };
  const sempre = () => true;
  trocar(window.Notification, "requestPermission", (o) => function () { const e = marcar("notificacoes"); return fim(e, Promise.resolve(o.apply(this, arguments)), (r) => r === "granted"); });
  trocar(window.PushManager && PushManager.prototype, "subscribe", (o) => function () { const e = marcar("notificacoes"); return fim(e, o.apply(this, arguments), sempre); });
  const geo = (o) => function (ok, erro, opcoes) {
    const e = marcar("localizacao");
    return o.call(this, function (pos) { tirar(e); if (typeof ok === "function") return ok.apply(this, arguments); }, function (err) { if (err && err.code === 1) e.estado = "negada"; else tirar(e); if (typeof erro === "function") return erro.apply(this, arguments); }, opcoes);
  };
  if (navigator.geolocation) { trocar(navigator.geolocation, "getCurrentPosition", geo); trocar(navigator.geolocation, "watchPosition", geo); }
  if (navigator.mediaDevices) {
    trocar(navigator.mediaDevices, "getUserMedia", (o) => function (c) { const e = marcar(c && c.video ? "camera" : "microfone"); return fim(e, o.apply(this, arguments), sempre); });
    trocar(navigator.mediaDevices, "getDisplayMedia", (o) => function () { const e = marcar("tela"); return fim(e, o.apply(this, arguments), sempre); });
  }
  if (navigator.clipboard) for (const n of ["read", "readText"]) trocar(navigator.clipboard, n, (o) => function () { const e = marcar("area_transferencia"); return fim(e, o.apply(this, arguments), sempre); });
  trocar(navigator, "requestMIDIAccess", (o) => function () { const e = marcar("midi"); return fim(e, o.apply(this, arguments), sempre); });
})();`;

/** O nome do arquivo na pasta do bot (o hash muda com o script: o daemon novo pega a versão nova). */
export const ARQUIVO_VIGIA = `vigia-permissoes-${createHash("sha256").update(JS_VIGIA_PERMISSOES).digest("hex").slice(0, 12)}.js`;

/**
 * Grava o script na pasta do bot (uma vez por pasta e processo; atômico) e devolve o caminho. Falhou, null: o navegador
 * sobe sem a vigia (a permissão segue só pela declarada), nunca deixa de subir por ela.
 */
export function criarVigiaPermissoes(): { garantir(pasta: string): Promise<string | null>; caminho(pasta: string): string | null } {
  const prontas = new Set<string>();
  return {
    caminho: (pasta) => (prontas.has(pasta) ? join(pasta, ARQUIVO_VIGIA) : null),
    async garantir(pasta) {
      const destino = join(pasta, ARQUIVO_VIGIA);
      if (prontas.has(pasta)) return destino;
      try {
        await mkdir(pasta, { recursive: true });
        const atual = await readFile(destino, "utf8").catch(() => null);
        if (atual !== JS_VIGIA_PERMISSOES) {
          const tmp = `${destino}.${process.pid}.tmp`;
          await writeFile(tmp, JS_VIGIA_PERMISSOES, { mode: 0o600 });
          await rename(tmp, destino);
        }
        prontas.add(pasta);
        return destino;
      } catch {
        return null;
      }
    },
  };
}

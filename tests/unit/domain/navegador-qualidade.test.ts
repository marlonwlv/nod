import { describe, expect, it } from "vitest";
import {
  AMOSTRAS_MIN, decidirNivel, DESCER_MS, dimensoesDoJpeg, estadoInicial, FPS_COM_CONTROLE, fpsDoNivel, LARGURA_LEGIVEL, limitarNivel, NIVEL_MAX, novoMedidor, pedirSonda,
  perfilDaFonte, PERFIS_STREAM, PESO_DO_NIVEL, QUADRO_ALTURA_MAX, QUADRO_LARGURA_MAX, registrarAck, RTT_JANELA_MS, registrarEco, registrarEnvio, SONDA_A_CADA_MS, stillCabe, SUBIR_MS,
  type EstadoNivel, type MedidorLink,
} from "../../../src/domain/navegador-qualidade.ts";

/** Um link medido: RTT pela sonda e N quadros de `kb` KB, cada um levando `msPorKB` por KB além do RTT. */
function link(o: { rtt: number; msPorKB: number; kb: number; nivel?: number; quadros?: number; agora?: number }): { m: MedidorLink; agora: number } {
  const m = novoMedidor();
  let t = o.agora ?? 10_000;
  const em = pedirSonda(m, t)!;
  t += o.rtt;
  registrarEco(m, em, t);
  for (let i = 1; i <= (o.quadros ?? 3); i++) {
    registrarEnvio(m, { seq: i, bytes: o.kb * 1024, nivel: o.nivel ?? 0 }, t);
    t += o.rtt + o.kb * o.msPorKB;
    registrarAck(m, i, t);
  }
  return { m, agora: t };
}

describe("XUM-71: escada de perfis", () => {
  it("vai do padrão do daemon (95, 10 fps, 1×) ao mais leve que ainda se lê, sempre piorando", () => {
    expect(PERFIS_STREAM[0]).toMatchObject({ fps: 10, jpeg: 95, dpr: 1 });
    for (let k = 1; k <= NIVEL_MAX; k++) {
      expect(PERFIS_STREAM[k]!.jpeg).toBeLessThan(PERFIS_STREAM[k - 1]!.jpeg);
      expect(PERFIS_STREAM[k]!.fps).toBeLessThanOrEqual(PERFIS_STREAM[k - 1]!.fps);
      expect(PERFIS_STREAM[k]!.dpr).toBeLessThanOrEqual(PERFIS_STREAM[k - 1]!.dpr);
      expect(PESO_DO_NIVEL[k]!).toBeLessThan(PESO_DO_NIVEL[k - 1]!);
    }
    expect(PERFIS_STREAM.at(-1)!.jpeg).toBeGreaterThanOrEqual(45);
    expect(PERFIS_STREAM.at(-1)!.dpr).toBeGreaterThanOrEqual(0.6);
  });

  it("nível 0 é exatamente o perfil do ambiente do motor (voltar a ele = o que o daemon faz sozinho)", () => {
    expect(perfilDaFonte(0, { w: 800, h: 600 }, 10)).toEqual({ jpeg: 95, maxWidth: QUADRO_LARGURA_MAX, maxHeight: QUADRO_ALTURA_MAX, fps: 10 });
  });

  it("encolhe pelo DPR do nível, mas nunca abaixo de min(viewport, 768 px) de largura", () => {
    expect(perfilDaFonte(3, { w: 1280, h: 800 }, 5)).toEqual({ jpeg: 55, maxWidth: 960, maxHeight: 600, fps: 5 });
    // 0,6 × 1280 = 768: no piso exato.
    expect(perfilDaFonte(4, { w: 1280, h: 800 }, 3)).toMatchObject({ maxWidth: 768, maxHeight: 480 });
    // 0,6 × 1000 = 600 < 768: o piso segura em 768 (DPR efetivo 0,768).
    expect(perfilDaFonte(4, { w: 1000, h: 700 }, 3)).toMatchObject({ maxWidth: LARGURA_LEGIVEL, maxHeight: 538 });
    // Celular (390 de largura): fica a 1×, senão o texto some.
    expect(perfilDaFonte(4, { w: 390, h: 844 }, 3)).toMatchObject({ maxWidth: 390, maxHeight: 844 });
    // Tela enorme: o teto do motor continua valendo.
    expect(perfilDaFonte(1, { w: 3000, h: 3000 }, 10)).toMatchObject({ maxWidth: QUADRO_LARGURA_MAX, maxHeight: QUADRO_ALTURA_MAX });
  });

  it("com a pessoa no controle o fps não cai abaixo do piso", () => {
    expect(fpsDoNivel(4, false)).toBe(3);
    expect(fpsDoNivel(4, true)).toBe(FPS_COM_CONTROLE);
    expect(fpsDoNivel(0, true)).toBe(10);
    expect(fpsDoNivel(99, false)).toBe(PERFIS_STREAM[NIVEL_MAX]!.fps);
    expect(fpsDoNivel(1.5, false)).toBe(PERFIS_STREAM[0]!.fps);
  });
});

describe("XUM-71: medidor do link", () => {
  it("RTT só pelo eco da sonda; o heartbeat periódico (outro `em`) não conta", () => {
    const m = novoMedidor();
    const em = pedirSonda(m, 1_000)!;
    registrarEco(m, 999, 1_400);
    expect(m.rttMs).toBeNull();
    registrarEco(m, em, 1_080);
    expect(m.rttMs).toBe(80);
    // O mesmo eco de novo não vira outra amostra.
    registrarEco(m, em, 5_000);
    expect(m.rttMs).toBe(80);
  });

  it("RTT é o menor eco da janela: a web lenta para responder infla o eco, e isso não pode inflar a vazão", () => {
    const m = novoMedidor();
    let em = pedirSonda(m, 0)!;
    registrarEco(m, em, 40);
    em = pedirSonda(m, 3_000)!;
    registrarEco(m, em, 3_300); // aparelho ocupado: 300 ms
    expect(m.rttMs).toBe(40);
    // Ainda dentro da janela (um trecho inteiro de web ocupada não apaga o mínimo bom).
    em = pedirSonda(m, 30_000)!;
    registrarEco(m, em, 30_300);
    expect(m.rttMs).toBe(40);
    // Fora da janela, o mínimo velho sai.
    em = pedirSonda(m, RTT_JANELA_MS + 1_000)!;
    registrarEco(m, em, RTT_JANELA_MS + 1_120);
    expect(m.rttMs).toBe(120);
    // Um ACK que volta antes do RTT conhecido é um teto para ele.
    registrarEnvio(m, { seq: 1, bytes: 1024, nivel: 0 }, RTT_JANELA_MS + 2_000);
    registrarAck(m, 1, RTT_JANELA_MS + 2_060);
    expect(m.rttMs).toBe(60);
  });

  it("sonda só sem quadro no caminho e no máximo a cada SONDA_A_CADA_MS", () => {
    const m = novoMedidor();
    registrarEnvio(m, { seq: 1, bytes: 1000, nivel: 0 }, 0);
    expect(pedirSonda(m, 0)).toBeNull();
    registrarAck(m, 1, 10);
    expect(pedirSonda(m, 10)).toBe(10);
    registrarEco(m, 10, 30);
    expect(pedirSonda(m, 10 + SONDA_A_CADA_MS - 1)).toBeNull();
    expect(pedirSonda(m, 10 + SONDA_A_CADA_MS)).toBe(10 + SONDA_A_CADA_MS);
  });

  it("vazão = atraso do ACK menos o RTT; o tamanho volta ao nível 0 pelo peso do nível em que o quadro foi feito", () => {
    const { m } = link({ rtt: 100, msPorKB: 2, kb: 50, nivel: 3, quadros: 1 });
    expect(m.msPorKB).toBeCloseTo(2, 5);
    expect(m.kbNivel0).toBeCloseTo(50 / PESO_DO_NIVEL[3]!, 5);
    expect(m.amostras).toBe(1);
  });

  it("ACK antigo ou sem quadro em voo não mede; sem RTT ainda, a vazão espera (o tamanho já conta)", () => {
    const m = novoMedidor();
    registrarAck(m, 5, 100);
    expect(m.amostras).toBe(0);
    registrarEnvio(m, { seq: 7, bytes: 2048, nivel: 0 }, 100);
    registrarAck(m, 6, 200);
    expect(m.emVoo).not.toBeNull();
    registrarAck(m, 7, 300);
    expect(m.msPorKB).toBeNull();
    expect(m.kbNivel0).toBeCloseTo(2, 5);
  });
});

describe("XUM-71: decisão do nível", () => {
  const e0 = (agora: number): EstadoNivel => ({ ...estadoInicial(agora - DESCER_MS) });

  it("link rápido fica no nítido; link de celular cai direto ao degrau que cabe, sem passar por todos", () => {
    const rapido = link({ rtt: 20, msPorKB: 0.16, kb: 371 }); // ~50 Mbps
    expect(decidirNivel(rapido.m, e0(rapido.agora), rapido.agora, { controle: false }).nivel).toBe(0);
    const medio = link({ rtt: 60, msPorKB: 0.8, kb: 371 }); // ~10 Mbps
    expect(decidirNivel(medio.m, e0(medio.agora), medio.agora, { controle: false }).nivel).toBe(1);
    const lento = link({ rtt: 120, msPorKB: 8, kb: 371 }); // ~1 Mbps
    expect(decidirNivel(lento.m, e0(lento.agora), lento.agora, { controle: false }).nivel).toBe(NIVEL_MAX);
  });

  it("RTT alto sozinho não derruba a qualidade (o atraso dele não se resolve com JPEG pior)", () => {
    const longe = link({ rtt: 600, msPorKB: 0.16, kb: 371 });
    expect(decidirNivel(longe.m, e0(longe.agora), longe.agora, { controle: false }).nivel).toBe(0);
  });

  it("sem RTT ou com menos de AMOSTRAS_MIN ACKs no nível, fica onde está", () => {
    const m = novoMedidor();
    registrarEnvio(m, { seq: 1, bytes: 400_000, nivel: 0 }, 0);
    registrarAck(m, 1, 5_000);
    expect(decidirNivel(m, estadoInicial(0), 9_000, { controle: false }).nivel).toBe(0);
    const pouco = link({ rtt: 100, msPorKB: 8, kb: 371, quadros: AMOSTRAS_MIN - 1 });
    expect(decidirNivel(pouco.m, e0(pouco.agora), pouco.agora, { controle: false }).nivel).toBe(0);
  });

  it("piorar espera DESCER_MS desde a última troca", () => {
    const lento = link({ rtt: 100, msPorKB: 8, kb: 371 });
    const recente: EstadoNivel = { nivel: 1, desde: lento.agora - DESCER_MS + 1, bomDesde: null };
    expect(decidirNivel(lento.m, recente, lento.agora, { controle: false })).toBe(recente);
    expect(decidirNivel(lento.m, recente, lento.agora + 1, { controle: false }).nivel).toBe(NIVEL_MAX);
  });

  it("melhorar é um degrau por vez e só depois de SUBIR_MS com folga", () => {
    const rapido = link({ rtt: 20, msPorKB: 0.16, kb: 371 });
    let e: EstadoNivel = { nivel: 3, desde: 0, bomDesde: null };
    e = decidirNivel(rapido.m, e, rapido.agora, { controle: false });
    expect(e).toMatchObject({ nivel: 3, bomDesde: rapido.agora });
    expect(decidirNivel(rapido.m, e, rapido.agora + SUBIR_MS - 1, { controle: false }).nivel).toBe(3);
    const subiu = decidirNivel(rapido.m, e, rapido.agora + SUBIR_MS, { controle: false });
    expect(subiu).toEqual({ nivel: 2, desde: rapido.agora + SUBIR_MS, bomDesde: null });
  });

  it("a folga que some no meio zera a contagem para subir", () => {
    const limite = link({ rtt: 60, msPorKB: 0.8, kb: 371 }); // nível 1 cabe, nível 0 não
    const e: EstadoNivel = { nivel: 1, desde: 0, bomDesde: 123 };
    expect(decidirNivel(limite.m, e, limite.agora, { controle: false })).toEqual({ nivel: 1, desde: 0, bomDesde: null });
  });

  it("quadro em voo muito tempo sem ACK conta como amostra (o link caiu sem avisar)", () => {
    const { m, agora } = link({ rtt: 20, msPorKB: 0.16, kb: 371 });
    registrarEnvio(m, { seq: 99, bytes: 371 * 1024, nivel: 0 }, agora);
    const e = e0(agora);
    // Ainda dentro do previsto: nada.
    expect(decidirNivel(m, e, agora + 300, { controle: false }).nivel).toBe(0);
    // 4 s sem ACK de um quadro de 371 KB: cai.
    expect(decidirNivel(m, e, agora + 4_000, { controle: false }).nivel).toBeGreaterThan(0);
  });

  it("com a pessoa no controle o custo conta o fps mínimo (pode pedir um degrau mais leve)", () => {
    const { m, agora } = link({ rtt: 40, msPorKB: 2.2, kb: 371 });
    const sem = decidirNivel(m, e0(agora), agora, { controle: false }).nivel;
    const com = decidirNivel(m, e0(agora), agora, { controle: true }).nivel;
    expect(com).toBeGreaterThanOrEqual(sem);
  });

  it("quadro nítido só vale se atravessar o link em até 1,5 s", () => {
    expect(stillCabe(novoMedidor())).toBe(false);
    expect(stillCabe(link({ rtt: 50, msPorKB: 2, kb: 371 }).m)).toBe(true);
    expect(stillCabe(link({ rtt: 50, msPorKB: 8, kb: 371 }).m)).toBe(false);
  });
});

/** QA XUM-71 (2026-12-09): os mutantes que sobreviviam à suíte acima, um teste por comportamento. */
describe("QA XUM-71: pisos, medidor e decisão nas bordas", () => {
  it("o piso de fps com a pessoa no controle é 6 (critério do card), nos degraus de 5 e 3 fps", () => {
    expect(fpsDoNivel(3, true)).toBe(6);
    expect(fpsDoNivel(4, true)).toBe(6);
  });

  it("nível fora da escada vira um degrau válido: negativo e não inteiro vão ao nítido, acima do topo fica no topo", () => {
    expect(limitarNivel(-2)).toBe(0);
    expect(limitarNivel(2.5)).toBe(0);
    expect(limitarNivel(NIVEL_MAX + 3)).toBe(NIVEL_MAX);
  });

  it("quadro vazio não fica em voo (nem vira medida)", () => {
    const m = novoMedidor();
    registrarEnvio(m, { seq: 1, bytes: 0, nivel: 0 }, 0);
    expect(m.emVoo).toBeNull();
  });

  it("ACK é cumulativo: um seq maior também confirma o quadro em voo", () => {
    const m = novoMedidor();
    registrarEnvio(m, { seq: 5, bytes: 2048, nivel: 0 }, 0);
    registrarAck(m, 7, 100);
    expect(m.emVoo).toBeNull();
    expect(m.kbNivel0).toBeCloseTo(2, 5);
  });

  it("sonda sem eco espera até RTT_MAX (30 s) antes de outra; eco depois disso não vira RTT", () => {
    const m = novoMedidor();
    expect(pedirSonda(m, 0)).toBe(0);
    expect(pedirSonda(m, SONDA_A_CADA_MS + 1)).toBeNull();
    registrarEco(m, 0, 30_001);
    expect(m.rttMs).toBeNull();
    expect(pedirSonda(m, 30_001)).toBe(30_001);
  });

  it("o fps do controle e o teto de uso do link (85%) decidem o degrau: 5 fps cabe, 6 fps não", () => {
    // Nível 3: 150 ms por quadro; 5 fps = 75% do link, 6 fps = 90%. O nível 2 não cabe (284 ms > 250).
    const { m, agora } = link({ rtt: 5, msPorKB: 150 / 28, kb: 100 });
    expect(decidirNivel(m, e0q(agora), agora, { controle: false }).nivel).toBe(3);
    expect(decidirNivel(m, e0q(agora), agora, { controle: true }).nivel).toBe(4);
  });

  it("subir exige folga: o degrau de cima que só cabe no limite (tt 200 ms de 250) não sobe", () => {
    const { m, agora } = link({ rtt: 100, msPorKB: 2, kb: 100 });
    const e: EstadoNivel = { nivel: 1, desde: 0, bomDesde: 0 };
    expect(decidirNivel(m, e, agora + SUBIR_MS, { controle: false }).nivel).toBe(1);
  });

  it("o quadro preso no link desce mesmo logo depois de uma troca (sem AMOSTRAS_MIN ACKs no degrau novo)", () => {
    const { m, agora } = link({ rtt: 20, msPorKB: 0.16, kb: 371 });
    m.amostras = 0;
    registrarEnvio(m, { seq: 99, bytes: 371 * 1024, nivel: 0 }, agora);
    expect(decidirNivel(m, e0q(agora), agora + 4_000, { controle: false }).nivel).toBeGreaterThan(0);
  });
});
const e0q = (agora: number): EstadoNivel => ({ ...estadoInicial(agora - DESCER_MS) });

describe("XUM-71: tamanho do JPEG pelo SOF", () => {
  const jpeg = (w: number, h: number, marca = 0xc0): Uint8Array => new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xdb, 0x00, 0x04, 0x00, 0x00,
    0xff, marca, 0x00, 0x11, 0x08, h >> 8, h & 0xff, w >> 8, w & 0xff, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xda, 0x00, 0x02,
  ]);

  it("lê largura e altura do baseline e do progressivo, pulando os segmentos antes", () => {
    expect(dimensoesDoJpeg(jpeg(960, 600))).toEqual({ w: 960, h: 600 });
    expect(dimensoesDoJpeg(jpeg(1280, 800, 0xc2))).toEqual({ w: 1280, h: 800 });
  });

  it("não inventa: sem SOI, truncado, DHT no lugar do SOF ou zero = null", () => {
    expect(dimensoesDoJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(dimensoesDoJpeg(jpeg(960, 600).slice(0, 30))).toBeNull();
    expect(dimensoesDoJpeg(jpeg(960, 600, 0xc4))).toBeNull();
    expect(dimensoesDoJpeg(jpeg(0, 600))).toBeNull();
  });
});

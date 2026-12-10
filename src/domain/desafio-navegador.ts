/**
 * XUM-74: a detecção tipada de desafios do navegador do bot (CAPTCHA, segundo fator, janela do site e permissão). Junta os
 * sinais do motor (a janela aberta, de `dialog status`) e da página (o retorno de `DETECTAR_DESAFIO`, que também lê o
 * registro de permissões do script de início de página) num desafio só, com o detalhe, a origem e o caminho de recuperação
 * explícito. Puro: os sinais da página são dados não confiáveis, então tudo que vem dela passa por uma lista fechada.
 *
 * Prioridade quando há mais de um: a janela do site (bloqueia qualquer outra ação) > CAPTCHA > segundo fator > permissão.
 */
import {
  DETALHES_DESAFIO_NAVEGADOR,
  type DesafioDetectadoNavegador,
  type DetalheDesafioNavegador,
  type RecuperacaoDesafioNavegador,
  type TipoDesafioNavegador,
} from "../contracts/navegador-desafio.ts";

export type EstadoPermissao = "pendente" | "negada";
export type PermissaoPedida = { tipo: DetalheDesafioNavegador<"permissao">; estado: EstadoPermissao };
/** O que a página mostra (lido de `DETECTAR_DESAFIO`, já conferido). */
export type SinaisDaPagina = {
  captcha: DetalheDesafioNavegador<"captcha"> | null;
  codigo: boolean;
  permissoes: readonly PermissaoPedida[];
};
export const SEM_SINAIS: SinaisDaPagina = { captcha: null, codigo: false, permissoes: [] };
/** O desafio com o estado da permissão (pendente = a janela do Chrome está aberta; negada = o Chrome recusou sozinho). */
export type DesafioDetectado = DesafioDetectadoNavegador & { estado?: EstadoPermissao };

const PERMISSOES_MAX = 5;

function detalheDe<T extends TipoDesafioNavegador>(tipo: T, v: unknown): DetalheDesafioNavegador<T> {
  const lista = DETALHES_DESAFIO_NAVEGADOR[tipo] as readonly string[];
  return (typeof v === "string" && lista.includes(v) ? v : "outro") as DetalheDesafioNavegador<T>;
}

/** O nome que o detector da página dá ao CAPTCHA (o de antes devolvia só a string) no detalhe do contrato. */
export function detalheDoCaptcha(v: unknown): DetalheDesafioNavegador<"captcha"> | null {
  if (typeof v !== "string" || !v) return null;
  if (v === "cloudflare") return "turnstile";
  return detalheDe("captcha", v);
}

/**
 * O retorno de `DETECTAR_DESAFIO`, conferido. Aceita a string de antes (só o CAPTCHA: "recaptcha", "cloudflare", "texto")
 * e o objeto novo `{ captcha, codigo, permissoes }`. Qualquer outra coisa vira "sem sinais".
 */
export function lerSinaisDaPagina(v: unknown): SinaisDaPagina {
  if (typeof v === "string") return { ...SEM_SINAIS, captcha: detalheDoCaptcha(v) };
  if (typeof v !== "object" || v === null || Array.isArray(v)) return SEM_SINAIS;
  const r = v as Record<string, unknown>;
  const permissoes: PermissaoPedida[] = [];
  if (Array.isArray(r.permissoes)) {
    for (const p of r.permissoes.slice(-PERMISSOES_MAX)) {
      if (typeof p !== "object" || p === null) continue;
      const e = (p as Record<string, unknown>).estado;
      if (e !== "pendente" && e !== "negada") continue;
      permissoes.push({ tipo: detalheDe("permissao", (p as Record<string, unknown>).tipo), estado: e });
    }
  }
  return { captcha: detalheDoCaptcha(r.captcha), codigo: r.codigo === true, permissoes };
}

/** O tipo que o motor dá à janela do site (agent-browser `dialog status`) no detalhe do contrato. */
export function detalheDoDialogo(tipo: unknown): DetalheDesafioNavegador<"dialogo"> {
  const t = typeof tipo === "string" ? tipo.toLowerCase() : "";
  if (t === "alert") return "alerta";
  if (t === "confirm") return "confirmacao";
  if (t === "prompt") return "pergunta";
  if (t === "beforeunload") return "sair_da_pagina";
  if (t === "auth" || t === "basic" || t === "http_auth" || t === "basic_auth") return "autenticacao_http";
  return "outro";
}

const NOME_DA_PERMISSAO: Record<DetalheDesafioNavegador<"permissao">, string> = {
  localizacao: "a localização",
  notificacoes: "enviar notificações",
  camera: "a câmera",
  microfone: "o microfone",
  tela: "compartilhar a tela",
  area_transferencia: "a área de transferência",
  midi: "dispositivos MIDI",
  outro: "um recurso do aparelho",
};

const sair = (caminho: RecuperacaoDesafioNavegador["caminho"], ferramenta: RecuperacaoDesafioNavegador["ferramenta"], argumentos: RecuperacaoDesafioNavegador["argumentos"], instrucao: string): RecuperacaoDesafioNavegador => ({ caminho, ferramenta, argumentos, instrucao });

/** O caminho de recuperação de cada desafio: a ferramenta, os argumentos tipados e a frase que o bot segue. */
export function recuperacaoDe(tipo: TipoDesafioNavegador, detalhe: DetalheDesafioNavegador, estado?: EstadoPermissao): RecuperacaoDesafioNavegador {
  switch (tipo) {
    case "captcha":
      return sair("pessoa_resolve", null, null, "A página mostra uma verificação de humano (CAPTCHA). O nod entrega o navegador à pessoa, com o pedido na conversa: não peça no chat nem tente resolver. Encerre o turno; ela devolve e você continua.");
    case "dois_fatores":
      return sair("codigo_privado", "navegador_pedir_ajuda", { tipo: "dois_fatores" }, "A página pede um código de verificação (SMS, e-mail ou app autenticador). Se ela também pede usuário e senha, entre primeiro com navegador_entrar. Não peça o código no chat nem tente adivinhar: chame navegador_pedir_ajuda com tipo: \"dois_fatores\". A pessoa digita num campo privado e o código vai direto para a página, sem passar por você.");
    case "dialogo":
      switch (detalhe) {
        case "alerta": return sair("responder_dialogo", "navegador_dialogo", { aceitar: true }, "O site abriu um aviso (alert). Leia a mensagem em `dialogos`, feche com navegador_dialogo aceitar: true e leia a página de novo.");
        case "confirmacao": return sair("responder_dialogo", "navegador_dialogo", null, "O site pede uma confirmação (confirm). Se ela confirma o que a pessoa pediu, aceite com navegador_dialogo aceitar: true. Se for apagar, pagar ou enviar algo que ela não pediu, recuse com aceitar: false ou pergunte a ela antes.");
        case "pergunta": return sair("responder_dialogo", "navegador_dialogo", null, "O site pede um texto (prompt). Responda com navegador_dialogo aceitar: true e o texto, ou recuse com aceitar: false. Senha ou código nunca vão ali: use navegador_entrar ou navegador_pedir_ajuda com tipo: \"dois_fatores\".");
        case "sair_da_pagina": return sair("responder_dialogo", "navegador_dialogo", null, "O site avisa que há alterações não salvas. Para ficar na página, recuse com navegador_dialogo aceitar: false; para sair mesmo assim, aceite com aceitar: true.");
        case "autenticacao_http": return sair("pedir_ajuda", "navegador_pedir_ajuda", { tipo: "dialogo" }, "O site pede usuário e senha numa janela do navegador (HTTP Basic). Não digite a credencial na janela nem na URL: chame navegador_pedir_ajuda com tipo: \"dialogo\" para a pessoa entrar.");
        default: return sair("responder_dialogo", "navegador_dialogo", null, "Uma janela do site está aberta e segura a página. Leia a mensagem em `dialogos` e responda com navegador_dialogo (aceitar: true ou false) antes de qualquer outra ação.");
      }
    case "permissao": {
      const nome = NOME_DA_PERMISSAO[detalheDe("permissao", detalhe)];
      return estado === "pendente"
        ? sair("pessoa_decide_permissao", "navegador_pedir_ajuda", { tipo: "permissao" }, `O site pediu ${nome} e a janela de permissão do navegador está aberta. Você não responde essa janela: se a tarefa precisa disso, chame navegador_pedir_ajuda com tipo: "permissao" dizendo para quê; se não precisa, siga por outro caminho.`)
        : sair("pessoa_decide_permissao", "navegador_pedir_ajuda", { tipo: "permissao" }, `O site pediu ${nome} e o navegador do bot recusou: ele não concede permissão sozinho. Se a tarefa não precisa disso, siga sem (muitos sites aceitam a cidade ou o CEP digitados). Se precisa, chame navegador_pedir_ajuda com tipo: "permissao" dizendo para quê; a pessoa decide. Não tente contornar.`);
    }
    default:
      return sair("pedir_ajuda", "navegador_pedir_ajuda", { tipo: "outro" }, "A página pede um passo humano. Chame navegador_pedir_ajuda dizendo o que a pessoa precisa fazer e encerre o turno; ela devolve e você continua.");
  }
}

function montar(tipo: TipoDesafioNavegador, detalhe: DetalheDesafioNavegador, origem: DesafioDetectado["origem"], estado?: EstadoPermissao): DesafioDetectado {
  return { tipo, detalhe, origem, ...(estado ? { estado } : {}), recuperacao: recuperacaoDe(tipo, detalhe, estado) };
}

/**
 * O desafio que a página (e o motor) mostram agora, ou null. `dialogos` vem do motor (a leitura); os sinais, da página.
 * A permissão pendente ganha da negada (a janela ainda espera resposta); entre iguais, a mais recente.
 */
export function classificarDesafio(entrada: { dialogos?: readonly { tipo: string }[]; sinais?: SinaisDaPagina }): DesafioDetectado | null {
  const dialogo = entrada.dialogos?.[0];
  if (dialogo) return montar("dialogo", detalheDoDialogo(dialogo.tipo), "motor");
  const s = entrada.sinais ?? SEM_SINAIS;
  if (s.captcha) return montar("captcha", s.captcha, "pagina");
  if (s.codigo) return montar("dois_fatores", "campo_codigo", "pagina");
  const permissao = [...s.permissoes].reverse().find((p) => p.estado === "pendente") ?? s.permissoes[s.permissoes.length - 1];
  if (permissao) return montar("permissao", permissao.tipo, "pagina", permissao.estado);
  return null;
}

/** O desafio que o bot declarou no `navegador_pedir_ajuda` (sem sinal da página que o refine). */
export function desafioDeclarado(tipo: TipoDesafioNavegador): DesafioDetectado {
  return montar(tipo, tipo === "dois_fatores" ? "campo_codigo" : "outro", "declarado");
}

/**
 * O tipo do pedido de ajuda: o declarado manda, salvo `outro` (ou nenhum) com um sinal concreto na página, que o
 * corrige (o campo de código vira `dois_fatores` e abre o campo privado; a permissão negada vira `permissao`). Um tipo
 * concreto declarado nunca é trocado pela página.
 */
export function tipoDoPedidoDeAjuda(declarado: TipoDesafioNavegador, detectado: DesafioDetectado | null): DesafioDetectado {
  if (declarado === "outro" && detectado && detectado.tipo !== "outro") return detectado;
  if (detectado && detectado.tipo === declarado) return { ...detectado, origem: "declarado" };
  return desafioDeclarado(declarado);
}

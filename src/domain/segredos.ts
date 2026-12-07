/**
 * Redator único de segredos (NOD-158). Puro: só texto.
 *
 * O que sai do contexto vivo da pessoa (log, `turno_diagnosticos`, relato e as exportações da NOD-138
 * e da NOD-44) guarda a FORMA e perde o VALOR: `ANTHROPIC_API_KEY=«redigido: 51 caracteres»`. Ainda
 * dá para depurar "o proxy não recebeu token", sem o token estar lá. A conversa e os argumentos de
 * aprovação ficam crus (fora daqui). Desde a XUM-55, a SAÍDA de ferramenta que volta ao modelo e a vista
 * ao vivo do navegador passam por `redigirDadosSensiveis(…, "sensivel")` (ver a política de URL abaixo).
 *
 * Contrato para quem exporta (NOD-138, NOD-44): use `redigirECortar` ANTES de qualquer corte. Cortar
 * primeiro parte o segredo e o pedaço que sobra não é mais reconhecido.
 *
 * Padrões portados de OpenMausBot/shared/redact.ts (definido em 2026-10-05), mudando só o marcador.
 * Alta precisão de propósito: uma heurística de "string longa" reescreveria código, UUID e sha. Por
 * isso só casa o que é inequivocamente credencial.
 *
 * Toda repetição ANTES de um literal tem teto ({0,64}, {0,31}, {8,256}): sem ele a regex recomeça em
 * cada fronteira de palavra e varre o resto do texto, O(n²). Medido: 8000 caracteres de `a-`, `a.` ou
 * `eyJ-` levavam 250–360 ms; com o teto, menos de 10 ms. O cabeçalho de um JWT e a 1ª parte da chave
 * de máquina (~116) cabem com folga em 256.
 */

/** A redação é estável byte a byte: remascarar o próprio marcador mudaria o tamanho que ele relata. */
const MARCADOR = /^«redigido: \d+ caracteres»$/;
const INICIO_DO_MARCADOR = "«redigido: ";

export const mascarar = (valor: string): string => (MARCADOR.test(valor) ? valor : `«redigido: ${valor.length} caracteres»`);

const PREFIXOS: RegExp[] = [
  /\bom[dg]_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g, // credenciais do desktop OpenMausBot
  /\bsk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{16,}/g, // anthropic / openai / stripe
  /\bxai-[A-Za-z0-9_-]{20,}/g, // xai
  /\bgsk_[A-Za-z0-9]{40,}/g, // groq
  /\bhf_[A-Za-z0-9]{30,}/g, // hugging face
  /sk_[A-Za-z0-9_-]{8,256}\.[A-Za-z0-9_-]{16,64}/g, // ADR-200: o endereço de eventos do Slack (sk_<alegado>.<segredo>), como o gt_
  /gt_[A-Za-z0-9_-]{8,256}\.[A-Za-z0-9_-]{16,64}/g, // NOD-84: o endereço do webhook (gt_<alegado>.<segredo>); com teto, senão O(n²); sem \b, para pegar o ecoado depois de %2F ou \u002F
  /ghs_[A-Za-z0-9_-]{30,64}/g, // NOD-84: o segredo HMAC do webhook (base64url) — antes do clássico, que pararia no "-"
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, // github clássico
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g, // github fine-grained
  /\bxox[abposr]-[A-Za-z0-9-]{20,}/g, // slack
  /\bxapp-\d-[A-Za-z0-9-]{20,}/g, // slack, token de app (socket mode)
  /\bxoxe[.-][A-Za-z0-9.-]{20,}/g, // ADR-200: slack, App Configuration Token (xoxe.xoxp-…) e o refresh dele (xoxe-…)
  /\bAKIA[0-9A-Z]{16}\b/g, // aws access key id
  /\bAIza[0-9A-Za-z_-]{30,}/g, // google api key
  /\bya29\.[A-Za-z0-9_-]{20,}/g, // google, access token OAuth (ADC/gcloud)
  /\bGOCSPX-[A-Za-z0-9_-]{20,}/g, // google, client secret OAuth
  /\bnpm_[A-Za-z0-9]{20,}/g, // npm
  /\beyJ[A-Za-z0-9_-]{8,256}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, // jwt
  // Chave de máquina do nod (services/token-maquina.ts): base64url(JSON) "." base64url(32 bytes). Duas
  // partes, não as três do JWT; roda depois dele para nunca morder as duas primeiras partes de um JWT.
  // Sem \b: o token MCP é `nod_mcp_` + a chave (services/token-mcp.ts), e o `_` antes do `eyJ` não é
  // fronteira de palavra — ele passava cru (QA-184). O lookbehind segura o `eyJ` no meio de base64.
  /(?<![A-Za-z0-9-])(?:nod_mcp_)?eyJ[A-Za-z0-9_-]{8,256}\.[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g,
  // Token de turno do nod (services/token-turno.ts): base64url(JSON{t, p}) "." base64url(24 bytes) = 32.
  // Vai no ambiente do harness (`NOD_TOKEN_TURNO`) e no `x-nod-token-turno`; um `env` no terminal levava
  // ele cru ao diagnóstico (QA-184). Só o JSON que começa por `{"t":"` (eyJ0Ijoi), para não pegar outra coisa.
  /\beyJ0Ijoi[A-Za-z0-9_-]{8,256}\.[A-Za-z0-9_-]{32}(?![A-Za-z0-9_-])/g,
  // Composio: `ak_` é o prefixo da chave de projeto (docs.composio.dev/reference/authentication e o
  // `startsWith("ak_")` do OpenMausBot/electron/main.mjs). O piso de 20 é suposição: a doc não fixa o
  // tamanho, e uma chave curta ainda cai em `COMPOSIO_API_KEY=` ou `x-api-key:`.
  /\bak_[A-Za-z0-9_-]{20,}/g,
  // definido em 2026-10-18 (plano dos modos de aprovação, revisão de engenharia 15): as lacunas achadas antes de o pedido
  // ao revisor sair redigido — GitLab, Stripe (restrita e secreta com sublinhado), webhook do Stripe, SendGrid e Telegram.
  /\bglpat-[A-Za-z0-9_-]{20,}/g,
  /\b[rs]k_(?:live|test)_[A-Za-z0-9]{16,}/g,
  /\bwhsec_[A-Za-z0-9+/=]{20,}/g,
  /\bSG\.[A-Za-z0-9_-]{16,32}\.[A-Za-z0-9_-]{16,64}/g,
  /\b\d{6,12}:AA[A-Za-z0-9_-]{30,40}(?![A-Za-z0-9_-])/g,
];
const BEARER = /(\bBearer\s+)([A-Za-z0-9._~+/=-]{12,})/g;
/** `Authorization: Basic <base64 de usuario:senha>`. Só depois do cabeçalho: "Basic" solto é prosa. */
const BASIC = /(\bAuthorization\s*:\s*Basic\s+)([A-Za-z0-9+/]{8,}={0,2})/gi;
const BLOCO_PEM = /(-----BEGIN [A-Z ]*PRIVATE KEY-----)([\s\S]*?)(-----END [A-Z ]*PRIVATE KEY-----)/g;
/** chave=valor / chave: valor / chave="valor" com nome de segredo. O valor é um token só: prosa depois
 * dos dois pontos ("password: deixe em branco") tem espaço e não casa. A aspa pode vir escapada (`\"`):
 * JSON dentro de uma string de JSON (`{\"token\":\"…\"}`) vazava cru no diagnóstico (NOD-138, QA). */
const CHAVE_VALOR =
  /\b((?:[A-Za-z0-9_-]{0,64}_)?(?:api[_-]?key|apikey|secret|token|password|passwd|senha|segredo|cookie|authorization|auth[_-]?token|access[_-]?key|private[_-]?key)s?)((?:\\?["'])?\s*[=:]\s*)((?:\\?["'])?)([A-Za-z0-9._~+/=-]{8,})\3/gi;
/** Senha não tem piso nem alfabeto: `senha=hunter2` e `DB_PASSWORD=p@ss!w0rd` vazavam no `CHAVE_VALOR`
 * (8+ caracteres sem símbolo), e o `resumirDetalhe` antigo pegava os dois. Só com `=` colado ou com o
 * valor entre aspas: `password: deixe em branco` é prosa e fica. Roda antes do `CHAVE_VALOR` para não
 * sobrar o pedaço depois do 1º símbolo. */
const SENHA =
  /\b((?:[A-Za-z0-9_-]{0,64}[_-])?(?:password|passwd|senha|segredo|secret)s?)(?:(=)(?![="'\\])([^\s"'&;,«»]+)|((?:\\?["'])?\s*[=:]\s*)(\\?["'])([^"'\n«»]{1,256})\5)/gi;
/** `X_KEY=valor`: atribuição a um nome que TERMINA em key é credencial, sem piso de tamanho. O
 * separador antes de `key` é o que deixa `hotkey=` e `keyboard=` de fora. */
const SUFIXO_KEY = /\b([A-Za-z][A-Za-z0-9_-]{0,64}[_-]key)s?(=)(["']?)([A-Za-z0-9._~+/=-]+)\3/gi;
/** `--token abc`, `--password=abc`: a flag nomeia o segredo; o valor nunca é outra flag. */
const FLAG_DE_SEGREDO = /(--(?:token|password|passwd|api-key|apikey|secret|access-key|auth-token)(?:=|\s+))(["']?)(?!-)([A-Za-z0-9._~+/=-]+)\2/gi;
/** `esquema://usuario:senha@host`: a senha na userinfo da URL. */
const URL_COM_SENHA = /(\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s/:@'"]+:)([^\s/@'"«»]+)(@)/gi;
/**
 * definido em 2026-10-18 (revisão de engenharia 15 do plano dos modos de aprovação): `PGPASSWORD=` e `MYSQL_PWD=` (o `\b`
 * do `SENHA` não casa no meio da palavra), só em maiúsculas — `PWD=/Users/…` é a pasta, não senha.
 */
const SENHA_COLADA = /\b([A-Z][A-Z0-9_]{0,64}?PASSW(?:OR)?D|MYSQL_PWD)(=)(["']?)([^\s"'&;«»]+)\3/g;
/** `curl -u usuario:senha` e `--user usuario:senha`: o usuário fica, a senha sai. */
const USUARIO_SENHA = /((?:^|\s)(?:-u\s*|--user[=\s]+))(["']?)([^\s:"'«»]{1,128}):([^\s"'«»]+)\2/g;
/** `sshpass -p senha` e `mysql -psenha` (no mysql, `-p` COLADO é a senha; com espaço, ele pergunta). */
const SSHPASS = /(\bsshpass\b[^\n|;&]{0,64}?\s-p\s*)(["']?)([^\s"'«»]+)\2/g;
const MYSQL_P = /(\bmysql(?:dump|admin)?\b[^\n|;&]{0,128}?\s-p)(["']?)([^\s"'«»]+)\2/g;
/** A assinatura de URL pré-assinada (`?sig=`, `X-Amz-Signature=`, `X-Goog-Signature=`): é a credencial da URL. */
const ASSINATURA_NA_URL = /([?&](?:sig|signature|X-Amz-Signature|X-Goog-Signature|X-Amz-Security-Token)=)([^&\s"'#«»]+)/gi;

export function redigirSegredos(texto: string): string {
  if (!texto || texto.length < 8) return texto;
  let out = texto;
  out = out.replace(BLOCO_PEM, (_m, abre: string, corpo: string, fecha: string) => `${abre}\n${mascarar(corpo.trim())}\n${fecha}`);
  for (const re of PREFIXOS) out = out.replace(re, (m) => mascarar(m));
  out = out.replace(BEARER, (_m, lead: string, tok: string) => `${lead}${mascarar(tok)}`);
  out = out.replace(BASIC, (_m, lead: string, cred: string) => `${lead}${mascarar(cred)}`);
  out = out.replace(SENHA, (_m, k: string, igual?: string, v1?: string, sep?: string, q?: string, v2?: string) =>
    igual ? `${k}${igual}${mascarar(v1!)}` : `${k}${sep}${q}${mascarar(v2!)}${q}`,
  );
  out = out.replace(CHAVE_VALOR, (_m, k: string, sep: string, q: string, v: string) => `${k}${sep}${q}${mascarar(v)}${q}`);
  out = out.replace(SUFIXO_KEY, (_m, k: string, sep: string, q: string, v: string) => `${k}${sep}${q}${mascarar(v)}${q}`);
  out = out.replace(FLAG_DE_SEGREDO, (_m, flag: string, q: string, v: string) => `${flag}${q}${mascarar(v)}${q}`);
  out = out.replace(URL_COM_SENHA, (_m, lead: string, senha: string, arroba: string) => `${lead}${mascarar(senha)}${arroba}`);
  out = out.replace(SENHA_COLADA, (_m, k: string, sep: string, q: string, v: string) => `${k}${sep}${q}${mascarar(v)}${q}`);
  out = out.replace(USUARIO_SENHA, (_m, flag: string, q: string, u: string, senha: string) => `${flag}${q}${u}:${mascarar(senha)}${q}`);
  out = out.replace(SSHPASS, (_m, lead: string, q: string, v: string) => `${lead}${q}${mascarar(v)}${q}`);
  out = out.replace(MYSQL_P, (_m, lead: string, q: string, v: string) => `${lead}${q}${mascarar(v)}${q}`);
  out = out.replace(ASSINATURA_NA_URL, (_m, k: string, v: string) => `${k}${mascarar(v)}`);
  return out;
}

/**
 * XUM-55: duas políticas de URL, porque a URL é uma credencial composta, mas também é o dado de trabalho do bot.
 * - `completa` (log, atividade): só fica a localização (esquema, host, porta e caminho); userinfo, todo valor de query e
 *   o fragmento somem. É o que vai para observabilidade e fica guardado.
 * - `sensivel` (saída de ferramenta para o modelo, vista ao vivo do navegador): userinfo e os parâmetros com nome de
 *   credencial (code, state, token, sig, session…) somem, na query e no fragmento `#access_token=`; `?q=busca&page=2`
 *   fica, senão o bot não consegue seguir um link nem a pessoa usar a barra de endereço.
 * Em `redigirSegredos` (texto da pessoa, diagnóstico) nada muda: lá só a assinatura e a senha da userinfo saem.
 */
export type PoliticaDeUrl = "completa" | "sensivel";

const URL_INTEIRA = /\b(?:https?|wss?):\/\/(?:«redigido: \d+ caracteres»|[^\s<>"'`«])+/gi;
/** Nome de parâmetro que carrega credencial, comparado já sem separadores e em minúsculas. */
const PARAMETRO_SENSIVEL_EXATO = /^(?:code|state|sig|sid|key|auth|otp|pin|nonce|ticket|jwt|session|sessionid|codeverifier|codechallenge|samlrequest|samlresponse|relaystate|assertion)$/;
const PARAMETRO_SENSIVEL_PARTE = /(?:token|secret|passw|senha|signature|credential|apikey|accesskey|privatekey|authorization|sessionid|sessiontoken|cookie)/;

const parametroSensivel = (nome: string): boolean => {
  let decodificado = nome;
  try { decodificado = decodeURIComponent(nome); } catch { /* nome malformado: compara cru */ }
  const n = decodificado.replace(/[^a-z0-9]/gi, "").toLowerCase();
  return PARAMETRO_SENSIVEL_EXATO.test(n) || PARAMETRO_SENSIVEL_PARTE.test(n);
};

function redigirPares(pares: string, politica: PoliticaDeUrl): string {
  return pares.split("&").map((p) => {
    const igual = p.indexOf("=");
    if (igual < 0) return politica === "completa" && p !== "" ? mascarar(p) : p;
    const valor = p.slice(igual + 1);
    return politica === "completa" || parametroSensivel(p.slice(0, igual)) ? `${p.slice(0, igual + 1)}${valor === "" ? "" : mascarar(valor)}` : p;
  }).join("&");
}

export function redigirUrl(url: string, politica: PoliticaDeUrl = "completa"): string {
  const partes = /^(?<esquema>[a-z][a-z0-9+.-]*:\/\/)(?<autoridade>[^/?#]*)(?<caminho>[^?#]*)(?<query>\?[^#]*)?(?<fragmento>#.*)?$/i.exec(url)?.groups;
  if (!partes) return mascarar(url);
  let autoridade = partes.autoridade ?? "";
  const arroba = autoridade.lastIndexOf("@");
  if (arroba >= 0) autoridade = `${mascarar(autoridade.slice(0, arroba))}@${autoridade.slice(arroba + 1)}`;
  const query = partes.query ? `?${redigirPares(partes.query.slice(1), politica)}` : "";
  let fragmento = "";
  if (partes.fragmento) {
    const corpo = partes.fragmento.slice(1);
    // Âncora (`#secao`) fica na política sensível; fragmento com pares (`#access_token=…`) passa pela mesma regra da query.
    fragmento = politica === "completa" ? (corpo === "" ? "#" : `#${mascarar(corpo)}`) : `#${corpo.includes("=") ? redigirPares(corpo, politica) : corpo}`;
  }
  return `${partes.esquema}${autoridade}${partes.caminho ?? ""}${query}${fragmento}`;
}

/** Texto livre numa borda: as URLs pela política e, depois, os segredos de sempre. URL primeiro, porque os marcadores
 * das outras regras têm espaço e cortariam a URL ao meio. */
export function redigirTexto(texto: string, politica: PoliticaDeUrl = "completa"): string {
  if (!texto) return texto;
  return redigirSegredos(texto.replace(URL_INTEIRA, (url) => redigirUrl(url, politica)));
}

const CHAVE_SENSIVEL = /^(?:authorization|proxyauthorization|cookie|cookies|setcookie|jwt|token|accesstoken|refreshtoken|idtoken|sessiontoken|secret|clientsecret|password|passwd|senha|apikey|accesskey|privatekey|credential|credentials)$/;
const CHAVE_OPACA = /^(?:jpeg|imagem_base64|audio_base64)$/i;
const MARCADOR_ESTRUTURADO = "«redigido: valor sensível»";
const MARCADOR_INVALIDO = "«redigido: dado inválido»";
const PROFUNDIDADE_MAX = 12;

/**
 * Redator central das bordas do produto (XUM-55). É deliberadamente fail-closed: profundidade excessiva, ciclos, getters
 * que lançam e objetos que não são JSON puro viram marcador, em vez de atravessarem crus. Headers saem todos mascarados
 * (o nome fica); chaves com nome de credencial também. Binários de mídia conhecidos não são inspecionados: não são texto
 * e alterar os bytes quebraria o protocolo.
 */
export function redigirDadosSensiveis(valor: unknown, politica: PoliticaDeUrl = "completa"): unknown {
  return redigirValor(valor, politica, 0, new WeakSet<object>());
}

function redigirValor(valor: unknown, politica: PoliticaDeUrl, profundidade: number, vistos: WeakSet<object>): unknown {
  try {
    if (typeof valor === "string") return redigirTexto(valor, politica);
    if (valor === null || typeof valor === "number" || typeof valor === "boolean" || valor === undefined) return valor;
    if (typeof valor !== "object" || profundidade >= PROFUNDIDADE_MAX || vistos.has(valor)) return MARCADOR_INVALIDO;
    vistos.add(valor);
    if (Array.isArray(valor)) return valor.map((item) => redigirValor(item, politica, profundidade + 1, vistos));
    const prototipo = Object.getPrototypeOf(valor);
    if (prototipo !== Object.prototype && prototipo !== null) return MARCADOR_INVALIDO;
    const saida: Record<string, unknown> = {};
    for (const chave of Object.keys(valor)) {
      let item: unknown;
      try { item = (valor as Record<string, unknown>)[chave]; } catch { saida[chave] = MARCADOR_INVALIDO; continue; }
      if (CHAVE_OPACA.test(chave)) { saida[chave] = item; continue; }
      const normalizada = chave.replace(/[^a-z0-9]/gi, "").toLowerCase();
      if (normalizada === "headers" && item !== null && typeof item === "object" && !Array.isArray(item)) {
        const headers: Record<string, string> = {};
        for (const nome of Object.keys(item)) {
          let v: unknown;
          try { v = (item as Record<string, unknown>)[nome]; } catch { v = undefined; }
          headers[nome] = typeof v === "string" && v !== "" ? mascarar(v) : MARCADOR_ESTRUTURADO;
        }
        saida[chave] = headers;
        continue;
      }
      if (CHAVE_SENSIVEL.test(normalizada) && item !== null && item !== undefined && item !== "") {
        saida[chave] = typeof item === "string" ? mascarar(item) : MARCADOR_ESTRUTURADO;
        continue;
      }
      saida[chave] = redigirValor(item, politica, profundidade + 1, vistos);
    }
    return saida;
  } catch {
    return MARCADOR_INVALIDO;
  }
}

/** Redige o corpo serializado de uma ferramenta sem perder o envelope JSON; texto livre segue pela mesma política. */
export function redigirConteudoSerializado(conteudo: string, politica: PoliticaDeUrl = "completa"): string {
  let dado: unknown;
  try { dado = JSON.parse(conteudo); } catch { return redigirTexto(conteudo, politica); }
  return JSON.stringify(redigirDadosSensiveis(dado, politica));
}

/**
 * Redige e SÓ DEPOIS corta em `max`. Um corte que cairia dentro de um marcador recua para antes dele:
 * o texto fica menor que `max`, mas nunca com meio marcador. Vazio (ou ausente) vira null.
 */
export function redigirECortar(texto: string | null | undefined, max: number): string | null {
  if (!texto) return null;
  const r = redigirSegredos(texto);
  if (r.length <= max) return r;
  let corte = r.slice(0, max);
  const abre = corte.lastIndexOf("«");
  if (abre !== -1 && !corte.includes("»", abre) && r.startsWith(INICIO_DO_MARCADOR, abre)) corte = corte.slice(0, abre);
  return corte === "" ? null : corte;
}

/** Os valores string de um objeto raso, redigidos; o resto passa igual. */
export function redigirCampos<T extends Record<string, unknown>>(campos: T): T {
  return redigirDadosSensiveis(campos) as T;
}

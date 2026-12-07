import type { PacoteDoAppDto, PermissaoDoAppDto } from "../contracts/apps.ts";
import { PERMISSOES_PLATAFORMA, type PacoteNod } from "../contracts/pacote.ts";
import { bytesUtf8, compativel, hashPacote, lerPacote, permissoesEfetivas } from "./pacote.ts";

/**
 * ADA-351 (passo 1 do estudo dos mods, ADR-164): instalar um app de terceiro pelo chat a partir de um repositório público
 * do GitHub. Puro (ADR-018): a busca do arquivo é do adaptador (src/adapters/pacotes), o sha256 chega por parâmetro.
 *
 * O que entra: "dono/repo", "dono/repo/pasta" ou a URL do GitHub (github.com/dono/repo[/tree/<ref>/pasta]). O arquivo é
 * sempre `nod-pacote.json` na raiz (ou na pasta) do branch padrão. Só app de terceiro com tela passa: nativo, bot e time
 * ficam para depois (o passo 1 do estudo).
 */

/** O teto do pacote instalado pelo chat (o formato aceita 8 MB; uma página de app cabe folgada em 1 MB). */
export const TETO_INSTALAR_BYTES = 1024 * 1024;

const PARTE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,99})$/;
const PASTA = /^[A-Za-z0-9._-]{1,100}(?:\/[A-Za-z0-9._-]{1,100}){0,4}$/;

export type ReferenciaGithub = { dono: string; nome: string; pasta: string | null; /** dono/repo[/pasta], como a pessoa vê. */ repo: string };

/** A referência do repositório, ou null se o texto não é um. Sem `..` nem host que não seja o GitHub. */
export function lerReferenciaGithub(texto: unknown): ReferenciaGithub | null {
  if (typeof texto !== "string") return null;
  let t = texto.trim().replace(/\.git$/, "").replace(/\/+$/, "");
  if (!t || t.length > 300) return null;
  const url = /^(?:https?:\/\/)?(?:www\.)?github\.com\/(.+)$/i.exec(t);
  if (url) t = url[1] ?? "";
  else if (/^[a-z]+:\/\//i.test(t) || t.includes(":")) return null;
  const partes = t.split("/");
  const [dono, nome] = partes;
  if (!dono || !nome || !PARTE.test(dono) || !PARTE.test(nome) || nome === "." || nome === "..") return null;
  let resto = partes.slice(2);
  // github.com/dono/repo/tree/<ref>/pasta: a pasta vale; o ref é ignorado (instala do branch padrão, o que o README diz).
  if (url && (resto[0] === "tree" || resto[0] === "blob")) resto = resto.slice(2);
  if (resto.at(-1) === "nod-pacote.json") resto = resto.slice(0, -1);
  const pasta = resto.length ? resto.join("/") : null;
  if (pasta !== null && (!PASTA.test(pasta) || resto.some((p) => p === "." || p === ".."))) return null;
  return { dono, nome, pasta, repo: `${dono}/${nome}${pasta ? `/${pasta}` : ""}`.toLowerCase() };
}

/** Onde o adaptador busca o arquivo (o raw do GitHub, branch padrão). */
export function urlDoPacote(r: ReferenciaGithub): string {
  return `https://raw.githubusercontent.com/${encodeURIComponent(r.dono)}/${encodeURIComponent(r.nome)}/HEAD/${r.pasta ? `${r.pasta}/` : ""}nod-pacote.json`;
}

const FRASE_PLATAFORMA: Readonly<Record<(typeof PERMISSOES_PLATAFORMA)[number], string>> = {
  "conversa.ler": "Ver as perguntas e os pedidos que os seus bots deixaram para você",
  "conversa.escrever": "Responder, em seu nome, às perguntas dos bots",
  "quadro.ler": "Ver as tarefas do quadro que esperam você",
  "quadro.escrever": "Responder e mexer nas tarefas do quadro",
  "arquivos.ler": "Ler os arquivos dos bots",
};

/** A frase do nod para uma permissão (a do pacote, `motivo`, vem ao lado e é texto de fora). */
export function fraseDaPermissao(id: string): string {
  if (Object.hasOwn(FRASE_PLATAFORMA, id)) return FRASE_PLATAFORMA[id as keyof typeof FRASE_PLATAFORMA];
  const c = /^conector:([a-z0-9_-]+):(ler|escrever)$/.exec(id);
  if (c) return `${c[2] === "escrever" ? "Usar" : "Ler"} o app conectado ${c[1]}`;
  return `Uma ação do próprio app (${id})`;
}

/** As permissões que a página pede, com o motivo do pacote e a frase do nod (as implicadas também aparecem). */
export function permissoesDoPacote(p: Pick<PacoteNod, "permissoes" | "apps_conectados">): PermissaoDoAppDto[] {
  const motivos = new Map<string, string>([...p.permissoes.map((x) => [x.id, x.motivo] as const), ...p.apps_conectados.map((a) => [`conector:${a.slug}:${a.nivel}`, a.motivo] as const)]);
  return permissoesEfetivas(p).map((id) => ({ id, motivo: motivos.get(id) ?? "", frase: fraseDaPermissao(id) }));
}

/** O nome do app na pílula: o nome do pacote em até 20 caracteres (o limite das páginas). */
export function nomeNaPilula(nome: string): string {
  const t = nome.trim().replace(/\s+/g, " ");
  return t.length <= 20 ? t : `${t.slice(0, 19).trimEnd()}…`;
}

export type PacotePronto = { pacote: PacoteNod; hash: string; permissoes: PermissaoDoAppDto[] };

/**
 * Do JSON buscado ao pacote pronto para o card: lerPacote, só app de terceiro com tela, compatível com este nod e dentro do
 * teto. As recusas são frases curtas para o bot repetir à pessoa (o detalhe do validador vai junto, até 5 problemas).
 */
export function prepararInstalacao(bruto: unknown, o: { versaoNod: string; sha256: (texto: string) => string }): { ok: true; pronto: PacotePronto } | { ok: false; motivo: string } {
  const l = lerPacote(bruto);
  if (!l.ok) return { ok: false, motivo: `o nod-pacote.json não é válido: ${l.problemas.slice(0, 5).map((p) => `${p.caminho || "(raiz)"}: ${p.motivo}`).join("; ")}` };
  const p = l.pacote;
  if (p.tipo !== "app") return { ok: false, motivo: `é um pacote de ${p.tipo}; por enquanto o nod instala pelo chat só apps` };
  if (p.nativo || !p.telas?.length) return { ok: false, motivo: "o pacote não traz tela (os apps nativos já moram no nod)" };
  if (p.apps_conectados.length > 0) return { ok: false, motivo: "o pacote pede apps conectados; por enquanto o nod instala pelo chat só apps que não usam conector" };
  if (!compativel(p, o.versaoNod)) return { ok: false, motivo: `o pacote pede o nod ${p.nodMinimo} ou mais novo (este é o ${o.versaoNod})` };
  if (p.preco.modelo !== "gratis") return { ok: false, motivo: "o pacote é pago; por enquanto o nod instala pelo chat só apps grátis" };
  const tamanho = bytesUtf8(JSON.stringify(p));
  if (tamanho > TETO_INSTALAR_BYTES) return { ok: false, motivo: `o pacote passa de ${TETO_INSTALAR_BYTES / 1024} KB, o teto da instalação pelo chat` };
  return { ok: true, pronto: { pacote: p, hash: hashPacote(p, o.sha256), permissoes: permissoesDoPacote(p) } };
}

/** A página do app instalado: o que ela sabe do pacote (o manifesto gravado na instalação, já validado; sem as telas). */
export function pacoteDoAppDto(i: { repo: string; manifesto: Record<string, unknown>; dadas: readonly string[] }): PacoteDoAppDto {
  const m = i.manifesto as Partial<PacoteNod>;
  const pedidas = permissoesDoPacote({ permissoes: Array.isArray(m.permissoes) ? m.permissoes : [], apps_conectados: Array.isArray(m.apps_conectados) ? m.apps_conectados : [] });
  const validas = new Set(pedidas.map((p) => p.id));
  return {
    slug: typeof m.slug === "string" ? m.slug : "",
    versao: typeof m.versao === "string" ? m.versao : "",
    repo: i.repo,
    autor: typeof m.autor?.nome === "string" ? m.autor.nome : "",
    descricao: typeof m.descricao === "string" ? m.descricao : "",
    permissoes: pedidas,
    dadas: i.dadas.filter((d) => validas.has(d)),
  };
}

/**
 * O que a pessoa permite (a faixa da página): só o que o pacote pede, sem repetir, com as implicadas abertas (permitir
 * responder já inclui ver). null = pediu algo que o pacote não pede.
 */
export function permissoesParaGravar(pedidas: readonly PermissaoDoAppDto[], permitir: readonly unknown[], jaDadas: readonly string[]): string[] | null {
  const ids = new Set(pedidas.map((p) => p.id));
  const saida = new Set(jaDadas.filter((d) => ids.has(d)));
  for (const p of permitir) {
    if (typeof p !== "string" || !ids.has(p)) return null;
    saida.add(p);
    for (const i of p === "conversa.escrever" ? ["conversa.ler"] : p === "quadro.escrever" ? ["quadro.ler"] : []) if (ids.has(i)) saida.add(i);
  }
  return [...saida].sort();
}

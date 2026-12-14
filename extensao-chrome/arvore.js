// A árvore de acessibilidade do Chrome (CDP `Accessibility.getFullAXTree`) na forma que o bot lê: uma linha por
// elemento, `- papel "nome" [ref=eN]`, como a leitura do navegador do bot (o `snapshot` do agent-browser, ADR-190).
// Puro: sem `chrome.*`, para o teste unitário importar.

/** Os papéis em que o bot age: ganham referência (`@eN`) e são o que a leitura "só interativos" devolve. */
export const PAPEIS_INTERATIVOS = new Set([
  "button", "link", "textbox", "searchbox", "combobox", "checkbox", "radio", "switch", "slider", "spinbutton", "menuitem",
  "menuitemcheckbox", "menuitemradio", "tab", "option", "listbox", "treeitem", "textarea", "PopUpButton", "ComboBoxSelect", "DisclosureTriangle",
]);
/** Os papéis de estrutura que a leitura completa mostra (com referência quando têm nome). */
const PAPEIS_DE_ESTRUTURA = new Set([
  "heading", "paragraph", "list", "listitem", "table", "row", "cell", "gridcell", "columnheader", "rowheader", "img", "image", "figure",
  "navigation", "main", "banner", "contentinfo", "complementary", "region", "form", "search", "dialog", "alertdialog", "alert", "status",
  "article", "section", "tablist", "tabpanel", "menu", "menubar", "toolbar", "tree", "grid", "group", "radiogroup", "blockquote", "code", "iframe", "Iframe",
]);
const PAPEIS_QUE_SOMEM = new Set(["none", "generic", "presentation", "InlineTextBox", "LineBreak", "RootWebArea", "WebArea", "GenericContainer", "Section", "LayoutTable", "LayoutTableRow", "LayoutTableCell", "Ignored", "ignored"]);
/** Os nomes que o CDP dá a papéis que o ARIA chama de outro jeito. */
const NOME_DO_PAPEL = { PopUpButton: "combobox", ComboBoxSelect: "combobox", DisclosureTriangle: "button", image: "img", Iframe: "iframe", textarea: "textbox" };

/** definido em 2026-12-14: uma página gigante não passa de 400 mil caracteres de árvore (o portão pagina o que vier). */
export const ARVORE_MAX = 400_000;
const NOME_MAX = 300;

const valor = (v) => (v && typeof v === "object" && "value" in v ? v.value : undefined);
const limpo = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const entreAspas = (s) => `"${limpo(s).slice(0, NOME_MAX).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

function propriedade(no, nome) {
  for (const p of no.properties ?? []) if (p.name === nome) return valor(p.value);
  return undefined;
}

/**
 * Monta a leitura. `nos`: os nós do CDP. `o.soInterativos`: só os elementos em que se age, numa lista plana.
 * `o.raizBackendId`: lê só a subárvore daquele elemento (o `dentro` da leitura). Devolve a árvore, as referências
 * (`e1` → papel e nome) e, para a extensão, o `backendDOMNodeId` de cada referência.
 */
export function montarArvore(nos, o = {}) {
  const porId = new Map(nos.map((n) => [n.nodeId, n]));
  let raiz = nos.find((n) => !n.parentId) ?? nos[0];
  if (o.raizBackendId !== undefined) raiz = nos.find((n) => n.backendDOMNodeId === o.raizBackendId) ?? raiz;
  const linhas = [];
  const refs = {};
  const backend = {};
  let n = 0;
  let tamanho = 0;
  let cortou = false;

  function emitir(nivel, texto) {
    if (cortou) return;
    const linha = `${"  ".repeat(o.soInterativos ? 0 : nivel)}- ${texto}`;
    tamanho += linha.length + 1;
    if (tamanho > ARVORE_MAX) { cortou = true; linhas.push("- (a página continua: leia uma parte com `dentro`)"); return; }
    linhas.push(linha);
  }

  function andar(no, nivel, nomeDoPai) {
    if (!no || cortou) return;
    const papelCru = String(valor(no.role) ?? "");
    const nome = limpo(valor(no.name));
    const filhos = (no.childIds ?? []).map((id) => porId.get(id));
    if (no.ignored || PAPEIS_QUE_SOMEM.has(papelCru) || papelCru === "") {
      for (const f of filhos) andar(f, nivel, nomeDoPai);
      return;
    }
    if (papelCru === "StaticText") {
      // O texto que já é o nome do elemento de cima (o rótulo de um botão, o texto de um link) não se repete.
      if (!o.soInterativos && nome && !(nomeDoPai && nomeDoPai.includes(nome))) emitir(nivel, `text: ${nome.slice(0, 1000)}`);
      return;
    }
    const interativo = PAPEIS_INTERATIVOS.has(papelCru) || (propriedade(no, "focusable") === true && propriedade(no, "editable") !== undefined);
    const estrutura = PAPEIS_DE_ESTRUTURA.has(papelCru);
    const papel = NOME_DO_PAPEL[papelCru] ?? papelCru;
    const mostra = interativo || (!o.soInterativos && (estrutura || nome !== ""));
    if (!mostra) {
      for (const f of filhos) andar(f, nivel, nomeDoPai);
      return;
    }
    let linha = papel;
    if (nome) linha += ` ${entreAspas(nome)}`;
    if ((interativo || (nome && estrutura)) && typeof no.backendDOMNodeId === "number") {
      const ref = `e${++n}`;
      refs[ref] = { papel, nome: nome.slice(0, 500) };
      backend[ref] = no.backendDOMNodeId;
      linha += ` [ref=${ref}]`;
    }
    const nivelDoTitulo = propriedade(no, "level");
    if (papel === "heading" && nivelDoTitulo !== undefined) linha += ` [level=${nivelDoTitulo}]`;
    const marcado = propriedade(no, "checked");
    if (marcado === "true" || marcado === true) linha += " [checked]";
    else if (marcado === "mixed") linha += " [checked=mixed]";
    if (propriedade(no, "disabled") === true) linha += " [disabled]";
    if (propriedade(no, "expanded") === true) linha += " [expanded]";
    if (propriedade(no, "selected") === true) linha += " [selected]";
    if (propriedade(no, "required") === true) linha += " [required]";
    // O campo de senha: o Chrome já entrega só as bolinhas; nem elas vão (a leitura não diz o tamanho da senha).
    const protegido = propriedade(no, "protected") === true || /^[•●*\u2022\u25cf]+$/u.test(limpo(valor(no.value)));
    const conteudo = protegido ? "" : limpo(valor(no.value));
    if (conteudo && conteudo !== nome && (papel === "textbox" || papel === "searchbox" || papel === "combobox" || papel === "spinbutton" || papel === "slider")) linha += `: ${conteudo.slice(0, 500)}`;
    emitir(nivel, linha);
    for (const f of filhos) andar(f, nivel + 1, nome || nomeDoPai);
  }

  andar(raiz, 0, "");
  return { arvore: linhas.join("\n"), refs, backend };
}

/** Procura um elemento pela árvore (o `procurar` do catálogo): por papel (e nome), texto ou rótulo. Devolve o backendDOMNodeId. */
export function procurarNaArvore(nos, alvo) {
  const quer = limpo(alvo.valor).toLowerCase();
  const nomeQuer = alvo.nome ? limpo(alvo.nome).toLowerCase() : null;
  let exato = null;
  let parcial = null;
  for (const no of nos) {
    if (no.ignored || typeof no.backendDOMNodeId !== "number") continue;
    const papelCru = String(valor(no.role) ?? "");
    const papel = (NOME_DO_PAPEL[papelCru] ?? papelCru).toLowerCase();
    const nome = limpo(valor(no.name)).toLowerCase();
    if (alvo.por === "papel") {
      if (papel !== quer) continue;
      if (nomeQuer === null || nome === nomeQuer) { exato ??= no; } else if (nome.includes(nomeQuer)) parcial ??= no;
      continue;
    }
    if (!nome || papelCru === "StaticText" || PAPEIS_QUE_SOMEM.has(papelCru)) continue;
    if (alvo.por === "rotulo" && !PAPEIS_INTERATIVOS.has(papelCru)) continue;
    // Entre dois que casam, vale o interativo (o botão, não o parágrafo que cita o botão).
    const peso = PAPEIS_INTERATIVOS.has(papelCru);
    if (nome === quer) { if (!exato || (peso && !PAPEIS_INTERATIVOS.has(String(valor(exato.role))))) exato = no; }
    else if (nome.includes(quer)) { if (!parcial || (peso && !PAPEIS_INTERATIVOS.has(String(valor(parcial.role))))) parcial = no; }
  }
  return (exato ?? parcial)?.backendDOMNodeId ?? null;
}

// Prépasse des repères d'image de la synthèse (issue 804) : chaque ligne
// qui n'est qu'un repère est isolée par des lignes vides avant `md2json`,
// pour que markdown-it en fasse un paragraphe que `replaceImageMarkers`
// reconnaît. Les règles de lecture des lignes sont dans
// `summary-image-marker-lines`.

import { keepOrFallBack } from "./summary-image-fallback";
import {
  breaksQuotes,
  continuesQuoteParagraph,
  delimitsTable,
  definitionOnTwoLines,
  FENCE,
  indentation,
  linkDefinition,
  LIST_ITEM,
  MARKER_LINE,
  MAX_NESTING,
  opensParagraph,
  quotedText,
  splitQuotePrefix,
  startsBlockText,
  tableCells,
  textIndent,
  THEMATIC_BREAK,
} from "./summary-image-marker-lines";

/**
 * Entoure de lignes vides toute ligne qui n'est qu'un repère, hors code : un
 * simple saut de ligne collerait le repère au paragraphe voisin (« Intro
 * [Image 1] Suite »), où il ne serait plus reconnu.
 *
 * La ligne peut être dans une citation (les lignes vides reprennent alors
 * son préfixe « > ») ou dans un élément de liste, imbriqué compris. Quatre
 * espaces de plus que la colonne du contenu de l'élément ouvert (ou que la
 * marge, hors liste) font un bloc de code indenté en CommonMark : ces
 * lignes ne sont jamais touchées, pas plus que celles d'un bloc délimité.
 *
 * Un repère collé à un élément de liste, moins indenté que son contenu, en
 * est la continuation paresseuse : il est indenté à la colonne de ce
 * contenu, pour rester dans l'élément une fois isolé. Une ligne vide
 * fermerait sinon l'élément, la liste serait coupée et les lignes suivantes
 * de l'élément pourraient devenir du code (issue 804).
 *
 * « Paragraphe ouvert » ne vaut que pour un paragraphe : un bloc ouvert sur
 * la ligne même d'un élément (liste, bloc délimité, code), une ligne de
 * tableau ou une définition de lien ne se continuent pas par paresse. Quand
 * le paragraphe continué n'est pas directement dans l'élément (citation
 * ouverte dans l'élément, citation continuée par paresse), le repère est
 * isolé sans réindentation, comme avant la reprise.
 *
 * La sortie est vérifiée sur le rendu (`summary-image-fallback`) : si elle
 * rend moins bien que la prépasse de la base du lot ou que celle d'avant la
 * reprise (repère perdu, code changé en texte ou l'inverse), c'est la sortie
 * d'une de ces prépasses qui est rendue.
 */
export function isolateImageMarkers(input: string): string {
  // Fins de ligne CRLF ou CR : markdown-it les ramène à « \n », la prépasse
  // doit lire les mêmes lignes que lui.
  const markdown = input.replace(/\r\n?/g, "\n");
  if (!/\[\s*image/i.test(markdown)) return markdown;

  const out: string[] = [];
  // `column` : colonne du contenu du conteneur à l'ouverture ; la clôture
  // n'a pas plus de trois espaces de retrait au-delà (markdown-it).
  let fence: {
    char: string;
    length: number;
    depth: number;
    column: number;
  } | null = null;
  // Éléments de liste ouverts, du plus externe au plus interne, pour la
  // profondeur de citation `depth` : colonne de leur contenu.
  let items: number[] = [];
  let depth = 0;
  // La ligne précédente, collée, est du texte de paragraphe : une ligne sans
  // début de bloc la continue (paresse CommonMark) sans rien fermer, et une
  // ligne de code indenté n'y commence rien.
  let paragraph = false;
  // Ce paragraphe n'est pas directement dans l'élément le plus interne
  // (citation ouverte dans l'élément, citation continuée par paresse) : un
  // repère qui le continue par paresse est isolé sans réindentation, comme
  // avant la reprise.
  let plain = false;
  // Ce paragraphe est celui d'une citation ouverte dans l'élément : toute
  // ligne de liste l'interrompt, et rien ne le souligne (markdown-it).
  let itemQuote = false;
  // Après un repère isolé dans une citation : profondeur de la citation
  // dont la ligne précédente continue encore, dans le texte d'origine, le
  // paragraphe (0 : aucune).
  let rawQuote = 0;
  // La ligne précédente était un élément de liste vide (« - », « 1. »).
  let emptyItem = false;
  // Cellules de la ligne précédente, texte de paragraphe avec « | » (en-tête
  // possible d'un tableau), sinon 0 ; colonne du conteneur d'un tableau
  // ouvert, dont les lignes ne sont pas un paragraphe.
  let header = 0;
  let table: number | null = null;
  let separatorAfter: string | null = null;
  // La ligne précédente est une définition de lien dont l'adresse est seule
  // sur cette ligne.
  let definition = false;
  // Colonne du premier « > » d'une citation ouverte dans un élément de
  // liste (« - a », puis « ··> b ») : une ligne de même profondeur dont le
  // « > » est plus à gauche ouvre une citation à la racine, ce n'est pas la
  // suite de celle de l'élément (markdown-it).
  let itemQuoteColumn: number | null = null;

  const isBlank = (line: string) => splitQuotePrefix(line).rest.trim() === "";
  const innerColumn = () => (items.length > 0 ? items[items.length - 1] : 0);
  // Ferme les éléments dont le contenu est plus à droite que `indent`.
  const closeItems = (indent: number) => {
    while (items.length > 0 && items[items.length - 1] > indent) {
      items.pop();
    }
  };

  const lines = markdown.split("\n");
  for (const [index, line] of lines.entries()) {
    const {
      prefix,
      rest,
      depth: lineDepth,
    } = splitQuotePrefix(line, Number.POSITIVE_INFINITY, depth);
    const blank = rest.trim() === "";
    const rawBefore = blank || fence ? 0 : rawQuote;
    rawQuote = 0;
    const afterMarker = separatorAfter !== null && !blank;
    // Ligne qui suit le repère dans le même conteneur.
    const underMarker = afterMarker && lineDepth === depth;
    if (separatorAfter !== null && !blank) {
      // La ligne vide après le repère, comme une ligne vide du texte.
      out.push(separatorAfter);
      paragraph = false;
    }
    if (rawBefore > lineDepth) {
      if (
        rawBefore - lineDepth >= 2 &&
        textIndent(prefix, rest).indent > 3 &&
        breaksQuotes(rest.trimStart())
      ) {
        // Dans le texte d'origine, la ligne fermait la citation et devenait
        // du code : une ligne vide la garde hors du paragraphe écrit après
        // le repère.
        if (separatorAfter === null) out.push(prefix.trimEnd());
        paragraph = false;
      } else if (
        continuesQuoteParagraph(
          rest.trimStart(),
          textIndent(prefix, rest).indent,
          rawBefore - lineDepth,
        )
      ) {
        rawQuote = rawBefore;
      }
    }
    separatorAfter = null;
    const afterEmptyItem = emptyItem;
    emptyItem = false;
    const previousHeader = header;
    const openTable = table;
    const plainBefore: boolean = plain;
    const itemQuoteBefore: boolean = itemQuote;
    itemQuote = false;
    header = 0;
    table = null;
    plain = false;
    let closedByOutdent = false;

    if (fence && lineDepth >= fence.depth) {
      // Bloc ouvert : seuls ses propres niveaux de citation sont retirés ;
      // un « > » de plus, assez indenté, est du code (issue 804).
      const inner = splitQuotePrefix(line, fence.depth).rest;
      const innerIndent = textIndent(
        line.slice(0, line.length - inner.length),
        inner,
      ).indent;
      if (inner.trim() === "" || innerIndent >= fence.column) {
        const fenceMatch = FENCE.exec(inner);
        // Seule une ligne de même profondeur de citation ferme le bloc.
        if (
          fenceMatch &&
          lineDepth === fence.depth &&
          innerIndent - fence.column <= 3 &&
          fenceMatch[2][0] === fence.char &&
          fenceMatch[2].length >= fence.length &&
          fenceMatch[3].trim() === ""
        ) {
          fence = null;
        }
        out.push(line);
        continue;
      }
      // Moins indentée que le contenu de l'élément qui l'a ouvert, la ligne
      // ferme cet élément et son bloc délimité : ce n'est pas une clôture.
      fence = null;
      closedByOutdent = true;
      closeItems(innerIndent);
    }
    const quoteLazy = lineDepth < depth && paragraph && !blank;
    if (
      quoteLazy &&
      continuesQuoteParagraph(
        rest.trimStart(),
        textIndent(prefix, rest).indent,
        depth - lineDepth,
      )
    ) {
      // Continuation paresseuse du paragraphe d'une citation : la citation,
      // ses éléments et le paragraphe restent ouverts. Un repère n'en est
      // pas une (il est isolé à la profondeur de sa ligne), sauf à quatre
      // colonnes ou plus : il reste alors tel quel.
      plain = true;
      itemQuote = itemQuoteBefore;
      out.push(line);
      continue;
    }
    if (lineDepth !== depth) {
      // Changement de citation : la ligne commence un nouveau bloc.
      if (lineDepth === 0) itemQuoteColumn = null;
      else if (depth === 0) {
        itemQuoteColumn =
          items.length > 0 && indentation(line) >= items[0]
            ? indentation(line)
            : null;
      }
      items = [];
      depth = lineDepth;
      paragraph = false;
      if (fence && lineDepth < fence.depth) fence = null;
    } else if (
      itemQuoteColumn !== null &&
      indentation(line) < itemQuoteColumn
    ) {
      // Citation ouverte à la racine.
      itemQuoteColumn = null;
      items = [];
      paragraph = false;
    }
    const definitionTarget = definition;
    definition = false;
    if (blank) {
      // Un élément vide suivi d'une ligne vide est fermé : un élément ne
      // commence que par une seule ligne vide.
      if (afterEmptyItem) items.pop();
      paragraph = false;
      out.push(line);
      continue;
    }
    if (definitionTarget) {
      // Adresse de la définition : ni paragraphe, ni début de bloc.
      out.push(line);
      continue;
    }

    const { indent, base } = textIndent(prefix, rest);
    // Quatre colonnes ou plus au-delà du contenu de l'élément le plus
    // interne : code indenté, ou suite d'un paragraphe ouvert. Rien ne
    // s'ouvre ni ne se ferme.
    if (indent - innerColumn() > 3) {
      plain = paragraph && plainBefore;
      itemQuote = paragraph && itemQuoteBefore;
      out.push(line);
      continue;
    }

    const content = rest.trimStart();
    const fenceMatch = FENCE.exec(rest);
    const opensFence =
      fenceMatch !== null &&
      !(fenceMatch[2][0] === "`" && fenceMatch[3].includes("`"));
    const thematicBreak = THEMATIC_BREAK.test(content);
    // Soulignement d'un titre (« Texte », puis « - » ou « === ») : le
    // paragraphe devient un titre, ce n'est pas un élément de liste.
    if (
      paragraph &&
      !itemQuoteBefore &&
      indent >= innerColumn() &&
      /^(?:-+|=+)[ \t]*$/.test(content)
    ) {
      paragraph = false;
      out.push(line);
      continue;
    }
    // Sous un repère qui, dans le texte d'origine, était un paragraphe, « - »
    // le souligne aussi : ce n'est pas un élément vide.
    const underlinesMarker =
      underMarker &&
      indent >= innerColumn() &&
      /^(?:-+|=+)[ \t]*$/.test(content);
    let listItem =
      thematicBreak || underlinesMarker ? null : LIST_ITEM.exec(content);
    if (listItem) {
      const empty = content.slice(listItem[0].length).trim() === "";
      // Règles de markdown-it : après un paragraphe du même conteneur, un
      // élément vide ou numéroté autrement qu'à 1 ne commence pas de liste ;
      // moins indentée que le contenu de l'élément en cours et quatre
      // colonnes au-delà du conteneur de sa liste, la ligne continue le
      // paragraphe.
      if (
        paragraph &&
        !itemQuoteBefore &&
        (indent >= innerColumn()
          ? empty ||
            (/^\d/.test(listItem[1]) && Number.parseInt(listItem[1], 10) !== 1)
          : indent - (items.length > 1 ? items[items.length - 2] : 0) >= 4)
      ) {
        listItem = null;
      }
    }
    const next =
      index + 1 < lines.length
        ? splitQuotePrefix(
            lines[index + 1],
            Number.POSITIVE_INFINITY,
            lineDepth,
          )
        : null;
    // Conteneur de l'en-tête : l'élément ouvert le plus interne qui le
    // contient ; la séparation y a moins de quatre colonnes de retrait.
    let container = 0;
    for (const column of items) if (column <= indent) container = column;
    // Une ligne suivante plus citée commence une citation : ce n'est pas
    // l'adresse d'une définition de lien.
    const nextRest =
      next !== null && next.depth <= lineDepth ? next.rest : undefined;
    const nextIndent =
      next === null ? 0 : textIndent(next.prefix, next.rest).indent;
    // Ligne avec « | » suivie, à la même profondeur, de la séparation d'un
    // tableau : en-tête du tableau, lu avant tout élément de liste.
    const tableHeader =
      listItem !== null &&
      content.includes("|") &&
      next !== null &&
      next.depth === lineDepth &&
      nextIndent >= container &&
      nextIndent - container <= 3 &&
      delimitsTable(next.rest.trimStart(), tableCells(content).length);
    if (tableHeader) listItem = null;
    // Citation ouverte dans un élément, à quatre colonnes ou plus de la
    // marge : le préfixe de citation n'est lu qu'en début de ligne.
    const quoteStart = content.startsWith(">");
    const startsBlock =
      listItem !== null ||
      tableHeader ||
      quoteStart ||
      startsBlockText(content);
    // Ligne collée à un paragraphe sans début de bloc : elle le continue,
    // aucun élément ne se ferme.
    const lazy = paragraph && !startsBlock && indent < innerColumn();
    if (!paragraph || startsBlock) {
      closeItems(indent);
      // Dans le conteneur qui reste, la ligne peut être du code indenté.
      if (indent - innerColumn() > 3) {
        paragraph = false;
        out.push(line);
        continue;
      }
    }

    if (opensFence) {
      fence = {
        char: fenceMatch[2][0],
        length: fenceMatch[2].length,
        depth: lineDepth,
        column: innerColumn(),
      };
      paragraph = false;
      out.push(line);
      continue;
    }

    if (listItem) {
      // L'élément, puis ceux ouverts sur la même ligne (« - 1. a »).
      let item: RegExpExecArray | null = listItem;
      let marker = indent;
      let itemRest = content;
      let codeItem = false;
      // Borné comme l'imbrication de markdown-it (`maxNesting`) : une ligne
      // de milliers de puces reste lue en temps linéaire.
      for (let level = 0; item && level < MAX_NESTING; level++) {
        // Largeur des blancs après la puce, tabulations comptées depuis le
        // début de la ligne ; une seule colonne pour un élément vide.
        const spaces = indentation(item[2], base + marker + item[1].length);
        itemRest = itemRest.slice(item[0].length);
        const column =
          marker +
          item[1].length +
          (spaces >= 1 && spaces <= 4 && itemRest.trim() !== "" ? spaces : 1);
        items.push(column);
        // Plus de quatre espaces après la puce : code indenté.
        codeItem = spaces > 4 && itemRest.trim() !== "";
        item =
          codeItem || THEMATIC_BREAK.test(itemRest)
            ? null
            : LIST_ITEM.exec(itemRest);
        marker = column;
      }
      const itemText = itemRest.trim();
      emptyItem = itemText === "";
      const itemFence = FENCE.exec(itemRest);
      if (
        itemFence !== null &&
        !codeItem &&
        !(itemFence[2][0] === "`" && itemFence[3].includes("`"))
      ) {
        fence = {
          char: itemFence[2][0],
          length: itemFence[2].length,
          depth: lineDepth,
          column: innerColumn(),
        };
      }
      // Contenu de l'élément : un paragraphe, sauf code, titre, filet, bloc
      // délimité, citation (sa continuation n'est pas suivie : le repère
      // qui suit est isolé sans réindentation), tableau ou définition.
      plain = itemText.startsWith(">");
      itemQuote = plain;
      paragraph =
        !emptyItem &&
        !codeItem &&
        opensParagraph(plain ? quotedText(itemText) : itemText, nextRest);
      if (paragraph && itemText.includes("|")) {
        header = tableCells(itemText).length;
      }
      definition =
        !codeItem && !plain && definitionOnTwoLines(itemText, nextRest);
    } else if (startsBlock) {
      // Le paragraphe d'une citation ouverte dans l'élément se continue par
      // paresse, sans réindentation du repère (comme sur la ligne d'un
      // élément).
      plain = quoteStart;
      itemQuote = quoteStart;
      paragraph = quoteStart && opensParagraph(quotedText(content), nextRest);
      if (tableHeader) table = innerColumn();
    } else if (MARKER_LINE.test(rest)) {
      const separator = prefix.trimEnd();
      if (lazy && !plainBefore) {
        // Continuation paresseuse : le repère est indenté à la colonne du
        // contenu de l'élément, qui reste ouvert après la ligne vide.
        out.push(separator);
        // Après un « > » sans espace, une espace de plus : markdown-it en
        // retire une après le « > ».
        const gap = prefix.endsWith(">") ? " " : "";
        out.push(prefix + gap + " ".repeat(innerColumn()) + content);
        separatorAfter = separator;
        paragraph = false;
        // Le texte d'origine continue le paragraphe de la citation.
        if (lineDepth >= 2) rawQuote = lineDepth;
        continue;
      }
      // Pas de ligne vide avant le repère quand il commence déjà un bloc :
      // - il ferme un bloc délimité, qui ne se continue jamais par paresse,
      //   et markdown-it garderait la ligne vide dans le code ;
      // - il est la première ligne d'un élément vide, qu'une ligne vide
      //   fermerait.
      if (
        out.length > 0 &&
        !isBlank(out[out.length - 1]) &&
        !closedByOutdent &&
        !afterEmptyItem
      ) {
        out.push(separator);
      }
      separatorAfter = separator;
      paragraph = false;
      // Le texte d'origine continue le paragraphe de la citation.
      if (lineDepth >= 2) rawQuote = lineDepth;
    } else if (
      !lazy &&
      (openTable === innerColumn() || delimitsTable(content, previousHeader))
    ) {
      // Séparation ou ligne d'un tableau : pas un paragraphe.
      table = innerColumn();
      paragraph = false;
    } else {
      // Une définition de lien n'est pas un paragraphe, sauf collée à un
      // paragraphe qu'elle continue.
      plain = paragraph && plainBefore;
      itemQuote = paragraph && itemQuoteBefore;
      definition = !paragraph && definitionOnTwoLines(content, nextRest);
      paragraph = paragraph || !linkDefinition(content, nextRest);
      if (underMarker && /^(?:-+|=+)[ \t]*$/.test(content)) {
        // Soulignement du repère dans le texte d'origine : le titre
        // s'arrêtait là, une ligne vide l'écrit sous ce soulignement.
        separatorAfter = prefix.trimEnd();
        paragraph = false;
      }
      if (paragraph && !lazy && content.includes("|")) {
        header = tableCells(content).length;
      }
    }
    out.push(line);
  }

  // Vérifiée sur le rendu : en cas d'écart, la sortie du lot.
  return keepOrFallBack(markdown, out.join("\n"));
}

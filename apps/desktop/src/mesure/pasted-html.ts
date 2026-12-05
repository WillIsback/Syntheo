// Collage HTML envoyé à la mesure (issue 807). Le « Copier » riche y met les
// images jointes en `data:` ; la mesure ignore les images et ne garde que leur
// texte alternatif (crate `mesure`). Leur adresse `data:` est retirée avant
// l'envoi, pour qu'une capture ne fasse pas dépasser le plafond de 4 Mo : le
// texte comparé ne change pas.
//
// Le retrait est borné aux balises `<img …>` : dans le texte du corps, `<` est
// toujours échappé, donc un texte qui cite `src="data:…"` garde ses mots. La
// balise saute les valeurs entre guillemets (`alt="a > b"`). Sans lookbehind
// (JavaScriptCore). Un `<` hors guillemets arrête la balise : sans cette borne,
// un collage cassé fait de `<img` jamais fermées relisait tout le reste à
// chaque balise (temps quadratique, webview figée) ; avec elle, chaque essai
// s'arrête au `<img` suivant ou au guillemet fermant. Limite : un
// ` src="data:…"` écrit à l'intérieur d'une autre valeur de la balise (un
// `alt`) serait retiré lui aussi.
const IMG_TAG = /<img\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gi;
const DATA_SRC = /\ssrc\s*=\s*(?:"data:[^"]*"|'data:[^']*')/gi;

export function pastedHtmlForMeasure(html: string): string {
  return html.replace(IMG_TAG, (tag) => tag.replace(DATA_SRC, ""));
}

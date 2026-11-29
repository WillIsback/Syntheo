// Collage HTML envoyé à la mesure (issue 807). Le « Copier » riche y met les
// images jointes en `data:` ; la mesure ignore les images et ne garde que leur
// texte alternatif (crate `mesure`). Leur adresse `data:` est retirée avant
// l'envoi, pour qu'une capture ne fasse pas dépasser le plafond de 4 Mo : le
// texte comparé ne change pas.
const DATA_SRC = /\ssrc\s*=\s*(?:"data:[^"]*"|'data:[^']*')/gi;

export function pastedHtmlForMeasure(html: string): string {
  return html.replace(DATA_SRC, "");
}

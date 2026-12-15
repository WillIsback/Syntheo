// Fichiers locaux lus par le banc (CodeQL, js/client-side-request-forgery) :
// le chemin vient de l'adresse de la page. Seul un chemin absolu propre
// (pas de remontée, de requête, d'ancre ni de barre inverse), avec
// l'extension attendue, devient une adresse /@fs de Vite, sur l'origine du
// banc et nulle part ailleurs.
const CLEAN = /^\/(?!\/)[^?#\\]*$/;

export function benchFileUrl(
  path: string,
  extension: string,
  origin: string,
): URL | null {
  if (!CLEAN.test(path)) return null;
  if (path.split("/").some((part) => part === ".." || part === ".")) {
    return null;
  }
  if (extension && !path.toLowerCase().endsWith(extension)) return null;
  const url = new URL(`/@fs${encodeURI(path)}`, origin);
  return url.origin === new URL(origin).origin ? url : null;
}

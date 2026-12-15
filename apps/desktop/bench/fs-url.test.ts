import { describe, expect, it } from "vitest";

import { benchFileUrl } from "./fs-url";

// CodeQL (js/client-side-request-forgery) : le banc ne lit que des fichiers
// locaux désignés par un chemin absolu propre, servis par Vite sous /@fs.
const ORIGIN = "http://localhost:5199";

describe("adresse d'un fichier du banc", () => {
  it("sert un chemin absolu sous /@fs, sur l'origine du banc", () => {
    const url = benchFileUrl("/home/qa/banc/résultats.json", ".json", ORIGIN);
    expect(url?.origin).toBe(ORIGIN);
    expect(url?.pathname).toBe("/@fs/home/qa/banc/r%C3%A9sultats.json");
  });

  it.each([
    ["relatif", "banc/resultats.json"],
    ["remontée", "/home/qa/../etc/resultats.json"],
    ["autre extension", "/home/qa/resultats.txt"],
    ["requête", "/home/qa/r.json?x=1"],
    ["ancre", "/home/qa/r.json#x"],
    ["barre inverse", "/home/qa\\r.json"],
    ["autre hôte", "//evil.example/r.json"],
    ["schéma", "http://evil.example/r.json"],
  ])("refuse un chemin %s", (_, path) => {
    expect(benchFileUrl(path, ".json", ORIGIN)).toBeNull();
  });

  it("accepte un dossier sans extension, puis un nom de cas simple", () => {
    expect(benchFileUrl("/home/qa/png", "", ORIGIN)).not.toBeNull();
    expect(
      benchFileUrl("/home/qa/png/c2-jardin.png", ".png", ORIGIN),
    ).not.toBeNull();
    expect(benchFileUrl("/home/qa/png/../x.png", ".png", ORIGIN)).toBeNull();
  });
});

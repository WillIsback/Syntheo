// Mesure de croissance d'une durée, pour les tests de complexité : un temps
// absolu dépend du runner, un rapport entre deux tailles non (issue 910).

// Durée moyenne d'un appel, répété jusqu'à dépasser 10 ms pour rester
// au-dessus du bruit de l'horloge.
function timeOf(run: () => void): number {
  let calls = 0;
  const start = performance.now();
  let elapsed = 0;
  do {
    run();
    calls++;
    elapsed = performance.now() - start;
  } while (elapsed < 10);
  return elapsed / calls;
}

// Rapport de durée entre une entrée de taille n et une de taille 8n : vers 8
// pour un temps linéaire, 64 pour un temps quadratique. Le seuil laisse un
// facteur 3 au bruit d'une CI chargée (mesures locales de 6,6 à 10,9) et reste
// loin d'un temps quadratique (59 à 66 avec l'ancienne règle des puces).
export const MAX_GROWTH = 24;
// Issue 910 : un rapport de 29,9 sur un runner chargé, relance verte. Les
// deux tailles sont mesurées en alternance (une charge passagère touche les
// deux), et un rapport trop haut est remesuré : on garde le plus bas. Un
// temps quadratique dépasse le seuil à chaque reprise (test-growth.test.ts).
const GROWTH_ROUNDS = 3;

/** Rapport de durée entre `large` (taille 8n) et `small` (taille n). */
export function growthOf(small: () => void, large: () => void): number {
  small();
  large();
  let lowest = Number.POSITIVE_INFINITY;
  for (let round = 0; round < GROWTH_ROUNDS; round++) {
    let bestSmall = Number.POSITIVE_INFINITY;
    let bestLarge = Number.POSITIVE_INFINITY;
    for (let attempt = 0; attempt < 5; attempt++) {
      bestSmall = Math.min(bestSmall, timeOf(small));
      bestLarge = Math.min(bestLarge, timeOf(large));
    }
    lowest = Math.min(lowest, bestLarge / bestSmall);
    if (lowest < MAX_GROWTH) break;
  }
  return lowest;
}

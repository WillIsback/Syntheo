// Scène fictive du banc bloquant (lot 1 du mode Dessin) : le croquis c1 de la
// sonde du 2026-12-12 (« circuit du pilote »), mis au propre avec un ajout
// tiré de la transcription. La géométrie est posée à la main, à 680 px : la
// mise en page automatique vient au lot 5. Aucune donnée réelle.

import type { DiagramSceneInput } from "./scene";

export const benchScene = {
  version: 1,
  type: "flux",
  title: "Circuit du pilote",
  style: null,
  width: 680,
  height: 440,
  groups: [{ id: "serveur", label: "Serveur interne", origin: "croquis" }],
  nodes: [
    {
      id: "postes",
      label: "Postes testeurs",
      sub: "2 par service",
      origin: "croquis",
    },
    {
      id: "transcription",
      label: "Transcription",
      group: "serveur",
      origin: "croquis",
    },
    {
      id: "synthese",
      label: "Synthèse",
      sub: "modèle avec vision",
      group: "serveur",
      weight: "fort",
      origin: "croquis",
    },
    {
      id: "relecture",
      label: "Relecture de la synthèse",
      person: "L'animateur",
      origin: "ajout",
    },
    { id: "capacite", label: "Capacité ?", kind: "note", origin: "croquis" },
  ],
  links: [
    {
      from: "postes",
      to: "serveur",
      label: "audio + notes",
      origin: "croquis",
      points: [
        [194, 166],
        [300, 166],
      ],
      labelAt: [247, 156],
    },
    {
      from: "synthese",
      to: "relecture",
      origin: "ajout",
      points: [
        [563, 222],
        [563, 362],
        [194, 362],
      ],
    },
    {
      from: "relecture",
      to: "postes",
      label: "la synthèse revient",
      origin: "croquis",
      points: [
        [109, 322],
        [109, 206],
      ],
      labelAt: [117, 268],
    },
    {
      from: "capacite",
      to: "serveur",
      stroke: "pointillé",
      origin: "croquis",
      points: [
        [380, 300],
        [380, 276],
      ],
    },
  ],
  el: {
    postes: { x: 24, y: 126, w: 170, h: 80, seed: 11 },
    serveur: { x: 300, y: 96, w: 356, h: 180, tone: 0, seed: 12 },
    transcription: { x: 316, y: 148, w: 156, h: 74, tone: 0, seed: 13 },
    synthese: { x: 486, y: 148, w: 154, h: 74, tone: 0, seed: 14 },
    relecture: { x: 24, y: 322, w: 170, h: 80, seed: 15 },
    capacite: { x: 312, y: 300, w: 136, h: 44, seed: 16 },
  },
} satisfies DiagramSceneInput;

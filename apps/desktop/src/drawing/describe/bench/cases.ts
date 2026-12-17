// Croquis fictifs du banc de la passe « mise au propre » (spec § 10,
// lot 4). Réunions, personnes et faits inventés. `drawn` : mots dessinés
// qui doivent se retrouver dans le schéma ; `added` : fait dit seulement
// dans la transcription, attendu en détail d'un élément dessiné (issue 963 :
// plus aucun nœud ajouté) ; `groups` : cadres et boîtes qu'ils contiennent.
import type { SketchScene } from "../../sketch/scene";
import { linkStructure } from "../../sketch/structure";
import type { DiagramType } from "../diagram-schema";
import { sketch } from "./sketch-builder";

export type BenchCase = {
  id: string;
  scene: SketchScene;
  note: string;
  transcript: string;
  expect: {
    type: DiagramType;
    drawn: string[];
    /** Fait dit seulement dans la transcription, repris en détail. */
    added?: string;
    /** Cadre dessiné et mots des boîtes qu'il contient (issue 963). */
    groups?: Record<string, string[]>;
  };
};

export const BENCH_CASES: BenchCase[] = [
  {
    id: "c1-pilote",
    scene: sketch(680, 300)
      .box("postes", ["Postes testeurs", "2 / service"], 30, 60, 160, 90)
      .box("srv", ["Serveur interne"], 340, 30, 280, 160)
      .box("tr", ["transcription"], 355, 90, 110, 60)
      .box("sy", ["synthèse"], 485, 90, 115, 60)
      .arrow("postes", "srv", "audio + notes")
      .arrow("srv", "postes", "la synthèse revient", "red")
      .text("capacité ?", 440, 8, "ochre")
      .done(),
    note: "Point d'étape du pilote.\n- Serveur de transcription : capacité à mesurer avant la bêta\n- Claire propose deux postes par service",
    transcript:
      "Marc : la synthèse, avant de repartir au poste, elle est relue par l'animateur, il faut le faire figurer. Claire : oui, et c'est le serveur interne qui fait les deux.",
    expect: {
      type: "flux",
      drawn: [
        "Postes testeurs",
        "Serveur interne",
        "transcription",
        "synthèse",
        "capacité",
      ],
      added: "relect",
    },
  },
  {
    id: "c2-jardin",
    scene: sketch(680, 220)
      .text("Jardin : étapes", 10, 5)
      .box("a", ["Trouver le terrain", "Alice"], 10, 60)
      .box("b", ["Accord mairie", "Bruno"], 180, 60)
      .box("c", ["Plan des parcelles", "Chloé"], 350, 60)
      .box("d", ["Première plantation", "Emma"], 520, 60)
      .arrow("a", "b")
      .arrow("b", "c")
      .arrow("c", "d")
      .text("avant mars ?", 540, 150, "ochre")
      .done(),
    note: "Lancement du jardin partagé : étapes et responsables.",
    transcript:
      "Driss : entre le plan des parcelles et la plantation il manque les inscriptions des familles, je m'en occupe. Emma : la plantation, ce serait avant mars si l'accord arrive à temps.",
    expect: {
      type: "processus",
      drawn: [
        "terrain",
        "Accord mairie",
        "Plan des parcelles",
        "plantation",
        "mars",
      ],
      added: "inscription",
    },
  },
  {
    id: "c3-association",
    scene: sketch(680, 300)
      .box("pres", ["Présidente", "Léa"], 270, 10)
      .box("tres", ["Trésorier", "Hugo"], 60, 140)
      .box("sec", ["Secrétaire", "Inès"], 270, 140)
      .box("ben", ["Bénévoles"], 480, 140)
      .arrow("pres", "tres")
      .arrow("pres", "sec")
      .arrow("pres", "ben")
      .done(),
    note: "Bureau de l'association, rentrée.",
    transcript:
      "Léa : Nina rejoint les bénévoles, elle les coordonne à partir d'octobre. Hugo garde les comptes.",
    expect: {
      type: "organigramme",
      drawn: ["Présidente", "Trésorier", "Secrétaire", "Bénévoles"],
      added: "Nina",
    },
  },
  {
    id: "c4-recrutement",
    scene: sketch(680, 200)
      .box("a", ["Annonce"], 10, 60, 120)
      .box("b", ["Entretien"], 180, 60, 120)
      .box("c", ["Formation"], 350, 60, 120)
      .box("d", ["Accueil"], 520, 60, 120)
      .arrow("a", "b")
      .arrow("b", "c")
      .arrow("c", "d")
      .done(),
    note: "Recrutement des bénévoles pour la saison.",
    transcript:
      "Paul : après l'entretien, on fait une visite du local avant la formation, c'est moi qui la fais.",
    expect: {
      type: "processus",
      drawn: ["Annonce", "Entretien", "Formation", "Accueil"],
      added: "visite",
    },
  },
  {
    id: "c5-boulangerie",
    scene: sketch(680, 260)
      .box("cli", ["Client"], 10, 90, 110)
      .box("web", ["Site web"], 200, 90, 120)
      .box("four", ["Fournil"], 400, 90, 120)
      .box("liv", ["Livraison"], 400, 190, 140, 50, { ellipse: true })
      .arrow("cli", "web", "commande")
      .arrow("web", "four")
      .arrow("four", "liv")
      .stroke([
        [560, 40],
        [600, 60],
        [640, 40],
      ])
      .done(),
    note: "Commandes en ligne de la boulangerie (projet).",
    transcript:
      "Sami : le paiement passe par la caisse en magasin, pas sur le site. Le fournil prépare le matin.",
    expect: {
      type: "flux",
      drawn: ["Client", "Site web", "Fournil", "Livraison"],
      added: "caisse",
    },
  },
  {
    id: "c6-quartier",
    scene: sketch(680, 260)
      .text("Bibliothèque", 40, 40)
      .text("Écoles", 300, 40)
      .text("Mairie", 540, 40)
      .loose(140, 50, 290, 50)
      .loose(370, 50, 530, 50)
      .stroke([
        [30, 30],
        [160, 30],
        [160, 70],
        [30, 70],
        [30, 30],
      ])
      .stroke([
        [290, 30],
        [380, 30],
        [380, 70],
        [290, 70],
        [290, 30],
      ])
      .text("prêt de livres ?", 250, 150, "red")
      .done(),
    note: "Idées pour le quartier : lien bibliothèque, écoles, mairie.",
    transcript: "Rose : la mairie finance le transport des classes.",
    expect: {
      type: "flux",
      drawn: ["Bibliothèque", "Écoles", "Mairie", "livres"],
    },
  },
  {
    id: "c7-travaux",
    scene: sketch(300, 520)
      .box("a", ["Idée"], 80, 10, 140, 60)
      .box("b", ["Devis"], 80, 130, 140, 60)
      .box("c", ["Vote"], 80, 250, 140, 60)
      .box("d", ["Travaux"], 80, 370, 140, 60)
      .arrow("a", "b")
      .arrow("b", "c")
      .arrow("c", "d")
      .text("budget 2027 ?", 160, 470, "red")
      .done(),
    note: "Travaux de la salle commune : étapes, de haut en bas.",
    transcript:
      "Le vote se fait au conseil du 12 mars. Le devis est demandé à deux entreprises.",
    expect: {
      type: "processus",
      drawn: ["Idée", "Devis", "Vote", "Travaux", "budget"],
    },
  },
  {
    id: "c8-club",
    scene: sketch(680, 340)
      .box("ent", ["Entraîneur", "Omar"], 270, 10)
      .box("sen", ["Seniors"], 20, 120, 300, 190)
      .box("s1", ["Gardien"], 40, 170, 120, 50)
      .box("s2", ["Défense"], 180, 170, 120, 50)
      .box("jun", ["Juniors"], 360, 120, 300, 190)
      .box("j1", ["Attaque"], 380, 170, 120, 50)
      .arrow("ent", "sen")
      .arrow("ent", "jun")
      .done(),
    note: "Organisation du club pour la saison.",
    transcript: "Omar : Yanis devient capitaine des juniors.",
    expect: {
      type: "organigramme",
      drawn: [
        "Entraîneur",
        "Seniors",
        "Juniors",
        "Gardien",
        "Défense",
        "Attaque",
      ],
      added: "Yanis",
    },
  },
  {
    id: "c9-covoiturage",
    scene: sketch(680, 200)
      .box("dom", ["Domicile"], 10, 70, 130)
      .box("pr", ["Parking relais"], 260, 70, 150)
      .box("gare", ["Gare"], 530, 70, 120)
      .arrow("dom", "pr", "voiture", "ochre")
      .arrow("pr", "gare", "navette", "ochre")
      .done(),
    note: "Covoiturage vers la gare : trajet type.",
    transcript: "On en reparle la semaine prochaine.",
    expect: {
      type: "flux",
      drawn: ["Domicile", "Parking relais", "Gare", "navette"],
    },
  },
  {
    id: "c10-salon",
    scene: (() => {
      const s = sketch(680, 360);
      const steps = [
        "Réserver la salle",
        "Inviter exposants",
        "Plan des stands",
        "Affiches",
        "Installation",
        "Ouverture",
        "Rangement",
        "Bilan",
      ];
      steps.forEach((label, i) =>
        s.box(
          `s${i}`,
          [label],
          10 + (i % 4) * 170,
          30 + Math.floor(i / 4) * 160,
          150,
          60,
        ),
      );
      steps.slice(1).forEach((_, i) => s.arrow(`s${i}`, `s${i + 1}`));
      return s.done();
    })(),
    note: "Salon des associations : déroulé.",
    transcript: "Tout le monde est d'accord sur le déroulé.",
    expect: {
      type: "processus",
      drawn: [
        "Réserver la salle",
        "exposants",
        "stands",
        "Affiches",
        "Installation",
        "Ouverture",
        "Rangement",
        "Bilan",
      ],
    },
  },
  {
    // Retour de William (alpha 0.10.0-1, issue 963) : deux cadres de boîtes,
    // une transcription riche en faits ; aucune boîte ne doit s'y ajouter.
    id: "c11-cadres",
    scene: sketch(680, 300)
      .box("na", ["Amérique"], 10, 10, 640, 160)
      .box("atlas", ["Atlas"], 30, 60, 120, 60)
      .box("labs", ["Borée", "Cirrus"], 240, 50, 130, 80)
      .box("front", ["Frontière"], 470, 60, 130, 60)
      .box("eu", ["EUROP"], 10, 200, 640, 90)
      .box("delta", ["Delta"], 100, 240, 100, 40)
      .arrow("atlas", "labs")
      .arrow("labs", "front")
      .done(),
    note: "Veille sur les laboratoires de modèles.",
    transcript:
      "Atlas a installé 12 000 GPU dans son nouveau centre. Cirrus a levé 90 millions. Le rapport du comité européen a été remis le 30 novembre : il dit que deux sites américains dépassent toute l'Europe. Delta prépare un grand modèle sur 3 000 GPU.",
    expect: {
      type: "flux",
      drawn: [
        "Amérique",
        "Atlas",
        "Borée",
        "Cirrus",
        "Frontière",
        "EUROP",
        "Delta",
      ],
      added: "12 000",
      groups: {
        Amérique: ["Atlas", "Cirrus", "Frontière"],
        EUROP: ["Delta"],
      },
    },
  },
];

// Alpha 0.10.0-2, QA (D2) : même croquis à deux cadres, transcription qui
// cite des responsables et des recrutements ; sur « Régénérer », le modèle
// en avait fait des boîtes déclarées « croquis ».
const twoFrames = BENCH_CASES.find((c) => c.id === "c11-cadres")!;
BENCH_CASES.push({
  ...twoFrames,
  id: "c12-cadres-personnes",
  transcript:
    "Chez Atlas, c'est Paula Renard qui pilote le nouveau centre de 12 000 GPU. Cirrus a levé 90 millions, Hugo Martel suit le dossier. Côté Europe, Delta prévoit deux recrutements en avril et Inès Caron coordonne le grand modèle sur 3 000 GPU. On en reparle jeudi.",
});

// Alpha 0.10.0-4, retour de William : face-à-face de deux équipes dans un
// seul cadre, nom d'équipe en haut de chaque moitié, petits cercles devant
// les noms des joueurs (le nom déborde du cercle). Noms fictifs.
const ink = "green" as const;
const circle = (id: string, x: number, y: number, w: number, h: number) =>
  ({ id, type: "ellipse", ink, x, y, w, h }) as const;
// Largeur mesurée comme dans l'application (Geist 16 px, ~8,6 px par signe).
const label = (id: string, text: string, x: number, y: number) =>
  ({
    id,
    type: "text",
    ink,
    x,
    y,
    text,
    w: Math.round(text.length * 8.6),
    h: 20,
  }) as const;
BENCH_CASES.push({
  id: "c13-face-a-face",
  scene: {
    version: 1,
    width: 920,
    height: 340,
    elements: linkStructure([
      { id: "cadre", type: "rect", ink, x: 10, y: 10, w: 890, h: 320 },
      label("eq1", "Faucons", 35, 20),
      label("eq2", "Ours", 690, 12),
      circle("c1", 88, 55, 56, 45),
      label("j1", "Brandt", 106, 68),
      circle("c2", 92, 148, 64, 60),
      label("j2", "Simon Carré", 103, 170),
      circle("c3", 42, 265, 78, 54),
      label("j3", "Rémi Vert", 62, 272),
      circle("c4", 620, 52, 40, 54),
      label("j4", "Yanis Morel", 642, 55),
      circle("c5", 560, 143, 62, 55),
      label("j5", "Dorian Michaud", 579, 157),
      circle("c6", 653, 242, 78, 74),
      label("j6", "Jules Hardy", 665, 270),
    ]),
  },
  note: "Match Faucons contre Ours.",
  transcript:
    "Les Faucons ont gagné, ils redeviennent la meilleure équipe depuis le retour de Simon Carré : trois victoires de suite. Chez les Ours, Dorian Michaud a été très bon mais sans victoire. Brandt ouvre les espaces pour Simon Carré. Jules Hardy a manqué deux lancers en fin de match.",
  expect: {
    type: "flux",
    drawn: [
      "Faucons",
      "Ours",
      "Brandt",
      "Simon Carré",
      "Rémi Vert",
      "Yanis Morel",
      "Dorian Michaud",
      "Jules Hardy",
    ],
    groups: {
      Faucons: ["Brandt", "Simon Carré", "Rémi Vert"],
      Ours: ["Yanis Morel", "Dorian Michaud", "Jules Hardy"],
    },
  },
});

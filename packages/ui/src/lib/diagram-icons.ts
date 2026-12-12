// Icônes des schémas mis au propre du mode Dessin (issue 758) : les données
// brutes Hugeicons (grille de 24, traits de 1,5), redessinées sur un canvas
// par le moteur des schémas. Les clés sont celles que le modèle peut choisir.
import {
  Alert02Icon,
  Calendar03Icon,
  DatabaseIcon,
  File01Icon,
  Mail01Icon,
  ServerStack01Icon,
  SmartPhone01Icon,
  UserGroupIcon,
  UserIcon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons";

export type DiagramIconElement = readonly [
  string,
  { readonly [key: string]: string | number },
];

export const DIAGRAM_ICON_DATA = {
  personne: UserIcon,
  equipe: UserGroupIcon,
  serveur: ServerStack01Icon,
  base: DatabaseIcon,
  document: File01Icon,
  mail: Mail01Icon,
  telephone: SmartPhone01Icon,
  calendrier: Calendar03Icon,
  alerte: Alert02Icon,
  outil: Wrench01Icon,
} as const satisfies Record<string, readonly DiagramIconElement[]>;

export type DiagramIconName = keyof typeof DIAGRAM_ICON_DATA;

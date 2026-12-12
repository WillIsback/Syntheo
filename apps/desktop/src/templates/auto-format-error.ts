import { plural } from "@lingui/core/macro";

/**
 * Variables qu'un format Automatique peut utiliser : la liste permise par
 * `crates/template-app/src/enhance.rs` (validation du format).
 */
export const AUTO_FORMAT_VARIABLES = ["language", "current_date"] as const;

function namesAfter(text: string, label: string): string[] {
  const match = new RegExp(`${label}:\\s*([^;]+)`, "i").exec(text);
  if (!match) return [];
  return match[1]
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
}

/**
 * Erreur de validation d'un format Automatique, traduite (issue 940). Le
 * moteur la renvoie en anglais (« validation error: unknown variables: x ;
 * unknown filters: y ») ; toute autre erreur est rendue telle quelle.
 */
export function describeAutoFormatError(message: string): string {
  const variables = namesAfter(message, "unknown variables");
  const filters = namesAfter(message, "unknown filters");
  if (variables.length === 0 && filters.length === 0) return message;

  const parts: string[] = [];
  if (variables.length > 0) {
    const names = variables.join(", ");
    const allowed = AUTO_FORMAT_VARIABLES.join(", ");
    parts.push(
      plural(variables.length, {
        one: `The format uses an unknown variable: ${names}. Allowed variables: ${allowed}.`,
        other: `The format uses unknown variables: ${names}. Allowed variables: ${allowed}.`,
      }),
    );
  }
  if (filters.length > 0) {
    const filterNames = filters.join(", ");
    parts.push(
      plural(filters.length, {
        one: `Unknown filter: ${filterNames}.`,
        other: `Unknown filters: ${filterNames}.`,
      }),
    );
  }
  return parts.join(" ");
}

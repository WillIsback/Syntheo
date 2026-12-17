// Modèle de la connexion sans le niveau de raisonnement du réglage, attaché
// au modèle que l'app utilise. Les passes du Dessin fixent leur propre
// niveau (« low », décision de William) : sur le modèle enveloppé, le
// middleware du réglage, appliqué en dernier, l'écrasait (QA 0.10.0-27, K4a).
type Model = object;

const BASE = Symbol("syntheo.modelBase");

export type ModelBase<M extends Model = Model> = {
  /** Le modèle du fournisseur, sans niveau de raisonnement. */
  model: M;
  /** Clé de la connexion pour le registre des refus (issue 866). */
  connection: string;
};

export function attachModelBase<M extends Model>(
  model: M,
  base: ModelBase<M>,
): M {
  Object.defineProperty(model, BASE, { value: base });
  return model;
}

export function modelBaseOf<M extends Model>(
  model: M,
): ModelBase<M> | undefined {
  return (model as { [BASE]?: ModelBase<M> })[BASE];
}

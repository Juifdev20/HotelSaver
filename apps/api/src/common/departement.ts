import { Role } from "@hotel-chicago/types";

export type Departement = "CAFETERIA" | "RECEPTION";

const DEPARTEMENT_PAR_ROLE: Partial<Record<Role, Departement>> = {
  [Role.RECEPTIONNISTE]: "RECEPTION",
  [Role.CAFETARIA]: "CAFETERIA",
};

/** Département d'un membre du personnel (séparation des tâches) ; null pour
 * le PATRON, qui couvre les deux. Partagé par rapports et dépenses. */
export function departementDuRole(role: Role): Departement | null {
  return DEPARTEMENT_PAR_ROLE[role] ?? null;
}

/** Lot 4.2 : département dont un rôle VOIT et MODIFIE les dépenses. Comptoir, restaurant, magasin → cafétéria ; réception → réception ;
 * null = tout l'hôtel (patron, comptable, caisse : ils valident et paient pour tous les départements). */
export function departementDesDepenses(role: Role | string): Departement | null {
  if (role === Role.RECEPTIONNISTE) return "RECEPTION";
  if (role === Role.CAFETARIA || role === Role.RESTAURANT || role === Role.MAGASINIER) return "CAFETERIA";
  return null;
}

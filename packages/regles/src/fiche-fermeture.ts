/**
 * Fiche de stock journalière (lot 3, étape 3 — 31/12/2026) : la fermeture d'une journée mise au format du papier de l'hôtel (SI, Entrée, ST,
 * Vente, Moisie, Casse, SF, valeur ; dû, remis, différence), pour l'impression et l'export Excel. Une seule description, deux sorties : ce qui
 * s'imprime et ce qui part dans Excel ont toujours les mêmes chiffres. Rien n'est recalculé ici : la fiche reprend ce que la fermeture a gardé.
 */
import type { ArgentFermeture, LigneFermeture } from "@hotel-chicago/types";

type Code = "USD" | "CDF";
export type Cellule = string | number | null;

export interface FermeturePourFiche {
  pointDeVenteId: string;
  debut: string | Date | null;
  fin: string | Date;
  statut: string;
  fermeeParNom: string;
  lignes: readonly LigneFermeture[];
  argent: ArgentFermeture;
  motifDifference?: string | null;
  rouverteParNom?: string | null;
  rouverteLe?: string | Date | null;
  motifReouverture?: string | null;
}

export interface FicheFermeture {
  titre: string;
  /** Lignes d'en-tête : hôtel, point de vente, date, vendeur… */
  entete: [string, string][];
  colonnes: string[];
  /** Colonnes numériques (alignées à droite, nombres dans Excel). */
  numeriques: boolean[];
  lignes: Cellule[][];
  total: Cellule[];
  /** Bloc « argent » : libellé puis une valeur par devise affichée (`devises`). */
  devises: Code[];
  argent: { libelle: string; valeurs: number[]; fort?: boolean }[];
  remarques: string[];
  signatures: string[];
}

const LIBELLE_DEVISE: Record<Code, string> = { CDF: "FC", USD: "$" };

/** Devises à montrer : celles qui ont servi ce jour-là, les francs à défaut. */
function devisesUtilisees(lignes: readonly LigneFermeture[], argent: ArgentFermeture): Code[] {
  const d = (["CDF", "USD"] as const).filter(
    (c) => lignes.some((l) => l.devise === c && (l.valeurVente || l.vente)) || argent[c].ventes || argent[c].du || argent[c].remis || argent[c].especesRemises,
  );
  return d.length ? [...d] : ["CDF"];
}

const dateLongue = (d: string | Date) =>
  new Date(d).toLocaleDateString("fr-FR", { weekday: "long", day: "2-digit", month: "long", year: "numeric", timeZone: "Africa/Lubumbashi" });
const heureCourte = (d: string | Date) => new Date(d).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lubumbashi" });

/** Jour de la fiche : celui où la journée a commencé (un comptoir qui ferme à 1 h rend la fiche de la veille). */
export function jourDeLaFiche(f: Pick<FermeturePourFiche, "debut" | "fin">): Date {
  return new Date(f.debut ?? f.fin);
}

export function ficheDeFermeture(f: FermeturePourFiche, hotel: string, point: string): FicheFermeture {
  const devises = devisesUtilisees(f.lignes, f.argent);
  const colonnesValeur = devises.map((d) => `Valeur (${LIBELLE_DEVISE[d]})`);
  const colonnes = ["N°", "Article", "PU", "SI", "Entrée", "ST", "Vente", "Moisie", "Casse", "SF", "Écart", ...colonnesValeur];
  const numeriques = colonnes.map((_, i) => i !== 1 && i !== 2);
  numeriques[2] = false; // PU porte sa devise (« 2 500 FC »)
  const lignes = f.lignes.map((l, i): Cellule[] => [
    i + 1,
    l.nom,
    `${nombre(l.prix, l.devise)} ${LIBELLE_DEVISE[l.devise]}`,
    l.si,
    l.entree || null,
    l.st,
    l.vente || null,
    l.moisie || null,
    l.casse || null,
    l.sfCompte,
    l.ecart || null,
    ...devises.map((d) => (l.devise === d && l.valeurVente ? l.valeurVente : null)),
  ]);
  const somme = (cle: keyof LigneFermeture) => f.lignes.reduce((s, l) => s + Number(l[cle] ?? 0), 0);
  const total: Cellule[] = [
    null, "Total", null,
    somme("si"), somme("entree"), somme("st"), somme("vente"), somme("moisie"), somme("casse"), somme("sfCompte"), somme("ecart"),
    ...devises.map((d) => arrondi(f.lignes.filter((l) => l.devise === d).reduce((s, l) => s + l.valeurVente, 0), d)),
  ];

  const ligneArgent = (libelle: string, cle: keyof ArgentFermeture["USD"], fort = false) => ({ libelle, valeurs: devises.map((d) => f.argent[d][cle] ?? 0), fort });
  const argent = [
    ligneArgent("Ventes enregistrées", "ventes"),
    ...(devises.some((d) => f.argent[d].chambres) ? [ligneArgent("Dont mis sur la note d'une chambre", "chambres")] : []),
    ...(devises.some((d) => f.argent[d].credits) ? [ligneArgent("Dont crédits accordés (à payer par les clients)", "credits")] : []),
    ...(devises.some((d) => f.argent[d].recouvrements) ? [ligneArgent("Crédits payés aujourd'hui par les clients (compris dans l'argent)", "recouvrements")] : []),
    ligneArgent("Espèces encaissées", "especes"),
    ligneArgent("Mobile money", "mobileMoney"),
    ...(devises.some((d) => f.argent[d].manquants) ? [ligneArgent("Manquants au comptage (prix de vente)", "manquants")] : []),
    ligneArgent("Total dû", "du", true),
    ligneArgent("Espèces remises", "especesRemises"),
    ligneArgent("Montant remis", "remis", true),
    ligneArgent("Différence", "difference", true),
  ];

  const remarques: string[] = [];
  if (f.motifDifference) remarques.push(`Motif de la différence : ${f.motifDifference}`);
  if (f.statut === "ROUVERTE")
    remarques.push(`Journée rouverte${f.rouverteLe ? ` le ${dateLongue(f.rouverteLe)} à ${heureCourte(f.rouverteLe)}` : ""}${f.rouverteParNom ? ` par ${f.rouverteParNom}` : ""}${f.motifReouverture ? ` : ${f.motifReouverture}` : ""}. Cette fiche n'est plus la fiche définitive.`);
  if (f.lignes.some((l) => l.envoye || l.autresPertes || l.ajustement))
    remarques.push("ST = SI + Entrée. SF tient aussi compte des envois vers d'autres comptoirs, des autres pertes et des ajustements.");

  return {
    titre: `Fiche de stock journalière — ${point}`,
    entete: [
      ["Hôtel", hotel],
      ["Point de vente", point],
      ["Journée du", dateLongue(jourDeLaFiche(f))],
      ["Ouverte", f.debut ? `${dateLongue(f.debut)} à ${heureCourte(f.debut)}` : "—"],
      ["Fermée", `${dateLongue(f.fin)} à ${heureCourte(f.fin)}`],
      ["Fermée par", f.fermeeParNom],
    ],
    colonnes,
    numeriques,
    lignes,
    total,
    devises,
    argent,
    remarques,
    signatures: ["Vendeur", "Comptable", "Caisse"],
  };
}

/** Une ligne par fermeture, pour l'export d'une période (le comptable suit les différences d'un mois). */
export function tableauDesFermetures(
  fermetures: readonly FermeturePourFiche[],
  nomPoint: (id: string) => string,
): { colonnes: string[]; lignes: Cellule[][] } {
  const colonnes = [
    "Journée du", "Point de vente", "Fermée le", "Fermée par", "Statut",
    "Dû (FC)", "Remis (FC)", "Différence (FC)", "Dû ($)", "Remis ($)", "Différence ($)", "Reçus", "Motif",
  ];
  const lignes = fermetures.map((f): Cellule[] => [
    new Date(jourDeLaFiche(f)).toLocaleDateString("fr-FR", { timeZone: "Africa/Lubumbashi" }),
    nomPoint(f.pointDeVenteId),
    `${new Date(f.fin).toLocaleDateString("fr-FR", { timeZone: "Africa/Lubumbashi" })} ${heureCourte(f.fin)}`,
    f.fermeeParNom,
    f.statut === "ROUVERTE" ? "Rouverte" : "Fermée",
    f.argent.CDF.du, f.argent.CDF.remis, f.argent.CDF.difference,
    f.argent.USD.du, f.argent.USD.remis, f.argent.USD.difference,
    f.argent.nombreRecus,
    f.motifDifference ?? "",
  ]);
  return { colonnes, lignes };
}

/** Nom de fichier sans caractères gênants : « fiche-VIP-2026-12-31.xlsx ». */
export function nomFichierFiche(point: string, f: Pick<FermeturePourFiche, "debut" | "fin">, extension = "xlsx"): string {
  const j = jourDeLaFiche(f);
  const jour = new Date(j.getTime() + 2 * 3_600_000).toISOString().slice(0, 10); // Lubumbashi = UTC+2, sans heure d'été
  const propre = point.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "comptoir";
  return `fiche-${propre}-${jour}.${extension}`;
}

function arrondi(n: number, d: Code): number {
  return d === "CDF" ? Math.round(n) : Math.round(n * 100) / 100;
}

function nombre(n: number, d: Code): string {
  return arrondi(n, d).toLocaleString("fr-FR", { maximumFractionDigits: 2 });
}

/** La fiche en onglet Excel (même forme que `FeuilleClasseur` de @hotel-chicago/receipts) : en-tête, tableau, total, argent, remarques. */
export function feuilleDeFiche(fiche: FicheFermeture, nom: string): { nom: string; lignes: Cellule[][]; lignesEnGras: number[]; largeurs: number[] } {
  const lignes: Cellule[][] = [];
  const gras: number[] = [];
  const ajouter = (l: Cellule[], fort = false) => {
    if (fort) gras.push(lignes.length);
    lignes.push(l);
  };
  ajouter([fiche.titre], true);
  for (const [k, v] of fiche.entete) ajouter([k, v]);
  ajouter([]);
  ajouter(fiche.colonnes, true);
  for (const l of fiche.lignes) ajouter(l);
  ajouter(fiche.total, true);
  ajouter([]);
  ajouter(["Argent", null, ...fiche.devises.map((d) => (d === "CDF" ? "Francs (FC)" : "Dollars ($)"))], true);
  for (const a of fiche.argent) ajouter([a.libelle, null, ...a.valeurs], a.fort);
  if (fiche.remarques.length) ajouter([]);
  for (const r of fiche.remarques) ajouter([r]);
  ajouter([]);
  ajouter(fiche.signatures.map((s) => `Signature ${s.toLowerCase()} :`));
  const largeurs = fiche.colonnes.map((_, i) => (i === 1 ? 30 : i === 0 ? 16 : 11));
  return { nom, lignes, lignesEnGras: gras, largeurs };
}

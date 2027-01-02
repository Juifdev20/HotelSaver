import { CompteCafeteria, Creance, Devise, Facture, ModePaiement, PaiementCreance, ProfilConnecte, Reservation, VenteCafeteria } from "@hotel-chicago/types";
import { formatMontant } from "./format-montant";
import { LigneRecu } from "./types";

const LIBELLE_MODE_PAIEMENT: Record<ModePaiement, string> = {
  [ModePaiement.CASH]: "Espèces",
  [ModePaiement.MOBILE_MONEY]: "Mobile Money",
  [ModePaiement.FACTURE_CHAMBRE]: "Facturé sur la chambre",
  [ModePaiement.CREDIT]: "Crédit (à payer plus tard)",
};

function formaterDate(iso: string): string {
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(iso));
}

function formaterHeure(iso: string): string {
  return new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

function nombreDeNuits(dateArrivee: string, dateDepart: string): number {
  const millisecondesParJour = 1000 * 60 * 60 * 24;
  return Math.max(1, Math.round((new Date(dateDepart).getTime() - new Date(dateArrivee).getTime()) / millisecondesParJour));
}

/** Identité de l'hôtel imprimée en tête de chaque reçu (section 11.2/11.3). */
export interface EnteteHotel {
  nom: string;
  adresse?: string | null;
  telephone?: string | null;
}

/** L'en-tête du reçu d'après le profil connecté (`GET /auth/me`) : toujours l'hôtel de
 * l'utilisateur, jamais un nom codé en dur. */
export function enteteHotel(profil: Pick<ProfilConnecte, "hotelNom" | "hotelAdresse" | "hotelTelephone">): EnteteHotel {
  return { nom: profil.hotelNom, adresse: profil.hotelAdresse, telephone: profil.hotelTelephone };
}

/**
 * Ticket de test d'imprimante (bureau et mobile) : le nom de l'hôtel, la preuve que la connexion marche, puis le remerciement HotelSaver.
 * Texte en ASCII/CP850 comme les reçus (pas de « — », pas de « ’ » courbe).
 */
export function construireTicketDeTest(hotel: EnteteHotel, maintenant: Date = new Date()): LigneRecu[] {
  const nom = hotel.nom.trim() || "HOTEL";
  const iso = maintenant.toISOString();
  return [
    { type: "titre", texte: nom },
    { type: "soustitre", texte: "Ticket de test" },
    { type: "separateur" },
    { type: "champ", label: "Imprimante", valeur: "Connexion OK" },
    { type: "champ", label: "Date", valeur: `${formaterDate(iso)} ${formaterHeure(iso)}` },
    { type: "separateur" },
    { type: "soustitre", texte: "MERCI D'AVOIR CHOISI" },
    { type: "titre", texte: "L'APPLICATION HOTELSAVER" },
    { type: "separateur" },
    { type: "soustitre", texte: SIGNATURE_TICKET },
  ];
}

/** En-tête commun aux deux types de reçu (section 11.2/11.3). Le tiret est un « - » ASCII :
 * le « — » n'existe pas dans la table CP850 de l'imprimante et s'imprimait « ? ». */
function enTete(hotel: EnteteHotel, sousTitre?: string): LigneRecu[] {
  const nom = hotel.nom.trim() || "HOTEL";
  const lignes: LigneRecu[] = [{ type: "titre", texte: sousTitre ? `${nom} - ${sousTitre}` : nom }];
  if (hotel.adresse?.trim()) lignes.push({ type: "soustitre", texte: hotel.adresse.trim() });
  if (hotel.telephone?.trim()) lignes.push({ type: "soustitre", texte: `Tél. ${hotel.telephone.trim()}` });
  lignes.push({ type: "separateur" });
  return lignes;
}

/** Signature imprimée tout en bas de chaque ticket (reçus et ticket de test). */
export const SIGNATURE_TICKET = "Généré par l'application HotelSaver";

function piedDePage(): LigneRecu[] {
  return [{ type: "soustitre", texte: "Merci de votre visite !" }, { type: "soustitre", texte: SIGNATURE_TICKET }];
}

/** Lignes de règlement/monnaie communes aux deux reçus (section 11.2/11.3). */
function lignesReglement(donnees: {
  modePaiement: ModePaiement;
  deviseRegleeParClient: Devise | null;
  montantRegleParClient: string | null;
  deviseMonnaieRendue: Devise | null;
  montantMonnaieRendue: string | null;
}): LigneRecu[] {
  const lignes: LigneRecu[] = [
    { type: "separateur" },
    { type: "champ", label: "Mode de paiement", valeur: LIBELLE_MODE_PAIEMENT[donnees.modePaiement] },
  ];
  // Lot 5.1 : un reçu à crédit n'est pas payé — le client doit le savoir en le lisant.
  if (donnees.modePaiement === ModePaiement.CREDIT) lignes.push({ type: "soustitre", texte: "*** NON PAYÉ - À RÉGLER PLUS TARD ***" });
  if (donnees.deviseRegleeParClient && donnees.montantRegleParClient) {
    lignes.push({
      type: "montant",
      libelle: `Réglé en ${donnees.deviseRegleeParClient}`,
      valeur: formatMontant(donnees.montantRegleParClient, donnees.deviseRegleeParClient),
    });
  }
  if (donnees.deviseMonnaieRendue && donnees.montantMonnaieRendue) {
    lignes.push({
      type: "montant",
      libelle: "Monnaie rendue",
      valeur: formatMontant(donnees.montantMonnaieRendue, donnees.deviseMonnaieRendue),
    });
  }
  return lignes;
}

/** Ne jamais imprimer un total nul (section 11) — un ticket dans une seule
 * devise n'affiche qu'une ligne de total. */
function lignesTotaux(montantTotalUSD: string, montantTotalCDF: string, prefixe: string): LigneRecu[] {
  const lignes: LigneRecu[] = [{ type: "separateur" }];
  if (Number(montantTotalUSD) > 0) {
    lignes.push({ type: "montant", libelle: `${prefixe} EN USD`, valeur: formatMontant(montantTotalUSD, Devise.USD) });
  }
  if (Number(montantTotalCDF) > 0) {
    lignes.push({ type: "montant", libelle: `${prefixe} EN CDF`, valeur: formatMontant(montantTotalCDF, Devise.CDF) });
  }
  return lignes;
}

/** Reçu fait hors ligne : son numéro (TEMP-…) est provisoire, le vrai est attribué à l'enregistrement par le serveur. */
function estProvisoire(numeroRecu: string): boolean {
  return numeroRecu.startsWith("TEMP-");
}

/** Mention imprimée tout en haut ET en bas d'un reçu provisoire : le client doit comprendre que ce n'est pas le reçu définitif. */
function bandeauProvisoire(numeroRecu: string): LigneRecu[] {
  return estProvisoire(numeroRecu) ? [{ type: "soustitre", texte: "*** REÇU PROVISOIRE ***" }] : [];
}

/** Réimpression d'un reçu déjà remis : jamais présentable comme un original. */
function bandeauDuplicata(options: OptionsRecu): LigneRecu[] {
  if (!options.duplicata) return [];
  const maintenant = new Date().toISOString();
  return [
    { type: "soustitre", texte: "*** DUPLICATA ***" },
    { type: "champ", label: "Réimprimé le", valeur: `${formaterDate(maintenant)} ${formaterHeure(maintenant)}` },
  ];
}

export interface OptionsRecu {
  /** Vrai pour une réimpression : ajoute « DUPLICATA » et la date de réimpression (la date du reçu reste celle de l'original). */
  duplicata?: boolean;
}

function noteProvisoire(numeroRecu: string): LigneRecu[] {
  return estProvisoire(numeroRecu)
    ? [{ type: "separateur" }, { type: "soustitre", texte: "Reçu établi hors connexion." }, { type: "soustitre", texte: "Conservez-le : le reçu définitif" }, { type: "soustitre", texte: `se retrouve avec le n° ${numeroRecu}.` }]
    : [];
}

/**
 * Reçu de facturation d'un séjour (section 11.2). `nomReceptionniste` vient
 * de l'utilisateur authentifié au moment de l'impression — `Facture` n'a
 * aucun champ d'identité du personnel (voir DECISIONS.md). `ventesCafeteriaLiees`
 * : consommations réglées sur la chambre (`VenteCafeteria.reservationLieeId`),
 * à récupérer séparément via `ClientApi.listerVentesCafeteria(reservationId)`.
 */
export function construireRecuFacture(
  facture: Facture,
  reservation: Reservation,
  nomReceptionniste: string,
  ventesCafeteriaLiees: VenteCafeteria[],
  hotel: EnteteHotel,
  options: OptionsRecu = {}
): LigneRecu[] {
  // Date du reçu = celle de la facture (un reçu réimprimé garde sa date d'origine), jamais l'instant de l'impression.
  const dateFacture = Number.isNaN(new Date(facture.createdAt).getTime()) ? new Date().toISOString() : new Date(facture.createdAt).toISOString();
  const maintenant = dateFacture;
  const lignes: LigneRecu[] = [
    ...enTete(hotel),
    ...bandeauDuplicata(options),
    ...bandeauProvisoire(facture.numeroRecu),
    { type: "champ", label: "Reçu n°", valeur: facture.numeroRecu },
    { type: "champ", label: "Date", valeur: `${formaterDate(maintenant)} ${formaterHeure(maintenant)}` },
    { type: "champ", label: "Reçu par", valeur: nomReceptionniste },
    { type: "separateur" },
    { type: "champ", label: "Client", valeur: reservation.client.nom },
    { type: "champ", label: "Chambre", valeur: `${reservation.chambre.numero} (${reservation.chambre.type})` },
    { type: "champ", label: "Arrivée", valeur: formaterDate(reservation.dateArrivee) },
    { type: "champ", label: "Départ", valeur: formaterDate(reservation.dateDepart) },
    { type: "champ", label: "Nombre de nuits", valeur: String(nombreDeNuits(reservation.dateArrivee, reservation.dateDepart)) },
    { type: "separateur" },
    {
      type: "montant",
      libelle: "Prix/nuit",
      valeur: formatMontant(reservation.chambre.prixParNuit, reservation.chambre.devise),
    },
  ];

  // Le séjour, ce qui a déjà été payé (acompte, en ligne ou à la réception) et ce qui restait : le client comprend son reçu. Avant, seul
  // « Acompte versé » apparaissait — et rien du tout quand tout était payé d'avance (22/10/2026).
  const devise = reservation.chambre.devise;
  const nuits = nombreDeNuits(reservation.dateArrivee, reservation.dateDepart);
  const montantSejour = Number(facture.montantChambre ?? Number(reservation.chambre.prixParNuit) * nuits) || 0;
  lignes.push({ type: "montant", libelle: `Séjour (${nuits} nuit${nuits > 1 ? "s" : ""})`, valeur: formatMontant(montantSejour, devise) });
  const acompte = Number(reservation.acompte);
  if (acompte > 0) {
    lignes.push({ type: "montant", libelle: "Acompte déjà payé", valeur: `-${formatMontant(acompte, devise)}` });
    lignes.push({ type: "montant", libelle: "Reste chambre", valeur: formatMontant(Math.max(0, montantSejour - acompte), devise) });
  }

  if (ventesCafeteriaLiees.length > 0) {
    lignes.push({ type: "separateur" }, { type: "soustitre", texte: "Consommations cafétaria liées" });
    for (const vente of ventesCafeteriaLiees) {
      if (Number(vente.montantTotalUSD) > 0) {
        lignes.push({ type: "montant", libelle: `Reçu ${vente.numeroRecu}`, valeur: formatMontant(vente.montantTotalUSD, Devise.USD) });
      }
      if (Number(vente.montantTotalCDF) > 0) {
        lignes.push({ type: "montant", libelle: `Reçu ${vente.numeroRecu}`, valeur: formatMontant(vente.montantTotalCDF, Devise.CDF) });
      }
    }
  }

  lignes.push(...lignesTotaux(facture.montantTotalUSD, facture.montantTotalCDF, "TOTAL À PAYER"));
  const rienAPayer = !(Number(facture.montantTotalUSD) > 0) && !(Number(facture.montantTotalCDF) > 0);
  if (rienAPayer) {
    // Séjour payé d'avance (13/11/2026) : « TOTAL À PAYER 0.00 $ » faisait croire à un séjour gratuit. Le séjour et l'acompte sont déjà détaillés plus
    // haut ; on dit ce qu'il reste (rien) et que le séjour est soldé. Aucune ligne « Mode de paiement » : rien n'a été encaissé aujourd'hui.
    lignes.push(
      { type: "montant", libelle: "RESTE À PAYER", valeur: formatMontant(0, devise) },
      { type: "soustitre", texte: "SOLDÉ - séjour entièrement payé d'avance." }
    );
  } else {
    lignes.push(...lignesReglement(facture));
  }
  lignes.push(...noteProvisoire(facture.numeroRecu));
  lignes.push(...piedDePage());
  return lignes;
}

/**
 * Reçu de vente cafétaria (section 11.3). `compte` doit être le
 * CompteCafeteria complet (sous-comptes + lignes + produit inclus, voir
 * `ClientApi.obtenirCompteCafeteria`) — les lignes imprimées sont TOUTES
 * celles du compte, correct uniquement pour un encaissement en mode
 * GROUPE (seul mode construit côté Caisse mobile à ce jour ; voir le plan).
 */
export function construireRecuVente(
  vente: VenteCafeteria,
  compte: CompteCafeteria,
  nomServeur: string,
  hotel: EnteteHotel,
  options: OptionsRecu = {}
): LigneRecu[] {
  const lignes: LigneRecu[] = [
    ...enTete(hotel, "Cafétaria"),
    ...bandeauDuplicata(options),
    ...bandeauProvisoire(vente.numeroRecu),
    { type: "champ", label: "Reçu n°", valeur: vente.numeroRecu },
    { type: "champ", label: "Date", valeur: `${formaterDate(vente.createdAt)} ${formaterHeure(vente.createdAt)}` },
    { type: "champ", label: "Servi par", valeur: nomServeur },
    { type: "champ", label: "Table/Compte", valeur: compte.tableOuNom },
    { type: "separateur" },
  ];

  for (const sousCompte of compte.sousComptes) {
    for (const ligne of sousCompte.lignes) {
      const montantLigne = Number(ligne.prixUnitaire) * Number(ligne.quantite);
      lignes.push({
        type: "montant",
        libelle: `${ligne.quantite}x ${ligne.produit.nom}`,
        valeur: formatMontant(montantLigne, ligne.devise),
      });
    }
  }

  lignes.push(...lignesTotaux(vente.montantTotalUSD, vente.montantTotalCDF, "TOTAL"));
  lignes.push(...lignesReglement(vente));
  lignes.push(...noteProvisoire(vente.numeroRecu));
  lignes.push(...piedDePage());
  return lignes;
}

/**
 * Lot 5.2 : reçu remis au client qui paie son crédit — ce qu'il a payé, pour quel reçu d'origine, et ce qu'il doit encore sur ce crédit.
 * N° de reçu = celui du crédit (le paiement n'a pas de numéro à lui) ; la date est celle du paiement.
 */
export function construireRecuPaiementCredit(paiement: PaiementCreance, creance: Pick<Creance, "numeroRecu" | "libelle" | "clientTelephone">, hotel: EnteteHotel, options: OptionsRecu = {}): LigneRecu[] {
  const lignes: LigneRecu[] = [
    ...enTete(hotel, "Paiement de crédit"),
    ...bandeauDuplicata(options),
    { type: "champ", label: "Date", valeur: `${formaterDate(paiement.le)} ${formaterHeure(paiement.le)}` },
    { type: "champ", label: "Client", valeur: `${paiement.clientNom} (${creance.clientTelephone})` },
    { type: "champ", label: "Crédit du reçu", valeur: creance.numeroRecu ?? creance.libelle },
    { type: "champ", label: "Reçu par", valeur: paiement.recuParNom },
  ];
  lignes.push(...lignesTotaux(paiement.montantUSD, paiement.montantCDF, "PAYÉ"));
  lignes.push({ type: "champ", label: "Mode de paiement", valeur: LIBELLE_MODE_PAIEMENT[paiement.modePaiement as ModePaiement] ?? paiement.modePaiement });
  if (paiement.referencePaiement) lignes.push({ type: "champ", label: "N° de transaction", valeur: paiement.referencePaiement });
  const resteUSD = Number(paiement.resteUSD), resteCDF = Number(paiement.resteCDF);
  lignes.push({ type: "separateur" });
  if (resteUSD > 0 || resteCDF > 0) {
    if (resteUSD > 0) lignes.push({ type: "montant", libelle: "RESTE À PAYER EN USD", valeur: formatMontant(resteUSD, Devise.USD) });
    if (resteCDF > 0) lignes.push({ type: "montant", libelle: "RESTE À PAYER EN CDF", valeur: formatMontant(resteCDF, Devise.CDF) });
  } else lignes.push({ type: "soustitre", texte: "*** CRÉDIT SOLDÉ - MERCI ***" });
  lignes.push(...piedDePage());
  return lignes;
}


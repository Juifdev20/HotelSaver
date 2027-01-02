import type { LienNotification, TypeNotification } from "@hotel-chicago/types";

/** Contenu d'une notification, prêt à être émis (voir NotificationsService.emettre). */
export interface MessageNotification {
  type: TypeNotification;
  titre: string;
  corps: string;
  lien: LienNotification;
}

const FUSEAU = "Africa/Lubumbashi";

function dateCourte(date: Date): string {
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: FUSEAU }).format(date);
}

function heureCourte(date: Date): string {
  return new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: FUSEAU }).format(date);
}

/** « 3 » → « 3 », « 2.50 » → « 2,5 » : pas de décimales inutiles dans un message. */
function nombre(valeur: number | string): string {
  return String(Math.round(Number(valeur) * 100) / 100).replace(".", ",");
}

function pluriel(n: number, singulier: string, plurielForme: string): string {
  return `${n} ${n > 1 ? plurielForme : singulier}`;
}

function montant(valeur: number, devise: "USD" | "CDF"): string {
  if (devise === "CDF") return `${Math.round(valeur).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ")} FC`;
  return `${valeur.toFixed(2)} $`;
}

/** Tous les textes des notifications au même endroit : relire/ajuster un message ne
 * demande de toucher à aucun service métier. */
export const messages = {
  demandeReservation(p: { client: string; chambre: string; arrivee: Date; depart: Date; reservationId: string }): MessageNotification {
    return {
      type: "DEMANDE_RESERVATION",
      titre: "Nouvelle demande de réservation",
      corps: `${p.client} · Ch. ${p.chambre} · ${dateCourte(p.arrivee)} → ${dateCourte(p.depart)}`,
      lien: { ecran: "reservations", id: p.reservationId },
    };
  },

  stockBas(p: { produit: string; stock: number | string; produitId: string }): MessageNotification {
    return {
      type: "STOCK_BAS",
      titre: "Stock bas",
      corps: `${p.produit} : plus que ${nombre(p.stock)} en stock`,
      lien: { ecran: "stock", id: p.produitId, nom: p.produit },
    };
  },

  stockEpuise(p: { produit: string; produitId: string }): MessageNotification {
    return {
      type: "STOCK_EPUISE",
      titre: "Rupture de stock",
      corps: `${p.produit} est épuisé`,
      lien: { ecran: "stock", id: p.produitId, nom: p.produit },
    };
  },

  acompteModifie(p: { client: string; chambre: string; ancien: string; nouveau: string; par: string; reservationId: string }): MessageNotification {
    return {
      type: "ACOMPTE_MODIFIE",
      titre: "Acompte modifié",
      corps: `${p.par} a changé l'acompte de ${p.client} (ch. ${p.chambre}) : ${p.ancien} → ${p.nouveau}.`,
      lien: { ecran: "reservations", id: p.reservationId },
    };
  },

  chambreAPreparer(p: { chambre: string; chambreId: string }): MessageNotification {
    return {
      type: "CHAMBRE_A_PREPARER",
      titre: "Chambre à préparer",
      corps: `La chambre ${p.chambre} vient d'être libérée.`,
      lien: { ecran: "chambres", id: p.chambreId },
    };
  },

  preEnregistrement(p: { client: string; chambre: string; arrivee: Date; heure: string; reservationId: string }): MessageNotification {
    return {
      type: "PRE_ENREGISTREMENT",
      titre: "Client pré-enregistré",
      corps: `${p.client} · Ch. ${p.chambre} · arrivée le ${dateCourte(p.arrivee)} vers ${p.heure}`,
      lien: { ecran: "reservations", id: p.reservationId },
    };
  },

  reservationAnnulee(p: { client: string; chambre: string; motif: string; reservationId: string; par?: string }): MessageNotification {
    return {
      type: "RESERVATION_ANNULEE",
      titre: "Réservation annulée",
      corps: `${p.client} · Ch. ${p.chambre} — motif : ${p.motif}${p.par ? ` (par ${p.par})` : ""}`,
      lien: { ecran: "reservations", id: p.reservationId },
    };
  },

  recuAnnule(p: { numeroRecu: string; motif: string; par?: string }): MessageNotification {
    return {
      type: "RECU_ANNULE",
      titre: "Reçu annulé",
      corps: `${p.numeroRecu} annulé${p.par ? ` par ${p.par}` : ""} — motif : ${p.motif}`,
      lien: { ecran: "facturation" },
    };
  },

  arriveesDuJour(p: { arrivees: number; departs: number }): MessageNotification {
    const parties = [
      p.arrivees > 0 ? pluriel(p.arrivees, "arrivée", "arrivées") : null,
      p.departs > 0 ? pluriel(p.departs, "départ", "départs") : null,
    ].filter(Boolean);
    return {
      type: "ARRIVEES_DU_JOUR",
      titre: "Aujourd'hui à l'hôtel",
      corps: `${parties.join(" et ")} aujourd'hui`,
      lien: { ecran: "reservations" },
    };
  },

  departDepasse(p: { client: string; chambre: string; dateDepart: Date; reservationId: string }): MessageNotification {
    return {
      type: "DEPART_DEPASSE",
      titre: "Départ dépassé",
      corps: `${p.client} (Ch. ${p.chambre}) devait partir à ${heureCourte(p.dateDepart)}`,
      lien: { ecran: "reservations", id: p.reservationId },
    };
  },

  recapQuotidien(p: { usd: number; cdf: number }): MessageNotification {
    return {
      type: "RECAP_QUOTIDIEN",
      titre: "Récap du jour",
      corps: `Recette : ${montant(p.usd, "USD")} · ${montant(p.cdf, "CDF")}`,
      lien: { ecran: "tableau-de-bord" },
    };
  },

  licenceBientotExpiree(p: { jours: number }): MessageNotification {
    return {
      type: "LICENCE_BIENTOT_EXPIREE",
      titre: "Abonnement bientôt expiré",
      corps: `Votre abonnement HotelSaver expire dans ${pluriel(p.jours, "jour", "jours")}.`,
      lien: { ecran: "tableau-de-bord" },
    };
  },

  /** Essai jamais payé : les données de l'hôtel seront supprimées (protection contre les essais abusifs, 18/10/2026). */
  suppressionEssaiProche(p: { jours: number; date: string }): MessageNotification {
    return {
      type: "SUPPRESSION_ESSAI_PROCHE",
      titre: "Vos données vont être supprimées",
      corps: `Votre essai est terminé : sans paiement, les données de votre hôtel seront supprimées dans ${pluriel(p.jours, "jour", "jours")} (le ${p.date}). Payez votre abonnement pour les garder.`,
      lien: { ecran: "tableau-de-bord" },
    };
  },

  /** Compte cafétaria annulé par un employé (créé par erreur, rien d'encaissé) : le patron le voit passer (19/10/2026). */
  compteCafeteriaAnnule(p: { tableOuNom: string; par?: string; motif?: string | null; articles: number }): MessageNotification {
    return {
      type: "COMPTE_CAFETERIA_ANNULE",
      titre: "Compte cafétaria annulé",
      corps: `« ${p.tableOuNom} » a été annulé${p.par ? ` par ${p.par}` : ""}${p.articles > 0 ? ` (${pluriel(p.articles, "article remis", "articles remis")} en stock)` : ""}${p.motif ? ` : ${p.motif}` : "."}`,
      lien: { ecran: "tableau-de-bord" },
    };
  },

  /** Hôtel avec licence : les frais de maintenance arrivent à échéance (même type que le rappel d'abonnement). */
  maintenanceBientotDue(p: { jours: number }): MessageNotification {
    return {
      type: "LICENCE_BIENTOT_EXPIREE",
      titre: "Frais de maintenance à payer",
      corps: `Il vous reste ${pluriel(p.jours, "jour", "jours")} pour payer vos frais de maintenance HotelSaver.`,
      lien: { ecran: "tableau-de-bord" },
    };
  },
  maintenanceRenouvelee(p: { jusquau: string }): MessageNotification {
    return {
      type: "ABONNEMENT_RENOUVELE",
      titre: "Maintenance payée",
      corps: `Merci ! Vos frais de maintenance sont payés jusqu'au ${p.jusquau}.`,
      lien: { ecran: "tableau-de-bord" },
    };
  },
  maintenanceImpayee(): MessageNotification {
    return {
      type: "LICENCE_SUSPENDUE",
      titre: "Maintenance impayée",
      corps: "Vos frais de maintenance n'ont pas été payés : payez-les pour rouvrir l'accès à l'application.",
      lien: { ecran: "tableau-de-bord" },
    };
  },
  licenceSuspendue(): MessageNotification {
    return {
      type: "LICENCE_SUSPENDUE",
      titre: "Abonnement suspendu",
      corps: "Votre abonnement a expiré : renouvelez-le pour rouvrir l'accès à l'application.",
      lien: { ecran: "tableau-de-bord" },
    };
  },

  abonnementRenouvele(p: { jusquau: string; formule: string }): MessageNotification {
    return {
      type: "ABONNEMENT_RENOUVELE",
      titre: "Abonnement renouvelé",
      corps: `Merci ! Votre formule ${p.formule} est active jusqu'au ${p.jusquau}.`,
      lien: { ecran: "tableau-de-bord" },
    };
  },

  acomptePayeEnLigne(p: { client: string; chambre: string; montant: string; reservationId: string; confirmee: boolean }): MessageNotification {
    return {
      type: "ACOMPTE_PAYE_EN_LIGNE",
      titre: "Acompte payé en ligne",
      corps: `${p.client} a payé ${p.montant} pour la chambre ${p.chambre}${p.confirmee ? " : la réservation est confirmée." : "."}`,
      lien: { ecran: "reservations", id: p.reservationId },
    };
  },

  /** Une réservation (ou confirmation) faite hors ligne arrive au serveur alors que la chambre a été prise entre-temps (souvent par un acompte payé en ligne). */
  reservationHorsLigneRefusee(p: { chambre: string; client?: string; reservationId?: string }): MessageNotification {
    return {
      type: "RESERVATION_HORS_LIGNE_REFUSEE",
      titre: "Réservation faite hors ligne refusée",
      corps: `${p.client ? `La réservation de ${p.client}` : "Une réservation"} faite sans connexion n'a pas pu être enregistrée : la chambre ${p.chambre} a été réservée par un autre client entre-temps. Proposez-lui une autre chambre ou d'autres dates.`,
      lien: p.reservationId ? { ecran: "reservations", id: p.reservationId } : { ecran: "reservations" },
    };
  },

  remboursementAFaire(p: { client: string; montant: string; motif: string; reservationId: string }): MessageNotification {
    return {
      type: "REMBOURSEMENT_A_FAIRE",
      titre: "Acompte à rembourser ?",
      corps: `${p.client} avait payé ${p.montant} en ligne (${p.motif}). Décidez : rembourser ou conserver (Réservations → Remboursements).`,
      lien: { ecran: "reservations", id: p.reservationId },
    };
  },

  rapportAGenerer(p: { departement: string; mois: string }): MessageNotification {
    return {
      type: "RAPPORT_A_GENERER",
      titre: `Rapport ${p.departement} à générer`,
      corps: `Le rapport ${p.departement.toLowerCase()} de ${p.mois} est à remettre au patron.`,
      lien: { ecran: "rapports" },
    };
  },

  rapportDisponible(p: { departement: string; mois: string; numero: string }): MessageNotification {
    return {
      type: "RAPPORT_DISPONIBLE",
      titre: `Rapport ${p.departement} de ${p.mois} disponible`,
      corps: `${p.numero} — prêt à consulter et à signer.`,
      lien: { ecran: "rapports" },
    };
  },

  commandeWeb(p: { client: string; articles: number; totalUSD: number; totalCDF: number; compteId: string }): MessageNotification {
    const montants = [
      p.totalUSD > 0 ? montant(p.totalUSD, "USD") : null,
      p.totalCDF > 0 ? montant(p.totalCDF, "CDF") : null,
    ].filter(Boolean);
    return {
      type: "COMMANDE_WEB",
      titre: "Nouvelle commande depuis le site web",
      corps: `${p.client} · ${pluriel(p.articles, "article", "articles")} · ${montants.join(" + ")} — en attente au comptoir`,
      lien: { ecran: "comptes-ouverts", id: p.compteId },
    };
  },
  // ── Approvisionnement (lot 2.3) ──
  demandeStock(p: { point: string; articles: number; demandeId: string }): MessageNotification {
    return {
      type: "DEMANDE_STOCK",
      titre: `Demande de stock : ${p.point}`,
      corps: `${p.point} demande ${pluriel(p.articles, "article", "articles")}. À préparer et envoyer.`,
      lien: { ecran: "approvisionnement", id: p.demandeId },
    };
  },

  demandeStockRefusee(p: { point: string; motif: string; demandeId: string }): MessageNotification {
    return {
      type: "DEMANDE_STOCK_REFUSEE",
      titre: "Demande de stock refusée",
      corps: `Demande de ${p.point} refusée : ${p.motif}`,
      lien: { ecran: "approvisionnement", id: p.demandeId },
    };
  },

  envoiStock(p: { source: string; destination: string; articles: number; transfertId: string }): MessageNotification {
    return {
      type: "ENVOI_STOCK",
      titre: `Stock en route vers ${p.destination}`,
      corps: `${p.source} envoie ${pluriel(p.articles, "article", "articles")}. Comptez et confirmez la réception.`,
      lien: { ecran: "approvisionnement", id: p.transfertId },
    };
  },

  ecartReception(p: { source: string; destination: string; manques: string; motif: string; transfertId: string }): MessageNotification {
    return {
      type: "ECART_RECEPTION",
      titre: `Écart à la réception : ${p.destination}`,
      corps: `Envoi de ${p.source} : il manque ${p.manques}. Motif : ${p.motif}`,
      lien: { ecran: "approvisionnement", id: p.transfertId },
    };
  },

  livraisonAValider(p: { fournisseur: string; articles: number; livraisonId: string }): MessageNotification {
    return {
      type: "LIVRAISON_A_VALIDER",
      titre: "Livraison à valider",
      corps: `${p.fournisseur} · ${pluriel(p.articles, "article", "articles")} reçus. Vérifiez les prix d'achat.`,
      lien: { ecran: "approvisionnement", id: p.livraisonId },
    };
  },

  // ── Lot 3 : fermeture de journée ──
  fermetureJournee(p: { point: string; vendeur: string; du: string; remis: string; fermetureId: string }): MessageNotification {
    return {
      type: "FERMETURE_JOURNEE",
      titre: `Journée fermée : ${p.point}`,
      corps: `${p.vendeur} a fermé la journée. Dû ${p.du} · remis ${p.remis}.`,
      lien: { ecran: "fermeture", id: p.fermetureId },
    };
  },

  ecartFermeture(p: { point: string; vendeur: string; difference: string; manquants: string; motif: string; fermetureId: string }): MessageNotification {
    const morceaux = [p.difference ? `différence ${p.difference}` : "", p.manquants ? `manquants : ${p.manquants}` : ""].filter(Boolean).join(" ; ");
    return {
      type: "ECART_FERMETURE",
      titre: `Écart à la fermeture : ${p.point}`,
      corps: `${p.vendeur} : ${morceaux}.${p.motif ? ` Motif : ${p.motif}` : ""}`,
      lien: { ecran: "fermeture", id: p.fermetureId },
    };
  },

  fermetureRouverte(p: { point: string; par: string; motif: string; fermetureId: string }): MessageNotification {
    return {
      type: "FERMETURE_ROUVERTE",
      titre: `Journée rouverte : ${p.point}`,
      corps: `${p.par} a rouvert la journée. Motif : ${p.motif}. Comptez à nouveau et refermez.`,
      lien: { ecran: "fermeture", id: p.fermetureId },
    };
  },

  // Lot 4.1 : caisse centrale.
  versementARecevoir(p: { point: string; vendeur: string; montant: string; versementId: string }): MessageNotification {
    return {
      type: "VERSEMENT_A_RECEVOIR",
      titre: `Argent à recevoir : ${p.point}`,
      corps: `${p.vendeur} a fermé sa journée et doit remettre ${p.montant} à la caisse. Comptez puis confirmez la réception.`,
      lien: { ecran: "caisse-centrale", id: p.versementId },
    };
  },
  ecartVersement(p: { libelle: string; par: string; ecart: string; motif: string; versementId: string }): MessageNotification {
    return {
      type: "ECART_VERSEMENT",
      titre: `Écart à la caisse : ${p.libelle}`,
      corps: `${p.par} a compté ${p.ecart} par rapport à l'argent annoncé. Motif : ${p.motif}.`,
      lien: { ecran: "caisse-centrale", id: p.versementId },
    };
  },
  // ── Location d'espaces (lot 7.2) ──
  reservationEspace(p: { espace: string; client: string; periode: string; acompte: number; devise: "USD" | "CDF"; reservationId: string }): MessageNotification {
    return {
      type: "RESERVATION_ESPACE",
      titre: `Espace réservé : ${p.espace}`,
      corps: `${p.client}, ${p.periode}.${p.acompte > 0 ? ` Acompte à encaisser : ${montant(p.acompte, p.devise)}.` : ""}`,
      lien: { ecran: "espaces", id: p.reservationId },
    };
  },
  prixEspaceBaisse(p: { espace: string; client: string; calcule: number; convenu: number; devise: "USD" | "CDF"; motif: string; par: string; reservationId: string }): MessageNotification {
    return {
      type: "PRIX_ESPACE_BAISSE",
      titre: `Prix baissé : ${p.espace}`,
      corps: `${p.par} a convenu ${montant(p.convenu, p.devise)} au lieu de ${montant(p.calcule, p.devise)} pour ${p.client}. Motif : ${p.motif}`,
      lien: { ecran: "espaces", id: p.reservationId },
    };
  },
  // ── Cuisine (lot 6.1) ──
  commandeCuisine(p: { plat: string; quantite: number; table: string; comptoir: string | null }): MessageNotification {
    return {
      type: "COMMANDE_CUISINE",
      titre: `Nouvelle commande : ${p.plat} × ${p.quantite}`,
      corps: `${p.comptoir ? `${p.comptoir} · ` : ""}${p.table} — à préparer.`,
      lien: { ecran: "cuisine" },
    };
  },
  platPret(p: { plat: string; quantite: number; table: string; compteId: string }): MessageNotification {
    return {
      type: "PLAT_PRET",
      titre: `Plat prêt : ${p.plat} × ${p.quantite}`,
      corps: `${p.table} — à servir.`,
      lien: { ecran: "comptes-ouverts", id: p.compteId },
    };
  },
  creditsEnRetard(p: { nombre: number; jours: number; montant: string }): MessageNotification {
    return {
      type: "CREDITS_EN_RETARD",
      titre: `${p.nombre} crédit${p.nombre > 1 ? "s" : ""} à relancer`,
      corps: `${p.nombre > 1 ? `${p.nombre} clients n'ont` : "Un client n'a"} pas payé depuis plus de ${p.jours} jours (${p.montant}). Ouvrez « Crédits » pour les relancer.`,
      lien: { ecran: "credits" },
    };
  },
  ecartClotureCaisse(p: { jour: string; par: string; ecart: string; motif: string; clotureId: string }): MessageNotification {
    return {
      type: "ECART_CLOTURE_CAISSE",
      titre: `Écart à la clôture de la caisse du ${p.jour}`,
      corps: `${p.par} a compté ${p.ecart} par rapport au livre de caisse. Motif : ${p.motif}.`,
      lien: { ecran: "caisse-centrale", id: p.clotureId },
    };
  },
  depenseAValider(p: { par: string; motif: string; montant: string; patron: boolean; depenseId: string }): MessageNotification {
    return {
      type: "DEPENSE_A_VALIDER",
      titre: `Dépense à valider : ${p.montant}`,
      corps: `${p.par} demande « ${p.motif} ».${p.patron ? " Ce montant dépasse le seuil : votre accord est nécessaire." : ""}`,
      lien: { ecran: "validations", id: p.depenseId },
    };
  },
  depenseAPayer(p: { motif: string; montant: string; validePar: string; depenseId: string }): MessageNotification {
    return {
      type: "DEPENSE_A_PAYER",
      titre: `Dépense à payer : ${p.montant}`,
      corps: `${p.validePar} a validé « ${p.motif} ». Payez puis joignez la pièce justificative.`,
      lien: { ecran: "caisse-centrale", id: p.depenseId },
    };
  },
  depenseRefusee(p: { motif: string; montant: string; par: string; raison: string; depenseId: string }): MessageNotification {
    return {
      type: "DEPENSE_REFUSEE",
      titre: `Dépense refusée : ${p.montant}`,
      corps: `${p.par} a refusé « ${p.motif} ». Raison : ${p.raison}.`,
      lien: { ecran: "depenses", id: p.depenseId },
    };
  },
  perteAValider(p: { par: string; produit: string; quantite: string; valeur: string; patron: boolean; perteId: string }): MessageNotification {
    return {
      type: "PERTE_A_VALIDER",
      titre: `Perte à valider : ${p.quantite} × ${p.produit}`,
      corps: `${p.par} déclare une perte de ${p.valeur}.${p.patron ? " Ce montant dépasse le seuil : votre accord est nécessaire." : ""} Le stock ne bouge qu'après validation.`,
      lien: { ecran: "validations", id: p.perteId },
    };
  },
  perteRefusee(p: { produit: string; quantite: string; par: string; raison: string; perteId: string }): MessageNotification {
    return {
      type: "PERTE_REFUSEE",
      titre: `Perte refusée : ${p.quantite} × ${p.produit}`,
      corps: `${p.par} a refusé la perte déclarée. Raison : ${p.raison}. Le stock n'a pas bougé.`,
      lien: { ecran: "pertes", id: p.perteId },
    };
  },
};

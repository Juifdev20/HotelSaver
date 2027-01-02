import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@hotel-chicago/database";
import { FONCTIONS, FORMULES } from "@hotel-chicago/regles";
import { invaliderCatalogue } from "../../src/common/abonnement/catalogue";

/** Tout ce qu'un hôtel de test possède : de quoi vérifier qu'un autre hôtel n'y touche jamais. */
export interface JeuHotel {
  prefixe: string;
  hotelId: string;
  /** supabaseAuthId de chaque rôle (le jeton de test est signé avec cette valeur). */
  auth: { patron: string; recep: string; caf: string };
  userIds: { patron: string; recep: string; caf: string };
  chambreId: string;
  chambreNumero: string;
  clientId: string;
  reservationId: string;
  reservationTermineeId: string;
  factureId: string;
  produitId: string;
  platId: string;
  mouvementId: string;
  compteId: string;
  compteReference: string;
  sousCompteId: string;
  ligneId: string;
  compteFermeId: string;
  venteId: string;
  depenseId: string;
  menuItemId: string;
  inventaireId: string;
  notificationId: string;
  rapportId: string;
  /** Lot 2 (31/12/2026). */
  fournisseurId: string;
  pointDeVenteId: string;
  /** Lot 2.3 : un second point de vente (magasin), un envoi en route, une demande en attente, une livraison à valider. */
  magasinId: string;
  transfertId: string;
  demandeId: string;
  livraisonId: string;
  fermetureId: string;
  versementId: string;
  clotureId: string;
  perteId: string;
  /** Lot 5.1 : un client à crédit et sa créance ouverte. */
  clientCreditId: string;
  creanceId: string;
  /** Lot 5.2 : un paiement reçu sur cette créance. */
  paiementCreanceId: string;
  espaceId: string;
  activiteId: string;
  optionEspaceId: string;
  reservationEspaceId: string;
  jetonSuivi: string;
}

const PALETTE = { claire: { primary: "#123456" }, sombre: { primary: "#654321" } };
const TABLES = [
  "NotificationLue", "AppareilPush", "Notification", "InventairePhysiqueItem", "InventairePhysique", "MenuDuJourItem", "MenuDuJour",
  "RapportMensuel", "GuideUtilisation", "PaiementCreance", "Creance", "ClientCredit", "DeclarationPerte", "ClotureCaisse", "VersementCaisse", "FermetureJournee", "Depense", "VenteCafeteria", "LigneCommande", "SousCompte", "CompteCafeteria", "MouvementStock", "Facture",
  "Reservation", "Client", "Chambre", "TransfertStock", "DemandeStock", "LivraisonStock", "HistoriquePrix", "StockEmplacement", "Produit", "Fournisseur", "TauxChange", "Remboursement", "PaiementReservation", "PaiementAbonnement", "PaiementLicence", "HotelSite", "HotelBranding", "Utilisateur", "PointDeVente", "SuperAdmin", "Hotel",
];

export async function viderBase(prisma: PrismaClient): Promise<void> {
  for (const t of TABLES) await prisma.$executeRawUnsafe(`DELETE FROM "${t}"`);
  await reinitialiserCatalogue(prisma);
}

/** Remet les formules et réglages d'abonnement à leurs valeurs de DÉPART (celles de la migration) : un test qui les modifie ne gêne pas les autres. */
export async function reinitialiserCatalogue(prisma: PrismaClient): Promise<void> {
  const p = prisma as any;
  await p.formuleAbonnement.deleteMany();
  await p.formuleAbonnement.createMany({
    data: FORMULES.map((f, i) => ({
      code: f.code, nom: f.nom, description: f.description, prixMensuelUsd: f.prixMensuelUsd, maxChambres: f.maxChambres, fonctions: f.fonctions,
      avantages: f.avantages, recommandee: f.recommandee === true, actif: true, ordre: i + 1,
    })),
  });
  await p.parametresPlateforme.deleteMany();
  await p.parametresPlateforme.create({ data: { id: "plateforme", fonctionsEssai: [...FONCTIONS] } });
  invaliderCatalogue();
}

/** Crée un hôtel complet : 3 comptes, une chambre, un client, 2 réservations, une facture, de la cafétaria, une dépense… */
export async function creerHotel(prisma: PrismaClient, prefixe: string, over: { sousDomaine?: string; chambreNumero?: string } = {}): Promise<JeuHotel> {
  const p = prisma as any;
  const hotel = await p.hotel.create({
    data: { nom: `Hôtel ${prefixe}`, sousDomaine: over.sousDomaine ?? `hotel-${prefixe.toLowerCase()}`, statutLicence: "ACTIF", cuisineActivee: true, commandeWebActivee: true, branding: { create: { palette: PALETTE } } },
  });
  const hotelId: string = hotel.id;
  const auth = { patron: `${prefixe}-auth-patron`, recep: `${prefixe}-auth-recep`, caf: `${prefixe}-auth-caf` };
  const mk = (role: string, nom: string, a: string) => p.utilisateur.create({ data: { hotelId, nom, role, supabaseAuthId: a, email: `${a}@exemple.test` } });
  const [patron, recep, caf] = await Promise.all([mk("PATRON", `Patron ${prefixe}`, auth.patron), mk("RECEPTIONNISTE", `Recep ${prefixe}`, auth.recep), mk("CAFETARIA", `Caf ${prefixe}`, auth.caf)]);

  const chambreNumero = over.chambreNumero ?? "101";
  const chambre = await p.chambre.create({ data: { hotelId, numero: chambreNumero, type: `Type-${prefixe}`, prixParNuit: 50, devise: "USD" } });
  const chambre2 = await p.chambre.create({ data: { hotelId, numero: "102", type: `Type-${prefixe}`, prixParNuit: 60, devise: "USD" } });
  const client = await p.client.create({ data: { hotelId, nom: `Client-${prefixe}`, telephone: `+2438${prefixe.charCodeAt(0)}000000` } });
  const demain = new Date(Date.now() + 86_400_000), apres = new Date(Date.now() + 3 * 86_400_000);
  const reservation = await p.reservation.create({
    data: { hotelId, chambreId: chambre.id, clientId: client.id, dateArrivee: demain, dateDepart: apres, statut: "CONFIRMEE", origine: "RECEPTION", createdBy: recep.id },
  });
  const hier = new Date(Date.now() - 86_400_000), avantHier = new Date(Date.now() - 3 * 86_400_000);
  const resTerminee = await p.reservation.create({
    data: { hotelId, chambreId: chambre2.id, clientId: client.id, dateArrivee: avantHier, dateDepart: hier, statut: "EN_COURS", origine: "RECEPTION", createdBy: recep.id },
  });
  const facture = await p.facture.create({
    data: { hotelId, reservationId: resTerminee.id, montantChambre: 100, deviseChambre: "USD", montantTotalUSD: 100, modePaiement: "CASH", numeroRecu: "REC-20261001-0001" },
  });
  const produit = await p.produit.create({ data: { hotelId, nom: `Bière-${prefixe}`, categorie: "Boissons", prix: 3, devise: "USD", stockActuel: 20, codeBarres: "1234567890123" } });
  const plat = await p.produit.create({ data: { hotelId, nom: `Plat-${prefixe}`, categorie: "Plats", prix: 8, devise: "USD", typeProduit: "PLAT", commandableEnLigne: true } });
  const mouvement = await p.mouvementStock.create({ data: { hotelId, produitId: produit.id, quantite: 20, type: "ENTREE", createdBy: caf.id } });
  const compte = await p.compteCafeteria.create({ data: { hotelId, tableOuNom: `Table-${prefixe}`, ouvertPar: caf.id } });
  const sousCompte = await p.sousCompte.create({ data: { hotelId, compteId: compte.id, nom: `Personne-${prefixe}` } });
  const ligne = await p.ligneCommande.create({ data: { hotelId, sousCompteId: sousCompte.id, produitId: plat.id, quantite: 1, prixUnitaire: 8, devise: "USD" } });
  const compteFerme = await p.compteCafeteria.create({ data: { hotelId, tableOuNom: `Fermé-${prefixe}`, ouvertPar: caf.id, statut: "FERME", fermeLe: new Date() } });
  const vente = await p.venteCafeteria.create({ data: { hotelId, compteId: compteFerme.id, montantTotalUSD: 8, modePaiement: "CASH", numeroRecu: "REC-20261001-0001", createdBy: caf.id } });
  const depense = await p.depense.create({ data: { hotelId, departement: "CAFETERIA", date: new Date(), motif: `Achat-${prefixe}`, montant: 5, devise: "USD", creeParId: caf.id, creeParNom: `Caf ${prefixe}`, statut: "DEMANDEE" } });
  await p.tauxChange.create({ data: { hotelId, cdfParUsd: 2800, definiPar: patron.id } });
  const menu = await p.menuDuJour.create({ data: { hotelId, date: new Date(), createdBy: caf.id } });
  const menuItem = await p.menuDuJourItem.create({ data: { menuId: menu.id, produitId: plat.id } });
  const inventaire = await p.inventairePhysique.create({ data: { hotelId, dateDebut: hier, dateFin: new Date(), titre: `Inv-${prefixe}`, createdBy: caf.id, items: { create: [{ produitId: produit.id, stockTheorique: 20, stockPhysique: 19, ecart: -1 }] } } });
  const notification = await p.notification.create({ data: { hotelId, type: "TEST", titre: `Notif-${prefixe}`, corps: "x", roles: ["PATRON", "RECEPTIONNISTE", "CAFETARIA"], cleDedup: `k-${prefixe}` } });
  const fournisseur = await p.fournisseur.create({ data: { hotelId, nom: `Fournisseur-${prefixe}`, telephone: "0990000000" } });
  const pointDeVente = await p.pointDeVente.create({ data: { hotelId, nom: `Comptoir-${prefixe}` } });
  await p.stockEmplacement.create({ data: { id: `${produit.id}:${pointDeVente.id}`, hotelId, produitId: produit.id, pointDeVenteId: pointDeVente.id, quantite: 4 } });
  const magasinPdv = await p.pointDeVente.create({ data: { hotelId, nom: `Magasin-${prefixe}`, type: "MAGASIN" } });
  const lignesEnvoi = [{ produitId: produit.id, nom: produit.nom, quantiteEnvoyee: 2, quantiteRecue: null }];
  const transfert = await p.transfertStock.create({ data: { hotelId, sourceId: magasinPdv.id, destinationId: pointDeVente.id, lignes: lignesEnvoi, envoyeParId: patron.id, envoyeParNom: `Patron ${prefixe}` } });
  const demande = await p.demandeStock.create({ data: { hotelId, pointDeVenteId: pointDeVente.id, lignes: [{ produitId: produit.id, nom: produit.nom, quantite: 3 }], demandeParId: caf.id, demandeParNom: `Caf ${prefixe}` } });
  const livraison = await p.livraisonStock.create({
    data: { hotelId, fournisseurId: fournisseur.id, fournisseurNom: fournisseur.nom, pointDeVenteId: magasinPdv.id, lignes: [{ produitId: produit.id, nom: produit.nom, quantite: 6, colis: null, prixAchatUnitaire: "1.5", devise: "USD" }], creeParId: patron.id, creeParNom: `Patron ${prefixe}` },
  });
  // Lot 3 : une journée fermée au comptoir (la dernière, donc « rouvrable » par le patron de CET hôtel seulement).
  const vide = { ventes: 0, especes: 0, mobileMoney: 0, chambres: 0, manquants: 0, du: 0, especesRemises: 0, remis: 0, difference: 0 };
  const fermeture = await p.fermetureJournee.create({
    data: { hotelId, pointDeVenteId: pointDeVente.id, debut: hier, fermeeParId: caf.id, fermeeParNom: `Caf ${prefixe}`, lignes: [], argent: { USD: vide, CDF: vide, nombreRecus: 0 } },
  });
  // Lot 4.1 : l'argent de cette journée, attendu à la caisse centrale.
  const versement = await p.versementCaisse.create({
    data: { hotelId, source: "COMPTOIR", pointDeVenteId: pointDeVente.id, fermetureId: fermeture.id, libelle: `Recette-${prefixe}`, attenduCDF: 5000, creeParId: caf.id, creeParNom: `Caf ${prefixe}` },
  });
  // Lot 4.4 : une clôture de la caisse centrale (hier).
  const cloture = await p.clotureCaisse.create({
    data: { hotelId, jour: "2026-12-30", le: hier, compteCDF: 1000, ecartCDF: 1000, motif: `Clo-${prefixe}`, clotureParId: patron.id, clotureParNom: `Patron ${prefixe}` },
  });
  // Lot 4.2 : une casse déclarée, en attente de validation.
  const perte = await p.declarationPerte.create({
    data: { hotelId, produitId: produit.id, produitNom: produit.nom, quantite: 1, categorie: "CASSE", motif: `Casse-${prefixe}`, valeur: 2, devise: "USD", declareParId: caf.id, declareParNom: `Caf ${prefixe}` },
  });
  // Lot 5.1 : un client qui doit 4 $ (crédit accordé au comptoir du jeu).
  const clientCredit = await p.clientCredit.create({ data: { hotelId, nom: `ClientCredit-${prefixe}`, telephone: "243810000001" } });
  const creance = await p.creance.create({
    data: { hotelId, clientId: clientCredit.id, clientNom: clientCredit.nom, clientTelephone: clientCredit.telephone, origine: "VENTE", pointDeVenteId: pointDeVente.id, libelle: `Credit-${prefixe}`, montantUSD: 4, accordeeParId: caf.id, accordeeParNom: `Caf ${prefixe}`, historique: [] },
  });
  const paiementCreance = await p.paiementCreance.create({
    data: { hotelId, creanceId: creance.id, clientNom: clientCredit.nom, pointDeVenteId: pointDeVente.id, montantUSD: 1, resteUSD: 3, recuParId: caf.id, recuParNom: `Caf ${prefixe}` },
  });
  await p.creance.update({ where: { id: creance.id }, data: { payeUSD: 1 } });
  await p.historiquePrix.create({ data: { hotelId, produitId: produit.id, champ: "PRIX", ancien: 2, nouveau: 3, devise: "USD", auteurId: patron.id, auteurNom: `Patron ${prefixe}` } });
  // Lot 7.1 : catalogue de la location d'espaces.
  const activite = await p.typeActivite.create({ data: { hotelId, nom: `Mariage-${prefixe}` } });
  const espace = await p.espace.create({ data: { hotelId, nom: `Salle-${prefixe}`, capacite: 200, tarifs: [{ typeActiviteId: activite.id, mode: "FORFAIT", prix: 500, devise: "USD" }] } });
  const optionEspace = await p.optionEspace.create({ data: { hotelId, nom: `Sono-${prefixe}`, prix: 100, devise: "USD" } });
  // Lot 7.2 : une réservation (dans longtemps, pour ne gêner aucun autre test).
  const reservationEspace = await p.reservationEspace.create({
    data: {
      hotelId, espaceId: espace.id, espaceNom: espace.nom, typeActiviteId: activite.id, activiteNom: activite.nom, clientNom: `ClientEspace-${prefixe}`,
      debut: new Date("2030-06-01T14:00:00Z"), fin: new Date("2030-06-01T21:00:00Z"), invites: 50, mode: "FORFAIT", prixUnitaire: 500, unites: 1, devise: "USD",
      montantCalcule: 500, montantTotal: 500, acomptePourcent: 100, acompteDu: 500, creeParId: patron.id, creeParNom: `Patron ${prefixe}`,
    },
  });
  const rapport = await p.rapportMensuel.create({
    data: { hotelId, departement: "CAFETERIA", periode: "2026-09", numero: `RAP-${prefixe}-1`, fichier: `${hotelId}/rapport.pdf`, genereParId: patron.id, genereParNom: `Patron ${prefixe}`, chiffres: {}, empreinte: "abc" },
  });

  return {
    prefixe, hotelId, auth,
    userIds: { patron: patron.id, recep: recep.id, caf: caf.id },
    chambreId: chambre.id, chambreNumero, clientId: client.id, reservationId: reservation.id, reservationTermineeId: resTerminee.id, factureId: facture.id,
    produitId: produit.id, platId: plat.id, mouvementId: mouvement.id, compteId: compte.id, compteReference: compte.id, sousCompteId: sousCompte.id, ligneId: ligne.id,
    compteFermeId: compteFerme.id, venteId: vente.id, depenseId: depense.id, menuItemId: menuItem.id, inventaireId: inventaire.id, notificationId: notification.id,
    rapportId: rapport.id, jetonSuivi: reservation.jetonSuivi, fournisseurId: fournisseur.id, pointDeVenteId: pointDeVente.id,
    magasinId: magasinPdv.id, transfertId: transfert.id, demandeId: demande.id, livraisonId: livraison.id, fermetureId: fermeture.id, versementId: versement.id, clotureId: cloture.id, perteId: perte.id,
    clientCreditId: clientCredit.id, creanceId: creance.id, paiementCreanceId: paiementCreance.id,
    espaceId: espace.id, activiteId: activite.id, optionEspaceId: optionEspace.id, reservationEspaceId: reservationEspace.id,
  };
}

/** Tous les identifiants (et marqueurs de texte) qui appartiennent à cet hôtel — ils ne doivent JAMAIS apparaître chez un autre. */
export function marqueurs(j: JeuHotel): string[] {
  const { prefixe: _p, auth: _a, userIds, ...ids } = j;
  return [...Object.values(userIds), ...Object.values(ids).filter((v) => typeof v === "string" && v.length > 20)] as string[];
}

/** Photographie de toutes les lignes d'un hôtel (JSON), pour prouver qu'une requête étrangère n'y a rien changé. */
export async function instantane(prisma: PrismaClient, hotelId: string): Promise<string> {
  const p = prisma as any;
  const tables = ["chambre", "client", "reservation", "facture", "produit", "mouvementStock", "compteCafeteria", "sousCompte", "ligneCommande", "venteCafeteria", "depense", "tauxChange", "utilisateur", "notification", "rapportMensuel", "menuDuJour", "fournisseur", "pointDeVente", "historiquePrix", "stockEmplacement", "transfertStock", "demandeStock", "livraisonStock", "fermetureJournee", "versementCaisse", "declarationPerte", "clotureCaisse", "clientCredit", "creance", "paiementCreance", "espace", "typeActivite", "optionEspace", "reservationEspace"];
  const out: Record<string, unknown> = {};
  for (const t of tables) out[t] = await p[t].findMany({ where: { hotelId }, orderBy: { id: "asc" } });
  out.hotel = await p.hotel.findUnique({ where: { id: hotelId } });
  out.menuItems = await p.menuDuJourItem.findMany({ where: { menu: { hotelId } }, orderBy: { id: "asc" } });
  out.inventaireItems = await p.inventairePhysiqueItem.findMany({ where: { inventaire: { hotelId } }, orderBy: { id: "asc" } });
  return JSON.stringify(out, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
}

export const uuid = () => randomUUID();

/**
 * De bout en bout : de VRAIS appareils (base locale + client « d'abord sur l'appareil » + moteur de synchronisation) face au VRAI
 * serveur et à la VRAIE base Postgres. Le réseau est coupé/rétabli par appareil. C'est ce test qui dit si « ça marche sans connexion ».
 */
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as jwt from "jsonwebtoken";
import { Prisma, prisma } from "@hotel-chicago/database";
import { ErreurApi } from "@hotel-chicago/api-client";
import { PersistanceMemoire, attendreNumeroDefinitif, ouvrirMiroir, retrouverRecu, type Miroir } from "@hotel-chicago/miroir-local";
import { MESSAGE_ACOMPTE_APRES_ARRIVEE, MESSAGE_SEJOUR_DEJA_REGLE, attenduDeLaCaisse, mouvementsDesClotures, mouvementsDesVersements, sortiesDesDepenses } from "@hotel-chicago/regles";
import { SEUIL_ECHEC_DEFINITIF } from "@hotel-chicago/sync-engine";
import { AppModule } from "../../src/app.module";
import { VERIFICATEUR_JWT, VerificateurJwtHs256 } from "../../src/common/auth/verificateur-jwt";
import { SupabaseAdminService } from "../../src/common/supabase-admin/supabase-admin.service";
import { decrire, verifierBaseJetable } from "./base";
import { JeuHotel, creerHotel, viderBase } from "./donnees";

const SECRET = "secret-de-test-integration";
const p = prisma as any;
const JOUR = 86_400_000;
const iso = (jours: number) => new Date(Date.now() + jours * JOUR).toISOString();

decrire("Appareils hors ligne face au vrai serveur", () => {
  let app: INestApplication;
  let url: string;
  let A: JeuHotel;
  let B: JeuHotel;
  const coupes = new Set<string>(); // appareils sans réseau
  const reponsePerdue = new Set<string>(); // appareils dont la PROCHAINE réponse de /sync/push se perd
  const vraiFetch = globalThis.fetch;
  const appareils: Miroir[] = [];

  async function creerAppareil(id: string, jeu: JeuHotel, role: "patron" | "recep" | "caf"): Promise<Miroir & { id: string }> {
    const profil = {
      userId: jeu.userIds[role], hotelId: jeu.hotelId, role: ({ patron: "PATRON", recep: "RECEPTIONNISTE", caf: "CAFETARIA" } as const)[role],
      nom: `${role} ${jeu.prefixe}`, cuisineActivee: true,
    };
    const miroir = await ouvrirMiroir({
      persistance: new PersistanceMemoire(),
      baseUrl: url,
      getAccessToken: () => jwt.sign({ sub: jeu.auth[role], dev: id }, SECRET),
      utilisateur: () => profil,
    });
    appareils.push(miroir);
    return Object.assign(miroir, { id });
  }

  /** Laisse les envois lancés en tâche de fond par les écritures terminer leur tentative (échouée) avant de rétablir le réseau. */
  const laisserEssayer = () => new Promise((resolve) => setTimeout(resolve, 40));

  /** Envoie tout ce qui attend, jusqu'à file vide (ou renoncement après quelques tours). */
  async function synchroniser(m: Miroir, tours = 6) {
    for (let i = 0; i < tours; i++) {
      await m.moteur.forcerSynchronisation();
      if ((await m.actionsEnAttente()) === 0 && m.moteur.etatActuel().derniereErreur === null) break;
    }
  }

  beforeAll(async () => {
    verifierBaseJetable();
    await viderBase(prisma);
    await p.syncCorrespondance.deleteMany();
    await p.suppression.deleteMany();
    A = await creerHotel(prisma, "A");
    B = await creerHotel(prisma, "B");
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(VERIFICATEUR_JWT)
      .useValue(new VerificateurJwtHs256(SECRET))
      .overrideProvider(SupabaseAdminService)
      .useValue({ supprimerCompte: async () => undefined, mettreAJourCompte: async () => undefined, envoyerRecuperation: async () => undefined, idDepuisJeton: async () => null })
      .compile();
    app = moduleRef.createNestApplication();
    await app.listen(0, "127.0.0.1");
    url = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;

    // Réseau simulé : le jeton porte l'identifiant de l'appareil ; coupé = la requête n'atteint jamais le serveur.
    globalThis.fetch = (async (entree: any, init: any) => {
      const bearer = String(init?.headers?.Authorization ?? "").replace("Bearer ", "");
      const dev = bearer ? (jwt.decode(bearer) as { dev?: string } | null)?.dev : undefined;
      if (dev && coupes.has(dev)) throw new TypeError("fetch failed (réseau coupé)");
      const reponse = await vraiFetch(entree, init);
      if (dev && reponsePerdue.has(dev) && String(entree).endsWith("/sync/push")) {
        reponsePerdue.delete(dev);
        throw new TypeError("fetch failed (réponse perdue)"); // le serveur a travaillé, l'appareil ne le sait pas
      }
      return reponse;
    }) as typeof fetch;
  });

  afterAll(async () => {
    globalThis.fetch = vraiFetch;
    appareils.forEach((m) => m.fermer());
    await app?.close();
  });

  // ============================================================================================================

  it("première synchronisation : l'appareil reçoit les données de SON hôtel, rien d'un autre", async () => {
    const recep = await creerAppareil("R1", A, "recep");
    expect(recep.amorce()).toBe(false);
    await synchroniser(recep);
    expect(recep.amorce()).toBe(true);
    const chambres = await recep.client.listerChambres();
    expect(chambres.map((c) => c.numero).sort()).toEqual(["101", "102"]);
    expect(JSON.stringify(await recep.client.listerReservations())).not.toContain(B.reservationId);
    expect((await recep.client.listerClients()).map((c) => c.nom)).toEqual(["Client-A"]);
    expect(recep.moteur.etatActuel().derniereSyncReussieLe).toBeTruthy();
  });

  it("une journée de réception SANS connexion : réserver, installer, facturer, libérer — puis tout arrive au serveur, sans doublon", async () => {
    const recep = await creerAppareil("R2", A, "recep");
    await synchroniser(recep);
    const chambre = (await recep.client.listerChambres()).find((c) => c.numero === "101")!;

    coupes.add("R2"); // ← la connexion tombe
    const resa = await recep.client.creerReservation({
      chambreId: chambre.id, client: { nom: "Marie Hors-ligne", telephone: "+243810000009" }, dateArrivee: iso(-0.2), dateDepart: iso(0.8), installerImmediatement: true,
    });
    expect(resa.statut).toBe("EN_COURS");
    expect(resa.client.nom).toBe("Marie Hors-ligne");
    expect((await recep.client.listerChambres()).find((c) => c.id === chambre.id)!.statut).toBe("OCCUPEE");

    const facture = await recep.client.creerFacture({ reservationId: resa.id, modePaiement: "CASH" as any });
    expect(facture.numeroRecu).toMatch(/^TEMP-[A-Z0-9]{4}-\d{8}-001$/);
    expect(Number(facture.montantTotalUSD)).toBeGreaterThan(0);

    const sortie = await recep.client.checkOut(resa.id);
    expect(sortie.statutReservation).toBe("TERMINEE");
    expect((await recep.client.listerChambres()).find((c) => c.id === chambre.id)!.statut).toBe("NETTOYAGE");
    expect(await recep.actionsEnAttente()).toBe(3);
    expect((await recep.client.recetteDuJour()).chambres!.montantUSD).toBeGreaterThan(0); // la recette inclut déjà la vente non envoyée
    expect(await p.facture.count({ where: { hotelId: A.hotelId, numeroProvisoire: { not: null } } })).toBe(0); // le serveur ne sait encore rien

    await laisserEssayer();
    coupes.delete("R2"); // ← la connexion revient
    await synchroniser(recep);

    expect(await recep.actionsEnAttente()).toBe(0);
    expect(recep.moteur.etatActuel().echecsDefinitifs).toBe(0);
    const serveur = await p.facture.findFirst({ where: { hotelId: A.hotelId, numeroProvisoire: facture.numeroRecu } });
    expect(serveur.numeroRecu).toMatch(/^REC-\d{8}-\d{4}$/);
    // sur l'appareil : le reçu provisoire est devenu le vrai, rien n'est en double
    const apres = await recep.client.listerFactures();
    expect(apres.filter((f) => f.reservationId === serveur.reservationId)).toHaveLength(1);
    expect(apres.find((f) => f.id === serveur.id)!.numeroRecu).toBe(serveur.numeroRecu);
    expect((await recep.client.listerReservations()).filter((r) => r.client.nom === "Marie Hors-ligne")).toHaveLength(1);
    expect(await p.reservation.count({ where: { hotelId: A.hotelId, client: { nom: "Marie Hors-ligne" } } })).toBe(1);
    expect(await p.client.count({ where: { hotelId: A.hotelId, nom: "Marie Hors-ligne" } })).toBe(1);
    expect((await p.chambre.findUnique({ where: { id: chambre.id } })).statut).toBe("NETTOYAGE");
    // l'ancien identifiant local reste utilisable par un écran resté ouvert
    expect((await recep.client.obtenirReservation(resa.id)).id).toBe(serveur.reservationId);
  });

  it("la réponse du serveur se perd après l'envoi : l'appareil renvoie, le serveur ne crée rien en double", async () => {
    const recep = await creerAppareil("R3", A, "recep");
    await synchroniser(recep);
    const chambre = (await recep.client.listerChambres()).find((c) => c.numero === "102")!;
    coupes.add("R3");
    const resa = await recep.client.creerReservation({ chambreId: chambre.id, client: { nom: "Réponse Perdue" }, dateArrivee: iso(10), dateDepart: iso(12) });
    await laisserEssayer();
    coupes.delete("R3");
    reponsePerdue.add("R3");
    await recep.moteur.forcerSynchronisation(); // le serveur crée, la réponse ne revient pas
    expect(await p.reservation.count({ where: { hotelId: A.hotelId, client: { nom: "Réponse Perdue" } } })).toBe(1);
    expect(await recep.actionsEnAttente()).toBeGreaterThan(0);
    await synchroniser(recep, 8);
    expect(await recep.actionsEnAttente()).toBe(0);
    expect(await p.reservation.count({ where: { hotelId: A.hotelId, client: { nom: "Réponse Perdue" } } })).toBe(1);
    expect((await recep.client.listerReservations()).filter((r) => r.client.nom === "Réponse Perdue")).toHaveLength(1);
    expect(resa.id).toBeTruthy();
  });

  it("deux postes réservent la même chambre hors ligne : le second est refusé à la synchro, avec le motif ; abandonner le remet d'aplomb", async () => {
    const r1 = await creerAppareil("R4", A, "recep");
    const r2 = await creerAppareil("R5", A, "recep");
    await synchroniser(r1); await synchroniser(r2);
    const chambre = (await r1.client.listerChambres()).find((c) => c.numero === "102")!;
    coupes.add("R4"); coupes.add("R5");
    await r1.client.creerReservation({ chambreId: chambre.id, client: { nom: "Premier Arrivé" }, dateArrivee: iso(30), dateDepart: iso(33) });
    const perdant = await r2.client.creerReservation({ chambreId: chambre.id, client: { nom: "Second Arrivé" }, dateArrivee: iso(31), dateDepart: iso(34) });
    await laisserEssayer();
    coupes.clear();
    await synchroniser(r1);
    for (let i = 0; i < SEUIL_ECHEC_DEFINITIF + 1; i++) await r2.moteur.forcerSynchronisation();

    const file = await r2.moteur.listerFileAttente();
    const refusee = file.find((l) => l.entiteType === "Reservation")!;
    expect(refusee.attempts).toBeGreaterThanOrEqual(SEUIL_ECHEC_DEFINITIF);
    expect(refusee.lastError).toContain("déjà réservée");
    expect(r2.moteur.etatActuel().echecsDefinitifs).toBeGreaterThan(0);
    expect(await p.reservation.count({ where: { hotelId: A.hotelId, client: { nom: "Second Arrivé" } } })).toBe(0);

    await r2.abandonnerAction(refusee.id);
    await synchroniser(r2);
    expect((await r2.client.listerReservations()).some((r) => r.id === perdant.id)).toBe(false);
    expect((await r2.client.listerClients()).some((c) => c.nom === "Second Arrivé")).toBe(false);
    expect((await r2.client.listerReservations()).some((r) => r.client.nom === "Premier Arrivé")).toBe(true);
    expect(r2.moteur.etatActuel().echecsDefinitifs).toBe(0);
  });

  it("cafétaria sans connexion : ouvrir un compte, servir, encaisser (reçu provisoire) — le stock du serveur suit", async () => {
    const caf = await creerAppareil("C1", A, "caf");
    await synchroniser(caf);
    const biere = (await caf.client.listerProduits()).find((x) => x.nom === "Bière-A")!;
    const avant = Number((await p.produit.findUnique({ where: { id: biere.id } })).stockActuel);

    coupes.add("C1");
    const compte = await caf.client.ouvrirCompteCafeteria({ tableOuNom: "Terrasse 7", nomPremierSousCompte: "Paul" });
    const ligne = await caf.client.ajouterLigne(compte.id, { sousCompteId: compte.sousComptes[0].id, produitId: biere.id, quantite: 2 });
    expect(ligne.produit.nom).toBe("Bière-A");
    expect(Number((await caf.client.listerProduits()).find((x) => x.id === biere.id)!.stockActuel)).toBe(avant - 2);
    await expect(caf.client.ajouterLigne(compte.id, { sousCompteId: compte.sousComptes[0].id, produitId: biere.id, quantite: 9999 })).rejects.toThrow(/Stock insuffisant/);
    const ventes = await caf.client.encaisserCompte(compte.id, { mode: "GROUPE", modePaiement: "CASH" as any });
    expect(ventes[0].numeroRecu).toMatch(/^TEMP-/);
    expect(Number(ventes[0].montantTotalUSD)).toBe(6);
    expect((await caf.client.obtenirCompteCafeteria(compte.id)).statut).toBe("FERME");
    expect((await caf.client.listerComptesCafeteria("OUVERT" as any)).some((c) => c.id === compte.id)).toBe(false);
    await expect(caf.client.encaisserCompte(compte.id, { mode: "GROUPE", modePaiement: "CASH" as any })).rejects.toThrow(/déjà fermé/);

    await laisserEssayer();
    coupes.clear();
    await synchroniser(caf);
    expect(await caf.actionsEnAttente()).toBe(0);
    expect(Number((await p.produit.findUnique({ where: { id: biere.id } })).stockActuel)).toBe(avant - 2);
    const vente = await p.venteCafeteria.findFirst({ where: { hotelId: A.hotelId, numeroProvisoire: ventes[0].numeroRecu } });
    expect(vente.numeroRecu).toMatch(/^CAF-\d{8}-\d{4}$/);
    const locales = await caf.client.listerVentesCafeteria();
    expect(locales.filter((x) => x.id === vente.id)).toHaveLength(1);
    expect(locales.find((x) => x.id === vente.id)!.numeroRecu).toBe(vente.numeroRecu);
    expect((await caf.client.listerComptesCafeteria()).filter((c) => c.tableOuNom === "Terrasse 7")).toHaveLength(1);
    // le stock affiché localement est celui du serveur
    expect(Number((await caf.client.listerProduits()).find((x) => x.id === biere.id)!.stockActuel)).toBe(avant - 2);
  });

  it("lot 2.2 — vendeur d'un second comptoir, sans connexion : il vend dans le stock de SON comptoir, le serveur suit (comptoir et total)", async () => {
    // Le comptoir du jeu devient le principal ; « VIP-A » est un second comptoir avec son propre stock (5 bières, comptées aussi dans le total).
    await p.hotel.update({ where: { id: A.hotelId }, data: { pointDeVentePrincipalId: A.pointDeVenteId } });
    const vip = await p.pointDeVente.create({ data: { hotelId: A.hotelId, nom: "VIP-A" } });
    const vendeur = await p.utilisateur.create({
      data: { hotelId: A.hotelId, nom: "Vendeur VIP A", role: "CAFETARIA", supabaseAuthId: "A-auth-vip", email: "A-auth-vip@exemple.test", pointDeVenteId: vip.id },
    });
    const idLigne = `${A.produitId}:${vip.id}`;
    await p.stockEmplacement.create({ data: { id: idLigne, hotelId: A.hotelId, produitId: A.produitId, pointDeVenteId: vip.id, quantite: 5 } });
    await p.produit.update({ where: { id: A.produitId }, data: { stockActuel: { increment: 5 }, syncVersion: { increment: 1 } } });
    const totalAvant = Number((await p.produit.findUnique({ where: { id: A.produitId } })).stockActuel);

    const profil = { userId: vendeur.id, hotelId: A.hotelId, role: "CAFETARIA" as const, nom: "Vendeur VIP A", pointDeVenteId: vip.id, pointDeVentePrincipalId: A.pointDeVenteId };
    const miroir = await ouvrirMiroir({
      persistance: new PersistanceMemoire(),
      baseUrl: url,
      getAccessToken: () => jwt.sign({ sub: "A-auth-vip", dev: "V1" }, SECRET),
      utilisateur: () => profil,
    });
    appareils.push(miroir);
    await synchroniser(miroir);
    // Il voit le stock de SON comptoir, pas le total.
    expect(Number((await miroir.client.listerProduits()).find((x) => x.id === A.produitId)!.stockActuel)).toBe(5);

    coupes.add("V1");
    const compte = await miroir.client.ouvrirCompteCafeteria({ tableOuNom: "VIP table 1" });
    await expect(miroir.client.ajouterLigne(compte.id, { sousCompteId: compte.sousComptes[0].id, produitId: A.produitId, quantite: 6 })).rejects.toThrow(/Stock insuffisant/);
    await miroir.client.ajouterLigne(compte.id, { sousCompteId: compte.sousComptes[0].id, produitId: A.produitId, quantite: 2 });
    expect(Number((await miroir.client.listerProduits()).find((x) => x.id === A.produitId)!.stockActuel)).toBe(3);

    await laisserEssayer();
    coupes.clear();
    await synchroniser(miroir);
    expect(await miroir.actionsEnAttente()).toBe(0);
    expect(Number((await p.stockEmplacement.findUnique({ where: { id: idLigne } })).quantite)).toBe(3);
    expect(Number((await p.produit.findUnique({ where: { id: A.produitId } })).stockActuel)).toBe(totalAvant - 2);
    const ligne = await p.ligneCommande.findFirst({ where: { hotelId: A.hotelId, produitId: A.produitId, sousCompte: { compte: { tableOuNom: "VIP table 1" } } } });
    expect(ligne.pointDeVenteId).toBe(vip.id);
    expect(Number((await miroir.client.listerProduits()).find((x) => x.id === A.produitId)!.stockActuel)).toBe(3);

    // Remise en état pour les scénarios suivants : plus de second comptoir.
    await p.stockEmplacement.deleteMany({ where: { pointDeVenteId: vip.id } });
    await p.utilisateur.update({ where: { id: vendeur.id }, data: { actif: false } });
  });

  it("lot 2.3 — le magasin envoie sans connexion, le comptoir reçoit sans connexion avec un manque : le serveur suit (stocks, perte, envoi reçu)", async () => {
    // Principal = comptoir du jeu ; magasin du jeu (30 bières) ; « VIP3-A » reçoit. Un magasinier et un vendeur VIP, chacun sur son appareil.
    await p.hotel.update({ where: { id: A.hotelId }, data: { pointDeVentePrincipalId: A.pointDeVenteId } });
    const vip = await p.pointDeVente.create({ data: { hotelId: A.hotelId, nom: "VIP3-A" } });
    const mag = await p.utilisateur.create({ data: { hotelId: A.hotelId, nom: "Magasinier A", role: "MAGASINIER", supabaseAuthId: "A-auth-mag", email: "A-auth-mag@exemple.test" } });
    const vend = await p.utilisateur.create({ data: { hotelId: A.hotelId, nom: "Vendeur VIP3 A", role: "CAFETARIA", supabaseAuthId: "A-auth-vip3", email: "A-auth-vip3@exemple.test", pointDeVenteId: vip.id } });
    const ligneMagasin = `${A.produitId}:${A.magasinId}`;
    const ligneVip = `${A.produitId}:${vip.id}`;
    await p.stockEmplacement.upsert({ where: { id: ligneMagasin }, create: { id: ligneMagasin, hotelId: A.hotelId, produitId: A.produitId, pointDeVenteId: A.magasinId, quantite: 30 }, update: { quantite: 30 } });
    await p.produit.update({ where: { id: A.produitId }, data: { stockActuel: { increment: 30 }, syncVersion: { increment: 1 } } });
    const totalAvant = Number((await p.produit.findUnique({ where: { id: A.produitId } })).stockActuel);

    const ouvrir = async (sub: string, dev: string, profil: Record<string, unknown>) => {
      const m = await ouvrirMiroir({ persistance: new PersistanceMemoire(), baseUrl: url, getAccessToken: () => jwt.sign({ sub, dev }, SECRET), utilisateur: () => profil as any });
      appareils.push(m);
      await synchroniser(m);
      return m;
    };
    const m1 = await ouvrir("A-auth-mag", "M1", { userId: mag.id, hotelId: A.hotelId, role: "MAGASINIER", nom: "Magasinier A", pointDeVentePrincipalId: A.pointDeVenteId });
    coupes.add("M1");
    await expect(m1.client.creerTransfert({ sourceId: A.magasinId, destinationId: vip.id, lignes: [{ produitId: A.produitId, quantite: 31 }] })).rejects.toThrow(/Stock insuffisant/);
    const envoi = await m1.client.creerTransfert({ sourceId: A.magasinId, destinationId: vip.id, lignes: [{ produitId: A.produitId, quantite: 24 }] });
    expect(envoi.statut).toBe("ENVOYE");
    await laisserEssayer();
    coupes.clear();
    await synchroniser(m1);
    expect(await m1.actionsEnAttente()).toBe(0);
    expect(Number((await p.stockEmplacement.findUnique({ where: { id: ligneMagasin } })).quantite)).toBe(6);
    expect(Number((await p.produit.findUnique({ where: { id: A.produitId } })).stockActuel)).toBe(totalAvant - 24);
    const serveur = await p.transfertStock.findFirst({ where: { hotelId: A.hotelId, destinationId: vip.id } });
    expect(serveur.statut).toBe("ENVOYE");

    const v = await ouvrir("A-auth-vip3", "V3", { userId: vend.id, hotelId: A.hotelId, role: "CAFETARIA", nom: "Vendeur VIP3 A", pointDeVenteId: vip.id, pointDeVentePrincipalId: A.pointDeVenteId });
    const aRecevoir = (await v.client.listerTransferts()).find((t) => t.id === serveur.id)!;
    expect(aRecevoir.statut).toBe("ENVOYE");
    coupes.add("V3");
    await v.client.recevoirTransfert(serveur.id, { lignes: [{ produitId: A.produitId, quantiteRecue: 22 }], motif: "2 bouteilles cassées" });
    expect(Number((await v.client.listerProduits()).find((x) => x.id === A.produitId)!.stockActuel)).toBe(22);
    await laisserEssayer();
    coupes.clear();
    await synchroniser(v);
    expect(await v.actionsEnAttente()).toBe(0);
    expect(Number((await p.stockEmplacement.findUnique({ where: { id: ligneVip } })).quantite)).toBe(22);
    expect(Number((await p.produit.findUnique({ where: { id: A.produitId } })).stockActuel)).toBe(totalAvant - 2);
    expect(await p.transfertStock.findUnique({ where: { id: serveur.id } })).toMatchObject({ statut: "RECU", recuParNom: "Vendeur VIP3 A", motifEcart: "2 bouteilles cassées" });
    const perte = await p.mouvementStock.findFirst({ where: { hotelId: A.hotelId, type: "PERTE", pointDeVenteId: vip.id } });
    expect(Number(perte.quantite)).toBe(2);

    // Remise en état : plus de stock séparé, comptes désactivés, plus de comptoir principal.
    await p.stockEmplacement.deleteMany({ where: { id: { in: [ligneMagasin, ligneVip] } } });
    await p.produit.update({ where: { id: A.produitId }, data: { stockActuel: { decrement: 28 } } });
    await p.utilisateur.updateMany({ where: { id: { in: [mag.id, vend.id] } }, data: { actif: false } });
  });

  it("lot 3 — vendeur sans connexion : il vend, compte (une casse, une bouteille manquante), remet l'argent et ferme ; le serveur refait la même fiche", async () => {
    // « Bar-A » : un comptoir avec 6 bières (comptées aussi dans le total), et son vendeur.
    await p.hotel.update({ where: { id: A.hotelId }, data: { pointDeVentePrincipalId: A.pointDeVenteId } });
    const bar = await p.pointDeVente.create({ data: { hotelId: A.hotelId, nom: "Bar-A" } });
    const vendeur = await p.utilisateur.create({
      data: { hotelId: A.hotelId, nom: "Vendeur Bar A", role: "CAFETARIA", supabaseAuthId: "A-auth-bar", email: "A-auth-bar@exemple.test", pointDeVenteId: bar.id },
    });
    const idLigne = `${A.produitId}:${bar.id}`;
    await p.stockEmplacement.create({ data: { id: idLigne, hotelId: A.hotelId, produitId: A.produitId, pointDeVenteId: bar.id, quantite: 6 } });
    await p.produit.update({ where: { id: A.produitId }, data: { stockActuel: { increment: 6 }, syncVersion: { increment: 1 } } });
    const prix = Number((await p.produit.findUnique({ where: { id: A.produitId } })).prix);

    const profil = { userId: vendeur.id, hotelId: A.hotelId, role: "CAFETARIA" as const, nom: "Vendeur Bar A", pointDeVenteId: bar.id, pointDeVentePrincipalId: A.pointDeVenteId };
    const miroir = await ouvrirMiroir({
      persistance: new PersistanceMemoire(),
      baseUrl: url,
      getAccessToken: () => jwt.sign({ sub: "A-auth-bar", dev: "F1" }, SECRET),
      utilisateur: () => profil,
    });
    appareils.push(miroir);
    await synchroniser(miroir);

    coupes.add("F1");
    const compte = await miroir.client.ouvrirCompteCafeteria({ tableOuNom: "Bar table 1" });
    await miroir.client.ajouterLigne(compte.id, { sousCompteId: compte.sousComptes[0].id, produitId: A.produitId, quantite: 2 });
    // Un compte encore ouvert n'empêche pas la fermeture hors ligne… mais on encaisse d'abord, comme il se doit.
    await miroir.client.encaisserCompte(compte.id, { mode: "GROUPE", modePaiement: "CASH" as any });

    // La fiche se remplit seule sur l'appareil : 6 au début, 2 vendues, 4 attendues.
    const prep = await miroir.client.preparerFermeture(bar.id);
    const ligneFiche = prep.lignes.find((l) => l.produitId === A.produitId)!;
    expect([ligneFiche.si, ligneFiche.vente, ligneFiche.sfAttendu]).toEqual([6, 2, 4]);
    expect(prep.argent.USD.especes).toBe(2 * prix);

    // Une bouteille cassée, 2 comptées (1 manquante) ; il remet l'argent des 2 ventes : il manque le prix d'une bouteille.
    await expect(
      miroir.client.fermerJournee({ pointDeVenteId: bar.id, comptages: [{ produitId: A.produitId, compte: 2, casse: 1 }], especesUSD: 2 * prix, especesCDF: 0 }),
    ).rejects.toThrow(/différence/i);
    const locale = await miroir.client.fermerJournee({
      pointDeVenteId: bar.id,
      comptages: [{ produitId: A.produitId, compte: 2, casse: 1 }],
      especesUSD: 2 * prix,
      especesCDF: 0,
      motif: "bouteille disparue",
    });
    expect(locale.argent.USD.difference).toBe(-prix);
    expect((await miroir.client.listerFermetures()).map((f) => f.id)).toContain(locale.id);

    await laisserEssayer();
    coupes.clear();
    await synchroniser(miroir);
    expect(await miroir.actionsEnAttente()).toBe(0);

    // Le serveur a refait la même fiche, étiqueté la vente et les mouvements, et le stock du comptoir est bien 2.
    const f = await p.fermetureJournee.findFirst({ where: { hotelId: A.hotelId, pointDeVenteId: bar.id } });
    expect(f.statut).toBe("FERMEE");
    expect(f.motifDifference).toBe("bouteille disparue");
    expect((f.argent as any).USD.difference).toBe(-prix);
    const ligneServeur = (f.lignes as any[]).find((l) => l.produitId === A.produitId);
    expect([ligneServeur.si, ligneServeur.vente, ligneServeur.casse, ligneServeur.sfCompte, ligneServeur.ecart]).toEqual([6, 2, 1, 2, -1]);
    expect(Number((await p.stockEmplacement.findUnique({ where: { id: idLigne } })).quantite)).toBe(2);
    const vente = await p.venteCafeteria.findFirst({ where: { hotelId: A.hotelId, pointDeVenteId: bar.id } });
    expect(vente.fermetureId).toBe(f.id);
    const crees = await p.mouvementStock.findMany({ where: { hotelId: A.hotelId, fermetureId: f.id, type: { in: ["PERTE", "COMPTAGE"] } } });
    expect(crees.map((m: any) => [m.type, m.categorie, Number(m.quantite)]).sort()).toEqual([["COMPTAGE", null, -1], ["PERTE", "CASSE", 1]].sort());
    expect((await miroir.client.listerFermetures()).filter((x) => x.pointDeVenteId === bar.id)).toHaveLength(1);

    // Une fermeture dès le lendemain ne recompte pas la vente déjà fermée.
    const suivante = await miroir.client.preparerFermeture(bar.id);
    expect(suivante.lignes.find((l) => l.produitId === A.produitId)?.vente ?? 0).toBe(0);

    // Remise en état pour les scénarios suivants.
    await p.stockEmplacement.deleteMany({ where: { pointDeVenteId: bar.id } });
    await p.utilisateur.update({ where: { id: vendeur.id }, data: { actif: false } });
  });

  it("lot 4.1 — caisse centrale : la fermeture d'un comptoir crée l'argent à recevoir ; la caisse le reçoit sans connexion (avec un écart) et enregistre la recette du logement", async () => {
    await p.hotel.update({ where: { id: A.hotelId }, data: { pointDeVentePrincipalId: A.pointDeVenteId, caisseCentraleActive: true } });
    const terrasse = await p.pointDeVente.create({ data: { hotelId: A.hotelId, nom: "Terrasse-A" } });
    const vendeur = await p.utilisateur.create({
      data: { hotelId: A.hotelId, nom: "Vendeur Terrasse A", role: "CAFETARIA", supabaseAuthId: "A-auth-ter", email: "A-auth-ter@exemple.test", pointDeVenteId: terrasse.id },
    });
    const caissier = await p.utilisateur.create({ data: { hotelId: A.hotelId, nom: "Caissière A", role: "CAISSIER", supabaseAuthId: "A-auth-cai", email: "A-auth-cai@exemple.test" } });
    const idLigne = `${A.produitId}:${terrasse.id}`;
    await p.stockEmplacement.create({ data: { id: idLigne, hotelId: A.hotelId, produitId: A.produitId, pointDeVenteId: terrasse.id, quantite: 3 } });
    await p.produit.update({ where: { id: A.produitId }, data: { stockActuel: { increment: 3 }, syncVersion: { increment: 1 } } });
    const prix = Number((await p.produit.findUnique({ where: { id: A.produitId } })).prix);
    const ouvrir = async (sub: string, dev: string, profil: Record<string, unknown>) => {
      const m = await ouvrirMiroir({ persistance: new PersistanceMemoire(), baseUrl: url, getAccessToken: () => jwt.sign({ sub, dev }, SECRET), utilisateur: () => profil as any });
      appareils.push(m);
      await synchroniser(m);
      return m;
    };

    // Le vendeur vend une bière, ferme et remet son prix en espèces.
    const v = await ouvrir("A-auth-ter", "T1", { userId: vendeur.id, hotelId: A.hotelId, role: "CAFETARIA", nom: "Vendeur Terrasse A", pointDeVenteId: terrasse.id, pointDeVentePrincipalId: A.pointDeVenteId });
    const compte = await v.client.ouvrirCompteCafeteria({ tableOuNom: "Terrasse 1" });
    await v.client.ajouterLigne(compte.id, { sousCompteId: compte.sousComptes[0].id, produitId: A.produitId, quantite: 1 });
    await v.client.encaisserCompte(compte.id, { mode: "GROUPE", modePaiement: "CASH" as any });
    await v.client.fermerJournee({ pointDeVenteId: terrasse.id, especesUSD: prix, especesCDF: 0 });
    await synchroniser(v);
    expect(await v.actionsEnAttente()).toBe(0);
    const fermeture = await p.fermetureJournee.findFirst({ where: { hotelId: A.hotelId, pointDeVenteId: terrasse.id } });
    const attendu = await p.versementCaisse.findFirst({ where: { hotelId: A.hotelId, fermetureId: fermeture.id } });
    expect(attendu).toMatchObject({ statut: "A_RECEVOIR", source: "COMPTOIR", pointDeVenteId: terrasse.id, remisParNom: "Vendeur Terrasse A" });
    expect(Number(attendu.attenduUSD)).toBe(prix);

    // La caisse le voit, puis, sans connexion, compte 1 $ de moins (motif) et enregistre 50 $ de recette du logement.
    const profilCaisse = { userId: caissier.id, hotelId: A.hotelId, role: "CAISSIER", nom: "Caissière A", rolesPresents: ["PATRON", "RECEPTIONNISTE", "CAFETARIA", "CAISSIER"] };
    const c = await ouvrir("A-auth-cai", "K1", profilCaisse);
    expect((await c.client.listerVersements("A_RECEVOIR")).map((x) => x.id)).toContain(attendu.id);
    coupes.add("K1");
    await expect(c.client.recevoirVersement(attendu.id, { recuUSD: prix - 1 })).rejects.toThrow(/indiquez pourquoi/);
    await c.client.recevoirVersement(attendu.id, { recuUSD: prix - 1, motif: "un billet refusé" });
    await c.client.creerVersement({ source: "RECEPTION", libelle: "Recette logement A", recuUSD: 50 });
    expect((await c.client.listerVersements("RECU")).length).toBe(2);
    await laisserEssayer();
    coupes.clear();
    await synchroniser(c);
    expect(await c.actionsEnAttente()).toBe(0);
    expect(await p.versementCaisse.findUnique({ where: { id: attendu.id } })).toMatchObject({ statut: "RECU", recuParNom: "Caissière A", motifEcart: "un billet refusé" });
    expect(Number((await p.versementCaisse.findUnique({ where: { id: attendu.id } })).recuUSD)).toBe(prix - 1);
    const logement = await p.versementCaisse.findFirst({ where: { hotelId: A.hotelId, libelle: "Recette logement A" } });
    expect(logement).toMatchObject({ statut: "RECU", source: "RECEPTION", recuParNom: "Caissière A" });
    expect((await c.client.listerVersements()).filter((x) => x.libelle === "Recette logement A")).toHaveLength(1);
    // Le comptable et le patron sont prévenus de l'écart.
    expect(await p.notification.findFirst({ where: { hotelId: A.hotelId, type: "ECART_VERSEMENT" } })).toBeTruthy();

    // La journée dont l'argent est reçu ne se rouvre plus tant que la caisse n'a pas annulé la réception.
    const patron = await ouvrir(A.auth.patron, "PA", { userId: A.userIds.patron, hotelId: A.hotelId, role: "PATRON", nom: "Patron A" });
    await expect(patron.client.rouvrirFermeture(fermeture.id, "erreur de comptage")).rejects.toThrow(/annuler la réception/);

    // Remise en état pour les scénarios suivants.
    await p.hotel.update({ where: { id: A.hotelId }, data: { caisseCentraleActive: false } });
    await p.stockEmplacement.deleteMany({ where: { pointDeVenteId: terrasse.id } });
    await p.utilisateur.updateMany({ where: { id: { in: [vendeur.id, caissier.id] } }, data: { actif: false } });
  });

  it("lot 4.2 — sans connexion : le vendeur demande une dépense et déclare une casse, le comptable valide, la caisse paie ; le stock ne baisse qu'à la validation", async () => {
    await p.hotel.update({ where: { id: A.hotelId }, data: { pointDeVentePrincipalId: A.pointDeVenteId, caisseCentraleActive: true, seuilApprobationUSD: 100 } });
    const bar = await p.pointDeVente.create({ data: { hotelId: A.hotelId, nom: "Bar42-A" } });
    const vendeur = await p.utilisateur.create({ data: { hotelId: A.hotelId, nom: "Vendeur Bar42 A", role: "CAFETARIA", supabaseAuthId: "A-auth-b42", email: "A-auth-b42@exemple.test", pointDeVenteId: bar.id } });
    const comptable = await p.utilisateur.create({ data: { hotelId: A.hotelId, nom: "Comptable A", role: "COMPTABLE", supabaseAuthId: "A-auth-cpt", email: "A-auth-cpt@exemple.test" } });
    const caissier = await p.utilisateur.create({ data: { hotelId: A.hotelId, nom: "Caisse42 A", role: "CAISSIER", supabaseAuthId: "A-auth-k42", email: "A-auth-k42@exemple.test" } });
    const idLigne = `${A.produitId}:${bar.id}`;
    await p.stockEmplacement.create({ data: { id: idLigne, hotelId: A.hotelId, produitId: A.produitId, pointDeVenteId: bar.id, quantite: 10 } });
    await p.produit.update({ where: { id: A.produitId }, data: { stockActuel: { increment: 10 }, syncVersion: { increment: 1 } } });
    const presents = ["PATRON", "RECEPTIONNISTE", "CAFETARIA", "COMPTABLE", "CAISSIER"];
    const organisation = { caisseCentraleActive: true, seuilApprobationUSD: "100", seuilApprobationCDF: null };
    const ouvrir = async (sub: string, dev: string, profil: Record<string, unknown>) => {
      const m = await ouvrirMiroir({ persistance: new PersistanceMemoire(), baseUrl: url, getAccessToken: () => jwt.sign({ sub, dev }, SECRET), utilisateur: () => ({ ...profil, rolesPresents: presents, organisation }) as any });
      appareils.push(m);
      await synchroniser(m);
      return m;
    };

    const v = await ouvrir("A-auth-b42", "B1", { userId: vendeur.id, hotelId: A.hotelId, role: "CAFETARIA", nom: "Vendeur Bar42 A", pointDeVenteId: bar.id, pointDeVentePrincipalId: A.pointDeVenteId });
    coupes.add("B1");
    const jour = new Date(Date.now() + 2 * 3_600_000).toISOString().slice(0, 10);
    const dep = await v.client.creerDepense({ date: jour, motif: "Glace pour le bar", montant: 15, devise: "USD" as any });
    expect(dep.statut).toBe("DEMANDEE");
    await v.client.declarerPerte({ produitId: A.produitId, quantite: 2, categorie: "CASSE", motif: "deux bouteilles tombées" });
    await laisserEssayer();
    coupes.clear();
    await synchroniser(v);
    expect(await v.actionsEnAttente()).toBe(0);
    const depServeur = await p.depense.findFirst({ where: { hotelId: A.hotelId, motif: "Glace pour le bar" } });
    expect(depServeur).toMatchObject({ statut: "DEMANDEE", pointDeVenteId: bar.id });
    const perteServeur = await p.declarationPerte.findFirst({ where: { hotelId: A.hotelId, declareParId: vendeur.id } });
    expect(perteServeur).toMatchObject({ statut: "DECLAREE", pointDeVenteId: bar.id });
    expect(Number((await p.stockEmplacement.findUnique({ where: { id: idLigne } })).quantite)).toBe(10);
    expect(await p.notification.findFirst({ where: { hotelId: A.hotelId, type: "DEPENSE_A_VALIDER" } })).toBeTruthy();

    // Le comptable, sans connexion, valide les deux.
    const c = await ouvrir("A-auth-cpt", "C1", { userId: comptable.id, hotelId: A.hotelId, role: "COMPTABLE", nom: "Comptable A", pointDeVentePrincipalId: A.pointDeVenteId });
    coupes.add("C1");
    await c.client.validerDepense(depServeur.id);
    await c.client.validerPerte(perteServeur.id);
    await laisserEssayer();
    coupes.clear();
    await synchroniser(c);
    expect(await c.actionsEnAttente()).toBe(0);
    expect(await p.depense.findUnique({ where: { id: depServeur.id } })).toMatchObject({ statut: "VALIDEE", valideParNom: "Comptable A" });
    expect(Number((await p.stockEmplacement.findUnique({ where: { id: idLigne } })).quantite)).toBe(8);
    const mouvement = await p.mouvementStock.findFirst({ where: { hotelId: A.hotelId, type: "PERTE", pointDeVenteId: bar.id, categorie: "CASSE" } });
    expect(Number(mouvement.quantite)).toBe(2);

    // La caisse, sans connexion, paie : la dépense devient une sortie du livre.
    const k = await ouvrir("A-auth-k42", "K2", { userId: caissier.id, hotelId: A.hotelId, role: "CAISSIER", nom: "Caisse42 A" });
    coupes.add("K2");
    expect((await k.client.listerDepensesEnCours("VALIDEE")).map((d) => d.id)).toContain(depServeur.id);
    await k.client.payerDepense(depServeur.id);
    await laisserEssayer();
    coupes.clear();
    await synchroniser(k);
    expect(await k.actionsEnAttente()).toBe(0);
    const payee = await p.depense.findUnique({ where: { id: depServeur.id } });
    expect(payee).toMatchObject({ statut: "PAYEE", payeeParNom: "Caisse42 A" });
    expect(payee.payeeLe).toBeTruthy();

    // Remise en état pour les scénarios suivants.
    await p.hotel.update({ where: { id: A.hotelId }, data: { caisseCentraleActive: false, seuilApprobationUSD: null } });
    await p.stockEmplacement.deleteMany({ where: { pointDeVenteId: bar.id } });
    await p.produit.update({ where: { id: A.produitId }, data: { stockActuel: { decrement: 8 } } });
    await p.utilisateur.updateMany({ where: { id: { in: [vendeur.id, comptable.id, caissier.id] } }, data: { actif: false } });
  });

  it("lot 4.3 — bons de caisse : deux caisses sans connexion enregistrent chacune une entrée (M-Pesa avec n° de transaction) ; le serveur donne deux numéros BE distincts, le comptable vise hors ligne, le paiement d'une dépense donne un BS", async () => {
    await p.hotel.update({ where: { id: A.hotelId }, data: { caisseCentraleActive: true, prefixeBonEntree: "BE", prefixeBonSortie: "BS", modesPaiement: ["Espèces", "M-Pesa"] } });
    const k1 = await p.utilisateur.create({ data: { hotelId: A.hotelId, nom: "Caisse43a A", role: "CAISSIER", supabaseAuthId: "A-auth-k43a", email: "A-auth-k43a@exemple.test" } });
    const k2 = await p.utilisateur.create({ data: { hotelId: A.hotelId, nom: "Caisse43b A", role: "CAISSIER", supabaseAuthId: "A-auth-k43b", email: "A-auth-k43b@exemple.test" } });
    const comptable = await p.utilisateur.create({ data: { hotelId: A.hotelId, nom: "Comptable43 A", role: "COMPTABLE", supabaseAuthId: "A-auth-c43", email: "A-auth-c43@exemple.test" } });
    const presents = ["PATRON", "RECEPTIONNISTE", "CAFETARIA", "COMPTABLE", "CAISSIER"];
    const organisation = { caisseCentraleActive: true, modesPaiement: ["Espèces", "M-Pesa"] };
    const ouvrir = async (sub: string, dev: string, profil: Record<string, unknown>) => {
      const m = await ouvrirMiroir({ persistance: new PersistanceMemoire(), baseUrl: url, getAccessToken: () => jwt.sign({ sub, dev }, SECRET), utilisateur: () => ({ ...profil, rolesPresents: presents, organisation }) as any });
      appareils.push(m);
      await synchroniser(m);
      return m;
    };
    const a = await ouvrir("A-auth-k43a", "K43A", { userId: k1.id, hotelId: A.hotelId, role: "CAISSIER", nom: "Caisse43a A" });
    const b = await ouvrir("A-auth-k43b", "K43B", { userId: k2.id, hotelId: A.hotelId, role: "CAISSIER", nom: "Caisse43b A" });
    coupes.add("K43A");
    coupes.add("K43B");
    await expect(a.client.creerVersement({ source: "AUTRE", libelle: "Bon43 cartons", recuCDF: 50000, modePaiement: "M-Pesa" })).rejects.toThrow(/numéro de la transaction/);
    const va = await a.client.creerVersement({ source: "AUTRE", libelle: "Bon43 cartons", recuCDF: 50000, modePaiement: "M-Pesa", referencePaiement: "MP-4301" });
    const vb = await b.client.creerVersement({ source: "RECEPTION", libelle: "Bon43 logement", recuUSD: 40 });
    expect(va.numeroBon ?? null).toBeNull();
    await laisserEssayer();
    coupes.clear();
    await synchroniser(a);
    await synchroniser(b);
    expect(await a.actionsEnAttente()).toBe(0);
    expect(await b.actionsEnAttente()).toBe(0);
    const sa = await p.versementCaisse.findUnique({ where: { id: va.id } });
    const sb = await p.versementCaisse.findUnique({ where: { id: vb.id } });
    expect(sa).toMatchObject({ modePaiement: "M-Pesa", referencePaiement: "MP-4301" });
    expect(sa.numeroBon).toMatch(/^BE-\d{4}-\d{4}$/);
    expect(sb.numeroBon).toMatch(/^BE-\d{4}-\d{4}$/);
    expect(sa.numeroBon).not.toBe(sb.numeroBon);
    // L'appareil reçoit le numéro définitif à la synchronisation suivante.
    await synchroniser(a);
    expect((await a.client.listerVersements("RECU")).find((x) => x.id === va.id)?.numeroBon).toBe(sa.numeroBon);

    // Le comptable vise sans connexion ; le caissier ne peut pas viser.
    await expect(a.client.viserVersement(va.id)).rejects.toThrow(/comptable/);
    const c = await ouvrir("A-auth-c43", "C43", { userId: comptable.id, hotelId: A.hotelId, role: "COMPTABLE", nom: "Comptable43 A" });
    coupes.add("C43");
    await c.client.viserVersement(va.id);
    await laisserEssayer();
    coupes.clear();
    await synchroniser(c);
    expect(await c.actionsEnAttente()).toBe(0);
    expect(await p.versementCaisse.findUnique({ where: { id: va.id } })).toMatchObject({ viseParNom: "Comptable43 A" });

    // Une dépense validée, payée sans connexion par M-Pesa à un fournisseur : bon de sortie BS.
    const jour = new Date(Date.now() + 2 * 3_600_000).toISOString().slice(0, 10);
    const dep = await p.depense.create({
      data: { hotelId: A.hotelId, departement: "CAFETERIA", date: new Date(jour), motif: "Bon43 glace", montant: 12, devise: "USD", creeParId: A.userIds.patron, creeParNom: "Vendeur", statut: "VALIDEE", valideParNom: "Comptable43 A", valideLe: new Date() },
    });
    await synchroniser(a);
    coupes.add("K43A");
    await a.client.payerDepense(dep.id, { payeA: "Glacier Kasindi", modePaiement: "M-Pesa", referencePaiement: "MP-4302" });
    await laisserEssayer();
    coupes.clear();
    await synchroniser(a);
    expect(await a.actionsEnAttente()).toBe(0);
    const payee = await p.depense.findUnique({ where: { id: dep.id } });
    expect(payee).toMatchObject({ statut: "PAYEE", payeA: "Glacier Kasindi", modePaiement: "M-Pesa", referencePaiement: "MP-4302" });
    expect(payee.numeroBon).toMatch(/^BS-\d{4}-\d{4}$/);

    // Remise en état pour les scénarios suivants.
    await p.hotel.update({ where: { id: A.hotelId }, data: { caisseCentraleActive: false, modesPaiement: Prisma.DbNull } });
    await p.utilisateur.updateMany({ where: { id: { in: [k1.id, k2.id, comptable.id] } }, data: { actif: false } });
  });

  it("lot 4.4 — la caisse clôture sans connexion avec l'argent juste : le serveur recalcule le même attendu (aucun écart) ; une seconde clôture du jour est refusée", async () => {
    await p.hotel.update({ where: { id: A.hotelId }, data: { caisseCentraleActive: true } });
    const k = await p.utilisateur.create({ data: { hotelId: A.hotelId, nom: "Caisse44 A", role: "CAISSIER", supabaseAuthId: "A-auth-k44", email: "A-auth-k44@exemple.test" } });
    const presents = ["PATRON", "RECEPTIONNISTE", "CAFETARIA", "CAISSIER"];
    const m = await ouvrirMiroir({
      persistance: new PersistanceMemoire(), baseUrl: url, getAccessToken: () => jwt.sign({ sub: "A-auth-k44", dev: "K44" }, SECRET),
      utilisateur: () => ({ userId: k.id, hotelId: A.hotelId, role: "CAISSIER", nom: "Caisse44 A", rolesPresents: presents, organisation: { caisseCentraleActive: true } }) as any,
    });
    appareils.push(m);
    await synchroniser(m);
    await m.client.creerVersement({ source: "AUTRE", libelle: "Clo44 fond de caisse", recuCDF: 100000, recuUSD: 50 });
    await synchroniser(m);
    coupes.add("K44");
    const mouvements = [
      ...mouvementsDesVersements((await m.client.listerVersements()) as any),
      ...sortiesDesDepenses((await m.client.listerDepensesEnCours("PAYEE")) as any),
      ...mouvementsDesClotures((await m.client.listerCloturesCaisse()) as any),
    ];
    const attendu = attenduDeLaCaisse(mouvements, Date.now());
    const c = await m.client.cloturerCaisse({ compteUSD: attendu.USD, compteCDF: attendu.CDF });
    await expect(m.client.cloturerCaisse({ compteUSD: attendu.USD, compteCDF: attendu.CDF })).rejects.toThrow(/déjà clôturée/);
    await laisserEssayer();
    coupes.clear();
    await synchroniser(m);
    expect(await m.actionsEnAttente()).toBe(0);
    const serveur = await p.clotureCaisse.findFirst({ where: { hotelId: A.hotelId, jour: c.jour } });
    expect(serveur).toMatchObject({ clotureParNom: "Caisse44 A" });
    expect([Number(serveur.attenduUSD), Number(serveur.attenduCDF)]).toEqual([attendu.USD, attendu.CDF]);
    expect([Number(serveur.ecartUSD), Number(serveur.ecartCDF)]).toEqual([0, 0]);
    expect(await p.clotureCaisse.count({ where: { hotelId: A.hotelId, jour: c.jour } })).toBe(1);

    await p.hotel.update({ where: { id: A.hotelId }, data: { caisseCentraleActive: false } });
    await p.utilisateur.update({ where: { id: k.id }, data: { actif: false } });
  });

  it("lot 5.1 — vente à crédit sans connexion : le reçu CREDIT et la créance (même identifiant) arrivent au serveur, avec la fiche du client", async () => {
    const caf = await creerAppareil("C51", A, "caf");
    await synchroniser(caf);
    coupes.add("C51");
    const compte = await caf.client.ouvrirCompteCafeteria({ tableOuNom: "Crédit 51" });
    await caf.client.ajouterLigne(compte.id, { sousCompteId: compte.sousComptes[0].id, produitId: A.produitId, quantite: 2 });
    await expect(caf.client.encaisserCompte(compte.id, { mode: "GROUPE", modePaiement: "CREDIT" as any })).rejects.toThrow(/nom et le téléphone/);
    const [vente] = await caf.client.encaisserCompte(compte.id, { mode: "GROUPE", modePaiement: "CREDIT" as any, credit: { nom: "Papa Crédit", telephone: "+243 99 555 1234" } });
    expect(vente.modePaiement).toBe("CREDIT");
    const [locale] = (await caf.client.listerCreances("OUVERTE")).filter((c) => c.venteId === vente.id);
    expect(locale).toMatchObject({ clientNom: "Papa Crédit", clientTelephone: "243995551234", statut: "OUVERTE" });

    await laisserEssayer();
    coupes.clear();
    await synchroniser(caf);
    expect(await caf.actionsEnAttente()).toBe(0);
    const serveur = await p.creance.findUnique({ where: { id: locale.id } });
    expect(serveur).toMatchObject({ hotelId: A.hotelId, clientNom: "Papa Crédit", clientTelephone: "243995551234", statut: "OUVERTE", accordeeParNom: expect.any(String) });
    const recu = await p.venteCafeteria.findUnique({ where: { id: serveur.venteId } });
    expect(recu).toMatchObject({ modePaiement: "CREDIT" });
    expect(recu.numeroRecu).not.toMatch(/^TEMP-/);
    expect(Number(serveur.montantUSD)).toBe(Number(recu.montantTotalUSD));
    expect(await p.clientCredit.count({ where: { hotelId: A.hotelId, telephone: "243995551234" } })).toBe(1);
    // Rien chez l'autre hôtel.
    expect(await p.creance.count({ where: { hotelId: B.hotelId, venteId: serveur.venteId } })).toBe(0);

    // Lot 5.2 : le client revient et paie une partie, sans connexion ; puis le reste, en ligne : la créance est soldée.
    const du = Number(serveur.montantUSD);
    coupes.add("C51");
    const p1 = await caf.client.payerCreance(locale.id, { montantUSD: 1, modePaiement: "CASH" });
    expect(Number(p1.resteUSD)).toBe(du - 1);
    await laisserEssayer();
    coupes.clear();
    await synchroniser(caf);
    expect(await caf.actionsEnAttente()).toBe(0);
    const apres = await p.creance.findUnique({ where: { id: locale.id } });
    expect([Number(apres.payeUSD), apres.statut]).toEqual([1, "OUVERTE"]);
    expect(await p.paiementCreance.findUnique({ where: { id: p1.id } })).toMatchObject({ hotelId: A.hotelId, creanceId: locale.id, modePaiement: "CASH" });
    await expect(caf.client.payerCreance(locale.id, { montantUSD: du, modePaiement: "CASH" })).rejects.toThrow(/ne doit plus que/);
    await caf.client.payerCreance(locale.id, { montantUSD: du - 1, modePaiement: "MOBILE_MONEY", referencePaiement: "MP-51" });
    await synchroniser(caf);
    expect(await p.creance.findUnique({ where: { id: locale.id } })).toMatchObject({ statut: "SOLDEE" });
    expect(await p.paiementCreance.count({ where: { creanceId: locale.id } })).toBe(2);
  });

  it("lot 6.1 — le comptoir commande un plat ; la cuisine (rôle Restaurant) le voit, le prépare et le dit prêt sans connexion : le serveur suit et prévient le comptoir", async () => {
    const caf = await creerAppareil("C61", A, "caf");
    await synchroniser(caf);
    const compte = await caf.client.ouvrirCompteCafeteria({ tableOuNom: "Table cuisine 61" });
    const ligne = await caf.client.ajouterLigne(compte.id, { sousCompteId: compte.sousComptes[0].id, produitId: A.platId, quantite: 2 });
    expect(ligne.statut).toBe("EN_ATTENTE");
    await synchroniser(caf);

    const cuisinier = await p.utilisateur.create({ data: { hotelId: A.hotelId, nom: "Cuisinier A", role: "RESTAURANT", supabaseAuthId: "A-auth-cuis", email: "A-auth-cuis@exemple.test" } });
    const cuisine = await ouvrirMiroir({
      persistance: new PersistanceMemoire(), baseUrl: url, getAccessToken: () => jwt.sign({ sub: "A-auth-cuis", dev: "K61" }, SECRET),
      utilisateur: () => ({ userId: cuisinier.id, hotelId: A.hotelId, role: "RESTAURANT", nom: "Cuisinier A", cuisineActivee: true }) as any,
    });
    appareils.push(cuisine);
    await synchroniser(cuisine);
    const file = (await cuisine.client.lignesPourCuisine()) as { compteId: string; lignes: { id: string }[] }[];
    expect(file.find((g) => g.compteId === compte.id)?.lignes.map((l) => l.id)).toContain(ligne.id);

    coupes.add("K61");
    await cuisine.client.majStatutLigne(ligne.id, "EN_PREPARATION" as any);
    await cuisine.client.majStatutLigne(ligne.id, "PRET" as any);
    await laisserEssayer();
    coupes.clear();
    await synchroniser(cuisine);
    expect(await cuisine.actionsEnAttente()).toBe(0);
    expect(await p.ligneCommande.findUnique({ where: { id: ligne.id } })).toMatchObject({ statut: "PRET", pretA: expect.any(Date) });
    await new Promise((r) => setTimeout(r, 100)); // les notifications partent sans bloquer l'action
    expect(await p.notification.count({ where: { hotelId: A.hotelId, type: "COMMANDE_CUISINE", roles: { has: "RESTAURANT" } } })).toBeGreaterThan(0);
    expect(await p.notification.findFirst({ where: { hotelId: A.hotelId, cleDedup: `plat-pret:${ligne.id}` } })).toMatchObject({ type: "PLAT_PRET", roles: ["CAFETARIA"] });
    expect(await p.notification.count({ where: { hotelId: B.hotelId, cleDedup: `plat-pret:${ligne.id}` } })).toBe(0);
    await p.utilisateur.update({ where: { id: cuisinier.id }, data: { actif: false } });
  });

  it("lot 6.2 — le restaurant achète 12,5 kg de poulet sans connexion : le stock du restaurant monte sur le serveur, le comptable est prévenu ; le poulet ne se vend pas", async () => {
    const resto = await p.pointDeVente.create({ data: { hotelId: A.hotelId, nom: "Restaurant 62-A", type: "RESTAURANT" } });
    const poulet = await p.produit.create({ data: { hotelId: A.hotelId, nom: "Poulet 62-A", categorie: "Viandes", prix: 0, devise: "USD", typeProduit: "MATIERE", unite: "kg" } });
    const chef = await p.utilisateur.create({ data: { hotelId: A.hotelId, nom: "Chef A", role: "RESTAURANT", supabaseAuthId: "A-auth-chef", email: "A-auth-chef@exemple.test", pointDeVenteId: resto.id } });
    const m = await ouvrirMiroir({
      persistance: new PersistanceMemoire(), baseUrl: url, getAccessToken: () => jwt.sign({ sub: "A-auth-chef", dev: "K62" }, SECRET),
      utilisateur: () => ({ userId: chef.id, hotelId: A.hotelId, role: "RESTAURANT", nom: "Chef A", pointDeVenteId: resto.id }) as any,
    });
    appareils.push(m);
    await synchroniser(m);
    coupes.add("K62");
    const achat = await m.client.creerLivraison({ pointDeVenteId: resto.id, lignes: [{ produitId: poulet.id, quantite: 12.5, prixAchatUnitaire: 4 }] });
    await expect(m.client.creerLivraison({ pointDeVenteId: A.pointDeVenteId, lignes: [{ produitId: poulet.id, quantite: 1 }] })).rejects.toThrow(/achats livrés chez lui/);
    await laisserEssayer();
    coupes.clear();
    await synchroniser(m);
    expect(await m.actionsEnAttente()).toBe(0);
    expect(await p.livraisonStock.findUnique({ where: { id: achat.id } })).toMatchObject({ hotelId: A.hotelId, pointDeVenteId: resto.id, statut: "ENREGISTREE", creeParNom: "Chef A" });
    expect(Number((await p.stockEmplacement.findUnique({ where: { id: `${poulet.id}:${resto.id}` } })).quantite)).toBe(12.5);
    expect(Number((await p.produit.findUnique({ where: { id: poulet.id } })).stockActuel)).toBe(12.5);

    // Le comptoir ne peut pas vendre une matière, ni en ligne ni hors ligne.
    const caf = await creerAppareil("C62", A, "caf");
    await synchroniser(caf);
    const compte = await caf.client.ouvrirCompteCafeteria({ tableOuNom: "Table 62" });
    await expect(caf.client.ajouterLigne(compte.id, { sousCompteId: compte.sousComptes[0].id, produitId: poulet.id, quantite: 1 })).rejects.toThrow(/ne se vend pas/);
    await p.utilisateur.update({ where: { id: chef.id }, data: { actif: false } });
  });

  it("lot 6.3 — deux poulets braisés commandés sans connexion : la fiche technique retire 0,5 kg de poulet à la cuisine sur le serveur ; le compte annulé le rend", async () => {
    const poulet = await p.produit.create({ data: { hotelId: A.hotelId, nom: "Poulet 63-A", categorie: "Viandes", prix: 0, devise: "USD", typeProduit: "MATIERE", unite: "kg" } });
    const plat = await p.produit.create({
      data: { hotelId: A.hotelId, nom: "Poulet braisé 63-A", categorie: "Plats", prix: 8, devise: "USD", typeProduit: "PLAT", recette: [{ produitId: poulet.id, quantite: 0.25 }] },
    });
    const caf = await creerAppareil("C63", A, "caf");
    await synchroniser(caf);
    coupes.add("C63");
    const compte = await caf.client.ouvrirCompteCafeteria({ tableOuNom: "Table 63" });
    await caf.client.ajouterLigne(compte.id, { sousCompteId: compte.sousComptes[0].id, produitId: plat.id, quantite: 2 });
    await laisserEssayer();
    coupes.clear();
    await synchroniser(caf);
    expect(await caf.actionsEnAttente()).toBe(0);
    // Négatif permis : la cuisine a cuisiné ; l'écart se verra au comptage de la fermeture.
    expect(Number((await p.produit.findUnique({ where: { id: poulet.id } })).stockActuel)).toBe(-0.5);
    expect(await p.mouvementStock.findFirst({ where: { produitId: poulet.id, type: "SORTIE_VENTE" } })).toMatchObject({ motif: "Fiche technique : Poulet braisé 63-A × 2" });

    await caf.client.annulerCompteCafeteria(compte.id, "mauvaise table");
    await synchroniser(caf);
    expect(Number((await p.produit.findUnique({ where: { id: poulet.id } })).stockActuel)).toBe(0);
  });

  it("deux changements d'état d'une chambre faits hors ligne, l'un sur l'autre : aucun faux conflit", async () => {
    const recep = await creerAppareil("R6", A, "recep");
    await synchroniser(recep);
    const chambre = (await recep.client.listerChambres()).find((c) => c.numero === "101")!;
    coupes.add("R6");
    await recep.client.modifierStatutChambre(chambre.id, "NETTOYAGE");
    await recep.client.modifierStatutChambre(chambre.id, "LIBRE");
    await laisserEssayer();
    coupes.clear();
    await synchroniser(recep);
    expect(recep.moteur.etatActuel().conflits).toBe(0);
    expect((await p.chambre.findUnique({ where: { id: chambre.id } })).statut).toBe("LIBRE");
  });

  it("deux postes modifient la même chambre : le second voit un conflit et peut garder la version du serveur", async () => {
    const r1 = await creerAppareil("R7", A, "recep");
    const r2 = await creerAppareil("R8", A, "recep");
    await synchroniser(r1); await synchroniser(r2);
    const chambre = (await r1.client.listerChambres()).find((c) => c.numero === "102")!;
    coupes.add("R7"); coupes.add("R8");
    await r1.client.modifierStatutChambre(chambre.id, "NETTOYAGE");
    await r2.client.modifierStatutChambre(chambre.id, "OCCUPEE");
    await laisserEssayer();
    coupes.clear();
    await synchroniser(r1);
    await r2.moteur.forcerSynchronisation();
    expect(r2.moteur.etatActuel().conflits).toBe(1);
    const [conflit] = await r2.moteur.listerConflits();
    await r2.moteur.resoudreConflitGarderServeur(conflit.id, conflit.entiteType, conflit.donneesServeur);
    expect(r2.moteur.etatActuel().conflits).toBe(0);
    expect((await r2.client.listerChambres()).find((c) => c.id === chambre.id)!.statut).toBe("NETTOYAGE");
  });

  it("un élément supprimé par le patron disparaît de l'autre poste à la synchro suivante", async () => {
    const recep = await creerAppareil("R9", A, "recep");
    await synchroniser(recep);
    const jetable = await p.chambre.create({ data: { hotelId: A.hotelId, numero: "SUPPR", type: "Std", prixParNuit: 1, devise: "USD" } });
    await synchroniser(recep);
    expect((await recep.client.listerChambres()).some((c) => c.numero === "SUPPR")).toBe(true);
    const patron = await creerAppareil("P1", A, "patron");
    await synchroniser(patron);
    await patron.client.supprimerChambre(jetable.id); // action réservée à la connexion
    await synchroniser(recep);
    expect((await recep.client.listerChambres()).some((c) => c.numero === "SUPPR")).toBe(false);
  });

  it("client arrivé, hors ligne : l'acompte ne monte plus ; « Encaisser le séjour » sans check-out fige le séjour — mêmes règles que le serveur", async () => {
    const chambre = await p.chambre.create({ data: { hotelId: A.hotelId, numero: "601", type: "Std", prixParNuit: 45, devise: "USD" } });
    const recep = await creerAppareil("R6", A, "recep");
    await synchroniser(recep);
    coupes.add("R6");
    const resa = await recep.client.creerReservation({
      chambreId: chambre.id, client: { nom: "Paul Arrivé", telephone: "+243810000061" }, dateArrivee: iso(-0.2), dateDepart: iso(2.8), acompte: 45, installerImmediatement: true,
    } as any);
    expect(resa.statut).toBe("EN_COURS");
    await expect(recep.client.modifierReservation(resa.id, { acompte: 135 } as any)).rejects.toMatchObject({ statusCode: 409, message: MESSAGE_ACOMPTE_APRES_ARRIVEE });
    const facture = await recep.client.creerFacture({ reservationId: resa.id, modePaiement: "CASH" as any });
    expect(Number(facture.montantTotalUSD)).toBe(90);
    await expect(recep.client.modifierReservation(resa.id, { dateDepart: iso(3.8) } as any)).rejects.toMatchObject({ statusCode: 409, message: MESSAGE_SEJOUR_DEJA_REGLE });
    coupes.delete("R6");
    await synchroniser(recep);
    expect(recep.moteur.etatActuel().echecsDefinitifs).toBe(0);
    const serveur = await p.reservation.findFirst({ where: { hotelId: A.hotelId, client: { nom: "Paul Arrivé" } }, include: { facture: true } });
    expect(serveur.statut).toBe("EN_COURS"); // encaissé, le client garde sa chambre
    expect(Number(serveur.facture.montantTotalUSD)).toBe(90);
    await recep.client.checkOut(serveur.id);
    await synchroniser(recep);
    expect((await p.reservation.findUnique({ where: { id: serveur.id } })).statut).toBe("TERMINEE");
  });

  it("en ligne, le reçu à imprimer attend son numéro définitif (plus « établi hors connexion » quand le réseau est là)", async () => {
    const chambre = await p.chambre.create({ data: { hotelId: A.hotelId, numero: "602", type: "Std", prixParNuit: 30, devise: "USD" } });
    const recep = await creerAppareil("R7", A, "recep");
    await synchroniser(recep);
    const resa = await recep.client.creerReservation({
      chambreId: chambre.id, client: { nom: "Ali En-ligne", telephone: "+243810000062" }, dateArrivee: iso(-0.2), dateDepart: iso(0.8), installerImmediatement: true,
    } as any);
    const facture = await recep.client.creerFacture({ reservationId: resa.id, modePaiement: "CASH" as any });
    expect(facture.numeroRecu).toMatch(/^TEMP-/); // écrit d'abord sur l'appareil, même en ligne
    const definitive = await attendreNumeroDefinitif(
      facture,
      async () => retrouverRecu(facture, await recep.client.listerFactures()),
      () => recep.moteur.forcerSynchronisation(),
      { enLigne: true, delaiMs: 10_000, pauseMs: 50 }
    );
    expect(definitive.numeroRecu).toMatch(/^REC-\d{8}-\d{4}$/);
  });

  it("une action en ligne uniquement échoue proprement hors connexion, sans rien casser", async () => {
    const patron = await creerAppareil("P2", A, "patron");
    await synchroniser(patron);
    coupes.add("P2");
    await expect(patron.client.listerUtilisateurs()).rejects.toMatchObject({ statusCode: 0 });
    await expect(patron.client.supprimerChambre(A.chambreId)).rejects.toBeInstanceOf(ErreurApi);
    expect((await patron.client.listerChambres()).length).toBeGreaterThan(0); // la lecture locale continue
    coupes.clear();
  });

  it("le patron (qui n'opère pas) est refusé immédiatement sur l'appareil, comme par le serveur", async () => {
    const patron = await creerAppareil("P3", A, "patron");
    await synchroniser(patron);
    await expect(patron.client.checkIn(A.reservationId)).rejects.toThrow(/patron ne réalise pas/);
  });

  it("un appareil de l'hôtel B ne voit jamais les données de A, même après plusieurs synchronisations", async () => {
    const b = await creerAppareil("RB", B, "recep");
    await synchroniser(b); await synchroniser(b);
    const tout = JSON.stringify([await b.client.listerChambres(), await b.client.listerReservations(), await b.client.listerClients(), await b.client.listerFactures()]);
    expect(tout).not.toContain(A.chambreId);
    expect(tout).not.toContain("Marie Hors-ligne");
    expect(tout).not.toContain("Client-A");
  });
});

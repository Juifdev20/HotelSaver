import * as React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ErreurApi, demanderReinitialisationMotDePasse, inscrireHotel, lireConditionsUtilisation } from "@hotel-chicago/api-client";
import type { ClientApi } from "@hotel-chicago/api-client";
import { ouvrirMiroir, supprimerBaseIndexedDb, type GestionnaireSession, type Miroir } from "@hotel-chicago/miroir-local";
import type { EtatSync } from "@hotel-chicago/sync-engine";
import { LIBELLE_ROLE, Role, peutOperer } from "@hotel-chicago/types";
import type { InscriptionHotelPayload, LienNotification, NotificationApp, ProfilConnecte } from "@hotel-chicago/types";
import type { ConfigurationApp } from "../../main/config-store";
import { IdPage, libellePage, sectionsPourRole } from "./navigation";
import { lienDeNotification, useNotifications } from "./useNotifications";
import type { LienApp } from "./useNotifications";
import { FONCTION_PAR_PAGE, fonctionOuverte, pageOuverte } from "./fonctions";
import { surveillerFonctionsRefusees } from "./client-surveille";
import { Coquille } from "./layout/Coquille";
import { EcranConnexion } from "./screens/EcranConnexion";
import { EcranInscription } from "./screens/EcranInscription";
import { consommerPayerMaintenant, memoriserPayerMaintenant } from "./payerMaintenant";
import { EcranChambres } from "./screens/EcranChambres";
import { EcranReservations } from "./screens/EcranReservations";
import { EcranJourneeReception } from "./screens/EcranJourneeReception";
import { EcranClients } from "./screens/EcranClients";
import { EcranFacturation } from "./screens/EcranFacturation";
import { EcranImprimante } from "./screens/EcranImprimante";
import { EcranParametres, GestionTauxChange } from "./screens/EcranParametres";
import { actualiserEtatAbonnement, resumerAbonnement } from "@hotel-chicago/regles";
import { EcranTableauDeBord } from "./screens/EcranTableauDeBord";
import { EcranUtilisateurs } from "./screens/EcranUtilisateurs";
import { EcranSiteHotel } from "./screens/EcranSiteHotel";
import { EcranVente } from "./screens/EcranVente";
import { EnCours } from "./screens/EnCours";
import { EcranCuisine } from "./screens/EcranCuisine";
import { FournisseurVente, useVente } from "./vente/ContexteVente";
import { EcranComptesOuverts } from "./screens/EcranComptesOuverts";
import { EcranCompteCafeteria } from "./screens/EcranCompteCafeteria";
import { EcranFournisseurs } from "./screens/EcranFournisseurs";
import { EcranEspaces } from "./screens/EcranEspaces";
import { EcranApprovisionnement } from "./screens/EcranApprovisionnement";
import { EcranTableauMagasin } from "./screens/EcranTableauMagasin";
import { EcranFermetureJournee } from "./screens/EcranFermetureJournee";
import { EcranSuiviComptoirs } from "./screens/EcranSuiviComptoirs";
import { EcranCaisseCentrale } from "./screens/EcranCaisseCentrale";
import { EcranCredits } from "./screens/EcranCredits";
import { EcranValidations } from "./screens/EcranValidations";
import { EcranPertes } from "./screens/EcranPertes";
import { EcranMenu } from "./screens/EcranMenu";
import { EcranStock } from "./screens/EcranStock";
import { EcranRapports } from "./screens/EcranRapports";
import { EcranGuides } from "./screens/EcranGuides";
import { EcranDepenses } from "./screens/EcranDepenses";
import { EcranBientot } from "./screens/EcranBientot";
import { EcranSynchronisation } from "./screens/EcranSynchronisation";
import { EcranAbonnement } from "./screens/EcranAbonnement";
import { EcranAbonnementBloque } from "./screens/EcranAbonnementBloque";
import { EcranRemboursements } from "./screens/EcranRemboursements";
import { FonctionNonIncluse } from "./components/FonctionNonIncluse";
import { BandeauAbonnement } from "./components/BandeauAbonnement";
import { BandeauMiseAJour } from "./miseajour/BandeauMiseAJour";
import { IndicateurSynchro } from "./hors-ligne/IndicateurSynchro";
import { creerGestionnaireSession } from "./hors-ligne/session";
import { ouvrirPersistanceHotel, purgerAncienHotel, nomBaseHotel } from "./hors-ligne/bases-locales";
import { identifiantAppareil } from "./identifiantAppareil";

type Ecran = "chargement" | "connexion" | "inscription" | "application";

const CLE_THEME = "hotel-chicago:theme-sombre";

function themeSombrePrefere(): boolean {
  try {
    const choisi = localStorage.getItem(CLE_THEME);
    if (choisi !== null) return choisi === "true"; // choix explicite de l'utilisateur
    // Pas de choix : le thème du système (Windows en mode sombre → application sombre).
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
  } catch {
    return false;
  }
}

/** 404 sur /auth/me = l'adresse répond, mais ce n'est pas le serveur de l'hôtel (ex. un autre projet sur le même port). */
function messageErreurProfil(erreur: Error): string {
  if (erreur instanceof ErreurApi && erreur.statusCode === 404) {
    return "Le serveur HotelSaver est momentanément indisponible. Réessayez dans un instant.";
  }
  return erreur.message;
}

const LIBELLE_ROLE_COMPTE: Record<Role, string> = LIBELLE_ROLE;

export function App() {
  const [configuration, setConfiguration] = useState<ConfigurationApp | null>(null);
  const [miroir, setMiroir] = useState<Miroir | null>(null);
  const [etatSync, setEtatSync] = useState<EtatSync | null>(null);
  /** Session ouverte sans Internet (mot de passe vérifié sur l'appareil) ; repasse à false dès que le serveur est retrouvé. */
  const [modeHorsLigne, setModeHorsLigne] = useState(false);
  const [joursRestants, setJoursRestants] = useState<number | null>(null);
  const [utilisateur, setUtilisateur] = useState<ProfilConnecte | null>(null);
  // Changement de compte du patron (12/11/2026) : « visite » du compte d'un employé, en mémoire seulement (le gestionnaire de session ne
  // l'enregistre pas : au prochain lancement on retrouve le patron).
  const [visite, setVisite] = useState<{ id: string; nom: string; role: Role; patronNom: string } | null>(null);
  const [comptes, setComptes] = useState<{ id: string; nom: string; role: Role }[]>([]);
  const [versionComptes, setVersionComptes] = useState(0);
  // Confirmation complète 4 secondes après le changement de compte, puis le repère discret de l'en-tête (anneau + bouton « Mon compte ») prend le relais.
  const [bandeauVisiteOuvert, setBandeauVisiteOuvert] = useState(false);
  const idVisite = visite?.id ?? null;
  useEffect(() => {
    if (!idVisite) {
      setBandeauVisiteOuvert(false);
      return;
    }
    setBandeauVisiteOuvert(true);
    const minuteur = setTimeout(() => setBandeauVisiteOuvert(false), 4000);
    return () => clearTimeout(minuteur);
  }, [idVisite]);
  const gestionnaire = useRef<GestionnaireSession | null>(null);
  const profilRef = useRef<ProfilConnecte | null>(null);
  profilRef.current = utilisateur;
  const demarrageFait = useRef(false);
  const [ecran, setEcran] = useState<Ecran>("chargement");
  const [page, setPage] = useState<IdPage>("tableau-de-bord");
  const [rechercheChambres, setRechercheChambres] = useState("");
  // Compte cafétaria actuellement ouvert en détail depuis "Caisse" ou
  // "Comptes ouverts" (les deux mènent au même écran de détail) — remis à
  // zéro à chaque navigation pour ne jamais montrer un détail périmé en
  // revenant sur l'une de ces deux pages (voir naviguer() plus bas).
  const [compteCafeteriaOuvert, setCompteCafeteriaOuvert] = useState<string | null>(null);
  // Compte ouvert par « Vente rapide » : l'ajout s'ouvre directement, scanner prêt.
  // Séjour à ouvrir directement dans l'écran Facturation (deep-link depuis
  // Réservations ou Arrivées et départs) — remis à zéro par naviguer().
  const [reservationAFacturer, setReservationAFacturer] = useState<string | null>(null);
  /** false : « Encaisser le séjour maintenant » (la facture sans le check-out). */
  const [facturationAvecCheckOut, setFacturationAvecCheckOut] = useState(true);
  // Réservation à ouvrir directement dans Réservations (clic sur une notification) — remise à zéro par naviguer().
  const [reservationAOuvrir, setReservationAOuvrir] = useState<string | null>(null);
  // « Enregistrer une arrivée » depuis une chambre (chambreId vide = aucune chambre choisie).
  const [arriveeAEnregistrer, setArriveeAEnregistrer] = useState<{ chambreId: string } | null>(null);
  // Écran dont le serveur vient de refuser une route (403 FONCTION_NON_INCLUSE) : le panneau « fonction non incluse » le remplace.
  const [pageRefusee, setPageRefusee] = useState<IdPage | null>(null);
  const pageRef = useRef<IdPage>("tableau-de-bord");
  pageRef.current = page;
  // Nombre de remboursements d'acompte à décider (pastille de la navigation, patron seulement).
  const [nbRemboursements, setNbRemboursements] = useState(0);
  const [erreurConnexion, setErreurConnexion] = useState<string | null>(null);
  const [connexionEnCours, setConnexionEnCours] = useState(false);
  // Pré-remplissage / message de la connexion (après une inscription, ou un lien « Ouvrir l'application »).
  /** Numéro (ou e-mail d'un ancien compte) à pré-remplir à l'écran de connexion. */
  const [identifiantPreRempli, setIdentifiantPreRempli] = useState<string | undefined>(undefined);
  const [messageConnexion, setMessageConnexion] = useState<string | null>(null);
  const [erreurInscription, setErreurInscription] = useState<string | null>(null);
  const [inscriptionEnCours, setInscriptionEnCours] = useState(false);
  const [themeSombre, setThemeSombre] = useState(themeSombrePrefere);

  useEffect(() => {
    document.documentElement.dataset.theme = themeSombre ? "dark" : "light";
    try {
      localStorage.setItem(CLE_THEME, String(themeSombre));
    } catch {
      // Stockage indisponible (ex. contexte de test) : le thème reste actif
      // pour la session en cours, simplement pas mémorisé pour la prochaine.
    }
  }, [themeSombre]);

  /** Ouvre l'application pour ce profil : base locale de CET hôtel, moteur de synchronisation, puis l'écran principal. */
  const ouvrirApplication = useCallback(
    async (config: ConfigurationApp, profil: ProfilConnecte, hors: boolean, restants: number | null) => {
      const g = gestionnaire.current;
      if (!g) return;
      const nom = nomBaseHotel(profil.hotelId);
      void purgerAncienHotel(profil.hotelId);
      const m = await ouvrirMiroir({
        persistance: await ouvrirPersistanceHotel(nom),
        baseUrl: config.apiUrl,
        getAccessToken: () => g.accessToken(),
        utilisateur: () => profilRef.current ?? profil,
      });
      m.moteur.onChangement((etat) => {
        setEtatSync(etat);
      });
      m.moteur.demarrer();
      setMiroir((ancien) => {
        ancien?.fermer();
        return m;
      });
      setUtilisateur(profil);
      setModeHorsLigne(hors);
      setJoursRestants(restants);
      // Le patron a choisi « payer maintenant » à l'inscription : on lui ouvre directement l'écran de paiement (une seule fois).
      if (!hors && profil.role === Role.PATRON && consommerPayerMaintenant()) setPage("abonnement");
      setEcran("application");
    },
    []
  );

  // Au démarrage : charge la configuration, puis reprend la session mémorisée — avec Internet (jeton renouvelé) comme sans
  // (profil mémorisé, dans la durée de grâce).
  useEffect(() => {
    if (demarrageFait.current) return;
    demarrageFait.current = true;
    window.hotelChicago.lireConfiguration().then(async (config) => {
      setConfiguration(config);
      const g = creerGestionnaireSession(config);
      gestionnaire.current = g;
      try {
        const resultat = await g.demarrer();
        if (resultat.etat === "connecte") {
          await ouvrirApplication(config, resultat.profil, resultat.mode === "hors-ligne", resultat.mode === "hors-ligne" ? resultat.acces.joursRestants : null);
          return;
        }
        if (resultat.email) setIdentifiantPreRempli(resultat.email);
        if (resultat.message) setMessageConnexion(resultat.message);
        else if (resultat.verrou) setMessageConnexion("Pour protéger vos données, retapez votre mot de passe.");
      } catch {
        // Base locale illisible ou erreur imprévue : retour à l'écran de connexion, sans bloquer.
      }
      setEcran("connexion");
    });
  }, [ouvrirApplication]);

  // Lien profond « Ouvrir l'application » du site web (hotelsaver://connexion?email=…) : gardé en
  // attente puis appliqué dès que l'écran de départ est connu, pour que la logique de démarrage
  // (reconnexion silencieuse) ne l'écrase pas. Déjà connecté : ignoré.
  const lienEnAttente = useRef<string | null>(null);
  const [lienRecu, setLienRecu] = useState(0);

  useEffect(() => {
    const signaler = (url: string | null) => {
      if (!url) return;
      lienEnAttente.current = url;
      setLienRecu((n) => n + 1);
    };
    void window.hotelChicago.lireLienEnAttente().then(signaler);
    return window.hotelChicago.surLienOuvert(signaler);
  }, []);

  useEffect(() => {
    const url = lienEnAttente.current;
    if (!url || ecran === "chargement") return;
    lienEnAttente.current = null;
    const m = /^hotelsaver:\/\/connexion(?:\?(.*))?$/i.exec(url);
    if (!m || ecran === "application") return;
    const parametres = new URLSearchParams(m[1] ?? "");
    setIdentifiantPreRempli(parametres.get("telephone") ?? parametres.get("email") ?? undefined);
    setMessageConnexion("Connectez-vous avec le compte que vous venez de créer.");
    setErreurConnexion(null);
    setEcran("connexion");
  }, [lienRecu, ecran]);

  // L'application ne parle au serveur que par la base locale (lectures instantanées, écritures mises en file) : le « client » des écrans est
  // celui du miroir. Le jeton, lui, est lu à chaque requête auprès du gestionnaire de session (renouvelé sans recréer le client).
  // Il est enveloppé pour repérer un refus « fonction non incluse » du serveur (voir client-surveille.ts) et réagir tout de suite.
  const rafraichirProfilRef = useRef<() => void>(() => undefined);
  const retourMonCompteRef = useRef<() => Promise<void>>(async () => undefined);
  const client: ClientApi | null = useMemo(
    () =>
      miroir
        ? surveillerFonctionsRefusees(
            miroir.client,
            () => pageRef.current,
            (pageDeLAppel) => {
              if (pageDeLAppel in FONCTION_PAR_PAGE) setPageRefusee(pageDeLAppel);
              rafraichirProfilRef.current();
            }
          )
        : null,
    [miroir]
  );
  // Les écrans d'encaissement attendent le numéro définitif d'un reçu (en ligne) avant de l'imprimer.
  const synchronisationEcran = useMemo(
    () => (miroir ? { forcer: () => miroir.moteur.forcerSynchronisation(), enLigne: () => miroir.moteur.etatActuel().enLigne } : undefined),
    [miroir]
  );

  // Application laissée ouverte toute la journée : on renouvelle le jeton avant son expiration, on retrouve le serveur après une
  // coupure (session ouverte hors ligne), on avance l'horloge de référence et on surveille la durée de grâce.
  useEffect(() => {
    if (!miroir || !configuration) return;
    const entretenir = async () => {
      const g = gestionnaire.current;
      if (!g) return;
      try {
        const retour = await g.entretenir();
        if (retour.visiteTerminee) {
          void retourMonCompteRef.current().catch(() => undefined);
          return;
        }
        if (retour.profil) {
          setUtilisateur((courant) => (JSON.stringify(courant) === JSON.stringify(retour.profil) ? courant : retour.profil!));
        }
        if (retour.mode === "en-ligne") {
          setModeHorsLigne(false);
          setJoursRestants(null);
        } else {
          const decision = await g.persisterHorloge();
          if (decision?.autorise) setJoursRestants(decision.joursRestants);
          else if (decision && !decision.autorise) {
            // Durée de grâce dépassée (ou licence suspendue) alors que l'application est restée ouverte : l'accès s'arrête, comme au
            // lancement. Rien n'est perdu : les données et les actions non envoyées restent sur l'ordinateur.
            setJoursRestants(0);
            void verrouillerRef.current(decision.message);
          }
        }
      } catch {
        // Réessai au prochain passage.
      }
    };
    void entretenir();
    const minuteur = setInterval(() => void entretenir(), 60 * 1000);
    // Retour du réseau (ou de l'attention de l'utilisateur) : on retrouve le serveur et on envoie tout de suite, sans attendre le prochain passage.
    const surRetour = () => void entretenir().then(() => miroir.moteur.forcerSynchronisation()).catch(() => undefined);
    window.addEventListener("online", surRetour);
    window.addEventListener("focus", surRetour);
    return () => {
      clearInterval(minuteur);
      window.removeEventListener("online", surRetour);
      window.removeEventListener("focus", surRetour);
    };
  }, [miroir, configuration]);

  // Une synchronisation réussie prouve que le serveur répond : la durée de grâce hors ligne repart de maintenant (heure du serveur).
  const derniereSyncVue = useRef<string | null>(null);
  useEffect(() => {
    const quand = etatSync?.derniereSyncReussieLe ?? null;
    if (!quand || quand === derniereSyncVue.current) return;
    derniereSyncVue.current = quand;
    void gestionnaire.current?.confirmerContact(etatSync?.decalageHorlogeMs ?? 0);
  }, [etatSync?.derniereSyncReussieLe, etatSync?.decalageHorlogeMs]);

  /** Clic sur une notification (cloche ou notification Windows) → l'écran concerné, si mon rôle y a droit. */
  const ouvrirLien = (lien: LienApp) => {
    if (!utilisateur) return;
    // Les droits du RÔLE décident si le lien est suivi ; une fonction non incluse dans la formule, elle, mène au panneau « non incluse »
    // (on n'envoie pas l'utilisateur ailleurs sans explication).
    const autorisees = sectionsPourRole(utilisateur.role, peutOperer(utilisateur), utilisateur.cuisineActivee === true).flatMap((section) => section.entrees.map((entree) => entree.id as string));
    // Anciennes pages devenues onglets (Cuisine, Retrait commande, Inventaire) : leurs liens restent valides.
    if (autorisees.includes("comptes-ouverts")) autorisees.push("retrait-commande", ...(utilisateur.cuisineActivee === true ? ["cuisine"] : []));
    if (autorisees.includes("stock")) autorisees.push("inventaire");
    setReservationAFacturer(null);
    setPageRefusee(null);
    setReservationAOuvrir(lien.ecran === "reservations" && lien.id && autorisees.includes("reservations") ? lien.id : null);
    // Un lien « comptes-ouverts » porte l'id du compte : on ouvre le détail
    // directement (notification commande web) plutôt que la liste.
    if (lien.ecran === "comptes-ouverts" && lien.id && autorisees.includes("comptes-ouverts")) {
      setCompteCafeteriaOuvert(lien.id);
      setPage("comptes-ouverts");
      return;
    }
    setCompteCafeteriaOuvert(null);
    // « arrivees-departs » (anciennes notifications) mène à Séjours › Aujourd'hui.
    const ecranLien = lien.ecran === "arrivees-departs" ? "reservations" : lien.ecran;
    const cible = autorisees.includes(ecranLien) ? (ecranLien as IdPage) : "tableau-de-bord";
    setPage(cible);
  };
  const naviguerRef = useRef<(page: IdPage) => void>(() => undefined);
  naviguerRef.current = naviguer; // fonction déclarée plus bas (hissée) : toujours la version du dernier rendu
  const lienRef = useRef(ouvrirLien);
  lienRef.current = ouvrirLien;
  // Clic sur la notification Windows « nouvelle version » : ouvre Paramètres, où se trouve la mise à jour.
  useEffect(() => {
    if (ecran !== "application") return;
    return window.hotelChicago.miseAJour.surOuverture(() => naviguerRef.current("parametres"));
  }, [ecran]);
  // Abonnement : l'écran « expiré » remplace l'application UNIQUEMENT si le serveur l'a dit (profil relu en ligne avec `bloque`, ou une
  // synchronisation refusée en 402). Un profil mémorisé et ancien, ouvert sans Internet, ne bloque jamais : il n'affiche qu'un bandeau.
  const abonnementBloque = ecran === "application" && !modeHorsLigne && (utilisateur?.abonnement?.bloque === true || etatSync?.abonnementBloque === true);
  const centre = useNotifications(ecran === "application" && !abonnementBloque ? client : null, (lien) => lienRef.current(lien), utilisateur?.userId);
  const ouvrirNotification = (notification: NotificationApp) => {
    void centre.marquerLue(notification.id);
    ouvrirLien(lienDeNotification(notification));
  };

  // Remboursements à décider : lus à l'ouverture, au retour de focus, toutes les minutes et dès qu'une notification « à rembourser » arrive.
  const voitRemboursements = ecran === "application" && !abonnementBloque && !modeHorsLigne && utilisateur?.role === Role.PATRON && fonctionOuverte(utilisateur, "RECEPTION");
  const rafraichirRemboursements = useCallback(() => {
    if (!client || !voitRemboursements) return;
    client
      .nombreRemboursementsAFaire()
      .then(setNbRemboursements)
      .catch(() => undefined);
  }, [client, voitRemboursements]);
  const marqueRemboursements = centre.notifications
    .filter((n) => n.type === "REMBOURSEMENT_A_FAIRE")
    .map((n) => n.id)
    .join(",");
  useEffect(() => {
    if (!voitRemboursements) {
      setNbRemboursements(0);
      return;
    }
    rafraichirRemboursements();
    const minuteur = setInterval(rafraichirRemboursements, 60_000);
    window.addEventListener("focus", rafraichirRemboursements);
    return () => {
      clearInterval(minuteur);
      window.removeEventListener("focus", rafraichirRemboursements);
    };
  }, [voitRemboursements, rafraichirRemboursements]);
  useEffect(() => {
    if (marqueRemboursements) rafraichirRemboursements();
  }, [marqueRemboursements, rafraichirRemboursements]);

  // Recharge le profil toutes les 30 s et au retour de focus : un réglage hôtel
  // changé par le patron sur un autre appareil (ex. suivi cuisine) se propage
  // sans relancer l'app. Le state n'est remplacé que si le profil a changé.
  useEffect(() => {
    if (!client || !utilisateur) return;
    let annule = false;
    const rafraichir = () =>
      client
        .moi()
        .then((frais) => {
          if (annule) return;
          // Jamais le profil d'un autre compte : il remplacerait nos droits et serait mémorisé à notre nom.
          if (frais.userId !== profilRef.current?.userId) return;
          setUtilisateur((courant) => (JSON.stringify(courant) === JSON.stringify(frais) ? courant : frais));
          void gestionnaire.current?.memoriserProfil(frais);
        })
        .catch(() => undefined);
    rafraichirProfilRef.current = () => void rafraichir();
    const minuteur = setInterval(rafraichir, 30_000);
    window.addEventListener("focus", rafraichir);
    return () => {
      annule = true;
      rafraichirProfilRef.current = () => undefined;
      clearInterval(minuteur);
      window.removeEventListener("focus", rafraichir);
    };
  }, [client, utilisateur?.userId]);

  /** Après un paiement d'abonnement réussi : profil relu auprès du serveur (le cache de 20 s est écrasé), mémorisé dans la session locale
   * (pour le prochain lancement), puis synchronisation immédiate des actions restées en file. L'application normale revient sans redémarrer. */
  const apresPaiementAbonnement = useCallback(async () => {
    if (!miroir) return;
    await miroir.client.rechauffer();
    const frais = await miroir.client.moi();
    if (frais.userId !== profilRef.current?.userId) return;
    if (frais.abonnement?.bloque) throw new Error("Votre paiement est bien enregistré, mais l'accès n'est pas encore rouvert. Réessayez dans un instant.");
    setUtilisateur(frais);
    await gestionnaire.current?.memoriserProfil(frais);
    for (let essai = 0; essai < 3; essai++) {
      await miroir.moteur.forcerSynchronisation().catch(() => undefined);
      if (!miroir.moteur.etatActuel().abonnementBloque) break;
    }
  }, [miroir]);

  // Le profil relu dit « plus bloqué » (paiement fait ailleurs, réouverture par le support) alors que le moteur croit encore au blocage :
  // on relance tout de suite la synchronisation, sans attendre son prochain essai (espacé quand l'abonnement est bloqué).
  const profilDebloque = utilisateur?.abonnement !== undefined && utilisateur.abonnement.bloque === false;
  const syncCroitBloque = etatSync?.abonnementBloque === true;
  useEffect(() => {
    if (!miroir || !profilDebloque || !syncCroitBloque) return;
    void miroir.moteur.forcerSynchronisation().catch(() => undefined);
  }, [miroir, profilDebloque, syncCroitBloque]);

  /** Connexion par numéro (ou e-mail d'un ancien compte) : le gestionnaire de session passe par le relais de l'API (15/10/2026), qui traduit
   * le numéro en compte Supabase. L'identifiant sert aussi de clé du compte pour la reprise hors ligne. */
  async function seConnecter(identifiant: string, motDePasse: string) {
    const g = gestionnaire.current;
    if (!configuration || !g) return;
    setErreurConnexion(null);
    setConnexionEnCours(true);
    try {
      const resultat = await g.connecter(identifiant, motDePasse);
      if (resultat.etat === "erreur") {
        setErreurConnexion(resultat.message);
        return;
      }
      await ouvrirApplication(configuration, resultat.profil, resultat.mode === "hors-ligne", resultat.mode === "hors-ligne" ? resultat.acces.joursRestants : null);
    } catch (erreur) {
      setErreurConnexion(erreur instanceof Error ? messageErreurProfil(erreur) : "Erreur de connexion.");
    } finally {
      setConnexionEnCours(false);
    }
  }

  /** Inscription d'un hôtel DANS l'application (jamais sur le site web). Même enchaînement
   * que le mobile : création, puis connexion immédiate si le compte est déjà utilisable. */
  async function sInscrire(dto: InscriptionHotelPayload, payerMaintenant: boolean) {
    const g = gestionnaire.current;
    if (!configuration || !g) return;
    setErreurInscription(null);
    setInscriptionEnCours(true);
    try {
      await inscrireHotel({ url: configuration.apiUrl, appareil: identifiantAppareil() }, dto);
      if (payerMaintenant) memoriserPayerMaintenant();
      // Compte confirmé d'office depuis le 15/10/2026 : connexion immédiate avec le numéro. L'hôtel existe bien :
      // on n'affiche jamais l'erreur brute de connexion ici.
      const resultat = await g.connecter(dto.telephoneProprietaire, dto.motDePasse);
      if (resultat.etat === "connecte") {
        await ouvrirApplication(configuration, resultat.profil, resultat.mode === "hors-ligne", null);
      } else {
        setIdentifiantPreRempli(dto.telephoneProprietaire);
        setMessageConnexion("Compte créé ! Connectez-vous avec votre numéro et votre mot de passe.");
        setEcran("connexion");
      }
    } catch (erreur) {
      setErreurInscription(erreur instanceof Error ? erreur.message : "Erreur lors de l'inscription.");
    } finally {
      setInscriptionEnCours(false);
    }
  }

  /** Liste des comptes du personnel (patron seulement, hors visite). */
  useEffect(() => {
    if (!client || !utilisateur || utilisateur.role !== Role.PATRON || visite) return;
    let annule = false;
    client
      .listerUtilisateurs()
      .then((liste) => {
        if (!annule) setComptes(liste.filter((u) => u.actif && u.role !== Role.PATRON).map((u) => ({ id: u.id, nom: u.nom, role: u.role })));
      })
      .catch(() => undefined); // hors ligne : la dernière liste connue reste affichée
    return () => {
      annule = true;
    };
  }, [client, utilisateur?.userId, utilisateur?.role, visite, versionComptes]);

  /** Ce qui attend d'être envoyé doit partir sous l'identité qui l'a créé : on synchronise avant de changer de compte, sinon on refuse. */
  async function viderLaFileAvantChangement(): Promise<void> {
    if (!miroir) throw new Error("L'application n'est pas encore prête.");
    await miroir.moteur.forcerSynchronisation().catch(() => undefined);
    if ((await miroir.actionsEnAttente()) > 0) {
      throw new Error("Des actions ne sont pas encore envoyées au serveur. Patientez un instant (et vérifiez la connexion), puis réessayez.");
    }
  }

  function aprèsChangementDeCompte(profil: ProfilConnecte) {
    setUtilisateur(profil);
    setCompteCafeteriaOuvert(null);
    setReservationAFacturer(null);
    setReservationAOuvrir(null);
    setArriveeAEnregistrer(null);
    setPageRefusee(null);
    setPage("tableau-de-bord");
  }

  /** Le patron passe au compte d'un employé de son hôtel, sans mot de passe : le serveur ouvre une session pour ce compte. Exige Internet. */
  async function basculerVers(cibleId: string): Promise<void> {
    const g = gestionnaire.current;
    const courant = profilRef.current;
    if (!g || !client || !courant) throw new Error("L'application n'est pas encore prête.");
    const patronNom = visite?.patronNom ?? courant.nom;
    // Depuis la visite d'un employé : on repasse d'abord par le patron (seul lui peut ouvrir un autre compte).
    if (g.enVisite()) await retourMonCompte();
    else await viderLaFileAvantChangement();
    let jetons: { accessToken: string; refreshToken: string; expiresAt: number };
    try {
      jetons = await client.basculerVersCompte(cibleId);
    } catch (e) {
      throw new Error(e instanceof ErreurApi && e.statusCode === 0 ? "Changer de compte demande Internet. Vérifiez la connexion et réessayez." : e instanceof Error ? e.message : "Changement de compte impossible.");
    }
    const profil = await g.commencerVisite(jetons);
    setVisite({ id: profil.userId, nom: profil.nom, role: profil.role, patronNom });
    aprèsChangementDeCompte(profil);
  }

  /** Retour au compte du patron : son jeton, resté en place, est renouvelé tout de suite. */
  async function retourMonCompte(): Promise<void> {
    const g = gestionnaire.current;
    if (!g || !g.enVisite()) return;
    await viderLaFileAvantChangement();
    const retour = await g.terminerVisite();
    setVisite(null);
    if (retour.profil) aprèsChangementDeCompte(retour.profil);
  }
  retourMonCompteRef.current = retourMonCompte;

  /** Ferme la session. Les actions pas encore envoyées RESTENT sur l'appareil (base locale de l'hôtel) et partiront à la prochaine
   * connexion — on le dit avant, pour que personne ne croie les avoir perdues. */
  async function seDeconnecter() {
    const enAttente = miroir ? await miroir.actionsEnAttente() : 0;
    if (enAttente > 0 && !window.confirm(`${enAttente} action${enAttente > 1 ? "s n'ont" : " n'a"} pas encore été envoyée${enAttente > 1 ? "s" : ""} au serveur. Elle${enAttente > 1 ? "s" : ""} reste${enAttente > 1 ? "nt" : ""} sur cet ordinateur et partira${enAttente > 1 ? "ont" : ""} à votre prochaine connexion Internet. Se déconnecter quand même ?`)) {
      return;
    }
    miroir?.fermer();
    await gestionnaire.current?.deconnecter();
    setVisite(null);
    setMiroir(null);
    setEtatSync(null);
    setModeHorsLigne(false);
    setJoursRestants(null);
    setUtilisateur(null);
    setPage("tableau-de-bord");
    setEcran("connexion");
  }

  /** Retour à l'écran de connexion SANS effacer ni perdre quoi que ce soit (actions non envoyées comprises). Sert à la grâce expirée et au verrou choisi. */
  async function verrouiller(message: string) {
    const email = gestionnaire.current?.email() ?? undefined;
    miroir?.fermer();
    await gestionnaire.current?.deconnecter();
    setVisite(null);
    setMiroir(null);
    setEtatSync(null);
    setModeHorsLigne(false);
    setJoursRestants(null);
    setUtilisateur(null);
    setPage("tableau-de-bord");
    if (email) setIdentifiantPreRempli(email);
    setMessageConnexion(message);
    setEcran("connexion");
  }
  const verrouillerRef = useRef(verrouiller);
  verrouillerRef.current = verrouiller;

  // Verrou après inactivité : OPTIONNEL, désactivé tant que l'utilisateur ne l'a pas choisi (réglage « Sécurité » des paramètres).
  const [preferencesSession, setPreferencesSession] = useState<{ verrouLancement: boolean; inactiviteMinutes: number | null }>({ verrouLancement: false, inactiviteMinutes: null });
  useEffect(() => {
    if (ecran !== "application") return;
    void gestionnaire.current?.preferences().then(setPreferencesSession).catch(() => undefined);
  }, [ecran]);
  async function changerPreferencesSession(p: { verrouLancement?: boolean; inactiviteMinutes?: number | null }) {
    await gestionnaire.current?.definirPreferences(p);
    setPreferencesSession((courant) => ({ ...courant, ...p }));
  }
  useEffect(() => {
    const minutes = preferencesSession.inactiviteMinutes;
    if (ecran !== "application" || !minutes) return;
    let derniere = Date.now();
    const bouger = () => {
      derniere = Date.now();
    };
    const evenements = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    evenements.forEach((e) => window.addEventListener(e, bouger, { passive: true }));
    const minuteur = setInterval(() => {
      if (Date.now() - derniere >= minutes * 60_000) void verrouillerRef.current(`Session verrouillée après ${minutes} minutes sans activité. Retapez votre mot de passe pour continuer.`);
    }, 15_000);
    return () => {
      evenements.forEach((e) => window.removeEventListener(e, bouger));
      clearInterval(minuteur);
    };
  }, [ecran, preferencesSession.inactiviteMinutes]);

  /** « Effacer les données de cet appareil » : supprime la base locale de l'hôtel puis ferme la session. */
  async function effacerDonneesAppareil() {
    if (!miroir || !utilisateur) return;
    if (miroir.actionsEnAttenteTotal() > 0) throw new Error("Des actions n'ont pas encore été envoyées au serveur.");
    const nom = nomBaseHotel(utilisateur.hotelId);
    miroir.fermer();
    await gestionnaire.current?.deconnecter();
    await supprimerBaseIndexedDb(nom);
    setVisite(null);
    setMiroir(null);
    setEtatSync(null);
    setUtilisateur(null);
    setModeHorsLigne(false);
    setPage("tableau-de-bord");
    setEcran("connexion");
  }

  async function enregistrerParametres(partielle: Partial<ConfigurationApp>) {
    const nouvelle = await window.hotelChicago.ecrireConfiguration(partielle);
    setConfiguration(nouvelle);
  }

  /** Toute navigation explicite (barre latérale, tableau de bord...) referme
   * un éventuel détail de compte cafétaria resté ouvert — sans ça, revenir
   * sur "Caisse" ou "Comptes ouverts" montrerait le détail périmé de la
   * dernière visite au lieu du formulaire/de la liste. */
  function naviguer(nouvellePage: IdPage) {
    setCompteCafeteriaOuvert(null);
    setReservationAFacturer(null);
    setReservationAOuvrir(null);
    setArriveeAEnregistrer(null);
    setPageRefusee(null);
    setPage(nouvellePage);
  }

  /** Deep-link vers le détail d'encaissement d'un séjour dans Facturation —
   * contrairement à naviguer() on pose d'abord le contexte, puis la page. */
  function naviguerVersFacturation(reservationId: string, options?: { checkOut: boolean }) {
    setCompteCafeteriaOuvert(null);
    setReservationAFacturer(reservationId);
    setFacturationAvecCheckOut(options?.checkOut ?? true);
    setPageRefusee(null);
    setPage("facturation");
  }

  if (ecran === "chargement" || !configuration) {
    return (
      <div className="hc-page-centree">
        <p className="hc-text-body">Chargement…</p>
      </div>
    );
  }

  if (ecran === "application" && client && utilisateur && abonnementBloque) {
    return (
      <EcranAbonnementBloque
        client={client}
        utilisateur={utilisateur}
        horsLigne={modeHorsLigne}
        onPaiementReussi={apresPaiementAbonnement}
        onSeDeconnecter={() => void seDeconnecter()}
      />
    );
  }

  if (ecran === "application" && client && utilisateur) {
    let contenu: React.ReactNode;
    const fonctionManquante = FONCTION_PAR_PAGE[page];
    if (fonctionManquante && (!pageOuverte(utilisateur, page) || pageRefusee === page)) {
      // La formule de l'hôtel n'ouvre pas cet écran (lien profond, notification, ou refus du serveur) : on explique au lieu d'un écran en erreur.
      contenu = (
        <FonctionNonIncluse
          client={client}
          utilisateur={utilisateur}
          fonction={fonctionManquante}
          ecran={libellePage(page)}
          horsLigne={modeHorsLigne}
          onVoirFormules={() => naviguer("abonnement")}
        />
      );
    } else if (page === "tableau-de-bord") {
      contenu = <EcranTableauDeBord client={client} utilisateur={utilisateur} onNaviguer={naviguer} />;
    } else if (page === "chambres") {
      contenu = (
        <EcranChambres
          client={client}
          utilisateur={utilisateur}
          rechercheInitiale={rechercheChambres}
          onNaviguer={naviguer}
          onArrivee={(chambreId) => {
            setCompteCafeteriaOuvert(null);
            setReservationAOuvrir(null);
            setArriveeAEnregistrer({ chambreId });
            setPageRefusee(null);
            setPage("reservations");
          }}
          onFacturer={naviguerVersFacturation}
          onVoirSejour={(id) => {
            setArriveeAEnregistrer(null);
            setReservationAOuvrir(id);
            setPageRefusee(null);
            setPage("reservations");
          }}
        />
      );
    } else if (page === "reservations") {
      contenu = (
        <EcranReservations
          key={reservationAOuvrir ?? (arriveeAEnregistrer ? `arrivee-${arriveeAEnregistrer.chambreId || "libre"}` : "liste")}
          client={client}
          onNaviguer={naviguer}
          onFacturer={naviguerVersFacturation}
          peutOperer={peutOperer(utilisateur)}
          reservationInitiale={reservationAOuvrir}
          nouvelleInitiale={arriveeAEnregistrer}
        />
      );
    } else if (page === "remboursements" && utilisateur.role === Role.PATRON) {
      contenu = (
        <EcranRemboursements
          client={client}
          horsLigne={modeHorsLigne}
          onChangement={rafraichirRemboursements}
          onOuvrirReservation={(id) => {
            setReservationAOuvrir(id);
            setPageRefusee(null);
            setPage("reservations");
          }}
        />
      );
    } else if (page === "journal-journee") {
      contenu = <EcranJourneeReception client={client} />;
    } else if (page === "clients") {
      contenu = <EcranClients client={client} />;
    } else if (page === "facturation") {
      contenu = (
        <EcranFacturation
          client={client}
          utilisateur={utilisateur}
          interfaceImprimante={configuration.imprimanteInterface}
          reservationInitiale={reservationAFacturer}
          checkOutInitial={facturationAvecCheckOut}
          synchronisation={synchronisationEcran}
        />
      );
    } else if (page === "caisse") {
      // « Vente » (11/11/2026) : produits d'abord, ticket à droite ; la table n'est créée que si le client reste. Voir EcranVente.
      contenu = <EcranVente client={client} utilisateur={utilisateur} interfaceImprimante={configuration.imprimanteInterface} synchronisation={synchronisationEcran} />;
    } else if (page === "cuisine" && utilisateur.role === Role.RESTAURANT) {
      // Lot 6.1 : la cuisine voit la file des plats de tous les comptoirs, sans les tables ni la vente.
      contenu = <EcranCuisine client={client} />;
    } else if (page === "comptes-ouverts" || page === "cuisine" || page === "retrait-commande") {
      // « Cuisine » et « Retrait commande » vivent dans « En cours » depuis le 12/11/2026 : leurs anciens liens ouvrent le bon onglet.
      contenu = compteCafeteriaOuvert ? (
        <EcranCompteCafeteria
          client={client}
          utilisateur={utilisateur}
          compteId={compteCafeteriaOuvert}
          interfaceImprimante={configuration.imprimanteInterface}
          synchronisation={synchronisationEcran}
          onRetour={() => setCompteCafeteriaOuvert(null)}
        />
      ) : (
        <EnCours
          key={page}
          client={client}
          utilisateur={utilisateur}
          interfaceImprimante={configuration.imprimanteInterface}
          onOuvrirDetail={setCompteCafeteriaOuvert}
          onNaviguer={naviguer}
          ongletInitial={page === "cuisine" ? "cuisine" : "tables"}
        />
      );
    } else if (page === "fournisseurs") {
      contenu = <EcranFournisseurs client={client} />;
    } else if (page === "espaces") {
      contenu = <EcranEspaces client={client} utilisateur={utilisateur} />;
    } else if (page === "validations") {
      contenu = <EcranValidations client={client} utilisateur={utilisateur} />;
    } else if (page === "pertes") {
      contenu = <EcranPertes client={client} utilisateur={utilisateur} />;
    } else if (page === "credits") {
      contenu = <EcranCredits client={client} utilisateur={utilisateur} interfaceImprimante={configuration.imprimanteInterface} />;
    } else if (page === "caisse-centrale") {
      contenu = <EcranCaisseCentrale client={client} utilisateur={utilisateur} />;
    } else if (page === "suivi-comptoirs") {
      contenu = <EcranSuiviComptoirs client={client} utilisateur={utilisateur} onOuvrirFermetures={() => naviguer("fermeture")} />;
    } else if (page === "fermeture") {
      contenu = <EcranFermetureJournee client={client} utilisateur={utilisateur} />;
    } else if (page === "magasin") {
      contenu = <EcranTableauMagasin client={client} utilisateur={utilisateur} onNaviguer={naviguer} />;
    } else if (page === "approvisionnement") {
      contenu = <EcranApprovisionnement client={client} utilisateur={utilisateur} />;
    } else if (page === "menu") {
      contenu = <EcranMenu client={client} utilisateur={utilisateur} interfaceImprimante={configuration.imprimanteInterface} />;
    } else if (page === "stock" || page === "inventaire") {
      contenu = <EcranStock key={page} vueInitiale={page === "inventaire" ? "comptage" : undefined} client={client} role={utilisateur.role} interfaceImprimante={configuration.imprimanteInterface} utilisateur={utilisateur} />;
    } else if (page === "imprimante") {
      contenu = (
        <EcranImprimante
          utilisateur={utilisateur}
          interfaceImprimante={configuration.imprimanteInterface}
          largeurPapier={configuration.imprimanteLargeur}
          onEnregistrer={enregistrerParametres}
          onRetour={() => naviguer("parametres")}
        />
      );
    } else if (page === "taux-de-change") {
      contenu = (
        <div className="page page--colonnes">
          <header className="page__entete">
            <div>
              <h1 className="hc-text-display-md page__titre">Taux de change</h1>
              <p className="hc-text-body page__sous-titre">Combien de francs congolais vaut 1 $ : il sert aux paiements croisés.</p>
            </div>
          </header>
          <div className="carte-formulaire">
            <GestionTauxChange client={client} />
          </div>
        </div>
      );
    } else if (page === "site-hotel") {
      contenu = <EcranSiteHotel client={client} />;
    } else if (page === "rapports") {
      contenu = <EcranRapports client={client} utilisateur={utilisateur} />;
    } else if (page === "guides") {
      contenu = <EcranGuides client={client} />;
    } else if (page === "depenses") {
      contenu = <EcranDepenses client={client} utilisateur={utilisateur} />;
    } else if (page === "utilisateurs") {
      contenu = <EcranUtilisateurs client={client} />;
    } else if (page === "synchronisation" && miroir) {
      contenu = <EcranSynchronisation miroir={miroir} etat={etatSync} joursRestants={modeHorsLigne ? joursRestants : null} modeHorsLigne={modeHorsLigne} onEffacerDonnees={effacerDonneesAppareil} />;
    } else if (page === "abonnement") {
      contenu = (
        <EcranAbonnement
          client={client}
          utilisateur={utilisateur}
          horsLigne={modeHorsLigne}
          onPaiementReussi={apresPaiementAbonnement}
          onRetour={() => naviguer("parametres")}
        />
      );
    } else if (page === "parametres") {
      contenu = (
        <EcranParametres

          client={client}
          utilisateur={utilisateur}
          onNaviguer={naviguer}
          themeSombre={themeSombre}
          onBasculerTheme={() => setThemeSombre((v) => !v)}
          onProfilModifie={() => void client.moi().then(setUtilisateur).catch(() => undefined)}
          preferencesSecurite={preferencesSession}
          onChangerPreferencesSecurite={changerPreferencesSession}
        />
      );
    } else {
      contenu = <EcranBientot titre={libellePage(page)} />;
    }

    return (
      <FournisseurVente cle={`hotelsaver:vente:${utilisateur.hotelId}:${utilisateur.userId}`}>
      <Coquille
        utilisateur={utilisateur}
        pageActive={page}
        onNaviguer={naviguer}
        themeSombre={themeSombre}
        onBasculerTheme={() => setThemeSombre((v) => !v)}
        onDeconnexion={seDeconnecter}
        onRechercherChambre={setRechercheChambres}
        notifications={centre.notifications}
        nonLues={centre.nonLues}
        onOuvrirNotification={ouvrirNotification}
        onCouperAlerteStock={centre.couperAlerteStock}
        onToutMarquerLu={() => void centre.toutMarquerLu()}
        onEffacerNotification={(id) => void centre.effacer(id)}
        onToutEffacer={() => void centre.toutEffacer()}
        comptes={comptes}
        visite={visite}
        onBasculer={basculerVers}
        onRetourCompte={retourMonCompte}
        onOuvrirComptes={() => setVersionComptes((n) => n + 1)}
        resumeAbonnement={
          utilisateur.abonnement
            ? (() => {
                const r = resumerAbonnement(actualiserEtatAbonnement(utilisateur.abonnement));
                return { titre: r.titre, niveau: r.niveau };
              })()
            : undefined
        }
        pastilles={{ remboursements: nbRemboursements }}
        indicateurSynchro={<IndicateurSynchro etat={etatSync} joursRestants={modeHorsLigne ? joursRestants : null} onOuvrir={() => naviguer("synchronisation")} />}
        bandeau={
          <>
            {modeHorsLigne ? (
              <div className="bandeau-hors-ligne hc-text-body" role="status" data-testid="bandeau-hors-ligne">
                {joursRestants === 0
                  ? "La durée de travail sans Internet est dépassée : connectez cet ordinateur à Internet dès que possible (l'accès sera refusé au prochain lancement)."
                  : `Session ouverte sans Internet. Vos actions sont enregistrées sur cet ordinateur et partiront dès le retour de la connexion.${joursRestants !== null && joursRestants <= 3 ? ` Reconnexion à Internet obligatoire dans ${joursRestants} jour${joursRestants > 1 ? "s" : ""}.` : ""}`}
              </div>
            ) : null}
            {visite && bandeauVisiteOuvert && (
              <div className="bandeau-visite hc-text-body" role="status" data-testid="bandeau-visite">
                <span>
                  Vous utilisez le compte de <strong>{visite.nom}</strong> ({LIBELLE_ROLE_COMPTE[visite.role]}).
                </span>
                <button type="button" className="bandeau-visite__bouton" onClick={() => void retourMonCompte().catch((e: Error) => window.alert(e.message))}>
                  Revenir à mon compte
                </button>
              </div>
            )}
            <BandeauMiseAJour onOuvrir={() => naviguer("parametres")} />
            {page !== "abonnement" && <BandeauAbonnement etat={utilisateur.abonnement} onOuvrir={() => naviguer("abonnement")} />}
          </>
        }
      >
        {contenu}
      </Coquille>
      </FournisseurVente>
    );
  }

  if (ecran === "inscription") {
    return (
      <EcranInscription
        erreur={erreurInscription}
        enCours={inscriptionEnCours}
        onSoumettre={sInscrire}
        chargerConditions={() => (configuration ? lireConditionsUtilisation({ url: configuration.apiUrl }) : Promise.reject(new Error("configuration")))}
        onRetourConnexion={() => {
          setErreurInscription(null);
          setEcran("connexion");
        }}
      />
    );
  }

  return (
    <EcranConnexion
      key={identifiantPreRempli ?? "connexion"}
      onConnexion={seConnecter}
      onMotDePasseOublie={async (identifiant) => {
        await demanderReinitialisationMotDePasse({ url: configuration.apiUrl }, identifiant);
      }}
      onCreerCompte={() => {
        setErreurConnexion(null);
        setMessageConnexion(null);
        setErreurInscription(null);
        setEcran("inscription");
      }}
      identifiantInitial={identifiantPreRempli}
      message={messageConnexion}
      erreur={erreurConnexion}
      enCours={connexionEnCours}
    />
  );
}

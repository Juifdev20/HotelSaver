import * as React from "react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import * as Notifications from "expo-notifications";
import type { ClientApi } from "@hotel-chicago/api-client";
import { MINUTES_AVANT_DISPARITION_NOTIFICATION, Role, type LienNotification, type NotificationApp } from "@hotel-chicago/types";
import { fonctionManquante, ongletsPourRole, type IdOnglet } from "../navigation";
import type { CodeFonction } from "../fonctions";
import { enregistrerAppareil } from "./push";
import { navigationRef } from "./navigationRef";
import { consommerPayerMaintenant } from "../stockage/payerMaintenant";
import { annoncerStock } from "../sons/sons";

const INTERVALLE_MS = 30_000;

/** Vue de l'onglet « Plus » à ouvrir (les écrans qui n'ont pas leur propre onglet). */
export interface DemandePlus {
  vue: "stock" | "rapports" | "comptes-ouverts" | "compte" | "synchronisation" | "abonnement" | "remboursements" | "fonction-non-incluse" | "mise-a-jour" | "approvisionnement" | "fermeture" | "caisse-centrale" | "validations" | "pertes" | "depenses" | "credits" | "espaces";
  /** Compte cafétéria à ouvrir directement (deep-link notification). */
  compteId?: string;
  /** Avec « fonction-non-incluse » : la fonction que la formule de l'hôtel n'ouvre pas. */
  fonction?: CodeFonction;
  cle: number;
}

/** Demande d'ouverture d'un compte précis dans l'onglet « Comptes »
 * (rôle CAFETARIA, qui possède cet onglet — le patron passe par « Plus »). */
export interface DemandeCompte {
  compteId: string;
  cle: number;
}

/** Demande d'ouverture d'une réservation précise dans l'onglet « Réserv. »
 * (RECEPTIONNISTE/PATRON) — arrivées, annulations, départs dépassés. */
export interface DemandeReservation {
  reservationId: string;
  cle: number;
}

interface ValeurNotifications {
  notifications: NotificationApp[];
  nonLues: number;
  centreOuvert: boolean;
  ouvrirCentre: () => void;
  fermerCentre: () => void;
  marquerLue: (id: string) => Promise<void>;
  toutMarquerLu: () => Promise<void>;
  /** Efface UNE notification de ma liste (les autres personnes gardent la leur). */
  effacer: (id: string) => Promise<void>;
  /** « Tout effacer » : vide ma liste. */
  toutEffacer: () => Promise<void>;
  /** Clic dans la liste : marque lue puis ouvre l'écran concerné. */
  ouvrirNotification: (notification: NotificationApp) => void;
  /** Ouvre un écran de l'app comme le ferait le lien d'une notification
   * (ex. « Voir tout » du stock bas de l'accueil → Plus › Stock). */
  ouvrirEcran: (lien: LienNotification) => void;
  demandePlus: DemandePlus | null;
  consommerDemandePlus: () => void;
  demandeCompte: DemandeCompte | null;
  consommerDemandeCompte: () => void;
  demandeReservation: DemandeReservation | null;
  consommerDemandeReservation: () => void;
  /** Ouvre l'écran « Synchronisation » (onglet Plus) — bandeau d'état hors ligne / action refusée de EnteteMobile. */
  ouvrirSynchronisation: () => void;
  /** Ouvre l'écran « Abonnement » (onglet Plus) — bandeau d'abonnement de EnteteMobile. */
  ouvrirAbonnement: () => void;
  /** Ouvre l'écran « Remboursements » (onglet Plus) — acomptes payés en ligne à rendre ou à garder. */
  ouvrirRemboursements: () => void;
  /** Ouvre l'écran « Mise à jour » (onglet Plus) : bannière, notification et bouton du menu. */
  ouvrirMiseAJour: () => void;
  /** « Ne plus m'alerter pour ce produit » : coupe, pour moi seul, la voix et la notification de ce produit. */
  couperAlerteStock: (produitId: string) => Promise<void>;
}

const Contexte = createContext<ValeurNotifications | null>(null);

export interface CibleNotification {
  onglet: IdOnglet;
  plus?: DemandePlus["vue"];
  /** Avec plus = « fonction-non-incluse ». */
  fonction?: CodeFonction;
}

/** Écran visé par une notification → onglet du bas (+ vue de « Plus » le cas échéant), selon le rôle. Si la formule de l'hôtel n'ouvre pas la
 * fonction visée (onglet masqué), on ouvre l'écran « fonction non incluse » plutôt que de ne rien faire ou d'afficher un écran vide.
 * `type` = type de la notification : « REMBOURSEMENT_A_FAIRE » ouvre l'écran Remboursements (le lien, lui, vise la réservation). */
export function cibleDeLien(lien: LienNotification, role: Role, fonctions?: readonly string[], type?: string): CibleNotification {
  const onglets = ongletsPourRole(role).map((o) => o.id); // ce que le rôle voit quand tout est ouvert
  const ouvre = (onglet: IdOnglet, plus?: DemandePlus["vue"]): CibleNotification => {
    const manque = fonctionManquante(plus ?? onglet, role, fonctions);
    return manque ? { onglet: "plus", plus: "fonction-non-incluse", fonction: manque } : { onglet, plus };
  };
  const si = (onglet: IdOnglet, plus?: DemandePlus["vue"]) => (onglets.includes(onglet) ? ouvre(onglet, plus) : null);

  if (type === "REMBOURSEMENT_A_FAIRE" && role === Role.PATRON) return ouvre("plus", "remboursements");

  const cible =
    lien.ecran === "mise-a-jour"
      ? si("plus", "mise-a-jour")
      : lien.ecran === "reservations" || lien.ecran === "facturation" || lien.ecran === "arrivees-departs" // la facturation et les arrivées/départs vivent dans « Séjours »
      ? si("reservations")
      : lien.ecran === "chambres"
        ? si("chambres")
        : lien.ecran === "comptes-ouverts"
          ? si("comptes-ouverts") ?? si("plus", "comptes-ouverts")
          : lien.ecran === "stock"
            ? si("plus", "stock")
            : lien.ecran === "rapports"
              ? si("plus", "rapports")
              : lien.ecran === "approvisionnement"
                ? si("plus", "approvisionnement")
                : lien.ecran === "fermeture"
                  ? si("plus", "fermeture")
                  : lien.ecran === "caisse-centrale"
                    ? si("plus", "caisse-centrale")
                    : lien.ecran === "validations"
                      ? si("plus", "validations")
                      : lien.ecran === "pertes"
                        ? si("plus", "pertes")
                        : lien.ecran === "cuisine"
                          ? si("cuisine") ?? si("comptes-ouverts")
                        : lien.ecran === "credits"
                          ? si("plus", "credits")
                        : lien.ecran === "espaces"
                          ? si("plus", "espaces")
                        : lien.ecran === "depenses"
                          ? si("depenses") ?? si("plus", "depenses")
                          : null;
  return cible ?? { onglet: "tableau-de-bord" };
}

export function FournisseurNotifications({
  client,
  role,
  fonctions,
  children,
}: {
  client: ClientApi;
  role: Role;
  /** `utilisateur.fonctions` : absent = tout est ouvert. */
  fonctions?: string[];
  children: React.ReactNode;
}) {
  const [notificationsBrutes, setNotifications] = useState<NotificationApp[]>([]);
  // Une notification lue disparaît 30 min plus tard (le serveur la masque aussi) : on re-filtre chaque minute sans attendre la prochaine lecture du serveur.
  const [maintenant, setMaintenant] = useState(() => Date.now());
  useEffect(() => {
    const minuteur = setInterval(() => setMaintenant(Date.now()), 30_000);
    return () => clearInterval(minuteur);
  }, []);
  const notifications = useMemo(
    () => notificationsBrutes.filter((n) => !n.luLe || Date.parse(n.luLe) + MINUTES_AVANT_DISPARITION_NOTIFICATION * 60_000 > maintenant),
    [notificationsBrutes, maintenant]
  );
  const [nonLues, setNonLues] = useState(0);
  const [centreOuvert, setCentreOuvert] = useState(false);
  const [demandePlus, setDemandePlus] = useState<DemandePlus | null>(null);
  const [demandeCompte, setDemandeCompte] = useState<DemandeCompte | null>(null);
  const [demandeReservation, setDemandeReservation] = useState<DemandeReservation | null>(null);
  const compteurDemandes = useRef(0);
  const enAttente = useRef<{ lien: LienNotification; type?: string } | null>(null);

  // Notifications déjà vues : la première lecture apprend seulement ce qui existe (pas de voix pour l'ancien).
  const dejaVues = useRef<Set<string> | null>(null);

  /**
   * Alerte de stock (première, ou rappel de 24 h envoyé par le serveur) arrivée pendant que l'application est ouverte : la voix l'annonce, avec le
   * nom du produit — sauf si CET utilisateur l'a coupée (ce produit, ou toutes). Application fermée : c'est la notification sonore qui prévient.
   */
  const annoncerNouvellesAlertesStock = useCallback(
    async (nouvelles: NotificationApp[]) => {
      const alertes = nouvelles.filter((n) => !n.lue && (n.type === "STOCK_BAS" || n.type === "STOCK_EPUISE"));
      if (alertes.length === 0) return;
      let coupures: { toutes: boolean; produitIds: string[] } = { toutes: false, produitIds: [] };
      try {
        coupures = await client.listerCoupuresAlertesStock();
      } catch {
        // Hors ligne : on annonce, mieux vaut une alerte de trop qu'une rupture manquée.
      }
      if (coupures.toutes) return;
      // Une seule annonce par produit (deux rappels arrivés ensemble ne sont dits qu'une fois), la plus récente en premier.
      const produits = new Set<string>();
      for (const n of alertes) {
        const cle = n.lien.id ?? n.id;
        if (produits.has(cle) || (n.lien.id && coupures.produitIds.includes(n.lien.id))) continue;
        produits.add(cle);
        annoncerStock(n.lien.nom, n.type === "STOCK_EPUISE");
      }
    },
    [client]
  );

  const charger = useCallback(async () => {
    try {
      const reponse = await client.listerNotifications({ limite: 60 });
      if (dejaVues.current === null) dejaVues.current = new Set(reponse.notifications.map((n) => n.id));
      else {
        const vues = dejaVues.current;
        const nouvelles = reponse.notifications.filter((n) => !vues.has(n.id));
        for (const n of nouvelles) vues.add(n.id);
        if (nouvelles.length > 0) void annoncerNouvellesAlertesStock(nouvelles);
      }
      setNotifications(reponse.notifications);
      setNonLues(reponse.nonLues);
    } catch {
      // Hors ligne : la liste précédente reste affichée.
    }
  }, [client, annoncerNouvellesAlertesStock]);

  const naviguer = useCallback(
    (lien: LienNotification, type?: string) => {
      const { onglet, plus, fonction } = cibleDeLien(lien, role, fonctions, type);
      // Un lien « comptes-ouverts » porte l'id du compte : on ouvre le détail
      // directement — via l'onglet Comptes (CAFETARIA) ou la vue « compte »
      // de Plus (PATRON, qui n'a pas cet onglet).
      const compteId = lien.ecran === "comptes-ouverts" ? lien.id : undefined;
      // Un lien « reservations » porte l'id du séjour : le détail s'ouvre
      // directement dans l'onglet Réserv. (RECEPTIONNISTE et PATRON l'ont
      // tous deux en bas — pas de fallback Plus nécessaire).
      const reservationId = lien.ecran === "reservations" && onglet === "reservations" ? lien.id : undefined;
      if (plus) {
        setDemandePlus({
          vue: plus === "comptes-ouverts" && compteId ? "compte" : plus,
          compteId: plus === "comptes-ouverts" ? compteId : undefined,
          fonction,
          cle: ++compteurDemandes.current,
        });
      } else if (compteId) {
        setDemandeCompte({ compteId, cle: ++compteurDemandes.current });
      } else if (reservationId) {
        setDemandeReservation({ reservationId, cle: ++compteurDemandes.current });
      }
      if (navigationRef.isReady()) navigationRef.navigate(onglet as never);
      else enAttente.current = { lien, type }; // lancement à froid : appliqué dès que la navigation est prête
    },
    [role, fonctions]
  );

  // Interrogation toutes les 30 s + au retour au premier plan.
  useEffect(() => {
    void charger();
    const minuteur = setInterval(() => void charger(), INTERVALLE_MS);
    const abonnement = AppState.addEventListener("change", (etat) => {
      if (etat === "active") void charger();
    });
    return () => {
      clearInterval(minuteur);
      abonnement.remove();
    };
  }, [charger]);

  // Enregistrement du téléphone au nom de CET utilisateur (retiré à la déconnexion, voir App.tsx).
  // Réessaye (toutes les 15 s, 20 fois) tant que le serveur n'a pas pu être joint : au démarrage instantané le
  // jeton d'accès arrive quelques instants après l'ouverture de l'application.
  useEffect(() => {
    let arreter: (() => void) | undefined;
    let annule = false;
    let minuteur: ReturnType<typeof setTimeout> | undefined;
    const essayer = async (tentative: number) => {
      const resultat = await enregistrerAppareil(client);
      if (annule) {
        resultat.arreter();
        return;
      }
      arreter?.();
      arreter = resultat.arreter;
      if (!resultat.enregistre && tentative < 20) minuteur = setTimeout(() => void essayer(tentative + 1), 15_000);
    };
    void essayer(0);
    return () => {
      annule = true;
      if (minuteur) clearTimeout(minuteur);
      arreter?.();
    };
  }, [client]);

  // Tap sur une notification du système (écran verrouillé, app fermée ou en arrière-plan).
  useEffect(() => {
    const traiter = (reponse: Notifications.NotificationResponse | null) => {
      const data = reponse?.notification.request.content.data as { ecran?: string; id?: string; notificationId?: string; type?: string } | undefined;
      if (!data?.ecran) return;
      naviguer({ ecran: data.ecran as LienNotification["ecran"], id: data.id }, typeof data.type === "string" ? data.type : undefined);
      if (data.notificationId) void client.marquerNotificationLue(data.notificationId).then(charger, () => undefined);
      Notifications.clearLastNotificationResponse();
    };
    traiter(Notifications.getLastNotificationResponse());
    const abonnement = Notifications.addNotificationResponseReceivedListener(traiter);
    return () => abonnement.remove();
  }, [client, naviguer, charger]);

  // Lancement à froid : l'ouverture de l'onglet attend que le conteneur de navigation soit prêt.
  useEffect(() => {
    const minuteur = setInterval(() => {
      if (enAttente.current && navigationRef.isReady()) {
        const { lien, type } = enAttente.current;
        enAttente.current = null;
        naviguer(lien, type);
      }
    }, 300);
    return () => clearInterval(minuteur);
  }, [naviguer]);

  const marquerLue = useCallback(
    async (id: string) => {
      setNotifications((l) => l.map((n) => (n.id === id ? { ...n, lue: true, luLe: n.luLe ?? new Date().toISOString() } : n)));
      try {
        await client.marquerNotificationLue(id);
      } finally {
        void charger();
      }
    },
    [client, charger]
  );

  const toutMarquerLu = useCallback(async () => {
    const instant = new Date().toISOString();
    setNotifications((l) => l.map((n) => ({ ...n, lue: true, luLe: n.luLe ?? instant })));
    setNonLues(0);
    try {
      await client.marquerToutesNotificationsLues();
    } finally {
      void charger();
    }
  }, [client, charger]);

  const effacer = useCallback(
    async (id: string) => {
      const etaitNonLue = notificationsBrutes.some((n) => n.id === id && !n.lue);
      setNotifications((l) => l.filter((n) => n.id !== id));
      if (etaitNonLue) setNonLues((x) => Math.max(0, x - 1));
      try {
        await client.effacerNotification(id);
      } finally {
        void charger();
      }
    },
    [client, charger, notificationsBrutes]
  );

  const toutEffacer = useCallback(async () => {
    setNotifications([]);
    setNonLues(0);
    try {
      await client.effacerToutesNotifications();
    } finally {
      void charger();
    }
  }, [client, charger]);

  const ouvrirSynchronisation = useCallback(() => {
    setDemandePlus({ vue: "synchronisation", cle: ++compteurDemandes.current });
    if (navigationRef.isReady()) navigationRef.navigate("plus" as never);
  }, []);

  const ouvrirMiseAJour = useCallback(() => {
    setDemandePlus({ vue: "mise-a-jour", cle: ++compteurDemandes.current });
    if (navigationRef.isReady()) navigationRef.navigate("plus" as never);
  }, []);

  const ouvrirAbonnement = useCallback(() => {
    setDemandePlus({ vue: "abonnement", cle: ++compteurDemandes.current });
    if (navigationRef.isReady()) navigationRef.navigate("plus" as never);
  }, []);

  // Le patron a choisi « payer mon abonnement maintenant » à l'inscription : à sa première ouverture de l'application, on lui montre l'écran Abonnement.
  useEffect(() => {
    if (role !== Role.PATRON) return;
    let actif = true;
    let minuteur: ReturnType<typeof setTimeout> | undefined;
    void consommerPayerMaintenant().then((oui) => {
      // Un court délai laisse la navigation finir de s'installer avant de changer d'onglet.
      if (actif && oui) minuteur = setTimeout(ouvrirAbonnement, 600);
    });
    return () => {
      actif = false;
      if (minuteur) clearTimeout(minuteur);
    };
  }, [role, ouvrirAbonnement]);

  const ouvrirRemboursements = useCallback(() => {
    setDemandePlus({ vue: "remboursements", cle: ++compteurDemandes.current });
    if (navigationRef.isReady()) navigationRef.navigate("plus" as never);
  }, []);

  const couperAlerteStock = useCallback(
    async (produitId: string) => {
      await client.couperAlerteStock(produitId);
    },
    [client]
  );

  const valeur = useMemo<ValeurNotifications>(
    () => ({
      notifications,
      nonLues,
      centreOuvert,
      ouvrirCentre: () => setCentreOuvert(true),
      fermerCentre: () => setCentreOuvert(false),
      marquerLue,
      toutMarquerLu,
      effacer,
      toutEffacer,
      ouvrirNotification: (notification) => {
        setCentreOuvert(false);
        if (!notification.lue) void marquerLue(notification.id).catch(() => undefined);
        naviguer(notification.lien, notification.type);
      },
      ouvrirEcran: naviguer,
      demandePlus,
      consommerDemandePlus: () => setDemandePlus(null),
      demandeCompte,
      consommerDemandeCompte: () => setDemandeCompte(null),
      demandeReservation,
      consommerDemandeReservation: () => setDemandeReservation(null),
      ouvrirSynchronisation,
      ouvrirMiseAJour,
      ouvrirAbonnement,
      ouvrirRemboursements,
      couperAlerteStock,
    }),
    [notifications, nonLues, centreOuvert, marquerLue, toutMarquerLu, effacer, toutEffacer, naviguer, ouvrirSynchronisation, ouvrirMiseAJour, ouvrirAbonnement, ouvrirRemboursements, couperAlerteStock, demandePlus, demandeCompte, demandeReservation]
  );

  return <Contexte.Provider value={valeur}>{children}</Contexte.Provider>;
}

export function useNotifications(): ValeurNotifications {
  const valeur = useContext(Contexte);
  if (!valeur) throw new Error("useNotifications() appelé hors de <FournisseurNotifications>.");
  return valeur;
}

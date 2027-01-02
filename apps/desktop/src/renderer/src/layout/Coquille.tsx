import * as React from "react";
import { useEffect, useRef, useState } from "react";
import { LIBELLE_ROLE as LIBELLE_ROLE_PARTAGE, Role, UtilisateurAuthentifie, peutOperer, type NotificationApp } from "@hotel-chicago/types";
import {
  Bell,
  BedDouble,
  BookOpen,
  BookOpenCheck,
  CalendarDays,
  ChefHat,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Coins,
  CreditCard,
  FileText,
  HandCoins,
  Wallet,
  LayoutDashboard,
  Warehouse,
  MoonStar,
  Activity,
  Landmark,
  PackageX,
  LogOut,
  LucideIcon,
  Menu,
  Moon,
  Package,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  Undo2,
  ShoppingCart,
  Sun,
  Ticket,
  UserRound,
  Globe,
  Users,
  UtensilsCrossed,
  X,
  Truck,
  PackageCheck,
  Building2,
} from "lucide-react";
import { useDialogue, useTitrePage } from "@hotel-chicago/ui";
import { EntreeNavigation, IdPage, entreesBarreDuBas, libellePage, pageDeLaBarre, sectionsPourRole } from "../navigation";
import { fonctionOuverte } from "../fonctions";
// Logo de l'APPLICATION HotelSaver (identité plateforme, distincte du logo
// de chaque hôtel — voir DECISIONS.md « branding application vs hôtel »).
import logoHotelSaver from "../../../../../../assets/icons/hotelsaver-icone.png";
import "./coquille.css";

const CLE_BARRE_REDUITE = "hotel-chicago:barre-laterale-reduite";

/** Barre latérale réduite (icônes seules) : préférence mémorisée entre deux lancements. */
/** Largeur en dessous de laquelle la barre latérale se réduit toute seule aux icônes : le contenu garde la place dont il a besoin. */
const REQUETE_FENETRE_COMPACTE = "(max-width: 1179px)";

function useFenetreCompacte(): boolean {
  const [compacte, setCompacte] = useState(() => window.matchMedia(REQUETE_FENETRE_COMPACTE).matches);
  useEffect(() => {
    const requete = window.matchMedia(REQUETE_FENETRE_COMPACTE);
    const maj = () => setCompacte(requete.matches);
    requete.addEventListener("change", maj);
    return () => requete.removeEventListener("change", maj);
  }, []);
  return compacte;
}

function barreReduitePreferee(): boolean {
  try {
    return localStorage.getItem(CLE_BARRE_REDUITE) === "true";
  } catch {
    return false;
  }
}

const ICONES: Record<IdPage, LucideIcon> = {
  "tableau-de-bord": LayoutDashboard,
  chambres: BedDouble,
  reservations: CalendarDays,
  remboursements: HandCoins,
  "journal-journee": BookOpenCheck,
  clients: Users,
  facturation: Receipt,
  caisse: ShoppingCart,
  "comptes-ouverts": ClipboardList,
  "retrait-commande": Ticket,
  cuisine: ChefHat,
  menu: UtensilsCrossed,
  stock: Package,
  inventaire: ClipboardCheck,
  parametres: Settings,
  imprimante: Printer,
  abonnement: CreditCard,
  utilisateurs: UserRound,
  "site-hotel": Globe,
  rapports: FileText,
  depenses: Wallet,
  guides: BookOpen,
  synchronisation: RefreshCw,
  "taux-de-change": Coins,
  fournisseurs: Truck,
  approvisionnement: PackageCheck,
  magasin: Warehouse,
  fermeture: MoonStar,
  "suivi-comptoirs": Activity,
  "caisse-centrale": Landmark,
  credits: HandCoins,
  validations: ClipboardCheck,
  pertes: PackageX,
  espaces: Building2,
};

const LIBELLE_ROLE: Record<Role, string> = { ...LIBELLE_ROLE_PARTAGE, [Role.RECEPTIONNISTE]: "Réceptionniste" };

function initiales(nom: string): string {
  return nom
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((mot) => mot[0]!.toUpperCase())
    .join("");
}

/** Ferme un menu déroulant au clic en dehors ou à la touche Échap. Réutilisé
 * par les écrans qui ont leurs propres menus contextuels (ex. Chambres). */
export function useFermetureExterne(ouvert: boolean, fermer: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ouvert) return;
    const surClic = (evenement: MouseEvent) => {
      if (ref.current && !ref.current.contains(evenement.target as Node)) fermer();
    };
    const surEchap = (evenement: KeyboardEvent) => {
      if (evenement.key === "Escape") fermer();
    };
    document.addEventListener("mousedown", surClic);
    document.addEventListener("keydown", surEchap);
    return () => {
      document.removeEventListener("mousedown", surClic);
      document.removeEventListener("keydown", surEchap);
    };
  }, [ouvert, fermer]);
  return ref;
}

function formaterDateNotification(iso: string): string {
  const date = new Date(iso);
  const memeJour = date.toDateString() === new Date().toDateString();
  return memeJour
    ? date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export interface CoquilleProps {
  utilisateur: UtilisateurAuthentifie;
  pageActive: IdPage;
  onNaviguer: (page: IdPage) => void;
  themeSombre: boolean;
  onBasculerTheme: () => void;
  onDeconnexion: () => void;
  /** Recherche globale (barre du haut) → applique le terme sur l'écran Chambres. */
  onRechercherChambre: (terme: string) => void;
  /** Centre de notifications (cloche) : liste de MON hôtel / MON rôle, état « lu » par utilisateur. */
  notifications: NotificationApp[];
  nonLues: number;
  onOuvrirNotification: (notification: NotificationApp) => void;
  onToutMarquerLu: () => void;
  /** ✕ sur une notification, et « Tout effacer » : seulement MA liste. */
  onEffacerNotification?: (id: string) => void;
  onToutEffacer?: () => void;
  /** Changement de compte du patron (12/11/2026) : comptes du personnel, compte utilisé en « visite » (null = le sien), passage à un compte et retour. */
  comptes?: { id: string; nom: string; role: Role }[];
  visite?: { nom: string; role: Role; patronNom: string } | null;
  onBasculer?: (utilisateurId: string) => Promise<void>;
  onRetourCompte?: () => Promise<void>;
  onOuvrirComptes?: () => void;
  /** Pastille d'abonnement de la carte du profil (barre latérale) : texte court + gravité ; absente = pas de pastille. */
  resumeAbonnement?: { titre: string; niveau: "ok" | "attention" | "danger" };
  /** Alerte de stock : « Ne plus m'alerter pour ce produit » (pour moi seul). */
  onCouperAlerteStock?: (produitId: string) => Promise<void>;
  /** Petits nombres affichés sur une entrée de la navigation (ex. remboursements à faire). */
  pastilles?: Partial<Record<IdPage, number>>;
  /** Indicateur de synchronisation (en-tête) et bandeau « sans Internet » ; fournis par l'application. */
  indicateurSynchro?: React.ReactNode;
  bandeau?: React.ReactNode;
  children: React.ReactNode;
}

function LienNavigation({
  entree,
  actif,
  onNaviguer,
  variante,
  pastille = 0,
}: {
  entree: Pick<EntreeNavigation, "id" | "libelle" | "libelleCourt" | "disponible">;
  actif: boolean;
  onNaviguer: (page: IdPage) => void;
  variante: "laterale" | "bas";
  /** Nombre à signaler sur l'entrée (0 = rien). */
  pastille?: number;
}) {
  const Icone = ICONES[entree.id];
  const nomAccessible = pastille > 0 ? `${entree.libelle}, ${pastille} à faire` : entree.libelle;
  return (
    <button
      type="button"
      className={`lien-nav lien-nav--${variante}${actif ? " lien-nav--actif" : ""}`}
      onClick={() => onNaviguer(entree.id)}
      aria-current={actif ? "page" : undefined}
      // Barre réduite : le libellé est masqué, l'infobulle et le nom accessible le remplacent.
      title={variante === "laterale" ? nomAccessible : undefined}
      aria-label={variante === "laterale" || pastille > 0 ? nomAccessible : undefined}
    >
      <Icone size={variante === "bas" ? 22 : 19} strokeWidth={1.9} aria-hidden="true" />
      <span className="lien-nav__libelle">{variante === "bas" ? entree.libelleCourt : entree.libelle}</span>
      {pastille > 0 && (
        <span className="lien-nav__pastille" data-testid={`pastille-${entree.id}`} aria-hidden="true">
          {pastille > 99 ? "99+" : pastille}
        </span>
      )}
      {!entree.disponible && variante === "laterale" && <span className="lien-nav__bientot">Bientôt</span>}
    </button>
  );
}

function SelecteurComptes({
  comptes,
  visite,
  courantId,
  onBasculer,
  onRetour,
  apres,
}: {
  comptes: { id: string; nom: string; role: Role }[];
  visite: { nom: string; role: Role; patronNom: string } | null;
  courantId: string;
  onBasculer: (id: string) => Promise<void>;
  onRetour: () => Promise<void>;
  apres: () => void;
}) {
  const [enCours, setEnCours] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  async function lancer(cle: string, action: () => Promise<void>) {
    setEnCours(cle);
    setErreur(null);
    try {
      await action();
      apres();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Changement de compte impossible.");
    } finally {
      setEnCours(null);
    }
  }
  const autres = comptes.filter((c) => c.id !== courantId);
  if (!visite && autres.length === 0) return null;
  return (
    <div className="selecteur-comptes" data-testid="selecteur-comptes">
      <p className="hc-text-label texte-discret selecteur-comptes__titre">Changer de compte</p>
      {visite && (
        <button type="button" className="coquille__item-menu selecteur-comptes__retour" role="menuitem" disabled={enCours !== null} onClick={() => void lancer("retour", onRetour)}>
          <Undo2 size={17} aria-hidden="true" />
          <span>Revenir à mon compte<small>{visite.patronNom} · Patron</small></span>
        </button>
      )}
      {autres.map((c) => (
        <button key={c.id} type="button" className="coquille__item-menu" role="menuitem" disabled={enCours !== null} onClick={() => void lancer(c.id, () => onBasculer(c.id))}>
          <span className="coquille__avatar coquille__avatar--petit" aria-hidden="true">{initiales(c.nom)}</span>
          <span>{c.nom}<small>{enCours === c.id ? "Ouverture…" : LIBELLE_ROLE[c.role]}</small></span>
        </button>
      ))}
      {erreur && <p role="alert" className="hc-text-caption texte-erreur selecteur-comptes__erreur">{erreur}</p>}
    </div>
  );
}

export function Coquille({
  utilisateur,
  pageActive,
  onNaviguer,
  themeSombre,
  onBasculerTheme,
  onDeconnexion,
  onRechercherChambre,
  notifications,
  nonLues,
  onOuvrirNotification,
  onCouperAlerteStock,
  onToutMarquerLu,
  onEffacerNotification,
  onToutEffacer,
  comptes,
  visite,
  onBasculer,
  onRetourCompte,
  onOuvrirComptes,
  resumeAbonnement,
  pastilles,
  indicateurSynchro,
  bandeau,
  children,
}: CoquilleProps) {
  const [menuMobileOuvert, setMenuMobileOuvert] = useState(false);
  const [menuProfilOuvert, setMenuProfilOuvert] = useState(false);
  const [notificationsOuvertes, setNotificationsOuvertes] = useState(false);
  const [coupes, setCoupes] = useState<Record<string, "occupe" | "fait">>({});
  const [confirmerToutEffacer, setConfirmerToutEffacer] = useState(false);
  const [recherche, setRecherche] = useState("");
  const [barreReduitePrefereeParUtilisateur, setBarreReduite] = useState(barreReduitePreferee);
  const fenetreCompacte = useFenetreCompacte();
  const barreReduite = barreReduitePrefereeParUtilisateur || fenetreCompacte;
  // Changer de compte : réservé au PATRON (ou au patron en cours de visite sur le compte d'un employé). Les autres rôles n'y ont aucun accès.
  const peutChangerDeCompte = utilisateur.role === Role.PATRON || visite != null;
  const sections = sectionsPourRole(utilisateur.role, peutOperer(utilisateur), utilisateur.cuisineActivee === true, utilisateur.fonctions);
  const barreDuBas = entreesBarreDuBas(utilisateur.role, peutOperer(utilisateur), utilisateur.cuisineActivee === true, utilisateur.fonctions);
  // La recherche mène à l'écran Chambres : sans la réception, elle n'a plus de sens.
  const rechercheDisponible = fonctionOuverte(utilisateur, "RECEPTION");

  const refProfil = useFermetureExterne(menuProfilOuvert, () => setMenuProfilOuvert(false));
  const refNotifications = useFermetureExterne(notificationsOuvertes, () => setNotificationsOuvertes(false));
  const refBoutonProfil = useRef<HTMLButtonElement>(null);
  const refMenuProfil = useRef<HTMLDivElement>(null);
  const refContenu = useRef<HTMLElement>(null);
  const refRecherche = useRef<HTMLInputElement>(null);

  // La barre latérale peut être plus longue que la fenêtre : l'entrée de la page ouverte reste toujours visible.
  useEffect(() => {
    document.querySelector<HTMLElement>(".coquille__laterale .lien-nav--actif")?.scrollIntoView({ block: "nearest" });
  }, [pageActive]);

  // Raccourci clavier : Ctrl+K (ou Cmd+K) met le curseur dans la recherche, de n'importe quel écran.
  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && refRecherche.current) {
        e.preventDefault();
        refRecherche.current.focus();
        refRecherche.current.select();
      }
    };
    window.addEventListener("keydown", surTouche);
    return () => window.removeEventListener("keydown", surTouche);
  }, []);

  // Titre de la fenêtre = écran courant (premier élément annoncé par un lecteur d'écran, et nom de l'onglet/tâche).
  useTitrePage(libellePage(pageActive));

  // Le tiroir mobile est en plein écran (pas de zone "en dehors" à cliquer) : Échap le ferme, le focus
  // reste piégé dedans tant qu'il est ouvert et revient au bouton qui l'a ouvert à la fermeture.
  const refTiroir = useDialogue<HTMLDivElement>({ actif: menuMobileOuvert, onEchap: () => setMenuMobileOuvert(false) });

  // Menu du profil (role="menu") : focus sur le premier choix à l'ouverture, flèches pour naviguer, Échap rend le focus au bouton.
  useEffect(() => {
    if (menuProfilOuvert) refMenuProfil.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [menuProfilOuvert]);

  const surToucheMenuProfil = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      setMenuProfilOuvert(false);
      refBoutonProfil.current?.focus();
      return;
    }
    if (e.key === "Tab") {
      // Tab quitte le menu : on le referme et le focus repart du bouton d'origine (pas d'élément perdu).
      setMenuProfilOuvert(false);
      refBoutonProfil.current?.focus();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    const items = Array.from(refMenuProfil.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    if (items.length === 0) return;
    e.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLElement);
    const suivant =
      e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
    items[suivant]!.focus();
  };

  const basculerBarre = () => {
    setBarreReduite((valeur) => {
      try {
        localStorage.setItem(CLE_BARRE_REDUITE, String(!valeur));
      } catch {
        // Stockage indisponible : la préférence vaut pour la session en cours seulement.
      }
      return !valeur;
    });
  };

  const naviguer = (page: IdPage) => {
    setMenuMobileOuvert(false);
    onNaviguer(page);
  };

  const lancerRecherche = () => {
    if (!recherche.trim()) return;
    onRechercherChambre(recherche.trim());
    onNaviguer("chambres");
  };

  const navigationComplete = (
    <>
      {sections.map((section, index) => (
        <div className="nav-section" key={section.titre ?? `section-${index}`}>
          {section.titre && <p className="hc-text-label nav-section__titre">{section.titre}</p>}
          {section.entrees.map((entree) => (
            <LienNavigation
              key={entree.id}
              entree={entree}
              actif={(entree.id === pageActive || entree.id === pageDeLaBarre(pageActive))}
              onNaviguer={naviguer}
              variante="laterale"
              pastille={pastilles?.[entree.id]}
            />
          ))}
        </div>
      ))}
    </>
  );

  return (
    <div className={`coquille${barreReduite ? " coquille--reduite" : ""}`}>
      <button type="button" className="coquille__evitement" onClick={() => refContenu.current?.focus()}>
        Aller au contenu
      </button>
      <aside className="coquille__laterale" aria-label="Navigation principale">
        {!fenetreCompacte && (
        <button
          type="button"
          className="coquille__bascule"
          onClick={basculerBarre}
          aria-label={barreReduite ? "Agrandir la barre latérale" : "Réduire la barre latérale"}
          aria-expanded={!barreReduite}
          title={barreReduite ? "Agrandir la barre latérale" : "Réduire la barre latérale"}
        >
          {barreReduite ? <ChevronRight size={16} aria-hidden="true" /> : <ChevronLeft size={16} aria-hidden="true" />}
        </button>
        )}
        <div className="coquille__marque">
          <img className="coquille__logo coquille__logo-img" src={logoHotelSaver} alt="" />
          <span className="coquille__marque-textes">
            <span className="hc-text-heading coquille__nom-hotel">HotelSaver</span>
            <span className="coquille__slogan">Gestion hôtelière</span>
          </span>
        </div>
        <nav className="coquille__nav">{navigationComplete}</nav>
        <div className="coquille__pied-laterale">
          <LienNavigation
            entree={{ id: "parametres", libelle: "Réglages", libelleCourt: "Réglages", disponible: true }}
            actif={pageDeLaBarre(pageActive) === "parametres"}
            onNaviguer={naviguer}
            variante="laterale"
          />
          {/* Carte du profil : l'abonnement reste toujours à un clic (pastille), quoi qu'il y ait dans Réglages. */}
          <button
            type="button"
            className="carte-profil"
            data-testid="carte-profil"
            onClick={() => naviguer("abonnement")}
            title={resumeAbonnement ? `${resumeAbonnement.titre} : voir l'abonnement` : "Voir l'abonnement"}
          >
            <span className="coquille__avatar" aria-hidden="true">
              {initiales(utilisateur.nom)}
            </span>
            <span className="carte-profil__textes">
              <span className="hc-text-body-strong carte-profil__nom">{utilisateur.nom}</span>
              <span className="hc-text-caption carte-profil__role">{LIBELLE_ROLE[utilisateur.role]}</span>
              {resumeAbonnement && (
                <span className={`carte-profil__pastille carte-profil__pastille--${resumeAbonnement.niveau}`}>
                  {resumeAbonnement.titre} ›
                </span>
              )}
            </span>
          </button>
        </div>
      </aside>

      <div className="coquille__principale">
        <header className="coquille__haut">
          <button
            type="button"
            className="coquille__bouton-icone coquille__seulement-etroit"
            onClick={() => setMenuMobileOuvert(true)}
            aria-label="Ouvrir le menu"
          >
            <Menu size={22} aria-hidden="true" />
          </button>

          <span className="coquille__marque-etroit coquille__seulement-etroit">
            <img className="coquille__logo-mini" src={logoHotelSaver} alt="" />
            HotelSaver
          </span>

          {rechercheDisponible ? (
          <label className="coquille__recherche coquille__masque-etroit">
            <Search size={18} aria-hidden="true" />
            <span className="visuellement-cache">Rechercher une chambre (Ctrl+K)</span>
            <input
              ref={refRecherche}
              type="search"
              placeholder="Rechercher une chambre…"
              value={recherche}
              onChange={(e) => setRecherche(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") lancerRecherche();
              }}
            />
            <kbd className="coquille__raccourci" aria-hidden="true">Ctrl K</kbd>
          </label>
          ) : (
            <span className="coquille__recherche-vide coquille__masque-etroit" aria-hidden="true" />
          )}

          <div className="coquille__actions-haut">
            {indicateurSynchro}
            <div className="coquille__menu-conteneur" ref={refNotifications}>
              <button
                type="button"
                className="coquille__bouton-icone-rond"
                onClick={() => setNotificationsOuvertes((v) => !v)}
                aria-label={nonLues > 0 ? `Notifications (${nonLues} non lues)` : "Notifications"}
                aria-expanded={notificationsOuvertes}
                aria-controls="panneau-notifications"
              >
                <Bell size={19} aria-hidden="true" />
                {nonLues > 0 && <span className="coquille__pastille">{nonLues > 9 ? "9+" : nonLues}</span>}
              </button>
              {notificationsOuvertes && (
                <div
                  id="panneau-notifications"
                  className="coquille__menu-deroulant coquille__menu-deroulant--notifications"
                  role="region"
                  aria-label="Notifications"
                >
                  <div className="coquille__notifications-entete">
                    <p className="hc-text-body-strong">Notifications</p>
                    <span className="coquille__notifications-actions">
                      {nonLues > 0 && (
                        <button type="button" className="coquille__lien-discret" onClick={onToutMarquerLu}>
                          Tout lire
                        </button>
                      )}
                      {onToutEffacer && notifications.length > 0 && !confirmerToutEffacer && (
                        <button type="button" className="coquille__lien-discret coquille__lien-discret--danger" onClick={() => setConfirmerToutEffacer(true)}>
                          Tout effacer
                        </button>
                      )}
                    </span>
                  </div>
                  {confirmerToutEffacer && (
                    <div className="coquille__notifications-confirmation" role="alertdialog" aria-label="Tout effacer ?">
                      <p className="hc-text-caption">Effacer toutes vos notifications ? Les autres personnes gardent les leurs.</p>
                      <span className="coquille__notifications-actions">
                        <button type="button" className="coquille__lien-discret" onClick={() => setConfirmerToutEffacer(false)}>
                          Annuler
                        </button>
                        <button
                          type="button"
                          className="coquille__lien-discret coquille__lien-discret--danger"
                          onClick={() => {
                            setConfirmerToutEffacer(false);
                            onToutEffacer?.();
                          }}
                        >
                          Oui, tout effacer
                        </button>
                      </span>
                    </div>
                  )}
                  {notifications.length === 0 ? (
                    <p className="hc-text-caption texte-discret">Aucune notification pour le moment.</p>
                  ) : (
                    <ul className="coquille__notifications-liste">
                      {[
                        { cle: "nouvelles", titre: "Nouvelles", liste: notifications.filter((n) => !n.lue) },
                        { cle: "lues", titre: "Déjà lues", liste: notifications.filter((n) => n.lue) },
                      ]
                        .filter((groupe) => groupe.liste.length > 0)
                        .map((groupe) => (
                          <React.Fragment key={groupe.cle}>
                            <li className="coquille__notifications-groupe hc-text-label texte-discret" aria-hidden="true">
                              {groupe.titre}
                            </li>
                            {groupe.liste.map((n) => {
                              return (
                                <li key={n.id} className="coquille__notifications-ligne">
                                  <button
                                    type="button"
                                    className={`coquille__notification${n.lue ? "" : " coquille__notification--non-lue"}`}
                                    onClick={() => {
                                      setNotificationsOuvertes(false);
                                      onOuvrirNotification(n);
                                    }}
                                  >
                                    <span className="hc-text-body-strong">{n.titre}</span>
                                    <span className="hc-text-caption">{n.corps}</span>
                                    <span className="hc-text-caption texte-discret">{formaterDateNotification(n.createdAt)}</span>
                                  </button>
                                  {onEffacerNotification && (
                                    <button
                                      type="button"
                                      className="coquille__notification-effacer"
                                      aria-label={`Effacer la notification : ${n.titre}`}
                                      title="Effacer"
                                      onClick={() => onEffacerNotification(n.id)}
                                    >
                                      <X size={15} aria-hidden="true" />
                                    </button>
                                  )}
                                  {onCouperAlerteStock && (n.type === "STOCK_BAS" || n.type === "STOCK_EPUISE") && n.lien.id && (
                                    <button
                                      type="button"
                                      className="coquille__notification-couper hc-text-caption"
                                      disabled={coupes[n.lien.id] !== undefined}
                                      onClick={() => {
                                        const produitId = n.lien.id!;
                                        setCoupes((c) => ({ ...c, [produitId]: "occupe" }));
                                        void onCouperAlerteStock(produitId).then(
                                          () => setCoupes((c) => ({ ...c, [produitId]: "fait" })),
                                          () =>
                                            setCoupes((c) => {
                                              const { [produitId]: _retire, ...reste } = c;
                                              return reste;
                                            })
                                        );
                                      }}
                                    >
                                      {coupes[n.lien.id] === "fait" ? "C'est coupé : ce produit ne vous sera plus annoncé" : "Ne plus m'alerter pour ce produit"}
                                    </button>
                                  )}
                                </li>
                              );
                            })}
                          </React.Fragment>
                        ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            {peutChangerDeCompte && visite && onRetourCompte && (
              <button
                type="button"
                className="coquille__retour-compte coquille__masque-etroit"
                data-testid="retour-compte"
                onClick={() => void onRetourCompte().catch((e: Error) => window.alert(e.message))}
                title={`Revenir à mon compte (${visite.patronNom})`}
              >
                <Undo2 size={15} aria-hidden="true" /> Mon compte
              </button>
            )}
            <button
              type="button"
              className="coquille__bouton-icone-rond coquille__masque-etroit"
              onClick={onBasculerTheme}
              aria-label={themeSombre ? "Mode clair" : "Mode sombre"}
              title={themeSombre ? "Mode clair" : "Mode sombre"}
            >
              {themeSombre ? <Sun size={19} aria-hidden="true" /> : <Moon size={19} aria-hidden="true" />}
            </button>

            <div className="coquille__menu-conteneur coquille__masque-etroit" ref={refProfil}>
              <button
                type="button"
                className={`coquille__utilisateur${visite ? " coquille__utilisateur--visite" : ""}`}
                data-testid="utilisateur-connecte"
                ref={refBoutonProfil}
                onClick={() => {
                  if (!menuProfilOuvert) onOuvrirComptes?.();
                  setMenuProfilOuvert((v) => !v);
                }}
                aria-expanded={menuProfilOuvert}
                aria-haspopup="menu"
              >
                <span className="coquille__avatar" aria-hidden="true">
                  {initiales(utilisateur.nom)}
                </span>
                <span className="coquille__identite coquille__masque-etroit">
                  <span className="hc-text-body-strong">{utilisateur.nom}</span>
                  <span className="hc-text-caption coquille__role">{LIBELLE_ROLE[utilisateur.role]}</span>
                </span>
                <ChevronDown size={16} className="coquille__masque-etroit" aria-hidden="true" />
              </button>
              {menuProfilOuvert && (
                <div className="coquille__menu-deroulant" role="menu" aria-label="Mon compte" ref={refMenuProfil} onKeyDown={surToucheMenuProfil}>
                  <p className="hc-text-body-strong coquille__menu-entete" role="presentation">{utilisateur.nom}</p>
                  <p className="hc-text-caption texte-discret coquille__menu-sous-entete" role="presentation">
                    {LIBELLE_ROLE[utilisateur.role]}
                  </p>
                  {peutChangerDeCompte && onBasculer && onRetourCompte && (
                    <SelecteurComptes
                      comptes={comptes ?? []}
                      visite={visite ?? null}
                      courantId={utilisateur.userId}
                      onBasculer={onBasculer}
                      onRetour={onRetourCompte}
                      apres={() => setMenuProfilOuvert(false)}
                    />
                  )}
                  <button
                    type="button"
                    className="coquille__item-menu"
                    role="menuitem"
                    onClick={() => {
                      setMenuProfilOuvert(false);
                      naviguer("parametres");
                    }}
                  >
                    <Settings size={17} aria-hidden="true" />
                    Réglages
                  </button>
                  <button
                    type="button"
                    className="coquille__item-menu"
                    role="menuitem"
                    onClick={() => {
                      setMenuProfilOuvert(false);
                      naviguer("abonnement");
                    }}
                  >
                    <CreditCard size={17} aria-hidden="true" />
                    Abonnement
                  </button>
                  <button
                    type="button"
                    className="coquille__item-menu coquille__item-menu--danger"
                    role="menuitem"
                    onClick={onDeconnexion}
                  >
                    <LogOut size={17} aria-hidden="true" />
                    Déconnexion
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>
        {bandeau}

        {/* Fenêtre étroite : l'avatar/nom/rôle de la barre du haut est masqué
            (faute de place) ; cette ligne le remplace, purement informative
            (Réglages/Déconnexion restent dans le tiroir « Plus »). */}
        <div className="coquille__accueil-etroit coquille__seulement-etroit" data-testid="accueil-mobile">
          <span className="coquille__avatar" aria-hidden="true">
            {initiales(utilisateur.nom)}
          </span>
          <span className="coquille__identite">
            <span className="hc-text-body-strong">Bonjour, {utilisateur.nom}</span>
            <span className="hc-text-caption coquille__role">{LIBELLE_ROLE[utilisateur.role]}</span>
          </span>
          {peutChangerDeCompte && visite && onRetourCompte && (
            <button type="button" className="coquille__retour-compte" onClick={() => void onRetourCompte().catch((e: Error) => window.alert(e.message))}>
              <Undo2 size={15} aria-hidden="true" /> Mon compte
            </button>
          )}
        </div>

        <main className="coquille__contenu" id="contenu-principal" tabIndex={-1} ref={refContenu}>
          {children}
        </main>
      </div>

      {/* Fenêtre étroite / tablette / mobile : barre de navigation en bas. */}
      <nav className="coquille__bas" aria-label="Navigation rapide">
        {barreDuBas.map((entree) => (
          <LienNavigation
            key={entree.id}
            entree={entree}
            actif={entree.id === pageActive}
            onNaviguer={naviguer}
            variante="bas"
            pastille={pastilles?.[entree.id]}
          />
        ))}
        <button type="button" className="lien-nav lien-nav--bas" onClick={() => setMenuMobileOuvert(true)}>
          <Menu size={22} strokeWidth={1.9} aria-hidden="true" />
          <span className="lien-nav__libelle">Plus</span>
        </button>
      </nav>

      {menuMobileOuvert && (
        <div className="coquille__tiroir" role="dialog" aria-modal="true" aria-label="Menu" ref={refTiroir}>
          <div className="coquille__tiroir-entete">
            <div className="coquille__marque">
              <img className="coquille__logo coquille__logo-img" src={logoHotelSaver} alt="" />
              <span className="hc-text-heading coquille__nom-hotel">HotelSaver</span>
            </div>
            <button
              type="button"
              className="coquille__bouton-icone"
              onClick={() => setMenuMobileOuvert(false)}
              aria-label="Fermer le menu"
            >
              <X size={22} aria-hidden="true" />
            </button>
          </div>
          <nav className="coquille__nav">
            {navigationComplete}
            <LienNavigation
              entree={{ id: "parametres", libelle: "Réglages", libelleCourt: "Réglages", disponible: true }}
              actif={pageDeLaBarre(pageActive) === "parametres"}
              onNaviguer={naviguer}
              variante="laterale"
            />
            <LienNavigation
              entree={{ id: "abonnement", libelle: "Abonnement", libelleCourt: "Abonnement", disponible: true }}
              actif={pageActive === "abonnement"}
              onNaviguer={naviguer}
              variante="laterale"
            />
          </nav>
          {peutChangerDeCompte && onBasculer && onRetourCompte && (
            <SelecteurComptes
              comptes={comptes ?? []}
              visite={visite ?? null}
              courantId={utilisateur.userId}
              onBasculer={onBasculer}
              onRetour={onRetourCompte}
              apres={() => setMenuMobileOuvert(false)}
            />
          )}
          <div className="coquille__pied-tiroir">
            <button type="button" className="lien-nav lien-nav--laterale lien-nav--danger" onClick={onDeconnexion}>
              <LogOut size={19} strokeWidth={1.9} aria-hidden="true" />
              <span className="lien-nav__libelle">Déconnexion</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

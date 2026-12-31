import * as React from "react";
import { useEffect, useState } from "react";
import type { ClientApi, DonneesModificationUtilisateur, ReinitialisationMotDePasse, Utilisateur } from "@hotel-chicago/api-client";
import { DESCRIPTION_ROLE, LIBELLE_ROLE as LIBELLE_ROLE_PARTAGE, Role, formaterTelephoneRdc, type PointDeVente } from "@hotel-chicago/types";
import { roleUnique, typePointDeVenteDuRole } from "@hotel-chicago/regles";
import { Button, ChampTelephone, StatusBadge, saisieDepuisTelephone, telephoneDepuisSaisie } from "@hotel-chicago/ui";
import { Users } from "lucide-react";
import { useConfirmation } from "../components/DialogueConfirmation";
import { PanneauFormulaire } from "../components/PanneauFormulaire";
import { GestionPointsDeVente } from "../components/GestionPointsDeVente";

export interface EcranUtilisateursProps {
  client: ClientApi;
}

/** Postes proposés à la création : ceux de tous les hôtels d'abord, puis ceux des grands hôtels (31/12/2026). */
const ROLES: Role[] = [Role.RECEPTIONNISTE, Role.CAFETARIA, Role.COMPTABLE, Role.CAISSIER, Role.MAGASINIER, Role.RESTAURANT, Role.PATRON];

const LIBELLE_ROLE: Record<Role, string> = { ...LIBELLE_ROLE_PARTAGE, [Role.RECEPTIONNISTE]: "Réceptionniste" };

/** Points de vente actifs qui conviennent à un poste (vendeur : les comptoirs ; cuisine : les restaurants). */
function pointsPourRole(points: PointDeVente[], role: Role): PointDeVente[] {
  const type = typePointDeVenteDuRole(role);
  return type ? points.filter((p) => p.actif && p.type === type) : [];
}

const LIBELLE_SOURCE: Record<ReinitialisationMotDePasse["source"], string> = {
  PATRON: "Par le patron",
  SUPER_ADMIN: "Par le support HotelSaver",
  LIEN_EMAIL: "Par la personne elle-même (lien reçu par e-mail)",
};

/** Historique des mots de passe réinitialisés (27/12/2026) : qui a changé le mot de passe de qui, et quand — jamais le mot de passe.
 * Chargé à l'ouverture seulement ; `version` change après chaque modification de compte pour rafraîchir la liste. */
function HistoriqueReinitialisations({ client, version }: { client: ClientApi; version: number }) {
  const [ouvert, setOuvert] = useState(false);
  const [lignes, setLignes] = useState<ReinitialisationMotDePasse[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    if (!ouvert) return;
    client.listerReinitialisationsMotDePasse().then(setLignes).catch((e: Error) => setErreur(e.message));
  }, [client, ouvert, version]);

  return (
    <details className="carte-tableau" style={{ marginTop: 16, padding: 12 }} onToggle={(e) => setOuvert((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="hc-text-body-strong" style={{ cursor: "pointer" }}>
        Mots de passe réinitialisés
      </summary>
      {erreur && <p role="alert" className="hc-text-body texte-erreur">{erreur}</p>}
      {!erreur && lignes === null && <p className="hc-text-body texte-discret">Chargement…</p>}
      {lignes?.length === 0 && <p className="hc-text-body texte-discret">Aucune réinitialisation pour le moment.</p>}
      {lignes && lignes.length > 0 && (
        <table className="tableau" data-testid="tableau-reinitialisations">
          <thead>
            <tr>
              <th>Date</th>
              <th>Compte</th>
              <th>Qui</th>
              <th>Comment</th>
            </tr>
          </thead>
          <tbody>
            {lignes.map((l) => (
              <tr key={l.id}>
                <td className="texte-discret">{new Date(l.createdAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</td>
                <td className="hc-text-body-strong">
                  {l.cibleNom} <span className="texte-discret">({LIBELLE_ROLE[l.cibleRole]})</span>
                </td>
                <td className="texte-discret">{l.auteurNom}</td>
                <td className="texte-discret">{LIBELLE_SOURCE[l.source]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </details>
  );
}

interface FormulaireCreation {
  nom: string;
  /** Saisie « 970 000 000 » : identifiant de connexion (obligatoire, 15/10/2026). */
  telephone: string;
  email: string;
  motDePasse: string;
  role: Role;
  /** Comptoir du vendeur ("" = pas encore choisi). */
  pointDeVenteId: string;
}

interface FormulaireEdition {
  nom: string;
  telephone: string;
  email: string;
  motDePasse: string;
  pointDeVenteId: string;
}

const FORMULAIRE_VIDE: FormulaireCreation = { nom: "", telephone: "", email: "", motDePasse: "", role: Role.CAFETARIA, pointDeVenteId: "" };

/**
 * Création et gestion des comptes du personnel (Phase 15) — PATRON
 * uniquement (route protégée dans EcranParametres). Le mot de passe est
 * choisi ici par le patron et communiqué directement à l'employé (pas de
 * génération automatique — voir apps/mobile/src/ecrans/EcranUtilisateurs.tsx,
 * même logique, même API). Depuis le 15/10/2026, chaque compte se connecte
 * avec son numéro de téléphone (obligatoire) ; l'e-mail est optionnel.
 */
export function EcranUtilisateurs({ client }: EcranUtilisateursProps) {
  const [utilisateurs, setUtilisateurs] = useState<Utilisateur[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [formulaireOuvert, setFormulaireOuvert] = useState(false);
  const [formulaire, setFormulaire] = useState<FormulaireCreation>(FORMULAIRE_VIDE);
  const [enEnvoi, setEnEnvoi] = useState(false);
  const [erreurFormulaire, setErreurFormulaire] = useState<string | null>(null);
  const [idEnCours, setIdEnCours] = useState<string | null>(null);
  // Compte en cours d'édition (Phase 16 : rotation des identifiants quand
  // un employé part — le compte de rôle est unique, on le modifie).
  const [edition, setEdition] = useState<Utilisateur | null>(null);
  const [formEdition, setFormEdition] = useState<FormulaireEdition>({ nom: "", telephone: "", email: "", motDePasse: "", pointDeVenteId: "" });
  const [points, setPoints] = useState<PointDeVente[]>([]);
  const [erreurEdition, setErreurEdition] = useState<string | null>(null);
  const { demander, dialogue } = useConfirmation();

  /** Postes uniques déjà pourvus (le patron seulement depuis le 31/12/2026 : les autres postes peuvent avoir plusieurs personnes). */
  const rolesPris = new Set((utilisateurs ?? []).map((u) => u.role).filter((r) => roleUnique(r)));
  const nomPoint = (id: string | null | undefined) => points.find((p) => p.id === id)?.nom ?? null;
  const pointsCreation = pointsPourRole(points, formulaire.role);

  const [versionHistorique, setVersionHistorique] = useState(0);

  function charger() {
    setVersionHistorique((v) => v + 1);
    client.listerUtilisateurs().then(setUtilisateurs).catch((e: Error) => setErreur(e.message));
    // Serveur d'avant les points de vente : liste vide, l'écran reste celui d'avant.
    client.listerPointsDeVente().then(setPoints).catch(() => setPoints([]));
  }

  useEffect(charger, [client]);

  function ouvrirEdition(utilisateur: Utilisateur) {
    setEdition(utilisateur);
    setFormEdition({
      nom: utilisateur.nom,
      telephone: saisieDepuisTelephone(utilisateur.telephone),
      email: utilisateur.email ?? "",
      motDePasse: "",
      pointDeVenteId: utilisateur.pointDeVenteId ?? "",
    });
    setErreurEdition(null);
  }

  async function enregistrerEdition() {
    if (!edition) return;
    const nom = formEdition.nom.trim();
    const email = formEdition.email.trim();
    const motDePasse = formEdition.motDePasse;
    const telephone = telephoneDepuisSaisie(formEdition.telephone);
    if (!nom || !telephone) {
      setErreurEdition("Le nom et un numéro de téléphone valide sont obligatoires.");
      return;
    }
    if (motDePasse && motDePasse.length < 8) {
      setErreurEdition("Le mot de passe doit contenir au moins 8 caractères (ou laisser vide pour ne pas le changer).");
      return;
    }
    const donnees: DonneesModificationUtilisateur = {};
    if (nom !== edition.nom) donnees.nom = nom;
    if (telephone !== edition.telephone) donnees.telephone = telephone;
    if (email !== (edition.email ?? "")) donnees.email = email;
    if (motDePasse) donnees.motDePasse = motDePasse;
    if (formEdition.pointDeVenteId && formEdition.pointDeVenteId !== (edition.pointDeVenteId ?? "")) donnees.pointDeVenteId = formEdition.pointDeVenteId;
    if (donnees.nom === undefined && donnees.telephone === undefined && donnees.email === undefined && !donnees.motDePasse && donnees.pointDeVenteId === undefined) {
      setEdition(null);
      return;
    }
    setEnEnvoi(true);
    setErreurEdition(null);
    try {
      await client.modifierUtilisateur(edition.id, donnees);
      setEdition(null);
      charger();
    } catch (e) {
      setErreurEdition(e instanceof Error ? e.message : "Erreur inconnue.");
    } finally {
      setEnEnvoi(false);
    }
  }

  async function creer() {
    const telephone = telephoneDepuisSaisie(formulaire.telephone);
    if (!formulaire.nom.trim() || !telephone || formulaire.motDePasse.length < 8) {
      setErreurFormulaire("Nom, numéro de téléphone valide et mot de passe (8 caractères minimum) sont obligatoires.");
      return;
    }
    if (formulaire.role === Role.CAFETARIA && pointsCreation.length > 1 && !formulaire.pointDeVenteId) {
      setErreurFormulaire("Choisissez le comptoir où travaillera ce vendeur.");
      return;
    }
    setEnEnvoi(true);
    setErreurFormulaire(null);
    try {
      await client.creerUtilisateur({
        nom: formulaire.nom.trim(),
        telephone,
        email: formulaire.email.trim() || undefined,
        motDePasse: formulaire.motDePasse,
        role: formulaire.role,
        // Un seul point possible : le serveur le choisit lui-même.
        pointDeVenteId: pointsCreation.length > 1 && formulaire.pointDeVenteId ? formulaire.pointDeVenteId : undefined,
      });
      setFormulaire(FORMULAIRE_VIDE);
      setFormulaireOuvert(false);
      charger();
    } catch (e) {
      setErreurFormulaire(e instanceof Error ? e.message : "Erreur inconnue.");
    } finally {
      setEnEnvoi(false);
    }
  }

  async function basculerActif(utilisateur: Utilisateur) {
    // Désactiver coupe l'accès d'un employé : confirmation nommée. (Réactiver est sans risque.)
    if (utilisateur.actif) {
      const confirme = await demander({
        titre: `Désactiver le compte de ${utilisateur.nom} (${LIBELLE_ROLE[utilisateur.role]}) ?`,
        message: "Cette personne ne pourra plus se connecter. Vous pourrez réactiver le compte à tout moment.",
        libelleConfirmer: "Désactiver le compte",
        destructif: true,
      });
      if (!confirme) return;
    }
    setIdEnCours(utilisateur.id);
    setErreur(null);
    try {
      await client.changerStatutUtilisateur(utilisateur.id, !utilisateur.actif);
      charger();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Erreur inconnue.");
    } finally {
      setIdEnCours(null);
    }
  }

  return (
    <div className="page">
      <header className="page__entete">
        <div>
          <h1 className="hc-text-display-md page__titre">Utilisateurs</h1>
          <p className="hc-text-body page__sous-titre">Comptes du personnel de cet hôtel.</p>
        </div>
        <Button type="button" onClick={() => setFormulaireOuvert((v) => !v)}>
          {formulaireOuvert ? "Annuler" : "Nouveau compte"}
        </Button>
      </header>

      {erreur && (
        <p role="alert" className="hc-text-body texte-erreur">
          {erreur}
        </p>
      )}

      {formulaireOuvert && (
        <PanneauFormulaire
          titre="Nouveau compte"
          sousTitre="Le mot de passe est choisi ici et communiqué à l'employé."
          onFermer={() => !enEnvoi && setFormulaireOuvert(false)}
          erreur={erreurFormulaire}
          actions={
            <>
              <Button type="button" variant="secondary" onClick={() => setFormulaireOuvert(false)} disabled={enEnvoi}>
                Annuler
              </Button>
              <Button type="button" onClick={creer} disabled={enEnvoi}>
                {enEnvoi ? "…" : "Créer le compte"}
              </Button>
            </>
          }
        >
          <div className="champs-grille">
            <div className="champ">
              <label className="hc-text-label" htmlFor="champ-nom-utilisateur">
                Nom
              </label>
              <input
                id="champ-nom-utilisateur"
                value={formulaire.nom}
                onChange={(e) => setFormulaire((f) => ({ ...f, nom: e.target.value }))}
                placeholder="Ex. Jeanne Kabila"
              />
            </div>
            <div className="champ">
              <label className="hc-text-label" htmlFor="champ-telephone-utilisateur">
                Téléphone (pour se connecter)
              </label>
              <ChampTelephone
                id="champ-telephone-utilisateur"
                value={formulaire.telephone}
                onChange={(v) => setFormulaire((f) => ({ ...f, telephone: v }))}
              />
            </div>
            <div className="champ">
              <label className="hc-text-label" htmlFor="champ-email-utilisateur">
                Email (optionnel)
              </label>
              <input
                id="champ-email-utilisateur"
                type="email"
                value={formulaire.email}
                onChange={(e) => setFormulaire((f) => ({ ...f, email: e.target.value }))}
                placeholder="jeanne@exemple.com"
              />
            </div>
            <div className="champ">
              <label className="hc-text-label" htmlFor="champ-mot-de-passe-utilisateur">
                Mot de passe
              </label>
              <input
                id="champ-mot-de-passe-utilisateur"
                type="password"
                value={formulaire.motDePasse}
                onChange={(e) => setFormulaire((f) => ({ ...f, motDePasse: e.target.value }))}
                placeholder="8 caractères minimum"
              />
            </div>
          </div>

          <p className="hc-text-label texte-discret" style={{ marginTop: "var(--hc-space-2)" }}>
            Rôle
          </p>
          <div className="puces" role="group" aria-label="Rôle">
            {ROLES.map((r) => {
              const pris = rolesPris.has(r);
              return (
                <button
                  key={r}
                  type="button"
                  className="puce"
                  aria-pressed={formulaire.role === r}
                  disabled={pris}
                  onClick={() => setFormulaire((f) => ({ ...f, role: r, pointDeVenteId: "" }))}
                >
                  {LIBELLE_ROLE[r]}
                  {pris ? " · déjà créé" : ""}
                </button>
              );
            })}
          </div>
          <p className="hc-text-caption texte-discret">{DESCRIPTION_ROLE[formulaire.role]}</p>
          {pointsCreation.length > 1 && (
            <div className="champ" style={{ marginTop: "var(--hc-space-2)" }}>
              <label className="hc-text-label" htmlFor="champ-point-utilisateur">
                {formulaire.role === Role.RESTAURANT ? "Restaurant" : "Comptoir"}
              </label>
              <select
                id="champ-point-utilisateur"
                value={formulaire.pointDeVenteId}
                onChange={(e) => setFormulaire((f) => ({ ...f, pointDeVenteId: e.target.value }))}
              >
                <option value="">— Choisir —</option>
                {pointsCreation.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nom}
                  </option>
                ))}
              </select>
            </div>
          )}
          {pointsCreation.length === 1 && (
            <p className="hc-text-caption texte-discret">Point de vente : {pointsCreation[0].nom}</p>
          )}
        </PanneauFormulaire>
      )}

      {edition && (
        <PanneauFormulaire
          titre={`Modifier — ${LIBELLE_ROLE[edition.role]}`}
          sousTitre="Changez le nom, le numéro, le mot de passe ou le point de vente de ce compte."
          onFermer={() => !enEnvoi && setEdition(null)}
          erreur={erreurEdition}
          actions={
            <>
              <Button type="button" variant="secondary" onClick={() => setEdition(null)}>
                Fermer
              </Button>
              <Button type="button" onClick={enregistrerEdition} disabled={enEnvoi}>
                {enEnvoi ? "…" : "Enregistrer"}
              </Button>
            </>
          }
        >
          <div className="champs-grille">
            <div className="champ">
              <label className="hc-text-label" htmlFor="edit-nom-utilisateur">
                Nom
              </label>
              <input
                id="edit-nom-utilisateur"
                value={formEdition.nom}
                onChange={(e) => setFormEdition((f) => ({ ...f, nom: e.target.value }))}
              />
            </div>
            <div className="champ">
              <label className="hc-text-label" htmlFor="edit-telephone-utilisateur">
                Téléphone (pour se connecter)
              </label>
              <ChampTelephone
                id="edit-telephone-utilisateur"
                value={formEdition.telephone}
                onChange={(v) => setFormEdition((f) => ({ ...f, telephone: v }))}
              />
            </div>
            <div className="champ">
              <label className="hc-text-label" htmlFor="edit-email-utilisateur">
                Email (optionnel)
              </label>
              <input
                id="edit-email-utilisateur"
                type="email"
                value={formEdition.email}
                onChange={(e) => setFormEdition((f) => ({ ...f, email: e.target.value }))}
              />
            </div>
            <div className="champ">
              <label className="hc-text-label" htmlFor="edit-mdp-utilisateur">
                Nouveau mot de passe
              </label>
              <input
                id="edit-mdp-utilisateur"
                type="password"
                value={formEdition.motDePasse}
                onChange={(e) => setFormEdition((f) => ({ ...f, motDePasse: e.target.value }))}
                placeholder="Laisser vide pour ne pas changer"
              />
            </div>
            {pointsPourRole(points, edition.role).length > 1 && (
              <div className="champ">
                <label className="hc-text-label" htmlFor="edit-point-utilisateur">
                  {edition.role === Role.RESTAURANT ? "Restaurant" : "Comptoir"}
                </label>
                <select
                  id="edit-point-utilisateur"
                  value={formEdition.pointDeVenteId}
                  onChange={(e) => setFormEdition((f) => ({ ...f, pointDeVenteId: e.target.value }))}
                >
                  {!formEdition.pointDeVenteId && <option value="">— Choisir —</option>}
                  {pointsPourRole(points, edition.role).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nom}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </PanneauFormulaire>
      )}

      {points.length > 0 && <GestionPointsDeVente client={client} points={points} onChange={charger} />}

      {utilisateurs === null && !erreur && <p className="hc-text-body texte-discret">Chargement…</p>}

      {utilisateurs?.length === 0 && (
        <div className="etat-vide">
          <Users size={32} strokeWidth={1.5} aria-hidden="true" />
          <p className="hc-text-subheading">Aucun compte enregistré</p>
        </div>
      )}

      {utilisateurs && utilisateurs.length > 0 && (
        <div className="carte-tableau" data-testid="tableau-utilisateurs">
          <table className="tableau">
            <thead>
              <tr>
                <th>Nom</th>
                <th>Téléphone</th>
                <th>Email</th>
                <th>Rôle</th>
                {points.length > 1 && <th>Point de vente</th>}
                <th>Statut</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {utilisateurs.map((u) => (
                <tr key={u.id}>
                  <td className="hc-text-body-strong">{u.nom}</td>
                  <td className="texte-discret">{u.telephone ? formaterTelephoneRdc(u.telephone) : "À compléter"}</td>
                  <td className="texte-discret">{u.email ?? "—"}</td>
                  <td className="texte-discret">{LIBELLE_ROLE[u.role]}</td>
                  {points.length > 1 && <td className="texte-discret">{nomPoint(u.pointDeVenteId) ?? "—"}</td>}
                  <td>
                    <StatusBadge tone={u.actif ? "success" : "danger"} label={u.actif ? "Actif" : "Désactivé"} />
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <Button type="button" variant="secondary" size="sm" aria-label={`Modifier le compte de ${u.nom}`} onClick={() => ouvrirEdition(u)}>
                      Modifier
                    </Button>{" "}
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      aria-label={`${u.actif ? "Désactiver" : "Activer"} le compte de ${u.nom}`}
                      onClick={() => basculerActif(u)}
                      disabled={idEnCours === u.id}
                    >
                      {idEnCours === u.id ? "…" : u.actif ? "Désactiver" : "Activer"}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <HistoriqueReinitialisations client={client} version={versionHistorique} />
      {dialogue}
    </div>
  );
}

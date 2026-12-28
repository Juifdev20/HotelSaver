import type { DonneesFormule, FichierDocumentVue, FormuleAdminVue, LicencesHotelVue, ParametresPlateformeVue, PaiementAbonnementVue, Devise, HotelAvecValidite, HotelCree, HotelSupprimeVue, MethodePaiementLicence, StatutLicence } from "@hotel-chicago/types";
import { ErreurApi } from "./client";

/** Champs de apps/api/src/super-admin/dto/creer-hotel.dto.ts (logoUrl omis :
 * aucun composant de téléversement n'existe nulle part dans ce projet, voir
 * DECISIONS.md Phases 4/5/6/7). */
export interface DonneesCreationHotel {
  nom: string;
  sousDomaine: string;
  emailContact?: string;
  telephoneContact?: string;
  adresse?: string;
}

/** Champs de apps/api/src/super-admin/dto/enregistrer-paiement.dto.ts
 * (Phase 12, suivi manuel des paiements). */
/** Activation d'une licence (super-admin). */
export interface DonneesActivationLicence {
  annees: 1 | 2 | 3;
  /** Somme reçue en main propre : information seulement. */
  montant?: number;
  devise?: Devise;
  methode?: MethodePaiementLicence;
  /** Frais de maintenance mensuels propres à cet hôtel (dollars) ; absent ou null = réglage de la plateforme. */
  fraisMaintenanceUsd?: number | null;
  note?: string;
}

/** Frais de maintenance reçus à la main : `mois` périodes de 30 jours (1, 3, 6 ou 12). */
export interface DonneesMaintenanceManuelle {
  mois: 1 | 3 | 6 | 12;
  montant: number;
  devise: Devise;
  methode: MethodePaiementLicence;
  note?: string;
}

export interface DonneesEnregistrementPaiement {
  montant: number;
  devise: Devise;
  methode: MethodePaiementLicence;
  periodeCouverteJusquau: string;
  note?: string;
}

/** Ligne de la liste de suivi des paiements d'abonnement (réponse de GET /super-admin/paiements-abonnement). */
export interface PaiementAbonnementSupport extends PaiementAbonnementVue {
  hotelId: string;
  hotelNom: string;
  sousDomaine: string;
  referenceDemande: string | null;
  referenceFournisseur: string | null;
}

/** Un paiement d'abonnement d'un hôtel vu par le super-admin (GET /super-admin/hotels/:id/paiements), annulés compris. */
export interface PaiementLicenceSuperAdmin {
  id: string;
  montant: number;
  devise: Devise;
  methode: MethodePaiementLicence;
  periodeCouverteJusquau: string;
  note: string | null;
  createdAt: string;
  /** MANUEL = saisi par le support (annulable) ; EN_LIGNE = Mobile Money réellement reçu (jamais annulable). */
  source: "MANUEL" | "EN_LIGNE";
  enregistreParNom: string | null;
  annuleLe: string | null;
  motifAnnulation: string | null;
}

/** Champ de apps/api/src/super-admin/dto/ajouter-domaine.dto.ts
 * (Phase 13, domaines personnalisés — onboarding manuel uniquement). */
export interface DonneesAjoutDomaine {
  domaine: string;
}

/**
 * Copie conforme de ClientApi (client.ts), mais pour les routes
 * /super-admin/hotels — identité d'authentification différente
 * (SuperAdminAuthentifie, pas UtilisateurAuthentifie), voir DECISIONS.md
 * Phase 3 : aussi net de sens de garder ce client séparé que de garder
 * SuperAdminAuthGuard séparé de SupabaseAuthGuard côté API.
 */
/** Une version des conditions d'utilisation, vue du super-admin. */
export interface VersionConditionsAdmin {
  id: string;
  version: number;
  texte: string;
  publieLe: string;
  publiePar: string | null;
  /** Hôtels inscrits en acceptant cette version (absent dans la réponse d'une publication). */
  hotelsAyantAccepte?: number;
}

/** Une version publiée d'un guide d'utilisation PDF, vue du super-admin. */
export interface VersionGuideAdmin {
  id: string;
  guide: "COMPLET" | "PATRON" | "RECEPTION" | "CAFETERIA";
  version: number;
  fichier: string;
  taille: number;
  edition: string | null;
  publieLe: string;
  publiePar: string | null;
}

/** Une ligne de GET /super-admin/hotels/reinitialisations-mot-de-passe (27/12/2026). */
export interface ReinitialisationMotDePasseAdmin {
  id: string;
  hotelNom: string;
  source: "PATRON" | "SUPER_ADMIN" | "LIEN_EMAIL";
  cibleNom: string;
  cibleRole: string;
  auteurNom: string;
  createdAt: string;
}

export class ClientSuperAdmin {
  constructor(
    private readonly baseUrl: string,
    private readonly getAccessToken: () => string | null
  ) {}

  async listerHotels(): Promise<HotelAvecValidite[]> {
    return this.requete<HotelAvecValidite[]>("/super-admin/hotels");
  }

  /** Hôtels supprimés automatiquement (essais abandonnés, jamais payés). */
  async listerHotelsSupprimes(): Promise<HotelSupprimeVue[]> {
    return this.requete<HotelSupprimeVue[]>("/super-admin/hotels/supprimes");
  }

  /** Paiements d'abonnement en ligne (tous hôtels) : en attente, réussis, échoués. */
  async listerPaiementsAbonnement(limite = 100): Promise<PaiementAbonnementSupport[]> {
    return this.requete<PaiementAbonnementSupport[]>(`/super-admin/paiements-abonnement?limite=${limite}`);
  }

  /** Revérifie un paiement auprès de ScanLinkPay (même classé en échec) et crédite l'hôtel s'il a bien abouti. */
  async reverifierPaiementAbonnement(id: string): Promise<PaiementAbonnementVue> {
    return this.requete<PaiementAbonnementVue>(`/super-admin/paiements-abonnement/${encodeURIComponent(id)}/reverifier`, { method: "POST" });
  }

  /** Formules d'abonnement : prix, plafond de chambres, fonctions incluses — tout se règle ici. */
  async listerFormules(): Promise<FormuleAdminVue[]> {
    return this.requete<FormuleAdminVue[]>("/super-admin/formules");
  }

  async creerFormule(dto: DonneesFormule & { code: string }): Promise<FormuleAdminVue> {
    return this.requete<FormuleAdminVue>("/super-admin/formules", { method: "POST", body: JSON.stringify(dto) });
  }

  async modifierFormule(code: string, dto: Partial<Omit<DonneesFormule, "code">>): Promise<FormuleAdminVue> {
    return this.requete<FormuleAdminVue>(`/super-admin/formules/${encodeURIComponent(code)}`, { method: "PATCH", body: JSON.stringify(dto) });
  }

  async supprimerFormule(code: string): Promise<void> {
    await this.requete<{ ok: true }>(`/super-admin/formules/${encodeURIComponent(code)}`, { method: "DELETE" });
  }

  /** Conditions d'utilisation (19/10/2026) : toutes les versions, la plus récente d'abord. */
  async listerConditions(): Promise<VersionConditionsAdmin[]> {
    return this.requete<VersionConditionsAdmin[]>("/super-admin/conditions");
  }

  /** Publie une NOUVELLE version : les inscriptions suivantes devront l'accepter. */
  async publierConditions(texte: string): Promise<VersionConditionsAdmin> {
    return this.requete<VersionConditionsAdmin>("/super-admin/conditions", { method: "POST", body: JSON.stringify({ texte }) });
  }

  /** Guides d'utilisation PDF (20/10/2026) : toutes les versions publiées. */
  async listerGuides(): Promise<VersionGuideAdmin[]> {
    return this.requete<VersionGuideAdmin[]>("/super-admin/guides");
  }

  /**
   * Publie une nouvelle version d'un guide : le serveur donne une adresse d'envoi à usage unique, le PDF y est déposé
   * DIRECTEMENT (sans passer par l'API, fichiers de plusieurs dizaines de Mo), puis la version est enregistrée.
   */
  async publierGuide(guide: VersionGuideAdmin["guide"], fichier: Blob, edition?: string): Promise<VersionGuideAdmin> {
    const { chemin, urlEnvoi } = await this.requete<{ chemin: string; urlEnvoi: string }>("/super-admin/guides/envoi", {
      method: "POST",
      body: JSON.stringify({ guide }),
    });
    const envoi = await fetch(urlEnvoi, { method: "PUT", headers: { "Content-Type": "application/pdf", "x-upsert": "false" }, body: fichier });
    if (!envoi.ok) {
      const detail = await envoi.text().catch(() => "");
      throw new Error(`Envoi du PDF refusé par le stockage (${envoi.status})${/size|large/i.test(detail) ? " : fichier trop lourd (50 Mo au plus)." : "."}`);
    }
    return this.requete<VersionGuideAdmin>("/super-admin/guides", { method: "POST", body: JSON.stringify({ guide, chemin, edition }) });
  }

  /** Lien de contrôle (5 minutes) vers une version publiée. */
  async lienGuide(id: string): Promise<{ url: string }> {
    return this.requete<{ url: string }>(`/super-admin/guides/${encodeURIComponent(id)}/lien`);
  }

  async lireParametresAbonnement(): Promise<ParametresPlateformeVue> {
    return this.requete<ParametresPlateformeVue>("/super-admin/parametres-abonnement");
  }

  async modifierParametresAbonnement(dto: Partial<ParametresPlateformeVue>): Promise<ParametresPlateformeVue> {
    return this.requete<ParametresPlateformeVue>("/super-admin/parametres-abonnement", { method: "PATCH", body: JSON.stringify(dto) });
  }

  /** Attribue la formule d'un hôtel sans paiement (hôtel créé à la main, geste commercial). null = aucune. */
  async changerFormuleHotel(hotelId: string, formule: string | null): Promise<{ id: string; formule: string | null }> {
    return this.requete(`/super-admin/hotels/${encodeURIComponent(hotelId)}/formule`, { method: "PATCH", body: JSON.stringify({ formule }) });
  }

  async creerHotel(dto: DonneesCreationHotel): Promise<HotelCree> {
    return this.requete<HotelCree>("/super-admin/hotels", {
      method: "POST",
      body: JSON.stringify(dto),
    });
  }

  async changerStatutHotel(id: string, statutLicence: StatutLicence): Promise<HotelCree> {
    return this.requete<HotelCree>(`/super-admin/hotels/${id}/statut`, {
      method: "PATCH",
      body: JSON.stringify({ statutLicence }),
    });
  }

  async enregistrerPaiement(hotelId: string, dto: DonneesEnregistrementPaiement) {
    return this.requete(`/super-admin/hotels/${hotelId}/paiements`, {
      method: "POST",
      body: JSON.stringify(dto),
    });
  }

  async ajouterDomaine(hotelId: string, dto: DonneesAjoutDomaine): Promise<HotelCree> {
    return this.requete<HotelCree>(`/super-admin/hotels/${hotelId}/domaine`, {
      method: "POST",
      body: JSON.stringify(dto),
    });
  }

  /** Mots de passe réinitialisés, tous hôtels confondus (200 dernières). Jamais le mot de passe. */
  async listerReinitialisationsMotDePasse(): Promise<ReinitialisationMotDePasseAdmin[]> {
    return this.requete<ReinitialisationMotDePasseAdmin[]>("/super-admin/hotels/reinitialisations-mot-de-passe");
  }

  /** Numéro de connexion et/ou nouveau mot de passe du patron (15/10/2026). */
  async modifierPatron(hotelId: string, dto: { telephone?: string; motDePasse?: string }) {
    return this.requete(`/super-admin/hotels/${hotelId}/patron`, {
      method: "PATCH",
      body: JSON.stringify(dto),
    });
  }

  async listerPaiements(hotelId: string): Promise<PaiementLicenceSuperAdmin[]> {
    return this.requete<PaiementLicenceSuperAdmin[]>(`/super-admin/hotels/${hotelId}/paiements`);
  }

  /** Annule un paiement saisi à la main (motif obligatoire, 17/10/2026) ; renvoie la liste à jour. */
  async annulerPaiement(hotelId: string, paiementId: string, motif: string): Promise<PaiementLicenceSuperAdmin[]> {
    return this.requete<PaiementLicenceSuperAdmin[]>(`/super-admin/hotels/${hotelId}/paiements/${paiementId}/annuler`, {
      method: "POST",
      body: JSON.stringify({ motif }),
    });
  }

  // --- Licences de 1, 2 ou 3 ans et frais de maintenance (11/11/2026)

  /** Les licences de l'hôtel (annulées comprises), ses paiements de maintenance et son état d'accès actuel. */
  async listerLicences(hotelId: string): Promise<LicencesHotelVue> {
    return this.requete<LicencesHotelVue>(`/super-admin/hotels/${hotelId}/licences`);
  }

  /** Active une licence après réception de l'argent en main propre. `fraisMaintenanceUsd` propre à l'hôtel (sinon le réglage de la plateforme). */
  async activerLicence(hotelId: string, dto: DonneesActivationLicence): Promise<LicencesHotelVue> {
    return this.requete<LicencesHotelVue>(`/super-admin/hotels/${hotelId}/licences`, { method: "POST", body: JSON.stringify(dto) });
  }

  /** Annule une licence (motif obligatoire) : elle ne compte plus nulle part. */
  async annulerLicence(hotelId: string, licenceId: string, motif: string): Promise<LicencesHotelVue> {
    return this.requete<LicencesHotelVue>(`/super-admin/hotels/${hotelId}/licences/${licenceId}/annuler`, { method: "POST", body: JSON.stringify({ motif }) });
  }

  /** Frais de maintenance reçus à la main (espèces, virement…) : prolonge l'échéance de `mois` périodes de 30 jours. */
  async enregistrerMaintenance(hotelId: string, dto: DonneesMaintenanceManuelle): Promise<LicencesHotelVue> {
    return this.requete<LicencesHotelVue>(`/super-admin/hotels/${hotelId}/maintenance`, { method: "POST", body: JSON.stringify(dto) });
  }

  /** Contrat de licence (PDF) : le texte exact figé à l'activation, avec cadres de signature. Le numéro est créé à la première demande pour une licence ancienne. */
  async contratLicencePdf(hotelId: string, licenceId: string): Promise<FichierDocumentVue> {
    return this.requete<FichierDocumentVue>(`/super-admin/hotels/${hotelId}/licences/${licenceId}/contrat`);
  }

  /** Reçu de licence (PDF) : la preuve d'achat numérotée. */
  async recuLicencePdf(hotelId: string, licenceId: string): Promise<FichierDocumentVue> {
    return this.requete<FichierDocumentVue>(`/super-admin/hotels/${hotelId}/licences/${licenceId}/recu`);
  }

  /** Dossier de preuve (PDF) : reçu, contrat, acceptation, exemplaire signé et paiements de maintenance en un seul document. */
  async dossierPreuvePdf(hotelId: string, licenceId: string): Promise<FichierDocumentVue> {
    return this.requete<FichierDocumentVue>(`/super-admin/hotels/${hotelId}/licences/${licenceId}/dossier`);
  }

  /** Reçu d'un paiement de maintenance (PDF), numéroté à la première édition. */
  async recuMaintenancePdf(hotelId: string, paiementId: string): Promise<FichierDocumentVue> {
    return this.requete<FichierDocumentVue>(`/super-admin/hotels/${hotelId}/maintenance/${paiementId}/recu`);
  }

  /** Enregistre le contrat signé sur papier, numérisé ou photographié (PDF, JPEG ou PNG, 8 Mo au plus). */
  async envoyerContratSigne(hotelId: string, licenceId: string, fichier: Blob, nom: string): Promise<{ ok: true }> {
    const form = new FormData();
    form.append("fichier", fichier, nom);
    return this.requete<{ ok: true }>(`/super-admin/hotels/${hotelId}/licences/${licenceId}/scan`, { method: "POST", body: form });
  }

  /** Relit le contrat signé enregistré. */
  async contratSigne(hotelId: string, licenceId: string): Promise<FichierDocumentVue> {
    return this.requete<FichierDocumentVue>(`/super-admin/hotels/${hotelId}/licences/${licenceId}/scan`);
  }

  /** Annule un paiement de maintenance saisi à la main (motif obligatoire). */
  async annulerMaintenance(hotelId: string, paiementId: string, motif: string): Promise<LicencesHotelVue> {
    return this.requete<LicencesHotelVue>(`/super-admin/hotels/${hotelId}/maintenance/${paiementId}/annuler`, { method: "POST", body: JSON.stringify({ motif }) });
  }

  async verifierDomaine(hotelId: string): Promise<HotelCree> {
    return this.requete<HotelCree>(`/super-admin/hotels/${hotelId}/domaine/verifier`, { method: "POST" });
  }

  async retirerDomaine(hotelId: string): Promise<HotelCree> {
    return this.requete<HotelCree>(`/super-admin/hotels/${hotelId}/domaine`, { method: "DELETE" });
  }

  private async requete<T>(chemin: string, options: RequestInit = {}): Promise<T> {
    const token = this.getAccessToken();
    // Un FormData (contrat signé) fixe lui-même son Content-Type, avec la frontière multipart : le forcer en JSON fait refuser le fichier (400).
    const estFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
    let reponse: Response;
    try {
      reponse = await fetch(`${this.baseUrl}${chemin}`, {
        ...options,
        headers: {
          ...(estFormData ? {} : { "Content-Type": "application/json" }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...options.headers,
        },
      });
    } catch {
      throw new ErreurApi(0, "Impossible de joindre le serveur. Vérifiez la connexion internet ou l'URL de l'API.");
    }

    if (!reponse.ok) {
      const corps = await reponse.json().catch(() => ({}));
      throw new ErreurApi(reponse.status, corps.message || `Erreur ${reponse.status} sur ${chemin}.`);
    }
    if (reponse.status === 204) return undefined as T;
    return reponse.json();
  }
}

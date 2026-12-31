import { Injectable, InternalServerErrorException } from "@nestjs/common";
import { randomUUID } from "crypto";
import { BUCKET_CONTRATS, BUCKET_GUIDES, BUCKET_JUSTIFICATIFS, BUCKET_MEDIA, BUCKET_RAPPORTS, NOM_FICHIER_VALIDE, prefixeUrlHotel } from "./urls-hotel";

/**
 * Stockage via l'API Storage de Supabase (clé service_role), comme
 * SupabaseAdminService le fait pour Auth. Deux buckets, créés à la demande au
 * premier envoi (pas de geste manuel dans le tableau de bord Supabase) :
 * - `hotel-media` : public, images WebP ≤ 2 Mo, un dossier par hôtel ;
 * - `rapports` : PRIVÉ, PDF mensuels des départements — lecture uniquement
 *   par URL signée délivrée après contrôle du hotelId du JWT (voir
 *   RapportsController), jamais d'URL publique ;
 * - `guides` : PRIVÉ, guides d'utilisation PDF — déposés par le super-admin, lus par URL signée après contrôle du rôle.
 */
@Injectable()
export class SupabaseStorageService {
  private bucketPret = false;
  private bucketRapportsPret = false;
  private bucketGuidesPret = false;
  private bucketContratsPret = false;
  private bucketJustificatifsPret = false;

  private config() {
    const cle = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const url = process.env.SUPABASE_URL;
    if (!cle || !url) {
      throw new InternalServerErrorException("SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY non configurés.");
    }
    return { cle, url };
  }

  private async assurerBucket(): Promise<void> {
    if (this.bucketPret) return;
    const { cle, url } = this.config();
    const reponse = await fetch(`${url}/storage/v1/bucket`, {
      method: "POST",
      headers: { apikey: cle, Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        id: BUCKET_MEDIA,
        name: BUCKET_MEDIA,
        public: true,
        // Filet de sécurité côté Supabase : le traitement sharp ne produit que du WebP léger.
        file_size_limit: 2 * 1024 * 1024,
        allowed_mime_types: ["image/webp"],
      }),
    });
    // 409/400 « already exists » : le bucket est déjà là, c'est le cas normal.
    if (!reponse.ok && reponse.status !== 409) {
      const corps = await reponse.text().catch(() => "");
      if (!/already exists|Duplicate/i.test(corps)) {
        throw new InternalServerErrorException(`Création du bucket refusée (${reponse.status}).`);
      }
    }
    this.bucketPret = true;
  }

  private async assurerBucketRapports(): Promise<void> {
    if (this.bucketRapportsPret) return;
    const { cle, url } = this.config();
    const reponse = await fetch(`${url}/storage/v1/bucket`, {
      method: "POST",
      headers: { apikey: cle, Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        id: BUCKET_RAPPORTS,
        name: BUCKET_RAPPORTS,
        // PRIVÉ : un rapport mensuel contient les chiffres de l'hôtel — jamais public.
        public: false,
        file_size_limit: 10 * 1024 * 1024,
        allowed_mime_types: ["application/pdf"],
      }),
    });
    if (!reponse.ok && reponse.status !== 409) {
      const corps = await reponse.text().catch(() => "");
      if (!/already exists|Duplicate/i.test(corps)) {
        throw new InternalServerErrorException(`Création du bucket rapports refusée (${reponse.status}).`);
      }
    }
    this.bucketRapportsPret = true;
  }

  /**
   * Enregistre un PDF dans le bucket privé `rapports` sous `chemin`
   * ({hotelId}/{periode}/{numero}.pdf). En cas de régénération du même
   * numéro — impossible par construction (version+1 → nouveau numero), mais
   * l'upload refuse l'écrasement par sécurité (`upsert: false`).
   */
  async envoyerRapportPdf(chemin: string, contenu: Buffer, ecraser = false): Promise<void> {
    await this.assurerBucketRapports();
    const { cle, url } = this.config();
    const reponse = await fetch(`${url}/storage/v1/object/${BUCKET_RAPPORTS}/${chemin}`, {
      method: "POST",
      headers: {
        apikey: cle,
        Authorization: `Bearer ${cle}`,
        "Content-Type": "application/pdf",
        // Écraser n'est permis que pour un document « vivant » à chemin fixe (export des dépenses d'une période) : sinon chaque téléchargement
        // laisserait un nouveau fichier à jamais dans le bucket.
        "x-upsert": ecraser ? "true" : "false",
      },
      body: contenu,
    });
    if (!reponse.ok) {
      const corps = await reponse.text().catch(() => "");
      throw new InternalServerErrorException(`Envoi du rapport refusé (${reponse.status}) : ${corps.slice(0, 200)}`);
    }
  }

  /** URL signée à durée courte pour ouvrir un PDF du bucket privé. */
  async urlSigneeRapport(chemin: string, secondes = 300): Promise<string> {
    const { cle, url } = this.config();
    const reponse = await fetch(`${url}/storage/v1/object/sign/${BUCKET_RAPPORTS}/${chemin}`, {
      method: "POST",
      headers: { apikey: cle, Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
      body: JSON.stringify({ expiresIn: secondes }),
    });
    if (!reponse.ok) {
      const corps = await reponse.text().catch(() => "");
      throw new InternalServerErrorException(`Signature du lien refusée (${reponse.status}) : ${corps.slice(0, 200)}`);
    }
    const corps = (await reponse.json()) as { signedURL?: string };
    if (!corps.signedURL) {
      throw new InternalServerErrorException("Réponse de signature sans URL.");
    }
    return `${url}/storage/v1${corps.signedURL}`;
  }

  private async assurerBucketGuides(): Promise<void> {
    if (this.bucketGuidesPret) return;
    const { cle, url } = this.config();
    const reponse = await fetch(`${url}/storage/v1/bucket`, {
      method: "POST",
      headers: { apikey: cle, Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        id: BUCKET_GUIDES,
        name: BUCKET_GUIDES,
        // PRIVÉ : le guide est réservé aux clients connectés.
        public: false,
        file_size_limit: 50 * 1024 * 1024,
        allowed_mime_types: ["application/pdf"],
      }),
    });
    if (!reponse.ok && reponse.status !== 409) {
      const corps = await reponse.text().catch(() => "");
      if (!/already exists|Duplicate/i.test(corps)) {
        throw new InternalServerErrorException(`Création du bucket guides refusée (${reponse.status}).`);
      }
    }
    this.bucketGuidesPret = true;
  }

  /**
   * Adresse d'envoi à usage unique (2 h, Supabase) pour déposer un guide PDF sous `chemin` : le super-admin envoie le fichier
   * DIRECTEMENT au stockage (PUT), sans le faire transiter par l'API (fichiers de plusieurs dizaines de Mo).
   */
  async urlEnvoiGuide(chemin: string): Promise<string> {
    await this.assurerBucketGuides();
    const { cle, url } = this.config();
    const reponse = await fetch(`${url}/storage/v1/object/upload/sign/${BUCKET_GUIDES}/${chemin}`, {
      method: "POST",
      headers: { apikey: cle, Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
      body: "{}",
    });
    if (!reponse.ok) {
      const corps = await reponse.text().catch(() => "");
      throw new InternalServerErrorException(`Préparation de l'envoi refusée (${reponse.status}) : ${corps.slice(0, 200)}`);
    }
    const corps = (await reponse.json()) as { url?: string };
    if (!corps.url) throw new InternalServerErrorException("Réponse de préparation sans adresse d'envoi.");
    return `${url}/storage/v1${corps.url}`;
  }

  /** Taille (octets) d'un guide déposé, ou null s'il n'existe pas. */
  async tailleGuide(chemin: string): Promise<number | null> {
    const { cle, url } = this.config();
    const i = chemin.lastIndexOf("/");
    const reponse = await fetch(`${url}/storage/v1/object/list/${BUCKET_GUIDES}`, {
      method: "POST",
      headers: { apikey: cle, Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prefix: chemin.slice(0, i), search: chemin.slice(i + 1), limit: 10 }),
    });
    if (!reponse.ok) return null;
    const elements = (await reponse.json()) as { name: string; metadata?: { size?: number } | null }[];
    const fichier = elements.find((e) => e.name === chemin.slice(i + 1));
    return fichier ? (fichier.metadata?.size ?? 0) : null;
  }

  private async assurerBucketContrats(): Promise<void> {
    if (this.bucketContratsPret) return;
    const { cle, url } = this.config();
    const reponse = await fetch(`${url}/storage/v1/bucket`, {
      method: "POST",
      headers: { apikey: cle, Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        id: BUCKET_CONTRATS,
        name: BUCKET_CONTRATS,
        // PRIVÉ : ce sont des pièces de preuve, lues seulement par le super-admin à travers l'API.
        public: false,
        file_size_limit: 10 * 1024 * 1024,
        allowed_mime_types: ["application/pdf", "image/jpeg", "image/png"],
      }),
    });
    if (!reponse.ok && reponse.status !== 409) {
      const corps = await reponse.text().catch(() => "");
      if (!/already exists|Duplicate/i.test(corps)) {
        throw new InternalServerErrorException(`Création du bucket contrats refusée (${reponse.status}).`);
      }
    }
    this.bucketContratsPret = true;
  }

  /** Dépose un exemplaire signé. Jamais d'écrasement (`x-upsert: false`) : un fichier déposé reste dans le bucket, même remplacé dans le dossier. */
  async envoyerContrat(chemin: string, contenu: Buffer, type: string): Promise<void> {
    await this.assurerBucketContrats();
    const { cle, url } = this.config();
    const reponse = await fetch(`${url}/storage/v1/object/${BUCKET_CONTRATS}/${chemin}`, {
      method: "POST",
      headers: { apikey: cle, Authorization: `Bearer ${cle}`, "Content-Type": type, "x-upsert": "false" },
      body: contenu,
    });
    if (!reponse.ok) {
      const corps = await reponse.text().catch(() => "");
      throw new InternalServerErrorException(`Enregistrement de l'exemplaire signé refusé (${reponse.status}) : ${corps.slice(0, 200)}`);
    }
  }

  /** Lit un exemplaire signé (clé service_role) ; null s'il n'existe pas. */
  async lireContrat(chemin: string): Promise<Buffer | null> {
    const { cle, url } = this.config();
    const reponse = await fetch(`${url}/storage/v1/object/${BUCKET_CONTRATS}/${chemin}`, { headers: { apikey: cle, Authorization: `Bearer ${cle}` } });
    if (!reponse.ok) return null;
    return Buffer.from(await reponse.arrayBuffer());
  }

  /** URL signée à durée courte pour ouvrir un guide du bucket privé. `nom` : nom du fichier proposé au téléchargement. */
  async urlSigneeGuide(chemin: string, secondes: number, nom: string): Promise<string> {
    const { cle, url } = this.config();
    const reponse = await fetch(`${url}/storage/v1/object/sign/${BUCKET_GUIDES}/${chemin}`, {
      method: "POST",
      headers: { apikey: cle, Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
      body: JSON.stringify({ expiresIn: secondes }),
    });
    if (!reponse.ok) {
      const corps = await reponse.text().catch(() => "");
      throw new InternalServerErrorException(`Signature du lien refusée (${reponse.status}) : ${corps.slice(0, 200)}`);
    }
    const corps = (await reponse.json()) as { signedURL?: string };
    if (!corps.signedURL) throw new InternalServerErrorException("Réponse de signature sans URL.");
    return `${url}/storage/v1${corps.signedURL}&download=${encodeURIComponent(nom)}`;
  }

  /** Lot 4.2 : dépose la photo (WebP, déjà réduite) d'une pièce justificative dans le bucket PRIVÉ ; écrase la précédente de la même dépense. */
  async envoyerJustificatif(chemin: string, contenu: Buffer): Promise<void> {
    const { cle, url } = this.config();
    if (!this.bucketJustificatifsPret) {
      const r = await fetch(`${url}/storage/v1/bucket`, {
        method: "POST",
        headers: { apikey: cle, Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
        body: JSON.stringify({ id: BUCKET_JUSTIFICATIFS, name: BUCKET_JUSTIFICATIFS, public: false, file_size_limit: 2 * 1024 * 1024, allowed_mime_types: ["image/webp"] }),
      });
      if (!r.ok && r.status !== 409) {
        const corps = await r.text().catch(() => "");
        if (!/already exists|Duplicate/i.test(corps)) throw new InternalServerErrorException(`Création du bucket justificatifs refusée (${r.status}).`);
      }
      this.bucketJustificatifsPret = true;
    }
    const reponse = await fetch(`${url}/storage/v1/object/${BUCKET_JUSTIFICATIFS}/${chemin}`, {
      method: "POST",
      headers: { apikey: cle, Authorization: `Bearer ${cle}`, "Content-Type": "image/webp", "x-upsert": "true" },
      body: contenu,
    });
    if (!reponse.ok) {
      const corps = await reponse.text().catch(() => "");
      throw new InternalServerErrorException(`Envoi de la pièce justificative refusé (${reponse.status}) : ${corps.slice(0, 200)}`);
    }
  }

  /** URL signée courte pour regarder une pièce justificative. */
  async urlSigneeJustificatif(chemin: string, secondes = 300): Promise<string> {
    const { cle, url } = this.config();
    const reponse = await fetch(`${url}/storage/v1/object/sign/${BUCKET_JUSTIFICATIFS}/${chemin}`, {
      method: "POST",
      headers: { apikey: cle, Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
      body: JSON.stringify({ expiresIn: secondes }),
    });
    if (!reponse.ok) throw new InternalServerErrorException(`Signature du lien refusée (${reponse.status}).`);
    const corps = (await reponse.json()) as { signedURL?: string };
    if (!corps.signedURL) throw new InternalServerErrorException("Réponse de signature sans URL.");
    return `${url}/storage/v1${corps.signedURL}`;
  }

  /** Enregistre un WebP et renvoie son URL publique. */
  async envoyerImage(hotelId: string, contenu: Buffer): Promise<string> {
    await this.assurerBucket();
    const { cle, url } = this.config();
    const chemin = `${hotelId}/${randomUUID()}.webp`;
    const reponse = await fetch(`${url}/storage/v1/object/${BUCKET_MEDIA}/${chemin}`, {
      method: "POST",
      headers: { apikey: cle, Authorization: `Bearer ${cle}`, "Content-Type": "image/webp", "Cache-Control": "max-age=31536000" },
      body: contenu,
    });
    if (!reponse.ok) {
      const corps = await reponse.text().catch(() => "");
      throw new InternalServerErrorException(`Envoi de l'image refusé (${reponse.status}) : ${corps.slice(0, 200)}`);
    }
    return `${prefixeUrlHotel(hotelId)}${chemin.split("/")[1]}`;
  }

  /** Chemins de tous les fichiers sous `dossier/` dans un bucket (sous-dossiers compris : rapports = {hotelId}/{mois}/{numero}.pdf). */
  private async listerFichiers(bucket: string, dossier: string, profondeur = 0): Promise<string[]> {
    const { cle, url } = this.config();
    const fichiers: string[] = [];
    for (let decalage = 0; ; decalage += 1000) {
      const reponse = await fetch(`${url}/storage/v1/object/list/${bucket}`, {
        method: "POST",
        headers: { apikey: cle, Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
        body: JSON.stringify({ prefix: dossier, limit: 1000, offset: decalage }),
      });
      // Bucket jamais créé (aucun envoi encore) : rien à supprimer.
      if (!reponse.ok) return fichiers;
      const elements = (await reponse.json()) as { name: string; id: string | null }[];
      for (const e of elements) {
        const chemin = `${dossier}/${e.name}`;
        // Un « dossier » n'a pas d'id dans la réponse de Supabase.
        if (e.id === null) {
          if (profondeur < 3) fichiers.push(...(await this.listerFichiers(bucket, chemin, profondeur + 1)));
        } else fichiers.push(chemin);
      }
      if (elements.length < 1000) return fichiers;
    }
  }

  /** Supprime TOUS les fichiers d'un hôtel (images publiques et rapports privés) — nettoyage d'un essai abandonné (18/10/2026). */
  async supprimerDossierHotel(hotelId: string): Promise<number> {
    const { cle, url } = this.config();
    let total = 0;
    for (const bucket of [BUCKET_MEDIA, BUCKET_RAPPORTS, BUCKET_JUSTIFICATIFS]) {
      const chemins = await this.listerFichiers(bucket, hotelId);
      for (let i = 0; i < chemins.length; i += 500) {
        const lot = chemins.slice(i, i + 500);
        const reponse = await fetch(`${url}/storage/v1/object/${bucket}`, {
          method: "DELETE",
          headers: { apikey: cle, Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
          body: JSON.stringify({ prefixes: lot }),
        });
        if (!reponse.ok) throw new InternalServerErrorException(`Suppression des fichiers refusée (${reponse.status}).`);
        total += lot.length;
      }
    }
    return total;
  }

  /** Supprime un fichier de CET hôtel (l'appartenance est vérifiée par l'appelant). */
  async supprimerImage(hotelId: string, urlPublique: string): Promise<void> {
    const { cle, url } = this.config();
    const nom = urlPublique.slice(prefixeUrlHotel(hotelId).length);
    if (!NOM_FICHIER_VALIDE.test(nom)) return;
    await fetch(`${url}/storage/v1/object/${BUCKET_MEDIA}/${hotelId}/${nom}`, {
      method: "DELETE",
      headers: { apikey: cle, Authorization: `Bearer ${cle}` },
    }).catch(() => undefined);
  }
}

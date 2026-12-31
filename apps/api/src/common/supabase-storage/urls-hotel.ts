import { BadRequestException } from "@nestjs/common";

export const BUCKET_MEDIA = "hotel-media";

/** Bucket PRIVÉ des rapports mensuels PDF — lecture uniquement par URL signée. */
export const BUCKET_RAPPORTS = "rapports";

/** Bucket PRIVÉ des guides d'utilisation PDF (20/10/2026) — lecture uniquement par URL signée, après contrôle du rôle. */
export const BUCKET_GUIDES = "guides";

/** Bucket PRIVÉ des exemplaires papier signés des contrats de licence (11/11/2026) — jamais d'URL publique : le super-admin les lit par l'API. */
export const BUCKET_CONTRATS = "contrats";

/** Bucket PRIVÉ des pièces justificatives des dépenses payées par la caisse (lot 4.2) — lecture uniquement par URL signée courte. */
export const BUCKET_JUSTIFICATIFS = "justificatifs";

/** Début de toute URL publique d'un fichier appartenant à cet hôtel. Les
 * fichiers sont rangés sous `<hotelId>/…` dans le bucket, ce qui permet de
 * vérifier l'appartenance d'une URL sans table de médias. */
/** Les images sont toujours rangées sous un nom `<uuid>.webp` généré par le serveur. */
export const NOM_FICHIER_VALIDE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/;

export function prefixeUrlHotel(hotelId: string): string {
  return `${process.env.SUPABASE_URL}/storage/v1/object/public/${BUCKET_MEDIA}/${hotelId}/`;
}

/** Refuse toute URL qui ne provient pas du stockage de CET hôtel : sans ça, un
 * patron pourrait afficher sur son site une image hébergée ailleurs, ou la
 * photo d'un autre hôtel, en forgeant une requête. */
export function verifierUrlsHotel(urls: Array<string | null | undefined>, hotelId: string): void {
  const prefixe = prefixeUrlHotel(hotelId);
  for (const url of urls) {
    // Préfixe de l'hôtel ET nom d'un fichier que nous avons nous-mêmes créé (UUID.webp) : pas de « %2e%2e%2f… », pas de sous-dossier.
    if (url && (!url.startsWith(prefixe) || !NOM_FICHIER_VALIDE.test(url.slice(prefixe.length)))) {
      throw new BadRequestException(
        "Les images doivent être envoyées via l'application (URL de stockage de votre hôtel uniquement)."
      );
    }
  }
}

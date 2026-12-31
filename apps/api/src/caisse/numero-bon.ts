import { Prisma, PrismaClient } from "@hotel-chicago/database";
import { anneeDuBon, numeroDeBon, PREFIXE_BON_ENTREE, PREFIXE_BON_SORTIE } from "@hotel-chicago/regles";

/**
 * Lot 4.3 : donne son numéro de bon (BE-2027-0001 / BS-2027-0001) à un versement reçu ou à une dépense payée par la caisse, s'il n'en a pas.
 * Le numéro vient TOUJOURS du serveur (jamais de l'appareil) : un carnet par hôtel, par genre et par année ; l'index unique (hotelId, numeroBon)
 * empêche deux fois le même, et une collision (deux caisses au même instant) fait simplement prendre le suivant.
 */
export async function attribuerNumeroBon(prisma: PrismaClient, hotelId: string, genre: "ENTREE" | "SORTIE", id: string, le: Date): Promise<string | null> {
  const hotel = await prisma.hotel.findUnique({ where: { id: hotelId }, select: { prefixeBonEntree: true, prefixeBonSortie: true } });
  const prefixe = (genre === "ENTREE" ? hotel?.prefixeBonEntree : hotel?.prefixeBonSortie) || (genre === "ENTREE" ? PREFIXE_BON_ENTREE : PREFIXE_BON_SORTIE);
  const annee = anneeDuBon(le);
  const debut = `${prefixe}-${annee}-`;
  for (let essai = 0; essai < 6; essai++) {
    const derniers =
      genre === "ENTREE"
        ? await prisma.versementCaisse.findMany({ where: { hotelId, numeroBon: { startsWith: debut } }, select: { numeroBon: true } })
        : await prisma.depense.findMany({ where: { hotelId, numeroBon: { startsWith: debut } }, select: { numeroBon: true } });
    const rang = derniers.reduce((max, d) => Math.max(max, parseInt((d.numeroBon ?? "").slice(debut.length), 10) || 0), 0) + 1;
    const numero = numeroDeBon(prefixe, annee, rang);
    try {
      const { count } =
        genre === "ENTREE"
          ? await prisma.versementCaisse.updateMany({ where: { id, hotelId, numeroBon: null }, data: { numeroBon: numero } })
          : await prisma.depense.updateMany({ where: { id, hotelId, numeroBon: null }, data: { numeroBon: numero } });
      return count ? numero : null;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") continue;
      throw e;
    }
  }
  throw new Error("Impossible de numéroter le bon de caisse (trop d'essais simultanés).");
}

import { Inject, Injectable, Logger } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { PrismaClient } from "@hotel-chicago/database";
import { ancienneteJours, resteDu } from "@hotel-chicago/regles";
import { Role } from "@hotel-chicago/types";
import { PRISMA } from "../prisma/prisma.module";
import { messages } from "../notifications/messages";
import { NotificationsService } from "../notifications/notifications.service";

const FUSEAU = "Africa/Lubumbashi";
const JOUR_MS = 86_400_000;
const f = (n: number, d: "USD" | "CDF") => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${d === "USD" ? "$" : "FC"}`;

/**
 * Lot 5.3 : une fois par jour (08:00), le comptable et le patron de chaque hôtel apprennent quels crédits attendent depuis plus que le délai
 * réglé (`Hotel.joursAlerteCredit`, null = jamais). Chaque crédit n'alerte qu'UNE fois (`alerteEnvoyeeLe`) : ensuite, l'écran « Crédits »
 * le montre en retard, et la relance se note à la main. Une seule requête de lecture par jour, pour tous les hôtels.
 */
@Injectable()
export class AlertesCreditsService {
  private readonly logger = new Logger(AlertesCreditsService.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly notifications: NotificationsService
  ) {}

  @Cron("0 8 * * *", { timeZone: FUSEAU })
  async alerter(maintenant = new Date()): Promise<void> {
    try {
      // Le plus petit délai permis est 1 jour : rien de plus récent n'est concerné.
      const candidates = await this.prisma.creance.findMany({
        where: { statut: "OUVERTE", alerteEnvoyeeLe: null, createdAt: { lt: new Date(maintenant.getTime() - JOUR_MS) }, hotel: { joursAlerteCredit: { not: null }, statutLicence: { in: ["ESSAI", "ACTIF"] } } },
        select: { id: true, hotelId: true, createdAt: true, statut: true, montantUSD: true, montantCDF: true, payeUSD: true, payeCDF: true, hotel: { select: { joursAlerteCredit: true } } },
        take: 5000,
      });
      const parHotel = new Map<string, { jours: number; ids: string[]; USD: number; CDF: number }>();
      for (const c of candidates) {
        const jours = c.hotel.joursAlerteCredit;
        if (jours === null || ancienneteJours(c.createdAt, maintenant) <= jours) continue;
        const r = resteDu({ statut: c.statut, montantUSD: c.montantUSD.toString(), montantCDF: c.montantCDF.toString(), payeUSD: c.payeUSD.toString(), payeCDF: c.payeCDF.toString() });
        const g = parHotel.get(c.hotelId) ?? { jours, ids: [], USD: 0, CDF: 0 };
        g.ids.push(c.id);
        g.USD += r.USD;
        g.CDF += r.CDF;
        parHotel.set(c.hotelId, g);
      }
      for (const [hotelId, g] of parHotel) {
        try {
          const montant = [g.USD ? f(Math.round(g.USD * 100) / 100, "USD") : "", g.CDF ? f(Math.round(g.CDF), "CDF") : ""].filter(Boolean).join(" + ") || "0";
          await this.notifications.emettre({
            hotelId,
            roles: [Role.COMPTABLE, Role.PATRON],
            cleDedup: `credits-retard:${maintenant.toISOString().slice(0, 10)}`,
            ...messages.creditsEnRetard({ nombre: g.ids.length, jours: g.jours, montant }),
          });
          await this.prisma.creance.updateMany({ where: { id: { in: g.ids }, hotelId }, data: { alerteEnvoyeeLe: maintenant } });
        } catch (erreur) {
          this.logger.error(`Crédits en retard (hôtel ${hotelId}) : ${(erreur as Error).message}`);
        }
      }
    } catch (erreur) {
      this.logger.error(`Crédits en retard : ${(erreur as Error).message}`);
    }
  }
}

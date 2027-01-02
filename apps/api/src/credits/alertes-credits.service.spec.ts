import { Role } from "@hotel-chicago/types";
import { AlertesCreditsService } from "./alertes-credits.service";

describe("AlertesCreditsService (lot 5.3)", () => {
  it("un message par hôtel pour les crédits plus vieux que SON délai, une seule fois par crédit", async () => {
    const maintenant = new Date("2027-01-20T06:00:00Z");
    const c = (id: string, hotelId: string, jours: number | null, cree: string, usd: number) => ({
      id, hotelId, createdAt: new Date(cree), statut: "OUVERTE", montantUSD: usd, montantCDF: 0, payeUSD: 0, payeCDF: 0, hotel: { joursAlerteCredit: jours },
    });
    const prisma: any = {
      creance: {
        findMany: jest.fn().mockResolvedValue([
          c("a1", "hA", 7, "2027-01-05T10:00:00Z", 6), c("a2", "hA", 7, "2027-01-18T10:00:00Z", 3), // a2 : trop récent
          c("b1", "hB", 30, "2027-01-05T10:00:00Z", 9), // 15 jours < 30 : rien
        ]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const notifications = { emettre: jest.fn().mockResolvedValue(undefined) };
    await new AlertesCreditsService(prisma, notifications as any).alerter(maintenant);
    expect(notifications.emettre).toHaveBeenCalledTimes(1);
    expect(notifications.emettre).toHaveBeenCalledWith(expect.objectContaining({ hotelId: "hA", roles: [Role.COMPTABLE, Role.PATRON], type: "CREDITS_EN_RETARD" }));
    expect(notifications.emettre.mock.calls[0][0].corps).toContain("6 $");
    expect(prisma.creance.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["a1"] }, hotelId: "hA" }, data: { alerteEnvoyeeLe: maintenant } });
    expect(prisma.creance.findMany.mock.calls[0][0].where).toMatchObject({ statut: "OUVERTE", alerteEnvoyeeLe: null });
  });
});
